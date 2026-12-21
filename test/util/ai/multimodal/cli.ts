/**
 * Command line entry for the offline multimodal benchmark. No device, no network, no model.
 *
 *   npm run benchmark                     clean run; exit 0 when the gate passes
 *   npm run benchmark:seeded              seeded regression (visual rule removed); exits 1
 *   npm run benchmark:seeded:mislabel     seeded mislabelled case; exits 1
 *   npm run benchmark:fixtures            regenerate screenshots/page sources/logs (not labels)
 *
 * Options: --seed <name>  --fixtures <dir>  --out <dir>  --allure <dir>  --no-allure  --generate
 */
import path from 'node:path';
import { loadSeed, runBenchmark, SeedConfig } from './benchmark';
import { DEFAULT_FIXTURE_ROOT, writeFixtures } from './fixtures';
import { formatConsoleSummary, writeAllureResults, writeReports } from './report';
import { resolveVisionAdapterConfig, VisionAdapterConfigError } from './visionAdapter';

type CliOptions = { seed?: string; fixtures: string; out?: string; allure?: string; noAllure: boolean; generate: boolean };

export const parseArgs = (argv: string[]): CliOptions => {
    const options: CliOptions = { fixtures: DEFAULT_FIXTURE_ROOT, noAllure: false, generate: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const value = (): string => {
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) throw new Error(`${arg} needs a value`);
            i += 1;
            return next;
        };
        if (arg === '--seed') options.seed = value();
        else if (arg === '--fixtures') options.fixtures = value();
        else if (arg === '--out') options.out = value();
        else if (arg === '--allure') options.allure = value();
        else if (arg === '--no-allure') options.noAllure = true;
        else if (arg === '--generate') options.generate = true;
        else throw new Error(`Unknown option ${arg}`);
    }
    return options;
};

const posix = (value: string): string => value.split(path.sep).join('/');

export const main = (argv: string[], env: Record<string, string | undefined>): number => {
    let options: CliOptions;
    try {
        options = parseArgs(argv);
    } catch (error) {
        console.error(`[benchmark] ${(error as Error).message}`);
        return 2;
    }

    if (options.generate) {
        const manifest = writeFixtures(options.fixtures);
        console.log(`[fixtures] wrote ${manifest.cases.length} cases to ${posix(options.fixtures)} (labels untouched)`);
        return 0;
    }

    try {
        const vision = resolveVisionAdapterConfig(env);
        if (vision.enabled) {
            console.log(`[benchmark] vision-LLM adapter requested (${vision.provider}/${vision.model}); ${vision.status}. Continuing with deterministic modes only.`);
        }
    } catch (error) {
        if (error instanceof VisionAdapterConfigError) {
            console.error(`[benchmark] ${error.message}`);
            return 2;
        }
        throw error;
    }

    let seed: SeedConfig | null = null;
    if (options.seed) {
        try {
            seed = loadSeed(options.fixtures, options.seed);
        } catch (error) {
            console.error(`[benchmark] ${(error as Error).message}`);
            return 2;
        }
    }

    const startedAt = Date.now();
    const run = runBenchmark({ fixtureRoot: options.fixtures, seed, env });
    const suffix = seed ? `-seeded-${seed.seed}` : '';
    const outDir = options.out ?? path.join('reports', `multimodal-benchmark${suffix}`);
    const allureDir = options.allure ?? path.join('allure-results', `multimodal-benchmark${suffix}`);

    const summary = formatConsoleSummary(run);
    console.log(summary);
    const written = writeReports(run, outDir, summary);
    console.log(`[report] ${posix(written.html)} | ${posix(written.json)} | ${posix(written.summary)}`);
    if (!options.noAllure) {
        const count = writeAllureResults(run, allureDir, startedAt);
        console.log(`[report] allure results: ${posix(allureDir)} (${count} results). View: npx allure generate ${posix(allureDir)} -o allure-report/multimodal-benchmark${suffix} --clean`);
    }
    if (seed) {
        const failedCheck = run.gate.checks.find((check) => check.id === seed?.expectedGateFailure.check);
        console.log(
            `[seed] expected gate failure: ${seed.expectedGateFailure.check} [${seed.expectedGateFailure.cases.join(', ')}] -> observed: ${failedCheck && !failedCheck.passed ? `yes [${failedCheck.cases.join(', ')}]` : 'no'}`
        );
    }
    return run.gate.passed ? 0 : 1;
};

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2), process.env);
}
