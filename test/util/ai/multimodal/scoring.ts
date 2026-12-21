/**
 * Scoring. Compares analyzer results with labels (the analyzer never sees the labels).
 * A case is correct when the verdict matches and, for a fail, the defect class matches too.
 */
import { AnalyzerMode, AnalyzerResult, CaseClass, CaseLabel } from './types';

export type CaseScore = {
    caseId: string;
    class: CaseClass;
    mode: AnalyzerMode;
    expectedVerdict: CaseLabel['expected']['verdict'];
    expectedDefect?: string;
    actualVerdict: AnalyzerResult['verdict'];
    actualDefect?: string;
    abstainReason?: string;
    confidence: number;
    fallback: string | null;
    correct: boolean;
    falsePass: boolean;
    deterministic: 'passed' | 'failed';
    /** Diagnostic verdict disagrees with the deterministic checkout result (abstentions excluded). */
    outcomeDisagreement: boolean;
};

export type ModeMetrics = {
    mode: AnalyzerMode;
    n: number;
    correct: number;
    accuracy: number;
    accuracyWilson95: [number, number];
    abstained: number;
    abstentionRate: number;
    decided: number;
    correctDecided: number;
    selectiveAccuracy: number | null;
    falsePasses: number;
    falsePassCases: string[];
    excludingAbstainExpected: { n: number; correct: number; accuracy: number };
    byClass: Record<string, { n: number; correct: number }>;
};

export const scoreCase = (label: CaseLabel, result: AnalyzerResult): CaseScore => {
    const verdictMatches = result.verdict === label.expected.verdict;
    const defectMatches = label.expected.verdict !== 'fail' || result.defect === label.expected.defect;
    const diagnosticFail = result.verdict === 'fail';
    const deterministicFailed = label.deterministic.checkoutAssertion === 'failed';
    return {
        caseId: label.caseId,
        class: label.class,
        mode: result.mode,
        expectedVerdict: label.expected.verdict,
        expectedDefect: label.expected.defect,
        actualVerdict: result.verdict,
        actualDefect: result.defect,
        abstainReason: result.abstainReason,
        confidence: result.confidence,
        fallback: result.fallback ? `${result.fallback.marker}(${result.fallback.reason})` : null,
        correct: verdictMatches && defectMatches,
        falsePass: result.verdict === 'pass' && label.expected.verdict === 'fail',
        deterministic: label.deterministic.checkoutAssertion,
        outcomeDisagreement: result.verdict !== 'abstain' && diagnosticFail !== deterministicFailed
    };
};

/** Wilson score interval, 95%. */
export const wilson95 = (successes: number, n: number): [number, number] => {
    if (n === 0) return [0, 0];
    const z = 1.959963984540054;
    const p = successes / n;
    const denominator = 1 + (z * z) / n;
    const centre = (p + (z * z) / (2 * n)) / denominator;
    const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
    const round = (value: number): number => Number(value.toFixed(4));
    return [round(Math.max(0, centre - half)), round(Math.min(1, centre + half))];
};

const ratio = (a: number, b: number): number => (b === 0 ? 0 : Number((a / b).toFixed(4)));

export const computeModeMetrics = (mode: AnalyzerMode, scores: CaseScore[]): ModeMetrics => {
    const own = scores.filter((score) => score.mode === mode);
    const correct = own.filter((score) => score.correct).length;
    const abstained = own.filter((score) => score.actualVerdict === 'abstain').length;
    const decided = own.filter((score) => score.actualVerdict !== 'abstain');
    const correctDecided = decided.filter((score) => score.correct).length;
    const falsePassCases = own.filter((score) => score.falsePass).map((score) => score.caseId);
    const definite = own.filter((score) => score.class !== 'abstain_expected');
    const byClass: Record<string, { n: number; correct: number }> = {};
    own.forEach((score) => {
        byClass[score.class] ??= { n: 0, correct: 0 };
        byClass[score.class].n += 1;
        if (score.correct) byClass[score.class].correct += 1;
    });
    return {
        mode,
        n: own.length,
        correct,
        accuracy: ratio(correct, own.length),
        accuracyWilson95: wilson95(correct, own.length),
        abstained,
        abstentionRate: ratio(abstained, own.length),
        decided: decided.length,
        correctDecided,
        selectiveAccuracy: decided.length === 0 ? null : ratio(correctDecided, decided.length),
        falsePasses: falsePassCases.length,
        falsePassCases,
        excludingAbstainExpected: {
            n: definite.length,
            correct: definite.filter((score) => score.correct).length,
            accuracy: ratio(definite.filter((score) => score.correct).length, definite.length)
        },
        byClass
    };
};
