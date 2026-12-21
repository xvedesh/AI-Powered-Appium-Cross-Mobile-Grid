/**
 * Quality gate for the benchmark. Every check names the cases it is about and prints expected
 * versus actual, so a regression fails for a named reason.
 *
 * v2.0.0 (second review): G2 checks the analyzer's module graph and the log keys as well as the
 * input keys; G4 is now "the screenshot never costs a case" (the old "beats tree_only" could not
 * fail while G3 passed); G7 scores the abstain reason; G10 allows no false alarm and no abstention
 * on healthy cases, which the accuracy threshold alone did not.
 */
import { DeterminismReport, INPUT_KEYS, LoadedCase, LOG_KEYS } from './fixtures';
import { LabelIssue } from './labelIntegrity';
import { CaseScore, expectedKey, ModeMetrics } from './scoring';
import { AnalyzerMode, CaseLabel } from './types';

export const GATE_VERSION = '2.0.0';

export const GATE_THRESHOLDS = {
    multimodalMinAccuracy: 0.9
} as const;

/** Modules an analyzer must never load: they hold labels, scene specs or scoring. */
export const FORBIDDEN_ANALYZER_MODULES = ['scenes', 'fixtures', 'labelIntegrity', 'scoring', 'gate', 'benchmark', 'report', 'cli'] as const;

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
    /** Basenames (without extension) of the modules the analyzer loads, transitively. */
    analyzerModules: string[];
};

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

const describeScore = (score: CaseScore | undefined): string =>
    score ? `${score.actualVerdict}${score.actualDefect ? `/${score.actualDefect}` : ''}${score.abstainReason ? `/${score.abstainReason}` : ''}` : '(no result)';

const expectedOf = (label: CaseLabel): string => expectedKey(label);

export const evaluateGate = (context: GateContext): GateResult => {
    const { cases, determinism, labelIssues, scores, metrics, analyzerModules } = context;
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
        description: 'Labels are internally consistent and agree with the rendered facts computed from the scene specs',
        passed: labelIssues.length === 0,
        expected: '0 label issues',
        actual: labelIssues.length === 0 ? '0 label issues' : labelIssues.map((i) => `${i.caseId}: ${i.check} (expected ${i.expected}, actual ${i.actual})`).join('; '),
        cases: [...new Set(labelIssues.map((i) => i.caseId))]
    });

    const isolationProblems: string[] = [];
    const isolationCases: string[] = [];
    cases.forEach((c) => {
        const inputKeys = Object.keys(c.input).sort().join(',');
        if (inputKeys !== [...INPUT_KEYS].sort().join(',')) {
            isolationProblems.push(`${c.caseId}: input keys ${inputKeys}`);
            isolationCases.push(c.caseId);
        }
        const extraLogKeys = Object.keys(c.input.log).filter((key) => !(LOG_KEYS as readonly string[]).includes(key));
        if (extraLogKeys.length > 0) {
            isolationProblems.push(`${c.caseId}: unexpected log keys ${extraLogKeys.join(',')}`);
            isolationCases.push(c.caseId);
        }
    });
    const forbiddenLoaded = analyzerModules.filter((name) => (FORBIDDEN_ANALYZER_MODULES as readonly string[]).includes(name));
    if (analyzerModules.length === 0) isolationProblems.push('analyzer module graph is empty (not measured)');
    if (forbiddenLoaded.length > 0) isolationProblems.push(`analyzer loads ${forbiddenLoaded.join(', ')}`);
    checks.push({
        id: 'G2_input_isolation',
        description: 'Analyzer inputs carry only page source, screenshot and checkpoint log (no case id, no label fields), and the analyzer module graph reaches no label, scene or scoring module',
        passed: isolationProblems.length === 0,
        expected: `input keys = ${[...INPUT_KEYS].join(',')}; log keys within ${[...LOG_KEYS].join(',')}; analyzer graph excludes ${FORBIDDEN_ANALYZER_MODULES.join(',')}`,
        actual: isolationProblems.length === 0 ? `as expected (analyzer graph: ${analyzerModules.length} modules)` : isolationProblems.join('; '),
        cases: [...new Set(isolationCases)]
    });

    const multimodal = metrics.tree_screenshot;
    checks.push({
        id: 'G3_multimodal_min_accuracy',
        description: `tree_screenshot accuracy (verdict, defect and abstain reason) is at least ${pct(GATE_THRESHOLDS.multimodalMinAccuracy)}`,
        passed: multimodal.accuracy >= GATE_THRESHOLDS.multimodalMinAccuracy,
        expected: `>= ${pct(GATE_THRESHOLDS.multimodalMinAccuracy)}`,
        actual: `${pct(multimodal.accuracy)} (${multimodal.correct}/${multimodal.n}; information ceiling ${multimodal.ceiling.correct}/${multimodal.ceiling.n})`,
        cases: scores.filter((s) => s.mode === 'tree_screenshot' && s.applicable && !s.correct).map((s) => s.caseId)
    });

    const lostByScreenshot = cases.filter((c) => {
        const tree = score(c.caseId, 'tree_only');
        const multi = score(c.caseId, 'tree_screenshot');
        return Boolean(tree?.applicable && tree.correct && !multi?.correct);
    });
    checks.push({
        id: 'G4_screenshot_never_costs_a_case',
        description: 'Every case tree_only gets right, tree_screenshot also gets right',
        passed: lostByScreenshot.length === 0,
        expected: '0 cases right in tree_only and wrong in tree_screenshot',
        actual:
            lostByScreenshot.length === 0
                ? 'none lost'
                : lostByScreenshot.map((c) => `${c.caseId}: expected ${expectedOf(c.label)}, tree_only ${describeScore(score(c.caseId, 'tree_only'))}, tree_screenshot ${describeScore(score(c.caseId, 'tree_screenshot'))}`).join('; '),
        cases: lostByScreenshot.map((c) => c.caseId)
    });

    const missedVisual = byClass('visual_only_defect').filter((c) => !score(c.caseId, 'tree_screenshot')?.correct);
    checks.push({
        id: 'G5_visual_defects_detected',
        description: 'Every visually wrong case whose tree looks plausible is caught by tree_screenshot with the labelled defect',
        passed: missedVisual.length === 0,
        expected: `${byClass('visual_only_defect').length}/${byClass('visual_only_defect').length} detected`,
        actual:
            missedVisual.length === 0
                ? 'all detected'
                : missedVisual.map((c) => `${c.caseId}: expected ${expectedOf(c.label)}, actual ${describeScore(score(c.caseId, 'tree_screenshot'))}`).join('; '),
        cases: missedVisual.map((c) => c.caseId)
    });

    const missedTree = byClass('tree_visible_defect').filter((c) => !score(c.caseId, 'tree_only')?.correct || !score(c.caseId, 'tree_screenshot')?.correct);
    checks.push({
        id: 'G6_tree_defects_both_modes',
        description: 'Defects visible in the tree are caught by both modes',
        passed: missedTree.length === 0,
        expected: 'both modes correct on every tree_visible_defect case',
        actual:
            missedTree.length === 0
                ? 'all caught'
                : missedTree
                    .map((c) => `${c.caseId}: expected ${expectedOf(c.label)}, tree_only ${describeScore(score(c.caseId, 'tree_only'))}, tree_screenshot ${describeScore(score(c.caseId, 'tree_screenshot'))}`)
                    .join('; '),
        cases: missedTree.map((c) => c.caseId)
    });

    const abstainProblems: string[] = [];
    const abstainCases: string[] = [];
    cases.forEach((c) => {
        const s = score(c.caseId, 'tree_screenshot');
        if (c.label.expected.verdict === 'abstain' && !(s?.actualVerdict === 'abstain' && s.abstainReason === c.label.expected.abstainReason)) {
            abstainProblems.push(`${c.caseId}: expected ${expectedOf(c.label)}, actual ${describeScore(s)}`);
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
        description: 'tree_screenshot abstains where the label says to, for the labelled reason, and marks every unusable screenshot with SCREENSHOT_UNAVAILABLE',
        passed: abstainProblems.length === 0,
        expected: 'abstain with the labelled reason on abstain-labelled cases; fallback marker on unusable screenshots',
        actual: abstainProblems.length === 0 ? 'as expected' : abstainProblems.join('; '),
        cases: [...new Set(abstainCases)]
    });

    const mismatchCases = cases.filter((c) => c.label.knownOutcomeMismatch);
    const mismatchProblems = mismatchCases.flatMap((c) => {
        const multimodalScore = score(c.caseId, 'tree_screenshot');
        const treeOnlyScore = score(c.caseId, 'tree_only');
        const problems: string[] = [];
        if (c.label.deterministic.checkoutAssertion !== 'passed') problems.push(`${c.caseId}: deterministic expected passed, actual ${c.label.deterministic.checkoutAssertion}`);
        if (!multimodalScore?.correct) problems.push(`${c.caseId}: tree_screenshot expected ${expectedOf(c.label)}, actual ${describeScore(multimodalScore)}`);
        if (treeOnlyScore?.actualVerdict !== 'pass') problems.push(`${c.caseId}: tree_only expected pass (mismatch invisible in the tree), actual ${describeScore(treeOnlyScore)}`);
        return problems;
    });
    checks.push({
        id: 'G8_known_outcome_mismatch',
        description: 'The known outcome mismatch (deterministic checkout passes, screen is wrong) is present and detected only with the screenshot',
        passed: mismatchCases.length > 0 && mismatchProblems.length === 0,
        expected: 'at least 1 labelled known outcome mismatch; deterministic passed; tree_only pass; tree_screenshot fail with the labelled defect',
        actual: mismatchCases.length === 0 ? 'no known outcome mismatch case labelled' : mismatchProblems.length === 0 ? `checked: ${mismatchCases.map((c) => c.caseId).join(', ')}` : mismatchProblems.join('; '),
        cases: mismatchCases.map((c) => c.caseId)
    });

    const knownLimitations = new Set(byClass('known_limitation').map((c) => c.caseId));
    const unexpectedFalsePasses = multimodal.falsePassCases.filter((caseId) => !knownLimitations.has(caseId));
    checks.push({
        id: 'G9_false_pass_only_known_limitations',
        description: 'tree_screenshot never says pass on a failing case except documented known limitations',
        passed: unexpectedFalsePasses.length === 0,
        expected: `false passes subset of known limitations [${[...knownLimitations].join(', ')}]`,
        actual: unexpectedFalsePasses.length === 0 ? `false passes: [${multimodal.falsePassCases.join(', ')}]` : `unexpected false passes: [${unexpectedFalsePasses.join(', ')}]`,
        cases: unexpectedFalsePasses
    });

    const healthy = byClass('healthy');
    const healthyProblems = healthy.flatMap((c) =>
        (['tree_only', 'tree_screenshot'] as AnalyzerMode[])
            .map((mode) => ({ mode, s: score(c.caseId, mode) }))
            .filter(({ s }) => s?.actualVerdict !== 'pass')
            .map(({ mode, s }) => ({ caseId: c.caseId, text: `${c.caseId}: ${mode} ${describeScore(s)}` }))
    );
    checks.push({
        id: 'G10_healthy_cases_pass',
        description: 'No false alarm and no abstention on healthy cases, in either mode',
        passed: healthy.length > 0 && healthyProblems.length === 0,
        expected: `${healthy.length} healthy cases x 2 modes all pass`,
        actual: healthy.length === 0 ? 'no healthy cases labelled' : healthyProblems.length === 0 ? `all pass: ${healthy.map((c) => c.caseId).join(', ')}` : healthyProblems.map((p) => p.text).join('; '),
        cases: [...new Set(healthyProblems.map((p) => p.caseId))]
    });

    return { version: GATE_VERSION, passed: checks.every((check) => check.passed), checks };
};
