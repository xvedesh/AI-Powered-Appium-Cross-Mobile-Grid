/**
 * Minimal PNG writer/reader built on Node's zlib (no image dependency).
 * Writes 8-bit RGB, non-interlaced. Reads 8-bit RGB/RGBA, non-interlaced, all five scanline
 * filters, and validates the signature and every chunk CRC so a corrupt screenshot is detected
 * instead of being analysed as if it were real.
 */
import zlib from 'node:zlib';

export type RgbImage = {
    width: number;
    height: number;
    /** Row-major RGB bytes, length width * height * 3. */
    data: Uint8Array;
};

export class PngDecodeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PngDecodeError';
    }
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();

export const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
        crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
};

const buildChunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, crc]);
};

export const encodePng = (image: RgbImage): Buffer => {
    if (image.data.length !== image.width * image.height * 3) {
        throw new Error(`RGB buffer length ${image.data.length} does not match ${image.width}x${image.height}`);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(image.width, 0);
    header.writeUInt32BE(image.height, 4);
    header[8] = 8; // bit depth
    header[9] = 2; // colour type: truecolour RGB
    header[10] = 0; // compression
    header[11] = 0; // filter method
    header[12] = 0; // no interlace

    const stride = image.width * 3;
    const raw = Buffer.alloc((stride + 1) * image.height);
    for (let y = 0; y < image.height; y += 1) {
        raw[y * (stride + 1)] = 0; // filter type None
        raw.set(image.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }

    return Buffer.concat([
        SIGNATURE,
        buildChunk('IHDR', header),
        buildChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        buildChunk('IEND', Buffer.alloc(0))
    ]);
};

const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
};

export const decodePng = (bytes: Buffer): RgbImage => {
    if (bytes.length < SIGNATURE.length || !bytes.subarray(0, 8).equals(SIGNATURE)) {
        throw new PngDecodeError('bad PNG signature');
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let channels = 0;
    let sawHeader = false;
    let sawEnd = false;
    const idat: Buffer[] = [];

    while (offset < bytes.length) {
        if (offset + 12 > bytes.length) {
            throw new PngDecodeError(`truncated chunk header at byte ${offset}`);
        }
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        const end = offset + 8 + length;
        if (end + 4 > bytes.length) {
            throw new PngDecodeError(`truncated ${type} chunk at byte ${offset}`);
        }
        const typeAndData = bytes.subarray(offset + 4, end);
        const expectedCrc = bytes.readUInt32BE(end);
        if (crc32(typeAndData) !== expectedCrc) {
            throw new PngDecodeError(`CRC mismatch in ${type} chunk at byte ${offset}`);
        }
        const data = bytes.subarray(offset + 8, end);

        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            const bitDepth = data[8];
            const colourType = data[9];
            const interlace = data[12];
            if (bitDepth !== 8 || (colourType !== 2 && colourType !== 6) || interlace !== 0) {
                throw new PngDecodeError(`unsupported PNG format (bitDepth=${bitDepth}, colourType=${colourType}, interlace=${interlace})`);
            }
            channels = colourType === 2 ? 3 : 4;
            sawHeader = true;
        } else if (type === 'IDAT') {
            idat.push(Buffer.from(data));
        } else if (type === 'IEND') {
            sawEnd = true;
            break;
        }
        offset = end + 4;
    }

    if (!sawHeader) throw new PngDecodeError('missing IHDR chunk');
    if (!sawEnd) throw new PngDecodeError('missing IEND chunk');
    if (idat.length === 0) throw new PngDecodeError('missing IDAT chunk');

    let raw: Buffer;
    try {
        raw = zlib.inflateSync(Buffer.concat(idat));
    } catch (error) {
        throw new PngDecodeError(`IDAT inflate failed: ${(error as Error).message}`);
    }

    const stride = width * channels;
    if (raw.length !== (stride + 1) * height) {
        throw new PngDecodeError(`decompressed size ${raw.length} does not match ${width}x${height}`);
    }

    const pixels = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const out = y * stride;
        const prev = y > 0 ? out - stride : -1;
        for (let x = 0; x < stride; x += 1) {
            const left = x >= channels ? pixels[out + x - channels] : 0;
            const up = prev >= 0 ? pixels[prev + x] : 0;
            const upLeft = prev >= 0 && x >= channels ? pixels[prev + x - channels] : 0;
            let value: number;
            switch (filter) {
                case 0: value = line[x]; break;
                case 1: value = line[x] + left; break;
                case 2: value = line[x] + up; break;
                case 3: value = line[x] + Math.floor((left + up) / 2); break;
                case 4: value = line[x] + paeth(left, up, upLeft); break;
                default: throw new PngDecodeError(`unknown scanline filter ${filter} in row ${y}`);
            }
            pixels[out + x] = value & 0xff;
        }
    }

    if (channels === 3) {
        return { width, height, data: new Uint8Array(pixels) };
    }
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
        rgb[j] = pixels[i];
        rgb[j + 1] = pixels[i + 1];
        rgb[j + 2] = pixels[i + 2];
    }
    return { width, height, data: rgb };
};
