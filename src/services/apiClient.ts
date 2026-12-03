import { auth } from './firebaseStudio';

/**
 * Central authenticated fetch for every server API call.
 *
 * Every /api route now verifies a Firebase ID token, so requests made directly
 * through `fetch` would be rejected. Routing them through here also means the
 * components that never received a user or token prop (InspectorPanel,
 * MomentsView, TranscriptView) need no prop drilling: `auth` is a module-level
 * singleton.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.');
  }

  const token = await user.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  return fetch(path, { ...init, headers });
}

/**
 * `apiFetch` plus JSON parsing and error unwrapping, so callers get either the
 * parsed payload or a thrown Error carrying the server's message.
 */
export async function apiJson<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Permintaan gagal (HTTP ${res.status}).`);
  }
  return data as T;
}

/**
 * Parses a response body without assuming it is JSON.
 *
 * A server process that has not been restarted since a route was added has no
 * handler for it, so the request falls through to the SPA fallback and comes
 * back as `<!doctype html>`. `res.json()` on that throws "Unexpected token '<',
 * "<!doctype "... is not valid JSON", which points the reader at the frontend
 * instead of at the real cause.
 */
export async function readJsonBody<T = any>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Server membalas bukan JSON (HTTP ${res.status}). Bila kode baru saja diperbarui, ` +
        'jalankan ulang server (npm run dev) agar rute API baru aktif.'
    );
  }
}

export async function postJson<T = any>(path: string, body: unknown): Promise<T> {
  return apiJson<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * The Google Drive OAuth token is a different credential from the Firebase ID
 * token, so it travels in its own header. `Authorization` is reserved for the
 * ID token that the server verifies.
 */
export function driveHeaders(driveToken?: string | null): Record<string, string> {
  return driveToken ? { 'X-Drive-Token': driveToken } : {};
}

/** Reads a Firebase ID token for transports that cannot set headers (WebSocket). */
export async function currentIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.');
  }
  return user.getIdToken();
}
