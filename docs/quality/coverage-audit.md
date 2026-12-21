# Coverage and integrity audit (Task 1)

Scope: Task 1 only (baseline repairs and coverage gaps). The multimodal benchmark (Task 2) is
documented separately in [`docs/benchmark/multimodal-benchmark.md`](../benchmark/multimodal-benchmark.md).

| Item | Value |
|---|---|
| Repository | https://github.com/xvedesh/AI-Powered-Appium-Cross-Mobile-Grid |
| Baseline | `main` @ `14eb586e331c` ("Corrected checkout data"), verified as the remote default-branch head on 2026-12-21 |
| Work branch | `feature/multimodal-mobile-benchmark` |
| Audit date | 2026-12-21 |
| Host | Windows 11 Pro, Node 24.13.0, npm 11.11.0. No adb, Android SDK, emulator, Xcode, iOS simulator or global Appium. |
| Install | `npm ci --ignore-scripts` (lifecycle scripts skipped so no browser-driver binaries are downloaded; nothing offline needs them) |
| Labels | Every result below is **local**, on **synthetic** inputs. Nothing here is remote CI or a device run. |

## 1. Commands run (baseline sources) and exit codes

| # | Command | Exit | Result | Evidence |
|---|---|---|---|---|
| B1 | `npx tsc --noEmit -p tsconfig.json` | **2** | 2 type errors (see F1) | [baseline/typecheck.txt](artifacts/baseline/typecheck.txt) |
| B2 | `npm run test:unit:ai` (node:test, 4 tests) | 0 | 4 passed / 0 failed | [baseline/unit-tests.txt](artifacts/baseline/unit-tests.txt), [junit](artifacts/baseline/unit-tests.junit.xml) |
| B3 | `npx c8 node -r ts-node/register/transpile-only --test "test/util/ai/*.test.ts"` | 0 | coverage, see section 5 | [baseline/coverage-c8.txt](artifacts/baseline/coverage-c8.txt) |
| B4 | `npx wdio run ./wdio.android.native.conf.ts` | 1 | blocked at config load: `ANDROID_APP_PATH (or APP_PATH) is required` | [baseline/device-lane-android.native.txt](artifacts/baseline/device-lane-android.native.txt) |
| B5 | `npx wdio run ./wdio.ios.native.conf.ts` | 1 | blocked at config load: `IOS_APP_PATH (or APP_PATH) is required` | [baseline/device-lane-ios.native.txt](artifacts/baseline/device-lane-ios.native.txt) |
| B6 | `npx wdio run ./wdio.android.web.conf.ts` | 1 | local Appium 3.2.0 started; session refused: `Neither ANDROID_HOME nor ANDROID_SDK_ROOT environment variable was exported`; 0 tests ran; Appium process tree killed by the service | [baseline/device-lane-android.web.txt](artifacts/baseline/device-lane-android.web.txt) |
| B7 | `npx wdio run ./wdio.ios.web.conf.ts` | 1 | session refused: `Could not determine iOS SDK version: 'xcrun' executable is not found`; 0 tests ran | [baseline/device-lane-ios.web.txt](artifacts/baseline/device-lane-ios.web.txt) |
| B8 | `node scripts/list-e2e-specs.mjs` (mocha `--dry-run`, run on baseline sources) | 0 | 2 E2E declarations in 2 spec files, **not executed** | [baseline/e2e-declarations-dry-run.txt](artifacts/baseline/e2e-declarations-dry-run.txt) |
| B9 | `node scripts/audit/mutation-probe.mjs --root <baseline worktree> --tests "test/util/ai/*.test.ts"` | 0 | **1 of 12** applicable targeted mutants killed | [baseline/mutation-probe.txt](artifacts/baseline/mutation-probe.txt) |

`OPENAI_API_KEY` was removed from the environment for every command. No model call was made.

## 2. Inventory

Counts are from runner output (node:test spec/JUnit reporter, WDIO launcher summary). E2E
"declared" counts come from `mocha --dry-run` and are declarations, not executions.

| Suite | Lane | Discovered | Executed | Passed | Failed | Skipped | Blocked |
|---|---|---|---|---|---|---|---|
| Analyzer unit tests (baseline) | local, node:test | 4 | 4 | 4 | 0 | 0 | 0 |
| TypeScript build gate (baseline) | local | 1 | 1 | 0 | **1** | 0 | 0 |
| WDIO E2E android-native | device | 2 | 0 | 0 | 0 | 0 | 2 (no app, no SDK/emulator) |
| WDIO E2E android-web | device | 2 | 0 | 0 | 0 | 0 | 2 (no SDK/emulator) |
| WDIO E2E ios-native | device | 2 | 0 | 0 | 0 | 0 | 2 (no macOS/Xcode, no app) |
| WDIO E2E ios-web | device | 2 | 0 | 0 | 0 | 0 | 2 (no macOS/Xcode) |
| **After Task 1:** unit tests | local, node:test | 46 | 46 | 46 | 0 | 0 | 0 |
| **After Task 1:** TypeScript build gate | local | 1 | 1 | 1 | 0 | 0 | 0 |
| **After Task 1:** WDIO E2E (each of 4 lanes) | device | 10 | 0 | 0 | 0 | 0 | 10 |
| First review follow-up + Task 2: unit tests | local, node:test | 101 | 101 | 101 | 0 | 0 | 0 |
| **Final branch head** (second review follow-up): unit tests | local, node:test | 114 | 114 | 114 | 0 | 0 | 0 |

The 8 new E2E tests are **authored but not executed (no device)**. They typecheck and load, and
they are not counted as passing coverage anywhere in this repository.

## 3. Integrity findings

Each finding was shown by inspecting and exercising the code, not by grep alone. "Source-verified"
means checked against the demo app's own source at tag `2.2.0`
(`github.com/saucelabs/my-demo-app-android`, layout XML and `LoginFragment.java`), read-only;
it is **not** device-verified.

| ID | Finding | How it was shown | Status |
|---|---|---|---|
| F1 | The TypeScript build was red. `appium:chromedriverAutodownload` is not a UiAutomator2 capability: chromedriver autodownload is an Appium **server** feature (`--allow-insecure uiautomator2:chromedriver_autodownload`, UiAutomator2 driver README), so the cap was silently ignored. Also an unused `browser` import. | B1 exit 2 | Repaired: the env var `ANDROID_CHROMEDRIVER_AUTODOWNLOAD` now maps to the server flag through `resolveAppiumServiceArgs()` for android-web, and it is unit-tested. After the second review it is **opt-in (default false)**. The flag enables an Appium *insecure* feature that downloads and runs a chromedriver binary, so a default of true would have switched that on for every android-web run. |
| F2 | The login test's final assertion could not fail on a failed login. `AndroidHomePage.isPageLoaded()` waits for `~Container for fragments`, which is the activity-level fragment host (`activity_main.xml`) and is present on every screen, the login screen included. `isPageLoaded()` returns `true` or throws, so `expect(true).toBe(true)` is a wait, not a state check. | Source-verified | Repaired: the anchor is now `productRV`, which exists only in `fragment_product_catalog.xml`. Not device-verified. |
| F3 | The Android `login()` / `getErrorMessage()` selectors (`description("test-Username")`, `test-Password`, `test-Error message`) belong to a different Sauce Labs sample app. My Demo App 2.2.0 uses `nameET`, `passwordET`, `nameErrorTV`, `passwordErrorTV`. Neither method was called by any spec, so the breakage was invisible. `PRODUCT_LABEL` (`test-PRODUCTS`) had the same problem. | Source-verified | Repaired with resource ids. Not device-verified. |
| F4 | There was no coverage of auth failure, cart contents/quantity, removal, checkout validation or interruption. `USERS.INVALID/LOCKED/EMPTY` exist but are unused. `USERS.INVALID.error` ("Provided credentials do not match...") does not exist in My Demo App Android 2.2.0, which accepts any non-empty username/password except `alice@example.com` (`LoginFragment.loginWithEmail`). `USERS.LOCKED.error` uses the web (Swag Labs) wording with a comma. | Source-verified | New specs and `test/data/authFailures.ts` (with source-verified messages). `users.ts` left unchanged (web lanes still use it). |
| F5 | iOS and web purchase/cart flows are stubs: `ios.catalog.page.ts` and `web.catalog.page.ts` throw "not implemented" for every method. `selectCatalogMenuItem()` is an empty no-op on iOS and web, and `openMenu()`/`selectLoginMenuItem()` are no-ops on web. On the web lanes `auth.spec.ts` never navigates to `ENV.baseUrl` (only `login()` does, and the spec does not call it), so its first step waits for `.title` on a blank page. In short, the purchase spec cannot pass on 3 of 4 lanes, and the auth spec cannot pass on the 2 web lanes. | Static inspection; not executed | Not repaired (implementations need a device to verify). Made explicit: `FLOW_SUPPORT` in `test/pageobjects/pageVariant.ts`. New specs skip visibly with the reason on unsupported lanes. |
| F6 | The analyzer's fallback classifier gave false positives on real native artifacts. Its keyword haystack included `execution.currentContext` (always `NATIVE_APP` on native, which matched the context rule) and the raw page-source XML (UiAutomator2 bounds such as `[500,1500]` contain `500`/`404`; labels like "My Account" matched `account`). As a result, a plain assertion mismatch was classified as `context_issue`, `data_issue` or **`app_bug` with `isLikelyProductBug: true`**. | [analyzer-false-positive-probe.txt](artifacts/baseline/analyzer-false-positive-probe.txt) and 2 regression tests failing on baseline | Repaired: keyword rules use error name, message and stack only. Status codes are word-bounded. |
| F7 | A crash/ANR dialog in the page source lost to the "element could not be located" symptom (classified `locator_issue`). | Regression test failing on baseline | Repaired: a structural crash/ANR dialog rule runs first. It needs the framework button ids (`android:id/aerr_*`) plus the dialog title, so app copy such as "Timer has stopped" does not match. A System UI dialog is classified as `environment_issue`/`infra`. The structural match came from the review follow-up. |
| F8 | The malformed-locator detection was overfit to its own test fixture. It only matched the literal typo `yell.,k` used in the unit test, and the expected product name was a duplicated literal. Any other malformed literal went undetected. | Regression test failing on baseline | Repaired: a generic glued-punctuation heuristic (`isMalformedLocatorText`), and the expected name comes from `CHECKOUT_DATA`. |
| F9 | The existing unit tests executed code without pinning most decisions. A probe with 14 hand-written **targeted mutants** checked this. It is not a mutation-testing tool and gives no mutation score. The mutants cover confidence clamping, enum validation, ownership, four removed rules and both locator hints. The baseline suite **killed 1 of the 12** that apply to it. In particular, the existing locator test survives disabling either hint, because each hint alone is enough. | [baseline/mutation-probe.txt](artifacts/baseline/mutation-probe.txt) | After: **14/14 killed**. The two extra mutants reintroduce the F6 bugs. [after/mutation-probe.txt](artifacts/after/mutation-probe.txt). Since the second review, a mutant counts as killed only when the run completes and reports a failing test. A timeout, signal or crash is recorded as `error`, and the mutated file is restored on Ctrl+C. Final head: **14/14 killed, 0 survived, 0 errors** with the 114-test suite ([final/mutation-probe.txt](artifacts/final/mutation-probe.txt)). |
| F10 | `DataManager.cleanupUser()` logged `[CLEANUP]: Success.` without doing anything (a log-only placeholder that reports a fake success). `resetApp()` targeted `io.appium.android.apis` (Appium ApiDemos), not the app under test. Both are unused by specs. | Inspection | Repaired: the log now states the step was skipped. The app id is parameterized and defaults to `com.saucelabs.mydemoapp.android`. |
| F11 | Retries and flake masking were checked and none found. `mochaOpts.retries` is 0 (now asserted by a unit test). No `.skip`/`.only`/`xit` existed at baseline. `test/pageobjects/secure.page.ts` is unused WDIO template boilerplate. | Inspection plus unit test | Kept as is. |
| F12 | In local mode the config logged `Appium path=/wd/hub` for Android, but `@wdio/appium-service` starts Appium with `--base-path /` and the session goes to `POST /session` (B6 log). The log line was misleading. The first-round unit test still asserted `/wd/hub` for local mode. | B6 log; `@wdio/appium-service` sets the capability path from its `basePath` arg | Repaired in the second review. Local mode now sets `path: '/'` and logs it as the service's base path. Remote servers keep the `/wd/hub` default for Android. The unit test asserts both. |
| F13 | The post-run AI agent constructs an OpenAI client whenever `OPENAI_API_KEY` exists. It is reached only when `POST_RUN_AI=true` (lazy `require` in `onComplete`), so it is already opt-in. The `*:demo` npm scripts set `POST_RUN_AI=true` (pre-existing), so they would call the model; none was run. Offline isolation:<br>- The offline runners start children through `scripts/offline-env.cjs`. It removes the key, sets `POST_RUN_AI=false` and points `DOTENV_CONFIG_PATH` at a missing file.<br>- The dotenv step is needed because `wdio.base.conf.ts` imports `dotenv/config`, and the config unit tests load it, so a local `.env` could otherwise restore the key.<br>- `test/unit/offlineEnv.test.ts` checks that a `.env` is not read. | Inspection; unit test | No `*:demo` script and no model call was run in this session. |

## 4. Coverage matrix (critical mobile workflows)

Execution status is per lane: **A-N** android-native, **A-W** android-web, **I-N** ios-native, **I-W** ios-web.
"Authored" means the test is written and typechecks but has not run on any device.

| Workflow / rule | Expected assertions | Baseline tests | Gap | Repair | Status |
|---|---|---|---|---|---|
| Login success | Lands on the catalog after login, not just "an activity exists" | `auth.spec.ts` (weak anchor, F2) | Assertion cannot fail | Catalog-specific anchor | Authored fix; not executed (all lanes blocked) |
| Auth failure: empty username | `nameErrorTV` = "Username is required"; still on login | none | Missing | `authFailure.spec.ts` | A-N authored; I-N/A-W/I-W skip with reason |
| Auth failure: empty password | `passwordErrorTV` = "Enter Password" | none | Missing | `authFailure.spec.ts` | as above |
| Auth failure: locked user | `passwordErrorTV` = "Sorry this user has been locked out." | none | Missing | `authFailure.spec.ts` | as above |
| Cart contents | exactly 1 line, title = product, qty 1, line price = detail price, total = price, "1 item", badge 1 | none (purchase spec adds to cart but asserts nothing about it) | Missing | `cart.spec.ts` #1 | A-N authored; others skip |
| Cart quantity | + makes qty 2, "2 items", total = 2 x price in cents; - restores it | none | Missing | `cart.spec.ts` #2 | A-N authored |
| Cart removal | "No Items" empty state, badge 0 | none | Missing | `cart.spec.ts` #3 | A-N authored |
| Checkout validation | no errors before submit; all 5 required-field errors after "To Payment"; payment form not reached | none | Missing | `checkoutValidation.spec.ts` | A-N authored |
| Interruption/resume | `mobile: backgroundApp` 3 s, app state 4 (foreground) afterwards, badge and cart line preserved | none | Missing | `interruptionResume.spec.ts` | A-N authored |
| Purchase happy path | review page shown, complete page shown | `purchaseOneItem.spec.ts` | No assertion on order contents or total; iOS/web stubs (F5) | Unchanged (deferred; cart contents now covered by `cart.spec.ts`) | Not executed |
| Test isolation | each test starts with empty cart / logged out | none (state leaked between tests in a session) | Missing | `resetAppState()` (`mobile: clearApp` + `activateApp`) in `beforeEach` | A-N authored |
| Asynchronous UI updates | badge, quantity, total and validation errors are read after they settle | n/a | Review finding: reads straight after a tap could flake | `pollUntil` / `pollUntilEquals` (`test/util/pollUntil.ts`) wait for the expected value and assert on the last observed value; the checkout spec waits for the form before asserting "no errors" | helper **executed: pass** (3 unit tests); specs authored |
| Page-object routing | browserName means web; native iOS/Android by traits | none | Untested | `resolvePageVariant` unit tests | **Executed: pass** |
| Platform/flow support honesty | unsupported flows reported with a reason | none | Silent stubs | `FLOW_SUPPORT` and `skipUnlessFlowSupported` with unit tests | **Executed: pass** |
| Config: platform, server URL, base path, remote/local service, env aliases, caps | Values per env, fail-fast without app path | none | Untested | `test/unit/config.resolution.test.ts` (11 tests) | **Executed: pass** |
| Selector strategy | new and repaired Android selectors are `id=` / `~` only, MDA id format | none | Untested | `pageVariant.test.ts` | **Executed: pass** |
| Analyzer: classification rules (11 categories/paths) | category, owner, flaky, product-bug, confidence | 3 of 11 paths | 8 paths untested; F6–F8 bugs | `failureAnalysis.branches.test.ts` (22 tests). Assertions such as `confidenceScore === 0.82` pin the rules' hand-set constants. They are characterization checks, not evidence of calibration. | **Executed: pass** |
| Analyzer: signal extraction | locator strategy, malformed/mismatch hints, stack frame | 1 test (overfit, F8) | Hints unpinned | `failureSignalExtractor.test.ts` (5 tests) | **Executed: pass** |
| Analyzer: prompt boundedness | JSON-only schema, XML 6000 / stack 4000 chars, no screenshot bytes inlined | none | Untested | 1 test | **Executed: pass** |

Platform coverage after Task 1 (E2E): android-native 10 declared and authored, not executed.
ios-native, android-web and ios-web: 2 original declarations each plus 8 new ones that skip by
design (`FLOW_SUPPORT`), none executed. No platform success is claimed for any lane.

## 5. Line and branch coverage (c8)

Tool: c8 10.1.3 (V8 coverage, istanbul `json-summary`). Config: [`.c8rc.json`](../../.c8rc.json)
(`all: true`, so files no test loads are counted at 0%). Lane grouping:
[`scripts/coverage-lanes.mjs`](../../scripts/coverage-lanes.mjs).
Baseline command: B3. After command: `npm run test:unit:coverage`.

**No coverage threshold is enforced.** There is no c8 `check-coverage`. The numbers are reported, and CI
fails only on failing tests, the benchmark gate and the seeded checks. The script prints this on every run.

The config lane is also reported without `test/config/constants.ts`. That file is mostly selector and
data literals, whose lines count as covered as soon as the module is imported.

| Lane (separate denominator) | Files | Baseline lines | Baseline branches | After Task 1 lines | After Task 1 branches |
|---|---|---|---|---|---|
| `analyzer`: `failureAnalysis.utils.ts`, `failureSignalExtractor.ts`, `failureAnalysis.prompt.ts` | 3 | 58.08% (266/458) | 43.75% (35/80) | **100% (486/486)** | **93.15% (136/146)** |
| `config`: `test/config/**`, `test/pageobjects/pageVariant.ts` (pure modules) | 11 → 12 | 0% (0/322) | 0% (0/11)* | **99.65% (567/569)** | **95.56% (86/90)** |
| Device code: specs, page objects (except `pageVariant.ts`), `ContextCollector`, WDIO hooks | — | unmeasured | unmeasured | unmeasured | unmeasured |
| Live-provider code: `AIService`, `FailureAnalysisAgent`, `postRunAIAnalyzer` | — | unmeasured | unmeasured | unmeasured | unmeasured |

\* Caveats. V8 reports branches only for code that ran, so branch denominators grow as more code
runs. The baseline and after branch percentages are therefore not over identical denominators.
For files no test loads, c8 `all: true` emits placeholder branch counts. Line totals also changed
because the repaired files are longer. 100% lines does not mean every behavior is asserted. The
targeted mutants (F9) are a stronger signal, but only for the 14 decisions they probe. Evidence: [baseline/coverage-lanes.json](artifacts/baseline/coverage-lanes.json),
[after/coverage-lanes.json](artifacts/after/coverage-lanes.json).

## 6. Regression proof per gap

The new analyzer tests were run unchanged against the **baseline sources** (a separate git
worktree at `14eb586`). The regression tests fail there for the named reason, and every
characterization test passes (23 tests: 18 pass, 5 fail). The fifth failure is the System UI dialog
test, which covers behaviour baseline did not have. The same tests pass on the repaired sources. Evidence: [regression-proof-new-tests-on-baseline-sources.txt](artifacts/baseline/regression-proof-new-tests-on-baseline-sources.txt).

| Gap | Test | Baseline outcome (expected vs actual) |
|---|---|---|
| F6 context false positive | `regression: an assertion mismatch on a native run is not classified as context_issue...` | `notEqual('context_issue')` failed: actual `context_issue` |
| F6 XML false positive | `regression: bounds numbers inside page-source XML do not turn a failure into app_bug or data_issue` | `notEqual('data_issue')` failed: actual `data_issue` (bounds-only XML gives `app_bug`, see probe) |
| F7 crash dialog | `regression: an Android crash dialog in the page source wins over the element-not-found symptom` | expected `app_bug`, actual `locator_issue` |
| F7 System UI dialog | `a System UI crash/ANR dialog is a device-health (environment) problem, not an app defect` | expected `environment_issue`, actual `locator_issue` |
| F8 overfit malformed rule | `regression: a malformed product literal other than the demo typo is detected` | `locator_text_malformed` hint missing (actual `false`) |
| F1 build | `npm run typecheck` | baseline exit 2, after exit 0 |
| F9 weak assertions | targeted mutants | baseline 1/12 killed, after 14/14 killed |
| F2–F5 device-level gaps | new specs | **Cannot be proven without a device.** Selectors are source-verified only. |

## 7. Before and after

| Measure | Baseline | After Task 1 | Final branch head |
|---|---|---|---|
| Typecheck | exit 2 (2 errors) | exit 0 | exit 0 |
| Unit tests (executed / passed) | 4 / 4 | 46 / 46 | 114 / 114 |
| Targeted mutants killed | 1 / 12 | 14 / 14 | 14 / 14 (0 survived, 0 errors) |
| Analyzer lane lines / branches | 58.08% / 43.75% | 100% / 93.15% | 100% (503/503) / 93.42% (142/152) |
| Config lane lines / branches | 0% / 0% | 99.65% / 95.56% | 99.67% (597/599) / 95.96% (95/99), including `test/util/pollUntil.ts` |
| Config lane without `constants.ts` | n/a | n/a | 99.47% (378/380) / 95.79% (91/95) |
| Benchmark lane lines / branches (Task 2, new code) | n/a | n/a | 99.82% (3271/3277) / 95.64% (966/1010) |
| Coverage threshold enforced | none | none | none (reported only) |
| E2E declarations (not executed) | 2 in 2 files | 10 in 6 files | 10 in 6 files |
| E2E executed on any device | 0 | 0 | 0 |

After-Task-1 evidence: [after/](artifacts/after/) (typecheck, spec output and JUnit, coverage, mutation probe, E2E inventory).
Final-head evidence: [final/](artifacts/final/). The final column includes:
- both review follow-ups: the structural crash-dialog rule, `pollUntil`, offline isolation, the opt-in chromedriver flag and the local base path
- the Task 2 benchmark tests

The 114 tests break down as: config 11, analyzer branches 22, analyzer utils 4, signal extractor 5,
pageVariant 6, pollUntil 3, offline env 2, multimodal 61 (analyzer 31, benchmark 21, primitives 9).

## 8. Blocked lanes and exact requirements

| Lane | Status | Exact requirement to run it |
|---|---|---|
| android-native (emulator or device) | **blocked** | Android SDK with `platform-tools` (adb) and `emulator`, `ANDROID_HOME`/`ANDROID_SDK_ROOT` exported, and a running AVD or device (config defaults: deviceName "Pixel 7 Pro", platformVersion "13"; override with `ANDROID_DEVICE_NAME`/`ANDROID_PLATFORM_VERSION`/`ANDROID_UDID`). Appium 3.2.0 and appium-uiautomator2-driver 7.0.0 are project devDependencies (`npm ci`). App: `mda-2.2.0-25.apk` from https://github.com/saucelabs/my-demo-app-android/releases/tag/2.2.0 (17,931,946 bytes), path in `ANDROID_APP_PATH`. Run `npm run test:android:native`. |
| android-web (Chrome on emulator or device) | **blocked** | Everything in the android-native row except the APK, plus Chrome on the device. Chromedriver autodownload is passed as the Appium server flag only when `ANDROID_CHROMEDRIVER_AUTODOWNLOAD=true` (opt-in); otherwise a chromedriver matching the device's Chrome must be available. The target is the third-party site https://www.saucedemo.com (opt-in), with `WEB_USER`/`WEB_PASS`. Even with a device, `auth.spec.ts` and `purchaseOneItem.spec.ts` cannot pass on web until F5 is implemented. |
| ios-native (simulator) | **blocked** | macOS, Xcode and Command Line Tools (`xcrun`, `xcodebuild`), and an iOS simulator (defaults "iPhone 14 Pro Max" / 16.2). appium-xcuitest-driver 10.24.2 (project devDependency) builds WebDriverAgent. App: a "My Demo App.app" simulator build (`SauceLabs-Demo-App.Simulator.zip`) from https://github.com/saucelabs/my-demo-app-ios/releases. The repo does **not** pin an iOS version, so the repository owner must choose one; the latest is 2.4.0 (2026-12-03). Path goes in `IOS_APP_PATH`. iOS catalog/cart page objects are unimplemented (F5). |
| ios-web (Safari on simulator) | **blocked** | macOS, Xcode and a simulator with Safari, plus the xcuitest driver. Third-party site saucedemo.com (opt-in). Web page-object gaps (F5) apply. |

No device or iOS result is inferred from the Windows runs or from any replay.
