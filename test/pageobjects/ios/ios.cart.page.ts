import { CartLine, ICartPage } from '../CartPage';

/**
 * iOS cart flow is not implemented (see FLOW_SUPPORT in ../pageVariant.ts). Every method throws
 * a clear error instead of silently passing, so a spec cannot report coverage it does not have.
 */
class IOSCartPage implements ICartPage {
    private unsupported(methodName: string): never {
        throw new Error(`iOS cart flow method not implemented: ${methodName}`);
    }

    async getCartBadgeCount(): Promise<number> {
        this.unsupported('getCartBadgeCount');
    }

    async getCartLines(): Promise<CartLine[]> {
        this.unsupported('getCartLines');
    }

    async increaseQuantity(_lineIndex?: number): Promise<void> {
        this.unsupported('increaseQuantity');
    }

    async decreaseQuantity(_lineIndex?: number): Promise<void> {
        this.unsupported('decreaseQuantity');
    }

    async removeItem(_lineIndex?: number): Promise<void> {
        this.unsupported('removeItem');
    }

    async getTotalPrice(): Promise<string> {
        this.unsupported('getTotalPrice');
    }

    async getItemsCountLabel(): Promise<string> {
        this.unsupported('getItemsCountLabel');
    }

    async isEmptyCartDisplayed(): Promise<boolean> {
        this.unsupported('isEmptyCartDisplayed');
    }

    async resetAppState(): Promise<void> {
        this.unsupported('resetAppState');
    }

    async backgroundAndResume(_seconds: number): Promise<void> {
        this.unsupported('backgroundAndResume');
    }
}

export default new IOSCartPage();
