import test from 'node:test';
import assert from 'node:assert/strict';
import { CART_SCREEN, CHECKOUT_VALIDATION, HOME_SCREEN, LOGIN_SCREEN, PURCHASE_FLOW } from '../config/constants';
import { MDA_ANDROID_AUTH_FAILURES } from '../data/authFailures';
import {
    FLOW_SUPPORT,
    expectedTotalCents,
    parseItemsCount,
    parsePrice,
    resolveFlowSupport,
    resolvePageVariant
} from '../pageobjects/pageVariant';
import { extractLocatorStrategy } from '../util/ai/failureSignalExtractor';

test('page variant routing: browserName means mobile web, otherwise iOS/Android by driver traits', () => {
    assert.equal(resolvePageVariant({ browserName: 'Safari', isMobile: true, isIOS: true }), 'web');
    assert.equal(resolvePageVariant({ browserName: 'Chrome', isMobile: true, isIOS: false }), 'web');
    assert.equal(resolvePageVariant({ browserName: '', isMobile: true, isIOS: true }), 'ios');
    assert.equal(resolvePageVariant({ browserName: undefined, isMobile: true, isIOS: false }), 'android');
    assert.equal(resolvePageVariant({ isMobile: false }), 'web');
});

test('flow support matrix only claims flows that have a real page-object implementation', () => {
    for (const flow of ['login', 'purchase', 'authFailure', 'cart', 'checkoutValidation', 'interruptionResume'] as const) {
        assert.equal(FLOW_SUPPORT['android-native'][flow].supported, true, `android-native ${flow}`);
    }
    for (const platform of ['ios-native', 'ios-web', 'android-web'] as const) {
        assert.equal(FLOW_SUPPORT[platform].cart.supported, false, `${platform} cart`);
        assert.equal(FLOW_SUPPORT[platform].purchase.supported, false, `${platform} purchase`);
    }
    assert.match(resolveFlowSupport('ios-native', 'cart').reason, /not implemented/);
    assert.equal(resolveFlowSupport('ANDROID-NATIVE', 'cart').supported, true);
    const unknown = resolveFlowSupport(undefined, 'cart');
    assert.equal(unknown.supported, false);
    assert.match(unknown.reason, /Unknown platform/);
});

test('price and item-count parsing is strict so blank or truncated totals fail loudly', () => {
    assert.equal(parsePrice('$29.99'), 29.99);
    assert.equal(parsePrice(' $1,299.00 '), 1299);
    assert.equal(parsePrice('$59.9'), 59.9);
    assert.throws(() => parsePrice(''), /Not a price/);
    assert.throws(() => parsePrice('29.99'), /Not a price/);
    assert.throws(() => parsePrice('$'), /Not a price/);
    assert.equal(parseItemsCount('2 items'), 2);
    assert.equal(parseItemsCount('1 item'), 1);
    assert.throws(() => parseItemsCount('items'), /Not an items count/);
    assert.equal(expectedTotalCents(29.99, 2), 5998);
    assert.equal(expectedTotalCents(0.1, 3), 30);
});

test('selector builders embed the requested text', () => {
    assert.match(PURCHASE_FLOW.ITEM.android('Sauce Labs Bike Light'), /@text="Sauce Labs Bike Light"/);
    assert.equal(
        PURCHASE_FLOW.ANDROID_SCROLL.toText('Catalog'),
        'android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().text("Catalog"))'
    );
    assert.match(PURCHASE_FLOW.ANDROID_SCROLL.toDescriptionContains('add product'), /descriptionContains\("add product"\)/);
});

test('selector strategy: new and repaired Android selectors use resource ids or accessibility ids, never XPath', () => {
    const selectors = [
        HOME_SCREEN.CATALOG_SCREEN.android,
        HOME_SCREEN.PRODUCT_LABEL.android,
        LOGIN_SCREEN.USERNAME.android,
        LOGIN_SCREEN.PASSWORD.android,
        LOGIN_SCREEN.USERNAME_ERROR.android,
        LOGIN_SCREEN.PASSWORD_ERROR.android,
        ...Object.values(CART_SCREEN).map((entry) => entry.android),
        ...CHECKOUT_VALIDATION.REQUIRED_FIELD_ERRORS.android.map((entry) => entry.selector)
    ];
    for (const selector of selectors) {
        const strategy = extractLocatorStrategy(selector);
        assert.ok(strategy === 'id' || strategy === 'accessibility id', `${selector} uses ${strategy}`);
    }
    for (const selector of selectors.filter((s) => s.startsWith('id='))) {
        assert.match(selector, /^id=com\.saucelabs\.mydemoapp\.android:id\/[A-Za-z0-9]+$/);
    }
    assert.notEqual(HOME_SCREEN.CATALOG_SCREEN.android, '~Container for fragments', 'home anchor must be catalog-specific');
});

test('auth-failure dataset covers the three source-verified rejection paths with distinct messages', () => {
    assert.deepEqual(MDA_ANDROID_AUTH_FAILURES.map((c) => c.id), ['empty-username', 'empty-password', 'locked-user']);
    assert.equal(new Set(MDA_ANDROID_AUTH_FAILURES.map((c) => c.expectedError)).size, 3);
    assert.equal(MDA_ANDROID_AUTH_FAILURES[0].username, '');
    assert.notEqual(MDA_ANDROID_AUTH_FAILURES[1].username, '');
    assert.equal(MDA_ANDROID_AUTH_FAILURES[1].password, '');
});
