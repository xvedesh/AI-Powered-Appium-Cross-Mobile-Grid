/**
 * Types for the offline multimodal checkpoint benchmark.
 *
 * The benchmark asks one diagnostic question about a captured cart checkpoint (the screen right
 * before "Proceed to checkout"): is what the user sees consistent with the expected app state?
 * It never decides checkout success; the deterministic Appium/app assertions do.
 *
 * Both modes are deterministic rule sets written for this benchmark:
 *   tree_only        - rules over the page source and the checkpoint log (expected values plus
 *                      the step error the test reported, if any)
 *   tree_screenshot  - the same rules plus pixel rules over the screenshot
 * Neither mode is the repository's existing FailureAnalysisAgent, which already sends the
 * screenshot and the error/stack to an LLM; that path is not evaluated here.
 */

export type AnalyzerMode = 'tree_only' | 'tree_screenshot';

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
    | 'checkout_tap_intercepted'
    /** The test reported a failed step, and neither the tree nor the pixels show why. */
    | 'unexplained_step_failure';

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
    | 'E1_step_error'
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

/** The error a WDIO/Appium step reported (synthetic, in the shape WebdriverIO produces). */
export type StepError = {
    name: string;
    message: string;
    stack: string;
};

/**
 * Input log for the checkpoint: what the test expected at this point (from its own test data)
 * and the error of the step that failed, if one did. This is what a test run itself reports,
 * not the label.
 */
export type CheckpointLog = {
    checkpoint: string;
    expected: {
        productName: string;
        quantity: string;
        total: string;
    };
    steps: string[];
    stepError: StepError | null;
};

/**
 * Exactly what an analyzer is allowed to see: no case id, no label, no scene spec. The case id
 * stays on the runner side, so an analyzer cannot look a case up.
 */
export type CheckpointInput = {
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
    usedMode: 'tree_only';
};

/** What the repository's existing rule-based fallback classifier says about the step error. */
export type StepErrorEvidence = {
    name: string;
    message: string;
    existingClassifier: { category: string; ownership: string; flaky: boolean; confidence: number };
};

export type AnalyzerResult = {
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
        stepError: StepErrorEvidence | null;
    };
    summary: string;
};

/** An analyzer result attached to its case on the runner side (the analyzer never sees the id). */
export type CaseResult = AnalyzerResult & { caseId: string };

/** Deliberate analyzer regressions used only by seeded runs. */
export type SeededRegression = 'V1_ignore_button_label';

export type AnalyzerOptions = {
    disabledRules?: ReadonlySet<RuleId>;
    regressions?: ReadonlySet<SeededRegression>;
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
        /** Required when the expected verdict is abstain; scored like a defect class. */
        abstainReason?: AbstainReason;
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
