import { CART_SCREEN, MDA_ANDROID_PACKAGE } from '../../config/constants';
import { CartLine, ICartPage } from '../CartPage';

const appPackage = (): string => process.env.ANDROID_APP_PACKAGE ?? MDA_ANDROID_PACKAGE;

class AndroidCartPage implements ICartPage {
    private get badge() { return $(CART_SCREEN.CART_BADGE_COUNT.android); }
    private get titles() { return $$(CART_SCREEN.LINE_TITLE.android); }
    private get prices() { return $$(CART_SCREEN.LINE_PRICE.android); }
    private get quantities() { return $$(CART_SCREEN.LINE_QUANTITY.android); }
    private get increaseButtons() { return $$(CART_SCREEN.INCREASE_QUANTITY.android); }
    private get decreaseButtons() { return $$(CART_SCREEN.DECREASE_QUANTITY.android); }
    private get removeButtons() { return $$(CART_SCREEN.REMOVE_ITEM.android); }
    private get itemsCount() { return $(CART_SCREEN.ITEMS_COUNT.android); }
    private get totalPrice() { return $(CART_SCREEN.TOTAL_PRICE.android); }
    private get emptyCartTitle() { return $(CART_SCREEN.EMPTY_CART_TITLE.android); }

    async getCartBadgeCount(): Promise<number> {
        if (!(await this.badge.isDisplayed())) {
            return 0;
        }
        const text = (await this.badge.getText()).trim();
        return text ? Number(text) : 0;
    }

    async getCartLines(): Promise<CartLine[]> {
        await this.totalPrice.waitForDisplayed({ timeout: 10000 });
        const titles = await this.titles.getElements();
        const prices = await this.prices.getElements();
        const quantities = await this.quantities.getElements();
        const lines: CartLine[] = [];
        for (let index = 0; index < titles.length; index += 1) {
            lines.push({
                title: await titles[index].getText(),
                price: prices[index] ? await prices[index].getText() : '',
                quantity: quantities[index] ? Number(await quantities[index].getText()) : Number.NaN
            });
        }
        return lines;
    }

    private async tapLineButton(buttons: ChainablePromiseArray, lineIndex: number, label: string): Promise<void> {
        const resolved = await buttons.getElements();
        if (!resolved[lineIndex]) {
            throw new Error(`Cart line ${lineIndex} has no "${label}" control`);
        }
        await resolved[lineIndex].waitForDisplayed({ timeout: 10000 });
        await resolved[lineIndex].click();
    }

    async increaseQuantity(lineIndex = 0): Promise<void> {
        await this.tapLineButton(this.increaseButtons, lineIndex, 'Increase item quantity');
    }

    async decreaseQuantity(lineIndex = 0): Promise<void> {
        await this.tapLineButton(this.decreaseButtons, lineIndex, 'Decrease item quantity');
    }

    async removeItem(lineIndex = 0): Promise<void> {
        await this.tapLineButton(this.removeButtons, lineIndex, 'Removes product from cart');
    }

    async getTotalPrice(): Promise<string> {
        await this.totalPrice.waitForDisplayed({ timeout: 10000 });
        return this.totalPrice.getText();
    }

    async getItemsCountLabel(): Promise<string> {
        await this.itemsCount.waitForDisplayed({ timeout: 10000 });
        return this.itemsCount.getText();
    }

    async isEmptyCartDisplayed(): Promise<boolean> {
        await this.emptyCartTitle.waitForDisplayed({ timeout: 10000 });
        return (await this.emptyCartTitle.getText()).trim() === 'No Items';
    }

    async resetAppState(): Promise<void> {
        // UiAutomator2 `mobile: clearApp` wipes app data (cart, login) without reinstalling.
        await driver.execute('mobile: clearApp', { appId: appPackage() });
        await driver.activateApp(appPackage());
    }

    async backgroundAndResume(seconds: number): Promise<void> {
        // `mobile: backgroundApp` returns after the app is brought back to the foreground.
        await driver.execute('mobile: backgroundApp', { seconds });
        const state = await driver.queryAppState(appPackage());
        // 4 = running in foreground (Appium app state enum).
        if (state !== 4) {
            throw new Error(`App did not resume to the foreground after ${seconds}s background; queryAppState=${state}`);
        }
    }
}

export default new AndroidCartPage();
