/**
 * Bridges a checkpoint result into the existing analyzer's FailureAnalysisResult schema, so a
 * multimodal finding can be attached in the same "AI Failure Analysis" format the WDIO hook
 * already uses. analysisSource is "fallback" because this path is rule-based, not a model.
 */
import { FailureAnalysisResult, FailureCategory, FailureOwnership } from '../failureAnalysis.types';
import { AnalyzerResult, DefectClass } from './types';

type TriageRule = {
    category: FailureCategory;
    ownership: FailureOwnership;
    productBug: boolean;
    automationIssue: boolean;
    action: string;
};

const RENDER_BUG: TriageRule = {
    category: 'app_bug',
    ownership: 'app_team',
    productBug: true,
    automationIssue: false,
    action: 'Compare the rendered view with its accessibility text; check view invalidation after the cart update.'
};

export const TRIAGE_RULES: Record<DefectClass, TriageRule> = {
    checkout_button_occluded: {
        category: 'interaction_issue',
        ownership: 'unknown',
        productBug: false,
        automationIssue: false,
        action: 'Identify the covering window (dialog, keyboard, overlay); dismiss it in the test or fix the app flow that shows it.'
    },
    error_banner_not_in_tree: {
        category: 'app_bug',
        ownership: 'app_team',
        productBug: true,
        automationIssue: false,
        action: 'Expose the banner to accessibility (it is invisible to tree-based assertions) and investigate the error it shows.'
    },
    total_blank: RENDER_BUG,
    total_truncated: { ...RENDER_BUG, action: 'Check the total view width/ellipsizing for longer amounts.' },
    total_render_mismatch: RENDER_BUG,
    quantity_render_mismatch: RENDER_BUG,
    tree_error_state: { category: 'app_bug', ownership: 'app_team', productBug: true, automationIssue: false, action: 'Read the error node text and the backend response behind it.' },
    tree_quantity_mismatch: { category: 'app_bug', ownership: 'app_team', productBug: true, automationIssue: false, action: 'Check that the quantity change was applied (tap target, debounce, cart API).' },
    tree_total_mismatch: { category: 'app_bug', ownership: 'app_team', productBug: true, automationIssue: false, action: 'Check the total calculation against unit price x quantity.' },
    checkout_button_missing: { category: 'app_bug', ownership: 'app_team', productBug: true, automationIssue: false, action: 'Check why the checkout button is not rendered for a non-empty cart.' },
    checkout_button_disabled: { category: 'app_bug', ownership: 'app_team', productBug: true, automationIssue: false, action: 'Check the enablement condition of the checkout button.' },
    checkout_tap_intercepted: {
        category: 'interaction_issue',
        ownership: 'unknown',
        productBug: false,
        automationIssue: false,
        action: 'Inspect window layers (dumpsys window) for a transparent window over the app.'
    },
    // Category and ownership are replaced by the existing fallback classifier's view of the step
    // error (see toFailureAnalysisResult); these values apply only if that is missing.
    unexplained_step_failure: {
        category: 'unknown',
        ownership: 'unknown',
        productBug: false,
        automationIssue: false,
        action: 'Neither the tree nor the screen shows why the step failed: check window layers, timing and the device log for this step.'
    }
};

/** Returns null for a pass: there is nothing to triage. */
export const toFailureAnalysisResult = (result: AnalyzerResult): FailureAnalysisResult | null => {
    if (result.verdict === 'pass') return null;

    const evidence = [
        ...result.evidence.xmlNodes.map((node) => `xml ${node.resourceId} text="${node.text ?? ''}" bounds=${node.bounds ?? 'n/a'}`),
        ...result.evidence.visualSignals.filter((s) => s.outcome !== 'ok').map((s) => `visual ${s.rule} ${s.signal}=${s.value}${s.region ? ` at ${s.region}` : ''}`),
        ...(result.fallback ? [`${result.fallback.marker} (${result.fallback.reason}): ${result.fallback.detail}`] : [])
    ];

    if (result.verdict === 'abstain') {
        return {
            failureCategory: 'unknown',
            probableRootCause: `Abstained (${result.abstainReason}): ${result.summary}`,
            confidenceScore: 0,
            evidence,
            recommendedActions: ['Re-capture the checkpoint (page source and screenshot) or review it manually.'],
            likelyOwnership: 'unknown',
            shortSummary: `abstain: ${result.abstainReason}`,
            detailedSummary: result.summary,
            isLikelyFlaky: false,
            isLikelyAutomationIssue: false,
            isLikelyProductBug: false,
            analysisSource: 'fallback'
        };
    }

    const rule = TRIAGE_RULES[result.defect as DefectClass];
    const existing = result.defect === 'unexplained_step_failure' ? result.evidence.stepError?.existingClassifier : undefined;
    if (result.evidence.stepError) evidence.push(`step error ${result.evidence.stepError.name}: ${result.evidence.stepError.message.split('\n')[0]}`);
    return {
        failureCategory: (existing?.category as FailureCategory | undefined) ?? rule.category,
        probableRootCause: result.summary,
        confidenceScore: result.confidence,
        evidence,
        recommendedActions: [rule.action],
        likelyOwnership: (existing?.ownership as FailureOwnership | undefined) ?? rule.ownership,
        shortSummary: `${result.mode}: ${result.defect}`,
        detailedSummary: `${result.summary} Diagnostic only: the deterministic Appium/app assertion decides checkout success.`,
        isLikelyFlaky: existing?.flaky ?? false,
        isLikelyAutomationIssue: rule.automationIssue,
        isLikelyProductBug: rule.productBug,
        analysisSource: 'fallback'
    };
};
