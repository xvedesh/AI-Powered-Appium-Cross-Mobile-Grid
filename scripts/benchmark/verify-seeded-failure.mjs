#!/usr/bin/env node
// Runs each seeded benchmark command and checks that it fails for exactly the reason named in
// test/fixtures/multimodal-benchmark/seeded/<seed>.json:
//   - the run completes its gate and exits 1
//   - the set of failing gate checks equals expectedGateFailure.checks exactly (no extra, none missing)
//   - each failing check names exactly the expected cases
// Exits 0 only if every seed fails as expected. Used by CI so the seeded commands keep failing
// for the right reason. The comparison is re-implemented here instead of trusting the CLI.
//
// Usage: node scripts/benchmark/verify-seeded-failure.mjs <seed> [<seed> ...]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import offline from '../offline-env.cjs';

const FIXTURES = path.join('test', 'fixtures', 'multimodal-benchmark');
const seeds = process.argv.slice(2);
if (seeds.length === 0) {
    console.error('usage: verify-seeded-failure.mjs <seed> [<seed> ...]');
    process.exit(2);
}

const sorted = (list) => [...list].sort();

const compare = (expectedChecks, gateChecks) => {
    const expected = new Map(expectedChecks.map((c) => [c.id, sorted(c.cases)]));
    const failing = gateChecks.filter((c) => !c.passed);
    const ids = [...new Set([...expected.keys(), ...failing.map((c) => c.id)])];
    let matches = failing.length > 0;
    const lines = ids.map((id) => {
        const want = expected.get(id);
        const got = failing.find((c) => c.id === id);
        const gotCases = got ? sorted(got.cases) : null;
        const verdict =
            want && gotCases && want.join(',') === gotCases.join(',')
                ? 'match'
                : want && !gotCases
                    ? 'MISSING (expected to fail, passed)'
                    : !want && gotCases
                        ? 'UNEXPECTED (failed, not in the seed expectation)'
                        : 'CASES DIFFER';
        if (verdict !== 'match') matches = false;
        return `${id}: expected ${want ? `fail [${want.join(', ')}]` : 'pass'}, actual ${gotCases ? `fail [${gotCases.join(', ')}]` : 'pass'} -> ${verdict}`;
    });
    return { matches, lines };
};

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
        { env: offline.offlineEnv(), encoding: 'utf8' }
    );
    const gateRan = !child.error && fs.existsSync(resultsFile) && /\[gate\] FAILED/.test(child.stdout ?? '');
    const results = gateRan ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : { gate: { checks: [] } };
    const comparison = compare(config.expectedGateFailure.checks, results.gate.checks);
    const ok = gateRan && child.status === 1 && comparison.matches;
    allOk = allOk && ok;
    if (!gateRan) {
        console.log(`[seed:${seed}] the seeded run did not complete its gate (crash or spawn error):`);
        if (child.error) console.log(String(child.error));
        process.stdout.write(child.stdout ?? '');
        process.stdout.write(child.stderr ?? '');
    }

    console.log(`[seed:${seed}] ${config.description}`);
    console.log(`[seed:${seed}] exit code: expected 1, actual ${child.status}`);
    for (const line of comparison.lines) console.log(`[seed:${seed}]   ${line}`);
    console.log(`[seed:${seed}] ${ok ? 'OK: fails for exactly the named reasons' : 'NOT OK: the failing checks or their cases differ from the seed expectation'}`);
}

process.exit(allOk ? 0 : 1);
