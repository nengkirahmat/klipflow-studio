import { checkDailyQuota, DEFAULT_SERVER_LIMITS, getTodayDateKey } from '../utils/aiConfig.ts';
import { getAdminDb } from './firebaseAdmin.ts';

/**
 * Server-side enforcement of the daily AI quota.
 *
 * Until now `checkDailyQuota` only ran in the browser (src/App.tsx), so the
 * documented per-user limits were advisory: a direct HTTP call bypassed them and
 * spent the server's API key without limit. The same battle-tested helpers are
 * reused here so client and server can never disagree about the rules.
 */
export class QuotaError extends Error {
  status: number;
  reason: string;

  constructor(reason: string, status = 429) {
    super(reason);
    this.name = 'QuotaError';
    this.status = status;
    this.reason = reason;
  }
}

export interface ServerLimits {
  maxWorkers: number;
  maxJobsPerUser: number;
  defaultTokensPerDay: number;
  defaultAiJobsPerDay: number;
  defaultProfileId: string;
}

export async function loadServerLimits(): Promise<ServerLimits> {
  const db = getAdminDb();
  const fallback: ServerLimits = { ...DEFAULT_SERVER_LIMITS };
  if (!db) return fallback;

  try {
    const snap = await db.doc('serverConfig/limits').get();
    if (!snap.exists) return fallback;
    const data = snap.data() as any;
    return {
      maxWorkers: clampInt(data?.maxWorkers, 1, 16, fallback.maxWorkers),
      maxJobsPerUser: clampInt(data?.maxJobsPerUser, 1, 20, fallback.maxJobsPerUser),
      defaultTokensPerDay: clampInt(
        data?.defaultTokensPerDay,
        0,
        Number.MAX_SAFE_INTEGER,
        fallback.defaultTokensPerDay
      ),
      defaultAiJobsPerDay: clampInt(
        data?.defaultAiJobsPerDay,
        0,
        Number.MAX_SAFE_INTEGER,
        fallback.defaultAiJobsPerDay
      ),
      defaultProfileId:
        typeof data?.defaultProfileId === 'string' && data.defaultProfileId
          ? data.defaultProfileId
          : fallback.defaultProfileId,
    };
  } catch {
    return fallback;
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Throws QuotaError when the caller may not start another AI job.
 *
 * A missing account document is treated as denied rather than unlimited: the
 * client provisions it on first sign-in, so its absence means the caller is not
 * a provisioned user.
 */
export async function assertAiQuota(uid: string, estimatedTokens = 1200): Promise<void> {
  const db = getAdminDb();
  if (!db) {
    throw new QuotaError('Server belum terhubung ke Firestore, kuota tidak dapat diverifikasi.', 503);
  }

  const snap = await db.doc(`users/${uid}`).get();
  if (!snap.exists) {
    throw new QuotaError(
      'Akun Anda belum tersinkronisasi di server. Masuk ulang ke aplikasi lalu coba lagi.',
      403
    );
  }

  const check = checkDailyQuota(snap.data() as any, estimatedTokens);
  if (!check.allowed) {
    throw new QuotaError(check.reason || 'Kuota AI harian Anda telah tercapai.');
  }
}

/**
 * Records a completed AI job and advances the caller's daily counters.
 *
 * Read-modify-write happens inside one transaction so concurrent requests from
 * the same user cannot both slip past the quota.
 */
export async function recordAiUsage(
  uid: string,
  action: string,
  profileId: string,
  model: string,
  tokensEstimated: number
): Promise<void> {
  const db = getAdminDb();
  if (!db) return;

  const today = getTodayDateKey();
  const userRef = db.doc(`users/${uid}`);
  const logRef = db.collection('usageLogs').doc();

  await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(userRef);
    const data = (snap.exists ? snap.data() : {}) as any;
    const sameDay = data?.usageDate === today;

    const tokensUsedToday = (sameDay ? Number(data?.tokensUsedToday) || 0 : 0) + Math.max(0, tokensEstimated);
    const aiJobsUsedToday = (sameDay ? Number(data?.aiJobsUsedToday) || 0 : 0) + 1;

    tx.set(
      userRef,
      {
        usageDate: today,
        tokensUsedToday,
        aiJobsUsedToday,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    tx.set(logRef, {
      uid,
      action,
      profileId,
      model,
      tokensEstimated: Math.max(0, tokensEstimated),
      createdAt: new Date().toISOString(),
    });
  });
}
