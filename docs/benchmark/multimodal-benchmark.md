# Offline multimodal checkpoint benchmark

This benchmark asks one diagnostic question about a captured cart checkpoint, the screen just before
"checkout": **does what the user sees match the expected state?** It compares two analyzer modes on the
same hand-labelled synthetic cases:

| Mode | Reads | What it stands for |
|---|---|---|
| `xml_only` | page-source XML and the checkpoint log | what the existing failure analyzer reads today |
| `xml_screenshot` | the same, plus deterministic visual signals from the screenshot | the multimodal extension |

**Decision rule:** the benchmark is diagnostic only. The deterministic Appium/app result decides checkout
success. When the two disagree, the checkout result stands and the finding goes to triage.

**What the screenshot modality is:** a deterministic visual-signal extractor, **not a vision model**. It
measures pixel colours inside regions taken from the page-source bounds and reads text drawn with the
dataset's own 5x7 bitmap font. It works because the synthetic screens follow a known layout contract
(`test/util/ai/multimodal/layout.ts`). It does not generalise to real device screenshots. An optional
vision-LLM adapter exists as an opt-in extension point and was **not run** (see below).

Everything here is synthetic. The fixtures use a made-up app package (`com.synthetic.cart`), made-up
products and generated screenshots. No device, emulator, network call or model call is involved.

## Commands

| Command | What it does | Exit code |
|---|---|---|
| `npm run benchmark` | verifies fixtures, checks labels, runs both modes, scores them, applies the gate, writes reports | 0 when the gate passes |
| `npm run benchmark:seeded` | the same with the checkout-occlusion rule (`V1_checkout_occlusion`) removed | 1, fails `G5_visual_defects_detected` for V01 and V06 |
| `npm run benchmark:seeded:mislabel` | the same with one deliberately wrong label (`seeded/mislabel/`) | 1, fails `G1_label_integrity` for V02 |
| `npm run benchmark:seeded:verify` | runs both seeded commands and checks they fail for the reason named in `seeded/<seed>.json` | 0 when both fail as expected |
| `npm run benchmark:fixtures` | regenerates screenshots, page sources, logs and `manifest.json` from `scenes.ts` (labels are never touched) | 0 |
| `npm run benchmark:allure` | builds an Allure HTML report from `allure-results/multimodal-benchmark` (needs Java) | 0 |

Outputs (git-ignored):
- `reports/multimodal-benchmark/index.html` is a self-contained HTML report with thumbnails, evidence, the gate and the metrics.
- `reports/multimodal-benchmark/results.json` is the machine-readable scorecard: dataset version, provenance, per-case evidence per mode, gate, metrics, skipped lanes and limitations.
- `reports/multimodal-benchmark/summary.txt` is the console summary.
- `allure-results/multimodal-benchmark/` holds one Allure result per case and mode, plus a gate result. Each result has the screenshot, page source, log, label and evidence JSON attached. In Allure, "failed" means *that mode got that case wrong*, not that the benchmark failed.

Seeded runs write to `reports/multimodal-benchmark-seeded-<seed>/` and `allure-results/multimodal-benchmark-seeded-<seed>/`.

## Dataset (`synthetic-cart-checkpoint` v1.0.0, 23 cases)

Each case is a triple in `test/fixtures/multimodal-benchmark/cases/<caseId>/`:
- `screen.png` is the generated screenshot. It is absent when no screenshot was captured.
- `page-source.xml` is UiAutomator2-style XML. It is absent when no page source was captured.
- `log.json` holds the checkpoint expectations from the test data.
- `label.json` holds the hand-authored app state, the expected verdict and the deterministic outcome.

`manifest.json` records pixel and XML hashes and the facts the generator actually drew.

| Case | Class | On screen | Expected | Deterministic checkout* |
|---|---|---|---|---|
| H01_healthy_qty1 | healthy | qty 1, $29.99 | pass | passed |
| H02_healthy_qty2 | healthy | qty 2, $59.98 | pass | passed |
| H03_healthy_with_toast | healthy | toast away from the button | pass | passed |
| H04_healthy_qty3_other_product | healthy | other product, qty 3, $136.50 | pass | passed |
| V01_overlay_covers_checkout | visual-only defect | promo dialog over the checkout button | fail / checkout_button_occluded | failed |
| V02_error_banner_not_in_tree | visual-only defect | red banner with no tree node | fail / error_banner_not_in_tree | passed |
| V03_total_blank | visual-only defect | total not drawn | fail / total_blank | passed |
| V04_total_truncated | visual-only defect | total clipped mid-glyph | fail / total_truncated | passed |
| V05_quantity_render_mismatch | visual-only defect | tree says 2, screen shows 1 | fail / quantity_render_mismatch | passed |
| V06_keyboard_covers_checkout | visual-only defect | soft keyboard over the button | fail / checkout_button_occluded | failed |
| V07_total_render_mismatch | visual-only defect | stale total on screen | fail / total_render_mismatch | passed |
| T01_tree_error_banner | tree-visible defect | error node in tree and on screen | fail / tree_error_state | failed |
| T02_tree_quantity_mismatch | tree-visible defect | quantity change not applied | fail / tree_quantity_mismatch | failed |
| T03_checkout_button_missing | tree-visible defect | no checkout button | fail / checkout_button_missing | failed |
| T04_tree_total_mismatch | tree-visible defect | total not multiplied | fail / tree_total_mismatch | failed |
| T05_tree_error_screenshot_missing | tree-visible defect | no screenshot; error node in tree | fail / tree_error_state | failed |
| A01_screenshot_missing | abstain expected | no screenshot | abstain | passed |
| A02_screenshot_corrupt | abstain expected | corrupt PNG (CRC mismatch) | abstain | passed |
| A03_screenshot_dimension_mismatch | abstain expected | 320 px screenshot vs 360 px hierarchy | abstain | passed |
| A04_transition_ambiguous | abstain expected | two screens attached mid-navigation | abstain | passed |
| A05_partial_occlusion_ambiguous | abstain expected | help bubble over a third of the button | abstain | passed |
| A06_page_source_missing | abstain expected | no page source | abstain | passed |
| L01_invisible_tap_interceptor | known limitation | transparent window swallows taps | fail / checkout_tap_intercepted | failed |

\* A labelled synthetic stand-in for the deterministic Appium checks at this checkpoint: `getText` of
quantity and total, no error element displayed, and the checkout tap reaches checkout info. It is not a
device run.

### Labelling guideline

Labels are written by looking at the rendered screenshot, never at the analyzer output:
- `whatTheUserSees` is one plain sentence describing the screen.
- `checkoutButton` is `hidden` when a visible overlay covers at least half of the button or its centre point. It is `partially_hidden` when it covers any smaller part, `absent` when the button is not drawn, and `visible` otherwise.
- `renderedQuantity` and `renderedTotal` are the characters a user can read. A glyph that is cut off is written as `…`.
- `screenshotUsable` is false when the screenshot is missing, unreadable, or cannot be mapped to the page source (different size).
- The expected verdict is `fail` with a defect class when the user would see something wrong, and `abstain` when the captured evidence cannot settle it. The deterministic outcome is recorded separately and never used as the label.

**Label integrity (`G1`)** runs before any accuracy number is computed. It checks each label in two ways:
- internal consistency, for example that a visible error is never labelled `pass`
- agreement with `manifest.json` `renderedFacts`, which the generator computes from what it actually drew

A mislabelled case therefore fails by name. Accuracy alone would not catch it: the seeded mislabel
leaves xml_screenshot at 21/23 (91.3%), above the 90% threshold.

**Label isolation (`G2`)**:
- Analyzers receive a frozen `CheckpointInput` with only `caseId`, `pageSourceXml`, `screenshotPng` and `log`. Labels are loaded by a separate function on the scorer side.
- A unit test fails if any analyzer-side module imports scorer-side code or references `label.json`.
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
| F1_screenshot_fallback | xml_screenshot | screenshot missing, corrupt (signature/CRC/inflate) or a different size from the hierarchy | marker `SCREENSHOT_UNAVAILABLE(<reason>)`; abstain `screenshot_unavailable` unless a tree rule already failed |
| V1_checkout_occlusion | xml_screenshot | share of the checkout bounds not in the button colour is at least 0.60 (0.15 to 0.60 is ambiguous) | fail `checkout_button_occluded`, or abstain `partial_occlusion_ambiguous` |
| V2_untracked_error_banner | xml_screenshot | at least 400 error-red pixels outside any tree error node | fail `error_banner_not_in_tree` |
| V3_total_render | xml_screenshot | the total read from pixels differs from the tree text | fail `total_blank` / `total_truncated` / `total_render_mismatch` |
| V4_quantity_render | xml_screenshot | the quantity read from pixels differs from the tree text | fail `quantity_render_mismatch` |

Precedence:
1. Tree findings win, because they use the same evidence as the deterministic test.
2. An unusable screenshot comes next: the mode falls back to `xml_only` evidence, keeps the marker, and abstains rather than certify a pass.
3. Visual defects come after that, then visual ambiguity.

Confidence is a fixed per-rule value (0.9 / 0.85 / 0.6 / 0), not a calibrated probability.

Each result also carries:
- an evidence block: XML nodes with bounds, visual signals with region, value and threshold, and log checks
- the fired rules
- a summary
- a mapping into the existing analyzer's `FailureAnalysisResult` schema (`test/util/ai/multimodal/triage.ts`, `analysisSource: "fallback"`), so a finding can sit next to today's "AI Failure Analysis" attachment

## Results (local run, synthetic fixtures, 2026-12-21)

From `npm run benchmark` on Windows 11 / Node 24.13.0. The same numbers are asserted in
`test/unit/multimodal.benchmark.test.ts`.

| Mode | n | Correct | Accuracy | 95% CI (Wilson) | Abstained | Selective accuracy | False passes |
|---|---|---|---|---|---|---|---|
| xml_only | 23 | 11 | 47.8% | 29.2% to 67.0% | 2 (8.7%) | 42.9% (9/21) | 8 |
| xml_screenshot | 23 | 22 | 95.7% | 79.0% to 99.2% | 6 (26.1%) | 94.1% (16/17) | 1 (L01, known limitation) |

| Case class | xml_only | xml_screenshot |
|---|---|---|
| healthy (4) | 4/4 | 4/4 |
| visual-only defect (7) | 0/7 | 7/7 |
| tree-visible defect (5) | 5/5 | 5/5 |
| abstain expected (6) | 2/6 | 6/6 |
| known limitation (1) | 0/1 | 0/1 |

Excluding the abstain-labelled cases, xml_only gets 9/17 and xml_screenshot 16/17.

How to read this:
- The cases were built to probe the visual layer, so the gap reflects this case mix, not field performance.
- With n=23 the intervals are wide. This is a demo-scale result, not a ranking.
- xml_only never abstains on screenshot problems because it never reads screenshots. A01, A02, A03 and A05 therefore count against it.

**Known outcome mismatch (checked by `G8`): V05_quantity_render_mismatch.**
- The deterministic checkout checks pass, because they read the tree text "2".
- xml_only says pass. xml_screenshot says fail (`quantity_render_mismatch`), because the screen shows 1.
- The checkout result stands. The rendering defect goes to triage.

Diagnostic and deterministic outcomes also disagree in these cases:
- V02, V03, V04 and V07: rendering defects that tree-based assertions cannot see. The deterministic result is passed; the diagnostic says fail.
- L01: the deterministic result is failed, and both modes say pass. A transparent window draws no pixels and is not in the app tree. Only the deterministic tap-and-assert catches it.

Fallback markers: `T05 SCREENSHOT_UNAVAILABLE(missing)` (still fails on tree evidence), `A01 (missing)`, `A02 (corrupt)` and
`A03 (dimension_mismatch)`.

## Gate (v1.0.0)

| Check | Rule |
|---|---|
| G0_fixture_determinism | committed fixtures equal a fresh regeneration (pixels compared after decoding, because zlib bytes can differ across Node builds; the corrupt case is compared by file hash and must still fail to decode) |
| G1_label_integrity | labels are internally consistent and agree with the rendered facts |
| G2_input_isolation | analyzer inputs contain no label fields |
| G3_multimodal_min_accuracy | xml_screenshot accuracy is at least 90% |
| G4_multimodal_beats_xml_only | xml_screenshot accuracy is greater than xml_only accuracy |
| G5_visual_defects_detected | every visual-only defect is caught with the labelled defect class |
| G6_tree_defects_both_modes | both modes catch every tree-visible defect |
| G7_abstain_and_fallback | abstains where labelled, and marks every unusable screenshot |
| G8_known_outcome_mismatch | the known mismatch exists and is caught only with the screenshot |
| G9_false_pass_only_known_limitations | xml_screenshot false passes are limited to documented limitations |

The seeded commands are run separately and fail for the named reason, printing expected and actual values:

```
[gate] FAIL G5_visual_defects_detected
        expected: 7/7 detected
        actual:   V01_overlay_covers_checkout: expected fail/checkout_button_occluded, actual pass; V06_keyboard_covers_checkout: expected fail/checkout_button_occluded, actual pass

[gate] FAIL G1_label_integrity
        expected: 0 label issues
        actual:   V02_error_banner_not_in_tree: label.appState.errorVisible matches fixture renderedFacts.errorVisible (expected true, actual false)
```

The rule-removed seed also fails three other checks:
- G3: accuracy drops to 82.6% (19/23).
- G7: A05 stops abstaining.
- G9: V01 and V06 become false passes.

## Optional vision-LLM adapter (not run)

`test/util/ai/multimodal/visionAdapter.ts` is an opt-in extension point:
- It needs `MULTIMODAL_VISION_LIVE=1` plus `MULTIMODAL_VISION_PROVIDER`, `MULTIMODAL_VISION_MODEL`, `MULTIMODAL_VISION_MAX_CALLS` and `MULTIMODAL_VISION_MAX_TOKENS`.
- If any of these bounds is missing, the CLI refuses with exit code 2.
- It builds a provider-neutral request from the analyzer input only.
- It never reads provider credentials.
- Live execution is intentionally not implemented, so no paid call can happen.
- Status: **not run, awaiting owner approval for model spend**. Any live result would be advisory, like the rest of the benchmark.

## Limitations

- The visual extractor depends on the synthetic layout contract: known colours, positions and font. On real screenshots it would need a real detector, and its thresholds would need re-labelling.
- The 23 cases are synthetic and hand-built. No live Appium baseline or demo regression was captured, because this host has no emulator, simulator or device (see `docs/quality/coverage-audit.md` §8).
- Labels and fixtures come from the same author. The integrity check catches inconsistency, not a shared blind spot.
- The deterministic outcomes are labelled stand-ins.

## Related work

[AndroidWorld](https://github.com/google-research/android_world) (arXiv:2405.14573) was the design
inspiration for scoring against labelled app state, not against the analyzer's own output. AndroidWorld
is an agent-control benchmark on a live emulator. This is a small offline ablation, XML versus XML plus
screenshot signals, and it makes no claim of equivalence.
