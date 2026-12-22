/**
 * Tiny RGB canvas plus a 5x7 bitmap font. The same font table is used to draw text into the
 * synthetic screenshots and to read it back (template matching on a grid we control). This is a
 * deterministic visual-signal extractor for the synthetic layout only; it is not OCR and does not
 * generalise to real device screenshots.
 */
import { RgbImage } from './png';

export type Rgb = readonly [number, number, number];

export class Canvas {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8Array;

    constructor(width: number, height: number, background: Rgb) {
        this.width = width;
        this.height = height;
        this.data = new Uint8Array(width * height * 3);
        this.fillRect(0, 0, width, height, background);
    }

    static fromImage(image: RgbImage): Canvas {
        const canvas = new Canvas(image.width, image.height, [0, 0, 0]);
        canvas.data.set(image.data);
        return canvas;
    }

    toImage(): RgbImage {
        return { width: this.width, height: this.height, data: this.data };
    }

    setPixel(x: number, y: number, color: Rgb): void {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
        const i = (y * this.width + x) * 3;
        this.data[i] = color[0];
        this.data[i + 1] = color[1];
        this.data[i + 2] = color[2];
    }

    getPixel(x: number, y: number): Rgb {
        const i = (y * this.width + x) * 3;
        return [this.data[i], this.data[i + 1], this.data[i + 2]];
    }

    fillRect(x: number, y: number, w: number, h: number, color: Rgb): void {
        const x0 = Math.max(0, Math.floor(x));
        const y0 = Math.max(0, Math.floor(y));
        const x1 = Math.min(this.width, Math.floor(x + w));
        const y1 = Math.min(this.height, Math.floor(y + h));
        for (let py = y0; py < y1; py += 1) {
            for (let px = x0; px < x1; px += 1) {
                this.setPixel(px, py, color);
            }
        }
    }
}

/** Max per-channel difference. */
export const colorDistance = (a: Rgb, b: Rgb): number =>
    Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

// 5x7 glyphs, one string per row, '#' = ink.
const FONT_ROWS: Record<string, string[]> = {
    ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
    '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    '3': ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
    '$': ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
    '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
    ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
    '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
    '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
    '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
    A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
    C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
    D: ['###..', '#..#.', '#...#', '#...#', '#...#', '#..#.', '###..'],
    E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
    F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
    G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
    H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
    I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
    K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
    L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
    M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
    N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
    O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
    Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
    R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
    S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
    W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
    X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
    Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
    Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####']
};

export const GLYPH_COLUMNS = 5;
export const GLYPH_ROWS = 7;
export const FONT_CHARACTERS = Object.keys(FONT_ROWS);

const PATTERN_TO_CHAR = new Map<string, string>(
    Object.entries(FONT_ROWS).map(([char, rows]) => [rows.join(''), char])
);

/** Horizontal advance per character, in pixels, for a given scale (5 columns + 1 gap). */
export const glyphAdvance = (scale: number): number => (GLYPH_COLUMNS + 1) * scale;

export type DrawTextOptions = {
    scale: number;
    /** Pixels at or beyond this x are not drawn (simulates a clipped/truncated label). */
    clipRightX?: number;
};

export const drawText = (canvas: Canvas, x: number, y: number, text: string, color: Rgb, options: DrawTextOptions): void => {
    const { scale } = options;
    const clip = options.clipRightX ?? Number.POSITIVE_INFINITY;
    [...text.toUpperCase()].forEach((char, index) => {
        const rows = FONT_ROWS[char];
        if (!rows) {
            throw new Error(`Character "${char}" is not in the synthetic font`);
        }
        const originX = x + index * glyphAdvance(scale);
        rows.forEach((row, r) => {
            [...row].forEach((cell, c) => {
                if (cell !== '#') return;
                for (let dy = 0; dy < scale; dy += 1) {
                    for (let dx = 0; dx < scale; dx += 1) {
                        const px = originX + c * scale + dx;
                        if (px < clip) {
                            canvas.setPixel(px, y + r * scale + dy, color);
                        }
                    }
                }
            });
        });
    });
};

export type ReadTextOptions = {
    scale: number;
    ink: Rgb;
    tolerance: number;
    maxX: number;
};

/**
 * Reads text drawn by drawText at a known origin. Each cell's 5x7 grid is sampled at pixel
 * centres. A blank cell is a space; an ink pattern that is not in the font (for example a glyph
 * cut in half) is "?". Trailing spaces are trimmed.
 */
export const readText = (canvas: Canvas, x: number, y: number, options: ReadTextOptions): string => {
    const { scale, ink, tolerance, maxX } = options;
    const advance = glyphAdvance(scale);
    const half = Math.floor(scale / 2);
    let out = '';
    for (let cell = 0; x + cell * advance + GLYPH_COLUMNS * scale <= maxX; cell += 1) {
        const originX = x + cell * advance;
        let pattern = '';
        for (let r = 0; r < GLYPH_ROWS; r += 1) {
            for (let c = 0; c < GLYPH_COLUMNS; c += 1) {
                const px = originX + c * scale + half;
                const py = y + r * scale + half;
                const inside = px >= 0 && py >= 0 && px < canvas.width && py < canvas.height;
                pattern += inside && colorDistance(canvas.getPixel(px, py), ink) <= tolerance ? '#' : '.';
            }
        }
        out += PATTERN_TO_CHAR.get(pattern) ?? '?';
    }
    return out.replace(/\s+$/, '');
};
