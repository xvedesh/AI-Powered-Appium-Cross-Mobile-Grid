import 'dotenv/config';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import allureReporter from '@wdio/allure-reporter';
import ContextCollector from './test/util/ContextCollector';
import {
    PlatformTarget,
    isExplicitRemoteServer as resolveIsExplicitRemoteServer,
    parseServerUrl,
    resolveAppiumServer,
    LOCAL_SERVICE_BASE_PATH,
    resolveAppiumServiceArgs,
    resolveDefaultBasePath
} from './test/config/server.provider';

type CreateWdioConfigOptions = {
    platform: PlatformTarget;
    capabilities: WebdriverIO.Capabilities[];
};

const toArtifactKey = (platform: PlatformTarget): string => platform.replace(/[^a-z0-9-]/gi, '-');
const isFlagEnabled = (value: string | undefined): boolean => (value ?? 'false').toLowerCase() === 'true';

const generateAllureReport = (resultsDir: string, reportDir: string): boolean => {
    const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const generation = spawnSync(command, ['allure', 'generate', resultsDir, '--clean', '-o', reportDir], {
        stdio: 'inherit'
    });

    return generation.status === 0;
};

const openAllureReport = (reportDir: string): void => {
    const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const child = spawn(command, ['allure', 'open', reportDir], {
        detached: true,
        stdio: 'ignore'
    });
    child.unref();
};

export const createWdioConfig = ({ platform, capabilities }: CreateWdioConfigOptions): WebdriverIO.Config => {
    const testEnv = (process.env.TEST_ENV ?? process.env.NODE_ENV ?? 'qa').toLowerCase();
    const appiumServer = resolveAppiumServer(platform);
    const defaultBasePath = resolveDefaultBasePath(platform);
    const parsedServer = parseServerUrl(appiumServer, { defaultPath: defaultBasePath });

    const isExplicitRemoteServer = resolveIsExplicitRemoteServer();
    const appiumServiceArgs = resolveAppiumServiceArgs(platform);
    // In local mode @wdio/appium-service starts Appium on base path "/" and sets that path on every
    // capability, so a "/wd/hub" default would only be logged, never used.
    const effectivePath = isExplicitRemoteServer ? parsedServer.path : LOCAL_SERVICE_BASE_PATH;

    process.env.PLATFORM = platform;

    const artifactKey = toArtifactKey(platform);
    const allureResultsDir = process.env.ALLURE_RESULTS_DIR ?? `allure-results/${artifactKey}`;
    const allureReportDir = process.env.ALLURE_REPORT_DIR ?? `allure-report/${artifactKey}`;
    const errorShotsDir = process.env.ERROR_SHOTS_DIR ?? path.join('test', 'errorShots', artifactKey);

    process.env.ALLURE_RESULTS_DIR = allureResultsDir;
    process.env.ALLURE_REPORT_DIR = allureReportDir;
    process.env.ERROR_SHOTS_DIR = errorShotsDir;

    console.log(`>>> [INFO]: Resolved PLATFORM=${platform}`);
    console.log(`>>> [INFO]: Resolved TEST_ENV=${testEnv}`);
    console.log(`>>> [INFO]: Resolved APPIUM_SERVER=${parsedServer.href}`);
    console.log(`>>> [INFO]: Appium host=${parsedServer.hostname}`);
    console.log(`>>> [INFO]: Appium port=${parsedServer.port}`);
    console.log(`>>> [INFO]: Appium path=${effectivePath}${isExplicitRemoteServer ? '' : ' (local @wdio/appium-service base path)'}`);
    console.log(`>>> [INFO]: Allure results dir=${allureResultsDir}`);
    console.log(`>>> [INFO]: Allure report dir=${allureReportDir}`);
    console.log(`>>> [INFO]: Error shots dir=${errorShotsDir}`);

    return {
        runner: 'local',
        tsConfigPath: './tsconfig.json',
        hostname: parsedServer.hostname,
        port: parsedServer.port,
        path: effectivePath,
        specs: ['./test/specs/**/*.ts'],
        maxInstances: 1,
        logLevel: 'info',
        waitforTimeout: 10000,
        connectionRetryTimeout: 300000,
        connectionRetryCount: 1,
        services: isExplicitRemoteServer
            ? []
            : [['appium', Object.keys(appiumServiceArgs).length > 0 ? { args: appiumServiceArgs } : {}]],
        framework: 'mocha',
        capabilities,

        reporters: [
            'spec',
            ['allure', {
                outputDir: allureResultsDir,
                disableWebdriverStepsReporting: true,
                disableWebdriverScreenshotsReporting: false
            }]
        ],

        mochaOpts: {
            ui: 'bdd',
            timeout: 120000,
            retries: 0
        },

        onPrepare: function () {
            if (isExplicitRemoteServer) {
                console.log(`>>> [PREPARE]: Remote Appium mode. Skipping local setup. Server: ${parsedServer.href}`);
                return;
            }

            console.log('>>> [PREPARE]: Local Appium mode. WDIO Appium service will be used.');
        },

        afterTest: async function (test, _context, { error, passed, duration, retries }) {
            if (!passed) {
                const msg = error ? error.message : 'Unknown Error';
                const postRunAiEnabled = (process.env.POST_RUN_AI ?? 'false').toLowerCase() === 'true';

                try {
                    await ContextCollector.collectErrorContext({
                        testTitle: test.title,
                        errorMessage: msg,
                        errorName: error?.name,
                        stackTrace: error?.stack,
                        specFile: test.file,
                        suite: test.parent,
                        retryCount: retries?.attempts,
                        durationMs: duration
                    });
                    allureReporter.addAttachment(
                        'AI Failure Diagnosis',
                        postRunAiEnabled
                            ? `AI failure analysis will run after the test execution completes. Generate the Allure report after the run finishes to see the diagnosis.`
                            : `AI analysis is disabled. Set POST_RUN_AI=true to include the diagnosis in the Allure report.`,
                        'text/plain'
                    );
                } catch (err) {
                    console.error('>>> [HOOK ERROR]:', err);
                }
            }
        },

        after: async function (result) {
            console.log(`>>> [GLOBAL HOOK] Tests finished. Result: ${result}`);
        },

        onComplete: async function () {
            const postRunAiEnabled = isFlagEnabled(process.env.POST_RUN_AI);
            const autoGenerateAllure = isFlagEnabled(process.env.AUTO_GENERATE_ALLURE_REPORT);
            const autoOpenAllure = isFlagEnabled(process.env.AUTO_OPEN_ALLURE_REPORT);

            if (!postRunAiEnabled) {
                console.log('>>> [POST-RUN AI]: Disabled. Set POST_RUN_AI=true to include the diagnosis in the Allure report.');
            } else {
                console.log('>>> [POST-RUN AI]: Starting synchronous post-run analyzer.');
                console.log(`>>> [POST-RUN AI]: Progress log: ${path.join(errorShotsDir, 'post-run-ai.log')}`);

                try {
                    const { runPostRunAIAnalysis } = require('./test/util/postRunAIAnalyzer.js');
                    const analysisResult = await runPostRunAIAnalysis();
                    if (analysisResult.processed > 0) {
                        console.log(`>>> [POST-RUN AI]: Completed. Updated ${analysisResult.processed} manifest(s).`);
                        console.log(`>>> [POST-RUN AI]: ${analysisResult.readyMessage}`);
                    } else {
                        console.log('>>> [POST-RUN AI]: No pending manifests found.');
                    }
                } catch (error) {
                    console.error('>>> [POST-RUN AI ERROR]:', error);
                }
            }

            if (autoGenerateAllure || autoOpenAllure) {
                console.log(`>>> [ALLURE]: Generating report from ${allureResultsDir} to ${allureReportDir}.`);
                const generated = generateAllureReport(allureResultsDir, allureReportDir);
                if (generated) {
                    console.log(`>>> [ALLURE]: Report generated at ${allureReportDir}.`);
                    if (autoOpenAllure) {
                        console.log(`>>> [ALLURE]: Opening report from ${allureReportDir}.`);
                        openAllureReport(allureReportDir);
                    }
                } else {
                    console.error('>>> [ALLURE ERROR]: Failed to generate Allure report.');
                }
            }
        }
    };
};
