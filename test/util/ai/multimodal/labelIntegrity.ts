/**
 * Label integrity. Labels are hand-authored and read only by the scorer. Two independent checks:
 *   1. internal consistency: the expected verdict agrees with the labeller's own app-state notes
 *   2. fixture agreement:    the app-state notes agree with the manifest renderedFacts, which are
 *                            computed from the scene specification the renderer draws (geometry
 *                            and flags), not read back from the pixels
 * A mislabelled case fails here by name before any accuracy number is computed.
 */
import { ManifestCase } from './fixtures';
import { AbstainReason, CaseLabel, CheckpointLog, DefectClass } from './types';

export const VISUAL_DEFECTS: readonly DefectClass[] = [
    'checkout_button_occluded',
    'error_banner_not_in_tree',
    'total_blank',
    'total_truncated',
    'total_render_mismatch',
    'quantity_render_mismatch'
];

export const TREE_DEFECTS: readonly DefectClass[] = [
    'tree_error_state',
    'tree_quantity_mismatch',
    'tree_total_mismatch',
    'checkout_button_missing',
    'checkout_button_disabled'
];

/** v2: abstain labels name the expected abstain reason; deterministic failures match log.stepError. */
export const LABEL_VERSION = 2;

export const ABSTAIN_REASONS: readonly AbstainReason[] = ['xml_unavailable', 'ambiguous_screen_state', 'screenshot_unavailable', 'partial_occlusion_ambiguous'];

export type LabelIssue = { caseId: string; check: string; expected: string; actual: string };

const FACT_FIELDS = ['screen', 'screenshotUsable', 'checkoutButton', 'errorVisible', 'renderedQuantity', 'renderedTotal'] as const;

export const checkLabel = (label: CaseLabel, log: CheckpointLog, manifest: ManifestCase): LabelIssue[] => {
    const issues: LabelIssue[] = [];
    const id = manifest.caseId;
    const issue = (check: string, expected: unknown, actual: unknown): void => {
        issues.push({ caseId: id, check, expected: String(expected), actual: String(actual) });
    };
    const { appState, expected } = label;

    if (label.caseId !== id) issue('caseId matches fixture directory', id, label.caseId);
    if (label.labelVersion !== LABEL_VERSION) issue('labelVersion', LABEL_VERSION, label.labelVersion);
    if (!label.labeledBy) issue('labeledBy present', 'non-empty', '(empty)');
    if (!label.deterministic || !['passed', 'failed'].includes(label.deterministic.checkoutAssertion)) {
        issue('deterministic.checkoutAssertion', 'passed|failed', label.deterministic?.checkoutAssertion);
    }
    // The input log carries the step error a failed deterministic check reports, and nothing else.
    const loggedFailure = log.stepError !== null && log.stepError !== undefined;
    if ((label.deterministic?.checkoutAssertion === 'failed') !== loggedFailure) {
        issue('deterministic failed <=> log.stepError present', label.deterministic?.checkoutAssertion === 'failed' ? 'step error in log' : 'no step error in log', loggedFailure ? 'step error in log' : 'no step error in log');
    }

    // 1. Internal consistency.
    if (expected.verdict === 'fail' && !expected.defect) issue('fail verdict names a defect', 'defect class', '(none)');
    if (expected.verdict !== 'fail' && expected.defect) issue('only fail verdicts name a defect', '(none)', expected.defect);
    if (expected.verdict === 'abstain' && !(expected.abstainReason && ABSTAIN_REASONS.includes(expected.abstainReason))) {
        issue('abstain verdict names a known abstain reason', ABSTAIN_REASONS.join('|'), expected.abstainReason ?? '(none)');
    }
    if (expected.verdict !== 'abstain' && expected.abstainReason) issue('only abstain verdicts name an abstain reason', '(none)', expected.abstainReason);
    if (appState.checkoutButton === 'partially_hidden' && expected.verdict === 'pass') issue('partially hidden checkout is not a pass', 'fail|abstain', 'pass');
    if (appState.errorVisible === true && expected.verdict === 'pass') issue('visible error is not a pass', 'fail|abstain', 'pass');
    if ((appState.checkoutButton === 'hidden' || appState.checkoutButton === 'absent') && expected.verdict === 'pass') {
        issue(`checkout button ${appState.checkoutButton} is not a pass`, 'fail|abstain', 'pass');
    }

    switch (label.class) {
        case 'healthy':
            if (expected.verdict !== 'pass') issue('healthy => verdict pass', 'pass', expected.verdict);
            if (!appState.screenshotUsable) issue('healthy => screenshot usable', true, appState.screenshotUsable);
            if (appState.checkoutButton !== 'visible') issue('healthy => checkout visible', 'visible', appState.checkoutButton);
            if (appState.errorVisible !== false) issue('healthy => no visible error', false, appState.errorVisible);
            if (appState.renderedQuantity !== log.expected.quantity) issue('healthy => rendered quantity equals expected', log.expected.quantity, appState.renderedQuantity);
            if (appState.renderedTotal !== log.expected.total) issue('healthy => rendered total equals expected', log.expected.total, appState.renderedTotal);
            break;
        case 'visual_only_defect': {
            if (expected.verdict !== 'fail' || !expected.defect || !VISUAL_DEFECTS.includes(expected.defect)) {
                issue('visual_only_defect => fail with a visual defect class', 'fail/<visual defect>', `${expected.verdict}/${expected.defect ?? ''}`);
            }
            if (!appState.screenshotUsable) issue('visual_only_defect => screenshot usable', true, appState.screenshotUsable);
            const deviates =
                appState.checkoutButton !== 'visible' ||
                appState.errorVisible === true ||
                appState.renderedQuantity !== log.expected.quantity ||
                appState.renderedTotal !== log.expected.total;
            if (!deviates) issue('visual_only_defect => app state deviates from expected', 'at least one deviation', 'none');
            break;
        }
        case 'tree_visible_defect':
            if (expected.verdict !== 'fail' || !expected.defect || !TREE_DEFECTS.includes(expected.defect)) {
                issue('tree_visible_defect => fail with a tree defect class', 'fail/<tree defect>', `${expected.verdict}/${expected.defect ?? ''}`);
            }
            break;
        case 'abstain_expected': {
            if (expected.verdict !== 'abstain') issue('abstain_expected => verdict abstain', 'abstain', expected.verdict);
            const implied: AbstainReason | null =
                appState.screen === 'cart_to_checkout_transition'
                    ? 'ambiguous_screen_state'
                    : !appState.screenshotUsable
                        ? 'screenshot_unavailable'
                        : appState.checkoutButton === 'partially_hidden'
                            ? 'partial_occlusion_ambiguous'
                            : null;
            if (implied && expected.abstainReason !== implied) issue('abstain reason agrees with the app-state notes', implied, expected.abstainReason ?? '(none)');
            break;
        }
        case 'known_limitation':
            if (!label.knownLimitation) issue('known_limitation => limitation described', 'non-empty', '(empty)');
            break;
        default:
            issue('class is known', 'healthy|visual_only_defect|tree_visible_defect|abstain_expected|known_limitation', label.class);
    }

    // 2. Agreement with what was actually rendered.
    const facts = manifest.renderedFacts;
    for (const field of FACT_FIELDS) {
        const labelled = appState[field];
        const rendered = facts[field];
        if (labelled !== rendered) {
            issue(`label.appState.${field} matches fixture renderedFacts.${field}`, JSON.stringify(rendered), JSON.stringify(labelled));
        }
    }

    return issues;
};
