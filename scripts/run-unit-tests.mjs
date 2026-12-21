#!/usr/bin/env node
// Cross-platform offline unit-test runner (Windows cmd.exe and Linux sh).
// - Writes a JUnit report to reports/unit/junit.xml next to the spec output on stdout.
// - Runs the tests in the offline environment from scripts/offline-env.cjs: OPENAI_API_KEY is
//   removed, and dotenv is pointed at a missing file so a local .env cannot restore it.
// Usage: node scripts/run-unit-tests.mjs [glob ...]   (default: "test/**/*.test.ts")
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import offline from './offline-env.cjs';

const reportDir = path.join('reports', 'unit');
fs.mkdirSync(reportDir, { recursive: true });

const globs = process.argv.slice(2);

const result = spawnSync(process.execPath, [
    '-r', 'ts-node/register/transpile-only',
    '--test',
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=junit', `--test-reporter-destination=${path.join(reportDir, 'junit.xml')}`,
    ...(globs.length > 0 ? globs : ['test/**/*.test.ts'])
], { stdio: 'inherit', env: offline.offlineEnv() });

process.exit(result.status ?? 1);
