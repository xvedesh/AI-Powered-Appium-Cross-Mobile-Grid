/**
 * Benchmark orchestration: load -> verify fixtures -> check labels -> analyze both modes on the
 * same inputs -> score -> gate. Pure apart from reading fixture files; reports are written by
 * report.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeCheckpoint } from './analyzer';
import { DEFAULT_FIXTURE_ROOT, DeterminismReport, loadCases, LoadedCase, verifyFixtures } from './fixtures';
import { evaluateGate, GateResult } from './gate';
import { checkLabel, LABEL_VERSION, LabelIssue } from './labelIntegrity';
import { DATASET_ID, DATASET_VERSION } from './scenes';
import { CaseScore, computeModeMetrics, ModeMetrics, scoreCase } from './scoring';
import { AnalyzerMode, AnalyzerResult, RuleId } from './types';
import { VISION_NOT_RUN_STATUS } from './visionAdapter';

export const MODES: readonly AnalyzerMode[] = ['xml_only', 'xml_screenshot'];

export type SeedConfig = {
    seed: string;
    description: string;
    disabledRules: RuleId[];
    /** caseId -> label file path relative to the fixture root */
    labelOverrides: Record<string, string>;
    expectedGateFailure: { check: string; cases: string[] };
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
    xmlOnly: string;
    xmlScreenshot: string;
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
    results: AnalyzerResult[];
    scores: CaseScore[];
    metrics: Record<AnalyzerMode, ModeMetrics>;
    outcomeDisagreements: OutcomeDisagreement[];
    gate: GateResult;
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

    const determinism = verifyFixtures(fixtureRoot);
    const cases = loadCases(fixtureRoot, overrides);
    const labelIssues = cases.flatMap((c) => checkLabel(c.label, c.input.log, c.manifest));

    const results: AnalyzerResult[] = [];
    const scores: CaseScore[] = [];
    for (const loaded of cases) {
        for (const mode of MODES) {
            // Only the input goes in; the label stays on the scorer side.
            const result = analyzeCheckpoint(loaded.input, mode, { disabledRules });
            results.push(result);
            scores.push(scoreCase(loaded.label, result));
        }
    }

    const metrics = { xml_only: computeModeMetrics('xml_only', scores), xml_screenshot: computeModeMetrics('xml_screenshot', scores) };

    const scoreOf = (caseId: string, mode: AnalyzerMode): CaseScore => scores.find((s) => s.caseId === caseId && s.mode === mode) as CaseScore;
    const verdictText = (s: CaseScore): string => `${s.actualVerdict}${s.actualDefect ? `/${s.actualDefect}` : ''}`;
    const outcomeDisagreements: OutcomeDisagreement[] = cases
        .filter((c) => scoreOf(c.caseId, 'xml_screenshot').outcomeDisagreement)
        .map((c) => ({
            caseId: c.caseId,
            deterministic: c.label.deterministic.checkoutAssertion,
            xmlOnly: verdictText(scoreOf(c.caseId, 'xml_only')),
            xmlScreenshot: verdictText(scoreOf(c.caseId, 'xml_screenshot')),
            known: Boolean(c.label.knownOutcomeMismatch || c.label.knownLimitation),
            note: c.label.knownOutcomeMismatch ?? c.label.knownLimitation ?? 'checkout result stands; the diagnostic finding goes to triage'
        }));

    const gate = evaluateGate({ cases, determinism, labelIssues, scores, metrics });

    return {
        dataset: { id: DATASET_ID, version: DATASET_VERSION, labelVersion: LABEL_VERSION, fixtureRoot: fixtureRoot.replace(/\\/g, '/'), cases: cases.length },
        seed,
        provenance: {
            run: describeRun(env),
            data: 'synthetic fixtures: generated screenshots and page sources, hand-authored labels',
            xmlModality: 'deterministic rules over the page source and checkpoint log',
            screenshotModality: 'deterministic visual-signal extractor (pixel colours and synthetic 5x7 font reading); not a vision model',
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
        skippedLanes: [
            { lane: 'vision-LLM adapter', status: VISION_NOT_RUN_STATUS },
            { lane: 'live Appium baseline + demo regression (android-native, ios-native)', status: 'blocked - no emulator, simulator or device on this host' }
        ],
        limitations: [
            'The visual extractor relies on the synthetic layout contract (known colours, positions and font). It does not generalise to real device screenshots.',
            `n=${cases.length} synthetic cases built to probe specific failure modes. The accuracy gap reflects this case mix, not field performance; the 95% intervals are wide.`,
            'L01_invisible_tap_interceptor is missed by both modes: a transparent window is neither in the tree nor in the pixels.',
            'Confidence values are fixed per rule and are not calibrated probabilities.',
            'Deterministic outcomes are labelled stand-ins, not device runs.'
        ]
    };
};
