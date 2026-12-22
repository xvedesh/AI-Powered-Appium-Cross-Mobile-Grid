type EnvLike = Record<string, string | undefined>;

/**
 * Builds the ios-native capabilities from an environment map.
 * The demo app is Sauce Labs "My Demo App" for iOS (simulator build "My Demo App.app" from
 * https://github.com/saucelabs/my-demo-app-ios/releases). The repo does not pin an iOS build;
 * IOS_APP_PATH must point to a local simulator build on a macOS host.
 */
export const buildIosNativeCaps = (env: EnvLike = process.env): WebdriverIO.Capabilities => {
    const iosAppPath = env.IOS_APP_PATH ?? env.APP_PATH;

    if (!iosAppPath) {
        throw new Error(
            'IOS_APP_PATH (or APP_PATH) is required for ios-native. Example: IOS_APP_PATH="/Users/user/apps/My Demo App.app"'
        );
    }

    return {
        platformName: 'iOS',
        'appium:automationName': 'XCUITest',
        'appium:deviceName': env.IOS_DEVICE_NAME ?? 'iPhone 14 Pro Max',
        'appium:platformVersion': env.IOS_PLATFORM_VERSION ?? '16.2',
        'appium:app': iosAppPath,
        'appium:udid': env.IOS_UDID,
        'appium:noReset': (env.IOS_NO_RESET ?? 'false') === 'true',
        'appium:newCommandTimeout': Number(env.NEW_COMMAND_TIMEOUT ?? 3600),
        'appium:simulatorStartupTimeout': Number(env.IOS_SIMULATOR_STARTUP_TIMEOUT ?? 300000),
        'appium:wdaLaunchTimeout': Number(env.IOS_WDA_LAUNCH_TIMEOUT ?? 300000),
        'appium:wdaConnectionTimeout': Number(env.IOS_WDA_CONNECTION_TIMEOUT ?? 300000)
    };
};

// Backward-compatible eager export: importing this module without IOS_APP_PATH still throws.
export const iosNativeCaps: WebdriverIO.Capabilities = buildIosNativeCaps();
