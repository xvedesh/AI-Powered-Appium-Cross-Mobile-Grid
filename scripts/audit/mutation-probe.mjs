#!/usr/bin/env node
// Audit helper: applies one hand-written *targeted mutant* at a time to the analyzer sources, runs
// a unit test glob, and records whether the tests caught it. This is not a mutation-testing tool:
// the 14 mutants were chosen by hand to probe specific decisions (see docs/quality/coverage-audit.md).
//
// Outcomes:
//   killed    the test run finished and reported at least one failing test
//   survived  the test run finished with every test passing
//   error     the run timed out, was killed by a signal, or exited non-zero without a failing
//             test (for example a crash or a syntax error). Errors are not counted as killed.
// The mutated file is restored after each mutant, on error, and on Ctrl+C / SIGTERM.
//
// Usage: node scripts/audit/mutation-probe.mjs --root <repo dir> --tests "<glob>" [--out file.json]
// Tests run in the offline environment (scripts/offline-env.cjs); nothing here calls a model.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import offline from '../offline-env.cjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
};
const root = path.resolve(option('--root', process.cwd()));
const testGlob = option('--tests', 'test/**/*.test.ts');
const outFile = option('--out');

const UTILS = 'test/util/ai/failureAnalysis.utils.ts';
const EXTRACTOR = 'test/util/ai/failureSignalExtractor.ts';

// Each mutant lists alternative `find` strings so it applies to both the baseline and the
// repaired source; the first one present is replaced. A mutant whose strings are all absent is
// reported as not-applicable (M13 and M14 only exist on the repaired source).
const MUTATIONS = [
    { id: 'M01', file: UTILS, description: 'timeout result no longer flagged flaky', find: ["            0.78,\n            { isLikelyFlaky: true }"], replace: "            0.78,\n            { isLikelyFlaky: false }" },
    { id: 'M02', file: UTILS, description: 'confidence no longer clamped to [0,1]', find: ['return Math.min(1, Math.max(0, Number(numeric.toFixed(2))));'], replace: 'return Number(numeric.toFixed(2));' },
    { id: 'M03', file: UTILS, description: 'unknown model category passed through unvalidated', find: ["        ? (parsed.failureCategory as FailureCategory)\n        : 'unknown';"], replace: "        ? (parsed.failureCategory as FailureCategory)\n        : (parsed.failureCategory as FailureCategory);" },
    { id: 'M04', file: UTILS, description: 'environment failures attributed to qa_automation instead of infra', find: ["            'infra',\n            0.8,"], replace: "            'qa_automation',\n            0.8," },
    { id: 'M05', file: UTILS, description: 'interaction rule removed', find: ['/not clickable|click intercepted|another element would receive the click|element click intercepted|method is not implemented.*execute\\/sync/'], replace: '/$^/' },
    { id: 'M06', file: UTILS, description: 'framework rule removed', find: ['/typeerror|referenceerror|cannot read properties|undefined is not a function|framework|page object|selector builder|method is not implemented/'], replace: '/$^/' },
    { id: 'M07', file: UTILS, description: 'parsed model output labelled as fallback', find: ["        isLikelyProductBug: Boolean(parsed.isLikelyProductBug),\n        analysisSource: 'ai'"], replace: "        isLikelyProductBug: Boolean(parsed.isLikelyProductBug),\n        analysisSource: 'fallback'" },
    { id: 'M08', file: EXTRACTOR, description: 'malformed-locator-text hint disabled', find: ["if (isMalformedLocatorText(suspiciousLocatorText)) {", "if (suspiciousLocatorText && suspiciousLocatorText.includes('yell.,k')) {"], replace: 'if (false) {' },
    { id: 'M09', file: EXTRACTOR, description: 'locator-text mismatch hint disabled', find: ['if (expectedProductName && suspiciousLocatorText && suspiciousLocatorText !== expectedProductName) {'], replace: 'if (false) {' },
    { id: 'M10', file: UTILS, description: 'data-issue rule removed', find: ['/invalid credentials|duplicate|already exists|not seeded|account|test data|\\b404\\b/', '/invalid credentials|duplicate|already exists|not seeded|account|test data|404/'], replace: '/$^/' },
    { id: 'M11', file: UTILS, description: 'backend app bugs attributed to app_team', find: ["/backend|api/.test(haystack) ? 'backend_team' : 'app_team'"], replace: "'app_team'" },
    { id: 'M12', file: UTILS, description: 'no-such-element confidence lowered to 0.5', find: ["            'qa_automation',\n            0.82\n"], replace: "            'qa_automation',\n            0.5\n" },
    { id: 'M13', file: UTILS, description: 'native context always treated as a context issue (baseline bug reintroduced)', find: ['        input.stackTrace\n    ]'], replace: "        input.stackTrace,\n        input.execution?.currentContext\n    ]" },
    { id: 'M14', file: UTILS, description: 'raw page-source XML searched by keyword rules (baseline bug reintroduced)', find: ['        input.stackTrace\n    ]'], replace: "        input.stackTrace,\n        input.xmlSource\n    ]" }
];

const readNormalized = (file) => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');

const TEST_TIMEOUT_MS = 180000;

const runTests = () => {
    const result = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '--test', testGlob], {
        cwd: root,
        env: offline.offlineEnv(),
        encoding: 'utf-8',
        timeout: TEST_TIMEOUT_MS
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    const failed = Number(output.match(/^ℹ fail (\d+)/m)?.[1] ?? NaN);
    const total = Number(output.match(/^ℹ tests (\d+)/m)?.[1] ?? NaN);
    const timedOut = result.error?.code === 'ETIMEDOUT' || result.signal !== null;
    return { status: result.status, signal: result.signal, timedOut, failed, total, spawnError: result.error ? String(result.error) : null };
};

/** killed only when the run completed and reported failing tests; anything else is not a kill. */
const classify = (run) => {
    if (run.timedOut || run.spawnError) return { outcome: 'error', detail: run.timedOut ? `timed out or killed (signal ${run.signal ?? 'none'})` : run.spawnError };
    if (run.status === 0 && run.failed === 0) return { outcome: 'survived' };
    if (run.status !== 0 && run.failed > 0) return { outcome: 'killed' };
    return { outcome: 'error', detail: `exit ${run.status} with ${Number.isNaN(run.failed) ? 'no test summary' : `${run.failed} failing test(s)`}` };
};

// Restore the file being mutated if the probe is interrupted.
let pendingRestore = null;
const restorePending = () => {
    if (pendingRestore) {
        fs.writeFileSync(pendingRestore.filePath, pendingRestore.original);
        pendingRestore = null;
    }
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        restorePending();
        console.error(`[mutation] interrupted by ${signal}; mutated file restored`);
        process.exit(130);
    });
}
process.on('exit', restorePending);

const sanity = runTests();
if (classify(sanity).outcome !== 'survived') {
    console.error(`[mutation] unmutated suite is not green (exit ${sanity.status}, failed ${sanity.failed}); aborting`);
    process.exit(2);
}
console.log(`[mutation] root=${path.basename(root)} tests="${testGlob}" unmutated: ${sanity.total} tests, 0 failed`);

const results = [];
for (const mutation of MUTATIONS) {
    const filePath = path.join(root, mutation.file);
    const original = fs.readFileSync(filePath, 'utf-8');
    const normalized = readNormalized(filePath);
    const find = mutation.find.find((candidate) => normalized.includes(candidate));
    if (!find) {
        results.push({ id: mutation.id, description: mutation.description, outcome: 'not-applicable' });
        console.log(`[mutation] ${mutation.id} not-applicable  ${mutation.description}`);
        continue;
    }
    pendingRestore = { filePath, original };
    try {
        fs.writeFileSync(filePath, normalized.replace(find, mutation.replace));
        const run = runTests();
        const { outcome, detail } = classify(run);
        results.push({ id: mutation.id, description: mutation.description, outcome, failedTests: Number.isNaN(run.failed) ? null : run.failed, ...(detail ? { detail } : {}) });
        const suffix = outcome === 'killed' ? ` (${run.failed} failing test(s))` : outcome === 'error' ? ` (${detail})` : '';
        console.log(`[mutation] ${mutation.id} ${outcome.padEnd(14)} ${mutation.description}${suffix}`);
    } finally {
        restorePending();
    }
}

const applicable = results.filter((r) => r.outcome !== 'not-applicable');
const killed = applicable.filter((r) => r.outcome === 'killed').length;
const errors = applicable.filter((r) => r.outcome === 'error').length;
console.log(`[mutation] killed ${killed}/${applicable.length} applicable targeted mutants (survived ${applicable.length - killed - errors}, errors ${errors})`);

if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, `${JSON.stringify({ root: path.basename(root), testGlob, kind: 'hand-written targeted mutants', unmutatedTests: sanity.total, killed, errors, applicable: applicable.length, results }, null, 2)}\n`);
}
