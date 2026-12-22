import { ENV_DATA as stageData } from './envs/stage';
import { ENV_DATA as qaData } from './envs/qa';

const environments = {
    stage: stageData,
    qa: qaData
};

export type EnvironmentName = keyof typeof environments;

const aliases: Record<string, EnvironmentName> = {
    test: 'qa',
    dev: 'qa',
    development: 'qa',
    prod: 'stage',
    production: 'stage'
};

export type ResolvedEnvironment = {
    requested: string;
    name: EnvironmentName;
    fellBack: boolean;
};

/**
 * Pure resolution of TEST_ENV / NODE_ENV to a known environment. Unknown names fall back to qa
 * (spec loading must not crash), and the fallback is reported so callers can warn.
 */
export const resolveTestEnvironment = (requestedInput?: string): ResolvedEnvironment => {
    const requested = (requestedInput ?? 'qa').toLowerCase();
    const candidate = (aliases[requested] ?? requested) as EnvironmentName;
    const known = candidate in environments;

    return {
        requested,
        name: known ? candidate : 'qa',
        fellBack: !known
    };
};

// Prefer TEST_ENV, keep NODE_ENV fallback for backward compatibility.
const resolved = resolveTestEnvironment(process.env.TEST_ENV ?? process.env.NODE_ENV);

// Do not crash spec loading for unknown env names; fallback to qa.
if (resolved.fellBack) {
    console.warn(`>>> [WARN]: Unknown TEST_ENV/NODE_ENV="${resolved.requested}". Falling back to "qa".`);
}

export const ENV = environments[resolved.name];

if (ENV.apiToken === 'PUT_TOKEN_HERE') {
    console.warn(`>>> [WARN]: ${ENV.envName} API token is placeholder. Set TEST_ENV-specific token or API_TOKEN.`);
}
