/**
 * Per-uid token-bucket rate limiting.
 *
 * Daily AI budgets are enforced separately against Firestore (quota.ts); this is
 * the burst control that stops a single caller from hammering the server, and it
 * applies to every guarded route including uploads and exports.
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface RateLimiter {
  check(key: string, cost?: number): RateLimitResult;
  size(): number;
}

export interface RateLimiterOptions {
  /** Burst size: maximum tokens a caller may accumulate. */
  capacity: number;
  /** Tokens replenished per second. */
  refillPerSec: number;
  /** Injectable clock for tests. */
  now?: () => number;
  /** How long an idle bucket is kept before eviction. */
  idleTtlMs?: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const capacity = Math.max(1, Number(options.capacity) || 60);
  const refillPerSec = Math.max(0.001, Number(options.refillPerSec) || 1);
  const now = options.now ?? (() => Date.now());
  const idleTtlMs = Math.max(60_000, Number(options.idleTtlMs) || 10 * 60 * 1000);
  const buckets = new Map<string, Bucket>();

  function evictStale(current: number): void {
    if (buckets.size < 1024) return;
    for (const [key, bucket] of buckets) {
      if (current - bucket.updatedAt > idleTtlMs) buckets.delete(key);
    }
  }

  return {
    check(key: string, cost = 1): RateLimitResult {
      const current = now();
      evictStale(current);

      const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: current };
      const elapsedSec = Math.max(0, current - bucket.updatedAt) / 1000;
      bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * refillPerSec);
      bucket.updatedAt = current;

      if (bucket.tokens < cost) {
        const deficit = cost - bucket.tokens;
        buckets.set(key, bucket);
        return {
          allowed: false,
          remaining: Math.floor(bucket.tokens),
          retryAfterMs: Math.ceil((deficit / refillPerSec) * 1000),
        };
      }

      bucket.tokens -= cost;
      buckets.set(key, bucket);
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0 };
    },
    size(): number {
      return buckets.size;
    },
  };
}
