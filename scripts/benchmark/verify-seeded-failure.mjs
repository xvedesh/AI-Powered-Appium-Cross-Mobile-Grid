#!/usr/bin/env node
// Runs each seeded benchmark command and checks that it fails (exit 1) for the reason named in
// test/fixtures/multimodal-benchmark/seeded/<seed>.json. Exits 0 only if every seed fails as
// expected. Used by CI so the seeded commands keep failing for the right reason.
//
// Usage: node scripts/benchmark/verify-seeded-failure.mjs <seed> [<seed> ...]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FIXTURES = path.join('test', 'fixtures', 'multimodal-benchmark');
const seeds = process.argv.slice(2);
if (seeds.length === 0) {
    console.error('usage: verify-seeded-failure.mjs <seed> [<seed> ...]');
    process.exit(2);
}

const env = { ...process.env };
delete env.OPENAI_API_KEY;

let allOk = true;
for (const seed of seeds) {
    const config = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'seeded', `${seed}.json`), 'utf8'));
    const outDir = path.join('reports', `multimodal-benchmark-seeded-${seed}`);
    const resultsFile = path.join(outDir, 'results.json');
    // Remove a previous run's scorecard so a crash can never be judged on stale results.
    fs.rmSync(resultsFile, { force: true });
    const child = spawnSync(
        process.execPath,
        ['-r', 'ts-node/register/transpile-only', 'test/util/ai/multimodal/cli.ts', '--seed', seed, '--out', outDir],
        { env, encoding: 'utf8' }
    );
    const gateRan = !child.error && fs.existsSync(resultsFile) && /\[gate\] FAILED/.test(child.stdout ?? '');
    const results = gateRan ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : { gate: { checks: [] } };
    const check = results.gate.checks.find((c) => c.id === config.expectedGateFailure.check);
    const missingCases = config.expectedGateFailure.cases.filter((caseId) => !check?.cases.includes(caseId));
    const ok = gateRan && child.status === 1 && check && !check.passed && missingCases.length === 0;
    allOk = allOk && Boolean(ok);
    if (!gateRan) {
        console.log(`[seed:${seed}] the seeded run did not complete its gate (crash or spawn error):`);
        if (child.error) console.log(String(child.error));
        process.stdout.write(child.stdout ?? '');
        process.stdout.write(child.stderr ?? '');
    }

    console.log(`[seed:${seed}] ${config.description}`);
    console.log(`[seed:${seed}] exit code: expected 1, actual ${child.status}`);
    console.log(`[seed:${seed}] failing check: expected ${config.expectedGateFailure.check} [${config.expectedGateFailure.cases.join(', ')}], actual ${check ? `${check.id} passed=${check.passed} [${check.cases.join(', ')}]` : 'check not found'}`);
    if (check && !check.passed) {
        console.log(`[seed:${seed}]   gate expected: ${check.expected}`);
        console.log(`[seed:${seed}]   gate actual:   ${check.actual}`);
    }
    const otherFailures = results.gate.checks.filter((c) => !c.passed && c.id !== config.expectedGateFailure.check).map((c) => c.id);
    console.log(`[seed:${seed}] other failing checks: ${otherFailures.join(', ') || 'none'}`);
    console.log(`[seed:${seed}] ${ok ? 'OK: fails for the named reason' : 'NOT OK: did not fail for the named reason'}`);
}

process.exit(allOk ? 0 : 1);
