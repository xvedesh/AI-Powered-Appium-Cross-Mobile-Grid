#!/usr/bin/env node
// Cross-platform offline unit-test runner (Windows cmd.exe and Linux sh).
// - Writes a JUnit report to reports/unit/junit.xml next to the spec output on stdout.
// - Removes OPENAI_API_KEY from the child environment so the offline lane can never reach a
//   paid model, even on a machine where the key happens to be set.
// Usage: node scripts/run-unit-tests.mjs [glob ...]   (default: "test/**/*.test.ts")
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const reportDir = path.join('reports', 'unit');
fs.mkdirSync(reportDir, { recursive: true });

const globs = process.argv.slice(2);
const env = { ...process.env };
delete env.OPENAI_API_KEY;

const result = spawnSync(process.execPath, [
    '-r', 'ts-node/register/transpile-only',
    '--test',
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=junit', `--test-reporter-destination=${path.join(reportDir, 'junit.xml')}`,
    ...(globs.length > 0 ? globs : ['test/**/*.test.ts'])
], { stdio: 'inherit', env });

process.exit(result.status ?? 1);
