import allureReporter from '@wdio/allure-reporter';
import { MDA_ANDROID_AUTH_FAILURES } from '../data/authFailures';
import PageFactory from '../pageobjects/PageFactory';
import { skipUnlessFlowSupported } from '../util/flowGuard';

// Authored in the Task 1 audit; NOT executed in this session (no Android device/emulator).
const platformLabel = process.env.PLATFORM ?? 'unknown-platform';

describe(`Authentication Failure Suite [${platformLabel}]`, () => {
    before(function () {
        skipUnlessFlowSupported(this, 'authFailure');
    });

    beforeEach(async () => {
        await PageFactory.cart.resetAppState();
    });

    for (const authCase of MDA_ANDROID_AUTH_FAILURES) {
        it(`should reject login: ${authCase.description} [${platformLabel}]`, async () => {
            const homePage = PageFactory.home;
            const menuPage = PageFactory.menu;
            const loginPage = PageFactory.login;

            allureReporter.addFeature('Authentication');
            allureReporter.addStory(`Login rejected: ${authCase.id}`);

            await allureReporter.step('User opens Login from the main menu', async () => {
                await expect(await homePage.isPageLoaded()).toBe(true);
                await homePage.openMenu();
                await menuPage.selectLoginMenuItem();
            });

            await allureReporter.step(`User submits ${authCase.id} credentials`, async () => {
                await loginPage.login(authCase.username, authCase.password);
            });

            await allureReporter.step(`Validation message is "${authCase.expectedError}"`, async () => {
                await expect(await loginPage.getErrorMessage()).toBe(authCase.expectedError);
            });

            await allureReporter.step('User is still on the login screen (not redirected to the catalog)', async () => {
                await expect($('id=com.saucelabs.mydemoapp.android:id/loginBtn')).toBeDisplayed();
            });
        });
    }
});
