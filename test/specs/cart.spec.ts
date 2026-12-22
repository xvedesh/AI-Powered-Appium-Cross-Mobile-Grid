import allureReporter from '@wdio/allure-reporter';
import { CHECKOUT_DATA } from '../data/checkout';
import PageFactory from '../pageobjects/PageFactory';
import { expectedTotalCents, parseItemsCount, parsePrice } from '../pageobjects/pageVariant';
import { skipUnlessFlowSupported } from '../util/flowGuard';
import { pollUntilEquals } from '../util/pollUntil';

// Authored in the Task 1 audit; NOT executed in this session (no Android device/emulator).
const platformLabel = process.env.PLATFORM ?? 'unknown-platform';

const totalInCents = async (): Promise<number> => Math.round(parsePrice(await PageFactory.cart.getTotalPrice()) * 100);
const firstLineQuantity = async (): Promise<number | undefined> => (await PageFactory.cart.getCartLines())[0]?.quantity;
const itemsCount = async (): Promise<number> => parseItemsCount(await PageFactory.cart.getItemsCountLabel());

describe(`Cart Contents, Quantity and Removal [${platformLabel}]`, () => {
    let unitPrice = 0;

    before(function () {
        skipUnlessFlowSupported(this, 'cart');
    });

    beforeEach(async () => {
        const cartPage = PageFactory.cart;
        const catalogPage = PageFactory.catalog;

        await cartPage.resetAppState();
        await expect(await PageFactory.home.isPageLoaded()).toBe(true);
        await catalogPage.scrollAndClickItemByTitle();
        unitPrice = parsePrice(await catalogPage.getProductDetailPrice());
        await catalogPage.addCurrentItemToCart();
        await expect(await pollUntilEquals(() => cartPage.getCartBadgeCount(), 1)).toBe(1);
        await catalogPage.openCart();
    });

    it(`cart shows exactly the selected product with quantity 1 and a matching total [${platformLabel}]`, async () => {
        allureReporter.addFeature('Cart');
        allureReporter.addStory('Cart contents');

        const lines = await PageFactory.cart.getCartLines();
        await expect(lines).toHaveLength(1);
        await expect(lines[0].title).toBe(CHECKOUT_DATA.productName);
        await expect(lines[0].quantity).toBe(1);
        await expect(parsePrice(lines[0].price)).toBe(unitPrice);
        await expect(await totalInCents()).toBe(expectedTotalCents(unitPrice, 1));
        await expect(parseItemsCount(await PageFactory.cart.getItemsCountLabel())).toBe(1);
    });

    it(`increasing quantity updates quantity, item count and total [${platformLabel}]`, async () => {
        allureReporter.addFeature('Cart');
        allureReporter.addStory('Cart quantity');

        await PageFactory.cart.increaseQuantity(0);

        // The cart re-renders asynchronously after a tap: wait for each value, then assert on it.
        await expect(await pollUntilEquals(firstLineQuantity, 2)).toBe(2);
        await expect(await pollUntilEquals(itemsCount, 2)).toBe(2);
        await expect(await pollUntilEquals(totalInCents, expectedTotalCents(unitPrice, 2))).toBe(expectedTotalCents(unitPrice, 2));

        await PageFactory.cart.decreaseQuantity(0);
        await expect(await pollUntilEquals(firstLineQuantity, 1)).toBe(1);
        await expect(await pollUntilEquals(totalInCents, expectedTotalCents(unitPrice, 1))).toBe(expectedTotalCents(unitPrice, 1));
    });

    it(`removing the only product shows the empty cart state and clears the badge [${platformLabel}]`, async () => {
        allureReporter.addFeature('Cart');
        allureReporter.addStory('Cart removal');

        await PageFactory.cart.removeItem(0);

        await expect(await PageFactory.cart.isEmptyCartDisplayed()).toBe(true);
        await expect(await pollUntilEquals(() => PageFactory.cart.getCartBadgeCount(), 0)).toBe(0);
    });
});
