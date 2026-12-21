import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { Canvas, drawText, FONT_CHARACTERS, readText } from '../util/ai/multimodal/canvas';
import { formatBounds, PALETTE, parseBounds, REGIONS, RESOURCE_IDS } from '../util/ai/multimodal/layout';
import { buildCartTree, buildPageSourceXml, CartTreeModel, findNode, PageSourceParseError, parsePageSource } from '../util/ai/multimodal/pageSource';
import { crc32, decodePng, encodePng, PngDecodeError } from '../util/ai/multimodal/png';

const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
};

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const header = (width: number, height: number, colourType: number, bitDepth = 8, interlace = 0): Buffer => {
    const h = Buffer.alloc(13);
    h.writeUInt32BE(width, 0);
    h.writeUInt32BE(height, 4);
    h[8] = bitDepth;
    h[9] = colourType;
    h[12] = interlace;
    return h;
};

const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
};

/** Encodes RGB rows with a chosen filter per row, to exercise every decoder filter path. */
const encodeFiltered = (width: number, height: number, pixels: Uint8Array, filters: number[], channels = 3): Buffer => {
    const stride = width * channels;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y += 1) {
        const filter = filters[y % filters.length];
        raw[y * (stride + 1)] = filter;
        for (let x = 0; x < stride; x += 1) {
            const value = pixels[y * stride + x];
            const left = x >= channels ? pixels[y * stride + x - channels] : 0;
            const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
            const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
            const predictor = [0, left, up, Math.floor((left + up) / 2), paeth(left, up, upLeft)][filter];
            raw[y * (stride + 1) + 1 + x] = (value - predictor) & 0xff;
        }
    }
    return Buffer.concat([SIGNATURE, chunk('IHDR', header(width, height, channels === 3 ? 2 : 6)), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

const gradient = (width: number, height: number, channels: number): Uint8Array => {
    const data = new Uint8Array(width * height * channels);
    for (let i = 0; i < data.length; i += 1) data[i] = (i * 37 + Math.floor(i / 7) * 11) & 0xff;
    return data;
};

test('png: encode/decode round-trips RGB pixels exactly', () => {
    const data = gradient(7, 5, 3);
    const decoded = decodePng(encodePng({ width: 7, height: 5, data }));
    assert.equal(decoded.width, 7);
    assert.equal(decoded.height, 5);
    assert.deepEqual(Buffer.from(decoded.data), Buffer.from(data));
});

test('png: decodes every scanline filter (None, Sub, Up, Average, Paeth)', () => {
    const data = gradient(6, 5, 3);
    const decoded = decodePng(encodeFiltered(6, 5, data, [0, 1, 2, 3, 4]));
    assert.deepEqual(Buffer.from(decoded.data), Buffer.from(data));
});

test('png: decodes RGBA by dropping the alpha channel', () => {
    const rgba = gradient(3, 2, 4);
    const decoded = decodePng(encodeFiltered(3, 2, rgba, [4], 4));
    const expected = Buffer.alloc(3 * 2 * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
        expected[j] = rgba[i];
        expected[j + 1] = rgba[i + 1];
        expected[j + 2] = rgba[i + 2];
    }
    assert.deepEqual(Buffer.from(decoded.data), expected);
});

test('png: rejects bad signature, CRC mismatch, truncation, missing chunks and unsupported formats', () => {
    const good = encodePng({ width: 2, height: 2, data: new Uint8Array(12) });
    assert.throws(() => decodePng(Buffer.from('not a png at all')), (e: Error) => e instanceof PngDecodeError && /signature/.test(e.message));

    const flipped = Buffer.from(good);
    flipped[good.indexOf('IDAT') + 6] ^= 0xff;
    assert.throws(() => decodePng(flipped), (e: Error) => e instanceof PngDecodeError && /CRC mismatch in IDAT/.test(e.message));

    assert.throws(() => decodePng(good.subarray(0, good.length - 6)), (e: Error) => e instanceof PngDecodeError && /truncated/.test(e.message));
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IEND', Buffer.alloc(0))])), /missing IHDR/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(1, 1, 2)), chunk('IEND', Buffer.alloc(0))])), /missing IDAT/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(1, 1, 2)), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 1, 2, 3])))])), /missing IEND/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(1, 1, 2, 16)), chunk('IEND', Buffer.alloc(0))])), /unsupported PNG format/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(1, 1, 2)), chunk('IDAT', Buffer.from('not zlib')), chunk('IEND', Buffer.alloc(0))])), /inflate failed/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(2, 2, 2)), chunk('IDAT', zlib.deflateSync(Buffer.alloc(3))), chunk('IEND', Buffer.alloc(0))])), /does not match 2x2/);
    assert.throws(() => decodePng(Buffer.concat([SIGNATURE, chunk('IHDR', header(1, 1, 2)), chunk('IDAT', zlib.deflateSync(Buffer.from([9, 0, 0, 0]))), chunk('IEND', Buffer.alloc(0))])), /unknown scanline filter 9/);
    assert.throws(() => encodePng({ width: 2, height: 2, data: new Uint8Array(5) }), /does not match 2x2/);
});

test('canvas: every font character reads back as itself; blank reads as empty; a cut glyph reads as "?"', () => {
    const text = FONT_CHARACTERS.filter((c) => c !== ' ').join('');
    const canvas = new Canvas(text.length * 12 + 20, 30, PALETTE.background);
    drawText(canvas, 4, 4, text, PALETTE.text, { scale: 2 });
    assert.equal(readText(canvas, 4, 4, { scale: 2, ink: PALETTE.text, tolerance: 40, maxX: canvas.width }), text);

    const blank = new Canvas(80, 30, PALETTE.background);
    assert.equal(readText(blank, 4, 4, { scale: 2, ink: PALETTE.text, tolerance: 40, maxX: 80 }), '');

    const clipped = new Canvas(80, 30, PALETTE.background);
    drawText(clipped, 4, 4, '88', PALETTE.text, { scale: 2, clipRightX: 4 + 12 + 5 });
    assert.equal(readText(clipped, 4, 4, { scale: 2, ink: PALETTE.text, tolerance: 40, maxX: 80 }), '8?');

    assert.throws(() => drawText(clipped, 0, 0, '#', PALETTE.text, { scale: 2 }), /not in the synthetic font/);
    assert.deepEqual(Canvas.fromImage(clipped.toImage()).getPixel(5, 5), clipped.getPixel(5, 5));
    clipped.setPixel(-1, 999, PALETTE.text); // out of range is ignored
});

const healthyCart = (overrides: Partial<CartTreeModel> = {}): CartTreeModel => ({
    screen: 'cart',
    productName: 'SYNTHETIC BACKPACK',
    unitPrice: '$29.99',
    quantity: '2',
    itemsLabel: '2 ITEMS',
    total: '$59.98',
    checkout: 'enabled',
    ...overrides
});

test('pageSource: builder and reader round-trip ids, text, bounds and escaped characters', () => {
    const xml = buildPageSourceXml(buildCartTree(healthyCart({ productName: 'A & B <"x">', errorBanner: "it's down" })));
    const parsed = parsePageSource(xml);
    assert.equal(parsed.width, 360);
    assert.equal(parsed.height, 640);
    assert.equal(findNode(parsed, RESOURCE_IDS.title)?.text, 'A & B <"x">');
    assert.equal(findNode(parsed, RESOURCE_IDS.errorBanner)?.text, "it's down");
    assert.deepEqual(findNode(parsed, RESOURCE_IDS.checkout)?.bounds, REGIONS.checkout);
    assert.equal(findNode(parsed, RESOURCE_IDS.checkoutInfoRoot), undefined);
});

test('pageSource: optional nodes follow the model (missing/disabled checkout, transition root)', () => {
    const missing = parsePageSource(buildPageSourceXml(buildCartTree(healthyCart({ checkout: 'missing' }))));
    assert.equal(findNode(missing, RESOURCE_IDS.checkout), undefined);
    const disabled = parsePageSource(buildPageSourceXml(buildCartTree(healthyCart({ checkout: 'disabled' }))));
    assert.equal(findNode(disabled, RESOURCE_IDS.checkout)?.attributes.enabled, 'false');
    const transition = parsePageSource(buildPageSourceXml(buildCartTree(healthyCart({ screen: 'cart_to_checkout_transition' }))));
    assert.ok(findNode(transition, RESOURCE_IDS.checkoutInfoRoot));
});

test('pageSource: reader rejects documents without a usable hierarchy root', () => {
    assert.throws(() => parsePageSource('<html><body/></html>'), (e: Error) => e instanceof PageSourceParseError && /no <hierarchy>/.test(e.message));
    assert.throws(() => parsePageSource('<hierarchy width="0" height="abc"></hierarchy>'), /valid width\/height/);
});

test('layout: bounds format and parse are inverse; malformed bounds parse to undefined', () => {
    assert.deepEqual(parseBounds(formatBounds(REGIONS.total)), REGIONS.total);
    assert.equal(parseBounds('[1,2][3]'), undefined);
    assert.equal(parseBounds(undefined), undefined);
});
