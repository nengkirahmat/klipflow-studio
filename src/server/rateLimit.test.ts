import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from './rateLimit.ts';

test('rate limiter: allows a burst up to capacity then denies', () => {
  const limiter = createRateLimiter({ capacity: 3, refillPerSec: 1, now: () => 1_000 });

  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, true);

  const denied = limiter.check('user-1');
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfterMs > 0);
});

test('rate limiter: refills over time', () => {
  let clock = 1_000;
  const limiter = createRateLimiter({ capacity: 2, refillPerSec: 1, now: () => clock });

  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, false);

  clock += 1_000;
  assert.equal(limiter.check('user-1').allowed, true);
});

test('rate limiter: does not accumulate beyond capacity', () => {
  let clock = 1_000;
  const limiter = createRateLimiter({ capacity: 2, refillPerSec: 1, now: () => clock });

  clock += 60_000;
  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, false);
});

test('rate limiter: tracks each user independently', () => {
  const limiter = createRateLimiter({ capacity: 1, refillPerSec: 1, now: () => 1_000 });

  assert.equal(limiter.check('user-1').allowed, true);
  assert.equal(limiter.check('user-1').allowed, false);
  assert.equal(limiter.check('user-2').allowed, true);
  assert.equal(limiter.size(), 2);
});

test('rate limiter: supports weighted cost', () => {
  const limiter = createRateLimiter({ capacity: 10, refillPerSec: 1, now: () => 1_000 });

  const heavy = limiter.check('user-1', 8);
  assert.equal(heavy.allowed, true);
  assert.equal(heavy.remaining, 2);
  assert.equal(limiter.check('user-1', 5).allowed, false);
});
