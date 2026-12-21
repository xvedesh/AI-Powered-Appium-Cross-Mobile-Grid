# Demo: offline checkpoint benchmark (synthetic, not yet integrated)

A 60–90 second demo with no device and no credentials. Everything shown is synthetic and runs locally.
Do not use the `*:demo` npm scripts for this. They are device runs that set `POST_RUN_AI=true`, which
calls the model after the run when `OPENAI_API_KEY` is set.

## Before recording

```bash
npm ci --ignore-scripts
npm run typecheck                 # exit 0
npm run benchmark > /dev/null     # warm-up; exit 0
```

Have three things ready to show:
- `test/fixtures/multimodal-benchmark/cases/V05_quantity_render_mismatch/screen.png` (the screen shows quantity 1)
- `test/fixtures/multimodal-benchmark/cases/V05_quantity_render_mismatch/page-source.xml` (the tree says `text="2"`)
- a terminal with large font, cleared

## 1. The problem (about 15 s)

Show the V05 screenshot next to its page source. In this synthetic case the tree says quantity **2**, so
a `getText`-based Appium assertion passes. The screen shows **1**. Rules that read only the tree and the
logs cannot see this. The repository's existing LLM failure analyzer does receive the screenshot, but it
is not what this benchmark measures.

## 2. Clean run (about 25 s)

```bash
npm run benchmark
```

Lines to point at:

```
[benchmark] dataset synthetic-cart-checkpoint v2.0.0, labels v2: 27 cases (synthetic fixtures, local run, no device)
V05_quantity_render_mismatch        visual_only_defect   fail/quantity_render_mismatch                 XX  pass                                ok  fail(quantity_render_mismatch)
B01_centre_bubble                   visual_only_defect   fail/checkout_button_occluded                 XX  fail(unexplained_step_failure)      ok  fail(checkout_button_occluded)
A02_screenshot_corrupt              abstain_expected     abstain/screenshot_unavailable                n/a pass                                ok  abstain(screenshot_unavailable) [SCREENSHOT_UNAVAILABLE(corrupt)]
tree_only        24  3    11       45.8%     16/24    16 (66.7%)    2 (8.3%)    40.9%           6 [V02_error_banner_not_in_tree, ... B03_half_cover_centre_visible]
tree_screenshot  27  0    26       96.3%     27/27    27 (100.0%)   7 (25.9%)   95.0%           0
[benchmark] tree_only identical input: H02_healthy_qty2, V02_error_banner_not_in_tree, ... B04_just_under_half_cover -> at most 2/9 right
[benchmark] known outcome mismatch V05_quantity_render_mismatch: deterministic checkout=passed, tree_only=pass, tree_screenshot=fail(quantity_render_mismatch). The deterministic result decides checkout success; the finding goes to triage.
[gate] PASSED 11/11 checks (gate v2.0.0)
```

Say this out loud:
- The `ceiling` column is the most any tree-only analyzer could get on this set: 16/24.
- Nine cases share one identical page source and log, so the gap is mostly built into the case mix.
- B01 shows what tree_only can do with the step error: it knows the step failed, but not why.

Then open `reports/multimodal-benchmark/index.html` and scroll to the V05 row. It shows the thumbnail,
both verdicts, and the evidence signal `V4_quantity_render`: `rendered_quantity_text` = `1` in region
`[128,206][176,224]`, against tree text `"2"`.

(The rows above are copied from a real local run, with two long lists shortened. The full output is in
`docs/quality/artifacts/final/benchmark-clean.txt`.)

## 3. Seeded failure (about 20 s)

```bash
npm run benchmark:seeded:healthy  # exit code 1
```

Lines to point at:

```
[gate] FAIL G10_healthy_cases_pass
        expected: 4 healthy cases x 2 modes all pass
        actual:   H01_healthy_qty1: tree_screenshot abstain/partial_occlusion_ambiguous; ...
[seed] failing checks match the seed expectation exactly
```

This seed makes the occlusion rule forget the button's own label, so every healthy cart looks partly
covered. Each seed file names the exact failing checks and cases. To check all three seeds, run
`npm run benchmark:seeded:verify` (exit 0, "OK: fails for exactly the named reasons" three times).

Optional, if time allows:
- `npm run benchmark:seeded` (V1 removed) fails G3, G5, G7 and G9.
- `npm run benchmark:seeded:mislabel` fails G1, G4 and G10 for V02. Accuracy alone (92.6%) would not catch that mislabel.

## Artifacts

| Path | What |
|---|---|
| `reports/multimodal-benchmark/index.html` | Self-contained HTML report (thumbnails, both modes, evidence, ceilings, identical-input groups, escaped page source) |
| `reports/multimodal-benchmark/results.json` | Scorecard (`multimodal-checkpoint-benchmark/v2`) |
| `reports/multimodal-benchmark/summary.txt` | Console summary |
| `allure-results/multimodal-benchmark/` | 55 Allure results (27 cases x 2 modes + gate) with screenshot, page source and evidence attached. The 3 n/a results are "skipped". `npm run benchmark:allure` builds `allure-report/multimodal-benchmark/` (needs Java) |
| `reports/multimodal-benchmark-seeded-<seed>/` | The same reports for a seeded run |
| `docs/quality/artifacts/final/` | Checked-in copies of the outputs from this session (sanitized paths) |

## Replay, synthetic, live

- Every input is a **synthetic fixture** (made-up package `com.synthetic.cart`), generated by
  `npm run benchmark:fixtures` and checked by hash on every run (G0). The step errors are synthetic too.
- Nothing is a replay of a real device session, and nothing is live. No device, no Appium server, no
  network and no model call. `OPENAI_API_KEY` is not read.
- The numbers above are from a **local** Windows run. The CI workflow `offline-quality.yml` runs the same
  commands. It was validated locally and has not run remotely yet.

## 4. What it proves, and what it does not (about 15 s)

It shows, on 27 hand-designed synthetic cases:
- Pixel rules over the screenshot name 10 visual-only defects that rules over the tree cannot see. For 4 of them (V01, V06, B01, B02) the tree rules know only that a step failed.
- It abstains with a `SCREENSHOT_UNAVAILABLE` marker when the screenshot is missing, corrupt or mismatched.
- The gate fails for exactly the named reasons when a rule regresses, a healthy case gets a false alarm, or a label is wrong.

It does not show:
- A field accuracy. The gap is mostly built into the case mix (ceiling 16/24), and the boundary cases are not held-out.
- Anything about real device screenshots. The extractor relies on the synthetic layout.
- Anything about the existing LLM analyzer or any vision model. The adapter is an interface only and was not run.
- Any device result. All four device lanes are blocked on this host.
- Integration. Nothing wires the benchmark into the WDIO hooks or the post-run analyzer yet.

The deterministic Appium/app result decides checkout success. The benchmark is diagnostic.

## Reset after recording

```bash
rm -rf reports/multimodal-benchmark* allure-results/multimodal-benchmark* allure-report/multimodal-benchmark*
```
