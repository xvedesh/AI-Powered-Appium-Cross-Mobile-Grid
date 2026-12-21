import allureReporter from '@wdio/allure-reporter';
import PageFactory from '../pageobjects/PageFactory';
import { skipUnlessFlowSupported } from '../util/flowGuard';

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
            await expect(await catalogPage.getVisibleShippingErrors()).toEqual([]);
        });

        await allureReporter.step('User taps "To Payment" with an empty form', async () => {
            await catalogPage.goToPayment();
        });

        await allureReporter.step('Every required field shows its validation error', async () => {
            await expect(await catalogPage.getVisibleShippingErrors()).toEqual([
                'fullName',
                'addressLine1',
                'city',
                'zipCode',
                'country'
            ]);
        });

        await allureReporter.step('User stays on the shipping form (payment screen not reached)', async () => {
            await expect($('id=com.saucelabs.mydemoapp.android:id/fullNameET')).toBeDisplayed();
            await expect($('id=com.saucelabs.mydemoapp.android:id/cardNumberET')).not.toBeDisplayed();
        });
    });
});
