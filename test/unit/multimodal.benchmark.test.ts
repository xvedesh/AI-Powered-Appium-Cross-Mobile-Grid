import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { analyzerModuleGraph, compareSeedExpectation, inputSignature, loadSeed, MODES, runBenchmark, SeedConfig } from '../util/ai/multimodal/benchmark';
import { main, parseArgs } from '../util/ai/multimodal/cli';
import { buildCaseArtifacts, corruptPng, DEFAULT_FIXTURE_ROOT, FILES, INPUT_KEYS, loadCases, loadCheckpointInput, LOG_KEYS, readManifest, verifyFixtures, writeFixtures } from '../util/ai/multimodal/fixtures';
import { evaluateGate, FORBIDDEN_ANALYZER_MODULES, GATE_THRESHOLDS } from '../util/ai/multimodal/gate';
import { checkLabel } from '../util/ai/multimodal/labelIntegrity';
import { PngDecodeError, decodePng } from '../util/ai/multimodal/png';
import { buildScorecard, formatConsoleSummary, renderHtml, writeAllureResults, writeReports } from '../util/ai/multimodal/report';
import { DATASET_VERSION, SCENES } from '../util/ai/multimodal/scenes';
import { computeCeiling, computeModeMetrics, scoreCase } from '../util/ai/multimodal/scoring';
import { analyzeCheckpoint } from '../util/ai/multimodal/analyzer';
import { CaseLabel } from '../util/ai/multimodal/types';

// These tests pin invariants and floors, not exact counts: the counts come from the case mix and
// are printed by `npm run benchmark` (and recorded in the run evidence), so adding a case does
// not require editing numbers here. Exact expectations are kept only where they are the point:
// the seeded runs must fail exactly the checks and cases their seed files name.
import { buildVisionRequest, resolveVisionAdapterConfig, runVisionAdapter, VisionAdapterConfigError } from '../util/ai/multimodal/visionAdapter';

const ROOT = DEFAULT_FIXTURE_ROOT;
const clean = runBenchmark({ fixtureRoot: ROOT });

const tempDir = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `mm-${name}-`));

const copyFixtures = (): string => {
    const dir = tempDir('fixtures');
    fs.cpSync(ROOT, dir, { recursive: true });
    return dir;
};

const quiet = <T>(fn: () => T): { value: T; out: string } => {
    const original = { log: console.log, error: console.error };
    let out = '';
    console.log = (...args: unknown[]) => { out += `${args.join(' ')}\n`; };
    console.error = (...args: unknown[]) => { out += `${args.join(' ')}\n`; };
    try {
        return { value: fn(), out };
    } finally {
        console.log = original.log;
        console.error = original.error;
    }
};

test('dataset: committed fixtures regenerate identically from the versioned scene specs', () => {
    const report = verifyFixtures(ROOT);
    assert.equal(report.checked, SCENES.length);
    assert.deepEqual(report.mismatches, []);
    assert.equal(readManifest(ROOT).datasetVersion, DATASET_VERSION);
});

test('dataset: generation is deterministic and the corrupt case really is corrupt', () => {
    for (const s of SCENES) {
        const a = buildCaseArtifacts(s);
        const b = buildCaseArtifacts(s);
        assert.equal(a.pixelSha256, b.pixelSha256, s.caseId);
        assert.equal(a.xml, b.xml, s.caseId);
    }
    const corrupt = buildCaseArtifacts(SCENES.find((s) => s.caseId === 'A02_screenshot_corrupt') as (typeof SCENES)[number]);
    assert.throws(() => decodePng(corrupt.png as Buffer), PngDecodeError);
    assert.throws(() => corruptPng(Buffer.from('no image data here')), /no IDAT/);
});

test('dataset: tampering with a committed fixture fails G0 for that case', () => {
    const dir = copyFixtures();
    const xmlPath = path.join(dir, 'cases', 'H02_healthy_qty2', FILES.pageSource);
    fs.writeFileSync(xmlPath, fs.readFileSync(xmlPath, 'utf8').replace('text="2"', 'text="3"'));
    const run = runBenchmark({ fixtureRoot: dir });
    const g0 = run.gate.checks.find((c) => c.id === 'G0_fixture_determinism');
    assert.equal(g0?.passed, false);
    assert.deepEqual(g0?.cases, ['H02_healthy_qty2']);
    assert.match(g0?.actual ?? '', /pageSource\(committed\)/);
});

test('dataset: regenerating fixtures never touches hand-authored labels', () => {
    const dir = copyFixtures();
    const labelPath = path.join(dir, 'cases', 'V05_quantity_render_mismatch', FILES.label);
    const before = fs.readFileSync(labelPath, 'utf8');
    writeFixtures(dir);
    assert.equal(fs.readFileSync(labelPath, 'utf8'), before);
    assert.deepEqual(verifyFixtures(dir).mismatches, []);
});

test('dataset: analyzer input carries only page source, screenshot and log (no case id), deeply frozen', () => {
    const input = loadCheckpointInput(path.join(ROOT, 'cases', 'H01_healthy_qty1'), 'H01_healthy_qty1');
    assert.deepEqual(Object.keys(input).sort(), [...INPUT_KEYS].sort());
    assert.equal('caseId' in input, false);
    assert.ok(Object.isFrozen(input) && Object.isFrozen(input.log) && Object.isFrozen(input.log.expected));
    assert.equal(JSON.stringify(input.log).includes('verdict'), false);
    assert.equal(JSON.stringify(input.log).includes('H01'), false);
    for (const c of loadCases(ROOT)) {
        assert.ok(Object.keys(c.input.log).every((key) => (LOG_KEYS as readonly string[]).includes(key)), c.caseId);
        assert.equal(c.input.log.stepError !== null, c.label.deterministic.checkoutAssertion === 'failed', `${c.caseId}: step error iff the deterministic check failed`);
    }
    assert.throws(() => loadCheckpointInput(tempDir('empty'), 'X'), /log\.json is required/);
});

test('labels: every committed label is consistent with its app state and with the rendered fixture', () => {
    assert.deepEqual(clean.labelIssues, []);
});

test('labels: each integrity rule fires on a contradicting label', () => {
    const cases = loadCases(ROOT);
    const get = (caseId: string) => cases.find((c) => c.caseId === caseId) as (typeof cases)[number];
    const issues = (caseId: string, mutate: (label: CaseLabel) => void): string[] => {
        const c = get(caseId);
        const label = JSON.parse(JSON.stringify(c.label)) as CaseLabel;
        mutate(label);
        return checkLabel(label, c.input.log, c.manifest).map((i) => i.check);
    };

    assert.ok(issues('H01_healthy_qty1', (l) => { l.caseId = 'other'; }).includes('caseId matches fixture directory'));
    assert.ok(issues('H01_healthy_qty1', (l) => { l.labelVersion = 1; }).includes('labelVersion'));
    assert.ok(issues('H01_healthy_qty1', (l) => { l.deterministic.checkoutAssertion = 'failed'; }).includes('deterministic failed <=> log.stepError present'));
    assert.ok(issues('A04_transition_ambiguous', (l) => { delete l.expected.abstainReason; }).includes('abstain verdict names a known abstain reason'));
    assert.ok(issues('A05_partial_occlusion_ambiguous', (l) => { l.expected.abstainReason = 'screenshot_unavailable'; }).includes('abstain reason agrees with the app-state notes'));
    assert.ok(issues('T01_tree_error_banner', (l) => { l.expected.abstainReason = 'xml_unavailable'; }).includes('only abstain verdicts name an abstain reason'));
    assert.ok(issues('B04_just_under_half_cover', (l) => { l.expected = { verdict: 'pass' }; }).includes('partially hidden checkout is not a pass'));
    assert.ok(issues('H01_healthy_qty1', (l) => { l.labeledBy = ''; }).includes('labeledBy present'));
    assert.ok(issues('H01_healthy_qty1', (l) => { (l.deterministic as { checkoutAssertion: string }).checkoutAssertion = 'maybe'; }).includes('deterministic.checkoutAssertion'));
    assert.ok(issues('H01_healthy_qty1', (l) => { l.expected = { verdict: 'fail' }; }).includes('fail verdict names a defect'));
    assert.ok(issues('A01_screenshot_missing', (l) => { l.expected = { verdict: 'abstain', defect: 'total_blank' }; }).includes('only fail verdicts name a defect'));
    assert.ok(issues('T01_tree_error_banner', (l) => { l.expected = { verdict: 'pass' }; }).includes('visible error is not a pass'));
    assert.ok(issues('V01_overlay_covers_checkout', (l) => { l.expected = { verdict: 'pass' }; }).includes('checkout button hidden is not a pass'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.expected = { verdict: 'abstain' }; }).includes('healthy => verdict pass'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.appState.renderedQuantity = '3'; }).includes('healthy => rendered quantity equals expected'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.appState.renderedTotal = '$1.00'; }).includes('healthy => rendered total equals expected'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.appState.screenshotUsable = false; }).includes('healthy => screenshot usable'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.appState.checkoutButton = 'partially_hidden'; }).includes('healthy => checkout visible'));
    assert.ok(issues('H02_healthy_qty2', (l) => { l.appState.errorVisible = null; }).includes('healthy => no visible error'));
    assert.ok(issues('V03_total_blank', (l) => { l.expected = { verdict: 'fail', defect: 'tree_total_mismatch' }; }).includes('visual_only_defect => fail with a visual defect class'));
    assert.ok(issues('V03_total_blank', (l) => { l.appState.renderedTotal = '$59.98'; }).includes('visual_only_defect => app state deviates from expected'));
    assert.ok(issues('V03_total_blank', (l) => { l.appState.screenshotUsable = false; }).includes('visual_only_defect => screenshot usable'));
    assert.ok(issues('T02_tree_quantity_mismatch', (l) => { l.expected = { verdict: 'fail', defect: 'total_blank' }; }).includes('tree_visible_defect => fail with a tree defect class'));
    assert.ok(issues('A04_transition_ambiguous', (l) => { l.expected = { verdict: 'pass' }; }).includes('abstain_expected => verdict abstain'));
    assert.ok(issues('L01_invisible_tap_interceptor', (l) => { delete l.knownLimitation; }).includes('known_limitation => limitation described'));
    assert.ok(issues('H01_healthy_qty1', (l) => { (l as { class: string }).class = 'other'; }).includes('class is known'));
    assert.ok(issues('V02_error_banner_not_in_tree', (l) => { l.appState.errorVisible = false; }).includes('label.appState.errorVisible matches fixture renderedFacts.errorVisible'));
});

test('scoring: correctness needs defect and abstain reason; n/a and verdict-only accuracy; information ceiling', () => {
    const label = clean.cases.find((c) => c.caseId === 'V05_quantity_render_mismatch')?.label as CaseLabel;
    const result = clean.results.find((r) => r.caseId === 'V05_quantity_render_mismatch' && r.mode === 'tree_screenshot');
    assert.ok(result);
    const right = scoreCase(label, result);
    assert.equal(right.correct, true);
    assert.equal(right.outcomeDisagreement, true);
    const wrongDefect = scoreCase(label, { ...result, defect: 'total_blank' });
    assert.equal(wrongDefect.correct, false);
    assert.equal(wrongDefect.verdictCorrect, true);
    const passed = scoreCase(label, { ...result, verdict: 'pass', defect: undefined });
    assert.equal(passed.falsePass, true);

    const abstainLabel = clean.cases.find((c) => c.caseId === 'A05_partial_occlusion_ambiguous')?.label as CaseLabel;
    const abstained = clean.results.find((r) => r.caseId === 'A05_partial_occlusion_ambiguous' && r.mode === 'tree_screenshot');
    assert.ok(abstained);
    assert.equal(scoreCase(abstainLabel, abstained).correct, true);
    assert.equal(scoreCase(abstainLabel, { ...abstained, abstainReason: 'screenshot_unavailable' }).correct, false, 'the abstain reason is scored');

    const unusable = clean.cases.find((c) => c.caseId === 'A01_screenshot_missing')?.label as CaseLabel;
    const treeOnly = clean.results.find((r) => r.caseId === 'A01_screenshot_missing' && r.mode === 'tree_only');
    assert.ok(treeOnly);
    assert.equal(scoreCase(unusable, treeOnly).applicable, false, 'tree_only is not scored on an answer about the screenshot');

    const ceiling = computeCeiling([
        { caseId: 'a', signature: 's1', expected: 'pass' },
        { caseId: 'b', signature: 's1', expected: 'fail/x' },
        { caseId: 'c', signature: 's1', expected: 'fail/x' },
        { caseId: 'd', signature: 's2', expected: 'pass' }
    ]);
    assert.deepEqual([ceiling.correct, ceiling.n, ceiling.sharedInputGroups.length], [3, 4, 1]);
    assert.equal(computeModeMetrics('tree_only', [], ceiling).selectiveAccuracy, null);
});

test('clean run: invariants (gate, healthy cases, visual defects, ceilings) instead of pinned counts', () => {
    const { tree_only: to, tree_screenshot: ts } = clean.metrics;
    assert.equal(clean.gate.passed, true);
    assert.equal(clean.gate.checks.length, 11);
    assert.equal(clean.cases.length, SCENES.length);
    assert.ok(ts.accuracy >= GATE_THRESHOLDS.multimodalMinAccuracy);

    const scoresOf = (caseId: string) => clean.scores.filter((s) => s.caseId === caseId);
    for (const c of clean.cases.filter((x) => x.label.class === 'healthy')) {
        assert.ok(scoresOf(c.caseId).every((s) => s.actualVerdict === 'pass'), `${c.caseId}: no false alarm or abstention`);
    }
    for (const c of clean.cases.filter((x) => x.label.class === 'visual_only_defect')) {
        assert.ok(scoresOf(c.caseId).find((s) => s.mode === 'tree_screenshot')?.correct, `${c.caseId}: detected with the labelled defect`);
    }
    for (const mode of MODES) {
        const m = clean.metrics[mode];
        assert.ok(m.correct <= m.ceiling.correct, `${mode}: accuracy cannot exceed its information ceiling`);
        assert.equal(m.n + m.notApplicable.length, clean.cases.length);
    }
    // The screenshot never costs a case, and its only false passes are documented limitations.
    for (const s of clean.scores.filter((x) => x.mode === 'tree_only' && x.applicable && x.correct)) {
        assert.ok(scoresOf(s.caseId).find((x) => x.mode === 'tree_screenshot')?.correct, s.caseId);
    }
    const limitations = new Set(clean.cases.filter((c) => c.label.class === 'known_limitation').map((c) => c.caseId));
    assert.ok(ts.falsePassCases.every((caseId) => limitations.has(caseId)));
    // tree_only is n/a exactly where the expected answer is about the screenshot.
    assert.deepEqual(to.notApplicable, clean.cases.filter((c) => c.label.expected.abstainReason === 'screenshot_unavailable').map((c) => c.caseId));
    assert.deepEqual(ts.notApplicable, []);
    // tree_only really ignores the screenshot: same answers with every screenshot removed.
    for (const c of clean.cases) {
        const without = analyzeCheckpoint({ ...c.input, screenshotPng: null }, 'tree_only');
        const original = clean.results.find((r) => r.caseId === c.caseId && r.mode === 'tree_only');
        assert.deepEqual([without.verdict, without.defect, without.abstainReason], [original?.verdict, original?.defect, original?.abstainReason], c.caseId);
        assert.equal(inputSignature({ ...c.input, screenshotPng: null }, 'tree_only'), inputSignature(c.input, 'tree_only'));
    }
    // Every disagreement with the deterministic outcome is a labelled visual defect the tree cannot show, or documented.
    for (const d of clean.outcomeDisagreements) {
        const c = clean.cases.find((x) => x.caseId === d.caseId);
        assert.ok(d.known || (c?.label.class === 'visual_only_defect' && d.deterministic === 'passed'), d.caseId);
    }
    assert.equal(clean.provenance.run, 'local');
    assert.equal(runBenchmark({ fixtureRoot: ROOT, env: { GITHUB_ACTIONS: 'true' } }).provenance.run, 'remote CI (GitHub Actions)');
});

const SEEDS = ['visual-rule-removed', 'mislabel', 'healthy-false-alarm'];

for (const name of SEEDS) {
    test(`seeded run "${name}" fails exactly the checks and cases its seed file names`, () => {
        const seed = loadSeed(ROOT, name);
        const run = runBenchmark({ fixtureRoot: ROOT, seed });
        assert.equal(run.gate.passed, false);
        const comparison = compareSeedExpectation(seed, run.gate);
        assert.ok(comparison.matches, comparison.lines.join('\n'));
    });
}

test('seeded runs: the named reasons are the ones a reviewer would expect', () => {
    const removed = runBenchmark({ fixtureRoot: ROOT, seed: loadSeed(ROOT, 'visual-rule-removed') });
    assert.match(removed.gate.checks.find((c) => c.id === 'G5_visual_defects_detected')?.actual ?? '', /V01_overlay_covers_checkout: expected fail\/checkout_button_occluded, actual fail\/unexplained_step_failure/);

    const mislabel = runBenchmark({ fixtureRoot: ROOT, seed: loadSeed(ROOT, 'mislabel') });
    assert.ok(mislabel.gate.checks.find((c) => c.id === 'G3_multimodal_min_accuracy')?.passed, 'the mislabel is invisible to the accuracy threshold alone');

    const healthy = runBenchmark({ fixtureRoot: ROOT, seed: loadSeed(ROOT, 'healthy-false-alarm') });
    assert.match(healthy.gate.checks.find((c) => c.id === 'G10_healthy_cases_pass')?.actual ?? '', /H01_healthy_qty1: tree_screenshot abstain\/partial_occlusion_ambiguous/);
    assert.throws(() => loadSeed(ROOT, 'does-not-exist'), /Unknown seed/);
});

test('seed comparison is exact: an extra, a missing or a different-case check is a mismatch', () => {
    const seed = loadSeed(ROOT, 'mislabel');
    const run = runBenchmark({ fixtureRoot: ROOT, seed });
    const withExpected = (checks: SeedConfig['expectedGateFailure']['checks']): SeedConfig => ({ ...seed, expectedGateFailure: { checks } });
    const exact = seed.expectedGateFailure.checks;
    assert.equal(compareSeedExpectation(seed, run.gate).matches, true);
    const missing = compareSeedExpectation(withExpected(exact.slice(1)), run.gate);
    assert.equal(missing.matches, false);
    assert.ok(missing.lines.some((l) => /UNEXPECTED/.test(l)));
    const extra = compareSeedExpectation(withExpected([...exact, { id: 'G5_visual_defects_detected', cases: [] }]), run.gate);
    assert.ok(extra.lines.some((l) => /MISSING/.test(l)));
    const differ = compareSeedExpectation(withExpected(exact.map((c, i) => (i === 0 ? { ...c, cases: [...c.cases, 'H01_healthy_qty1'] } : c))), run.gate);
    assert.ok(differ.lines.some((l) => /CASES DIFFER/.test(l)));
    assert.equal(compareSeedExpectation(withExpected([]), clean.gate).matches, false, 'a passing gate never matches a seed');
});

test('gate G10: one healthy false alarm fails G10 (and G4) while G3 still passes', () => {
    const flipped = clean.scores.map((s) =>
        s.caseId === 'H01_healthy_qty1' && s.mode === 'tree_screenshot' ? { ...s, actualVerdict: 'abstain' as const, abstainReason: 'partial_occlusion_ambiguous', correct: false } : s
    );
    const metrics = { ...clean.metrics, tree_screenshot: computeModeMetrics('tree_screenshot', flipped, clean.metrics.tree_screenshot.ceiling) };
    const gate = evaluateGate({ ...clean, scores: flipped, metrics });
    const status = (id: string) => gate.checks.find((c) => c.id === id);
    assert.equal(status('G3_multimodal_min_accuracy')?.passed, true, 'the threshold alone tolerates the miss');
    assert.equal(status('G10_healthy_cases_pass')?.passed, false);
    assert.deepEqual(status('G10_healthy_cases_pass')?.cases, ['H01_healthy_qty1']);
    assert.deepEqual(status('G4_screenshot_never_costs_a_case')?.cases, ['H01_healthy_qty1']);
});

test('gate G2: case id, label fields, extra log keys and a scorer-side import in the analyzer graph all fail isolation', () => {
    const graph = analyzerModuleGraph();
    assert.ok(graph.includes('analyzer') && graph.includes('visualSignals'));
    assert.deepEqual(graph.filter((m) => (FORBIDDEN_ANALYZER_MODULES as readonly string[]).includes(m)), []);

    const g2 = (patch: Partial<Parameters<typeof evaluateGate>[0]>) => evaluateGate({ ...clean, ...patch }).checks.find((c) => c.id === 'G2_input_isolation');
    const leaky = clean.cases.map((c, i) => (i === 0 ? { ...c, input: { ...c.input, label: c.label } as unknown as typeof c.input } : c));
    assert.deepEqual(g2({ cases: leaky })?.cases, ['H01_healthy_qty1']);
    const withId = clean.cases.map((c, i) => (i === 1 ? { ...c, input: { ...c.input, caseId: c.caseId } as unknown as typeof c.input } : c));
    assert.deepEqual(g2({ cases: withId })?.cases, ['H02_healthy_qty2']);
    const extraLog = clean.cases.map((c, i) => (i === 2 ? { ...c, input: { ...c.input, log: { ...c.input.log, verdict: 'pass' } } as unknown as typeof c.input } : c));
    assert.match(g2({ cases: extraLog })?.actual ?? '', /unexpected log keys verdict/);
    assert.match(g2({ analyzerModules: [...graph, 'scenes'] })?.actual ?? '', /analyzer loads scenes/);
    assert.equal(g2({ analyzerModules: [] })?.passed, false);
});

test('gate: missing known mismatch, unexpected false passes, lost fallback marker and tree misses are reported', () => {
    const noMismatch = clean.cases.map((c) => ({ ...c, label: { ...c.label, knownOutcomeMismatch: undefined } }));
    const g8 = evaluateGate({ ...clean, cases: noMismatch }).checks.find((c) => c.id === 'G8_known_outcome_mismatch');
    assert.equal(g8?.passed, false);
    assert.match(g8?.actual ?? '', /no known outcome mismatch case labelled/);

    const flipped = clean.scores.map((s) => (s.caseId === 'V05_quantity_render_mismatch' ? { ...s, actualVerdict: 'pass' as const, correct: false } : s));
    const g8b = evaluateGate({ ...clean, scores: flipped }).checks.find((c) => c.id === 'G8_known_outcome_mismatch');
    assert.equal(g8b?.passed, false);
    assert.match(g8b?.actual ?? '', /tree_screenshot expected fail\/quantity_render_mismatch/);

    const noMarker = clean.scores.map((s) => (s.caseId === 'A01_screenshot_missing' && s.mode === 'tree_screenshot' ? { ...s, fallback: null } : s));
    const g7 = evaluateGate({ ...clean, scores: noMarker }).checks.find((c) => c.id === 'G7_abstain_and_fallback');
    assert.match(g7?.actual ?? '', /A01_screenshot_missing: expected SCREENSHOT_UNAVAILABLE marker/);

    const wrongReason = clean.scores.map((s) => (s.caseId === 'A04_transition_ambiguous' && s.mode === 'tree_screenshot' ? { ...s, abstainReason: 'xml_unavailable' } : s));
    assert.match(evaluateGate({ ...clean, scores: wrongReason }).checks.find((c) => c.id === 'G7_abstain_and_fallback')?.actual ?? '', /A04_transition_ambiguous: expected abstain\/ambiguous_screen_state, actual abstain\/xml_unavailable/);

    const treeMiss = clean.scores.map((s) => (s.caseId === 'T01_tree_error_banner' && s.mode === 'tree_only' ? { ...s, correct: false } : s));
    assert.equal(evaluateGate({ ...clean, scores: treeMiss }).checks.find((c) => c.id === 'G6_tree_defects_both_modes')?.passed, false);

    const lost = clean.scores.map((s) => (s.caseId === 'T01_tree_error_banner' && s.mode === 'tree_screenshot' ? { ...s, correct: false } : s));
    assert.deepEqual(evaluateGate({ ...clean, scores: lost }).checks.find((c) => c.id === 'G4_screenshot_never_costs_a_case')?.cases, ['T01_tree_error_banner']);
});

test('reports: scorecard, HTML and console summary carry the decision rule, provenance and evidence', () => {
    const scorecard = buildScorecard(clean);
    assert.equal(scorecard.decisionRule, 'Diagnostic only. The deterministic Appium/app result decides checkout success.');
    assert.equal(scorecard.cases.length, SCENES.length);
    const v05 = scorecard.cases.find((c) => c.caseId === 'V05_quantity_render_mismatch');
    assert.equal(v05?.modes.tree_screenshot.triage?.failureCategory, 'app_bug');
    assert.equal(scorecard.cases.find((c) => c.caseId === 'A01_screenshot_missing')?.modes.tree_only.correct, null, 'n/a is not scored');
    assert.equal(v05?.inputs.screenshot, 'cases/V05_quantity_render_mismatch/screen.png');
    assert.equal(scorecard.cases.find((c) => c.caseId === 'A01_screenshot_missing')?.inputs.screenshot, null);

    const html = renderHtml(clean);
    assert.match(html, /Diagnostic only\./);
    assert.match(html, /not wired into the WDIO hooks or postRunAIAnalyzer/);
    assert.match(html, /information ceiling/);
    assert.doesNotMatch(html, /Wilson|95% CI/);
    assert.match(html, /data:image\/png;base64,/);
    assert.match(html, /corrupt: CRC mismatch/);
    assert.match(html, /&lt;hierarchy/);

    const summary = formatConsoleSummary(clean);
    assert.match(summary, /\[gate\] PASSED 11\/11 checks/);
    assert.match(summary, /known outcome mismatch V05_quantity_render_mismatch: deterministic checkout=passed, tree_only=pass, tree_screenshot=fail\(quantity_render_mismatch\)/);
    assert.match(summary, /tree_only identical input: .*-> at most \d+\/\d+ right/);
    assert.match(summary, /Demo results on a hand-designed synthetic case set/);
    assert.doesNotMatch(summary, /Wilson|95% CI/);
});

test('reports: files are written, and Allure cleanup only removes files the writer owns', () => {
    const out = tempDir('out');
    const written = writeReports(clean, out, 'summary');
    assert.ok(fs.existsSync(written.json) && fs.existsSync(written.html) && fs.existsSync(written.summary));

    const allure = tempDir('allure');
    fs.writeFileSync(path.join(allure, 'keep-me.txt'), 'unrelated');
    const expectedResults = SCENES.length * MODES.length + 1;
    const count = writeAllureResults(clean, allure, 1);
    assert.equal(count, expectedResults);
    assert.equal(writeAllureResults(clean, allure, 1), expectedResults);
    assert.ok(fs.existsSync(path.join(allure, 'keep-me.txt')));
    const results = fs.readdirSync(allure).filter((f) => f.endsWith('-result.json'));
    assert.equal(results.length, expectedResults);
    const statuses = results.map((f) => JSON.parse(fs.readFileSync(path.join(allure, f), 'utf8')).status as string);
    assert.ok(statuses.every((st) => ['passed', 'failed', 'skipped'].includes(st)));
    assert.equal(statuses.filter((st) => st === 'skipped').length, clean.metrics.tree_only.notApplicable.length, 'n/a results are skipped, not failed');
});

test('cli: argument parsing and exit codes (0 clean, 1 seeded, 2 usage)', () => {
    assert.deepEqual(parseArgs(['--seed', 'x', '--no-allure']), { fixtures: ROOT, seed: 'x', noAllure: true, generate: false });
    const out = tempDir('cli');
    const args = ['--out', out, '--allure', path.join(out, 'allure')];
    assert.equal(quiet(() => main(args, {})).value, 0);
    assert.equal(quiet(() => main([...args, '--seed', 'visual-rule-removed'], {})).value, 1);
    const seededMislabel = quiet(() => main([...args, '--no-allure', '--seed', 'mislabel'], {}));
    assert.equal(seededMislabel.value, 1);
    assert.match(seededMislabel.out, /\[seed\] G1_label_integrity: expected fail \[V02_error_banner_not_in_tree\], actual fail \[V02_error_banner_not_in_tree\] -> match/);
    assert.match(seededMislabel.out, /\[seed\] failing checks match the seed expectation exactly/);
    assert.equal(quiet(() => main(['--bogus'], {})).value, 2);
    assert.equal(quiet(() => main(['--seed'], {})).value, 2);
    assert.equal(quiet(() => main(['--seed', 'nope'], {})).value, 2);
    assert.equal(quiet(() => main([], { MULTIMODAL_VISION_LIVE: '1' })).value, 2);
    const vision = quiet(() => main([...args, '--no-allure'], { MULTIMODAL_VISION_LIVE: '1', MULTIMODAL_VISION_PROVIDER: 'p', MULTIMODAL_VISION_MODEL: 'm', MULTIMODAL_VISION_MAX_CALLS: '1', MULTIMODAL_VISION_MAX_TOKENS: '100' }));
    assert.equal(vision.value, 0);
    assert.match(vision.out, /live execution is not implemented in this build/);

    const generated = tempDir('gen');
    assert.equal(quiet(() => main(['--generate', '--fixtures', generated], {})).value, 0);
    assert.equal(readManifest(generated).cases.length, SCENES.length);
});

test('vision adapter: off by default, needs every bound when opted in, and never runs', async () => {
    assert.equal(resolveVisionAdapterConfig({}).enabled, false);
    assert.throws(() => resolveVisionAdapterConfig({ MULTIMODAL_VISION_LIVE: '1', MULTIMODAL_VISION_PROVIDER: 'p', MULTIMODAL_VISION_MAX_CALLS: '0' }), (e: Error) =>
        e instanceof VisionAdapterConfigError && /MULTIMODAL_VISION_MODEL/.test(e.message) && /MAX_CALLS/.test(e.message) && /MAX_TOKENS/.test(e.message));
    const config = resolveVisionAdapterConfig({ MULTIMODAL_VISION_LIVE: '1', MULTIMODAL_VISION_PROVIDER: 'p', MULTIMODAL_VISION_MODEL: 'm', MULTIMODAL_VISION_MAX_CALLS: '2', MULTIMODAL_VISION_MAX_TOKENS: '300' });
    assert.ok(config.enabled);
    if (!config.enabled) return;
    const c = clean.cases.find((x) => x.caseId === 'V02_error_banner_not_in_tree');
    assert.ok(c);
    const request = buildVisionRequest(c.input, config);
    const serialized = JSON.stringify(request);
    assert.doesNotMatch(serialized, /error_banner_not_in_tree|visual_only_defect|knownOutcomeMismatch|whatTheUserSees/);
    assert.ok(request.screenshotPngBase64);
    assert.equal(buildVisionRequest({ ...c.input, screenshotPng: null, pageSourceXml: null }, config).screenshotPngBase64, null);
    await assert.rejects(runVisionAdapter(), /was not run/);
});
