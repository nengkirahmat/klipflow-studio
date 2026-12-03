import { getAdminDb } from './firebaseAdmin.ts';

/**
 * Ownership records for uploaded/generated media.
 *
 * The app previously persisted no asset metadata at all — assets lived only in
 * browser memory, so a page reload emptied the media bin, and the server had no
 * record of who owned which file. Every asset now gets an owner document at
 * `users/{uid}/assets/{assetId}`, which is both the durable library and the
 * source of truth for access control.
 */
export type AssetKind = 'video' | 'audio' | 'image';

export interface AssetRecord {
  id: string;
  uid: string;
  name: string;
  kind: AssetKind;
  source: string;
  bucket: string;
  serverFileId: string;
  url: string;
  duration: number;
  width?: number;
  height?: number;
  sizeBytes?: number;
  mimeType?: string;
  renderSummary?: string;
  createdAt: number;
}

/** Strips fields Firestore rejects (undefined) and returns a writable document. */
function toFirestoreDoc(record: AssetRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export async function recordAsset(record: AssetRecord): Promise<void> {
  const db = getAdminDb();
  if (!db) return;
  await db.doc(`users/${record.uid}/assets/${record.id}`).set(toFirestoreDoc(record));
}

export async function listAssets(uid: string): Promise<AssetRecord[]> {
  const db = getAdminDb();
  if (!db) return [];
  const snap = await db.collection(`users/${uid}/assets`).orderBy('createdAt', 'desc').limit(500).get();
  return snap.docs.map((doc: { data(): unknown }) => doc.data() as AssetRecord);
}

export async function deleteAsset(uid: string, assetId: string): Promise<void> {
  const db = getAdminDb();
  if (!db) return;
  await db.doc(`users/${uid}/assets/${assetId}`).delete();
  // The transcript belongs to the asset; leaving it behind would resurrect stale
  // segments if an id were ever reused.
  await db.doc(`users/${uid}/transcripts/${assetId}`).delete().catch(() => {});
}

export interface StoredSegment {
  id: string;
  start: number;
  end: number;
  text: string;
}

/**
 * Transcripts are persisted per asset.
 *
 * The klipai project writes transcript.json next to the video, which is why its
 * moment search always has material to work with. Here the transcript lived only
 * in browser memory, so a reload (or a sign-out, which clears the workspace)
 * left the model with an empty timeline — and it would answer with an empty
 * array, appearing as "no results" with no error at all.
 *
 * Stored in its own document rather than on the asset, because a long video's
 * transcript can approach the 1 MiB document limit and the asset list is read on
 * every sign-in.
 */
export async function saveTranscript(
  uid: string,
  assetId: string,
  segments: StoredSegment[]
): Promise<void> {
  const db = getAdminDb();
  if (!db || !assetId) return;
  await db.doc(`users/${uid}/transcripts/${assetId}`).set({
    assetId,
    uid,
    segments,
    updatedAt: Date.now(),
  });
}

export async function loadTranscript(uid: string, assetId: string): Promise<StoredSegment[]> {
  const db = getAdminDb();
  if (!db || !assetId) return [];
  const snap = await db.doc(`users/${uid}/transcripts/${assetId}`).get();
  if (!snap.exists) return [];
  const data = snap.data() as any;
  const segments = Array.isArray(data?.segments) ? data.segments : [];
  return segments
    .map((s: any) => ({
      id: String(s?.id ?? ''),
      start: Number(s?.start) || 0,
      end: Number(s?.end) || 0,
      text: String(s?.text ?? ''),
    }))
    .filter((s: StoredSegment) => s.text.trim().length > 0);
}
