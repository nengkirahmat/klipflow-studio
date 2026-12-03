import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobQueue, MAX_CONCURRENCY } from './jobQueue.ts';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

test('job queue: never exceeds the configured concurrency', async () => {
  const queue = createJobQueue(2);
  let active = 0;
  let peak = 0;

  await Promise.all(
    Array.from({ length: 6 }, () =>
      queue.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await tick(10);
        active -= 1;
      })
    )
  );

  assert.equal(peak, 2);
  assert.equal(queue.stats().active, 0);
  assert.equal(queue.stats().pending, 0);
});

test('job queue: queues the overflow instead of dropping it', async () => {
  const queue = createJobQueue(1);
  const finished: number[] = [];

  const tasks = [1, 2, 3].map((n) =>
    queue.run(async () => {
      await tick(5);
      finished.push(n);
    })
  );

  assert.equal(queue.stats().pending, 2);
  await Promise.all(tasks);
  assert.deepEqual(finished, [1, 2, 3]);
});

test('job queue: raising the limit unblocks queued work', async () => {
  const queue = createJobQueue(1);

  const tasks = [1, 2, 3].map(() => queue.run(async () => tick(20)));
  assert.equal(queue.stats().pending, 2);

  queue.setConcurrency(3);
  assert.equal(queue.getConcurrency(), 3);
  assert.equal(queue.stats().pending, 0);

  await Promise.all(tasks);
});

test('job queue: releases the slot even when the job throws', async () => {
  const queue = createJobQueue(1);

  await assert.rejects(
    queue.run(async () => {
      throw new Error('ffmpeg failed');
    }),
    /ffmpeg failed/
  );

  assert.equal(queue.stats().active, 0);
  assert.equal(await queue.run(async () => 'ok'), 'ok');
});

test('job queue: clamps concurrency into the supported range', () => {
  const queue = createJobQueue(0);
  assert.equal(queue.getConcurrency(), 1);

  queue.setConcurrency(999);
  assert.equal(queue.getConcurrency(), MAX_CONCURRENCY);

  queue.setConcurrency(Number.NaN);
  assert.equal(queue.getConcurrency(), 2);
});
