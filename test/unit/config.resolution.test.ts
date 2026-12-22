import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
    isExplicitRemoteServer,
    parseServerUrl,
    resolveAppiumServer,
    resolveAppiumServiceArgs,
    resolveDefaultBasePath,
    resolvePlatform
} from '../config/server.provider';
import { resolveTestEnvironment } from '../config/env.provider';

type CapsModule = { buildAndroidNativeCaps: (env?: Record<string, string | undefined>) => WebdriverIO.Capabilities };
type IosCapsModule = { buildIosNativeCaps: (env?: Record<string, string | undefined>) => WebdriverIO.Capabilities };

const ENV_KEYS = [
    'APPIUM_SERVER', 'IOS_APPIUM_SERVER', 'ANDROID_APPIUM_SERVER', 'APPIUM_BASE_PATH',
    'ANDROID_APPIUM_BASE_PATH', 'IOS_APPIUM_BASE_PATH', 'ANDROID_APP_PATH', 'IOS_APP_PATH', 'APP_PATH',
    'PLATFORM', 'ALLURE_RESULTS_DIR', 'ALLURE_REPORT_DIR', 'ERROR_SHOTS_DIR', 'ANDROID_CHROMEDRIVER_AUTODOWNLOAD'
];

const withEnv = <T>(overrides: Record<string, string | undefined>, fn: () => T): T => {
    const saved: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) {
        saved[key] = process.env[key];
        delete process.env[key];
    }
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    try {
        return fn();
    } finally {
        for (const key of ENV_KEYS) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    }
};

const freshRequire = <T>(modulePath: string): T => {
    const resolved = require.resolve(modulePath);
    delete require.cache[resolved];
    return require(resolved) as T;
};

test('resolvePlatform accepts aliases and full names and rejects unknown platforms', () => {
    assert.equal(resolvePlatform('ios'), 'ios-native');
    assert.equal(resolvePlatform('ANDROID'), 'android-native');
    assert.equal(resolvePlatform('ios-web'), 'ios-web');
    assert.equal(resolvePlatform('android-web'), 'android-web');
    assert.throws(() => resolvePlatform('windows-phone'), /Unsupported platform default "windows-phone"/);
});

test('resolveAppiumServer prefers the per-platform server, then APPIUM_SERVER, then localhost:4723', () => {
    const env = { APPIUM_SERVER: 'http://shared:4723', IOS_APPIUM_SERVER: 'http://mac:4723', ANDROID_APPIUM_SERVER: 'http://linux:4725/wd/hub' };
    assert.equal(resolveAppiumServer('ios-native', env), 'http://mac:4723');
    assert.equal(resolveAppiumServer('android-web', env), 'http://linux:4725/wd/hub');
    assert.equal(resolveAppiumServer('ios-web', { APPIUM_SERVER: 'http://shared:4723' }), 'http://shared:4723');
    assert.equal(resolveAppiumServer('android-native', {}), 'http://127.0.0.1:4723');
});

test('remote-server default base path keeps /wd/hub for Android and / for iOS unless overridden', () => {
    assert.equal(resolveDefaultBasePath('android-native', {}), '/wd/hub');
    assert.equal(resolveDefaultBasePath('ios-native', {}), '/');
    assert.equal(resolveDefaultBasePath('android-web', { APPIUM_BASE_PATH: '/custom' }), '/custom');
    assert.equal(resolveDefaultBasePath('ios-web', { IOS_APPIUM_BASE_PATH: '/ios', APPIUM_BASE_PATH: '/custom' }), '/ios');
});

test('parseServerUrl keeps an explicit path, falls back to the default path and infers ports', () => {
    assert.deepEqual(parseServerUrl('http://127.0.0.1:4725/wd/hub', { defaultPath: '/' }), {
        hostname: '127.0.0.1', port: 4725, path: '/wd/hub', href: 'http://127.0.0.1:4725/wd/hub'
    });
    assert.equal(parseServerUrl('http://127.0.0.1:4723', { defaultPath: '/wd/hub' }).path, '/wd/hub');
    assert.equal(parseServerUrl('http://grid.local').port, 4723);
    assert.equal(parseServerUrl('https://grid.example.test').port, 443);
    assert.equal(parseServerUrl('http://127.0.0.1:4723').path, '/');
    assert.throws(() => parseServerUrl('not a url'));
});

test('remote-server detection and chromedriver autodownload server args', () => {
    assert.equal(isExplicitRemoteServer({}), false);
    assert.equal(isExplicitRemoteServer({ ANDROID_APPIUM_SERVER: 'http://x:4723' }), true);
    // Opt-in: the insecure autodownload feature is off unless explicitly enabled.
    assert.deepEqual(resolveAppiumServiceArgs('android-web', {}), {});
    assert.deepEqual(resolveAppiumServiceArgs('android-web', { ANDROID_CHROMEDRIVER_AUTODOWNLOAD: 'false' }), {});
    assert.deepEqual(resolveAppiumServiceArgs('android-web', { ANDROID_CHROMEDRIVER_AUTODOWNLOAD: 'TRUE' }), { allowInsecure: 'uiautomator2:chromedriver_autodownload' });
    assert.deepEqual(resolveAppiumServiceArgs('android-native', {}), {});
    assert.deepEqual(resolveAppiumServiceArgs('ios-web', {}), {});
});

test('resolveTestEnvironment maps aliases and reports unknown names as a qa fallback', () => {
    assert.deepEqual(resolveTestEnvironment('PROD'), { requested: 'prod', name: 'stage', fellBack: false });
    assert.deepEqual(resolveTestEnvironment('dev'), { requested: 'dev', name: 'qa', fellBack: false });
    assert.deepEqual(resolveTestEnvironment(undefined), { requested: 'qa', name: 'qa', fellBack: false });
    assert.deepEqual(resolveTestEnvironment('perf'), { requested: 'perf', name: 'qa', fellBack: true });
});

test('native capability builders require an app path and map env overrides', () => {
    const { buildAndroidNativeCaps } = withEnv({ ANDROID_APP_PATH: 'synthetic.apk' }, () => freshRequire<CapsModule>('../config/caps/android.native.caps'));
    const { buildIosNativeCaps } = withEnv({ IOS_APP_PATH: 'Synthetic.app' }, () => freshRequire<IosCapsModule>('../config/caps/ios.native.caps'));

    assert.throws(() => buildAndroidNativeCaps({}), /ANDROID_APP_PATH \(or APP_PATH\) is required/);
    assert.throws(() => buildIosNativeCaps({}), /IOS_APP_PATH \(or APP_PATH\) is required/);

    const android = buildAndroidNativeCaps({ APP_PATH: 'generic.apk', ANDROID_NO_RESET: 'true', ANDROID_APP_PACKAGE: 'com.example' });
    assert.equal(android['appium:app'], 'generic.apk');
    assert.equal(android['appium:automationName'], 'UiAutomator2');
    assert.equal(android['appium:noReset'], true);
    assert.equal(android['appium:appPackage'], 'com.example');
    assert.equal('appium:appActivity' in android, false);

    const ios = buildIosNativeCaps({ IOS_APP_PATH: 'Demo.app', IOS_PLATFORM_VERSION: '17.5' });
    assert.equal(ios['appium:automationName'], 'XCUITest');
    assert.equal(ios['appium:platformVersion'], '17.5');
    assert.equal(ios['appium:noReset'], false);
});

test('importing the android-native caps module without an app path still fails fast (backward compatible)', () => {
    assert.throws(
        () => withEnv({}, () => freshRequire<CapsModule>('../config/caps/android.native.caps')),
        /ANDROID_APP_PATH \(or APP_PATH\) is required for android-native/
    );
});

test('android-web caps no longer carry the invalid appium:chromedriverAutodownload capability', () => {
    const { androidWebCaps } = freshRequire<{ androidWebCaps: Record<string, unknown> }>('../config/caps/android.web.caps');
    assert.equal('appium:chromedriverAutodownload' in androidWebCaps, false);
    assert.equal(androidWebCaps.browserName, 'Chrome');

    const { iosWebCaps } = freshRequire<{ iosWebCaps: Record<string, unknown> }>('../config/caps/ios.web.caps');
    assert.equal(iosWebCaps.browserName, 'Safari');
    assert.equal(iosWebCaps['appium:automationName'], 'XCUITest');
});

test('backward-compatible caps aliases re-export the native capabilities', () => {
    const { androidCaps } = withEnv({ ANDROID_APP_PATH: 'alias.apk' }, () => {
        delete require.cache[require.resolve('../config/caps/android.native.caps')];
        return freshRequire<{ androidCaps: Record<string, unknown> }>('../config/android.caps');
    });
    assert.equal(androidCaps['appium:app'], 'alias.apk');

    const { iosCaps } = withEnv({ IOS_APP_PATH: 'Alias.app' }, () => {
        delete require.cache[require.resolve('../config/caps/ios.native.caps')];
        return freshRequire<{ iosCaps: Record<string, unknown> }>('../config/ios.caps');
    });
    assert.equal(iosCaps['appium:app'], 'Alias.app');
});

test('createWdioConfig: local mode spawns the appium service with server args; remote mode does not', () => {
    const silence = console.log;
    console.log = () => undefined;
    try {
        const { createWdioConfig } = freshRequire<typeof import('../../wdio.base.conf')>('../../wdio.base.conf');

        const local = withEnv({ ANDROID_CHROMEDRIVER_AUTODOWNLOAD: 'true' }, () => ({
            config: createWdioConfig({ platform: 'android-web', capabilities: [{}] }),
            platformEnv: process.env.PLATFORM,
            resultsEnv: process.env.ALLURE_RESULTS_DIR
        }));
        assert.deepEqual(local.config.services, [['appium', { args: { allowInsecure: 'uiautomator2:chromedriver_autodownload' } }]]);
        // Local mode: the service starts Appium on "/" and sets it on each capability, so the config
        // uses "/" too instead of logging a "/wd/hub" that is never used (audit F12).
        assert.equal(local.config.path, '/');
        assert.deepEqual(withEnv({}, () => createWdioConfig({ platform: 'android-web', capabilities: [{}] })).services, [['appium', {}]]);
        const remoteAndroid = withEnv({ ANDROID_APPIUM_SERVER: 'http://grid.local:4444' }, () => createWdioConfig({ platform: 'android-native', capabilities: [{}] }));
        assert.equal(remoteAndroid.path, '/wd/hub', 'remote Android servers without a path keep the historic /wd/hub default');
        assert.equal(local.config.port, 4723);
        assert.equal(local.platformEnv, 'android-web');
        assert.equal(local.resultsEnv, 'allure-results/android-web');
        assert.equal(local.config.mochaOpts?.retries, 0, 'retries must stay 0 so flaky passes are not hidden');

        const remote = withEnv({ IOS_APPIUM_SERVER: 'http://mac-mini.local:4723' }, () =>
            createWdioConfig({ platform: 'ios-native', capabilities: [{}] }));
        assert.deepEqual(remote.services, []);
        assert.equal(remote.hostname, 'mac-mini.local');
        assert.equal(remote.path, '/');

        const iosLocal = withEnv({}, () => createWdioConfig({ platform: 'ios-web', capabilities: [{}] }));
        assert.deepEqual(iosLocal.services, [['appium', {}]]);

        const custom = withEnv({ ALLURE_RESULTS_DIR: path.join('tmp', 'custom') }, () => ({
            config: createWdioConfig({ platform: 'android-native', capabilities: [{}] }),
            resultsEnv: process.env.ALLURE_RESULTS_DIR
        }));
        assert.equal(custom.resultsEnv, path.join('tmp', 'custom'));
    } finally {
        console.log = silence;
    }
});
