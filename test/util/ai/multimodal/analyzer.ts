/**
 * Checkpoint analyzer with two deterministic modes over the same input:
 *   tree_only        - rules over the page source and the checkpoint log (expected values and
 *                      the step error the test reported)
 *   tree_screenshot  - the same rules plus pixel rules over the screenshot
 *
 * Neither mode is the repository's existing FailureAnalysisAgent: that agent already sends the
 * screenshot and the error/stack to an LLM, and it is not evaluated by this benchmark. Both modes
 * reuse its rule-based fallback classifier for the step error, as evidence only.
 *
 * It answers a diagnostic question only ("is what the user sees consistent with the expected
 * state?"). It never decides checkout success: the deterministic Appium/app assertion does.
 * It receives a CheckpointInput and nothing else: no case id, no label, no scene spec.
 * This module is offline only; it is not wired into the WDIO hooks or postRunAIAnalyzer.
 */
import { buildFallbackFailureAnalysis } from '../failureAnalysis.utils';
import { formatBounds, RESOURCE_IDS } from './layout';
import { findNode, parsePageSource } from './pageSource';
import { decodePng, RgbImage } from './png';
import {
    AbstainReason,
    AnalyzerMode,
    AnalyzerOptions,
    AnalyzerResult,
    CheckpointInput,
    DefectClass,
    FallbackMarker,
    ParsedPageSource,
    RuleId,
    StepErrorEvidence,
    XmlEvidence
} from './types';
import { extractVisualSignals } from './visualSignals';

/** Fixed per-rule confidence. Hand-set, not a calibrated probability. */
export const RULE_CONFIDENCE = {
    treeDefect: 0.9,
    visualDefect: 0.85,
    unexplainedStepFailure: 0.5,
    passWithVisualCheck: 0.9,
    passTreeOnly: 0.6,
    abstain: 0
} as const;

type TreeFinding = { rule: RuleId; defect: DefectClass; detail: string };

const EVIDENCE_NODES: [string, string][] = [
    [RESOURCE_IDS.errorBanner, 'error banner'],
    [RESOURCE_IDS.quantity, 'quantity'],
    [RESOURCE_IDS.total, 'total'],
    [RESOURCE_IDS.checkout, 'checkout button']
];

const collectXmlEvidence = (source: ParsedPageSource): XmlEvidence[] =>
    EVIDENCE_NODES.flatMap(([resourceId, note]) => {
        const node = findNode(source, resourceId);
        if (!node) return [];
        const enabled = node.attributes.enabled === 'false' ? ' (enabled=false)' : '';
        return [{ resourceId, text: node.text, bounds: node.bounds ? formatBounds(node.bounds) : undefined, note: `${note}${enabled}` }];
    });

const evaluateTree = (source: ParsedPageSource, input: CheckpointInput, disabled: ReadonlySet<RuleId>, logChecks: string[]): TreeFinding[] => {
    const findings: TreeFinding[] = [];
    const { expected } = input.log;

    if (!disabled.has('X3_tree_error')) {
        const error = findNode(source, RESOURCE_IDS.errorBanner);
        if (error?.text) {
            findings.push({ rule: 'X3_tree_error', defect: 'tree_error_state', detail: `error node says "${error.text}"` });
        }
    }

    if (!disabled.has('X4_checkout_presence')) {
        const checkout = findNode(source, RESOURCE_IDS.checkout);
        if (!checkout) {
            findings.push({ rule: 'X4_checkout_presence', defect: 'checkout_button_missing', detail: `no ${RESOURCE_IDS.checkout} node` });
        } else if (checkout.attributes.enabled === 'false') {
            findings.push({ rule: 'X4_checkout_presence', defect: 'checkout_button_disabled', detail: 'checkout node has enabled="false"' });
        }
    }

    const quantity = findNode(source, RESOURCE_IDS.quantity)?.text;
    logChecks.push(`quantity: log expects "${expected.quantity}", tree has "${quantity ?? '(missing)'}"`);
    if (!disabled.has('X5_tree_quantity') && quantity !== expected.quantity) {
        findings.push({ rule: 'X5_tree_quantity', defect: 'tree_quantity_mismatch', detail: `tree quantity "${quantity ?? '(missing)'}" != expected "${expected.quantity}"` });
    }

    const total = findNode(source, RESOURCE_IDS.total)?.text;
    logChecks.push(`total: log expects "${expected.total}", tree has "${total ?? '(missing)'}"`);
    if (!disabled.has('X6_tree_total') && total !== expected.total) {
        findings.push({ rule: 'X6_tree_total', defect: 'tree_total_mismatch', detail: `tree total "${total ?? '(missing)'}" != expected "${expected.total}"` });
    }

    return findings;
};

/** Runs the repository's existing rule-based fallback classifier on the reported step error. */
const classifyStepError = (input: CheckpointInput): StepErrorEvidence | null => {
    const error = input.log.stepError;
    if (!error) return null;
    const existing = buildFallbackFailureAnalysis(
        { testTitle: input.log.checkpoint, errorName: error.name, errorMessage: error.message, stackTrace: error.stack, xmlSource: input.pageSourceXml ?? undefined },
        'Rule-based classification of the reported step error (no model call).'
    );
    return {
        name: error.name,
        message: error.message,
        existingClassifier: {
            category: existing.failureCategory,
            ownership: existing.likelyOwnership,
            flaky: existing.isLikelyFlaky,
            confidence: existing.confidenceScore
        }
    };
};

type ScreenshotLoad = { image: RgbImage; fallback: null } | { image: null; fallback: FallbackMarker };

const loadScreenshot = (png: Buffer | null, source: ParsedPageSource): ScreenshotLoad => {
    const unavailable = (reason: FallbackMarker['reason'], detail: string): ScreenshotLoad => ({
        image: null,
        fallback: { marker: 'SCREENSHOT_UNAVAILABLE', reason, detail, usedMode: 'tree_only' }
    });
    if (!png) return unavailable('missing', 'no screenshot was captured for this checkpoint');
    let image: RgbImage;
    try {
        image = decodePng(png);
    } catch (error) {
        return unavailable('corrupt', (error as Error).message);
    }
    if (image.width !== source.width || image.height !== source.height) {
        return unavailable('dimension_mismatch', `screenshot ${image.width}x${image.height} vs hierarchy ${source.width}x${source.height}`);
    }
    return { image, fallback: null };
};

export const analyzeCheckpoint = (input: CheckpointInput, mode: AnalyzerMode, options: AnalyzerOptions = {}): AnalyzerResult => {
    const disabled = options.disabledRules ?? new Set<RuleId>();
    const result: AnalyzerResult = {
        mode,
        verdict: 'abstain',
        confidence: RULE_CONFIDENCE.abstain,
        fallback: null,
        rulesFired: [],
        evidence: { xmlNodes: [], visualSignals: [], logChecks: [], stepError: null },
        summary: ''
    };
    const abstain = (reason: AbstainReason, rule: RuleId, summary: string): AnalyzerResult => {
        result.verdict = 'abstain';
        result.abstainReason = reason;
        result.confidence = RULE_CONFIDENCE.abstain;
        if (!result.rulesFired.includes(rule)) result.rulesFired.push(rule);
        result.summary = summary;
        return result;
    };
    const fail = (rule: RuleId, defect: DefectClass, confidence: number, summary: string): AnalyzerResult => {
        result.verdict = 'fail';
        result.defect = defect;
        result.confidence = confidence;
        result.summary = summary;
        if (!result.rulesFired.includes(rule)) result.rulesFired.push(rule);
        return result;
    };

    // X1: the page source is the anchor for every other rule.
    if (!input.pageSourceXml) {
        return abstain('xml_unavailable', 'X1_xml_parse', 'No page source captured; nothing to anchor the checkpoint on.');
    }
    let source: ParsedPageSource;
    try {
        source = parsePageSource(input.pageSourceXml);
    } catch (error) {
        return abstain('xml_unavailable', 'X1_xml_parse', `Page source unreadable: ${(error as Error).message}`);
    }
    result.evidence.xmlNodes = collectXmlEvidence(source);

    // X2: exactly one screen must be attached, and it must be the cart.
    if (!disabled.has('X2_ambiguous_anchor')) {
        const cartRoot = findNode(source, RESOURCE_IDS.cartRoot);
        const checkoutInfo = findNode(source, RESOURCE_IDS.checkoutInfoRoot);
        if (!cartRoot || checkoutInfo) {
            const why = !cartRoot ? 'cart root not in the tree' : 'cart and checkout-info roots are both attached (mid-transition dump)';
            return abstain('ambiguous_screen_state', 'X2_ambiguous_anchor', `Screen state is ambiguous: ${why}.`);
        }
    }

    const treeFindings = evaluateTree(source, input, disabled, result.evidence.logChecks);
    treeFindings.forEach((finding) => result.rulesFired.push(finding.rule));

    // E1: the step error the test reported, classified by the existing rule-based classifier.
    const stepError = disabled.has('E1_step_error') ? null : classifyStepError(input);
    if (stepError) {
        result.evidence.stepError = stepError;
        result.evidence.logChecks.push(
            `step error: ${stepError.message.split('\n')[0]} -> existing fallback classifier: ${stepError.existingClassifier.category} (${stepError.existingClassifier.ownership}${stepError.existingClassifier.flaky ? ', likely flaky' : ''})`
        );
    }
    const unexplained = (where: string): AnalyzerResult =>
        fail(
            'E1_step_error',
            'unexplained_step_failure',
            RULE_CONFIDENCE.unexplainedStepFailure,
            `The test reported a failed step ("${(stepError as StepErrorEvidence).message.split('\n')[0]}"), but ${where} shows no cause. The existing fallback classifier calls it ${(stepError as StepErrorEvidence).existingClassifier.category}.`
        );

    if (mode === 'tree_only') {
        if (treeFindings.length > 0) {
            const first = treeFindings[0];
            return fail(first.rule, first.defect, RULE_CONFIDENCE.treeDefect, `Tree shows a defect: ${first.detail}.`);
        }
        if (stepError) return unexplained('the tree');
        result.verdict = 'pass';
        result.confidence = RULE_CONFIDENCE.passTreeOnly;
        result.summary = 'Tree matches the expected cart state and no step failed. The rendered screen was not checked in this mode.';
        return result;
    }

    // tree_screenshot: same tree rules, plus the screenshot when it is usable.
    const screenshot = loadScreenshot(input.screenshotPng, source);
    if (screenshot.fallback) {
        result.fallback = screenshot.fallback;
        result.rulesFired.push('F1_screenshot_fallback');
    }
    const visual = screenshot.image ? extractVisualSignals(screenshot.image, source, input.log, disabled, options.regressions) : null;
    if (visual) {
        result.evidence.visualSignals = visual.signals;
        visual.defects.forEach((finding) => {
            if (!result.rulesFired.includes(finding.rule)) result.rulesFired.push(finding.rule);
        });
    }

    if (treeFindings.length > 0) {
        const first = treeFindings[0];
        const note = result.fallback ? ` (screenshot unavailable: ${result.fallback.reason}; decided on tree evidence)` : '';
        return fail(first.rule, first.defect, RULE_CONFIDENCE.treeDefect, `Tree shows a defect: ${first.detail}${note}.`);
    }
    if (visual && visual.defects.length > 0) {
        const first = visual.defects[0];
        return fail(first.rule, first.defect, RULE_CONFIDENCE.visualDefect, `Tree looks fine, but the screen does not: ${first.detail}.`);
    }
    if (stepError) return unexplained(result.fallback ? `the tree (screenshot unavailable: ${result.fallback.reason})` : 'neither the tree nor the screen');
    if (result.fallback) {
        return abstain(
            'screenshot_unavailable',
            'F1_screenshot_fallback',
            `SCREENSHOT_UNAVAILABLE (${result.fallback.reason}): fell back to tree_only. Provisional tree_only verdict is "pass", but the visual layer cannot be certified.`
        );
    }
    if (visual && visual.ambiguities.length > 0) {
        const first = visual.ambiguities[0];
        return abstain('partial_occlusion_ambiguous', first.rule, `Abstaining: ${first.detail}.`);
    }
    result.verdict = 'pass';
    result.confidence = RULE_CONFIDENCE.passWithVisualCheck;
    result.summary = 'Tree matches the expected cart state and the screen shows the same values with the checkout button visible.';
    return result;
};
