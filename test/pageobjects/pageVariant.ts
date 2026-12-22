/**
 * Pure (driver-free) routing and platform-support rules shared by PageFactory and the specs.
 * Kept separate from PageFactory so the decisions are unit-testable without a device.
 */
import { PlatformTarget, VALID_PLATFORMS } from '../config/server.provider';

export type PageVariant = 'ios' | 'android' | 'web';

export type DriverTraits = {
    browserName?: unknown;
    isMobile?: boolean;
    isIOS?: boolean;
};

/**
 * Mobile web is detected from a non-empty browserName capability (Safari/Chrome), exactly as the
 * baseline PageFactory did. Native sessions route by isIOS. Non-mobile sessions fall back to web.
 */
export const resolvePageVariant = ({ browserName, isMobile, isIOS }: DriverTraits): PageVariant => {
    const normalizedBrowser = (browserName ?? '').toString().toLowerCase();
    if (normalizedBrowser) {
        return 'web';
    }
    if (isMobile) {
        return isIOS ? 'ios' : 'android';
    }
    return 'web';
};

export type MobileFlow =
    | 'login'
    | 'purchase'
    | 'authFailure'
    | 'cart'
    | 'checkoutValidation'
    | 'interruptionResume';

export type FlowSupport = {
    supported: boolean;
    reason: string;
};

const ANDROID_NATIVE_REASON = 'Implemented for Sauce Labs My Demo App Android 2.2.0 (selectors source-verified, not device-verified in this repo).';
const IOS_CATALOG_GAP = 'ios.catalog.page.ts throws "not implemented" for every catalog/cart method and ios.menu.page.ts selectCatalogMenuItem() is a no-op.';
const WEB_CATALOG_GAP = 'web.catalog.page.ts throws "not implemented"; the web lane targets the third-party saucedemo.com site (opt-in only).';

/**
 * Which flows have a real page-object implementation per platform. Specs call
 * resolveFlowSupport() and skip (visibly, with the reason) instead of failing on a stub.
 */
export const FLOW_SUPPORT: Record<PlatformTarget, Record<MobileFlow, FlowSupport>> = {
    'android-native': {
        login: { supported: true, reason: ANDROID_NATIVE_REASON },
        purchase: { supported: true, reason: ANDROID_NATIVE_REASON },
        authFailure: { supported: true, reason: ANDROID_NATIVE_REASON },
        cart: { supported: true, reason: ANDROID_NATIVE_REASON },
        checkoutValidation: { supported: true, reason: ANDROID_NATIVE_REASON },
        interruptionResume: { supported: true, reason: ANDROID_NATIVE_REASON }
    },
    'ios-native': {
        login: { supported: true, reason: 'iOS login page object exists (selectors not verified in this session).' },
        purchase: { supported: false, reason: IOS_CATALOG_GAP },
        authFailure: { supported: false, reason: 'iOS My Demo App error copy and error-element selectors are not verified; ios.login.page.ts uses "~test-Error message" from a different sample app.' },
        cart: { supported: false, reason: IOS_CATALOG_GAP },
        checkoutValidation: { supported: false, reason: IOS_CATALOG_GAP },
        interruptionResume: { supported: false, reason: IOS_CATALOG_GAP }
    },
    'ios-web': {
        login: { supported: true, reason: 'Web login page object targets saucedemo.com (third-party, opt-in).' },
        purchase: { supported: false, reason: WEB_CATALOG_GAP },
        authFailure: { supported: false, reason: WEB_CATALOG_GAP },
        cart: { supported: false, reason: WEB_CATALOG_GAP },
        checkoutValidation: { supported: false, reason: WEB_CATALOG_GAP },
        interruptionResume: { supported: false, reason: 'Backgrounding a mobile browser tab is not a supported flow for the web page objects.' }
    },
    'android-web': {
        login: { supported: true, reason: 'Web login page object targets saucedemo.com (third-party, opt-in).' },
        purchase: { supported: false, reason: WEB_CATALOG_GAP },
        authFailure: { supported: false, reason: WEB_CATALOG_GAP },
        cart: { supported: false, reason: WEB_CATALOG_GAP },
        checkoutValidation: { supported: false, reason: WEB_CATALOG_GAP },
        interruptionResume: { supported: false, reason: 'Backgrounding a mobile browser tab is not a supported flow for the web page objects.' }
    }
};

export const resolveFlowSupport = (platform: string | undefined, flow: MobileFlow): FlowSupport => {
    const normalized = (platform ?? '').toLowerCase() as PlatformTarget;
    if (!VALID_PLATFORMS.includes(normalized)) {
        return { supported: false, reason: `Unknown platform "${platform ?? ''}"; set PLATFORM via a wdio.<platform>.conf.ts entry point.` };
    }
    return FLOW_SUPPORT[normalized][flow];
};

/** "$29.99" -> 29.99. Throws on text that is not a price, so a blank/truncated total fails loudly. */
export const parsePrice = (text: string): number => {
    const match = text.trim().match(/^\$\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)$/);
    if (!match) {
        throw new Error(`Not a price: "${text}"`);
    }
    return Number(match[1].replace(/,/g, ''));
};

/** "2 items" / "1 item" -> number. Throws on unexpected text. */
export const parseItemsCount = (text: string): number => {
    const match = text.trim().match(/^(\d+)\s+items?$/i);
    if (!match) {
        throw new Error(`Not an items count: "${text}"`);
    }
    return Number(match[1]);
};

/** Cart total in cents, avoiding floating point drift (2 x 29.99 = 59.98). */
export const expectedTotalCents = (unitPrice: number, quantity: number): number => Math.round(unitPrice * 100) * quantity;
