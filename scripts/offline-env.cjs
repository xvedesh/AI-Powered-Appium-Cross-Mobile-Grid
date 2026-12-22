// Environment for every offline runner (unit tests, coverage, mutation probe, seeded benchmark).
// - Removes OPENAI_API_KEY, so nothing offline can reach a paid model even when the key is set.
// - Points dotenv at a file that does not exist. wdio.base.conf.ts imports 'dotenv/config', and
//   the config unit tests load it; without this a local .env could put the key back after it was
//   removed. DOTENV_CONFIG_QUIET silences dotenv's banner.
// - Sets POST_RUN_AI=false so the post-run model step cannot be switched on from the environment.
const path = require('node:path');

const NO_DOTENV_FILE = path.join(__dirname, '..', 'reports', '.offline-no-dotenv', 'does-not-exist.env');

const offlineEnv = (base = process.env) => {
    const env = { ...base };
    delete env.OPENAI_API_KEY;
    env.DOTENV_CONFIG_PATH = NO_DOTENV_FILE;
    env.DOTENV_CONFIG_QUIET = 'true';
    env.POST_RUN_AI = 'false';
    return env;
};

module.exports = { offlineEnv, NO_DOTENV_FILE };
