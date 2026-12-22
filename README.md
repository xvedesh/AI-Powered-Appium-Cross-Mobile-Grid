# AppiumSauceDemo

Mobile automation framework built with WebdriverIO v9, TypeScript, and Appium.

Configured targets (see [Lanes and status](#lanes-and-status) for what has actually been executed):
- `ios-native` via XCUITest
- `android-native` via UiAutomator2
- `ios-web` via mobile Safari
- `android-web` via mobile Chrome

Offline checks that need no device and no credentials: typecheck, unit tests with coverage, the E2E
declaration inventory, and the [offline multimodal checkpoint benchmark](docs/benchmark/multimodal-benchmark.md).

## Framework Overview

This framework is designed for one test suite to run across native mobile apps and mobile web with the same WebdriverIO + TypeScript foundation. It uses environment-aware configuration, platform-specific capabilities, and page objects to keep test code reusable while still handling iOS and Android differences where needed.

At a high level, the framework provides:
- cross-platform execution for iOS and Android
- support for both native app and mobile web flows
- page object based test design for maintainability
- Allure reporting for execution visibility
- an AI failure analysis agent that explains failed runs using captured artifacts
- an offline checkpoint benchmark (synthetic, not yet integrated) that compares two deterministic rule sets, page tree plus logs versus the same plus screenshot pixel signals, on hand-labelled synthetic cases

## Quick Start: Offline Checks (no device, no credentials)

Prerequisites: Node.js 24 and npm. Java 8+ is needed only for `npm run benchmark:allure`.
No emulator, simulator, Appium server, API key or network service is used. `OPENAI_API_KEY` is not
needed. The offline runners (unit tests, coverage, mutation probe, E2E inventory and the seeded-run
verifier) start their child processes through `scripts/offline-env.cjs`, which:
- removes `OPENAI_API_KEY`
- sets `POST_RUN_AI=false`
- points dotenv at a file that does not exist

Without the last step, `wdio.base.conf.ts`, which imports `dotenv/config` and is loaded by the config unit
tests, could put the key back from a local `.env`. A unit test checks this. The benchmark code never reads
the key. This covers the commands below. It does not cover running `node --test` or the benchmark CLI
directly in a shell that has the key set: unset it there yourself.

```bash
npm ci --ignore-scripts          # project deps; skips browser-driver download scripts
npm run typecheck                # tsc --noEmit
npm run test:unit                # node:test unit tests (analyzer rules, config/selector resolution, benchmark)
npm run test:unit:coverage       # same, with c8 line/branch coverage per lane (coverage/unit/)
npm run test:e2e:list            # lists the WDIO E2E tests via mocha --dry-run; NOT an execution
npm run benchmark                # offline multimodal benchmark; exit 0 when its gate passes
npm run benchmark:seeded         # seeded regression (visual rule removed); exits 1 for a named reason
npm run benchmark:seeded:mislabel   # seeded mislabelled case; exits 1 for a named reason
npm run benchmark:seeded:healthy # seeded false alarm on healthy carts; exits 1 for a named reason
npm run benchmark:seeded:verify  # checks that all three seeded commands fail exactly the checks and cases they name
npm run benchmark:allure         # optional: Allure HTML for the benchmark (needs Java)
```

Reports: `reports/multimodal-benchmark/index.html` (self-contained), `reports/multimodal-benchmark/results.json`,
`allure-results/multimodal-benchmark/`, `coverage/unit/coverage-lanes.json` and `reports/unit/junit.xml`.
CI runs the same commands in [.github/workflows/offline-quality.yml](.github/workflows/offline-quality.yml).

## Lanes and Status

| Lane | Command | Status (last checked 2026-12-21) | Requirement |
|---|---|---|---|
| Offline: typecheck, unit tests, coverage, benchmark | see Quick Start | executed locally; CI workflow added, not yet run remotely | Node 24 |
| android-native (emulator/device) | `npm run test:android:native` | blocked on the audit host: no Android SDK or emulator | Android SDK + `adb` + a running AVD/device, `ANDROID_HOME`; app `mda-2.2.0-25.apk` ([saucelabs/my-demo-app-android 2.2.0](https://github.com/saucelabs/my-demo-app-android/releases/tag/2.2.0)) in `ANDROID_APP_PATH`; Appium 3.2.0 + uiautomator2 7.0.0 come from `npm ci` |
| android-web (Chrome) | `npm run test:android:web` | blocked: no Android SDK or emulator | as android-native, plus Chrome on the device; targets the third-party site saucedemo.com (opt-in) |
| ios-native (simulator) | `npm run test:ios:native` | blocked: needs macOS | macOS + Xcode + a booted simulator; a "My Demo App.app" simulator build ([saucelabs/my-demo-app-ios](https://github.com/saucelabs/my-demo-app-ios/releases); version not pinned yet) in `IOS_APP_PATH`; xcuitest 10.24.2 comes from `npm ci` |
| ios-web (Safari) | `npm run test:ios:web` | blocked: needs macOS | macOS + Xcode + simulator; targets saucedemo.com (opt-in) |
| Vision-LLM adapter for the benchmark | `MULTIMODAL_VISION_LIVE=1 ...` | not run; awaiting owner approval for model spend | see [the benchmark doc](docs/benchmark/multimodal-benchmark.md#optional-vision-llm-adapter-not-run) |

Device lanes can run on a self-hosted runner through the manual workflow
[.github/workflows/device-lanes.yml](.github/workflows/device-lanes.yml). No device result is claimed
anywhere in this repository. The coverage and integrity audit with the exact blockers is in
[docs/quality/coverage-audit.md](docs/quality/coverage-audit.md).

## Multimodal Checkpoint Benchmark

`npm run benchmark` runs an offline benchmark on 27 synthetic cart-checkpoint cases. Each case has:
- a generated screenshot
- a UiAutomator2-style page source
- a checkpoint log with the expected values and the synthetic step error, if a step failed
- a hand-authored app-state label

It compares two deterministic rule sets on the same cases:
- `tree_only` reads the page source and the log.
- `tree_screenshot` adds pixel signals: pixel colours in the regions the page source points to, and reading of the dataset's own bitmap font. **It is not a vision model.**

Neither mode is the existing AI failure analysis agent below. That agent already sends the screenshot and
the error and stack to an LLM, and the benchmark does not evaluate it. The benchmark is **synthetic,
offline and not yet integrated**: it is not wired into the WDIO hooks or the post-run analyzer.

The cases include screens where the tree looks right but the screen is wrong:
- an overlay or keyboard over the checkout button
- an error banner that is not in the tree
- a blank, truncated or stale total
- the wrong quantity rendered

Some cases have abstention as the right answer:
- a missing, corrupt or mismatched screenshot
- a mid-transition dump
- partial occlusion

Four boundary cases test the "hidden checkout button" guideline (centre covered, or at least half covered).
The pixel rule was aligned with that guideline after these cases were added, so they are not held-out.

Every result carries evidence fields and a `SCREENSHOT_UNAVAILABLE` fallback marker when the screenshot
cannot be used.

Local demo result on this hand-designed set:
- tree_screenshot: 26/27 correct.
- tree_only: 11/24 correct. Three screenshot-only abstentions are not applicable to it.
- **Read these numbers together with the ceiling.** Many cases share byte-identical page source and log, so no tree-only analyzer can exceed 16/24 on this set. Most of the gap is built into the case mix.
- These are demo results, not estimates for real screens.

The known outcome mismatch is `V05_quantity_render_mismatch`: in this synthetic case the tree says 2 and
the screen shows 1, so the deterministic checkout passes while the user sees the wrong quantity. **The benchmark is diagnostic: the deterministic Appium/app result
decides checkout success.** Details, the labelling guideline, the gate and the limitations are in
[docs/benchmark/multimodal-benchmark.md](docs/benchmark/multimodal-benchmark.md). A demo script is in
[docs/demo/DEMO.md](docs/demo/DEMO.md).

## AI Failure Analysis Agent

This project includes an AI agent for post-run failure diagnosis. Its job is not to generate tests or drive the device live during execution. Instead, it reviews failure artifacts after a test fails and adds a structured technical analysis to the run output and Allure report.

What the agent does:
- reads the failure message, stack trace, execution metadata, page source XML, and screenshot when available
- extracts useful failure signals such as suspicious locators, context issues, timeout patterns, and likely framework touchpoints
- classifies the failure into categories like `locator_issue`, `synchronization_issue`, `interaction_issue`, `context_issue`, `environment_issue`, `data_issue`, `app_bug`, or `framework_issue`
- returns a probable root cause, confidence score, likely ownership, evidence, and recommended next actions
- saves the analysis as text and JSON artifacts and injects it into the matching Allure result

Benefits of the agent:
- reduces manual triage time after failed runs
- gives a more consistent first diagnosis across teams
- helps separate automation problems from app, backend, or infrastructure issues
- makes Allure reports more useful because the failure explanation is attached directly to the test result
- supports demo and local debugging workflows without changing the actual test logic

## How the Agent Is Implemented

The implementation is a lightweight post-run analysis pipeline:

1. When a test fails, the framework stores failure artifacts such as the error details, screenshot, XML source, device data, and execution context in a manifest.
2. `test/util/postRunAIAnalyzer.ts` scans pending manifests after execution.
3. `test/util/ai/FailureAnalysisAgent.ts` builds the AI input from those artifacts and sends it through `test/util/AIService.ts`.
4. The OpenAI request uses a strict prompt that asks for JSON-only output with a fixed schema so the response can be parsed safely.
5. The analysis is normalized, saved as `_analysis.txt` and `_analysis.json`, and then attached to the matching Allure result entry.
6. If AI is disabled or the response cannot be parsed, the framework falls back to rule-based analysis so the report still contains a useful diagnosis.

## How It Works in Practice

The agent is enabled only when `OPENAI_API_KEY` is available, and the post-run step runs only with `POST_RUN_AI=true`. The offline checks above never need the key. During a run, the tests execute normally. After the run, if `POST_RUN_AI=true`, the framework waits for failure analysis to complete before generating the report. This ensures the AI diagnosis is already written into `allure-results/<platform>` and shows up inside the final Allure report.

This design keeps the framework readable and predictable:
- test execution remains standard WebdriverIO + Appium
- AI is isolated to post-run diagnostics
- the suite still works without AI, because fallback logic is built in
- report generation stays compatible with normal Allure workflows

## Run Commands

Primary scripts:

```bash
npm run test:ios:native
npm run test:android:native
npm run test:ios:web
npm run test:android:web
```

Fresh runs:

```bash
npm run test:ios:native:fresh
npm run test:android:native:fresh
npm run test:ios:web:fresh
npm run test:android:web:fresh
```

Demo runs with automatic AI analysis, report generation, and report opening. These scripts set
`POST_RUN_AI=true`, so with `OPENAI_API_KEY` set they call the model after the run. They are device
runs; none of the offline commands above uses them:

```bash
npm run test:ios:native:demo
npm run test:android:native:demo
npm run test:ios:web:demo
npm run test:android:web:demo
```

Parallel demo runs with one consolidated report opened at the end:

```bash
npm run test:native:parallel:demo
npm run test:web:parallel:demo
```

Single-spec execution:

```bash
npm run test:ios:native -- --spec ./test/specs/auth.spec.ts
npm run test:android:native -- --spec ./test/specs/purchaseOneItem.spec.ts
npm run test:ios:web -- --spec ./test/specs/auth.spec.ts
npm run test:android:web -- --spec ./test/specs/purchaseOneItem.spec.ts
```

Single-spec execution with fresh cleanup:

```bash
npm run test:ios:native:fresh -- --spec ./test/specs/auth.spec.ts
npm run test:android:native:fresh -- --spec ./test/specs/purchaseOneItem.spec.ts
npm run test:ios:web:fresh -- --spec ./test/specs/auth.spec.ts
npm run test:android:web:fresh -- --spec ./test/specs/purchaseOneItem.spec.ts
```

Backward-compatible aliases:
- `npm run test:ios` -> `test:ios:native`
- `npm run test:android` -> `test:android:native`

Spec files:

| Spec | Flow | Lanes it can pass on | Executed? |
|---|---|---|---|
| `test/specs/auth.spec.ts` | login reaches the catalog | android-native, ios-native (web page objects do not navigate yet) | not executed in this audit (no device) |
| `test/specs/purchaseOneItem.spec.ts` | add one item and check out | android-native only (iOS/web catalog page objects are stubs) | not executed (no device) |
| `test/specs/authFailure.spec.ts` | empty username, empty password, locked user | android-native; other lanes skip with a reason | authored, not executed (no device) |
| `test/specs/cart.spec.ts` | cart contents, quantity +/-, removal | android-native; other lanes skip | authored, not executed (no device) |
| `test/specs/checkoutValidation.spec.ts` | required-field errors on the checkout form | android-native; other lanes skip | authored, not executed (no device) |
| `test/specs/interruptionResume.spec.ts` | background/resume keeps the cart | android-native; other lanes skip | authored, not executed (no device) |

Which flows each lane supports is defined once, in `FLOW_SUPPORT` in `test/pageobjects/pageVariant.ts`.
Android selectors were checked against the My Demo App 2.2.0 source, not on a device.

## Allure Reports

Single-platform report:

```bash
npx allure generate allure-results/ios-native --clean -o allure-report/ios-native
npx allure open allure-report/ios-native

npx allure generate allure-results/android-native --clean -o allure-report/android-native
npx allure open allure-report/android-native

npx allure generate allure-results/ios-web --clean -o allure-report/ios-web
npx allure open allure-report/ios-web

npx allure generate allure-results/android-web --clean -o allure-report/android-web
npx allure open allure-report/android-web
```

Single-platform temporary report:

```bash
npx allure serve allure-results/ios-native
npx allure serve allure-results/android-native
npx allure serve allure-results/ios-web
npx allure serve allure-results/android-web
```

Consolidated native report:

```bash
npm run test:ios:native:fresh & npm run test:android:native:fresh & wait
npx allure generate allure-results/ios-native allure-results/android-native --clean -o allure-report/consolidated
npx allure open allure-report/consolidated
```

Temporary consolidated native report:

```bash
npm run test:ios:native:fresh & npm run test:android:native:fresh & wait
npx allure serve allure-results/ios-native allure-results/android-native
```

Consolidated web report:

```bash
npm run test:ios:web:fresh & npm run test:android:web:fresh & wait
npx allure generate allure-results/ios-web allure-results/android-web --clean -o allure-report/consolidated
npx allure open allure-report/consolidated
```

Temporary consolidated web report:

```bash
npm run test:ios:web:fresh & npm run test:android:web:fresh & wait
npx allure serve allure-results/ios-web allure-results/android-web
```

## Environment Variables

Core:

```env
TEST_ENV=qa
DEFAULT_PLATFORM=android-native

# Preferred shared Appium server
APPIUM_SERVER=http://127.0.0.1:4723

# Optional per-platform overrides
IOS_APPIUM_SERVER=http://127.0.0.1:4723
ANDROID_APPIUM_SERVER=http://127.0.0.1:4725/wd/hub
```

Native app paths:

```env
IOS_APP_PATH="/absolute/path/My Demo App.app"
ANDROID_APP_PATH="/absolute/path/mda.apk"
```

Common optional variables:

```env
IOS_DEVICE_NAME="iPhone 14 Pro Max"
IOS_PLATFORM_VERSION=16.2
ANDROID_DEVICE_NAME="Pixel 7 Pro"
ANDROID_PLATFORM_VERSION=13
ANDROID_APP_PACKAGE=com.saucelabs.mydemoapp.android   # used for app reset/background in cart specs
ANDROID_CHROMEDRIVER_AUTODOWNLOAD=true                # opt-in (default false), android-web only: passes --allow-insecure uiautomator2:chromedriver_autodownload to the Appium service, which downloads and runs a chromedriver binary
MOBILE_LOCKED_USER=alice@example.com                  # public demo account shown on the app's login screen
OPENAI_API_KEY="<your-api-key>"
OPENAI_FAILURE_ANALYSIS_MODEL="gpt-4o-mini"
POST_RUN_AI=true
AUTO_GENERATE_ALLURE_REPORT=true
AUTO_OPEN_ALLURE_REPORT=true
```

Notes:
- `DEFAULT_PLATFORM` is used by the generic `wdio.conf.ts` entrypoint.
- `PLATFORM` is resolved at runtime by the platform-specific configs.
- `TEST_ENV` falls back to `NODE_ENV` and defaults to `qa`.
- `OPENAI_API_KEY` enables the AI failure analysis agent. It is optional and never needed by the offline checks or CI.
- `OPENAI_FAILURE_ANALYSIS_MODEL` is optional and defaults to `gpt-4o-mini`.
- `POST_RUN_AI=true` waits for post-run AI analysis to finish so the diagnosis is written into `allure-results/<platform>` before report generation.
- `AUTO_GENERATE_ALLURE_REPORT=true` generates the platform report automatically at the end of the run.
- `AUTO_OPEN_ALLURE_REPORT=true` opens the generated platform report automatically after generation. This is intended for local demo use, not CI.
- For parallel showcase runs, prefer one consolidated `allure generate` + `allure open` command after both runs finish instead of auto-opening each platform report separately.

## Appium Server URL and Base Path

The framework supports both root-path and `/wd/hub` Appium URLs.

Examples:
- `APPIUM_SERVER=http://127.0.0.1:4723`
- `ANDROID_APPIUM_SERVER=http://127.0.0.1:4725/wd/hub`

The server URL is parsed into `hostname`, `port`, and `path`, which avoids Android routing issues when Appium is started with `--base-path /wd/hub`.

The URL and base path apply to an explicitly configured (remote or manually started) server. Without
one, `@wdio/appium-service` starts Appium itself on base path `/` and sets that path on every capability,
so the config uses `/` too, and the log says so.

## TEST_ENV Switching

```bash
TEST_ENV=qa npm run test:ios:web
TEST_ENV=stage npm run test:ios:web
```

Available sample env configs:
- `test/config/envs/qa.ts`
- `test/config/envs/stage.ts`

## Android Setup

Configure these on the machine where Appium runs.

Requirements:
- Android SDK
- `ANDROID_HOME` or `ANDROID_SDK_ROOT`
- `adb` in `PATH`
- Appium with `uiautomator2` (Appium 3.2.0 and appium-uiautomator2-driver 7.0.0 are project devDependencies)
- connected device or running emulator
- demo app pinned to Sauce Labs My Demo App Android **2.2.0** (`mda-2.2.0-25.apk`, 17,931,946 bytes) from
  https://github.com/saucelabs/my-demo-app-android/releases/tag/2.2.0, with its path in `ANDROID_APP_PATH`

Suggested shell configuration:

```bash
export ANDROID_SDK_ROOT="$HOME/Library/Android/sdk"
export ANDROID_HOME="$ANDROID_SDK_ROOT"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

Reload and verify:

```bash
source ~/.zshrc
echo $ANDROID_HOME
echo $ANDROID_SDK_ROOT
which adb
adb version
adb devices
$ANDROID_HOME/emulator/emulator -list-avds
```

Start an emulator if needed:

```bash
$HOME/Library/Android/sdk/emulator/emulator -avd <AVD_NAME>
```

Start Appium:

```bash
appium -p 4725 --base-path /wd/hub
```

Check status:

```bash
curl http://127.0.0.1:4725/wd/hub/status
```

## iOS Setup

Configure these on the machine where Appium runs.

Requirements:
- macOS
- Xcode
- Xcode Command Line Tools
- Appium with `xcuitest` (appium-xcuitest-driver 10.24.2 is a project devDependency)
- iOS Simulator
- a "My Demo App.app" simulator build from https://github.com/saucelabs/my-demo-app-ios/releases. The
  version is not pinned yet. Record the one you use, and its path in `IOS_APP_PATH`.

Verify tooling:

```bash
xcodebuild -version
xcrun simctl list devices
appium driver list --installed
```

Configure Xcode:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
xcode-select -p
sudo xcodebuild -license accept
```

Install the Appium driver if needed:

```bash
appium driver install xcuitest
```

Boot the simulator:

```bash
xcrun simctl boot "iPhone 14 Pro Max"
open -a Simulator
xcrun simctl list devices | grep Booted
```

Start Appium:

```bash
appium -p 4723 --base-path /wd/hub
```

Check status:

```bash
curl http://127.0.0.1:4723/wd/hub/status
```

## Config Layout

- shared config: `wdio.base.conf.ts`
- platform entry configs:
  - `wdio.ios.native.conf.ts`
  - `wdio.android.native.conf.ts`
  - `wdio.ios.web.conf.ts`
  - `wdio.android.web.conf.ts`
- capability configs:
  - `test/config/caps/ios.native.caps.ts`
  - `test/config/caps/android.native.caps.ts`
  - `test/config/caps/ios.web.caps.ts`
  - `test/config/caps/android.web.caps.ts`

## Notes

- Keep secrets out of the repo.
- Keep `.env` local.
- The current framework is still under development; cloud execution documentation will be added later.
- `PageFactory` routes mobile web targets to `test/pageobjects/web/*` based on `browserName`.
- CI: `.github/workflows/offline-quality.yml` runs the offline checks on every push and pull request.
  `.github/workflows/device-lanes.yml` is manual and self-hosted only. Both have been validated locally
  and have not yet run remotely.
