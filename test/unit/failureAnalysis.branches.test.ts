import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildFallbackFailureAnalysis,
    extractJsonObject,
    formatFailureAnalysisText,
    parseFailureAnalysisResponse
} from '../util/ai/failureAnalysis.utils';
import { extractFailureSignals } from '../util/ai/failureSignalExtractor';
import { FailureAnalysisInput } from '../util/ai/failureAnalysis.types';
import { FAILURE_ANALYSIS_SYSTEM_PROMPT, buildFailureAnalysisUserPrompt } from '../util/ai/failureAnalysis.prompt';

// Synthetic UiAutomator2-style page source. Bounds attributes contain "500"/"404" substrings on
// purpose: real Android page sources do too.
const SYNTHETIC_ANDROID_XML = [
    '<?xml version=\'1.0\' encoding=\'UTF-8\' standalone=\'yes\' ?>',
    '<hierarchy rotation="0" width="1080" height="2400">',
    '<android.widget.FrameLayout bounds="[0,0][1080,2400]">',
    '<android.widget.TextView resource-id="com.example:id/title" text="My Account" bounds="[40,404][1040,500]"/>',
    '<android.widget.TextView resource-id="com.example:id/noTV" text="1" bounds="[500,1500][580,1600]"/>',
    '</android.widget.FrameLayout>',
    '</hierarchy>'
].join('');

const NATIVE_EXECUTION = {
    platform: 'android-native',
    appType: 'native' as const,
    currentContext: 'NATIVE_APP',
    availableContexts: ['NATIVE_APP']
};

const classify = (input: FailureAnalysisInput) => buildFallbackFailureAnalysis({ ...input, extractedSignals: extractFailureSignals(input) });

// ---------------------------------------------------------------------------------------------
// Regression proofs for the false positives found in the audit (these fail on baseline 14eb586).
// ---------------------------------------------------------------------------------------------

test('regression: an assertion mismatch on a native run is not classified as context_issue just because the context is NATIVE_APP', () => {
    const result = classify({
        testTitle: 'cart quantity [android-native]',
        errorMessage: 'Expect received to be 2\n\nExpected: 2\nReceived: 1',
        errorName: 'AssertionError',
        execution: NATIVE_EXECUTION
    });

    assert.notEqual(result.failureCategory, 'context_issue');
    assert.equal(result.failureCategory, 'unknown');
});

test('regression: bounds numbers inside page-source XML do not turn a failure into app_bug or data_issue', () => {
    const result = classify({
        testTitle: 'cart total [android-native]',
        errorMessage: 'Expected: "$59.98"\nReceived: "$29.99"',
        errorName: 'AssertionError',
        xmlSource: SYNTHETIC_ANDROID_XML
    });

    assert.notEqual(result.failureCategory, 'app_bug');
    assert.notEqual(result.failureCategory, 'data_issue');
    assert.equal(result.failureCategory, 'unknown');
});

// Shape of the Android framework crash/ANR dialog (AppErrorDialog): title plus android:id/aerr_* buttons.
const crashDialogXml = (title: string): string =>
    `<hierarchy><android.widget.TextView text="${title}" resource-id="android:id/alertTitle"/>` +
    '<android.widget.Button text="App info" resource-id="android:id/aerr_app_info"/>' +
    '<android.widget.Button text="Close app" resource-id="android:id/aerr_close"/></hierarchy>';

test('regression: an Android crash dialog in the page source wins over the element-not-found symptom', () => {
    const result = classify({
        testTitle: 'checkout [android-native]',
        errorMessage: "An element could not be located on the page using the given search parameters.",
        xmlSource: crashDialogXml('My Demo App keeps stopping')
    });

    assert.equal(result.failureCategory, 'app_bug');
    assert.equal(result.likelyOwnership, 'app_team');
    assert.equal(result.isLikelyProductBug, true);
});

test('crash rule needs the system dialog structure: ordinary app copy like "has stopped" is not a crash', () => {
    const result = classify({
        testTitle: 'checkout [android-native]',
        errorMessage: "An element could not be located on the page using the given search parameters.",
        xmlSource: '<hierarchy><android.widget.TextView text="Timer has stopped" resource-id="com.example:id/statusTV"/></hierarchy>'
    });

    assert.equal(result.failureCategory, 'locator_issue');
    assert.equal(result.likelyOwnership, 'qa_automation');
});

test('a System UI crash/ANR dialog is a device-health (environment) problem, not an app defect', () => {
    const result = classify({
        testTitle: 'checkout [android-native]',
        errorMessage: "An element could not be located on the page using the given search parameters.",
        xmlSource: crashDialogXml("System UI isn't responding")
    });

    assert.equal(result.failureCategory, 'environment_issue');
    assert.equal(result.likelyOwnership, 'infra');
    assert.equal(result.isLikelyProductBug, false);
});

// ---------------------------------------------------------------------------------------------
// Branch coverage of the rule-based classifier (each assertion checks the decision, not just
// that a result object exists).
//
// Note on confidence values: assertions such as `confidenceScore === 0.82` or `0.9` pin the
// hand-set constants written in the classifier's rules. They are characterization checks (a
// change to a rule's constant must be deliberate), not evidence that these numbers are
// calibrated probabilities. The classifier has no calibration data.
// ---------------------------------------------------------------------------------------------

test('no-such-element errors are locator issues owned by automation', () => {
    const result = classify({ testTitle: 'login', errorMessage: 'no such element: Unable to locate element ~Login Button' });
    assert.equal(result.failureCategory, 'locator_issue');
    assert.equal(result.likelyOwnership, 'qa_automation');
    assert.equal(result.confidenceScore, 0.82); // hand-set rule constant, not calibrated
    assert.equal(result.isLikelyAutomationIssue, true);
});

test('click interception is an interaction issue flagged as flaky', () => {
    const result = classify({ testTitle: 'checkout', errorMessage: 'element click intercepted: another element would receive the click' });
    assert.equal(result.failureCategory, 'interaction_issue');
    assert.equal(result.isLikelyFlaky, true);
});

test('a failed context switch is a context issue', () => {
    const result = classify({ testTitle: 'hybrid', errorMessage: 'No such context found: WEBVIEW_com.example' });
    assert.equal(result.failureCategory, 'context_issue');
});

test('Appium connectivity failures are environment issues owned by infra, not automation', () => {
    const result = classify({ testTitle: 'any', errorMessage: 'connect ECONNREFUSED 127.0.0.1:4723' });
    assert.equal(result.failureCategory, 'environment_issue');
    assert.equal(result.likelyOwnership, 'infra');
    assert.equal(result.isLikelyAutomationIssue, false);
    assert.equal(result.isLikelyFlaky, true);
});

test('invalid credentials are a data issue', () => {
    const result = classify({ testTitle: 'login', errorMessage: 'Login failed: invalid credentials for seeded user' });
    assert.equal(result.failureCategory, 'data_issue');
});

test('HTTP 503 from the backend is an app bug owned by the backend team', () => {
    const result = classify({ testTitle: 'checkout', errorMessage: 'Backend API error: status 503 Service Unavailable' });
    assert.equal(result.failureCategory, 'app_bug');
    assert.equal(result.likelyOwnership, 'backend_team');
    assert.equal(result.isLikelyProductBug, true);
});

test('a fatal exception without backend wording is an app bug owned by the app team', () => {
    const result = classify({ testTitle: 'catalog', errorMessage: 'FATAL EXCEPTION: main java.lang.IllegalStateException' });
    assert.equal(result.failureCategory, 'app_bug');
    assert.equal(result.likelyOwnership, 'app_team');
});

test('a TypeError in a page object is a framework issue', () => {
    const result = classify({ testTitle: 'cart', errorMessage: "TypeError: Cannot read properties of undefined (reading 'click')" });
    assert.equal(result.failureCategory, 'framework_issue');
    assert.equal(result.likelyOwnership, 'qa_automation');
});

test('a timeout on a concrete locator literal is a locator issue, not a wait problem', () => {
    const result = classify({
        testTitle: 'checkout [android-native]',
        errorMessage: 'element ("//android.widget.Button[@resource-id=\'com.example:id/cartBt\']") still not displayed after 5000ms'
    });
    assert.equal(result.failureCategory, 'locator_issue');
    assert.equal(result.confidenceScore, 0.9); // hand-set rule constant, not calibrated
    assert.equal(result.isLikelyFlaky, false);
});

test('a plain timeout without a locator literal stays a synchronization issue', () => {
    const result = classify({ testTitle: 'home', errorMessage: 'waitUntil condition timed out after 10000ms' });
    assert.equal(result.failureCategory, 'synchronization_issue');
    assert.equal(result.isLikelyFlaky, true);
});

test('the fallback reason is carried into the evidence list', () => {
    const result = buildFallbackFailureAnalysis({ testTitle: 'x', errorMessage: 'unexpected issue' }, 'REASON-MARKER');
    assert.ok(result.evidence.includes('REASON-MARKER'));
    assert.equal(result.analysisSource, 'fallback');
});

// ---------------------------------------------------------------------------------------------
// Parser and formatter edge cases.
// ---------------------------------------------------------------------------------------------

test('extractJsonObject finds a JSON object wrapped in prose and returns null for empty text', () => {
    assert.equal(extractJsonObject('Here you go:\n{"a":1}\nThanks'), '{"a":1}');
    assert.equal(extractJsonObject('   '), null);
    assert.equal(extractJsonObject('no json here'), null);
});

test('parseFailureAnalysisResponse rejects malformed JSON instead of guessing', () => {
    assert.equal(parseFailureAnalysisResponse('{"failureCategory": "locator_issue",'), null);
    assert.equal(parseFailureAnalysisResponse('{"failureCategory": "locator_issue",}'), null);
    assert.equal(parseFailureAnalysisResponse('plain text answer'), null);
});

test('parseFailureAnalysisResponse normalizes unknown enums, clamps confidence and filters non-string evidence', () => {
    const parsed = parseFailureAnalysisResponse(JSON.stringify({
        failureCategory: 'made_up_category',
        likelyOwnership: 'someone_else',
        confidenceScore: 7,
        evidence: [42, '  real evidence  ', ''],
        recommendedActions: 'not-an-array'
    }));

    assert.ok(parsed);
    assert.equal(parsed.failureCategory, 'unknown');
    assert.equal(parsed.likelyOwnership, 'unknown');
    assert.equal(parsed.confidenceScore, 1);
    assert.deepEqual(parsed.evidence, ['real evidence']);
    assert.deepEqual(parsed.recommendedActions, ['Review the captured error, page source, and screenshot manually.']);
    assert.equal(parsed.analysisSource, 'ai');
});

test('parseFailureAnalysisResponse maps a non-numeric confidence to the low default', () => {
    const parsed = parseFailureAnalysisResponse('{"failureCategory":"app_bug","confidenceScore":"high"}');
    assert.equal(parsed?.confidenceScore, 0.35);
    const negative = parseFailureAnalysisResponse('{"failureCategory":"app_bug","confidenceScore":-3}');
    assert.equal(negative?.confidenceScore, 0);
});

test('formatFailureAnalysisText renders the decision fields reviewers read in Allure', () => {
    const text = formatFailureAnalysisText(classify({ testTitle: 'x', errorMessage: 'connect ECONNREFUSED 127.0.0.1:4723' }));
    assert.match(text, /^Failure Category: environment_issue$/m);
    assert.match(text, /^Likely Owner: infra$/m);
    assert.match(text, /^Flaky Risk: high$/m);
    assert.match(text, /^Automation Issue: no$/m);
});

test('the model prompt is JSON-only, bounded in size and never inlines the screenshot bytes', () => {
    assert.match(FAILURE_ANALYSIS_SYSTEM_PROMPT, /Return valid JSON only/);
    assert.match(FAILURE_ANALYSIS_SYSTEM_PROMPT, /Do not invent missing evidence/);

    const prompt = buildFailureAnalysisUserPrompt({
        testTitle: 'cart',
        errorMessage: 'boom',
        stackTrace: 'S'.repeat(10000),
        xmlSource: 'X'.repeat(20000),
        screenshotBase64: 'BASE64-BYTES-MUST-NOT-APPEAR',
        screenshotPath: 'errorShots/cart.png'
    });
    const payload = JSON.parse(prompt.slice(prompt.indexOf('{')));
    assert.equal(payload.xmlSource.length, 6000);
    assert.equal(payload.stackTrace.length, 4000);
    assert.equal(payload.screenshotPath, 'errorShots/cart.png');
    assert.equal(prompt.includes('BASE64-BYTES-MUST-NOT-APPEAR'), false);
    assert.equal(payload.extractedSignals, null);
});
