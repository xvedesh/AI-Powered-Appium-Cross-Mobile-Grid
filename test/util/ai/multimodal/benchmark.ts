/**
 * Benchmark orchestration: load -> verify fixtures -> check labels -> analyze both modes on the
 * same inputs -> score -> gate. Pure apart from reading fixture files; reports are written by
 * report.ts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeCheckpoint } from './analyzer';
import { DEFAULT_FIXTURE_ROOT, DeterminismReport, loadCases, LoadedCase, verifyFixtures } from './fixtures';
import { evaluateGate, GateResult } from './gate';
import { checkLabel, LABEL_VERSION, LabelIssue } from './labelIntegrity';
import { DATASET_ID, DATASET_VERSION } from './scenes';
import { CaseScore, computeCeiling, computeModeMetrics, expectedKey, ModeMetrics, scoreCase } from './scoring';
import { AnalyzerMode, CaseResult, CheckpointInput, RuleId, SeededRegression } from './types';
import { VISION_NOT_RUN_STATUS } from './visionAdapter';

export const MODES: readonly AnalyzerMode[] = ['tree_only', 'tree_screenshot'];

export type ExpectedGateCheck = { id: string; cases: string[] };

export type SeedConfig = {
    seed: string;
    description: string;
    disabledRules: RuleId[];
    regressions?: SeededRegression[];
    /** caseId -> label file path relative to the fixture root */
    labelOverrides: Record<string, string>;
    /** The exact set of failing gate checks, each with its exact set of cases. */
    expectedGateFailure: { checks: ExpectedGateCheck[] };
};

/**
 * Basenames of every project module the analyzer loads, transitively, read from Node's module
 * cache after the analyzer was required. G2 fails if any of them is a label, scene or scoring
 * module.
 */
export const analyzerModuleGraph = (): string[] => {
    const root = require.cache[require.resolve('./analyzer')];
    if (!root) return [];
    const seen = new Set<string>();
    const walk = (mod: NodeJS.Module): void => {
        if (seen.has(mod.filename) || mod.filename.includes(`${path.sep}node_modules${path.sep}`)) return;
        seen.add(mod.filename);
        mod.children.forEach(walk);
    };
    walk(root);
    return [...seen].map((file) => path.basename(file).replace(/\.[cm]?[jt]s$/, '')).sort();
};

const sha = (value: Buffer | string | null): string => (value === null ? 'none' : crypto.createHash('sha256').update(value).digest('hex'));

/** Exactly the bytes a mode reads: tree_only never reads the screenshot. */
export const inputSignature = (input: CheckpointInput, mode: AnalyzerMode): string =>
    [sha(input.pageSourceXml), sha(JSON.stringify(input.log)), mode === 'tree_screenshot' ? sha(input.screenshotPng) : 'not-read'].join(':');

export type SeedComparison = { matches: boolean; lines: string[] };

/**
 * A seeded run fails "for the named reason" only if the failing gate checks are exactly the
 * expected ones and each names exactly the expected cases. Extra failing checks, missing ones or
 * different case lists are all reported and make the comparison fail.
 */
export const compareSeedExpectation = (seed: SeedConfig, gate: GateResult): SeedComparison => {
    const expected = new Map(seed.expectedGateFailure.checks.map((check) => [check.id, [...check.cases].sort()]));
    const failing = gate.checks.filter((check) => !check.passed);
    const lines: string[] = [];
    let matches = failing.length > 0;
    const ids = [...new Set([...expected.keys(), ...failing.map((check) => check.id)])];
    for (const id of ids) {
        const want = expected.get(id);
        const got = failing.find((check) => check.id === id);
        const gotCases = got ? [...got.cases].sort() : null;
        let verdict: string;
        if (want && gotCases && want.join(',') === gotCases.join(',')) verdict = 'match';
        else if (want && !gotCases) verdict = 'MISSING (expected to fail, passed)';
        else if (!want && gotCases) verdict = 'UNEXPECTED (failed, not in the seed expectation)';
        else verdict = 'CASES DIFFER';
        if (verdict !== 'match') matches = false;
        lines.push(`${id}: expected ${want ? `fail [${want.join(', ')}]` : 'pass'}, actual ${gotCases ? `fail [${gotCases.join(', ')}]` : 'pass'} -> ${verdict}`);
    }
    return { matches, lines };
};

export const loadSeed = (fixtureRoot: string, seed: string): SeedConfig => {
    const file = path.join(fixtureRoot, 'seeded', `${seed}.json`);
    if (!fs.existsSync(file)) {
        throw new Error(`Unknown seed "${seed}": ${file.replace(/\\/g, '/')} does not exist`);
    }
    return JSON.parse(fs.readFileSync(file, 'utf8')) as SeedConfig;
};

export type OutcomeDisagreement = {
    caseId: string;
    deterministic: 'passed' | 'failed';
    treeOnly: string;
    treeScreenshot: string;
    known: boolean;
    note: string;
};

export type BenchmarkRun = {
    dataset: { id: string; version: string; labelVersion: number; fixtureRoot: string; cases: number };
    seed: SeedConfig | null;
    provenance: Record<string, string>;
    determinism: DeterminismReport;
    labelIssues: LabelIssue[];
    cases: LoadedCase[];
    results: CaseResult[];
    scores: CaseScore[];
    metrics: Record<AnalyzerMode, ModeMetrics>;
    outcomeDisagreements: OutcomeDisagreement[];
    gate: GateResult;
    /** Project modules the analyzer loads (input to G2). */
    analyzerModules: string[];
    skippedLanes: { lane: string; status: string }[];
    limitations: string[];
};

export const describeRun = (env: Record<string, string | undefined>): string =>
    env.GITHUB_ACTIONS === 'true' ? 'remote CI (GitHub Actions)' : 'local';

export const runBenchmark = (options: { fixtureRoot?: string; seed?: SeedConfig | null; env?: Record<string, string | undefined> } = {}): BenchmarkRun => {
    const fixtureRoot = options.fixtureRoot ?? DEFAULT_FIXTURE_ROOT;
    const seed = options.seed ?? null;
    const env = options.env ?? {};
    const overrides = Object.fromEntries(Object.entries(seed?.labelOverrides ?? {}).map(([caseId, file]) => [caseId, path.join(fixtureRoot, file)]));
    const disabledRules = new Set<RuleId>(seed?.disabledRules ?? []);
    const regressions = new Set<SeededRegression>(seed?.regressions ?? []);

    const determinism = verifyFixtures(fixtureRoot);
    const cases = loadCases(fixtureRoot, overrides);
    const labelIssues = cases.flatMap((c) => checkLabel(c.label, c.input.log, c.manifest));

    const results: CaseResult[] = [];
    const scores: CaseScore[] = [];
    for (const loaded of cases) {
        for (const mode of MODES) {
            // Only the input goes in (no case id, no label); the case id is attached afterwards.
            const result: CaseResult = { caseId: loaded.caseId, ...analyzeCheckpoint(loaded.input, mode, { disabledRules, regressions }) };
            results.push(result);
            scores.push(scoreCase(loaded.label, result));
        }
    }

    const ceilingFor = (mode: AnalyzerMode) =>
        computeCeiling(
            cases
                .filter((c) => scores.find((s) => s.caseId === c.caseId && s.mode === mode)?.applicable)
                .map((c) => ({ caseId: c.caseId, signature: inputSignature(c.input, mode), expected: expectedKey(c.label) }))
        );
    const metrics = {
        tree_only: computeModeMetrics('tree_only', scores, ceilingFor('tree_only')),
        tree_screenshot: computeModeMetrics('tree_screenshot', scores, ceilingFor('tree_screenshot'))
    };

    const scoreOf = (caseId: string, mode: AnalyzerMode): CaseScore => scores.find((s) => s.caseId === caseId && s.mode === mode) as CaseScore;
    const verdictText = (s: CaseScore): string => `${s.actualVerdict}${s.actualDefect ? `/${s.actualDefect}` : ''}`;
    const outcomeDisagreements: OutcomeDisagreement[] = cases
        .filter((c) => scoreOf(c.caseId, 'tree_screenshot').outcomeDisagreement)
        .map((c) => ({
            caseId: c.caseId,
            deterministic: c.label.deterministic.checkoutAssertion,
            treeOnly: verdictText(scoreOf(c.caseId, 'tree_only')),
            treeScreenshot: verdictText(scoreOf(c.caseId, 'tree_screenshot')),
            known: Boolean(c.label.knownOutcomeMismatch || c.label.knownLimitation),
            note: c.label.knownOutcomeMismatch ?? c.label.knownLimitation ?? 'checkout result stands; the diagnostic finding goes to triage'
        }));

    const analyzerModules = analyzerModuleGraph();
    const gate = evaluateGate({ cases, determinism, labelIssues, scores, metrics, analyzerModules });

    return {
        dataset: { id: DATASET_ID, version: DATASET_VERSION, labelVersion: LABEL_VERSION, fixtureRoot: fixtureRoot.replace(/\\/g, '/'), cases: cases.length },
        seed,
        provenance: {
            run: describeRun(env),
            data: 'synthetic fixtures: generated screenshots and page sources, hand-authored labels; demo results on a hand-designed case set',
            treeModality: 'deterministic rules over the page source and the checkpoint log (expected values and the reported step error)',
            screenshotModality: 'deterministic visual-signal extractor (pixel colours and synthetic 5x7 font reading); not a vision model',
            existingAnalyzer: 'the repository FailureAnalysisAgent already sends the screenshot and error/stack to an LLM; it is not evaluated here. Its rule-based fallback classifier is reused on the step error',
            integration: 'offline only; analyzeCheckpoint is not wired into the WDIO hooks or postRunAIAnalyzer',
            visionLlm: VISION_NOT_RUN_STATUS,
            device: 'none; no Appium session',
            deterministicOutcome: 'labelled synthetic stand-in; on a device the deterministic Appium/app assertion decides checkout success'
        },
        determinism,
        labelIssues,
        cases,
        results,
        scores,
        metrics,
        outcomeDisagreements,
        gate,
        analyzerModules,
        skippedLanes: [
            { lane: 'vision-LLM adapter', status: VISION_NOT_RUN_STATUS },
            { lane: 'live Appium baseline + demo regression (android-native, ios-native)', status: 'blocked - no emulator, simulator or device on this host' }
        ],
        limitations: [
            'The visual extractor relies on the synthetic layout contract (known colours, positions and font). It does not generalise to real device screenshots.',
            `n=${cases.length} hand-designed synthetic cases built to probe specific failure modes. These are demo results, not estimates for real screens. Many cases share byte-identical tree input, so tree_only cannot exceed its information ceiling (${metrics.tree_only.ceiling.correct}/${metrics.tree_only.ceiling.n}); most of the gap between the modes is built into the case mix.`,
            'Boundary cases B01-B04 were added after review and rule V1 was then aligned with the labelling guideline, so they are not held-out evidence.',
            'L01_invisible_tap_interceptor: a transparent window is neither in the tree nor in the pixels. Both modes only report an unexplained step failure from the step error.',
            'Step errors are synthetic. On Android native, UiAutomator2 taps by coordinates, so an overlay causes no "click intercepted" error; the modelled failure is the next wait timing out. Not device-verified.',
            'Confidence values are fixed per rule and are not calibrated probabilities.',
            'Deterministic outcomes are labelled stand-ins, not device runs.'
        ]
    };
};
