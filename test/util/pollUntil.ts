/**
 * Polls `read` until `done(value)` holds or the timeout passes, then returns the last value read.
 * Specs assert on the returned value, so a slow UI update is waited for, and a real failure still
 * reports the observed value instead of a generic "waitUntil timed out".
 */
export type PollOptions = { timeoutMs?: number; intervalMs?: number };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const pollUntil = async <T>(read: () => Promise<T>, done: (value: T) => boolean, options: PollOptions = {}): Promise<T> => {
    const timeoutMs = options.timeoutMs ?? 10000;
    const intervalMs = options.intervalMs ?? 250;
    const deadline = Date.now() + timeoutMs;
    let value = await read();
    while (!done(value) && Date.now() < deadline) {
        await sleep(intervalMs);
        value = await read();
    }
    return value;
};

export const pollUntilEquals = <T>(read: () => Promise<T>, expected: T, options: PollOptions = {}): Promise<T> =>
    pollUntil(read, (value) => Object.is(value, expected), options);
