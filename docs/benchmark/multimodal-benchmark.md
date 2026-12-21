# Offline multimodal checkpoint benchmark

This benchmark asks one diagnostic question about a captured cart checkpoint, the screen just before
"checkout": **does what the user sees match the expected state?** It compares two deterministic rule sets
on the same hand-labelled synthetic cases:

| Mode | Reads | Rules |
|---|---|---|
| `tree_only` | page-source XML and the checkpoint log: the expected values and the step error the test reported, if any | tree rules X1 to X6, step-error rule E1 |
| `tree_screenshot` | the same, plus the screenshot | the same rules, plus pixel rules F1 and V1 to V4 |

**What this is not.** Neither mode is the repository's existing failure analyzer.
`FailureAnalysisAgent` (`test/util/ai/FailureAnalysisAgent.ts`) already sends the screenshot and the
error and stack to an LLM, so the existing LLM path is already multimodal. This benchmark does not
evaluate that path. It reuses only the existing rule-based fallback classifier
(`buildFallbackFailureAnalysis`), and only as evidence for the reported step error. The benchmark is
**offline and not integrated**: `analyzeCheckpoint` is not wired into the WDIO hooks or into
`postRunAIAnalyzer`.

**Decision rule:** the benchmark is diagnostic only. The deterministic Appium/app result decides checkout
success. When the two disagree, the checkout result stands and the finding goes to triage.

**What the screenshot modality is:** a deterministic visual-signal extractor, **not a vision model**. It
measures pixel colours inside regions taken from the page-source bounds and reads text drawn with the
dataset's own 5x7 bitmap font. It works because the synthetic screens follow a known layout contract
(`test/util/ai/multimodal/layout.ts`). It does not generalise to real device screenshots. An optional
vision-LLM adapter exists as an interface only: live execution is not implemented and it was **not run**
(see below).

Everything here is synthetic. The fixtures use a made-up app package (`com.synthetic.cart`), made-up
products, generated screenshots and synthetic step errors. No device, emulator, network call or model
call is involved.

## Commands

| Command | What it does | Exit code |
|---|---|---|
| `npm run benchmark` | verifies fixtures, checks labels, runs both modes, scores them, applies the gate, writes reports | 0 when the gate passes |
| `npm run benchmark:seeded` | the same with the checkout-occlusion rule (`V1_checkout_occlusion`) removed | 1, fails G3, G5, G7 and G9 |
| `npm run benchmark:seeded:mislabel` | the same with one deliberately wrong label (`seeded/mislabel/`) | 1, fails G1, G4 and G10 for V02 |
| `npm run benchmark:seeded:healthy` | the same with a seeded regression that makes V1 ignore the button's own label | 1, fails G3, G4, G7 and G10 |
| `npm run benchmark:seeded:verify` | runs the three seeded commands and checks that each fails **exactly** the checks and cases in `seeded/<seed>.json` | 0 when all three match |
| `npm run benchmark:fixtures` | regenerates screenshots, page sources, logs and `manifest.json` from `scenes.ts` (labels are never touched) | 0 |
| `npm run benchmark:allure` | builds an Allure HTML report from `allure-results/multimodal-benchmark` (needs Java) | 0 |

Outputs (git-ignored):
- `reports/multimodal-benchmark/index.html` is a self-contained HTML report. It has thumbnails, evidence, the gate, the metrics with information ceilings, and the groups of cases with identical input.
- `reports/multimodal-benchmark/results.json` is the machine-readable scorecard. It holds the dataset version, provenance, the analyzer's module graph, per-case evidence per mode, the gate, metrics, skipped lanes and limitations.
- `reports/multimodal-benchmark/summary.txt` is the console summary.
- `allure-results/multimodal-benchmark/` holds one Allure result per case and mode, plus a gate result. Each result has the screenshot, page source, log, label and evidence JSON attached.
  - "failed" means *that mode got that case wrong*, not that the benchmark failed.
  - "skipped" means the case is not applicable to that mode.

Seeded runs write to `reports/multimodal-benchmark-seeded-<seed>/` and `allure-results/multimodal-benchmark-seeded-<seed>/`.

## Dataset (`synthetic-cart-checkpoint` v2.0.0, 27 cases, labels v2)

Each case is a triple in `test/fixtures/multimodal-benchmark/cases/<caseId>/`:
- `screen.png` is the generated screenshot. It is absent when no screenshot was captured.
- `page-source.xml` is UiAutomator2-style XML. It is absent when no page source was captured.
- `log.json` holds the checkpoint expectations from the test data and `stepError`: the error a failed deterministic step reports, or `null`.
- `label.json` holds the hand-authored app state, the expected verdict (with the defect class or the abstain reason) and the deterministic outcome.

`manifest.json` records pixel and XML hashes and `renderedFacts`. The renderedFacts are computed from the
scene specification the renderer draws (overlay geometry, texts and flags). They are not read back from the
pixels.

| Case | Class | On screen | Expected | Deterministic checkout* |
|---|---|---|---|---|
| H01_healthy_qty1 | healthy | qty 1, $29.99 | pass | passed |
| H02_healthy_qty2 | healthy | qty 2, $59.98 | pass | passed |
| H03_healthy_with_toast | healthy | toast away from the button | pass | passed |
| H04_healthy_qty3_other_product | healthy | other product, qty 3, $136.50 | pass | passed |
| V01_overlay_covers_checkout | visual-only defect | promo dialog over the checkout button | fail / checkout_button_occluded | failed (wait timeout) |
| V02_error_banner_not_in_tree | visual-only defect | red banner with no tree node | fail / error_banner_not_in_tree | passed |
| V03_total_blank | visual-only defect | total not drawn | fail / total_blank | passed |
| V04_total_truncated | visual-only defect | total clipped mid-glyph | fail / total_truncated | passed |
| V05_quantity_render_mismatch | visual-only defect | tree says 2, screen shows 1 | fail / quantity_render_mismatch | passed |
| V06_keyboard_covers_checkout | visual-only defect | soft keyboard over the button | fail / checkout_button_occluded | failed (wait timeout) |
| V07_total_render_mismatch | visual-only defect | stale total on screen | fail / total_render_mismatch | passed |
| T01_tree_error_banner | tree-visible defect | error node in tree and on screen | fail / tree_error_state | failed |
| T02_tree_quantity_mismatch | tree-visible defect | quantity change not applied | fail / tree_quantity_mismatch | failed |
| T03_checkout_button_missing | tree-visible defect | no checkout button | fail / checkout_button_missing | failed |
| T04_tree_total_mismatch | tree-visible defect | total not multiplied | fail / tree_total_mismatch | failed |
| T05_tree_error_screenshot_missing | tree-visible defect | no screenshot; error node in tree | fail / tree_error_state | failed |
| A01_screenshot_missing | abstain expected | no screenshot | abstain / screenshot_unavailable | passed |
| A02_screenshot_corrupt | abstain expected | corrupt PNG (CRC mismatch) | abstain / screenshot_unavailable | passed |
| A03_screenshot_dimension_mismatch | abstain expected | 320 px screenshot vs 360 px hierarchy | abstain / screenshot_unavailable | passed |
| A04_transition_ambiguous | abstain expected | two screens attached mid-navigation | abstain / ambiguous_screen_state | passed |
| A05_partial_occlusion_ambiguous | abstain expected | help bubble over a third of the button, centre visible | abstain / partial_occlusion_ambiguous | passed |
| A06_page_source_missing | abstain expected | no page source | abstain / xml_unavailable | passed |
| L01_invisible_tap_interceptor | known limitation | transparent window swallows taps | fail / checkout_tap_intercepted | failed (wait timeout) |
| B01_centre_bubble | visual-only defect (boundary) | 40x40 square over the button centre, about 9% of its area | fail / checkout_button_occluded | failed (wait timeout) |
| B02_left_half_dialog | visual-only defect (boundary) | dialog over 51% of the button, centre included | fail / checkout_button_occluded | failed (wait timeout) |
| B03_half_cover_centre_visible | visual-only defect (boundary) | dialog over exactly 50%, centre visible | fail / checkout_button_occluded | passed |
| B04_just_under_half_cover | abstain expected (boundary) | dialog over 49%, centre visible | abstain / partial_occlusion_ambiguous | passed |

\* A labelled synthetic stand-in for the deterministic Appium checks at this checkpoint: `getText` of
quantity and total, no error element displayed, and the checkout tap reaches checkout info. It is not a
device run. When it is "failed", `log.json` carries the step error such a run would report:
- An overlay (V01, V06, B01, B02) or a transparent window (L01) is reported as a wait timeout: `element ("id=com.synthetic.cart:id/checkoutInfoRoot") still not displayed after 10000ms`.
  - It is not a "click intercepted" error. On Android native, UiAutomator2 taps at the element's coordinates, so whatever window is on top receives the tap and no error is raised; that W3C error belongs to browser contexts.
  - This follows from how UiAutomator2 taps. It is not device-verified here.
- Tree-visible defects (T01 to T05) report the failed `expect` or the missing element.

### Labelling guideline

Labels are written by looking at the rendered screenshot, never at the analyzer output:
- `whatTheUserSees` is one plain sentence describing the screen.
- `checkoutButton` is `hidden` when a visible overlay covers at least half of the button or its centre point. It is `partially_hidden` when it covers any smaller part, `absent` when the button is not drawn, and `visible` otherwise.
- `renderedQuantity` and `renderedTotal` are the characters a user can read. A glyph that is cut off is written as `…`.
- `screenshotUsable` is false when the screenshot is missing, unreadable, or cannot be mapped to the page source (different size).
- The expected verdict is `fail` with a defect class when the user would see something wrong, and `abstain` with a reason when the captured evidence cannot settle it. The deterministic outcome is recorded separately and never used as the label.

**Boundary cases B01 to B04** probe the two clauses of the `checkoutButton` rule. They were added after
the second review. Before that, rule V1 used the share of non-button-coloured pixels (0.60 hidden, 0.15
ambiguous). It had no centre test, and it counted the button's own label as covered (2.5% on a healthy
button). So it disagreed with the guideline. Measured with the old metric on the new fixtures:
- B01, a 40x40 bubble on the centre, is labelled hidden. Old V1 said pass at 10.2%.
- B02 (51% covered, centre included) is labelled hidden. Old V1 abstained at 52.3%.
- B03 (exactly 50%) is labelled hidden. Old V1 abstained at 51.2%.

V1 was then changed to implement the guideline directly (see the rules table). Because the rule was
aligned **after** these cases existed, **they are not held-out evidence**. They document that rule and
guideline now agree at their boundaries.

**Label integrity (`G1`)** runs before any accuracy number is computed. It checks each label in two ways:
- internal consistency. Examples:
  - a visible error is never labelled `pass`
  - an abstain label names a reason that agrees with the app-state notes
  - a "failed" deterministic outcome comes with a step error in the log, and a "passed" one without
- agreement with `manifest.json` `renderedFacts`, which are computed from the scene specification

A mislabelled case therefore fails by name. Accuracy alone would not catch it: the seeded mislabel leaves
tree_screenshot at 25/27 (92.6%), above the 90% threshold.

**Label isolation (`G2`)**:
- Analyzers receive a deeply frozen `CheckpointInput` with only `pageSourceXml`, `screenshotPng` and `log`. There is no case id, so an analyzer cannot look a case up. The runner attaches the case id to the result afterwards.
- `log` may only hold `checkpoint`, `expected`, `steps` and `stepError`.
- The gate walks Node's module cache from `analyzer.ts`. It fails if the analyzer transitively loads `scenes`, `fixtures`, `labelIntegrity`, `scoring`, `gate`, `benchmark`, `report` or `cli`. Today the graph is 7 modules: `analyzer`, `canvas`, `failureAnalysis.utils`, `layout`, `pageSource`, `png`, `visualSignals`.
- A unit test also fails if an analyzer-side source file imports those modules, mentions `label.json` or scene specs, or uses case ids.
- The vision adapter's request builder takes only the input, so labels cannot reach it either.

## Analyzer rules

| Rule | Mode | Fires when | Result |
|---|---|---|---|
| X1_xml_parse | both | no page source, or no `<hierarchy>` root | abstain `xml_unavailable` |
| X2_ambiguous_anchor | both | no cart root, or a second screen root is attached | abstain `ambiguous_screen_state` |
| X3_tree_error | both | an error node with text is in the tree | fail `tree_error_state` |
| X4_checkout_presence | both | checkout node missing or `enabled="false"` | fail `checkout_button_missing` / `_disabled` |
| X5_tree_quantity | both | tree quantity differs from the log expectation | fail `tree_quantity_mismatch` |
| X6_tree_total | both | tree total differs from the log expectation | fail `tree_total_mismatch` |
| E1_step_error | both | the log carries a step error and no tree (or, in tree_screenshot, pixel) defect explains it | fail `unexplained_step_failure`, with the existing fallback classifier's category as evidence |
| F1_screenshot_fallback | tree_screenshot | screenshot missing, corrupt (signature/CRC/inflate) or a different size from the hierarchy | marker `SCREENSHOT_UNAVAILABLE(<reason>)`; abstain `screenshot_unavailable` unless a tree defect or a step error already decides |
| V1_checkout_occlusion | tree_screenshot | pixels of the checkout bounds differ from the expected uncovered button (button colour plus its own label, centred). **Hidden** if the centre pixel is covered or at least 50% is covered; **partially hidden** if any smaller part is | fail `checkout_button_occluded`, or abstain `partial_occlusion_ambiguous` |
| V2_untracked_error_banner | tree_screenshot | at least 400 error-red pixels outside any tree error node | fail `error_banner_not_in_tree` |
| V3_total_render | tree_screenshot | the total read from pixels differs from the tree text | fail `total_blank` / `total_truncated` / `total_render_mismatch` |
| V4_quantity_render | tree_screenshot | the quantity read from pixels differs from the tree text | fail `quantity_render_mismatch` |

Precedence:
- tree_only: X1, X2, tree defects, E1, pass.
- tree_screenshot: X1, X2, tree defects, visual defects, E1, unusable screenshot (abstain), visual ambiguity (abstain), pass.
- Tree findings win, because they use the same evidence as the deterministic test.
- A step error is a failure even when the screenshot is unusable. The benchmark abstains only when nothing reported a failure.

For the wait timeout above, the existing fallback classifier says
`synchronization_issue / qa_automation / likely flaky`. In V01, V06, B01 and B02 the screenshot shows a
covering window instead.

Confidence is a fixed per-rule value (0.9 / 0.85 / 0.6 / 0.5 / 0), not a calibrated probability.

Each result also carries:
- an evidence block: XML nodes with bounds, visual signals with region, value and threshold, log checks, and the step error with the existing classifier's view
- the fired rules
- a summary
- a mapping into the existing analyzer's `FailureAnalysisResult` schema (`test/util/ai/multimodal/triage.ts`, `analysisSource: "fallback"`), in the same format as the "AI Failure Analysis" attachment. Nothing attaches it yet: the benchmark is not integrated.

## Results (local run, synthetic fixtures, 2026-12-21)

From `npm run benchmark` on Windows 11 / Node 24.13.0. These are **demo results on a hand-designed set** of
27 synthetic cases. They are not estimates for any population of real screens, so no confidence intervals
are given. The unit tests pin invariants and floors, not these counts:
- healthy cases pass in both modes
- every visual-only defect is caught
- no mode exceeds its ceiling
- the screenshot never costs a case
- tree_only ignores screenshot bytes

**Information ceiling.** Cases whose input is byte-identical in a mode must get the same answer from any
analyzer in that mode. The ceiling is the most cases any analyzer reading only that input could get right.
For tree_only, much of the case set shares input:

| tree_only: cases with identical page source and log | Expected answers | At most right |
|---|---|---|
| H02, V02, V03, V04, V05, V07, A05, B03, B04 | pass; five different visual defects; occluded; abstain (twice) | 2 of 9 |
| V01, V06, L01, B01, B02 (same tree, same wait timeout) | occluded (4); tap intercepted (1) | 4 of 5 |
| H01, H03 | pass (2) | 2 of 2 |
| T01, T05 | tree error (2) | 2 of 2 |

So **tree_only cannot exceed 16/24**, whatever its rules. Most of the gap between the modes is built into
how the cases were made, not found by measurement.

| Mode | n (n/a) | Correct (ceiling) | Accuracy | Verdict correct | Abstained | Selective accuracy | False passes |
|---|---|---|---|---|---|---|---|
| tree_only | 24 (3) | 11 (16) | 45.8% | 16 (66.7%) | 2 (8.3%) | 40.9% (9/22) | 6: V02, V03, V04, V05, V07, B03 |
| tree_screenshot | 27 (0) | 26 (27) | 96.3% | 27 (100%) | 7 (25.9%) | 95.0% (19/20) | 0 |

- **n/a:** A01 to A03 expect an abstention because the *screenshot* is unusable. tree_only never reads the screenshot, so it is not scored on them. In Allure they are "skipped".
- **Correct** means the verdict, plus the defect class for a fail or the abstain reason for an abstain. **Verdict correct** checks the verdict only.
  - tree_only gets the verdict right on V01, V06, B01, B02 and L01: it fails them from the step error. It cannot name the cause.

| Case class | tree_only | tree_screenshot |
|---|---|---|
| healthy (4) | 4/4 | 4/4 |
| visual-only defect (10) | 0/10 | 10/10 |
| tree-visible defect (5) | 5/5 | 5/5 |
| abstain expected (7; 3 n/a for tree_only) | 2/4 | 7/7 |
| known limitation (1) | 0/1 | 0/1 |

**Known outcome mismatch (checked by `G8`): V05_quantity_render_mismatch.** In a synthetic benchmark,
the tree says 2 and the screen shows 1.
- The deterministic checkout checks pass, because they read the tree text "2".
- tree_only says pass. tree_screenshot says fail (`quantity_render_mismatch`).
- The checkout result stands. The rendering defect goes to triage.

Diagnostic and deterministic outcomes also disagree in these cases:
- V02, V03, V04 and V07: rendering defects that tree-based assertions cannot see. The deterministic result is passed; the diagnostic says fail.
- B03: half the button is covered and its centre is visible. The tap works, so the deterministic result is passed. By the guideline the button counts as hidden.
- L01: both modes say `fail / unexplained_step_failure`, not the labelled `checkout_tap_intercepted`. A transparent window draws no pixels and is not in the app tree. Only the deterministic tap-and-assert catches it.

Fallback markers: `T05 SCREENSHOT_UNAVAILABLE(missing)` (still fails on tree evidence), `A01 (missing)`, `A02 (corrupt)` and
`A03 (dimension_mismatch)`.

## Gate (v2.0.0)

| Check | Rule |
|---|---|
| G0_fixture_determinism | committed fixtures equal a fresh regeneration (pixels compared after decoding, because zlib bytes can differ across Node builds; the corrupt case is compared by file hash and must still fail to decode) |
| G1_label_integrity | labels are internally consistent and agree with the rendered facts computed from the scene specs |
| G2_input_isolation | inputs carry no case id and no label fields; log keys are limited; the analyzer's module graph reaches no label, scene or scoring module |
| G3_multimodal_min_accuracy | tree_screenshot accuracy (verdict, defect and abstain reason) is at least 90% |
| G4_screenshot_never_costs_a_case | every case tree_only gets right, tree_screenshot also gets right |
| G5_visual_defects_detected | every visual-only defect is caught with the labelled defect class |
| G6_tree_defects_both_modes | both modes catch every tree-visible defect |
| G7_abstain_and_fallback | abstains where labelled, for the labelled reason, and marks every unusable screenshot |
| G8_known_outcome_mismatch | the known mismatch exists and is caught only with the screenshot |
| G9_false_pass_only_known_limitations | tree_screenshot false passes are limited to documented limitations |
| G10_healthy_cases_pass | no false alarm and no abstention on any healthy case, in either mode |

Changes from v1.0.0, after the second review:
- The old G4 ("multimodal beats xml_only") could not fail while G3 passed, so it was replaced.
- G2 used to check only the keys `loadCheckpointInput` builds itself. It now also checks the log keys and the module graph.
- G7 now scores the abstain reason.
- G10 is new. With a 90% threshold, G3 alone tolerated two more misses on 27 cases, including on healthy cases.

**Seeded runs** are run separately. Each seed file names the exact set of failing checks and, for each,
the exact cases. `benchmark:seeded:verify` fails on an extra failing check, a missing one, or a different
case list:

| Seed | Change | Failing checks (exact) |
|---|---|---|
| visual-rule-removed | `V1_checkout_occlusion` disabled | G3 (70.4%, 19/27), G5 [V01, V06, B01, B02, B03], G7 [A05, B04], G9 [B03] |
| mislabel | V02 relabelled healthy/pass | G1 [V02], G4 [V02], G10 [V02]; G3 still passes at 92.6% |
| healthy-false-alarm | V1 ignores the button's own label | G3 (77.8%, 21/27), G4 [H01 to H04], G7 [B04], G10 [H01 to H04] |

For example:

```
[gate] FAIL G5_visual_defects_detected
        expected: 10/10 detected
        actual:   V01_overlay_covers_checkout: expected fail/checkout_button_occluded, actual fail/unexplained_step_failure; ...
[gate] FAIL G10_healthy_cases_pass
        expected: 4 healthy cases x 2 modes all pass
        actual:   H01_healthy_qty1: tree_screenshot abstain/partial_occlusion_ambiguous; ...
```

## Optional vision-LLM adapter (interface only, not run)

`test/util/ai/multimodal/visionAdapter.ts` is an opt-in interface:
- It needs `MULTIMODAL_VISION_LIVE=1` plus `MULTIMODAL_VISION_PROVIDER`, `MULTIMODAL_VISION_MODEL`, `MULTIMODAL_VISION_MAX_CALLS` and `MULTIMODAL_VISION_MAX_TOKENS`.
- If any of these bounds is missing, the CLI refuses with exit code 2.
- It builds a provider-neutral request from the analyzer input only.
- It never reads provider credentials.
- **Live execution is not implemented**, so no paid call can happen.
- Status: **not run, awaiting owner approval for model spend**. Any live result would be advisory, like the rest of the benchmark.

## Limitations

- The visual extractor depends on the synthetic layout contract: known colours, positions and font. On real screenshots it would need a real detector, and its thresholds would need re-labelling.
- The 27 cases are synthetic and hand-built, mostly to probe the visual layer. No live Appium baseline or demo regression was captured, because this host has no emulator, simulator or device (see `docs/quality/coverage-audit.md` §8).
- Labels, fixtures and rules come from the same author. The integrity check catches inconsistency, not a shared blind spot. The boundary cases were added before V1 was aligned with them.
- The deterministic outcomes and step errors are labelled synthetic stand-ins.
- The benchmark is not integrated into the WDIO hooks or `postRunAIAnalyzer`, and it does not evaluate the existing LLM analyzer.

## Related work

[AndroidWorld](https://github.com/google-research/android_world) (arXiv:2405.14573) was the design
inspiration for scoring against labelled app state, not against the analyzer's own output. AndroidWorld
is an agent-control benchmark on a live emulator. This is a small offline comparison of two rule sets,
tree only versus tree plus screenshot signals, and it makes no claim of equivalence.
