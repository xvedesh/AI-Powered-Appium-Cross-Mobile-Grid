/**
 * Report writers: console summary, results.json (scorecard), a self-contained index.html and
 * Allure 2 result files (one result per case and mode, with the screenshot, page source and
 * evidence attached).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BenchmarkRun } from './benchmark';
import { FILES } from './fixtures';
import { decodePng } from './png';
import { CaseScore } from './scoring';
import { toFailureAnalysisResult } from './triage';
import { AnalyzerMode, AnalyzerResult } from './types';

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

const verdictText = (verdict: string, detail?: string): string => (detail ? `${verdict}(${detail})` : verdict);

const resultOf = (run: BenchmarkRun, caseId: string, mode: AnalyzerMode): AnalyzerResult =>
    run.results.find((r) => r.caseId === caseId && r.mode === mode) as AnalyzerResult;

const scoreOf = (run: BenchmarkRun, caseId: string, mode: AnalyzerMode): CaseScore =>
    run.scores.find((s) => s.caseId === caseId && s.mode === mode) as CaseScore;

const shortVerdict = (s: CaseScore): string => verdictText(s.actualVerdict, s.actualDefect ?? s.abstainReason);

// ---------------------------------------------------------------------------------------------
// Console
// ---------------------------------------------------------------------------------------------

export const formatConsoleSummary = (run: BenchmarkRun): string => {
    const lines: string[] = [];
    const { dataset, metrics, gate } = run;
    lines.push(`[benchmark] dataset ${dataset.id} v${dataset.version}, labels v${dataset.labelVersion}: ${dataset.cases} cases (synthetic fixtures, ${run.provenance.run} run, no device)`);
    lines.push(`[benchmark] screenshot modality: ${run.provenance.screenshotModality}`);
    lines.push(`[benchmark] vision-LLM adapter: ${run.provenance.visionLlm}`);
    if (run.seed) {
        lines.push(`[benchmark] SEEDED RUN "${run.seed.seed}": ${run.seed.description}`);
    }
    lines.push(`[benchmark] fixture determinism: ${run.determinism.mismatches.length === 0 ? `${run.determinism.checked}/${run.determinism.checked} cases regenerate identically` : `${run.determinism.mismatches.length} mismatches`}`);
    lines.push(`[benchmark] label integrity: ${run.labelIssues.length === 0 ? `${dataset.cases}/${dataset.cases} labels consistent with app state and fixtures` : `${run.labelIssues.length} issue(s)`}`);
    lines.push('');
    lines.push(`${'case'.padEnd(37)}${'class'.padEnd(21)}${'expected'.padEnd(34)}${'xml_only'.padEnd(36)}xml_screenshot`);
    for (const c of run.cases) {
        const xo = scoreOf(run, c.caseId, 'xml_only');
        const xs = scoreOf(run, c.caseId, 'xml_screenshot');
        const mark = (s: CaseScore): string => `${s.correct ? 'ok ' : 'XX '}${shortVerdict(s)}`;
        const fallback = xs.fallback ? ` [${xs.fallback}]` : '';
        lines.push(
            `${c.caseId.padEnd(37)}${c.label.class.padEnd(21)}${verdictText(c.label.expected.verdict, c.label.expected.defect).padEnd(34)}${mark(xo).padEnd(36)}${mark(xs)}${fallback}`
        );
    }
    lines.push('');
    lines.push('mode            n   correct  accuracy  95% CI (Wilson)    abstained  selective acc.  false passes');
    for (const mode of ['xml_only', 'xml_screenshot'] as AnalyzerMode[]) {
        const m = metrics[mode];
        const ci = `[${pct(m.accuracyWilson95[0])}, ${pct(m.accuracyWilson95[1])}]`;
        lines.push(
            `${mode.padEnd(16)}${String(m.n).padEnd(4)}${String(m.correct).padEnd(9)}${pct(m.accuracy).padEnd(10)}${ci.padEnd(19)}${`${m.abstained} (${pct(m.abstentionRate)})`.padEnd(11)}${(m.selectiveAccuracy === null ? 'n/a' : pct(m.selectiveAccuracy)).padEnd(16)}${m.falsePasses}${m.falsePassCases.length ? ` [${m.falsePassCases.join(', ')}]` : ''}`
        );
    }
    lines.push(
        `excluding abstain-labelled cases: xml_only ${metrics.xml_only.excludingAbstainExpected.correct}/${metrics.xml_only.excludingAbstainExpected.n}, xml_screenshot ${metrics.xml_screenshot.excludingAbstainExpected.correct}/${metrics.xml_screenshot.excludingAbstainExpected.n}`
    );
    lines.push('');
    for (const c of run.cases.filter((x) => x.label.knownOutcomeMismatch)) {
        lines.push(
            `[benchmark] known outcome mismatch ${c.caseId}: deterministic checkout=${c.label.deterministic.checkoutAssertion}, xml_only=${shortVerdict(scoreOf(run, c.caseId, 'xml_only'))}, xml_screenshot=${shortVerdict(scoreOf(run, c.caseId, 'xml_screenshot'))}. The deterministic result decides checkout success; the finding goes to triage.`
        );
    }
    lines.push(`[benchmark] diagnostic vs deterministic disagreements (xml_screenshot): ${run.outcomeDisagreements.map((d) => `${d.caseId}(det=${d.deterministic}, diag=${d.xmlScreenshot})`).join(', ') || 'none'}`);
    const fallbacks = run.scores.filter((s) => s.mode === 'xml_screenshot' && s.fallback).map((s) => `${s.caseId} ${s.fallback}`);
    lines.push(`[benchmark] fallback markers: ${fallbacks.join('; ') || 'none'}`);
    lines.push('');
    for (const check of gate.checks) {
        lines.push(`[gate] ${check.passed ? 'PASS' : 'FAIL'} ${check.id}${check.passed ? '' : `\n        expected: ${check.expected}\n        actual:   ${check.actual}`}`);
    }
    const failed = gate.checks.filter((check) => !check.passed);
    lines.push(
        gate.passed
            ? `[gate] PASSED ${gate.checks.length}/${gate.checks.length} checks (gate v${gate.version})`
            : `[gate] FAILED ${failed.length}/${gate.checks.length} checks: ${failed.map((check) => `${check.id}${check.cases.length ? ` [${check.cases.join(', ')}]` : ''}`).join('; ')}`
    );
    return lines.join('\n');
};

// ---------------------------------------------------------------------------------------------
// JSON scorecard
// ---------------------------------------------------------------------------------------------

export const buildScorecard = (run: BenchmarkRun) => ({
    schema: 'multimodal-checkpoint-benchmark/v1',
    dataset: run.dataset,
    seed: run.seed ? { seed: run.seed.seed, description: run.seed.description, disabledRules: run.seed.disabledRules, labelOverrides: run.seed.labelOverrides } : null,
    provenance: run.provenance,
    decisionRule: 'Diagnostic only. The deterministic Appium/app result decides checkout success.',
    gate: run.gate,
    metrics: run.metrics,
    outcomeDisagreements: run.outcomeDisagreements,
    skippedLanes: run.skippedLanes,
    limitations: run.limitations,
    fixtureDeterminism: run.determinism,
    labelIssues: run.labelIssues,
    cases: run.cases.map((c) => ({
        caseId: c.caseId,
        title: c.manifest.title,
        class: c.label.class,
        labelSource: c.labelSource,
        expected: c.label.expected,
        deterministic: c.label.deterministic,
        knownOutcomeMismatch: c.label.knownOutcomeMismatch ?? null,
        knownLimitation: c.label.knownLimitation ?? null,
        inputs: {
            screenshot: c.manifest.files.screenshot ? `cases/${c.caseId}/${FILES.screenshot}` : null,
            pageSource: c.manifest.files.pageSource ? `cases/${c.caseId}/${FILES.pageSource}` : null,
            log: `cases/${c.caseId}/${FILES.log}`
        },
        modes: Object.fromEntries(
            (['xml_only', 'xml_screenshot'] as AnalyzerMode[]).map((mode) => {
                const result = resultOf(run, c.caseId, mode);
                const score = scoreOf(run, c.caseId, mode);
                return [
                    mode,
                    {
                        verdict: result.verdict,
                        defect: result.defect ?? null,
                        abstainReason: result.abstainReason ?? null,
                        confidence: result.confidence,
                        fallback: result.fallback,
                        correct: score.correct,
                        falsePass: score.falsePass,
                        rulesFired: result.rulesFired,
                        summary: result.summary,
                        evidence: result.evidence,
                        triage: toFailureAnalysisResult(result)
                    }
                ];
            })
        )
    }))
});

// ---------------------------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------------------------

const escapeHtml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const thumbnail = (png: Buffer | null): string => {
    if (!png) return '<span class="muted">no screenshot</span>';
    try {
        decodePng(png);
    } catch (error) {
        return `<span class="bad">corrupt: ${escapeHtml((error as Error).message)}</span>`;
    }
    return `<img alt="synthetic screenshot" width="90" src="data:image/png;base64,${png.toString('base64')}">`;
};

export const renderHtml = (run: BenchmarkRun): string => {
    const status = (ok: boolean): string => `<span class="${ok ? 'ok' : 'bad'}">${ok ? 'PASS' : 'FAIL'}</span>`;
    const metricsRows = (['xml_only', 'xml_screenshot'] as AnalyzerMode[])
        .map((mode) => {
            const m = run.metrics[mode];
            return `<tr><td>${mode}</td><td>${m.n}</td><td>${m.correct}</td><td>${pct(m.accuracy)}</td><td>[${pct(m.accuracyWilson95[0])}, ${pct(m.accuracyWilson95[1])}]</td><td>${m.abstained} (${pct(m.abstentionRate)})</td><td>${m.selectiveAccuracy === null ? 'n/a' : pct(m.selectiveAccuracy)}</td><td>${m.falsePasses}${m.falsePassCases.length ? ` (${m.falsePassCases.join(', ')})` : ''}</td><td>${m.excludingAbstainExpected.correct}/${m.excludingAbstainExpected.n}</td></tr>`;
        })
        .join('');
    const classes = [...new Set(run.cases.map((c) => c.label.class))];
    const classRows = classes
        .map((cls) => `<tr><td>${cls}</td>${(['xml_only', 'xml_screenshot'] as AnalyzerMode[]).map((mode) => {
            const entry = run.metrics[mode].byClass[cls];
            return `<td>${entry.correct}/${entry.n}</td>`;
        }).join('')}</tr>`)
        .join('');
    const gateRows = run.gate.checks
        .map((check) => `<tr><td>${status(check.passed)}</td><td><code>${check.id}</code><br><span class="muted">${escapeHtml(check.description)}</span></td><td>${escapeHtml(check.expected)}</td><td>${escapeHtml(check.actual)}</td></tr>`)
        .join('');
    const caseRows = run.cases
        .map((c) => {
            const cell = (mode: AnalyzerMode): string => {
                const s = scoreOf(run, c.caseId, mode);
                const r = resultOf(run, c.caseId, mode);
                const signals = r.evidence.visualSignals.map((v) => `${v.rule}: ${v.signal}=${escapeHtml(String(v.value))} (${v.outcome})`).join('<br>');
                const fallback = r.fallback ? `<div class="warn">${r.fallback.marker} (${r.fallback.reason}): ${escapeHtml(r.fallback.detail)}</div>` : '';
                return `<td class="${s.correct ? 'okcell' : 'badcell'}"><b>${escapeHtml(shortVerdict(s))}</b> <span class="muted">conf ${r.confidence}</span>${fallback}<details><summary>evidence</summary><div>${escapeHtml(r.summary)}</div><div class="muted">${r.evidence.logChecks.map(escapeHtml).join('<br>')}</div><div>${signals}</div></details></td>`;
            };
            const xml = c.input.pageSourceXml ? `<details><summary>page source</summary><pre>${escapeHtml(c.input.pageSourceXml)}</pre></details>` : '<span class="muted">no page source</span>';
            const flags = [c.label.knownOutcomeMismatch ? '<div class="warn">known outcome mismatch</div>' : '', c.label.knownLimitation ? '<div class="warn">known limitation</div>' : ''].join('');
            return `<tr><td>${thumbnail(c.input.screenshotPng)}</td><td><code>${c.caseId}</code><br>${escapeHtml(c.manifest.title)}<br><span class="muted">${c.label.class}</span>${flags}<div class="muted">user sees: ${escapeHtml(c.label.appState.whatTheUserSees)}</div>${xml}</td><td>${escapeHtml(verdictText(c.label.expected.verdict, c.label.expected.defect))}</td><td>${c.label.deterministic.checkoutAssertion}</td>${cell('xml_only')}${cell('xml_screenshot')}</tr>`;
        })
        .join('');
    const disagreements = run.outcomeDisagreements
        .map((d) => `<tr><td><code>${d.caseId}</code></td><td>${d.deterministic}</td><td>${escapeHtml(d.xmlOnly)}</td><td>${escapeHtml(d.xmlScreenshot)}</td><td>${escapeHtml(d.note)}</td></tr>`)
        .join('');

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Multimodal checkpoint benchmark - ${run.dataset.id} v${run.dataset.version}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:24px;color:#1f2328;max-width:1400px}
table{border-collapse:collapse;margin:8px 0 24px;width:100%}th,td{border:1px solid #d0d7de;padding:6px 8px;vertical-align:top;text-align:left;font-size:13px}
th{background:#f6f8fa}.ok{color:#1a7f37;font-weight:600}.bad{color:#cf222e;font-weight:600}.warn{color:#9a6700}.muted{color:#656d76}
.okcell{background:#f0fff4}.badcell{background:#fff0f0}pre{max-height:240px;overflow:auto;font-size:11px;background:#f6f8fa;padding:6px}
.banner{border-left:4px solid #0969da;background:#ddf4ff;padding:8px 12px;margin:12px 0}
</style></head><body>
<h1>Multimodal checkpoint benchmark</h1>
<div class="banner"><b>Diagnostic only.</b> The deterministic Appium/app result decides checkout success. This report compares two analyzer modes on the same synthetic, hand-labelled cases.</div>
<p>Dataset <code>${run.dataset.id}</code> v${run.dataset.version}, labels v${run.dataset.labelVersion}, n=${run.dataset.cases}. ${run.seed ? `<b class="bad">Seeded run "${escapeHtml(run.seed.seed)}": ${escapeHtml(run.seed.description)}</b>` : 'Clean run.'}</p>
<ul>${Object.entries(run.provenance).map(([key, value]) => `<li><b>${key}</b>: ${escapeHtml(value)}</li>`).join('')}</ul>
<h2>Gate: ${status(run.gate.passed)} <span class="muted">(gate v${run.gate.version})</span></h2>
<table><tr><th></th><th>check</th><th>expected</th><th>actual</th></tr>${gateRows}</table>
<h2>Accuracy and abstention by mode</h2>
<table><tr><th>mode</th><th>n</th><th>correct</th><th>accuracy</th><th>95% CI (Wilson)</th><th>abstained</th><th>selective accuracy</th><th>false passes</th><th>excl. abstain-labelled</th></tr>${metricsRows}</table>
<table><tr><th>case class</th><th>xml_only</th><th>xml_screenshot</th></tr>${classRows}</table>
<h2>Diagnostic vs deterministic outcome</h2>
<table><tr><th>case</th><th>deterministic checkout</th><th>xml_only</th><th>xml_screenshot</th><th>note</th></tr>${disagreements || '<tr><td colspan="5">none</td></tr>'}</table>
<h2>Cases</h2>
<table><tr><th>screenshot</th><th>case</th><th>expected</th><th>deterministic</th><th>xml_only</th><th>xml_screenshot</th></tr>${caseRows}</table>
<h2>Limitations</h2><ul>${run.limitations.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
<h2>Skipped lanes</h2><ul>${run.skippedLanes.map((l) => `<li><b>${escapeHtml(l.lane)}</b>: ${escapeHtml(l.status)}</li>`).join('')}</ul>
</body></html>
`;
};

// ---------------------------------------------------------------------------------------------
// Allure 2 results
// ---------------------------------------------------------------------------------------------

const stableUuid = (seed: string): string => {
    const hex = crypto.createHash('sha1').update(seed).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

/** Removes only files this writer produces, so a mistyped output path cannot wipe anything else. */
const clearAllureOutput = (allureDir: string): void => {
    if (!fs.existsSync(allureDir)) return;
    for (const name of fs.readdirSync(allureDir)) {
        if (/-(result\.json|attachment\.(png|xml|json))$/.test(name) || name === 'environment.properties') {
            fs.rmSync(path.join(allureDir, name), { force: true });
        }
    }
};

export const writeAllureResults = (run: BenchmarkRun, allureDir: string, startedAt: number): number => {
    clearAllureOutput(allureDir);
    fs.mkdirSync(allureDir, { recursive: true });
    let written = 0;
    const seedTag = run.seed ? `seeded:${run.seed.seed}` : 'clean';

    for (const c of run.cases) {
        const shared: { name: string; source: string; type: string }[] = [];
        const attach = (name: string, extension: string, type: string, body: Buffer | string): void => {
            const source = `${stableUuid(`${seedTag}:${c.caseId}:${name}`)}-attachment.${extension}`;
            fs.writeFileSync(path.join(allureDir, source), body);
            shared.push({ name, source, type });
        };
        if (c.input.screenshotPng) attach('screenshot (synthetic)', 'png', 'image/png', c.input.screenshotPng);
        if (c.input.pageSourceXml) attach('page source', 'xml', 'application/xml', c.input.pageSourceXml);
        attach('checkpoint log', 'json', 'application/json', JSON.stringify(c.input.log, null, 2));
        attach('label (scorer only)', 'json', 'application/json', JSON.stringify(c.label, null, 2));

        for (const mode of ['xml_only', 'xml_screenshot'] as AnalyzerMode[]) {
            const result = resultOf(run, c.caseId, mode);
            const score = scoreOf(run, c.caseId, mode);
            const uuid = stableUuid(`${seedTag}:${c.caseId}:${mode}`);
            const evidenceSource = `${uuid}-attachment.json`;
            fs.writeFileSync(path.join(allureDir, evidenceSource), JSON.stringify({ result, triage: toFailureAnalysisResult(result) }, null, 2));
            const expected = verdictText(c.label.expected.verdict, c.label.expected.defect);
            const actual = shortVerdict(score);
            const body = {
                uuid,
                historyId: crypto.createHash('md5').update(`${c.caseId}:${mode}`).digest('hex'),
                name: `${c.caseId} [${mode}]`,
                fullName: `multimodal-benchmark.${mode}.${c.caseId}`,
                status: score.correct ? 'passed' : 'failed',
                statusDetails: {
                    message: `${score.correct ? 'correct' : 'incorrect'}: expected ${expected}, actual ${actual}${result.fallback ? `; ${result.fallback.marker}(${result.fallback.reason})` : ''}`,
                    trace: result.summary,
                    known: Boolean(c.label.knownLimitation)
                },
                stage: 'finished',
                start: startedAt,
                stop: startedAt + 1,
                description: `${c.manifest.title}. Diagnostic only; the deterministic Appium/app result (${c.label.deterministic.checkoutAssertion}) decides checkout success.`,
                labels: [
                    { name: 'parentSuite', value: 'Multimodal checkpoint benchmark (synthetic, offline)' },
                    { name: 'suite', value: mode },
                    { name: 'subSuite', value: c.label.class },
                    { name: 'feature', value: c.label.class },
                    { name: 'tag', value: 'synthetic' },
                    { name: 'tag', value: seedTag },
                    { name: 'framework', value: 'multimodal-benchmark' }
                ],
                parameters: [
                    { name: 'mode', value: mode },
                    { name: 'expected', value: expected },
                    { name: 'deterministic checkout', value: c.label.deterministic.checkoutAssertion },
                    { name: 'confidence', value: String(result.confidence) }
                ],
                attachments: [...shared, { name: `evidence (${mode})`, source: evidenceSource, type: 'application/json' }],
                steps: []
            };
            fs.writeFileSync(path.join(allureDir, `${uuid}-result.json`), JSON.stringify(body, null, 2));
            written += 1;
        }
    }

    const gateUuid = stableUuid(`${seedTag}:gate`);
    fs.writeFileSync(
        path.join(allureDir, `${gateUuid}-result.json`),
        JSON.stringify(
            {
                uuid: gateUuid,
                historyId: crypto.createHash('md5').update('gate').digest('hex'),
                name: 'benchmark quality gate',
                fullName: 'multimodal-benchmark.gate',
                status: run.gate.passed ? 'passed' : 'failed',
                statusDetails: { message: run.gate.checks.filter((check) => !check.passed).map((check) => `${check.id}: expected ${check.expected}, actual ${check.actual}`).join('\n') || 'all checks passed' },
                stage: 'finished',
                start: startedAt,
                stop: startedAt + 1,
                labels: [
                    { name: 'parentSuite', value: 'Multimodal checkpoint benchmark (synthetic, offline)' },
                    { name: 'suite', value: 'gate' },
                    { name: 'tag', value: seedTag }
                ],
                steps: run.gate.checks.map((check) => ({
                    name: `${check.id}: ${check.passed ? 'PASS' : 'FAIL'} (expected ${check.expected}; actual ${check.actual})`,
                    status: check.passed ? 'passed' : 'failed',
                    stage: 'finished',
                    start: startedAt,
                    stop: startedAt + 1
                }))
            },
            null,
            2
        )
    );
    written += 1;

    fs.writeFileSync(
        path.join(allureDir, 'environment.properties'),
        [
            `dataset=${run.dataset.id} v${run.dataset.version}`,
            `labels=v${run.dataset.labelVersion}`,
            `run=${run.provenance.run}`,
            `data=synthetic fixtures`,
            `screenshot.modality=deterministic visual-signal extractor (not a model)`,
            `vision.llm=not run`,
            `device=none`,
            `seed=${run.seed ? run.seed.seed : 'none'}`
        ].join('\n')
    );
    return written;
};

export type WrittenReport = { dir: string; json: string; html: string; summary: string };

export const writeReports = (run: BenchmarkRun, outDir: string, consoleSummary: string): WrittenReport => {
    fs.mkdirSync(outDir, { recursive: true });
    const json = path.join(outDir, 'results.json');
    const html = path.join(outDir, 'index.html');
    const summary = path.join(outDir, 'summary.txt');
    fs.writeFileSync(json, `${JSON.stringify(buildScorecard(run), null, 2)}\n`);
    fs.writeFileSync(html, renderHtml(run));
    fs.writeFileSync(summary, `${consoleSummary}\n`);
    return { dir: outDir, json, html, summary };
};
