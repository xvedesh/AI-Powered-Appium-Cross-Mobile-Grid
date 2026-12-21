#!/usr/bin/env node
// Lists the WDIO/Appium E2E test declarations without a device by loading the spec files with
// `mocha --dry-run`. Mocha's dry run neither runs hooks nor test bodies; it marks every test as
// "passed", so this output is a DECLARATION INVENTORY ONLY and is labelled NOT EXECUTED.
// It proves the specs load and are discoverable; it is not test evidence.
// Usage: node scripts/list-e2e-specs.mjs [platform]   (default android-native; only affects titles)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { offlineEnv } = require('./offline-env.cjs');
const platform = process.argv[2] ?? 'android-native';
const mochaBin = require.resolve('mocha/bin/mocha.js');
// Offline environment: no OPENAI_API_KEY, dotenv pointed at a missing file, POST_RUN_AI=false.
const env = { ...offlineEnv(), PLATFORM: platform };

const run = spawnSync(process.execPath, [
    mochaBin, '--dry-run', '--require', 'ts-node/register/transpile-only', '--extension', 'ts',
    '--reporter', 'json', 'test/specs/*.spec.ts'
], { env, encoding: 'utf-8' });

if (run.status !== 0) {
    process.stderr.write(run.stderr ?? '');
    console.error(`[e2e-inventory] spec loading failed (exit ${run.status})`);
    process.exit(run.status ?? 1);
}

const report = JSON.parse(run.stdout);
const tests = report.tests.map((t) => ({ file: path.relative(process.cwd(), t.file).replace(/\\/g, '/'), title: t.fullTitle }));
const files = [...new Set(tests.map((t) => t.file))];
console.log(`[e2e-inventory] platform=${platform} declared=${tests.length} tests in ${files.length} spec files (mocha --dry-run; NOT EXECUTED - no device)`);
for (const t of tests) console.log(`[e2e-inventory]   ${t.file} :: ${t.title}`);

fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync(path.join('reports', 'e2e-inventory.json'), `${JSON.stringify({ platform, executed: false, note: 'mocha --dry-run declaration listing; not executed on any device', declared: tests.length, specFiles: files.length, tests }, null, 2)}\n`);
