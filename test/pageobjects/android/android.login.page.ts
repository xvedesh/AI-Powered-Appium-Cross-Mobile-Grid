// android.login.page.ts
import { ILoginPage } from '../LoginPage';
import { LOGIN_SCREEN } from '../../config/constants';

class AndroidLoginPage implements ILoginPage {
    private get usernameField() { return $(LOGIN_SCREEN.USERNAME.android); }
    private get passwordField() { return $(LOGIN_SCREEN.PASSWORD.android); }
    private get loginButton() { return $(LOGIN_SCREEN.LOGIN_BTN.android); }
    private get userNameLink() { return $(LOGIN_SCREEN.USERNAME_LINK.android); }
    private get usernameError() { return $(LOGIN_SCREEN.USERNAME_ERROR.android); }
    private get passwordError() { return $(LOGIN_SCREEN.PASSWORD_ERROR.android); }

    /**
     * Types the given credentials (empty strings leave the field empty, which is how the
     * validation paths are exercised) and taps Login.
     */
    async login(username: string, password: string): Promise<void> {
        await this.usernameField.waitForDisplayed({ timeout: 10000 });
        await this.passwordField.waitForDisplayed({ timeout: 10000 });
        await this.usernameField.clearValue();
        if (username) {
            await this.usernameField.setValue(username);
        }
        await this.passwordField.clearValue();
        if (password) {
            await this.passwordField.setValue(password);
        }
        try {
            await driver.hideKeyboard();
        } catch {
            // Keyboard may already be hidden.
        }
        await this.loginButton.waitForDisplayed({ timeout: 10000 });
        await this.loginButton.click();
    };

    async clickCredentialsLink(): Promise<void> {
        await this.userNameLink.waitForDisplayed({ timeout: 10000});
        await this.userNameLink.click();
    }

    async clickLoginButton(): Promise<void> {
        await this.loginButton.waitForDisplayed({ timeout: 10000 });
        await this.loginButton.click();
    }

    /**
     * My Demo App shows username validation in nameErrorTV and password/locked-user messages in
     * passwordErrorTV (LoginFragment.loginWithEmail). Returns the text of whichever is displayed.
     * The baseline read '//android.view.ViewGroup[@content-desc="test-Error message"]', which
     * does not exist in this app.
     */
    async getErrorMessage(): Promise<string> {
        await browser.waitUntil(
            async () => (await this.usernameError.isDisplayed()) || (await this.passwordError.isDisplayed()),
            { timeout: 10000, timeoutMsg: 'No login validation error became visible within 10s' }
        );
        if (await this.usernameError.isDisplayed()) {
            return this.usernameError.getText();
        }
        return this.passwordError.getText();
    };
};
export default new AndroidLoginPage();
