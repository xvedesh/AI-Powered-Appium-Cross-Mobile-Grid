type EnvLike = Record<string, string | undefined>;

/**
 * Builds the android-native capabilities from an environment map.
 * The demo app is Sauce Labs "My Demo App" for Android (pinned build: mda-2.2.0-25.apk,
 * https://github.com/saucelabs/my-demo-app-android/releases/tag/2.2.0). The app is not
 * stored in the repo; ANDROID_APP_PATH must point to a local copy.
 */
export const buildAndroidNativeCaps = (env: EnvLike = process.env): WebdriverIO.Capabilities => {
    const androidAppPath = env.ANDROID_APP_PATH ?? env.APP_PATH;

    if (!androidAppPath) {
        throw new Error(
            'ANDROID_APP_PATH (or APP_PATH) is required for android-native. Example: ANDROID_APP_PATH="/Users/user/apps/mda-2.2.0-25.apk"'
        );
    }

    return {
        platformName: 'Android',
        'appium:automationName': 'UiAutomator2',
        'appium:deviceName': env.ANDROID_DEVICE_NAME ?? 'Pixel 7 Pro',
        'appium:platformVersion': env.ANDROID_PLATFORM_VERSION ?? '13',
        'appium:app': androidAppPath,
        'appium:udid': env.ANDROID_UDID,
        'appium:noReset': (env.ANDROID_NO_RESET ?? 'false') === 'true',
        'appium:newCommandTimeout': Number(env.NEW_COMMAND_TIMEOUT ?? 3600),
        ...(env.ANDROID_APP_PACKAGE ? { 'appium:appPackage': env.ANDROID_APP_PACKAGE } : {}),
        ...(env.ANDROID_APP_ACTIVITY ? { 'appium:appActivity': env.ANDROID_APP_ACTIVITY } : {})
    };
};

// Backward-compatible eager export: importing this module without ANDROID_APP_PATH still throws,
// exactly as before, so a misconfigured android-native run fails at config load.
export const androidNativeCaps: WebdriverIO.Capabilities = buildAndroidNativeCaps();
