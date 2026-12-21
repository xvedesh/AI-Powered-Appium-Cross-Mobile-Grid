#!/usr/bin/env node
// Groups the c8 json-summary report into separate coverage lanes so that
// different denominators are never mixed. Device code (specs, page objects,
// WDIO hooks, ContextCollector, live AI provider code) is not instrumented by
// the offline lane and is reported as "unmeasured" in docs/quality/coverage-audit.md.
//
// Usage: node scripts/coverage-lanes.mjs [coverage/unit/coverage-summary.json] [--out file.json]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : undefined;
const summaryPath = args.find((arg, index) => !arg.startsWith('--') && index !== outIndex + 1)
    ?? path.join('coverage', 'unit', 'coverage-summary.json');

export const LANES = [
    {
        id: 'analyzer',
        label: 'Failure-analysis rule engine (existing analyzer)',
        match: (file) => /test\/util\/ai\/(failureAnalysis\.utils|failureSignalExtractor|failureAnalysis\.prompt)\.ts$/.test(file)
    },
    {
        id: 'config',
        label: 'Runtime config, capability and selector resolution, pure test helpers',
        match: (file) => /test\/config\//.test(file) || /test\/pageobjects\/pageVariant\.ts$/.test(file) || /test\/util\/pollUntil\.ts$/.test(file)
    },
    {
        id: 'benchmark',
        label: 'Offline multimodal benchmark (Task 2)',
        match: (file) => /test\/util\/ai\/multimodal\//.test(file)
    }
];

// Derived views over a lane (not separate lanes: their files are already counted above).
// config_excl_constants drops test/config/constants.ts, which is mostly selector/data literals
// whose lines count as "covered" as soon as the module is imported.
export const DERIVED = [
    { id: 'config_excl_constants', from: 'config', label: 'config lane without test/config/constants.ts (data literals)', exclude: (file) => /test\/config\/constants\.ts$/.test(file) }
];

const normalize = (file) => file.replace(/\\/g, '/');

const emptyTotals = () => ({ lines: { total: 0, covered: 0 }, branches: { total: 0, covered: 0 }, functions: { total: 0, covered: 0 }, statements: { total: 0, covered: 0 } });
const pct = (covered, total) => (total === 0 ? null : Number(((covered / total) * 100).toFixed(2)));

const main = () => {
    if (!fs.existsSync(summaryPath)) {
        console.error(`coverage summary not found: ${summaryPath}`);
        process.exit(2);
    }
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    const cwd = normalize(process.cwd());
    const lanes = LANES.map((lane) => ({ id: lane.id, label: lane.label, files: [], totals: emptyTotals() }));
    const derived = DERIVED.map((view) => ({ id: view.id, label: view.label, from: view.from, files: [], totals: emptyTotals() }));

    for (const [rawFile, metrics] of Object.entries(summary)) {
        if (rawFile === 'total') continue;
        const file = normalize(rawFile).replace(`${cwd}/`, '');
        const laneIndex = LANES.findIndex((lane) => lane.match(file));
        if (laneIndex < 0) continue;
        const lane = lanes[laneIndex];
        lane.files.push({
            file,
            lines: `${metrics.lines.covered}/${metrics.lines.total}`,
            branches: `${metrics.branches.covered}/${metrics.branches.total}`
        });
        for (const key of ['lines', 'branches', 'functions', 'statements']) {
            lane.totals[key].total += metrics[key].total;
            lane.totals[key].covered += metrics[key].covered;
        }
        DERIVED.forEach((view, index) => {
            if (view.from !== lane.id || view.exclude(file)) return;
            derived[index].files.push(file);
            for (const key of ['lines', 'branches', 'functions', 'statements']) {
                derived[index].totals[key].total += metrics[key].total;
                derived[index].totals[key].covered += metrics[key].covered;
            }
        });
    }

    const view = (lane) => ({
        lines: { ...lane.totals.lines, pct: pct(lane.totals.lines.covered, lane.totals.lines.total) },
        branches: { ...lane.totals.branches, pct: pct(lane.totals.branches.covered, lane.totals.branches.total) },
        functions: { ...lane.totals.functions, pct: pct(lane.totals.functions.covered, lane.totals.functions.total) }
    });
    const result = {
        tool: 'c8 (V8 coverage, istanbul json-summary)',
        source: normalize(summaryPath),
        threshold: 'none: coverage is reported, not enforced (no c8 check-coverage)',
        lanes: lanes.map((lane) => ({
            id: lane.id,
            label: lane.label,
            fileCount: lane.files.length,
            ...view(lane),
            files: lane.files.sort((a, b) => a.file.localeCompare(b.file))
        })),
        derived: derived.map((d) => ({ id: d.id, label: d.label, from: d.from, fileCount: d.files.length, ...view(d) })),
        unmeasured: 'Device code (test/specs, page objects except pageVariant.ts, ContextCollector, WDIO hooks) and live-provider code (AIService, FailureAnalysisAgent, postRunAIAnalyzer) are not executed by the offline lane.'
    };

    const describe = (entry) => ({
        lines: entry.lines.pct === null ? 'n/a' : `${entry.lines.pct}% (${entry.lines.covered}/${entry.lines.total})`,
        branches: entry.branches.pct === null ? 'n/a' : `${entry.branches.pct}% (${entry.branches.covered}/${entry.branches.total})`
    });
    for (const lane of result.lanes) {
        const { lines, branches } = describe(lane);
        console.log(`[coverage] lane=${lane.id.padEnd(9)} files=${String(lane.fileCount).padStart(2)} lines=${lines} branches=${branches}`);
    }
    for (const entry of result.derived) {
        const { lines, branches } = describe(entry);
        console.log(`[coverage] view=${entry.id} files=${String(entry.fileCount).padStart(2)} lines=${lines} branches=${branches}`);
    }
    console.log(`[coverage] threshold: ${result.threshold}`);

    if (outFile) {
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
        console.log(`[coverage] lane summary written to ${normalize(outFile)}`);
    }
};

main();
