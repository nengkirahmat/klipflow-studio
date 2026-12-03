import fs from 'fs';
import { applicationDefault, initializeApp, type App } from 'firebase-admin/app';
import { getAuth as getAuthForApp, type Auth } from 'firebase-admin/auth';
import { getFirestore as getFirestoreForApp, type Firestore } from 'firebase-admin/firestore';

/**
 * Firebase Admin bootstrap.
 *
 * ID-token verification and every Firestore read/write on the server go through
 * here. Credentials come from the standard GOOGLE_APPLICATION_CREDENTIALS
 * environment variable pointing at a service account JSON kept outside the repo.
 *
 * The server runs in "strict" mode: when credentials are absent it refuses every
 * guarded API call with 503 rather than quietly serving unauthenticated traffic.
 */
let app: App | null = null;
let initError: string | null = null;
let databaseId = '';

export const ADMIN_SETUP_HELP = [
  'Firebase Admin belum dikonfigurasi, sehingga semua endpoint API ditolak (503).',
  'Langkah perbaikan:',
  '  1. Firebase Console -> Project Settings -> Service Accounts -> Generate new private key.',
  '  2. Simpan JSON-nya di luar folder repo ini.',
  '  3. Set GOOGLE_APPLICATION_CREDENTIALS=<path ke JSON tersebut> lalu jalankan ulang server.',
].join('\n');

export function initFirebaseAdmin(
  projectId: string,
  firestoreDatabaseId = ''
): { ready: boolean; error: string | null } {
  if (app) return { ready: true, error: null };
  if (initError) return { ready: false, error: initError };

  if (!projectId) {
    initError = 'projectId Firebase tidak ditemukan pada firebase-applet-config.json.';
    return { ready: false, error: initError };
  }

  const credentialsPath = String(process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (!credentialsPath) {
    initError = 'GOOGLE_APPLICATION_CREDENTIALS belum diset.';
    return { ready: false, error: initError };
  }
  if (!fs.existsSync(credentialsPath)) {
    initError = `Berkas kredensial tidak ditemukan di "${credentialsPath}".`;
    return { ready: false, error: initError };
  }

  try {
    app = initializeApp({ credential: applicationDefault(), projectId });
    databaseId = firestoreDatabaseId.trim();
    return { ready: true, error: null };
  } catch (err: any) {
    initError = err?.message || 'Gagal menginisialisasi Firebase Admin.';
    return { ready: false, error: initError };
  }
}

export function isAdminReady(): boolean {
  return app !== null;
}

export function getAdminInitError(): string | null {
  return initError;
}

export function getAdminAuth(): Auth | null {
  return app ? getAuthForApp(app) : null;
}

export function getAdminDb(): Firestore | null {
  if (!app) return null;
  // This project keeps its data in a named Firestore database, not `(default)`.
  // Targeting the wrong one fails every read with gRPC NOT_FOUND (code 5).
  return databaseId ? getFirestoreForApp(app, databaseId) : getFirestoreForApp(app);
}
