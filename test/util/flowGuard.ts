import { MobileFlow, resolveFlowSupport } from '../pageobjects/pageVariant';

/**
 * Skips the current mocha suite when the active platform has no real page-object implementation
 * for the flow. The skip is visible in the spec reporter and in Allure (pending) with the reason,
 * so an unsupported platform never shows up as passing coverage.
 */
export const skipUnlessFlowSupported = (context: Mocha.Context, flow: MobileFlow): void => {
    const support = resolveFlowSupport(process.env.PLATFORM, flow);
    if (!support.supported) {
        console.log(`>>> [SKIP]: flow "${flow}" is not supported on ${process.env.PLATFORM ?? 'unknown-platform'}: ${support.reason}`);
        context.skip();
    }
};
