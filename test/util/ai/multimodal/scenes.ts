/**
 * Versioned scene specifications for the synthetic cart checkpoint dataset. Each scene is the
 * single source for one case's screenshot, page source and checkpoint log. Labels are authored
 * separately (label.json per case) and are cross-checked against the facts computed here.
 *
 * Everything is synthetic: a made-up package (com.synthetic.cart), made-up products and prices.
 */
import { Canvas, drawText, glyphAdvance, GLYPH_COLUMNS, Rgb } from './canvas';
import { BANNER_TEXT_ORIGIN, centredTextOrigin, PALETTE, REGIONS, RESOURCE_IDS, SCREEN, TEXT_SCALE, textOrigin } from './layout';
import { buildCartTree, buildPageSourceXml, CartTreeModel } from './pageSource';
import { Bounds, CheckpointLog, StepError } from './types';

export const DATASET_ID = 'synthetic-cart-checkpoint';
/**
 * 2.0.0: checkpoint logs carry the step error the test reported; boundary cases B01-B04 added;
 * labels carry the expected abstain reason (label schema v2).
 */
export const DATASET_VERSION = '2.0.0';

export type OverlayKind = 'promo_dialog' | 'soft_keyboard' | 'chat_bubble' | 'invisible_interceptor';

export type OverlaySpec = { kind: OverlayKind; bounds: Bounds; label?: string };

export type ScreenSpec =
    | { kind: 'missing' }
    | {
        kind: 'rendered' | 'corrupt';
        /** Screenshot width; differs from the hierarchy width in the dimension-mismatch case. */
        width?: number;
        /** What is drawn in the quantity / total views when it differs from the tree text. */
        quantityText?: string;
        totalText?: string;
        /** Pixels at or right of this x are not drawn for the total (a clipped label). */
        totalClipRightX?: number;
        /** A red error banner drawn on screen but absent from the accessibility tree. */
        untrackedErrorBanner?: string;
        overlay?: OverlaySpec;
        toast?: string;
    };

export type SceneSpec = {
    caseId: string;
    title: string;
    app: CartTreeModel;
    pageSource: 'captured' | 'missing';
    screen: ScreenSpec;
    /** What the test expected at the checkpoint (from its own test data); goes into log.json. */
    expected: CheckpointLog['expected'];
    /**
     * The error of the deterministic step that failed, in the shape WebdriverIO reports it; goes
     * into log.json. Absent when every deterministic check passed. Synthetic, not a device run.
     */
    stepError?: StepError;
};

const SPEC_FRAME = 'at async Context.<anonymous> (test/specs/synthetic.cart.checkpoint.spec.ts';

const stepError = (message: string, line: number): StepError => ({
    name: 'Error',
    message,
    stack: `Error: ${message}\n    ${SPEC_FRAME}:${line}:9)`
});

const sel = (resourceId: string): string => `id=${resourceId}`;

/**
 * On Android native, UiAutomator2 taps an element at the centre of its bounds. A window drawn
 * over that point (dialog, keyboard, transparent layer) receives the tap and no "click
 * intercepted" error is raised (that W3C error belongs to browser contexts). The failure the test
 * sees is the next wait timing out. Based on how UiAutomator2 taps; not device-verified here.
 */
const CHECKOUT_TAP_HAD_NO_EFFECT = stepError(`element ("${sel(RESOURCE_IDS.checkoutInfoRoot)}") still not displayed after 10000ms`, 52);
const ERROR_ELEMENT_DISPLAYED = stepError(`Expect $(\`${sel(RESOURCE_IDS.errorBanner)}\`) not to be displayed\n\nExpected: "not displayed"\nReceived: "displayed"`, 44);
const QUANTITY_TEXT_WRONG = stepError(`Expect $(\`${sel(RESOURCE_IDS.quantity)}\`) to have text\n\nExpected: "2"\nReceived: "1"`, 40);
const TOTAL_TEXT_WRONG = stepError(`Expect $(\`${sel(RESOURCE_IDS.total)}\`) to have text\n\nExpected: "$59.98"\nReceived: "$29.99"`, 41);
const CHECKOUT_NOT_FOUND = stepError(`Can't call click on element with selector "${sel(RESOURCE_IDS.checkout)}" because element wasn't found`, 50);

const BACKPACK = { productName: 'SYNTHETIC BACKPACK', unitPrice: '$29.99' };

const cart = (overrides: Partial<CartTreeModel> = {}): CartTreeModel => ({
    screen: 'cart',
    ...BACKPACK,
    quantity: '2',
    itemsLabel: '2 ITEMS',
    total: '$59.98',
    checkout: 'enabled',
    ...overrides
});

const QTY1 = { quantity: '1', itemsLabel: '1 ITEM', total: '$29.99' };
const EXPECT_QTY1 = { productName: BACKPACK.productName, quantity: '1', total: '$29.99' };
const EXPECT_QTY2 = { productName: BACKPACK.productName, quantity: '2', total: '$59.98' };

const rendered = (extra: Omit<Extract<ScreenSpec, { kind: 'rendered' | 'corrupt' }>, 'kind'> = {}): ScreenSpec => ({ kind: 'rendered', ...extra });

export const SCENES: readonly SceneSpec[] = [
    // Healthy checkpoints
    { caseId: 'H01_healthy_qty1', title: 'Healthy cart, quantity 1', app: cart(QTY1), pageSource: 'captured', screen: rendered(), expected: EXPECT_QTY1 },
    { caseId: 'H02_healthy_qty2', title: 'Healthy cart, quantity 2', app: cart(), pageSource: 'captured', screen: rendered(), expected: EXPECT_QTY2 },
    {
        caseId: 'H03_healthy_with_toast',
        title: 'Healthy cart with a transient "added to cart" toast away from the checkout button',
        app: cart(QTY1),
        pageSource: 'captured',
        screen: rendered({ toast: 'ADDED TO CART' }),
        expected: EXPECT_QTY1
    },
    {
        caseId: 'H04_healthy_qty3_other_product',
        title: 'Healthy cart, different product, quantity 3',
        app: cart({ productName: 'SYNTHETIC DUFFEL BAG', unitPrice: '$45.50', quantity: '3', itemsLabel: '3 ITEMS', total: '$136.50' }),
        pageSource: 'captured',
        screen: rendered(),
        expected: { productName: 'SYNTHETIC DUFFEL BAG', quantity: '3', total: '$136.50' }
    },

    // Visually wrong while the tree looks plausible
    {
        caseId: 'V01_overlay_covers_checkout',
        title: 'Promo dialog (separate window, not in the app tree) covers the checkout button',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'promo_dialog', bounds: { x1: 8, y1: 470, x2: 352, y2: 620 }, label: 'RATE US' } }),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_TAP_HAD_NO_EFFECT
    },
    {
        caseId: 'V02_error_banner_not_in_tree',
        title: 'Error banner drawn on screen but missing from the accessibility tree',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ untrackedErrorBanner: 'CART SERVICE UNAVAILABLE' }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'V03_total_blank',
        title: 'Total view has the right text in the tree but renders blank',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ totalText: '' }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'V04_total_truncated',
        title: 'Total is clipped mid-glyph on screen',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ totalClipRightX: 285 }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'V05_quantity_render_mismatch',
        title: 'Tree says quantity 2, screen still shows 1 (stale render)',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ quantityText: '1' }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'V06_keyboard_covers_checkout',
        title: 'Soft keyboard (IME window, not in the app tree) covers the checkout button',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'soft_keyboard', bounds: { x1: 0, y1: 400, x2: 360, y2: 640 } } }),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_TAP_HAD_NO_EFFECT
    },
    {
        caseId: 'V07_total_render_mismatch',
        title: 'Tree total is updated, screen still shows the old total',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ totalText: '$29.99' }),
        expected: EXPECT_QTY2
    },

    // Defects already visible in the tree
    {
        caseId: 'T01_tree_error_banner',
        title: 'Error banner present in the tree and on screen',
        app: cart({ errorBanner: 'UNABLE TO UPDATE CART' }),
        pageSource: 'captured',
        screen: rendered(),
        expected: EXPECT_QTY2,
        stepError: ERROR_ELEMENT_DISPLAYED
    },
    {
        caseId: 'T02_tree_quantity_mismatch',
        title: 'Quantity increase did not register (tree and screen both show 1)',
        app: cart(QTY1),
        pageSource: 'captured',
        screen: rendered(),
        expected: EXPECT_QTY2,
        stepError: QUANTITY_TEXT_WRONG
    },
    {
        caseId: 'T03_checkout_button_missing',
        title: 'Checkout button absent from tree and screen',
        app: cart({ checkout: 'missing' }),
        pageSource: 'captured',
        screen: rendered(),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_NOT_FOUND
    },
    {
        caseId: 'T04_tree_total_mismatch',
        title: 'Total not multiplied by quantity (tree and screen agree on the wrong total)',
        app: cart({ total: '$29.99' }),
        pageSource: 'captured',
        screen: rendered(),
        expected: EXPECT_QTY2,
        stepError: TOTAL_TEXT_WRONG
    },
    {
        caseId: 'T05_tree_error_screenshot_missing',
        title: 'Error banner in the tree; screenshot capture failed',
        app: cart({ errorBanner: 'UNABLE TO UPDATE CART' }),
        pageSource: 'captured',
        screen: { kind: 'missing' },
        expected: EXPECT_QTY2,
        stepError: ERROR_ELEMENT_DISPLAYED
    },

    // The right answer is to abstain
    { caseId: 'A01_screenshot_missing', title: 'Healthy tree; screenshot capture failed', app: cart(), pageSource: 'captured', screen: { kind: 'missing' }, expected: EXPECT_QTY2 },
    { caseId: 'A02_screenshot_corrupt', title: 'Healthy tree; screenshot bytes corrupted (CRC mismatch)', app: cart(), pageSource: 'captured', screen: { kind: 'corrupt' }, expected: EXPECT_QTY2 },
    {
        caseId: 'A03_screenshot_dimension_mismatch',
        title: 'Healthy tree; screenshot is 320 px wide while the hierarchy is 360 px',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ width: 320 }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'A04_transition_ambiguous',
        title: 'Page source captured mid-navigation: cart and checkout-info fragments both attached',
        app: cart({ screen: 'cart_to_checkout_transition' }),
        pageSource: 'captured',
        screen: rendered(),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'A05_partial_occlusion_ambiguous',
        title: 'Help bubble partly covers the checkout button (about a third of it)',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'chat_bubble', bounds: { x1: 232, y1: 530, x2: 352, y2: 606 }, label: 'HELP' } }),
        expected: EXPECT_QTY2
    },
    { caseId: 'A06_page_source_missing', title: 'Screenshot fine; page source capture failed', app: cart(), pageSource: 'missing', screen: rendered(), expected: EXPECT_QTY2 },

    // Known limitation: nothing visible to either modality
    {
        caseId: 'L01_invisible_tap_interceptor',
        title: 'Transparent window intercepts taps over the checkout button (invisible in pixels and tree)',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'invisible_interceptor', bounds: { x1: 0, y1: 400, x2: 360, y2: 640 } } }),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_TAP_HAD_NO_EFFECT
    },

    // Boundary probes for the checkout-button guideline ("hidden" = at least half the area or the
    // centre point covered). Added after review; rule V1 was then aligned with the guideline, so
    // these four are not held-out evidence.
    {
        caseId: 'B01_centre_bubble',
        title: 'Small 40x40 bubble over the centre of the checkout button (about 9% of its area)',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'chat_bubble', bounds: { x1: 160, y1: 548, x2: 200, y2: 588 } } }),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_TAP_HAD_NO_EFFECT
    },
    {
        caseId: 'B02_left_half_dialog',
        title: 'Dialog over the left 51% of the checkout button, centre included',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'promo_dialog', bounds: { x1: 0, y1: 500, x2: 184, y2: 620 }, label: 'SALE' } }),
        expected: EXPECT_QTY2,
        stepError: CHECKOUT_TAP_HAD_NO_EFFECT
    },
    {
        caseId: 'B03_half_cover_centre_visible',
        title: 'Dialog over exactly half of the checkout button; the centre stays visible, so the tap still works',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'promo_dialog', bounds: { x1: 0, y1: 500, x2: 180, y2: 620 }, label: 'SALE' } }),
        expected: EXPECT_QTY2
    },
    {
        caseId: 'B04_just_under_half_cover',
        title: 'Dialog over 49% of the checkout button (right side); the centre stays visible',
        app: cart(),
        pageSource: 'captured',
        screen: rendered({ overlay: { kind: 'promo_dialog', bounds: { x1: 184, y1: 500, x2: 360, y2: 620 }, label: 'SALE' } }),
        expected: EXPECT_QTY2
    }
];

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

const KEYBOARD_BACKGROUND: Rgb = [209, 212, 217];
const KEY_FACE: Rgb = [250, 250, 250];

const write = (canvas: Canvas, bounds: Bounds, value: string, color: Rgb, clipRightX?: number): void => {
    const origin = textOrigin(bounds);
    drawText(canvas, origin.x, origin.y, value, color, { scale: TEXT_SCALE, clipRightX });
};

const writeCentered = (canvas: Canvas, bounds: Bounds, value: string, color: Rgb): void => {
    const origin = centredTextOrigin(bounds, value);
    drawText(canvas, origin.x, origin.y, value, color, { scale: TEXT_SCALE });
};

const fill = (canvas: Canvas, b: Bounds, color: Rgb): void => canvas.fillRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1, color);

const drawKeyboard = (canvas: Canvas, b: Bounds): void => {
    fill(canvas, b, KEYBOARD_BACKGROUND);
    const rows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
    rows.forEach((row, r) => {
        const keyWidth = 32;
        const gap = 4;
        const rowWidth = row.length * keyWidth + (row.length - 1) * gap;
        const startX = b.x1 + Math.floor((b.x2 - b.x1 - rowWidth) / 2);
        const y = b.y1 + 10 + r * 56;
        [...row].forEach((key, k) => {
            const keyBounds = { x1: startX + k * (keyWidth + gap), y1: y, x2: startX + k * (keyWidth + gap) + keyWidth, y2: y + 48 };
            fill(canvas, keyBounds, KEY_FACE);
            writeCentered(canvas, keyBounds, key, PALETTE.text);
        });
    });
    fill(canvas, { x1: 80, y1: b.y1 + 178, x2: 280, y2: b.y1 + 226 }, KEY_FACE);
};

/** Renders the scene's screenshot pixels, or null when no screenshot was captured. */
export const renderScene = (scene: SceneSpec): Canvas | null => {
    const screen = scene.screen;
    if (screen.kind === 'missing') return null;
    const app = scene.app;
    const canvas = new Canvas(screen.width ?? SCREEN.width, SCREEN.height, PALETTE.background);

    fill(canvas, REGIONS.statusBar, PALETTE.statusBar);
    drawText(canvas, 8, 5, '9:41', PALETTE.headerText, { scale: TEXT_SCALE });
    fill(canvas, REGIONS.header, PALETTE.header);
    drawText(canvas, 20, 44, 'MY CART', PALETTE.headerText, { scale: TEXT_SCALE });

    const banner = app.errorBanner ?? screen.untrackedErrorBanner;
    if (banner) {
        fill(canvas, REGIONS.errorBanner, PALETTE.errorRed);
        drawText(canvas, BANNER_TEXT_ORIGIN.x, BANNER_TEXT_ORIGIN.y, banner, PALETTE.errorText, { scale: TEXT_SCALE });
    }

    fill(canvas, REGIONS.productImage, PALETTE.image);
    write(canvas, REGIONS.title, app.productName, PALETTE.text);
    write(canvas, REGIONS.price, app.unitPrice, PALETTE.text);
    fill(canvas, REGIONS.minus, PALETTE.stepper);
    writeCentered(canvas, REGIONS.minus, '-', PALETTE.text);
    write(canvas, REGIONS.quantity, screen.quantityText ?? app.quantity, PALETTE.text);
    fill(canvas, REGIONS.plus, PALETTE.stepper);
    writeCentered(canvas, REGIONS.plus, '+', PALETTE.text);
    write(canvas, REGIONS.items, app.itemsLabel, PALETTE.text);
    canvas.fillRect(16, 289, 328, 2, PALETTE.divider);
    write(canvas, REGIONS.totalLabel, 'TOTAL:', PALETTE.text);
    write(canvas, REGIONS.total, screen.totalText ?? app.total, PALETTE.text, screen.totalClipRightX);

    if (app.checkout !== 'missing') {
        fill(canvas, REGIONS.checkout, app.checkout === 'enabled' ? PALETTE.button : PALETTE.divider);
        writeCentered(canvas, REGIONS.checkout, 'CHECKOUT', PALETTE.buttonText);
    }

    if (screen.toast) {
        fill(canvas, REGIONS.toast, PALETTE.toast);
        writeCentered(canvas, REGIONS.toast, screen.toast, PALETTE.toastText);
    }

    if (app.screen === 'cart_to_checkout_transition') {
        fill(canvas, { x1: 180, y1: 80, x2: SCREEN.width, y2: SCREEN.height }, PALETTE.background);
        canvas.fillRect(180, 80, 2, SCREEN.height - 80, PALETTE.divider);
        drawText(canvas, 188, 94, 'CHECKOUT INFO', PALETTE.text, { scale: TEXT_SCALE });
    }

    const overlay = screen.overlay;
    if (overlay) {
        if (overlay.kind === 'soft_keyboard') {
            drawKeyboard(canvas, overlay.bounds);
        } else if (overlay.kind === 'promo_dialog' || overlay.kind === 'chat_bubble') {
            fill(canvas, overlay.bounds, PALETTE.overlay);
            if (overlay.label) writeCentered(canvas, overlay.bounds, overlay.label, PALETTE.overlayText);
        }
        // invisible_interceptor: intentionally draws nothing.
    }

    return canvas;
};

export const buildSceneXml = (scene: SceneSpec): string | null =>
    scene.pageSource === 'missing' ? null : buildPageSourceXml(buildCartTree(scene.app));

export const buildSceneLog = (scene: SceneSpec): CheckpointLog => ({
    checkpoint: 'cart_before_checkout',
    expected: { ...scene.expected },
    steps: [
        'launch synthetic cart app (fixture, no device)',
        `add "${scene.expected.productName}" to cart`,
        `set quantity to ${scene.expected.quantity}`,
        'open cart',
        'assert quantity and total text, assert no error element is displayed',
        'tap checkout and wait for the checkout-info screen',
        'capture page source + screenshot (at the checkpoint, or when a step failed)'
    ],
    stepError: scene.stepError ? { ...scene.stepError } : null
});

// ---------------------------------------------------------------------------------------------
// Rendered facts: computed from the scene specification that the renderer draws (overlay
// geometry, texts and flags), not read back from the pixels. Used to cross-check hand-authored
// labels. Labelling guideline for the checkout button: "hidden" when at least half of its area
// or its centre point is covered by a visible overlay, "partially_hidden" when any smaller part
// is. Rule V1 implements the same guideline from pixels.
// ---------------------------------------------------------------------------------------------

export type CheckoutButtonVisibility = 'visible' | 'partially_hidden' | 'hidden' | 'absent';

export type RenderedFacts = {
    screen: CartTreeModel['screen'];
    screenshotUsable: boolean;
    checkoutButton: CheckoutButtonVisibility | null;
    errorVisible: boolean | null;
    renderedQuantity: string | null;
    renderedTotal: string | null;
};

const intersectionArea = (a: Bounds, b: Bounds): number =>
    Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

const area = (b: Bounds): number => (b.x2 - b.x1) * (b.y2 - b.y1);

const contains = (b: Bounds, x: number, y: number): boolean => x >= b.x1 && x < b.x2 && y >= b.y1 && y < b.y2;

const visibleTotal = (value: string, clipRightX: number | undefined): string => {
    if (clipRightX === undefined) return value;
    const originX = textOrigin(REGIONS.total).x;
    const fullyVisible = [...value].filter((_, index) => originX + index * glyphAdvance(TEXT_SCALE) + GLYPH_COLUMNS * TEXT_SCALE <= clipRightX).length;
    return fullyVisible < value.length ? `${value.slice(0, fullyVisible)}…` : value;
};

export const computeRenderedFacts = (scene: SceneSpec): RenderedFacts => {
    const screen = scene.screen;
    const usable = screen.kind === 'rendered' && (screen.width ?? SCREEN.width) === SCREEN.width;
    const base = { screen: scene.app.screen, screenshotUsable: usable };
    if (screen.kind === 'missing' || !usable || scene.app.screen !== 'cart') {
        return { ...base, checkoutButton: null, errorVisible: null, renderedQuantity: null, renderedTotal: null };
    }

    let checkoutButton: CheckoutButtonVisibility = 'visible';
    if (scene.app.checkout === 'missing') {
        checkoutButton = 'absent';
    } else if (screen.overlay && screen.overlay.kind !== 'invisible_interceptor') {
        const button = REGIONS.checkout;
        const covered = intersectionArea(screen.overlay.bounds, button) / area(button);
        const centreCovered = contains(screen.overlay.bounds, (button.x1 + button.x2) / 2, (button.y1 + button.y2) / 2);
        if (covered >= 0.5 || centreCovered) checkoutButton = 'hidden';
        else if (covered > 0) checkoutButton = 'partially_hidden';
    }

    return {
        ...base,
        checkoutButton,
        errorVisible: Boolean(scene.app.errorBanner ?? screen.untrackedErrorBanner),
        renderedQuantity: screen.quantityText ?? scene.app.quantity,
        renderedTotal: visibleTotal(screen.totalText ?? scene.app.total, screen.totalClipRightX)
    };
};
