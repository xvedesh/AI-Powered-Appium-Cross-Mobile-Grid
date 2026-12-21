#!/usr/bin/env node
// Audit helper: applies one hand-written mutation at a time to the analyzer sources, runs a unit
// test glob, and records whether the tests caught it ("killed") or not ("survived"). Every file
// is restored after each mutation, also on error. Used to check that the tests assert behavior
// rather than merely execute code (see docs/quality/coverage-audit.md).
//
// Usage: node scripts/audit/mutation-probe.mjs --root <repo dir> --tests "<glob>" [--out file.json]
// OPENAI_API_KEY is removed from the child environment; nothing here calls a model.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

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

// Each mutation lists alternative `find` strings so it applies to both the baseline and the
// repaired source; the first one present is replaced.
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
    { id: 'M13', file: UTILS, description: 'native context always treated as a context issue (baseline bug reintroduced)', find: ['        input.stackTrace\n    ]'], replace: "        input.stackTrace,\n        input.execution?.currentContext\n    ]", appliesTo: 'after' },
    { id: 'M14', file: UTILS, description: 'raw page-source XML searched by keyword rules (baseline bug reintroduced)', find: ['        input.stackTrace\n    ]'], replace: "        input.stackTrace,\n        input.xmlSource\n    ]", appliesTo: 'after' }
];

const readNormalized = (file) => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');

const runTests = () => {
    const env = { ...process.env };
    delete env.OPENAI_API_KEY;
    const result = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '--test', testGlob], {
        cwd: root,
        env,
        encoding: 'utf-8',
        timeout: 120000
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    const failed = output.match(/^ℹ fail (\d+)/m)?.[1];
    const total = output.match(/^ℹ tests (\d+)/m)?.[1];
    return { status: result.status, failed: Number(failed ?? NaN), total: Number(total ?? NaN) };
};

const sanity = runTests();
if (sanity.status !== 0) {
    console.error(`[mutation] unmutated suite is not green (exit ${sanity.status}); aborting`);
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
    try {
        fs.writeFileSync(filePath, normalized.replace(find, mutation.replace));
        const run = runTests();
        const outcome = run.status === 0 ? 'survived' : 'killed';
        results.push({ id: mutation.id, description: mutation.description, outcome, failedTests: run.failed });
        console.log(`[mutation] ${mutation.id} ${outcome.padEnd(14)} ${mutation.description}${outcome === 'killed' ? ` (${run.failed} failing test(s))` : ''}`);
    } finally {
        fs.writeFileSync(filePath, original);
    }
}

const applicable = results.filter((r) => r.outcome !== 'not-applicable');
const killed = applicable.filter((r) => r.outcome === 'killed').length;
console.log(`[mutation] killed ${killed}/${applicable.length} applicable mutations`);

if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, `${JSON.stringify({ root: path.basename(root), testGlob, unmutatedTests: sanity.total, killed, applicable: applicable.length, results }, null, 2)}\n`);
}
