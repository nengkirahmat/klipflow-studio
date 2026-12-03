/**
 * Bounded-concurrency job queue for ffmpeg work.
 *
 * Every export spawns a heavy ffmpeg process. Without a cap, concurrent users
 * exhaust CPU/RAM and the server process gets killed — which is exactly how the
 * running dev server died earlier in this project. Concurrency is driven by
 * `maxWorkers` from serverConfig/limits, which until now was never enforced
 * anywhere outside Firestore validation.
 */
export interface JobQueue {
  run<T>(fn: () => Promise<T>): Promise<T>;
  setConcurrency(value: number): void;
  getConcurrency(): number;
  stats(): { active: number; pending: number };
}

export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 16;

export function createJobQueue(initialConcurrency = 2): JobQueue {
  let concurrency = clamp(initialConcurrency);
  let active = 0;
  const waiters: Array<() => void> = [];

  function clamp(value: number): number {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return 2;
    return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, n));
  }

  function release(): void {
    active -= 1;
    const next = waiters.shift();
    if (next) next();
  }

  function acquire(): Promise<void> {
    if (active < concurrency) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      waiters.push(() => {
        active += 1;
        resolve();
      });
    });
  }

  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    setConcurrency(value: number): void {
      concurrency = clamp(value);
      // Raising the limit may unblock queued work immediately.
      while (active < concurrency && waiters.length > 0) {
        const next = waiters.shift();
        if (next) next();
      }
    },
    getConcurrency(): number {
      return concurrency;
    },
    stats(): { active: number; pending: number } {
      return { active, pending: waiters.length };
    },
  };
}
