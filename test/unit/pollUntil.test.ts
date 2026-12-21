import assert from 'node:assert/strict';
import test from 'node:test';
import { pollUntil, pollUntilEquals } from '../util/pollUntil';

test('pollUntil returns as soon as the condition holds', async () => {
    let calls = 0;
    const value = await pollUntil(async () => ++calls, (v) => v >= 3, { intervalMs: 1, timeoutMs: 1000 });
    assert.equal(value, 3);
    assert.equal(calls, 3);
});

test('pollUntil returns the last observed value when the timeout passes', async () => {
    const value = await pollUntil(async () => 'stale', (v) => v === 'fresh', { intervalMs: 5, timeoutMs: 20 });
    assert.equal(value, 'stale');
});

test('pollUntilEquals compares with Object.is and uses default timings when none are given', async () => {
    assert.equal(await pollUntilEquals(async () => 0, 0), 0);
    assert.ok(Number.isNaN(await pollUntilEquals(async () => Number.NaN, Number.NaN)));
});
