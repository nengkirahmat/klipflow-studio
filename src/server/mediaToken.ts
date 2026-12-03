import crypto from 'crypto';

/**
 * Signed, short-lived tokens for /api/media/* URLs.
 *
 * Browsers cannot attach an Authorization header to <video src> / <img src>,
 * so identity for media requests travels in the URL itself. The token binds the
 * requesting uid to an exact bucket+filename and an expiry, and is unforgeable
 * without the server secret. Tampering with any field invalidates the signature.
 */
export interface MediaTokenPayload {
  uid: string;
  bucket: string;
  filename: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

export const DEFAULT_MEDIA_TOKEN_TTL_MS = 15 * 60 * 1000;

const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,120}$/;

function base64url(input: Buffer): string {
  return input.toString('base64url');
}

function sign(body: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

function isValidPayload(value: any): value is MediaTokenPayload {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.uid === 'string' &&
    typeof value.bucket === 'string' &&
    typeof value.filename === 'string' &&
    typeof value.exp === 'number' &&
    Number.isFinite(value.exp) &&
    SAFE_SEGMENT_RE.test(value.uid) &&
    SAFE_SEGMENT_RE.test(value.bucket) &&
    SAFE_SEGMENT_RE.test(value.filename)
  );
}

export function signMediaToken(
  payload: Omit<MediaTokenPayload, 'exp'>,
  secret: string,
  ttlMs: number = DEFAULT_MEDIA_TOKEN_TTL_MS,
  now: number = Date.now()
): string {
  if (!secret) throw new Error('MEDIA_TOKEN_SECRET belum dikonfigurasi di server.');
  const full: MediaTokenPayload = { ...payload, exp: now + ttlMs };
  const body = base64url(Buffer.from(JSON.stringify(full), 'utf8'));
  return `${body}.${sign(body, secret)}`;
}

/**
 * Returns the payload only when the signature is valid, the token has not
 * expired, and every field is well-formed. Returns null otherwise — callers
 * must treat null as "deny", never as "unknown, allow".
 */
export function verifyMediaToken(
  token: string,
  secret: string,
  now: number = Date.now()
): MediaTokenPayload | null {
  if (!secret || typeof token !== 'string') return null;

  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;

  const body = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);

  const expectedSig = sign(body, secret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  let parsed: any;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!isValidPayload(parsed)) return null;
  if (parsed.exp <= now) return null;

  return parsed;
}
