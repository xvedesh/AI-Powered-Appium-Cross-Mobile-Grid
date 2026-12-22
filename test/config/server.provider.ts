export type PlatformTarget = 'ios-native' | 'android-native' | 'ios-web' | 'android-web';

export const VALID_PLATFORMS: PlatformTarget[] = ['ios-native', 'android-native', 'ios-web', 'android-web'];

type EnvLike = Record<string, string | undefined>;

export const resolvePlatform = (input = process.env.DEFAULT_PLATFORM ?? process.env.PLATFORM): PlatformTarget => {
    const raw = (input ?? 'android-native').toLowerCase();

    if (raw === 'ios') return 'ios-native';
    if (raw === 'android') return 'android-native';
    if (VALID_PLATFORMS.includes(raw as PlatformTarget)) return raw as PlatformTarget;

    throw new Error(
        `Unsupported platform default "${raw}". Use one of: ios, android, ${VALID_PLATFORMS.join(', ')}`
    );
};

export const resolveAppiumServer = (platform: PlatformTarget, env: EnvLike = process.env): string => {
    if (platform.startsWith('ios')) {
        return env.IOS_APPIUM_SERVER ?? env.APPIUM_SERVER ?? 'http://127.0.0.1:4723';
    }

    return env.ANDROID_APPIUM_SERVER ?? env.APPIUM_SERVER ?? 'http://127.0.0.1:4723';
};

/**
 * Default Appium base path for an explicitly configured (remote or manually started) server
 * whose URL does not carry one. Android keeps the historic `/wd/hub` default, iOS keeps `/`.
 * In local mode this value is not used: @wdio/appium-service starts Appium with base path `/`
 * and sets that path on every capability, so createWdioConfig uses `/` there (see
 * LOCAL_SERVICE_BASE_PATH).
 */
export const resolveDefaultBasePath = (platform: PlatformTarget, env: EnvLike = process.env): string =>
    platform.startsWith('android')
        ? (env.ANDROID_APPIUM_BASE_PATH ?? env.APPIUM_BASE_PATH ?? '/wd/hub')
        : (env.IOS_APPIUM_BASE_PATH ?? env.APPIUM_BASE_PATH ?? '/');

/** Base path of the Appium server that @wdio/appium-service starts in local mode (its default). */
export const LOCAL_SERVICE_BASE_PATH = '/';

/** True when the run targets an already running (remote or manually started) Appium server. */
export const isExplicitRemoteServer = (env: EnvLike = process.env): boolean =>
    Boolean(env.APPIUM_SERVER || env.IOS_APPIUM_SERVER || env.ANDROID_APPIUM_SERVER);

/**
 * Server-side Appium arguments for the locally spawned Appium (WDIO appium service).
 *
 * Chromedriver autodownload is an Appium *server* insecure feature
 * (`--allow-insecure uiautomator2:chromedriver_autodownload`), not a session capability.
 * The baseline passed it as `appium:chromedriverAutodownload`, which the UiAutomator2
 * driver ignores and which failed the TypeScript build. It now maps to the server flag for
 * android-web, and it is **opt-in**: it downloads and runs a chromedriver binary, so it is
 * enabled only with ANDROID_CHROMEDRIVER_AUTODOWNLOAD=true (default false).
 */
export const resolveAppiumServiceArgs = (platform: PlatformTarget, env: EnvLike = process.env): Record<string, string> => {
    if (platform !== 'android-web') {
        return {};
    }

    const autodownload = (env.ANDROID_CHROMEDRIVER_AUTODOWNLOAD ?? 'false').toLowerCase() === 'true';
    return autodownload ? { allowInsecure: 'uiautomator2:chromedriver_autodownload' } : {};
};

type ParseServerOptions = {
    defaultPath?: string;
};

export const parseServerUrl = (serverUrl: string, options?: ParseServerOptions) => {
    const parsed = new URL(serverUrl);
    const defaultPort = parsed.protocol === 'https:' ? 443 : 4723;
    const requestedPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    const fallbackPath = options?.defaultPath ?? '/';
    const normalizedPath = requestedPath || fallbackPath;

    return {
        hostname: parsed.hostname,
        port: Number(parsed.port || defaultPort),
        path: normalizedPath,
        href: parsed.toString()
    };
};
