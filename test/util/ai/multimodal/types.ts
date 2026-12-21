/**
 * Types for the offline multimodal checkpoint benchmark.
 *
 * The benchmark asks one diagnostic question about a captured cart checkpoint (the screen right
 * before "Proceed to checkout"): is what the user sees consistent with the expected app state?
 * It never decides checkout success; the deterministic Appium/app assertions do.
 */

export type AnalyzerMode = 'xml_only' | 'xml_screenshot';

export type Verdict = 'pass' | 'fail' | 'abstain';

export type DefectClass =
    | 'checkout_button_occluded'
    | 'error_banner_not_in_tree'
    | 'total_blank'
    | 'total_truncated'
    | 'total_render_mismatch'
    | 'quantity_render_mismatch'
    | 'tree_error_state'
    | 'tree_quantity_mismatch'
    | 'tree_total_mismatch'
    | 'checkout_button_missing'
    | 'checkout_button_disabled'
    | 'checkout_tap_intercepted';

export type AbstainReason =
    | 'xml_unavailable'
    | 'ambiguous_screen_state'
    | 'screenshot_unavailable'
    | 'partial_occlusion_ambiguous';

export type CaseClass =
    | 'healthy'
    | 'visual_only_defect'
    | 'tree_visible_defect'
    | 'abstain_expected'
    | 'known_limitation';

/** Rule ids, used for evidence and for seeded "rule removed" regressions. */
export type RuleId =
    | 'X1_xml_parse'
    | 'X2_ambiguous_anchor'
    | 'X3_tree_error'
    | 'X4_checkout_presence'
    | 'X5_tree_quantity'
    | 'X6_tree_total'
    | 'F1_screenshot_fallback'
    | 'V1_checkout_occlusion'
    | 'V2_untracked_error_banner'
    | 'V3_total_render'
    | 'V4_quantity_render';

export type Bounds = { x1: number; y1: number; x2: number; y2: number };

export type XmlNode = {
    tag: string;
    attributes: Record<string, string>;
    resourceId?: string;
    text?: string;
    bounds?: Bounds;
};

export type ParsedPageSource = {
    width: number;
    height: number;
    nodes: XmlNode[];
};

/** Input log for the checkpoint: what the test expected at this point (from its own test data). */
export type CheckpointLog = {
    checkpoint: string;
    expected: {
        productName: string;
        quantity: string;
        total: string;
    };
    steps: string[];
};

export type ScreenshotStatus = 'present' | 'missing' | 'corrupt';

/** Exactly what an analyzer is allowed to see. Labels are never part of this object. */
export type CheckpointInput = {
    caseId: string;
    pageSourceXml: string | null;
    screenshotPng: Buffer | null;
    log: CheckpointLog;
};

export type XmlEvidence = {
    resourceId: string;
    text?: string;
    bounds?: string;
    note: string;
};

export type VisualSignal = {
    rule: RuleId;
    signal: string;
    region?: string;
    value: string | number;
    threshold?: string;
    outcome: 'ok' | 'defect' | 'ambiguous' | 'not_applicable';
};

export type FallbackMarker = {
    marker: 'SCREENSHOT_UNAVAILABLE';
    reason: 'missing' | 'corrupt' | 'dimension_mismatch';
    detail: string;
    usedMode: 'xml_only';
};

export type AnalyzerResult = {
    caseId: string;
    mode: AnalyzerMode;
    verdict: Verdict;
    defect?: DefectClass;
    abstainReason?: AbstainReason;
    confidence: number;
    fallback: FallbackMarker | null;
    rulesFired: RuleId[];
    evidence: {
        xmlNodes: XmlEvidence[];
        visualSignals: VisualSignal[];
        logChecks: string[];
    };
    summary: string;
};

export type AnalyzerOptions = {
    disabledRules?: ReadonlySet<RuleId>;
};

/** Hand-authored label. Read only by the scorer, never by an analyzer. */
export type CaseLabel = {
    caseId: string;
    labelVersion: number;
    class: CaseClass;
    labeledBy: string;
    appState: {
        screen: 'cart' | 'cart_to_checkout_transition';
        whatTheUserSees: string;
        screenshotUsable: boolean;
        checkoutButton: 'visible' | 'partially_hidden' | 'hidden' | 'absent' | null;
        errorVisible: boolean | null;
        renderedQuantity: string | null;
        renderedTotal: string | null;
    };
    expected: {
        verdict: Verdict;
        defect?: DefectClass;
    };
    /** Synthetic stand-in for the deterministic Appium checkout assertion. Not a device run. */
    deterministic: {
        checkoutAssertion: 'passed' | 'failed';
        source: string;
    };
    knownLimitation?: string;
    knownOutcomeMismatch?: string;
    /** Present only on deliberately wrong labels under seeded/. */
    seededMislabel?: string;
};
