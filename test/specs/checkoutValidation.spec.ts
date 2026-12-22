import allureReporter from '@wdio/allure-reporter';
import { CHECKOUT_VALIDATION, PURCHASE_FLOW } from '../config/constants';
import PageFactory from '../pageobjects/PageFactory';
import { skipUnlessFlowSupported } from '../util/flowGuard';
import { pollUntil } from '../util/pollUntil';

// Authored in the Task 1 audit; NOT executed in this session (no Android device/emulator).
const platformLabel = process.env.PLATFORM ?? 'unknown-platform';

describe(`Checkout Shipping Validation [${platformLabel}]`, () => {
    before(function () {
        skipUnlessFlowSupported(this, 'checkoutValidation');
    });

    beforeEach(async () => {
        await PageFactory.cart.resetAppState();
    });

    it(`blocks "To Payment" and flags every required shipping field when the form is empty [${platformLabel}]`, async () => {
        const homePage = PageFactory.home;
        const menuPage = PageFactory.menu;
        const loginPage = PageFactory.login;
        const catalogPage = PageFactory.catalog;

        allureReporter.addFeature('Checkout');
        allureReporter.addStory('Shipping address validation');

        await allureReporter.step('User logs in with the demo account', async () => {
            await expect(await homePage.isPageLoaded()).toBe(true);
            await homePage.openMenu();
            await menuPage.selectLoginMenuItem();
            await loginPage.clickCredentialsLink();
            await loginPage.clickLoginButton();
            await expect(await homePage.isPageLoaded()).toBe(true);
        });

        await allureReporter.step('User adds a product and starts checkout', async () => {
            await catalogPage.scrollAndClickItemByTitle();
            await catalogPage.addCurrentItemToCart();
            await catalogPage.openCart();
            await catalogPage.proceedToCheckout();
        });

        await allureReporter.step('No errors are shown before submitting', async () => {
            // Wait for the form itself first, otherwise "no errors" would also hold on the cart screen.
            await $(PURCHASE_FLOW.SHIPPING_FULL_NAME.android).waitForDisplayed({ timeout: 10000 });
            await expect(await catalogPage.getVisibleShippingErrors()).toEqual([]);
        });

        await allureReporter.step('User taps "To Payment" with an empty form', async () => {
            await catalogPage.goToPayment();
        });

        await allureReporter.step('Every required field shows its validation error', async () => {
            const requiredCount = CHECKOUT_VALIDATION.REQUIRED_FIELD_ERRORS.android.length;
            const visible = await pollUntil(() => catalogPage.getVisibleShippingErrors(), (errors) => errors.length === requiredCount);
            await expect(visible).toEqual([
                'fullName',
                'addressLine1',
                'city',
                'zipCode',
                'country'
            ]);
        });

        await allureReporter.step('User stays on the shipping form (payment screen not reached)', async () => {
            await expect($(PURCHASE_FLOW.SHIPPING_FULL_NAME.android)).toBeDisplayed();
            await expect($(PURCHASE_FLOW.PAYMENT_CARD_NUMBER.android)).not.toBeDisplayed();
        });
    });
});
