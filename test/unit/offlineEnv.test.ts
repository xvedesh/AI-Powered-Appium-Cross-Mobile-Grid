import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

type OfflineEnvModule = { offlineEnv: (base?: Record<string, string | undefined>) => Record<string, string | undefined>; NO_DOTENV_FILE: string };
const { offlineEnv, NO_DOTENV_FILE } = require('../../scripts/offline-env.cjs') as OfflineEnvModule;

test('offline env removes the model key, disables the post-run model step and points dotenv at a missing file', () => {
    const env = offlineEnv({ OPENAI_API_KEY: 'placeholder', POST_RUN_AI: 'true', KEEP: '1' });
    assert.equal('OPENAI_API_KEY' in env, false);
    assert.equal(env.POST_RUN_AI, 'false');
    assert.equal(env.KEEP, '1');
    assert.equal(env.DOTENV_CONFIG_PATH, NO_DOTENV_FILE);
    assert.equal(fs.existsSync(NO_DOTENV_FILE), false);
});

test('a local .env cannot inject variables into an offline child process (dotenv/config, as wdio.base.conf.ts imports it)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-dotenv-'));
    fs.writeFileSync(path.join(dir, '.env'), 'OFFLINE_DOTENV_PROBE=loaded\n');
    const dotenvConfig = require.resolve('dotenv/config');
    const probe = (env: Record<string, string | undefined>): string =>
        spawnSync(process.execPath, ['-e', `require(${JSON.stringify(dotenvConfig)}); console.log(process.env.OFFLINE_DOTENV_PROBE ?? 'unset')`], {
            cwd: dir,
            env: { ...env, DOTENV_CONFIG_QUIET: 'true' },
            encoding: 'utf8'
        }).stdout.trim();

    const plain = { ...process.env };
    delete plain.DOTENV_CONFIG_PATH;
    assert.equal(probe(plain), 'loaded', 'control: without the override dotenv reads the local .env');
    assert.equal(probe(offlineEnv(plain)), 'unset', 'offline env: the .env is not read');
});
