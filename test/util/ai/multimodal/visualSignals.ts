/**
 * Deterministic visual-signal extractor. It is NOT a vision model: it measures pixel colours
 * inside regions taken from the page source and reads text drawn with the synthetic 5x7 font.
 * Its thresholds and colours come from the synthetic layout contract (layout.ts), so it only
 * applies to screens drawn with that contract.
 */
import { Canvas, colorDistance, drawText, readText } from './canvas';
import { BANNER_TEXT_ORIGIN, centredTextOrigin, COLOR_TOLERANCE, formatBounds, PALETTE, RESOURCE_IDS, TEXT_SCALE, textOrigin } from './layout';
import { findNode } from './pageSource';
import { RgbImage } from './png';
import { Bounds, CheckpointLog, DefectClass, ParsedPageSource, RuleId, SeededRegression, VisualSignal } from './types';

/**
 * V1 implements the labelling guideline for the checkout button directly:
 *   hidden            at least OCCLUSION_HIDDEN_AREA of its area is covered, or its centre point is
 *   partially hidden  any smaller part is covered (the analyzer abstains: one frame cannot say
 *                     whether the button is usable)
 * "Covered" means the pixel differs from the expected rendering of an uncovered button (button
 * colour plus the node's own label text, both from the layout contract).
 */
export const OCCLUSION_HIDDEN_AREA = 0.5;
export const UNTRACKED_ERROR_MIN_PIXELS = 400;

export type VisualFinding = { rule: RuleId; defect: DefectClass; detail: string };
export type VisualAmbiguity = { rule: RuleId; detail: string };

export type VisualAnalysis = {
    signals: VisualSignal[];
    defects: VisualFinding[];
    ambiguities: VisualAmbiguity[];
};

const round = (value: number): number => Number(value.toFixed(3));

const inside = (b: Bounds, x: number, y: number): boolean => x >= b.x1 && x < b.x2 && y >= b.y1 && y < b.y2;

/** Node bounds clipped to the screenshot, or null when nothing of the node is on screen. */
export const clampToCanvas = (canvas: Canvas, bounds: Bounds): Bounds | null => {
    const clamped = {
        x1: Math.max(0, bounds.x1),
        y1: Math.max(0, bounds.y1),
        x2: Math.min(canvas.width, bounds.x2),
        y2: Math.min(canvas.height, bounds.y2)
    };
    return clamped.x2 > clamped.x1 && clamped.y2 > clamped.y1 ? clamped : null;
};

export type OcclusionMeasure = { coveredFraction: number; centreCovered: boolean };

/**
 * Compares the button's pixels with the expected rendering of an uncovered button: the button
 * colour, with `label` drawn centred in the button text colour. Returns the covered fraction and
 * whether the centre pixel is covered. Without a label (or with the seeded regression that drops
 * it) the label pixels themselves count as covered.
 */
export const measureOcclusion = (canvas: Canvas, bounds: Bounds, label = ''): OcclusionMeasure => {
    const visible = clampToCanvas(canvas, bounds);
    if (!visible) return { coveredFraction: 1, centreCovered: true };
    const expected = new Canvas(bounds.x2 - bounds.x1, bounds.y2 - bounds.y1, PALETTE.button);
    if (label) {
        const origin = centredTextOrigin({ x1: 0, y1: 0, x2: expected.width, y2: expected.height }, label);
        drawText(expected, origin.x, origin.y, label, PALETTE.buttonText, { scale: TEXT_SCALE });
    }
    const covered = (x: number, y: number): boolean => colorDistance(canvas.getPixel(x, y), expected.getPixel(x - bounds.x1, y - bounds.y1)) > COLOR_TOLERANCE;
    let total = 0;
    let coveredCount = 0;
    for (let y = visible.y1; y < visible.y2; y += 1) {
        for (let x = visible.x1; x < visible.x2; x += 1) {
            total += 1;
            if (covered(x, y)) coveredCount += 1;
        }
    }
    const centreX = Math.floor((bounds.x1 + bounds.x2) / 2);
    const centreY = Math.floor((bounds.y1 + bounds.y2) / 2);
    return { coveredFraction: coveredCount / total, centreCovered: covered(centreX, centreY) };
};

/** Error-red pixels that are not inside a tree-backed error node. */
export const findUntrackedErrorPixels = (canvas: Canvas, trackedErrorBounds: Bounds[]): { count: number; box: Bounds | null } => {
    let count = 0;
    let box: Bounds | null = null;
    for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
            if (trackedErrorBounds.some((b) => inside(b, x, y))) continue;
            if (colorDistance(canvas.getPixel(x, y), PALETTE.errorRed) > COLOR_TOLERANCE) continue;
            count += 1;
            box = box
                ? { x1: Math.min(box.x1, x), y1: Math.min(box.y1, y), x2: Math.max(box.x2, x + 1), y2: Math.max(box.y2, y + 1) }
                : { x1: x, y1: y, x2: x + 1, y2: y + 1 };
        }
    }
    return { count, box };
};

const readNodeText = (canvas: Canvas, bounds: Bounds): string => {
    const origin = textOrigin(bounds);
    return readText(canvas, origin.x, origin.y, { scale: TEXT_SCALE, ink: PALETTE.text, tolerance: COLOR_TOLERANCE, maxX: bounds.x2 });
};

export const classifyRenderedTotal = (rendered: string, treeText: string): DefectClass | null => {
    if (rendered === treeText) return null;
    if (rendered === '') return 'total_blank';
    if (rendered.includes('?') || (treeText.startsWith(rendered) && rendered.length < treeText.length)) return 'total_truncated';
    return 'total_render_mismatch';
};

export const extractVisualSignals = (
    image: RgbImage,
    source: ParsedPageSource,
    log: CheckpointLog,
    disabledRules: ReadonlySet<RuleId> = new Set(),
    regressions: ReadonlySet<SeededRegression> = new Set()
): VisualAnalysis => {
    const canvas = Canvas.fromImage(image);
    const analysis: VisualAnalysis = { signals: [], defects: [], ambiguities: [] };

    // V1: is the checkout button actually visible where the tree says it is?
    const checkout = findNode(source, RESOURCE_IDS.checkout);
    if (!disabledRules.has('V1_checkout_occlusion')) {
        const onScreen = checkout?.bounds ? clampToCanvas(canvas, checkout.bounds) : null;
        const partlyOffScreen = Boolean(checkout?.bounds && onScreen && JSON.stringify(onScreen) !== JSON.stringify(checkout.bounds));
        if (checkout?.bounds && checkout.attributes.enabled !== 'false' && partlyOffScreen) {
            analysis.signals.push({
                rule: 'V1_checkout_occlusion',
                signal: 'checkout_bounds_off_screen',
                region: formatBounds(checkout.bounds),
                value: onScreen ? formatBounds(onScreen) : 'none',
                threshold: 'node bounds must lie inside the screenshot',
                outcome: 'ambiguous'
            });
            analysis.ambiguities.push({ rule: 'V1_checkout_occlusion', detail: `checkout button bounds ${formatBounds(checkout.bounds)} extend past the screenshot; visibility cannot be measured` });
        } else if (checkout?.bounds && checkout.attributes.enabled !== 'false') {
            const label = regressions.has('V1_ignore_button_label') ? '' : (checkout.text ?? '');
            const measured = measureOcclusion(canvas, checkout.bounds, label);
            const covered = round(measured.coveredFraction);
            const hidden = measured.coveredFraction >= OCCLUSION_HIDDEN_AREA || measured.centreCovered;
            const outcome = hidden ? 'defect' : measured.coveredFraction > 0 ? 'ambiguous' : 'ok';
            analysis.signals.push({
                rule: 'V1_checkout_occlusion',
                signal: 'checkout_covered_fraction',
                region: formatBounds(checkout.bounds),
                value: covered,
                threshold: `hidden if >= ${OCCLUSION_HIDDEN_AREA} or centre covered (centre covered: ${measured.centreCovered ? 'yes' : 'no'}); partially hidden if > 0`,
                outcome
            });
            const share = `${(covered * 100).toFixed(1)}% of the checkout button is covered`;
            if (outcome === 'defect') {
                analysis.defects.push({ rule: 'V1_checkout_occlusion', defect: 'checkout_button_occluded', detail: `${share}${measured.centreCovered ? ', including its centre' : ''}` });
            } else if (outcome === 'ambiguous') {
                analysis.ambiguities.push({ rule: 'V1_checkout_occlusion', detail: `${share} and its centre is visible; usability cannot be decided from one frame` });
            }
        } else {
            analysis.signals.push({ rule: 'V1_checkout_occlusion', signal: 'checkout_covered_fraction', value: 'n/a', outcome: 'not_applicable' });
        }
    }

    // V2: error-coloured pixels that the tree does not account for.
    if (!disabledRules.has('V2_untracked_error_banner')) {
        const tracked = source.nodes.filter((node) => node.resourceId === RESOURCE_IDS.errorBanner && node.bounds).map((node) => node.bounds as Bounds);
        const untracked = findUntrackedErrorPixels(canvas, tracked);
        const isDefect = untracked.count >= UNTRACKED_ERROR_MIN_PIXELS;
        const bannerText = isDefect
            ? readText(canvas, BANNER_TEXT_ORIGIN.x, BANNER_TEXT_ORIGIN.y, { scale: TEXT_SCALE, ink: PALETTE.errorText, tolerance: COLOR_TOLERANCE, maxX: canvas.width })
            : '';
        analysis.signals.push({
            rule: 'V2_untracked_error_banner',
            signal: 'untracked_error_pixels',
            region: untracked.box ? formatBounds(untracked.box) : undefined,
            value: untracked.count,
            threshold: `defect >= ${UNTRACKED_ERROR_MIN_PIXELS} px`,
            outcome: isDefect ? 'defect' : 'ok'
        });
        if (isDefect) {
            analysis.defects.push({
                rule: 'V2_untracked_error_banner',
                defect: 'error_banner_not_in_tree',
                detail: `error-coloured region ${formatBounds(untracked.box as Bounds)} with no tree node${bannerText ? `; reads "${bannerText}"` : ''}`
            });
        }
    }

    // V3: does the screen show the total the tree reports?
    const total = findNode(source, RESOURCE_IDS.total);
    if (!disabledRules.has('V3_total_render') && total?.bounds) {
        const rendered = readNodeText(canvas, total.bounds);
        const defect = classifyRenderedTotal(rendered, total.text ?? '');
        analysis.signals.push({
            rule: 'V3_total_render',
            signal: 'rendered_total_text',
            region: formatBounds(total.bounds),
            value: rendered,
            threshold: `equals tree text "${total.text ?? ''}"`,
            outcome: defect ? 'defect' : 'ok'
        });
        if (defect) {
            analysis.defects.push({ rule: 'V3_total_render', defect, detail: `screen shows "${rendered}", tree says "${total.text ?? ''}"` });
        }
    }

    // V4: does the screen show the quantity the tree reports?
    const quantity = findNode(source, RESOURCE_IDS.quantity);
    if (!disabledRules.has('V4_quantity_render') && quantity?.bounds) {
        const rendered = readNodeText(canvas, quantity.bounds);
        const matches = rendered === (quantity.text ?? '');
        analysis.signals.push({
            rule: 'V4_quantity_render',
            signal: 'rendered_quantity_text',
            region: formatBounds(quantity.bounds),
            value: rendered,
            threshold: `equals tree text "${quantity.text ?? ''}" (log expects "${log.expected.quantity}")`,
            outcome: matches ? 'ok' : 'defect'
        });
        if (!matches) {
            analysis.defects.push({ rule: 'V4_quantity_render', defect: 'quantity_render_mismatch', detail: `screen shows "${rendered}", tree says "${quantity.text ?? ''}"` });
        }
    }

    return analysis;
};
