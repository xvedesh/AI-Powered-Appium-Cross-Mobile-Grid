export type CartLine = {
    title: string;
    price: string;
    quantity: number;
};

export interface ICartPage {
    /** Number shown on the header cart badge; 0 when the badge is not rendered. */
    getCartBadgeCount(): Promise<number>;
    /** Product lines currently rendered in the cart list. */
    getCartLines(): Promise<CartLine[]>;
    increaseQuantity(lineIndex?: number): Promise<void>;
    decreaseQuantity(lineIndex?: number): Promise<void>;
    removeItem(lineIndex?: number): Promise<void>;
    getTotalPrice(): Promise<string>;
    getItemsCountLabel(): Promise<string>;
    isEmptyCartDisplayed(): Promise<boolean>;
    /** Resets app data and relaunches the app so each test starts from an empty cart. */
    resetAppState(): Promise<void>;
    /** Sends the app to the background for the given seconds and waits for it to resume. */
    backgroundAndResume(seconds: number): Promise<void>;
}
