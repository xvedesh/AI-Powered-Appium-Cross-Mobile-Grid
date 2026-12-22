/**
 * Scoring. Compares analyzer results with labels (the analyzer never sees the labels).
 *
 * A case is correct when the verdict matches and, for a fail, the defect class matches, and, for
 * an abstention, the abstain reason matches. Verdict accuracy (verdict only) is reported next to it.
 *
 * Not applicable: a case whose expected answer is about an input the mode does not read. The only
 * such cases are abstentions for an unusable screenshot, scored n/a for tree_only (which never
 * reads the screenshot) instead of counting as tree_only misses.
 *
 * Information ceiling: cases whose analyzer input is byte-identical in a mode cannot be told apart
 * by any analyzer in that mode. Within each group of identical inputs at most the most common
 * expected answer can be right, so the ceiling is the sum of those maxima. It shows how much of a
 * gap between the modes is built into the case set.
 *
 * These are demo results on a hand-designed set of synthetic cases, not estimates for any
 * population of real screens, so no confidence intervals are reported.
 */
import { AnalyzerMode, CaseClass, CaseLabel, CaseResult } from './types';

export type CaseScore = {
    caseId: string;
    class: CaseClass;
    mode: AnalyzerMode;
    applicable: boolean;
    notApplicableReason?: string;
    expectedVerdict: CaseLabel['expected']['verdict'];
    expectedDefect?: string;
    expectedAbstainReason?: string;
    actualVerdict: CaseResult['verdict'];
    actualDefect?: string;
    abstainReason?: string;
    confidence: number;
    fallback: string | null;
    verdictCorrect: boolean;
    correct: boolean;
    falsePass: boolean;
    deterministic: 'passed' | 'failed';
    /** Diagnostic verdict disagrees with the deterministic checkout result (abstentions excluded). */
    outcomeDisagreement: boolean;
};

export type SharedInputGroup = { cases: string[]; expected: string[]; bestPossible: number };

export type InformationCeiling = {
    /** Most cases any analyzer of this mode could get right, given identical inputs. */
    correct: number;
    n: number;
    /** Groups of two or more cases with byte-identical input in this mode. */
    sharedInputGroups: SharedInputGroup[];
};

export type ModeMetrics = {
    mode: AnalyzerMode;
    /** Applicable cases (all cases minus notApplicable). */
    n: number;
    notApplicable: string[];
    correct: number;
    accuracy: number;
    verdictCorrect: number;
    verdictAccuracy: number;
    ceiling: InformationCeiling;
    abstained: number;
    abstentionRate: number;
    decided: number;
    correctDecided: number;
    selectiveAccuracy: number | null;
    falsePasses: number;
    falsePassCases: string[];
    byClass: Record<string, { n: number; correct: number }>;
};

/** Why a case is not applicable to a mode, or null when it is. */
export const notApplicableReason = (label: CaseLabel, mode: AnalyzerMode): string | null =>
    mode === 'tree_only' && label.expected.verdict === 'abstain' && label.expected.abstainReason === 'screenshot_unavailable'
        ? 'expected answer is about the screenshot, which tree_only does not read'
        : null;

export const expectedKey = (label: CaseLabel): string =>
    `${label.expected.verdict}${label.expected.defect ? `/${label.expected.defect}` : ''}${label.expected.abstainReason ? `/${label.expected.abstainReason}` : ''}`;

export const scoreCase = (label: CaseLabel, result: CaseResult): CaseScore => {
    const verdictCorrect = result.verdict === label.expected.verdict;
    const defectMatches = label.expected.verdict !== 'fail' || result.defect === label.expected.defect;
    const reasonMatches = label.expected.verdict !== 'abstain' || result.abstainReason === label.expected.abstainReason;
    const diagnosticFail = result.verdict === 'fail';
    const deterministicFailed = label.deterministic.checkoutAssertion === 'failed';
    const na = notApplicableReason(label, result.mode);
    return {
        caseId: label.caseId,
        class: label.class,
        mode: result.mode,
        applicable: na === null,
        ...(na ? { notApplicableReason: na } : {}),
        expectedVerdict: label.expected.verdict,
        expectedDefect: label.expected.defect,
        expectedAbstainReason: label.expected.abstainReason,
        actualVerdict: result.verdict,
        actualDefect: result.defect,
        abstainReason: result.abstainReason,
        confidence: result.confidence,
        fallback: result.fallback ? `${result.fallback.marker}(${result.fallback.reason})` : null,
        verdictCorrect,
        correct: verdictCorrect && defectMatches && reasonMatches,
        falsePass: result.verdict === 'pass' && label.expected.verdict === 'fail',
        deterministic: label.deterministic.checkoutAssertion,
        outcomeDisagreement: result.verdict !== 'abstain' && diagnosticFail !== deterministicFailed
    };
};

/**
 * entries: one per applicable case, with a signature of exactly the bytes the mode reads.
 */
export const computeCeiling = (entries: { caseId: string; signature: string; expected: string }[]): InformationCeiling => {
    const groups = new Map<string, { caseId: string; expected: string }[]>();
    entries.forEach((entry) => {
        const group = groups.get(entry.signature) ?? [];
        group.push({ caseId: entry.caseId, expected: entry.expected });
        groups.set(entry.signature, group);
    });
    let correct = 0;
    const sharedInputGroups: SharedInputGroup[] = [];
    for (const group of groups.values()) {
        const counts = new Map<string, number>();
        group.forEach((member) => counts.set(member.expected, (counts.get(member.expected) ?? 0) + 1));
        const best = Math.max(...counts.values());
        correct += best;
        if (group.length > 1) {
            sharedInputGroups.push({ cases: group.map((m) => m.caseId), expected: group.map((m) => m.expected), bestPossible: best });
        }
    }
    return { correct, n: entries.length, sharedInputGroups };
};

const ratio = (a: number, b: number): number => (b === 0 ? 0 : Number((a / b).toFixed(4)));

export const computeModeMetrics = (mode: AnalyzerMode, scores: CaseScore[], ceiling: InformationCeiling): ModeMetrics => {
    const all = scores.filter((score) => score.mode === mode);
    const own = all.filter((score) => score.applicable);
    const correct = own.filter((score) => score.correct).length;
    const verdictCorrect = own.filter((score) => score.verdictCorrect).length;
    const abstained = own.filter((score) => score.actualVerdict === 'abstain').length;
    const decided = own.filter((score) => score.actualVerdict !== 'abstain');
    const correctDecided = decided.filter((score) => score.correct).length;
    const falsePassCases = own.filter((score) => score.falsePass).map((score) => score.caseId);
    const byClass: Record<string, { n: number; correct: number }> = {};
    own.forEach((score) => {
        byClass[score.class] ??= { n: 0, correct: 0 };
        byClass[score.class].n += 1;
        if (score.correct) byClass[score.class].correct += 1;
    });
    return {
        mode,
        n: own.length,
        notApplicable: all.filter((score) => !score.applicable).map((score) => score.caseId),
        correct,
        accuracy: ratio(correct, own.length),
        verdictCorrect,
        verdictAccuracy: ratio(verdictCorrect, own.length),
        ceiling,
        abstained,
        abstentionRate: ratio(abstained, own.length),
        decided: decided.length,
        correctDecided,
        selectiveAccuracy: decided.length === 0 ? null : ratio(correctDecided, decided.length),
        falsePasses: falsePassCases.length,
        falsePassCases,
        byClass
    };
};
