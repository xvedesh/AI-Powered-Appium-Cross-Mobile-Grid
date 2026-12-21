import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { analyzeCheckpoint, RULE_CONFIDENCE } from '../util/ai/multimodal/analyzer';
import { buildCaseArtifacts } from '../util/ai/multimodal/fixtures';
import { SCENES, SceneSpec } from '../util/ai/multimodal/scenes';
import { toFailureAnalysisResult, TRIAGE_RULES } from '../util/ai/multimodal/triage';
import { AnalyzerResult, CheckpointInput, DefectClass, RuleId } from '../util/ai/multimodal/types';
import { Canvas } from '../util/ai/multimodal/canvas';
import { PALETTE } from '../util/ai/multimodal/layout';
import { clampToCanvas, classifyRenderedTotal, measureOcclusion } from '../util/ai/multimodal/visualSignals';

const scene = (caseId: string): SceneSpec => {
    const found = SCENES.find((s) => s.caseId === caseId);
    if (!found) throw new Error(`no scene ${caseId}`);
    return found;
};

/** Builds the analyzer input in memory from a scene (same code path as the committed fixtures). */
const inputFor = (caseId: string, patch: Partial<CheckpointInput> = {}): CheckpointInput => {
    const artifacts = buildCaseArtifacts(scene(caseId));
    return { caseId, pageSourceXml: artifacts.xml, screenshotPng: artifacts.png, log: artifacts.log, ...patch };
};

const both = (input: CheckpointInput, disabled: RuleId[] = []): [AnalyzerResult, AnalyzerResult] => [
    analyzeCheckpoint(input, 'xml_only', { disabledRules: new Set(disabled) }),
    analyzeCheckpoint(input, 'xml_screenshot', { disabledRules: new Set(disabled) })
];

test('healthy checkpoint: both modes pass; only xml_screenshot certifies the screen', () => {
    const [xmlOnly, multimodal] = both(inputFor('H02_healthy_qty2'));
    assert.equal(xmlOnly.verdict, 'pass');
    assert.equal(xmlOnly.confidence, RULE_CONFIDENCE.passTreeOnly);
    assert.deepEqual(xmlOnly.evidence.visualSignals, []);
    assert.equal(multimodal.verdict, 'pass');
    assert.equal(multimodal.confidence, RULE_CONFIDENCE.passWithVisualCheck);
    assert.deepEqual(multimodal.evidence.visualSignals.map((s) => s.outcome), ['ok', 'ok', 'ok', 'ok']);
    assert.equal(multimodal.fallback, null);
    assert.ok(multimodal.evidence.xmlNodes.some((n) => n.note === 'checkout button' && n.bounds === '[16,540][344,596]'));
});

test('xml_only never reads the screenshot: garbage bytes do not change its verdict', () => {
    const [xmlOnly] = both(inputFor('H02_healthy_qty2', { screenshotPng: Buffer.from('garbage') }));
    assert.equal(xmlOnly.verdict, 'pass');
    assert.equal(xmlOnly.fallback, null);
});

const visualCases: [string, DefectClass, RuleId][] = [
    ['V01_overlay_covers_checkout', 'checkout_button_occluded', 'V1_checkout_occlusion'],
    ['V02_error_banner_not_in_tree', 'error_banner_not_in_tree', 'V2_untracked_error_banner'],
    ['V03_total_blank', 'total_blank', 'V3_total_render'],
    ['V04_total_truncated', 'total_truncated', 'V3_total_render'],
    ['V05_quantity_render_mismatch', 'quantity_render_mismatch', 'V4_quantity_render'],
    ['V06_keyboard_covers_checkout', 'checkout_button_occluded', 'V1_checkout_occlusion'],
    ['V07_total_render_mismatch', 'total_render_mismatch', 'V3_total_render']
];

for (const [caseId, defect, rule] of visualCases) {
    test(`visual-only defect ${caseId}: tree looks fine (xml_only pass), screenshot rule ${rule} fails it`, () => {
        const [xmlOnly, multimodal] = both(inputFor(caseId));
        assert.equal(xmlOnly.verdict, 'pass');
        assert.equal(multimodal.verdict, 'fail');
        assert.equal(multimodal.defect, defect);
        assert.ok(multimodal.rulesFired.includes(rule));
        assert.equal(multimodal.confidence, RULE_CONFIDENCE.visualDefect);

        const [, withoutRule] = both(inputFor(caseId), [rule]);
        assert.notEqual(withoutRule.defect, defect, `disabling ${rule} must change the outcome`);
    });
}

test('V02 evidence includes the untracked region and the banner text read from pixels', () => {
    const [, multimodal] = both(inputFor('V02_error_banner_not_in_tree'));
    const signal = multimodal.evidence.visualSignals.find((s) => s.rule === 'V2_untracked_error_banner');
    assert.equal(signal?.region, '[0,80][360,120]');
    assert.match(multimodal.summary, /CART SERVICE UNAVAILABLE/);
});

const treeCases: [string, DefectClass][] = [
    ['T01_tree_error_banner', 'tree_error_state'],
    ['T02_tree_quantity_mismatch', 'tree_quantity_mismatch'],
    ['T03_checkout_button_missing', 'checkout_button_missing'],
    ['T04_tree_total_mismatch', 'tree_total_mismatch']
];

for (const [caseId, defect] of treeCases) {
    test(`tree-visible defect ${caseId}: both modes fail with ${defect}`, () => {
        const [xmlOnly, multimodal] = both(inputFor(caseId));
        assert.equal(xmlOnly.verdict, 'fail');
        assert.equal(xmlOnly.defect, defect);
        assert.equal(multimodal.verdict, 'fail');
        assert.equal(multimodal.defect, defect);
        assert.equal(multimodal.confidence, RULE_CONFIDENCE.treeDefect);
    });
}

test('disabled checkout button in the tree is a defect; V1 is not applied to it', () => {
    const disabled = { ...scene('H02_healthy_qty2'), app: { ...scene('H02_healthy_qty2').app, checkout: 'disabled' as const } };
    const artifacts = buildCaseArtifacts(disabled);
    const input = { caseId: 'X', pageSourceXml: artifacts.xml, screenshotPng: artifacts.png, log: artifacts.log };
    const [xmlOnly, multimodal] = both(input);
    assert.equal(xmlOnly.defect, 'checkout_button_disabled');
    assert.equal(multimodal.defect, 'checkout_button_disabled');
    assert.equal(multimodal.evidence.visualSignals.find((s) => s.rule === 'V1_checkout_occlusion')?.outcome, 'not_applicable');
});

test('fallback: missing/corrupt/mismatched screenshot -> SCREENSHOT_UNAVAILABLE marker and abstain', () => {
    const expectations: [string, string][] = [
        ['A01_screenshot_missing', 'missing'],
        ['A02_screenshot_corrupt', 'corrupt'],
        ['A03_screenshot_dimension_mismatch', 'dimension_mismatch']
    ];
    for (const [caseId, reason] of expectations) {
        const [xmlOnly, multimodal] = both(inputFor(caseId));
        assert.equal(xmlOnly.verdict, 'pass', `${caseId} xml_only`);
        assert.equal(multimodal.verdict, 'abstain', `${caseId} xml_screenshot`);
        assert.equal(multimodal.abstainReason, 'screenshot_unavailable');
        assert.equal(multimodal.confidence, 0);
        assert.deepEqual(
            { marker: multimodal.fallback?.marker, reason: multimodal.fallback?.reason, usedMode: multimodal.fallback?.usedMode },
            { marker: 'SCREENSHOT_UNAVAILABLE', reason, usedMode: 'xml_only' }
        );
        assert.deepEqual(multimodal.rulesFired, ['F1_screenshot_fallback']);
    }
    const [, corrupt] = both(inputFor('A02_screenshot_corrupt'));
    assert.match(corrupt.fallback?.detail ?? '', /CRC mismatch/);
});

test('fallback with a tree defect still fails on tree evidence and keeps the marker', () => {
    const [, multimodal] = both(inputFor('T05_tree_error_screenshot_missing'));
    assert.equal(multimodal.verdict, 'fail');
    assert.equal(multimodal.defect, 'tree_error_state');
    assert.equal(multimodal.fallback?.reason, 'missing');
    assert.match(multimodal.summary, /decided on tree evidence/);
});

test('abstain: missing or unreadable page source, ambiguous anchors, partial occlusion', () => {
    const [noXmlA, noXmlB] = both(inputFor('A06_page_source_missing'));
    assert.equal(noXmlA.abstainReason, 'xml_unavailable');
    assert.equal(noXmlB.abstainReason, 'xml_unavailable');

    const [, unreadable] = both(inputFor('H02_healthy_qty2', { pageSourceXml: '<not-a-hierarchy/>' }));
    assert.equal(unreadable.abstainReason, 'xml_unavailable');
    assert.match(unreadable.summary, /unreadable/);

    const [transitionA, transitionB] = both(inputFor('A04_transition_ambiguous'));
    assert.equal(transitionA.abstainReason, 'ambiguous_screen_state');
    assert.equal(transitionB.abstainReason, 'ambiguous_screen_state');

    const noCartRoot = inputFor('H02_healthy_qty2');
    const [, rootless] = both({ ...noCartRoot, pageSourceXml: (noCartRoot.pageSourceXml as string).replace(/cartRoot/g, 'otherRoot') });
    assert.match(rootless.summary, /cart root not in the tree/);

    const [, partial] = both(inputFor('A05_partial_occlusion_ambiguous'));
    assert.equal(partial.verdict, 'abstain');
    assert.equal(partial.abstainReason, 'partial_occlusion_ambiguous');
    const occlusion = partial.evidence.visualSignals.find((s) => s.rule === 'V1_checkout_occlusion');
    assert.equal(occlusion?.outcome, 'ambiguous');
    assert.ok(Number(occlusion?.value) > 0.15 && Number(occlusion?.value) < 0.6);
});

test('known limitation L01: an invisible tap interceptor is missed by both modes', () => {
    const [xmlOnly, multimodal] = both(inputFor('L01_invisible_tap_interceptor'));
    assert.equal(xmlOnly.verdict, 'pass');
    assert.equal(multimodal.verdict, 'pass');
});

test('disabling tree rules and the anchor rule changes outcomes (rules are independent)', () => {
    const [xmlOnly] = both(inputFor('T01_tree_error_banner'), ['X3_tree_error']);
    assert.equal(xmlOnly.verdict, 'pass');
    const [missing] = both(inputFor('T03_checkout_button_missing'), ['X4_checkout_presence']);
    assert.equal(missing.verdict, 'pass');
    const [qty] = both(inputFor('T02_tree_quantity_mismatch'), ['X5_tree_quantity']);
    assert.equal(qty.defect, 'tree_total_mismatch');
    const [total] = both(inputFor('T04_tree_total_mismatch'), ['X6_tree_total']);
    assert.equal(total.verdict, 'pass');
    const [transition] = both(inputFor('A04_transition_ambiguous'), ['X2_ambiguous_anchor']);
    assert.equal(transition.verdict, 'pass');
    const [, banner] = both(inputFor('V02_error_banner_not_in_tree'), ['V2_untracked_error_banner']);
    assert.equal(banner.verdict, 'pass');
    const [, quantity] = both(inputFor('V05_quantity_render_mismatch'), ['V4_quantity_render']);
    assert.equal(quantity.verdict, 'pass');
});

test('checkout bounds that extend past the screenshot are not measured as occlusion (abstain, not a defect)', () => {
    const base = inputFor('H02_healthy_qty2');
    const xml = (base.pageSourceXml as string).replace('bounds="[16,540][344,596]"', 'bounds="[16,600][344,700]"');
    const [, multimodal] = both({ ...base, pageSourceXml: xml });
    assert.equal(multimodal.verdict, 'abstain');
    assert.equal(multimodal.abstainReason, 'partial_occlusion_ambiguous');
    const signal = multimodal.evidence.visualSignals.find((s) => s.rule === 'V1_checkout_occlusion');
    assert.equal(signal?.signal, 'checkout_bounds_off_screen');
    assert.equal(signal?.value, '[16,600][344,640]');

    const canvas = new Canvas(10, 10, PALETTE.button);
    assert.equal(clampToCanvas(canvas, { x1: 20, y1: 20, x2: 30, y2: 30 }), null);
    assert.equal(measureOcclusion(canvas, { x1: 20, y1: 20, x2: 30, y2: 30 }), 1);
    assert.equal(measureOcclusion(canvas, { x1: 0, y1: 0, x2: 10, y2: 10 }), 0);
});

test('classifyRenderedTotal separates blank, truncated and mismatched totals', () => {
    assert.equal(classifyRenderedTotal('$59.98', '$59.98'), null);
    assert.equal(classifyRenderedTotal('', '$59.98'), 'total_blank');
    assert.equal(classifyRenderedTotal('$59.9?', '$59.98'), 'total_truncated');
    assert.equal(classifyRenderedTotal('$59.9', '$59.98'), 'total_truncated');
    assert.equal(classifyRenderedTotal('$29.99', '$59.98'), 'total_render_mismatch');
});

test('triage maps results into the existing FailureAnalysisResult schema', () => {
    const [, pass] = both(inputFor('H02_healthy_qty2'));
    assert.equal(toFailureAnalysisResult(pass), null);

    const [, abstain] = both(inputFor('A02_screenshot_corrupt'));
    const abstained = toFailureAnalysisResult(abstain);
    assert.equal(abstained?.failureCategory, 'unknown');
    assert.equal(abstained?.confidenceScore, 0);
    assert.ok(abstained?.evidence.some((e) => e.startsWith('SCREENSHOT_UNAVAILABLE (corrupt)')));

    const [, render] = both(inputFor('V05_quantity_render_mismatch'));
    const triaged = toFailureAnalysisResult(render);
    assert.equal(triaged?.failureCategory, 'app_bug');
    assert.equal(triaged?.likelyOwnership, 'app_team');
    assert.equal(triaged?.analysisSource, 'fallback');
    assert.ok(triaged?.evidence.some((e) => e.startsWith('visual V4_quantity_render')));
    assert.match(triaged?.detailedSummary ?? '', /deterministic Appium\/app assertion decides checkout success/);

    const [, occluded] = both(inputFor('V06_keyboard_covers_checkout'));
    assert.equal(toFailureAnalysisResult(occluded)?.failureCategory, 'interaction_issue');

    const allDefects: DefectClass[] = [
        'checkout_button_occluded', 'error_banner_not_in_tree', 'total_blank', 'total_truncated', 'total_render_mismatch', 'quantity_render_mismatch',
        'tree_error_state', 'tree_quantity_mismatch', 'tree_total_mismatch', 'checkout_button_missing', 'checkout_button_disabled', 'checkout_tap_intercepted'
    ];
    assert.deepEqual(Object.keys(TRIAGE_RULES).sort(), [...allDefects].sort());
});

test('label isolation: analyzer-side modules never import label, scoring or fixture-loading code', () => {
    const dir = path.join(__dirname, '..', 'util', 'ai', 'multimodal');
    const analyzerSide = ['analyzer.ts', 'visualSignals.ts', 'pageSource.ts', 'png.ts', 'canvas.ts', 'layout.ts', 'types.ts', 'visionAdapter.ts'];
    for (const file of analyzerSide) {
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        assert.doesNotMatch(source, /from '\.\/(labelIntegrity|scoring|gate|fixtures|benchmark|report)'/, `${file} must not import scorer-side modules`);
        assert.doesNotMatch(source, /label\.json/, `${file} must not reference label files`);
    }
});

test('no benchmark module reads provider credentials or the environment directly (except the CLI entry)', () => {
    const dir = path.join(__dirname, '..', 'util', 'ai', 'multimodal');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        assert.doesNotMatch(source, /OPENAI|API_KEY|apiKey/i, `${file} must not reference provider credentials`);
        if (file !== 'cli.ts') assert.doesNotMatch(source, /process\.env/, `${file} must take env as a parameter`);
    }
});
