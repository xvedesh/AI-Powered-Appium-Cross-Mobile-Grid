import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { analyzeCheckpoint, RULE_CONFIDENCE } from '../util/ai/multimodal/analyzer';
import { buildCaseArtifacts } from '../util/ai/multimodal/fixtures';
import { SCENES, SceneSpec } from '../util/ai/multimodal/scenes';
import { toFailureAnalysisResult, TRIAGE_RULES } from '../util/ai/multimodal/triage';
import { AnalyzerOptions, AnalyzerResult, CheckpointInput, DefectClass, RuleId } from '../util/ai/multimodal/types';
import { Canvas, drawText } from '../util/ai/multimodal/canvas';
import { centredTextOrigin, PALETTE, TEXT_SCALE } from '../util/ai/multimodal/layout';
import { clampToCanvas, classifyRenderedTotal, measureOcclusion, OCCLUSION_HIDDEN_AREA } from '../util/ai/multimodal/visualSignals';

const scene = (caseId: string): SceneSpec => {
    const found = SCENES.find((s) => s.caseId === caseId);
    if (!found) throw new Error(`no scene ${caseId}`);
    return found;
};

/** Builds the analyzer input in memory from a scene (same code path as the committed fixtures). */
const inputFor = (caseId: string, patch: Partial<CheckpointInput> = {}): CheckpointInput => {
    const artifacts = buildCaseArtifacts(scene(caseId));
    return { pageSourceXml: artifacts.xml, screenshotPng: artifacts.png, log: artifacts.log, ...patch };
};

const both = (input: CheckpointInput, disabled: RuleId[] = [], options: AnalyzerOptions = {}): [AnalyzerResult, AnalyzerResult] => [
    analyzeCheckpoint(input, 'tree_only', { ...options, disabledRules: new Set(disabled) }),
    analyzeCheckpoint(input, 'tree_screenshot', { ...options, disabledRules: new Set(disabled) })
];

test('healthy checkpoint: both modes pass; only tree_screenshot certifies the screen', () => {
    const [treeOnly, multimodal] = both(inputFor('H02_healthy_qty2'));
    assert.equal(treeOnly.verdict, 'pass');
    assert.equal(treeOnly.confidence, RULE_CONFIDENCE.passTreeOnly);
    assert.deepEqual(treeOnly.evidence.visualSignals, []);
    assert.equal(treeOnly.evidence.stepError, null);
    assert.equal(multimodal.verdict, 'pass');
    assert.equal(multimodal.confidence, RULE_CONFIDENCE.passWithVisualCheck);
    assert.deepEqual(multimodal.evidence.visualSignals.map((s) => s.outcome), ['ok', 'ok', 'ok', 'ok']);
    assert.equal(multimodal.fallback, null);
    assert.ok(multimodal.evidence.xmlNodes.some((n) => n.note === 'checkout button' && n.bounds === '[16,540][344,596]'));
});

test('tree_only never reads the screenshot: garbage bytes do not change its verdict', () => {
    const [treeOnly] = both(inputFor('H02_healthy_qty2', { screenshotPng: Buffer.from('garbage') }));
    assert.equal(treeOnly.verdict, 'pass');
    assert.equal(treeOnly.fallback, null);
});

// [case, defect, rule, step error reported by the deterministic run?]
const visualCases: [string, DefectClass, RuleId, boolean][] = [
    ['V01_overlay_covers_checkout', 'checkout_button_occluded', 'V1_checkout_occlusion', true],
    ['V02_error_banner_not_in_tree', 'error_banner_not_in_tree', 'V2_untracked_error_banner', false],
    ['V03_total_blank', 'total_blank', 'V3_total_render', false],
    ['V04_total_truncated', 'total_truncated', 'V3_total_render', false],
    ['V05_quantity_render_mismatch', 'quantity_render_mismatch', 'V4_quantity_render', false],
    ['V06_keyboard_covers_checkout', 'checkout_button_occluded', 'V1_checkout_occlusion', true],
    ['V07_total_render_mismatch', 'total_render_mismatch', 'V3_total_render', false],
    ['B01_centre_bubble', 'checkout_button_occluded', 'V1_checkout_occlusion', true],
    ['B02_left_half_dialog', 'checkout_button_occluded', 'V1_checkout_occlusion', true],
    ['B03_half_cover_centre_visible', 'checkout_button_occluded', 'V1_checkout_occlusion', false]
];

for (const [caseId, defect, rule, stepFailed] of visualCases) {
    test(`visual-only defect ${caseId}: tree_only cannot name it (${stepFailed ? 'unexplained step failure' : 'pass'}), screenshot rule ${rule} does`, () => {
        const [treeOnly, multimodal] = both(inputFor(caseId));
        assert.equal(treeOnly.verdict, stepFailed ? 'fail' : 'pass');
        assert.equal(treeOnly.defect, stepFailed ? 'unexplained_step_failure' : undefined);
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
    test(`tree-visible defect ${caseId}: both modes fail with ${defect}, ahead of the reported step error`, () => {
        const [treeOnly, multimodal] = both(inputFor(caseId));
        assert.equal(treeOnly.verdict, 'fail');
        assert.equal(treeOnly.defect, defect);
        assert.equal(multimodal.verdict, 'fail');
        assert.equal(multimodal.defect, defect);
        assert.equal(multimodal.confidence, RULE_CONFIDENCE.treeDefect);
        assert.ok(treeOnly.evidence.stepError, 'the step error is kept as evidence');
    });
}

test('step error rule E1: the reported error is classified by the existing fallback classifier, as evidence', () => {
    const [treeOnly, multimodal] = both(inputFor('V01_overlay_covers_checkout'));
    assert.equal(treeOnly.defect, 'unexplained_step_failure');
    assert.equal(treeOnly.confidence, RULE_CONFIDENCE.unexplainedStepFailure);
    assert.deepEqual(treeOnly.evidence.stepError?.existingClassifier, { category: 'synchronization_issue', ownership: 'qa_automation', flaky: true, confidence: 0.78 }); // the existing rule's hand-set constant
    assert.match(treeOnly.summary, /still not displayed after 10000ms/);
    // The pixel rule names the cause; the step error stays attached.
    assert.equal(multimodal.defect, 'checkout_button_occluded');
    assert.equal(multimodal.evidence.stepError?.existingClassifier.category, 'synchronization_issue');

    const [withoutE1] = both(inputFor('V01_overlay_covers_checkout'), ['E1_step_error']);
    assert.equal(withoutE1.verdict, 'pass');

    // A step error with an unusable screenshot is still a failure, not an abstention.
    const [, noShot] = both(inputFor('V01_overlay_covers_checkout', { screenshotPng: null }));
    assert.equal(noShot.verdict, 'fail');
    assert.equal(noShot.defect, 'unexplained_step_failure');
    assert.equal(noShot.fallback?.reason, 'missing');
    assert.match(noShot.summary, /screenshot unavailable: missing/);
});

test('disabled checkout button in the tree is a defect; V1 is not applied to it', () => {
    const disabled = { ...scene('H02_healthy_qty2'), app: { ...scene('H02_healthy_qty2').app, checkout: 'disabled' as const } };
    const artifacts = buildCaseArtifacts(disabled);
    const input = { pageSourceXml: artifacts.xml, screenshotPng: artifacts.png, log: artifacts.log };
    const [treeOnly, multimodal] = both(input);
    assert.equal(treeOnly.defect, 'checkout_button_disabled');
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
        const [treeOnly, multimodal] = both(inputFor(caseId));
        assert.equal(treeOnly.verdict, 'pass', `${caseId} tree_only`);
        assert.equal(multimodal.verdict, 'abstain', `${caseId} tree_screenshot`);
        assert.equal(multimodal.abstainReason, 'screenshot_unavailable');
        assert.equal(multimodal.confidence, 0);
        assert.deepEqual(
            { marker: multimodal.fallback?.marker, reason: multimodal.fallback?.reason, usedMode: multimodal.fallback?.usedMode },
            { marker: 'SCREENSHOT_UNAVAILABLE', reason, usedMode: 'tree_only' }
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
    assert.ok(Number(occlusion?.value) > 0 && Number(occlusion?.value) < OCCLUSION_HIDDEN_AREA);
});

test('V1 follows the labelling guideline at its boundaries: centre covered or >= half the area is hidden', () => {
    const v1 = (caseId: string) => both(inputFor(caseId))[1].evidence.visualSignals.find((s) => s.rule === 'V1_checkout_occlusion');
    // 40x40 bubble on the centre: only about 9% of the area, but the tap point is covered.
    assert.equal(v1('B01_centre_bubble')?.outcome, 'defect');
    assert.ok(Number(v1('B01_centre_bubble')?.value) < 0.1);
    assert.match(String(v1('B01_centre_bubble')?.threshold), /centre covered: yes/);
    // Exactly half, centre visible: hidden by the area clause.
    assert.equal(v1('B03_half_cover_centre_visible')?.value, 0.5);
    assert.equal(v1('B03_half_cover_centre_visible')?.outcome, 'defect');
    // Just under half, centre visible: partially hidden -> abstain.
    assert.ok(Number(v1('B04_just_under_half_cover')?.value) < 0.5);
    const [, b04] = both(inputFor('B04_just_under_half_cover'));
    assert.equal(b04.verdict, 'abstain');
    assert.equal(b04.abstainReason, 'partial_occlusion_ambiguous');
});

test('known limitation L01: an invisible tap interceptor is only seen as an unexplained step failure', () => {
    const [treeOnly, multimodal] = both(inputFor('L01_invisible_tap_interceptor'));
    for (const result of [treeOnly, multimodal]) {
        assert.equal(result.verdict, 'fail');
        assert.equal(result.defect, 'unexplained_step_failure');
        assert.notEqual(result.defect, 'checkout_tap_intercepted');
    }
    assert.equal(multimodal.evidence.visualSignals.find((s) => s.rule === 'V1_checkout_occlusion')?.outcome, 'ok');
});

test('disabling tree rules and the anchor rule changes outcomes (rules are independent)', () => {
    const [treeOnly] = both(inputFor('T01_tree_error_banner'), ['X3_tree_error', 'E1_step_error']);
    assert.equal(treeOnly.verdict, 'pass');
    const [missingWithError] = both(inputFor('T03_checkout_button_missing'), ['X4_checkout_presence']);
    assert.equal(missingWithError.defect, 'unexplained_step_failure');
    const [missing] = both(inputFor('T03_checkout_button_missing'), ['X4_checkout_presence', 'E1_step_error']);
    assert.equal(missing.verdict, 'pass');
    const [qty] = both(inputFor('T02_tree_quantity_mismatch'), ['X5_tree_quantity']);
    assert.equal(qty.defect, 'tree_total_mismatch');
    const [total] = both(inputFor('T04_tree_total_mismatch'), ['X6_tree_total', 'E1_step_error']);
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
    assert.deepEqual(measureOcclusion(canvas, { x1: 20, y1: 20, x2: 30, y2: 30 }), { coveredFraction: 1, centreCovered: true });
    assert.deepEqual(measureOcclusion(canvas, { x1: 0, y1: 0, x2: 10, y2: 10 }), { coveredFraction: 0, centreCovered: false });
});

test('occlusion is measured against the expected button rendering, including its own label', () => {
    const bounds = { x1: 0, y1: 0, x2: 60, y2: 30 };
    const canvas = new Canvas(60, 30, PALETTE.button);
    const origin = centredTextOrigin(bounds, 'GO');
    drawText(canvas, origin.x, origin.y, 'GO', PALETTE.buttonText, { scale: TEXT_SCALE });
    assert.equal(measureOcclusion(canvas, bounds, 'GO').coveredFraction, 0);
    assert.ok(measureOcclusion(canvas, bounds, '').coveredFraction > 0, 'without the label its pixels look covered');

    // Seeded regression: ignoring the label makes every healthy cart look partly covered.
    const [, regressed] = both(inputFor('H02_healthy_qty2'), [], { regressions: new Set(['V1_ignore_button_label']) });
    assert.equal(regressed.verdict, 'abstain');
    assert.equal(regressed.abstainReason, 'partial_occlusion_ambiguous');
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

    const [unexplained, occluded] = both(inputFor('V06_keyboard_covers_checkout'));
    assert.equal(toFailureAnalysisResult(occluded)?.failureCategory, 'interaction_issue');
    const fromStepError = toFailureAnalysisResult(unexplained);
    assert.equal(fromStepError?.failureCategory, 'synchronization_issue', 'unexplained failures take the existing classifier category');
    assert.equal(fromStepError?.likelyOwnership, 'qa_automation');
    assert.equal(fromStepError?.isLikelyFlaky, true);
    assert.ok(fromStepError?.evidence.some((e) => e.startsWith('step error Error: element')));

    const allDefects: DefectClass[] = [
        'checkout_button_occluded', 'error_banner_not_in_tree', 'total_blank', 'total_truncated', 'total_render_mismatch', 'quantity_render_mismatch',
        'tree_error_state', 'tree_quantity_mismatch', 'tree_total_mismatch', 'checkout_button_missing', 'checkout_button_disabled', 'checkout_tap_intercepted',
        'unexplained_step_failure'
    ];
    assert.deepEqual(Object.keys(TRIAGE_RULES).sort(), [...allDefects].sort());
});

test('label isolation: analyzer-side modules never import label, scene, scoring or fixture-loading code', () => {
    const dir = path.join(__dirname, '..', 'util', 'ai', 'multimodal');
    const analyzerSide = ['analyzer.ts', 'visualSignals.ts', 'pageSource.ts', 'png.ts', 'canvas.ts', 'layout.ts', 'types.ts', 'visionAdapter.ts', 'triage.ts'];
    for (const file of analyzerSide) {
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        assert.doesNotMatch(source, /(from|require\()\s*'\.\/(scenes|labelIntegrity|scoring|gate|fixtures|benchmark|report|cli)'/, `${file} must not import scorer-side or scene modules`);
        assert.doesNotMatch(source, /label\.json|SCENES/, `${file} must not reference label files or scene specs`);
        // types.ts also declares the runner-side label and result types, which carry case ids.
        if (file !== 'types.ts') assert.doesNotMatch(source, /caseId/, `${file} must not use case ids`);
    }
    const analyzerSource = fs.readFileSync(path.join(dir, 'analyzer.ts'), 'utf8');
    assert.match(analyzerSource, /from '\.\.\/failureAnalysis\.utils'/, 'the only import outside the folder is the existing classifier');
});

test('no benchmark module reads provider credentials or the environment directly (except the CLI entry)', () => {
    const dir = path.join(__dirname, '..', 'util', 'ai', 'multimodal');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        assert.doesNotMatch(source, /OPENAI|API_KEY|apiKey/i, `${file} must not reference provider credentials`);
        if (file !== 'cli.ts') assert.doesNotMatch(source, /process\.env/, `${file} must take env as a parameter`);
    }
});
