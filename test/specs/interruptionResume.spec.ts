import allureReporter from '@wdio/allure-reporter';
import { CHECKOUT_DATA } from '../data/checkout';
import PageFactory from '../pageobjects/PageFactory';
import { skipUnlessFlowSupported } from '../util/flowGuard';
import { pollUntilEquals } from '../util/pollUntil';

// Authored in the Task 1 audit; NOT executed in this session (no Android device/emulator).
const platformLabel = process.env.PLATFORM ?? 'unknown-platform';
const BACKGROUND_SECONDS = 3;

describe(`Interruption and Resume [${platformLabel}]`, () => {
    before(function () {
        skipUnlessFlowSupported(this, 'interruptionResume');
    });

    beforeEach(async () => {
        await PageFactory.cart.resetAppState();
    });

    it(`keeps the cart after the app is backgrounded and resumed [${platformLabel}]`, async () => {
        const catalogPage = PageFactory.catalog;
        const cartPage = PageFactory.cart;

        allureReporter.addFeature('App lifecycle');
        allureReporter.addStory('Background and resume with a non-empty cart');

        await allureReporter.step('User adds a product to the cart', async () => {
            await expect(await PageFactory.home.isPageLoaded()).toBe(true);
            await catalogPage.scrollAndClickItemByTitle();
            await catalogPage.addCurrentItemToCart();
            await expect(await pollUntilEquals(() => cartPage.getCartBadgeCount(), 1)).toBe(1);
        });

        await allureReporter.step(`App is sent to the background for ${BACKGROUND_SECONDS}s and resumes`, async () => {
            await cartPage.backgroundAndResume(BACKGROUND_SECONDS);
        });

        await allureReporter.step('Cart badge and cart contents survive the interruption', async () => {
            await expect(await pollUntilEquals(() => cartPage.getCartBadgeCount(), 1)).toBe(1);
            await catalogPage.openCart();
            const lines = await cartPage.getCartLines();
            await expect(lines).toHaveLength(1);
            await expect(lines[0].title).toBe(CHECKOUT_DATA.productName);
            await expect(lines[0].quantity).toBe(1);
        });
    });
});
