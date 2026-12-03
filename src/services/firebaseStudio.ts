import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AiProfile,
  ServerLimitsConfig,
  UsageLog,
  UserAccount,
  UserRole,
} from '../types/studio';
import {
  DEFAULT_AI_PROFILES,
  DEFAULT_SERVER_LIMITS,
  ROOT_ADMIN_EMAIL,
  getTodayDateKey,
  normalizeUserUsageForToday,
  sanitizeAiProfile,
} from '../utils/aiConfig';

export const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

const loginProvider = new GoogleAuthProvider();
loginProvider.addScope('openid');
loginProvider.addScope('email');
loginProvider.addScope('profile');

export function onStudioAuthChange(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export async function signInStudioAccount(): Promise<User> {
  const result = await signInWithPopup(auth, loginProvider);
  return result.user;
}

export async function signOutStudioAccount(): Promise<void> {
  await signOut(auth);
}

export function isRootAdminEmail(email?: string | null, emailVerified?: boolean): boolean {
  return Boolean(emailVerified && email?.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase());
}

export async function syncAndLoadUserAccount(
  user: User,
  limits: ServerLimitsConfig,
  preferredProfileId: string,
  preferredModel: string
): Promise<UserAccount> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const isRoot = isRootAdminEmail(user.email, user.emailVerified);

  if (isRoot) {
    const adminPath = `admins/${user.uid}`;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (!adminSnap.exists()) {
        await setDoc(doc(db, 'admins', user.uid), {
          uid: user.uid,
          email: (user.email || ROOT_ADMIN_EMAIL).slice(0, 200),
          grantedBy: 'root_bootstrap',
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, adminPath);
    }
  }

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (!snap.exists()) {
    const today = getTodayDateKey();
    const newAccountPayload = {
      uid: user.uid,
      email: (user.email || 'user@klip.ai').slice(0, 200),
      displayName: (user.displayName || user.email?.split('@')[0] || 'Kreator Klip AI').slice(0, 120),
      ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
      role: (isRoot ? 'admin' : 'user') as UserRole,
      isActive: true,
      activeAiProfileId: preferredProfileId || limits.defaultProfileId || 'gemini-default',
      activeModel: preferredModel || 'gemini-4-hydrogen',
      quotaTokensPerDay: limits.defaultTokensPerDay || DEFAULT_SERVER_LIMITS.defaultTokensPerDay,
      quotaAiJobsPerDay: limits.defaultAiJobsPerDay || DEFAULT_SERVER_LIMITS.defaultAiJobsPerDay,
      usageDate: today,
      tokensUsedToday: 0,
      aiJobsUsedToday: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, newAccountPayload);
      return {
        ...newAccountPayload,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  }

  const data = snap.data() as UserAccount;
  return {
    ...data,
    uid: user.uid,
  };
}

export async function bootstrapAdminDefaultsIfNeeded(): Promise<void> {
  try {
    const limitsSnap = await getDoc(doc(db, 'serverConfig', 'limits'));
    if (!limitsSnap.exists()) {
      await setDoc(doc(db, 'serverConfig', 'limits'), {
        ...DEFAULT_SERVER_LIMITS,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'serverConfig/limits');
  }

  for (const profile of DEFAULT_AI_PROFILES) {
    const path = `aiProfiles/${profile.id}`;
    try {
      const snap = await getDoc(doc(db, 'aiProfiles', profile.id));
      if (!snap.exists()) {
        await setDoc(doc(db, 'aiProfiles', profile.id), {
          ...profile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export function subscribeAiProfiles(
  isRootUser: boolean,
  onData: (profiles: AiProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const ref = collection(db, 'aiProfiles');
  const q = isRootUser ? ref : query(ref, where('enabled', '==', true));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as AiProfile);
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'aiProfiles');
    }
  );
}

export function subscribeServerLimits(
  onData: (limits: ServerLimitsConfig | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'serverConfig', 'limits'),
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as ServerLimitsConfig);
      } else {
        onData(null);
      }
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, 'serverConfig/limits');
    }
  );
}

export async function updateMyAiPreference(
  uid: string,
  activeAiProfileId: string,
  activeModel: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeAiProfileId: activeAiProfileId.slice(0, 80),
      activeModel: activeModel.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordAiUsageInFirestore(
  account: UserAccount,
  action: string,
  profileId: string,
  model: string,
  tokensEstimated: number
): Promise<UserAccount> {
  const today = getTodayDateKey();
  const normalized = normalizeUserUsageForToday(account, today);
  const nextTokens = Math.min(
    account.quotaTokensPerDay,
    normalized.tokensUsedToday + Math.max(0, Math.round(tokensEstimated))
  );
  const nextJobs = Math.min(account.quotaAiJobsPerDay, normalized.aiJobsUsedToday + 1);

  const userPath = `users/${account.uid}`;
  try {
    await updateDoc(doc(db, 'users', account.uid), {
      usageDate: today,
      tokensUsedToday: nextTokens,
      aiJobsUsedToday: nextJobs,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }

  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const logPath = `usageLogs/${logId}`;
  try {
    await setDoc(doc(db, 'usageLogs', logId), {
      id: logId,
      uid: account.uid,
      action: action.slice(0, 60),
      profileId: profileId.slice(0, 80),
      model: model.slice(0, 120),
      tokensEstimated: Math.max(0, Math.round(tokensEstimated)),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, logPath);
  }

  return {
    ...account,
    usageDate: today,
    tokensUsedToday: nextTokens,
    aiJobsUsedToday: nextJobs,
  };
}

export async function listMyUsageLogs(uid: string): Promise<UsageLog[]> {
  try {
    const q = query(collection(db, 'usageLogs'), where('uid', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UsageLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'usageLogs');
  }
}

/**
 * Re-reads the caller's account document.
 *
 * Quota counters are advanced by the server now (it is the only side that can be
 * trusted to enforce them), so the client refreshes rather than incrementing —
 * otherwise every AI job would be counted twice and halve the real allowance.
 */
export async function reloadUserAccount(uid: string): Promise<UserAccount | null> {
  try {
    const snap = await getDoc(doc(db, `users/${uid}`));
    return snap.exists() ? (snap.data() as UserAccount) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
}

export async function listAllUsers(): Promise<UserAccount[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs.map((d) => d.data() as UserAccount);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function adminUpdateUserAccount(
  target: UserAccount,
  patch: Partial<
    Pick<UserAccount, 'role' | 'isActive' | 'quotaTokensPerDay' | 'quotaAiJobsPerDay'>
  >,
  actorUid: string
): Promise<void> {
  const userPath = `users/${target.uid}`;
  try {
    await updateDoc(doc(db, 'users', target.uid), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }

  if (patch.role) {
    const adminPath = `admins/${target.uid}`;
    try {
      if (patch.role === 'admin') {
        await setDoc(doc(db, 'admins', target.uid), {
          uid: target.uid,
          email: target.email,
          grantedBy: actorUid,
          createdAt: serverTimestamp(),
        });
      } else if (target.email.toLowerCase() !== ROOT_ADMIN_EMAIL.toLowerCase()) {
        await deleteDoc(doc(db, 'admins', target.uid));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, adminPath);
    }
  }
}

export async function adminSaveAiProfile(raw: Partial<AiProfile>): Promise<AiProfile> {
  const clean = sanitizeAiProfile(raw);
  const path = `aiProfiles/${clean.id}`;
  try {
    const existingSnap = await getDoc(doc(db, 'aiProfiles', clean.id));
    if (existingSnap.exists()) {
      await updateDoc(doc(db, 'aiProfiles', clean.id), {
        name: clean.name,
        provider: clean.provider,
        baseUrl: clean.baseUrl,
        model: clean.model,
        availableModels: clean.availableModels,
        apiKeyEnvVar: clean.apiKeyEnvVar,
        vision: clean.vision,
        audio: clean.audio,
        enabled: clean.enabled,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'aiProfiles', clean.id), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return clean;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminDeleteAiProfile(profileId: string): Promise<void> {
  const path = `aiProfiles/${profileId}`;
  try {
    await deleteDoc(doc(db, 'aiProfiles', profileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminSaveServerLimits(limits: ServerLimitsConfig): Promise<void> {
  const path = 'serverConfig/limits';
  try {
    await setDoc(doc(db, 'serverConfig', 'limits'), {
      maxWorkers: Math.max(1, Math.min(16, Math.round(limits.maxWorkers))),
      maxJobsPerUser: Math.max(1, Math.min(20, Math.round(limits.maxJobsPerUser))),
      defaultTokensPerDay: Math.max(1000, Math.min(10000000, Math.round(limits.defaultTokensPerDay))),
      defaultAiJobsPerDay: Math.max(1, Math.min(1000, Math.round(limits.defaultAiJobsPerDay))),
      allowLinkDownload: Boolean(limits.allowLinkDownload),
      defaultProfileId: limits.defaultProfileId || 'gemini-default',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
