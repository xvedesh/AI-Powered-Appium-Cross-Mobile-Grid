import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadSeed, runBenchmark } from '../util/ai/multimodal/benchmark';
import { main, parseArgs } from '../util/ai/multimodal/cli';
import { buildCaseArtifacts, corruptPng, DEFAULT_FIXTURE_ROOT, FILES, INPUT_KEYS, loadCases, loadCheckpointInput, readManifest, verifyFixtures, writeFixtures } from '../util/ai/multimodal/fixtures';
import { evaluateGate } from '../util/ai/multimodal/gate';
import { checkLabel } from '../util/ai/multimodal/labelIntegrity';
import { PngDecodeError, decodePng } from '../util/ai/multimodal/png';
import { buildScorecard, formatConsoleSummary, renderHtml, writeAllureResults, writeReports } from '../util/ai/multimodal/report';
import { DATASET_VERSION, SCENES } from '../util/ai/multimodal/scenes';
import { computeModeMetrics, scoreCase, wilson95 } from '../util/ai/multimodal/scoring';
import { CaseLabel } from '../util/ai/multimodal/types';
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

test('dataset: analyzer input carries only page source, screenshot, log and id, and is frozen', () => {
    const input = loadCheckpointInput(path.join(ROOT, 'cases', 'H01_healthy_qty1'), 'H01_healthy_qty1');
    assert.deepEqual(Object.keys(input).sort(), [...INPUT_KEYS].sort());
    assert.ok(Object.isFrozen(input));
    assert.equal(JSON.stringify(input.log).includes('verdict'), false);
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
    assert.ok(issues('H01_healthy_qty1', (l) => { l.labelVersion = 2; }).includes('labelVersion'));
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

test('scoring: Wilson interval, correctness requires the defect class, outcome disagreement', () => {
    assert.deepEqual(wilson95(22, 23), [0.7901, 0.9923]);
    assert.deepEqual(wilson95(11, 23), [0.2924, 0.6704]);
    assert.deepEqual(wilson95(0, 0), [0, 0]);

    const label = clean.cases.find((c) => c.caseId === 'V05_quantity_render_mismatch')?.label as CaseLabel;
    const result = clean.results.find((r) => r.caseId === 'V05_quantity_render_mismatch' && r.mode === 'xml_screenshot');
    assert.ok(result);
    const right = scoreCase(label, result);
    assert.equal(right.correct, true);
    assert.equal(right.outcomeDisagreement, true);
    const wrongDefect = scoreCase(label, { ...result, defect: 'total_blank' });
    assert.equal(wrongDefect.correct, false);
    const passed = scoreCase(label, { ...result, verdict: 'pass', defect: undefined });
    assert.equal(passed.falsePass, true);
    assert.equal(computeModeMetrics('xml_only', []).selectiveAccuracy, null);
});

test('clean run: per-mode accuracy and abstention on the same 23 labelled cases', () => {
    const { xml_only: xo, xml_screenshot: xs } = clean.metrics;
    assert.deepEqual([xo.n, xo.correct, xo.abstained, xo.falsePasses], [23, 11, 2, 8]);
    assert.deepEqual([xs.n, xs.correct, xs.abstained, xs.falsePasses], [23, 22, 6, 1]);
    assert.deepEqual(xs.falsePassCases, ['L01_invisible_tap_interceptor']);
    assert.deepEqual(xs.excludingAbstainExpected, { n: 17, correct: 16, accuracy: 0.9412 });
    assert.deepEqual(xo.byClass.visual_only_defect, { n: 7, correct: 0 });
    assert.deepEqual(xs.byClass.visual_only_defect, { n: 7, correct: 7 });
    assert.equal(clean.gate.passed, true);
    assert.equal(clean.gate.checks.length, 10);
    assert.deepEqual(
        clean.outcomeDisagreements.map((d) => d.caseId),
        ['V02_error_banner_not_in_tree', 'V03_total_blank', 'V04_total_truncated', 'V05_quantity_render_mismatch', 'V07_total_render_mismatch', 'L01_invisible_tap_interceptor']
    );
    assert.equal(clean.provenance.run, 'local');
    assert.equal(runBenchmark({ fixtureRoot: ROOT, env: { GITHUB_ACTIONS: 'true' } }).provenance.run, 'remote CI (GitHub Actions)');
});

test('seeded regression "visual-rule-removed" fails G5 for V01 and V06 by name', () => {
    const seed = loadSeed(ROOT, 'visual-rule-removed');
    const run = runBenchmark({ fixtureRoot: ROOT, seed });
    const g5 = run.gate.checks.find((c) => c.id === 'G5_visual_defects_detected');
    assert.equal(run.gate.passed, false);
    assert.equal(g5?.passed, false);
    assert.deepEqual(g5?.cases, seed.expectedGateFailure.cases);
    assert.match(g5?.actual ?? '', /V01_overlay_covers_checkout: expected fail\/checkout_button_occluded, actual pass/);
});

test('seeded mislabel fails only G1 (label integrity) for V02, while accuracy alone would still pass', () => {
    const seed = loadSeed(ROOT, 'mislabel');
    const run = runBenchmark({ fixtureRoot: ROOT, seed });
    const failing = run.gate.checks.filter((c) => !c.passed).map((c) => c.id);
    assert.deepEqual(failing, ['G1_label_integrity']);
    assert.deepEqual(run.gate.checks[1].cases, ['V02_error_banner_not_in_tree']);
    assert.ok(run.metrics.xml_screenshot.accuracy >= 0.9, 'the mislabel is invisible to the accuracy threshold');
    assert.throws(() => loadSeed(ROOT, 'does-not-exist'), /Unknown seed/);
});

test('gate: input isolation, missing known mismatch and unexpected false passes are reported', () => {
    const leaky = clean.cases.map((c, i) => (i === 0 ? { ...c, input: { ...c.input, label: c.label } as unknown as typeof c.input } : c));
    const g2 = evaluateGate({ ...clean, cases: leaky }).checks.find((c) => c.id === 'G2_input_isolation');
    assert.equal(g2?.passed, false);
    assert.deepEqual(g2?.cases, ['H01_healthy_qty1']);

    const noMismatch = clean.cases.map((c) => ({ ...c, label: { ...c.label, knownOutcomeMismatch: undefined } }));
    const g8 = evaluateGate({ ...clean, cases: noMismatch }).checks.find((c) => c.id === 'G8_known_outcome_mismatch');
    assert.equal(g8?.passed, false);
    assert.match(g8?.actual ?? '', /no known outcome mismatch case labelled/);

    const flipped = clean.scores.map((s) => (s.caseId === 'V05_quantity_render_mismatch' ? { ...s, actualVerdict: 'pass' as const, correct: false } : s));
    const g8b = evaluateGate({ ...clean, scores: flipped }).checks.find((c) => c.id === 'G8_known_outcome_mismatch');
    assert.equal(g8b?.passed, false);
    assert.match(g8b?.actual ?? '', /xml_screenshot expected fail\/quantity_render_mismatch/);

    const noMarker = clean.scores.map((s) => (s.caseId === 'A01_screenshot_missing' && s.mode === 'xml_screenshot' ? { ...s, fallback: null } : s));
    const g7 = evaluateGate({ ...clean, scores: noMarker }).checks.find((c) => c.id === 'G7_abstain_and_fallback');
    assert.match(g7?.actual ?? '', /A01_screenshot_missing: expected SCREENSHOT_UNAVAILABLE marker/);

    const treeMiss = clean.scores.map((s) => (s.caseId === 'T01_tree_error_banner' && s.mode === 'xml_only' ? { ...s, correct: false } : s));
    assert.equal(evaluateGate({ ...clean, scores: treeMiss }).checks.find((c) => c.id === 'G6_tree_defects_both_modes')?.passed, false);
});

test('reports: scorecard, HTML and console summary carry the decision rule, provenance and evidence', () => {
    const scorecard = buildScorecard(clean);
    assert.equal(scorecard.decisionRule, 'Diagnostic only. The deterministic Appium/app result decides checkout success.');
    assert.equal(scorecard.cases.length, 23);
    const v05 = scorecard.cases.find((c) => c.caseId === 'V05_quantity_render_mismatch');
    assert.equal(v05?.modes.xml_screenshot.triage?.failureCategory, 'app_bug');
    assert.equal(v05?.inputs.screenshot, 'cases/V05_quantity_render_mismatch/screen.png');
    assert.equal(scorecard.cases.find((c) => c.caseId === 'A01_screenshot_missing')?.inputs.screenshot, null);

    const html = renderHtml(clean);
    assert.match(html, /Diagnostic only\./);
    assert.match(html, /data:image\/png;base64,/);
    assert.match(html, /corrupt: CRC mismatch/);
    assert.match(html, /&lt;hierarchy/);

    const summary = formatConsoleSummary(clean);
    assert.match(summary, /\[gate\] PASSED 10\/10 checks/);
    assert.match(summary, /known outcome mismatch V05_quantity_render_mismatch: deterministic checkout=passed, xml_only=pass, xml_screenshot=fail\(quantity_render_mismatch\)/);
});

test('reports: files are written, and Allure cleanup only removes files the writer owns', () => {
    const out = tempDir('out');
    const written = writeReports(clean, out, 'summary');
    assert.ok(fs.existsSync(written.json) && fs.existsSync(written.html) && fs.existsSync(written.summary));

    const allure = tempDir('allure');
    fs.writeFileSync(path.join(allure, 'keep-me.txt'), 'unrelated');
    const count = writeAllureResults(clean, allure, 1);
    assert.equal(count, 47);
    assert.equal(writeAllureResults(clean, allure, 1), 47);
    assert.ok(fs.existsSync(path.join(allure, 'keep-me.txt')));
    const results = fs.readdirSync(allure).filter((f) => f.endsWith('-result.json'));
    assert.equal(results.length, 47);
    const sample = JSON.parse(fs.readFileSync(path.join(allure, results[0]), 'utf8'));
    assert.ok(['passed', 'failed'].includes(sample.status));
});

test('cli: argument parsing and exit codes (0 clean, 1 seeded, 2 usage)', () => {
    assert.deepEqual(parseArgs(['--seed', 'x', '--no-allure']), { fixtures: ROOT, seed: 'x', noAllure: true, generate: false });
    const out = tempDir('cli');
    const args = ['--out', out, '--allure', path.join(out, 'allure')];
    assert.equal(quiet(() => main(args, {})).value, 0);
    assert.equal(quiet(() => main([...args, '--seed', 'visual-rule-removed'], {})).value, 1);
    const seededMislabel = quiet(() => main([...args, '--no-allure', '--seed', 'mislabel'], {}));
    assert.equal(seededMislabel.value, 1);
    assert.match(seededMislabel.out, /\[seed\] expected gate failure: G1_label_integrity \[V02_error_banner_not_in_tree\] -> observed: yes/);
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
