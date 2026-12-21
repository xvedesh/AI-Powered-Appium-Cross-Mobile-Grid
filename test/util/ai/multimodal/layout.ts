/**
 * Layout contract for the synthetic cart screen. The renderer and the deterministic visual
 * extractor share it: the extractor knows where each node's text is drawn and which colours mean
 * "button", "overlay" or "error". That is what makes the visual signal deterministic, and also
 * why it only works on screens drawn with this contract (see docs/benchmark/multimodal-benchmark.md).
 */
import { glyphAdvance, GLYPH_ROWS, Rgb } from './canvas';
import { Bounds } from './types';

export const SCREEN = { width: 360, height: 640 } as const;

export const SYNTHETIC_PACKAGE = 'com.synthetic.cart';
export const rid = (id: string): string => `${SYNTHETIC_PACKAGE}:id/${id}`;

export const PALETTE: Record<string, Rgb> = {
    background: [255, 255, 255],
    statusBar: [32, 33, 36],
    header: [61, 47, 143],
    headerText: [255, 255, 255],
    text: [33, 33, 33],
    image: [200, 200, 200],
    stepper: [228, 228, 228],
    divider: [224, 224, 224],
    button: [30, 142, 62],
    buttonText: [255, 255, 255],
    overlay: [55, 71, 79],
    overlayText: [255, 255, 255],
    errorRed: [217, 48, 37],
    errorText: [255, 255, 255],
    toast: [66, 66, 66],
    toastText: [255, 255, 255]
};

export const TEXT_SCALE = 2;
export const TEXT_PAD_X = 4;
export const TEXT_PAD_Y = 2;
export const COLOR_TOLERANCE = 40;
/** Where the renderer draws the first glyph of an error banner (tree-backed or not). */
export const BANNER_TEXT_ORIGIN = { x: 8, y: 93 } as const;

const box = (x1: number, y1: number, x2: number, y2: number): Bounds => ({ x1, y1, x2, y2 });

export const REGIONS = {
    statusBar: box(0, 0, 360, 24),
    header: box(0, 24, 360, 80),
    errorBanner: box(0, 80, 360, 120),
    cartRoot: box(0, 80, 360, 640),
    productImage: box(16, 132, 80, 196),
    title: box(88, 132, 356, 150),
    price: box(88, 160, 200, 178),
    minus: box(88, 204, 120, 236),
    quantity: box(128, 206, 176, 224),
    plus: box(184, 204, 216, 236),
    items: box(16, 262, 200, 280),
    totalLabel: box(16, 300, 100, 318),
    total: box(216, 300, 344, 318),
    toast: box(60, 420, 300, 456),
    checkout: box(16, 540, 344, 596)
} as const;

export const RESOURCE_IDS = {
    screenTitle: rid('screenTitleTV'),
    cartRoot: rid('cartRoot'),
    checkoutInfoRoot: rid('checkoutInfoRoot'),
    errorBanner: rid('errorBannerTV'),
    title: rid('titleTV'),
    price: rid('priceTV'),
    minus: rid('minusIV'),
    quantity: rid('quantityTV'),
    plus: rid('plusIV'),
    items: rid('itemsTV'),
    totalLabel: rid('totalLabelTV'),
    total: rid('totalPriceTV'),
    checkout: rid('checkoutBt')
} as const;

/** Where drawText puts the first glyph of a text node. */
export const textOrigin = (bounds: Bounds): { x: number; y: number } => ({ x: bounds.x1 + TEXT_PAD_X, y: bounds.y1 + TEXT_PAD_Y });

/** Width in pixels of a text run drawn at TEXT_SCALE. */
export const textWidth = (value: string): number => value.length * glyphAdvance(TEXT_SCALE) - TEXT_SCALE;

/**
 * Origin of a text run centred in bounds. The renderer draws button and overlay labels this way,
 * and rule V1 uses it to know which pixels of an uncovered checkout button are label text.
 */
export const centredTextOrigin = (bounds: Bounds, value: string): { x: number; y: number } => ({
    x: bounds.x1 + Math.floor((bounds.x2 - bounds.x1 - textWidth(value)) / 2),
    y: bounds.y1 + Math.floor((bounds.y2 - bounds.y1 - GLYPH_ROWS * TEXT_SCALE) / 2)
});

export const formatBounds = (b: Bounds): string => `[${b.x1},${b.y1}][${b.x2},${b.y2}]`;

export const parseBounds = (value: string | undefined): Bounds | undefined => {
    const match = value?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
    if (!match) return undefined;
    return { x1: Number(match[1]), y1: Number(match[2]), x2: Number(match[3]), y2: Number(match[4]) };
};
