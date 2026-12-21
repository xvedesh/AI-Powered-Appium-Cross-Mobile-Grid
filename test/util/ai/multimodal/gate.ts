/**
 * Quality gate for the benchmark. Every check names the cases it is about and prints expected
 * versus actual, so a regression fails for a named reason.
 */
import { DeterminismReport, INPUT_KEYS, LoadedCase } from './fixtures';
import { LabelIssue } from './labelIntegrity';
import { CaseScore, ModeMetrics } from './scoring';
import { AnalyzerMode, CaseLabel } from './types';

export const GATE_VERSION = '1.0.0';

export const GATE_THRESHOLDS = {
    multimodalMinAccuracy: 0.9
} as const;

export type GateCheck = {
    id: string;
    description: string;
    passed: boolean;
    expected: string;
    actual: string;
    cases: string[];
};

export type GateResult = { version: string; passed: boolean; checks: GateCheck[] };

export type GateContext = {
    cases: LoadedCase[];
    determinism: DeterminismReport;
    labelIssues: LabelIssue[];
    scores: CaseScore[];
    metrics: Record<AnalyzerMode, ModeMetrics>;
};

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

const describeScore = (score: CaseScore | undefined): string =>
    score ? `${score.actualVerdict}${score.actualDefect ? `/${score.actualDefect}` : ''}${score.abstainReason ? `/${score.abstainReason}` : ''}` : '(no result)';

const expectedOf = (label: CaseLabel): string => `${label.expected.verdict}${label.expected.defect ? `/${label.expected.defect}` : ''}`;

export const evaluateGate = (context: GateContext): GateResult => {
    const { cases, determinism, labelIssues, scores, metrics } = context;
    const score = (caseId: string, mode: AnalyzerMode): CaseScore | undefined => scores.find((s) => s.caseId === caseId && s.mode === mode);
    const byClass = (cls: CaseLabel['class']): LoadedCase[] => cases.filter((c) => c.label.class === cls);
    const checks: GateCheck[] = [];

    checks.push({
        id: 'G0_fixture_determinism',
        description: 'Committed fixtures equal a fresh regeneration from the versioned scene specs',
        passed: determinism.mismatches.length === 0,
        expected: `0 mismatches over ${determinism.checked} cases`,
        actual:
            determinism.mismatches.length === 0
                ? '0 mismatches'
                : determinism.mismatches.slice(0, 5).map((m) => `${m.caseId}.${m.field}: expected ${m.expected}, actual ${m.actual}`).join('; '),
        cases: [...new Set(determinism.mismatches.map((m) => m.caseId))]
    });

    checks.push({
        id: 'G1_label_integrity',
        description: 'Labels are internally consistent and agree with what the fixture actually renders',
        passed: labelIssues.length === 0,
        expected: '0 label issues',
        actual: labelIssues.length === 0 ? '0 label issues' : labelIssues.map((i) => `${i.caseId}: ${i.check} (expected ${i.expected}, actual ${i.actual})`).join('; '),
        cases: [...new Set(labelIssues.map((i) => i.caseId))]
    });

    const leaking = cases.filter((c) => Object.keys(c.input).sort().join(',') !== [...INPUT_KEYS].sort().join(','));
    checks.push({
        id: 'G2_input_isolation',
        description: 'Analyzer inputs contain only page source, screenshot, checkpoint log and case id (no label fields)',
        passed: leaking.length === 0,
        expected: `input keys = ${[...INPUT_KEYS].join(',')}`,
        actual: leaking.length === 0 ? 'all inputs match' : leaking.map((c) => `${c.caseId}: ${Object.keys(c.input).join(',')}`).join('; '),
        cases: leaking.map((c) => c.caseId)
    });

    const multimodal = metrics.xml_screenshot;
    const xmlOnly = metrics.xml_only;
    checks.push({
        id: 'G3_multimodal_min_accuracy',
        description: `xml_screenshot accuracy is at least ${pct(GATE_THRESHOLDS.multimodalMinAccuracy)}`,
        passed: multimodal.accuracy >= GATE_THRESHOLDS.multimodalMinAccuracy,
        expected: `>= ${pct(GATE_THRESHOLDS.multimodalMinAccuracy)}`,
        actual: `${pct(multimodal.accuracy)} (${multimodal.correct}/${multimodal.n})`,
        cases: scores.filter((s) => s.mode === 'xml_screenshot' && !s.correct).map((s) => s.caseId)
    });

    checks.push({
        id: 'G4_multimodal_beats_xml_only',
        description: 'xml_screenshot is more accurate than xml_only on the same labelled cases',
        passed: multimodal.accuracy > xmlOnly.accuracy,
        expected: `xml_screenshot > xml_only`,
        actual: `xml_screenshot ${pct(multimodal.accuracy)} vs xml_only ${pct(xmlOnly.accuracy)}`,
        cases: []
    });

    const missedVisual = byClass('visual_only_defect').filter((c) => !score(c.caseId, 'xml_screenshot')?.correct);
    checks.push({
        id: 'G5_visual_defects_detected',
        description: 'Every visually wrong case whose tree looks plausible is caught by xml_screenshot with the labelled defect',
        passed: missedVisual.length === 0,
        expected: `${byClass('visual_only_defect').length}/${byClass('visual_only_defect').length} detected`,
        actual:
            missedVisual.length === 0
                ? 'all detected'
                : missedVisual.map((c) => `${c.caseId}: expected ${expectedOf(c.label)}, actual ${describeScore(score(c.caseId, 'xml_screenshot'))}`).join('; '),
        cases: missedVisual.map((c) => c.caseId)
    });

    const missedTree = byClass('tree_visible_defect').filter((c) => !score(c.caseId, 'xml_only')?.correct || !score(c.caseId, 'xml_screenshot')?.correct);
    checks.push({
        id: 'G6_tree_defects_both_modes',
        description: 'Defects visible in the tree are caught by both modes',
        passed: missedTree.length === 0,
        expected: 'both modes correct on every tree_visible_defect case',
        actual:
            missedTree.length === 0
                ? 'all caught'
                : missedTree
                    .map((c) => `${c.caseId}: expected ${expectedOf(c.label)}, xml_only ${describeScore(score(c.caseId, 'xml_only'))}, xml_screenshot ${describeScore(score(c.caseId, 'xml_screenshot'))}`)
                    .join('; '),
        cases: missedTree.map((c) => c.caseId)
    });

    const abstainProblems: string[] = [];
    const abstainCases: string[] = [];
    cases.forEach((c) => {
        const s = score(c.caseId, 'xml_screenshot');
        if (c.label.expected.verdict === 'abstain' && s?.actualVerdict !== 'abstain') {
            abstainProblems.push(`${c.caseId}: expected abstain, actual ${describeScore(s)}`);
            abstainCases.push(c.caseId);
        }
        const unusableScreenshot = c.label.appState.screen === 'cart' && !c.label.appState.screenshotUsable && c.input.pageSourceXml !== null;
        if (unusableScreenshot && !s?.fallback) {
            abstainProblems.push(`${c.caseId}: expected SCREENSHOT_UNAVAILABLE marker, actual none`);
            abstainCases.push(c.caseId);
        }
    });
    checks.push({
        id: 'G7_abstain_and_fallback',
        description: 'xml_screenshot abstains where the label says to, and marks every unusable screenshot with SCREENSHOT_UNAVAILABLE',
        passed: abstainProblems.length === 0,
        expected: 'abstain on abstain-labelled cases; fallback marker on unusable screenshots',
        actual: abstainProblems.length === 0 ? 'as expected' : abstainProblems.join('; '),
        cases: [...new Set(abstainCases)]
    });

    const mismatchCases = cases.filter((c) => c.label.knownOutcomeMismatch);
    const mismatchProblems = mismatchCases.flatMap((c) => {
        const multimodalScore = score(c.caseId, 'xml_screenshot');
        const xmlOnlyScore = score(c.caseId, 'xml_only');
        const problems: string[] = [];
        if (c.label.deterministic.checkoutAssertion !== 'passed') problems.push(`${c.caseId}: deterministic expected passed, actual ${c.label.deterministic.checkoutAssertion}`);
        if (!multimodalScore?.correct) problems.push(`${c.caseId}: xml_screenshot expected ${expectedOf(c.label)}, actual ${describeScore(multimodalScore)}`);
        if (xmlOnlyScore?.actualVerdict !== 'pass') problems.push(`${c.caseId}: xml_only expected pass (mismatch invisible in the tree), actual ${describeScore(xmlOnlyScore)}`);
        return problems;
    });
    checks.push({
        id: 'G8_known_outcome_mismatch',
        description: 'The known outcome mismatch (deterministic checkout passes, screen is wrong) is present and detected only with the screenshot',
        passed: mismatchCases.length > 0 && mismatchProblems.length === 0,
        expected: 'at least 1 labelled known outcome mismatch; deterministic passed; xml_only pass; xml_screenshot fail with the labelled defect',
        actual: mismatchCases.length === 0 ? 'no known outcome mismatch case labelled' : mismatchProblems.length === 0 ? `checked: ${mismatchCases.map((c) => c.caseId).join(', ')}` : mismatchProblems.join('; '),
        cases: mismatchCases.map((c) => c.caseId)
    });

    const knownLimitations = new Set(byClass('known_limitation').map((c) => c.caseId));
    const unexpectedFalsePasses = multimodal.falsePassCases.filter((caseId) => !knownLimitations.has(caseId));
    checks.push({
        id: 'G9_false_pass_only_known_limitations',
        description: 'xml_screenshot never says pass on a failing case except documented known limitations',
        passed: unexpectedFalsePasses.length === 0,
        expected: `false passes subset of known limitations [${[...knownLimitations].join(', ')}]`,
        actual: unexpectedFalsePasses.length === 0 ? `false passes: [${multimodal.falsePassCases.join(', ')}]` : `unexpected false passes: [${unexpectedFalsePasses.join(', ')}]`,
        cases: unexpectedFalsePasses
    });

    return { version: GATE_VERSION, passed: checks.every((check) => check.passed), checks };
};
