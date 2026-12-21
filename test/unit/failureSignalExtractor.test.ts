import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECKOUT_DATA } from '../data/checkout';
import { buildFallbackFailureAnalysis } from '../util/ai/failureAnalysis.utils';
import { extractFailureSignals, extractLocatorStrategy, isMalformedLocatorText } from '../util/ai/failureSignalExtractor';

test('locator strategy is derived from the selector prefix', () => {
    assert.equal(extractLocatorStrategy('//android.widget.TextView[@text="x"]'), 'xpath');
    assert.equal(extractLocatorStrategy('(//XCUIElementTypeTextField)[last()]'), 'xpath');
    assert.equal(extractLocatorStrategy('android=new UiSelector().text("Catalog")'), '-android uiautomator');
    assert.equal(extractLocatorStrategy('~View menu'), 'accessibility id');
    assert.equal(extractLocatorStrategy('id=com.saucelabs.mydemoapp.android:id/cartTV'), 'id');
    assert.equal(extractLocatorStrategy('-ios predicate string:name == "x"'), undefined);
    assert.equal(extractLocatorStrategy(undefined), undefined);
});

test('malformed-text heuristic flags glued punctuation and leaves real product names alone', () => {
    assert.equal(isMalformedLocatorText('Sauce Labs Backpack (yell.,k)'), true);
    assert.equal(isMalformedLocatorText('Sauce Labs Back;:pack (yellow)'), true);
    assert.equal(isMalformedLocatorText('Sauce Labs Bike Light'), false);
    assert.equal(isMalformedLocatorText('Sauce Labs Fleece T-Shirt'), false);
    assert.equal(isMalformedLocatorText(undefined), false);
});

test('regression: a malformed product literal other than the demo typo is detected', () => {
    // Baseline only matched the literal string "yell.,k"; this different typo was not flagged.
    const input = {
        testTitle: 'cart contents [android-native]',
        errorMessage: 'element ("//android.widget.TextView[@text="Sauce Labs Back;:pack (yellow)"]") still not displayed after 5000ms'
    };
    const signals = extractFailureSignals(input);

    assert.ok(signals.suspectedIssueHints.includes('locator_text_malformed'));
    assert.equal(signals.suspiciousLocatorText, 'Sauce Labs Back;:pack (yellow)');

    const result = buildFallbackFailureAnalysis({ ...input, extractedSignals: signals });
    assert.equal(result.failureCategory, 'locator_issue');
    assert.match(result.probableRootCause, /Back;:pack/);
    assert.equal(result.confidenceScore, 0.95);
});

test('expected product name comes from CHECKOUT_DATA for the purchase spec only', () => {
    const purchase = extractFailureSignals({
        testTitle: 'user should be able to purchase one catalog item [android-native]',
        errorMessage: 'element ("//android.widget.TextView[@text="Sauce Labs Backpack (red)"]") still not displayed after 5000ms',
        xmlSource: `<hierarchy><node text="${CHECKOUT_DATA.productName}"/></hierarchy>`
    });
    assert.equal(purchase.expectedProductName, CHECKOUT_DATA.productName);
    assert.ok(purchase.suspectedIssueHints.includes('locator_text_mismatch'));
    assert.equal(purchase.xmlContainsExpectedProductName, true);
    assert.equal(purchase.xmlContainsSuspiciousText, false);
    assert.ok(purchase.suspectedIssueHints.includes('brittle_locator_strategy'));

    const other = extractFailureSignals({ testTitle: 'login', errorMessage: 'element ("~Login Button") still not displayed after 10000ms' });
    assert.equal(other.expectedProductName, undefined);
    assert.equal(other.locatorStrategy, 'accessibility id');
    assert.ok(!other.suspectedIssueHints.includes('locator_text_mismatch'));
});

test('stack location points at the page-object frame and selector-builder hint is set', () => {
    const signals = extractFailureSignals({
        testTitle: 'purchase',
        errorMessage: 'boom',
        stackTrace: 'Error: boom\n    at node:internal/x\n    at async AndroidCatalogPage.scrollAndClickItemByTitle (/repo/test/pageobjects/android/android.catalog.page.ts:30:9)'
    });
    assert.match(signals.stackLocation ?? '', /AndroidCatalogPage\.scrollAndClickItemByTitle/);
    assert.ok(signals.suspectedIssueHints.includes('page_object_selector_builder'));
    assert.equal(signals.failingLocator, undefined);
    assert.deepEqual(signals.suspectedIssueHints, ['page_object_selector_builder']);
});
