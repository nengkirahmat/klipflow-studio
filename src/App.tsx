/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopNav } from './components/TopNav';
import { MediaBin } from './components/MediaBin';
import { CanvasPreview } from './components/CanvasPreview';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelineEditor } from './components/TimelineEditor';
import { TranscriptView } from './components/TranscriptView';
import { PhotoEditorView } from './components/PhotoEditorView';
import { MomentsView } from './components/MomentsView';
import { ExportView } from './components/ExportView';
import { SettingsView } from './components/SettingsView';
import { AdminView } from './components/AdminView';
import { DriveModal } from './components/DriveModal';
import { LiveAssistantModal } from './components/LiveAssistantModal';
import { DEFAULT_STUDIO_SETTINGS } from './utils/demoData';
import {
  DEFAULT_AI_PROFILES,
  DEFAULT_SERVER_LIMITS,
  checkDailyQuota,
  resolveActiveProfileAndModel,
} from './utils/aiConfig';
import {
  DEFAULT_CROP,
  DEFAULT_FILTERS,
  findActiveClipsAtTime,
  getTimelineDuration,
  keepOnlyTimeRange,
  mergeAdjacentClips,
  packTrackSequential,
  removeTimeRange,
  reorderTrackClips,
  splitClipAtTime,
  splitClipsAtRange,
} from './utils/timeline';
import type { TimeRange } from './utils/timeline';
import {
  canRedo,
  canUndo,
  createHistory,
  isSameSnapshot,
  recordChange,
  redoHistory,
  undoHistory,
} from './utils/history';
import type { History, StudioSnapshot } from './utils/history';
import {
  applySegmentBounds,
  freeTextSlot,
  keepOnlyRangeFromSegments,
  removeRangeFromSegments,
  removeSegmentById,
} from './utils/timelineDrag';
import {
  initDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
} from './services/firebaseDrive';
import { apiFetch } from './services/apiClient';
import {
  adminDeleteAiProfile,
  adminSaveAiProfile,
  adminSaveServerLimits,
  adminUpdateUserAccount,
  bootstrapAdminDefaultsIfNeeded,
  isRootAdminEmail,
  listAllUsers,
  listMyUsageLogs,
  onStudioAuthChange,
  reloadUserAccount,
  signInStudioAccount,
  signOutStudioAccount,
  subscribeAiProfiles,
  subscribeServerLimits,
  syncAndLoadUserAccount,
  updateMyAiPreference,
} from './services/firebaseStudio';
import type {
  AiProfile,
  AspectRatioMode,
  ImageOverlay,
  MediaAsset,
  OriginalAudioMix,
  ServerLimitsConfig,
  StudioSettings,
  StudioTab,
  TextStyleOverride,
  TimelineClip,
  TranscriptSegment,
  UsageLog,
  UserAccount,
  ViralMoment,
} from './types/studio';

const SETTINGS_STORAGE_KEY = 'klip_ai_studio_settings_v1';
const THEME_STORAGE_KEY = 'klip_ai_studio_theme_v1';

/** One undoable step of the Studio's edit surface. */
type StudioDoc = StudioSnapshot<TimelineClip, TranscriptSegment, ImageOverlay> & {
  overlays: ImageOverlay[];
};

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [settings, setSettings] = useState<StudioSettings>(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) return { ...DEFAULT_STUDIO_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_STUDIO_SETTINGS;
  });

  // Media starts empty. Everything displayed must belong to the signed-in user
  // and arrives from /api/assets. Seeding DEMO_ASSETS here made the library look
  // populated even when signed out, and the contents survived sign-out.
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [clips, setClips] = useState<TimelineClip[]>([]);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  /** Pictures composited over the video on the G1 track. */
  const [overlays, setOverlays] = useState<ImageOverlay[]>([]);
  /**
   * Which library asset the loaded transcript was transcribed from. Subtitles
   * are "bawaan" of one video, so when that video leaves the timeline they are
   * cleared with it instead of lingering over an empty track.
   */
  const [segmentsAssetId, setSegmentsAssetId] = useState<string | null>(null);
  const [moments, setMoments] = useState<ViralMoment[]>([]);

  const [aspect, setAspect] = useState<AspectRatioMode>('landscape');
  const [playhead, setPlayhead] = useState<number>(0);
  const [seekVersion, setSeekVersion] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const livePlayheadRef = useRef<number>(0);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);  const [selectedForMergeIds, setSelectedForMergeIds] = useState<string[]>([]);
  /**
   * The marked section of the timeline ("rentang"), set by Tandai Masuk/Keluar,
   * Shift+drag on the ruler, or the timecode fields, and acted on by the range
   * buttons. Null means nothing is marked, which is how the Studio starts.
   */
  const [cutRange, setCutRange] = useState<TimeRange | null>(null);

  /**
   * Undo/redo for every timeline edit.
   *
   * `history` holds the states before and after the present one; `docRef` is the
   * last document the recorder saw, and `appliedDocRef` marks a document that is
   * being installed by undo/redo so the recorder does not mistake it for a fresh
   * edit. See the recording effect below for how a change becomes one step.
   */
  const [history, setHistory] = useState<History<StudioDoc>>(() =>
    createHistory<StudioDoc>()
  );
  const docRef = useRef<StudioDoc>({ clips, segments, segmentsAssetId, overlays });
  const appliedDocRef = useRef<StudioDoc | null>(null);
  const [uploading, setUploading] = useState(false);

  // Google Drive Auth (in-memory token only)
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [liveModalOpen, setLiveModalOpen] = useState(false);
  const [driveUserEmail, setDriveUserEmail] = useState<string | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);

  // Studio User Account, RBAC, AI Profiles & Quotas
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [aiProfiles, setAiProfiles] = useState<AiProfile[]>(DEFAULT_AI_PROFILES);
  const [serverLimits, setServerLimits] = useState<ServerLimitsConfig>(DEFAULT_SERVER_LIMITS);
  const [usersList, setUsersList] = useState<UserAccount[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usageLogs, setUsageLogs] = useState<UsageLog[]>([]);

  const isRootUser = useMemo(
    () => Boolean(userAccount && isRootAdminEmail(userAccount.email, true)),
    [userAccount]
  );
  const isAdmin = useMemo(
    () => Boolean(userAccount && (userAccount.role === 'admin' || isRootUser)),
    [isRootUser, userAccount]
  );

  const activeAiConfig = useMemo(
    () =>
      resolveActiveProfileAndModel(
        aiProfiles,
        settings.activeAiProfileId,
        settings.activeModel
      ),
    [aiProfiles, settings.activeAiProfileId, settings.activeModel]
  );

  const duration = useMemo(() => {
    const clipEnd = getTimelineDuration(clips);
    const overlayEnd = overlays.reduce(
      (max, overlay) => Math.max(max, overlay.timelineStart + overlay.duration),
      0
    );
    return Math.max(1, clipEnd, overlayEnd);
  }, [clips, overlays]);

  // Sync dark class & persistence
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Firebase Auth listener for Google Drive
  useEffect(() => {
    const unsub = initDriveAuth(
      (user, token) => {
        setDriveUserEmail(user.email || user.displayName || 'Akun Google');
        if (token) setDriveAccessToken(token);
      },
      () => {
        setDriveUserEmail(null);
        setDriveAccessToken(null);
      }
    );
    return () => unsub();
  }, []);

  /** Moves the playhead and asks the preview canvas to seek to it. */
  const seekPlayheadTo = useCallback((time: number) => {
    const at = Math.max(0, time);
    livePlayheadRef.current = at;
    setPlayhead(Number(at.toFixed(2)));
    setSeekVersion((v) => v + 1);
  }, []);

  /**
   * Records every timeline edit so it can be undone.
   *
   * The Studio's edit surface is the three values below — the timeline, the
   * subtitles, and which asset those subtitles came from — so watching them here
   * covers every way they can change: the toolbar buttons, clip trimming, the
   * range cuts, reordering, filters, and edits made from the other tabs. Edits
   * that land together (a "Buang Rentang" cuts clips and slides the subtitles in
   * the same breath) become one step, and a burst inside the coalesce window — a
   * slider drag — folds into one step too.
   */
  useEffect(() => {
    const next: StudioDoc = { clips, segments, segmentsAssetId, overlays };
    const previous = docRef.current;
    docRef.current = next;

    // Undo/redo writing a snapshot the recorder already holds is not a new edit.
    const applied = appliedDocRef.current;
    if (applied && isSameSnapshot(applied, next)) {
      appliedDocRef.current = null;
      return;
    }
    if (isSameSnapshot(previous, next)) return;

    setHistory((h) => recordChange(h, previous, next, Date.now()));
  }, [clips, segments, segmentsAssetId, overlays]);

  /** A selection can disappear through a delete, an undo, or an asset removal. */
  useEffect(() => {
    if (selectedOverlayId && !overlays.some((overlay) => overlay.id === selectedOverlayId)) {
      setSelectedOverlayId(null);
    }
  }, [overlays, selectedOverlayId]);

  /** Installs a snapshot wholesale, flagged so the recorder lets it through. */
  const applyDoc = useCallback((doc: StudioDoc) => {
    appliedDocRef.current = doc;
    setClips(doc.clips);
    setSegments(doc.segments);
    setSegmentsAssetId(doc.segmentsAssetId);
    setOverlays(doc.overlays);
  }, []);

  /**
   * Forgets the recorded steps — used at a session boundary, where the states
   * being stepped back to belong to an account that has just left.
   */
  const resetHistory = useCallback(() => {
    setHistory(createHistory<StudioDoc>());
  }, []);

  const canUndoEdit = canUndo(history);
  const canRedoEdit = canRedo(history);

  /**
   * Puts an undone/redone snapshot back on screen. The selection and the playhead
   * come along, so the editor never points at a clip the step removed or at a
   * second past the end of the restored timeline.
   */
  const restoreDoc = useCallback(
    (doc: StudioDoc) => {
      applyDoc(doc);
      setSelectedClipId((current) =>
        current && doc.clips.some((c) => c.id === current) ? current : null
      );
      setSelectedForMergeIds((ids) => ids.filter((id) => doc.clips.some((c) => c.id === id)));
      setSelectedOverlayId((current) =>
        current && doc.overlays.some((o) => o.id === current) ? current : null
      );
      const restoredDuration = Math.max(
        1,
        getTimelineDuration(doc.clips),
        ...doc.overlays.map((o) => o.timelineStart + o.duration)
      );
      if (livePlayheadRef.current > restoredDuration) seekPlayheadTo(restoredDuration);
    },
    [applyDoc, seekPlayheadTo]
  );

  const handleUndo = useCallback(() => {
    const step = undoHistory(history, docRef.current);
    if (!step.state) return;
    setHistory(step.history);
    restoreDoc(step.state);
  }, [history, restoreDoc]);

  const handleRedo = useCallback(() => {
    const step = redoHistory(history, docRef.current);
    if (!step.state) return;
    setHistory(step.history);
    restoreDoc(step.state);
  }, [history, restoreDoc]);

  // Ctrl/Cmd+Z, and Ctrl/Cmd+Shift+Z or Ctrl+Y to redo, anywhere outside a text
  // field — a field keeps its own undo.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (typing || !(event.ctrlKey || event.metaKey)) return;

      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  /**
   * Empties everything that belongs to a user session: the media library, the
   * timeline and any transcript/moment results. Called on sign-out and before
   * loading a session, so one account's media can never linger into another's.
   *
   * The reset goes through `applyDoc` and clears the undo stacks, so stepping
   * back after signing out cannot resurrect the previous session's timeline.
   */
  const clearUserWorkspace = useCallback(() => {
    setAssets([]);
    applyDoc({ clips: [], segments: [], segmentsAssetId: null, overlays: [] });
    resetHistory();
    setMoments([]);
    setSelectedClipId(null);
    setSelectedSegmentId(null);
    setSelectedOverlayId(null);
    setSelectedForMergeIds([]);
    setPlayhead(0);
    setPlaying(false);
  }, [applyDoc, resetHistory]);

  // Tracks which account the on-screen workspace belongs to. onAuthStateChanged
  // also fires on ID-token refresh, so clearing on every event would wipe the
  // timeline mid-session; only a genuine account change should reset it.
  const workspaceOwnerRef = useRef<string | null>(null);

  // Gemini models discovered from the live API. Kept in a ref so both the profile
  // subscription and the post-login fetch can layer them onto whatever list
  // Firestore hands back, whichever arrives last.
  const geminiModelsRef = useRef<string[]>([]);

  /** Adds the API-discovered Gemini models on top of a profile list. */
  const withDiscoveredModels = (profiles: AiProfile[]): AiProfile[] => {
    const discovered = geminiModelsRef.current;
    if (discovered.length === 0) return profiles;
    return profiles.map((p) =>
      p.provider === 'gemini'
        ? { ...p, availableModels: Array.from(new Set([...p.availableModels, ...discovered])) }
        : p
    );
  };

  // Firebase Auth + Firestore RBAC & AI Profiles listener
  useEffect(() => {
    let unsubProfiles: (() => void) | null = null;
    let unsubLimits: (() => void) | null = null;

    const unsubAuth = onStudioAuthChange(async (fbUser) => {
      if (unsubProfiles) {
        unsubProfiles();
        unsubProfiles = null;
      }
      if (unsubLimits) {
        unsubLimits();
        unsubLimits = null;
      }

      if (!fbUser || !fbUser.emailVerified) {
        setUserAccount(null);
        setAiProfiles(DEFAULT_AI_PROFILES);
        setServerLimits(DEFAULT_SERVER_LIMITS);
        setUsersList([]);
        setUsageLogs([]);
        // Media must not outlive the session that produced it.
        workspaceOwnerRef.current = null;
        geminiModelsRef.current = [];
        clearUserWorkspace();
        return;
      }

      // Only wipe when a different account takes over the workspace. A repeat
      // event for the same user (token refresh) leaves the timeline untouched.
      const isNewSession = workspaceOwnerRef.current !== fbUser.uid;
      workspaceOwnerRef.current = fbUser.uid;
      if (isNewSession) {
        clearUserWorkspace();
      }

      const rootFlag = isRootAdminEmail(fbUser.email, fbUser.emailVerified);
      try {
        const account = await syncAndLoadUserAccount(
          fbUser,
          DEFAULT_SERVER_LIMITS,
          settings.activeAiProfileId,
          settings.activeModel
        );
        setUserAccount(account);
        setSettings((prev) => ({
          ...prev,
          activeAiProfileId: account.activeAiProfileId || prev.activeAiProfileId,
          activeModel: account.activeModel || prev.activeModel,
        }));

        if (account.role === 'admin' || rootFlag) {
          await bootstrapAdminDefaultsIfNeeded();
        }

        unsubLimits = subscribeServerLimits((limits) => {
          if (limits) setServerLimits(limits);
        });

        unsubProfiles = subscribeAiProfiles(rootFlag, (profiles) => {
          if (profiles.length > 0) setAiProfiles(withDiscoveredModels(profiles));
        });

        const logs = await listMyUsageLogs(fbUser.uid).catch(() => []);
        setUsageLogs(logs);

        // Load this user's own media library. The server is the source of truth,
        // so the list is replaced rather than merged into whatever was on screen.
        if (isNewSession) {
          try {
            const assetsRes = await apiFetch('/api/assets');
            if (assetsRes.ok) {
              const payload = await assetsRes.json();
              const restored: MediaAsset[] = Array.isArray(payload?.assets) ? payload.assets : [];
              setAssets(restored);
            }
          } catch {
            // A failed library load must not block sign-in.
          }
        }

        // Ask the API which Gemini models this key can actually use, so the model
        // selector reflects reality rather than a list baked in at build time.
        if (isNewSession) {
          try {
            const modelsRes = await apiFetch('/api/ai/models', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                profileId: account.activeAiProfileId,
                model: account.activeModel,
              }),
            });
            if (modelsRes.ok) {
              const payload = await modelsRes.json();
              const discovered: string[] = Array.isArray(payload?.models) ? payload.models : [];
              if (payload?.source === 'gemini' && discovered.length > 0) {
                geminiModelsRef.current = discovered;
                setAiProfiles((prev) => withDiscoveredModels(prev));
              }
            }
          } catch {
            // Non-fatal: the profile's own list remains in effect.
          }
        }

        if (rootFlag) {
          setLoadingUsers(true);
          listAllUsers()
            .then((all) => setUsersList(all))
            .catch(() => setUsersList([account]))
            .finally(() => setLoadingUsers(false));
        } else if (account.role === 'admin') {
          setUsersList([account]);
        }
      } catch (err) {
        console.error('Gagal menyinkronkan profil pengguna:', err);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfiles) unsubProfiles();
      if (unsubLimits) unsubLimits();
    };
  }, []);

  const handleSeek = useCallback(
    (time: number) => seekPlayheadTo(Math.max(0, Math.min(duration, time))),
    [duration, seekPlayheadTo]
  );

  const handleSyncPlayheadUi = useCallback((time: number) => {
    setPlayhead(Number(time.toFixed(2)));
  }, []);

  const handlePlaybackEnded = useCallback(() => {
    livePlayheadRef.current = 0;
    setPlayhead(0);
    setPlaying(false);
    setSeekVersion((v) => v + 1);
  }, []);

  // When toggling pause, snap React playhead state to exact live ref
  const handleTogglePlay = useCallback(() => {
    setPlaying((prev) => {
      if (prev) {
        setPlayhead(Number(livePlayheadRef.current.toFixed(2)));
      }
      return !prev;
    });
  }, []);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) || null,
    [clips, selectedClipId]
  );

  const activeVideoAssetUrl = useMemo(() => {
    const frame = findActiveClipsAtTime(clips, playhead);
    const target = selectedClip?.track === 'video' ? selectedClip : frame.videoClip;
    if (!target) return assets.find((a) => a.kind === 'video')?.url || null;
    return assets.find((a) => a.id === target.assetId)?.url || null;
  }, [assets, clips, playhead, selectedClip]);

  const handleUploadFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    try {
      for (const f of files) {
        const form = new FormData();
        form.append('file', f);
        const res = await apiFetch('/api/upload', { method: 'POST', body: form });
        const data = await res.json();
        if (res.ok && data.asset) {
          setAssets((prev) => [data.asset, ...prev]);
        }
      }
    } finally {
      setUploading(false);
    }
  }, []);

  /**
   * Adds a picture to its own G1 track at the playhead.
   *
   * An image is an overlay here, not a background clip: it starts at a default
   * 35% width in the middle of the frame, and the user moves/resizes it on the
   * preview (or times it on the G1 track) from there.
   */
  const handleAddImageOverlay = useCallback((asset: MediaAsset, startAt?: number) => {
    const start = Math.max(
      0,
      Number.isFinite(startAt) ? Number(startAt) : livePlayheadRef.current
    );
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const overlay: ImageOverlay = {
      id,
      assetId: asset.id,
      name: asset.name.replace(/\.[^/.]+$/, ''),
      timelineStart: Number(start.toFixed(2)),
      duration: 5,
      width: 0.35,
      x: 0.5,
      y: 0.5,
    };
    setOverlays((prev) => [...prev, overlay]);
    setSelectedOverlayId(id);
    setSelectedClipId(null);
    setSelectedSegmentId(null);
    return id;
  }, []);

  const handleAddAssetToTimeline = useCallback(
    (asset: MediaAsset, forcedTrack?: 'video' | 'audio' | 'image') => {
      // Images belong on the overlay track by default; only an explicit drop on
      // V1 turns one into a background clip.
      if (asset.kind === 'image' && (!forcedTrack || forcedTrack === 'image')) {
        handleAddImageOverlay(asset);
        return;
      }
      const track: 'video' | 'audio' =
        forcedTrack === 'audio' || asset.kind === 'audio' ? 'audio' : 'video';
      setClips((prev) => {
        const sameTrack = prev.filter((c) => c.track === track);
        const endCursor =
          sameTrack.length > 0
            ? Math.max(...sameTrack.map((c) => c.timelineStart + c.duration))
            : 0;
        const clipDur = Math.max(1, asset.duration || 5);
        const newClip: TimelineClip = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          assetId: asset.id,
          name: asset.name.replace(/\.[^/.]+$/, ''),
          track,
          timelineStart: Number(endCursor.toFixed(2)),
          duration: clipDur,
          sourceIn: 0,
          sourceOut: clipDur,
          volume: track === 'audio' ? 0.3 : 1,
          muted: false,
          transitionIn: track === 'video' && sameTrack.length > 0 ? 'crossfade' : 'none',
          transitionDuration: 0.5,
          crop: { ...DEFAULT_CROP, aspect },
          filters: { ...DEFAULT_FILTERS },
        };
        setSelectedClipId(newClip.id);
        return [...prev, newClip];
      });
    },
    [aspect, handleAddImageOverlay]
  );

  const handleDropAssetToTrack = useCallback(
    (assetId: string, track: 'video' | 'audio' | 'image') => {
      const asset = assets.find((a) => a.id === assetId);
      if (asset) handleAddAssetToTimeline(asset, track);
    },
    [assets, handleAddAssetToTimeline]
  );

  /**
   * Transcript ownership.
   *
   * A transcript describes one video, so the screens that produce one report
   * which asset it belongs to; calls that merely edit the segments they already
   * have pass no id and keep the current owner.
   *
   * The array reported here is taken as the whole truth for the track: a screen
   * editing the lines it was handed returns them, and one producing a fresh
   * transcript merges in the hand-typed lines itself (see `keepManualLines`)
   * before reporting, since only it knows the transcript is new.
   */
  const handleChangeSegments = useCallback(
    (next: TranscriptSegment[], sourceAssetId?: string | null) => {
      setSegments(next);
      if (sourceAssetId !== undefined) setSegmentsAssetId(sourceAssetId);
    },
    []
  );

  /**
   * Adds a line of text to the T1 track at the playhead — no transcript and no
   * source video needed. It starts empty rather than with placeholder wording, so
   * nothing can reach the export just because it was never typed over; the
   * timeline draws an empty line as "Tulis teks…" instead.
   *
   * Returns the new id so the timeline can select it and put the cursor in the
   * text field straight away.
   */
  const handleAddTextSegment = useCallback(
    (start: number, durationSeconds: number): string => {
      const id = `text_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setSegments((prev) => {
        const slot = freeTextSlot(prev, start, durationSeconds);
        return [...prev, { id, start: slot.start, end: slot.end, text: '', source: 'manual' }];
      });
      return id;
    },
    []
  );

  const handleUpdateSegmentText = useCallback((segmentId: string, text: string) => {
    setSegments((prev) =>
      prev.map((seg) =>
        // The typed words replace the transcribed ones, so the per-word timings
        // no longer describe this line and must be dropped.
        seg.id === segmentId ? { ...seg, text, words: undefined } : seg
      )
    );
  }, []);

  /**
   * Updates one line's look (font, size, colour, position).
   *
   * Patches merge into whatever the line already has, so the timeline can send
   * a single field per control and the preview's drag can send just `x`/`y`.
   */
  const handleUpdateSegmentStyle = useCallback(
    (segmentId: string, patch: TextStyleOverride) => {
      setSegments((prev) =>
        prev.map((seg) =>
          seg.id === segmentId ? { ...seg, style: { ...seg.style, ...patch } } : seg
        )
      );
    },
    []
  );

  /** Moves/resizes one picture overlay (position drag or numeric controls). */
  const handleUpdateOverlay = useCallback(
    (overlayId: string, patch: Partial<ImageOverlay>) => {
      setOverlays((prev) =>
        prev.map((overlay) =>
          overlay.id === overlayId ? { ...overlay, ...patch } : overlay
        )
      );
    },
    []
  );

  const handleDeleteOverlay = useCallback((overlayId: string) => {
    setOverlays((prev) => {
      const next = prev.filter((overlay) => overlay.id !== overlayId);
      return next.length === prev.length ? prev : next;
    });
    setSelectedOverlayId((prev) => (prev === overlayId ? null : prev));
  }, []);

  /**
   * Subtitles are "bawaan" of the video they were transcribed from: once that
   * video is no longer on the timeline, the transcript is cleared with it so
   * track T1 (and the export) never carries text with nothing to sit on.
   *
   * This watches the timeline rather than each delete button, so every way a
   * clip can leave — Hapus, deleting the asset from the library, anything added
   * later — is covered. The ref remembers that the video really was on the
   * timeline, so transcribing a clip that was never added is left alone.
   */
  const transcriptPresenceRef = useRef<{ assetId: string | null; wasOnTimeline: boolean }>({
    assetId: null,
    wasOnTimeline: false,
  });

  useEffect(() => {
    if (!segmentsAssetId) return;
    const seen = transcriptPresenceRef.current;
    const present = clips.some((c) => c.assetId === segmentsAssetId);

    if (seen.assetId !== segmentsAssetId) {
      // A different transcript was just produced; start tracking its own video.
      transcriptPresenceRef.current = { assetId: segmentsAssetId, wasOnTimeline: present };
      return;
    }
    if (present) {
      transcriptPresenceRef.current = { assetId: segmentsAssetId, wasOnTimeline: true };
      return;
    }
    if (seen.wasOnTimeline) {
      transcriptPresenceRef.current = { assetId: null, wasOnTimeline: false };
      // Only the transcribed lines belong to that video. Text typed by hand on
      // the T1 track is not a by-product of the video and stays put.
      setSegments((prev) => prev.filter((seg) => seg.source === 'manual'));
      setSegmentsAssetId(null);
    }
  }, [clips, segmentsAssetId]);

  /**
   * Deletes an asset from the library and the timeline.
   *
   * The deletion is persisted server-side; removing it only from React state
   * left the Firestore record in place, so the asset came back on the next
   * sign-in.
   */
  const handleDeleteAsset = useCallback(
    async (assetId: string) => {
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      // Clips referencing a deleted asset would fail at export ("sumber media
      // tidak ditemukan"), so they are dropped together with it.
      const doomedClipIds = new Set(
        clips.filter((c) => c.assetId === assetId).map((c) => c.id)
      );
      setClips((prev) => prev.filter((c) => c.assetId !== assetId));
      // Pictures on the G1 track reference the asset too; leaving them behind
      // would render nothing (or fail) once the file is gone.
      setOverlays((prev) => prev.filter((overlay) => overlay.assetId !== assetId));
      setSelectedForMergeIds((ids) => ids.filter((id) => !doomedClipIds.has(id)));
      setSelectedClipId((prev) => (prev && doomedClipIds.has(prev) ? null : prev));

      try {
        const res = await apiFetch(`/api/assets/${encodeURIComponent(assetId)}`, {
          method: 'DELETE',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        console.error('Gagal menghapus aset di server, menyinkronkan ulang pustaka:', err);
        // Re-sync so what is on screen matches what the server actually kept.
        try {
          const res = await apiFetch('/api/assets');
          if (res.ok) {
            const payload = await res.json();
            setAssets(Array.isArray(payload?.assets) ? payload.assets : []);
          }
        } catch {
          // Leave the optimistic state; the next sign-in will resync.
        }
      }
    },
    [clips]
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const splitAt = livePlayheadRef.current;
    setClips((prev) => {
      const target =
        prev.find(
          (c) =>
            c.id === selectedClipId &&
            splitAt > c.timelineStart + 0.5 &&
            splitAt < c.timelineStart + c.duration - 0.5
        ) ||
        prev.find(
          (c) =>
            c.track === 'video' &&
            splitAt > c.timelineStart + 0.5 &&
            splitAt < c.timelineStart + c.duration - 0.5
        );
      if (!target) return prev;
      return splitClipAtTime(prev, target.id, splitAt);
    });
  }, [selectedClipId]);

  /**
   * Range edits — the answer to "potong bagian tertentu".
   *
   * The two edges of the marked section are cut into the clips first, so the
   * range lands on clip boundaries wherever they fall. "Bagi" keeps every piece,
   * "Buang" drops what is between the edges and slides the rest left to close
   * the hole, and "Sisakan" keeps only the marked part, moved back to 0.
   * Subtitles on T1 make the same move, so text stays on the words it came from.
   */
  const handleSplitCutRange = useCallback(() => {
    if (!cutRange) return;
    setClips((prev) => splitClipsAtRange(prev, cutRange));
  }, [cutRange]);

  const handleRemoveCutRange = useCallback(() => {
    const range = cutRange;
    if (!range) return;
    setClips((prev) => {
      const next = removeTimeRange(prev, range);
      setSelectedClipId((current) =>
        current && next.some((c) => c.id === current) ? current : null
      );
      setSelectedForMergeIds((ids) => ids.filter((id) => next.some((c) => c.id === id)));
      return next;
    });
    setSegments((prev) => removeRangeFromSegments(prev, range));
    setCutRange(null);
    // Park the playhead on the join, where the two sides of the cut meet.
    handleSeek(range.start);
  }, [cutRange, handleSeek]);

  const handleKeepCutRange = useCallback(() => {
    const range = cutRange;
    if (!range) return;
    setClips((prev) => {
      const next = keepOnlyTimeRange(prev, range);
      const firstVideo = next
        .filter((c) => c.track === 'video')
        .sort((a, b) => a.timelineStart - b.timelineStart)[0];
      setSelectedClipId(firstVideo?.id ?? next[0]?.id ?? null);
      setSelectedForMergeIds([]);
      return next;
    });
    setSegments((prev) => keepOnlyRangeFromSegments(prev, range));
    setCutRange(null);
    handleSeek(0);
  }, [cutRange, handleSeek]);

  const handleMergeSelected = useCallback(() => {
    setClips((prev) => {
      const vIds = prev
        .filter((c) => c.track === 'video')
        .sort((a, b) => a.timelineStart - b.timelineStart)
        .map((c) => c.id);
      const ids = selectedForMergeIds.length >= 2 ? selectedForMergeIds : vIds;
      if (ids.length < 2) return prev;
      setSelectedForMergeIds([]);
      return mergeAdjacentClips(prev, ids);
    });
  }, [selectedForMergeIds]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedClipId) return;
    setClips((prev) => {
      const target = prev.find((c) => c.id === selectedClipId);
      if (!target) return prev;
      const trackClips = prev.filter((c) => c.track === target.track);
      const endPos = Math.max(...trackClips.map((c) => c.timelineStart + c.duration), 0);
      const copy: TimelineClip = {
        ...target,
        id: `clip_${Date.now()}_dup`,
        name: `${target.name} (Salinan)`,
        timelineStart: Number(endPos.toFixed(2)),
      };
      setSelectedClipId(copy.id);
      return [...prev, copy];
    });
  }, [selectedClipId]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedClipId) return;
    setClips((prev) => {
      const packedV = packTrackSequential(
        prev.filter((c) => c.id !== selectedClipId),
        'video'
      );
      setSelectedClipId(packedV.find((c) => c.track === 'video')?.id || packedV[0]?.id || null);
      return packedV;
    });
    setSelectedForMergeIds((prev) => prev.filter((id) => id !== selectedClipId));
  }, [selectedClipId]);

  const handleUpdateClip = useCallback(
    (clipId: string, updater: (prev: TimelineClip) => TimelineClip) => {
      let nextMode: 'crop' | 'fit' | null = null;
      setClips((prev) =>
        prev.map((c) => {
          if (c.id !== clipId) return c;
          const updated = updater(c);
          if (updated.crop.mode !== c.crop.mode) nextMode = updated.crop.mode;
          return updated;
        })
      );
      if (nextMode) {
        const resolved = nextMode;
        setSettings((p) => ({
          ...p,
          exportDefaults: { ...p.exportDefaults, mode: resolved },
        }));
      }
    },
    []
  );

  const handleApplyFiltersToAll = useCallback((sourceClipId: string) => {
    setClips((prev) => {
      const src = prev.find((c) => c.id === sourceClipId);
      // Filters are a video-track setting. An audio clip can be selected too, and
      // copying its defaults across the video track would silently wipe the look
      // the user had set up.
      if (!src || src.track !== 'video') return prev;
      return prev.map((c) =>
        c.track === 'video' ? { ...c, filters: { ...src.filters } } : c
      );
    });
  }, []);

  const handleTrimClipDuration = useCallback((clipId: string, newDuration: number) => {
    setClips((prev) => {
      const updated = prev.map((c) =>
        c.id === clipId
          ? {
              ...c,
              duration: Number(Math.max(1, newDuration).toFixed(2)),
              sourceOut: Number((c.sourceIn + Math.max(1, newDuration)).toFixed(2)),
            }
          : c
      );
      return packTrackSequential(updated, 'video');
    });
  }, []);

  const handleChangeAspect = useCallback((nextAspect: AspectRatioMode) => {
    setAspect(nextAspect);
    setSettings((prev) => ({
      ...prev,
      exportDefaults: { ...prev.exportDefaults, aspect: nextAspect },
    }));
    setClips((prev) =>
      prev.map((c) => ({ ...c, crop: { ...c.crop, aspect: nextAspect } }))
    );
  }, []);

  const handleLoadMomentToTimeline = useCallback(
    (moment: ViralMoment, sourceAsset: MediaAsset) => {
      const dur = Math.max(1, Number((moment.end - moment.start).toFixed(2)));
      const newClip: TimelineClip = {
        id: `mom_clip_${Date.now()}`,
        assetId: sourceAsset.id,
        name: moment.title,
        track: 'video',
        timelineStart: 0,
        duration: dur,
        sourceIn: Number(moment.start.toFixed(2)),
        sourceOut: Number(moment.end.toFixed(2)),
        volume: 1,
        muted: false,
        transitionIn: 'none',
        transitionDuration: 0.5,
        crop: {
          ...DEFAULT_CROP,
          aspect: 'portrait',
          fokus_x: moment.fokus_x ?? 0.5,
        },
        filters: { ...DEFAULT_FILTERS },
      };
      setAspect('portrait');
      setSettings((p) => ({
        ...p,
        exportDefaults: { ...p.exportDefaults, aspect: 'portrait' },
      }));
      setClips((prev) => [newClip, ...prev.filter((c) => c.track === 'audio')]);
      setSelectedClipId(newClip.id);
      livePlayheadRef.current = 0;
      setPlayhead(0);
      setSeekVersion((v) => v + 1);
      setActiveTab('studio');
    },
    []
  );

  const handleMergeMomentsToTimeline = useCallback(
    (chosenMoments: ViralMoment[], sourceAsset: MediaAsset) => {
      const sorted = [...chosenMoments].sort((a, b) => a.start - b.start);
      let cursor = 0;
      const newClips: TimelineClip[] = sorted.map((m, idx) => {
        const dur = Math.max(1, Number((m.end - m.start).toFixed(2)));
        const tDur = 0.5;
        const start = idx === 0 ? 0 : Math.max(0, Number((cursor - tDur * 0.5).toFixed(2)));
        cursor = start + dur;
        return {
          id: `mom_merge_${Date.now()}_${idx}`,
          assetId: sourceAsset.id,
          name: m.title,
          track: 'video',
          timelineStart: start,
          duration: dur,
          sourceIn: Number(m.start.toFixed(2)),
          sourceOut: Number(m.end.toFixed(2)),
          volume: 1,
          muted: false,
          transitionIn: idx === 0 ? 'none' : 'crossfade',
          transitionDuration: tDur,
          crop: {
            ...DEFAULT_CROP,
            aspect: 'portrait',
            fokus_x: m.fokus_x ?? 0.5,
          },
          filters: { ...DEFAULT_FILTERS },
        };
      });
      setAspect('portrait');
      setClips((prev) => [...newClips, ...prev.filter((c) => c.track === 'audio')]);
      setSelectedClipId(newClips[0]?.id || null);
      livePlayheadRef.current = 0;
      setPlayhead(0);
      setSeekVersion((v) => v + 1);
      setActiveTab('studio');
    },
    []
  );

  const handleChangeActiveAi = useCallback(
    (profileId: string, model: string) => {
      setSettings((prev) => ({
        ...prev,
        activeAiProfileId: profileId,
        activeModel: model,
      }));
      if (userAccount) {
        void updateMyAiPreference(userAccount.uid, profileId, model).then(() => {
          setUserAccount((prev) =>
            prev ? { ...prev, activeAiProfileId: profileId, activeModel: model } : prev
          );
        });
      }
    },
    [userAccount]
  );

  const handleAssertAiQuota = useCallback(
    (estimatedTokens: number) => {
      const check = checkDailyQuota(userAccount, estimatedTokens);
      if (!check.allowed) {
        throw new Error(check.reason || 'Kuota AI harian Anda telah tercapai.');
      }
    },
    [userAccount]
  );

  const handleRecordAiUsage = useCallback(
    async (action: string, estimatedTokens: number) => {
      if (!userAccount) return;
      // The server already recorded this job — it is the side that enforces the
      // quota — so re-read the authoritative counters instead of incrementing
      // them again here.
      void action;
      void estimatedTokens;
      const [updated, logs] = await Promise.all([
        reloadUserAccount(userAccount.uid).catch(() => null),
        listMyUsageLogs(userAccount.uid).catch(() => []),
      ]);
      if (updated) setUserAccount(updated);
      setUsageLogs(logs);
    },
    [userAccount]
  );

  const handleSignInStudio = useCallback(async () => {
    await signInStudioAccount();
  }, []);

  const handleSignOutStudio = useCallback(async () => {
    await signOutStudioAccount();
    setUserAccount(null);
    setDriveUserEmail(null);
    setDriveAccessToken(null);
    clearUserWorkspace();
    if (activeTab === 'admin') setActiveTab('studio');
  }, [activeTab, clearUserWorkspace]);

  const handleRefreshUsers = useCallback(async () => {
    if (!isRootUser) return;
    setLoadingUsers(true);
    try {
      const list = await listAllUsers();
      setUsersList(list);
    } finally {
      setLoadingUsers(false);
    }
  }, [isRootUser]);

  const handleDriveSignIn = useCallback(async () => {
    const res = await signInWithGoogleDrive();
    setDriveUserEmail(res.user.email || res.user.displayName || 'Akun Google');
    setDriveAccessToken(res.accessToken);
    return res.accessToken;
  }, []);

  const handleDriveSignOut = useCallback(async () => {
    await signOutGoogleDrive();
    setDriveUserEmail(null);
    setDriveAccessToken(null);
  }, []);

  return (
    <div
      className={`flex flex-col bg-[#f5f6fa] text-[#0f172a] dark:bg-[#0b1120] dark:text-[#f1f5f9] ${
        activeTab === 'studio' ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <TopNav
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'admin' && userAccount && !isAdmin) return;
          setActiveTab(tab);
        }}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        userAccount={userAccount}
        isAdmin={isAdmin}
        onSignInStudio={handleSignInStudio}
        aiProfiles={aiProfiles}
        activeAiProfileId={activeAiConfig.profile.id}
        activeModel={activeAiConfig.model}
        onChangeActiveAi={handleChangeActiveAi}
        driveUserEmail={driveUserEmail}
        onOpenDrive={() => setDriveModalOpen(true)}
        onOpenLiveAssistant={() => setLiveModalOpen(true)}
        onOpenExport={() => setActiveTab('export')}
      />

      {activeTab === 'studio' && (
        <main className="flex flex-1 min-h-0 flex-col overflow-hidden">
          {/* 3-Column Canvas Studio */}
          <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)_310px] overflow-hidden">
            <MediaBin
              assets={assets}
              uploading={uploading}
              onUploadFiles={handleUploadFiles}
              onAddToTimeline={(asset) => handleAddAssetToTimeline(asset)}
              onDeleteAsset={handleDeleteAsset}
              onOpenDrive={() => setDriveModalOpen(true)}
            />

            <CanvasPreview
              clips={clips}
              assets={assets}
              segments={segments}
              playhead={playhead}
              livePlayheadRef={livePlayheadRef}
              seekVersion={seekVersion}
              duration={duration}
              playing={playing}
              aspect={aspect}
              subtitleConfig={settings.subtitle}
              originalAudioMix={settings.dub.originalMix}
              selectedClipId={selectedClipId}
              selectedSegmentId={selectedSegmentId}
              selectedOverlayId={selectedOverlayId}
              overlays={overlays}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onSyncPlayheadUi={handleSyncPlayheadUi}
              onPlaybackEnded={handlePlaybackEnded}
              onChangeAspect={handleChangeAspect}
              onToggleSubtitles={() =>
                setSettings((p) => ({
                  ...p,
                  subtitle: { ...p.subtitle, enabled: !p.subtitle.enabled },
                }))
              }
              onSelectClip={(clipId) => {
                setSelectedClipId(clipId);
                setSelectedOverlayId(null);
              }}
              onUpdateClipCrop={(clipId, nextCrop) => {
                handleUpdateClip(clipId, (c) => ({
                  ...c,
                  crop: nextCrop,
                }));
              }}
              onSelectSegment={(id) => {
                setSelectedSegmentId(id);
                if (id) setSelectedOverlayId(null);
              }}
              onUpdateSegmentStyle={handleUpdateSegmentStyle}
              onSelectOverlay={(id) => {
                setSelectedOverlayId(id);
                if (id) {
                  setSelectedClipId(null);
                  setSelectedSegmentId(null);
                }
              }}
              onUpdateOverlay={handleUpdateOverlay}
            />

            <InspectorPanel
              selectedClip={selectedClip}
              activeVideoAssetUrl={activeVideoAssetUrl}
              segments={segments}
              originalAudioMix={settings.dub.originalMix}
              aiProfiles={aiProfiles}
              activeAiConfig={activeAiConfig}
              onChangeActiveAi={handleChangeActiveAi}
              onAssertAiQuota={handleAssertAiQuota}
              onRecordAiUsage={handleRecordAiUsage}
              onUpdateClip={handleUpdateClip}
              onApplyFiltersToAll={handleApplyFiltersToAll}
              onChangeOriginalAudioMix={(mix: OriginalAudioMix) =>
                setSettings((p) => ({ ...p, dub: { ...p.dub, originalMix: mix } }))
              }
              onAddTtsAssetToTimeline={(asset) => {
                setAssets((prev) => [asset, ...prev]);
                handleAddAssetToTimeline(asset, 'audio');
              }}
            />
          </div>

          {/* Multi-track Bottom Timeline */}
          <TimelineEditor
            clips={clips}
            assets={assets}
            segments={segments}
            playhead={playhead}
            duration={duration}
            selectedClipId={selectedClipId}
            selectedForMergeIds={selectedForMergeIds}
            selectedSegmentId={selectedSegmentId}
            selectedOverlayId={selectedOverlayId}
            overlays={overlays}
            cutRange={cutRange}
            canUndoEdit={canUndoEdit}
            canRedoEdit={canRedoEdit}
            onSeek={handleSeek}
            onSelectClip={(id) => {
              setSelectedClipId(id);
              setSelectedOverlayId(null);
            }}
            onToggleMergeSelect={(id) =>
              setSelectedForMergeIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
              )
            }
            onChangeCutRange={setCutRange}
            onUndoEdit={handleUndo}
            onRedoEdit={handleRedo}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            onSplitCutRange={handleSplitCutRange}
            onRemoveCutRange={handleRemoveCutRange}
            onKeepCutRange={handleKeepCutRange}
            onMergeSelected={handleMergeSelected}
            onDuplicateSelected={handleDuplicateSelected}
            onDeleteSelected={handleDeleteSelected}
            onDropAssetToTrack={handleDropAssetToTrack}
            onReorderTrackClip={(track, draggedId, targetIdx) =>
              setClips((prev) => reorderTrackClips(prev, track, draggedId, targetIdx))
            }
            onTrimClipDuration={handleTrimClipDuration}
            onAddTextSegment={handleAddTextSegment}
            onUpdateSegmentText={handleUpdateSegmentText}
            onSelectSegment={(id) => {
              setSelectedSegmentId(id);
              if (id) setSelectedOverlayId(null);
            }}
            onUpdateSegmentStyle={handleUpdateSegmentStyle}
            onSelectOverlay={(id) => {
              setSelectedOverlayId(id);
              if (id) {
                setSelectedClipId(null);
                setSelectedSegmentId(null);
              }
            }}
            onUpdateOverlay={handleUpdateOverlay}
            onDeleteOverlay={handleDeleteOverlay}
            subtitlePosition={settings.subtitle.pos}
            subtitlesEnabled={settings.subtitle.enabled}
            onToggleSubtitles={() =>
              setSettings((p) => ({
                ...p,
                subtitle: { ...p.subtitle, enabled: !p.subtitle.enabled },
              }))
            }
            onUpdateSegmentTime={(segmentId, bounds) =>
              setSegments((prev) => applySegmentBounds(prev, segmentId, bounds))
            }
            onDeleteSegment={(segmentId) => {
              setSegments((prev) => removeSegmentById(prev, segmentId));
              setSelectedSegmentId((prev) => (prev === segmentId ? null : prev));
            }}
          />
        </main>
      )}

      {activeTab === 'photo' && (
        <main className="flex-1">
          <PhotoEditorView
            assets={assets}
            onAssetCreated={(asset) => setAssets((prev) => [asset, ...prev])}
            onSendToTimeline={(asset) => {
              handleAddAssetToTimeline(asset);
              setActiveTab('studio');
            }}
          />
        </main>
      )}

      {activeTab === 'transcript' && (
        <main className="flex-1">
          <TranscriptView
            assets={assets}
            segments={segments}
            settings={settings}
            playhead={playhead}
            aiProfiles={aiProfiles}
            activeAiConfig={activeAiConfig}
            onChangeActiveAi={handleChangeActiveAi}
            onAssertAiQuota={handleAssertAiQuota}
            onRecordAiUsage={handleRecordAiUsage}
            onChangeSegments={handleChangeSegments}
            onUpdateSubtitleConfig={(updater) =>
              setSettings((p) => ({ ...p, subtitle: updater(p.subtitle) }))
            }
            onUpdateSettings={setSettings}
            onSeekAndPreview={(t) => {
              handleSeek(t);
              setActiveTab('studio');
            }}
          />
        </main>
      )}

      {activeTab === 'moments' && (
        <main className="flex-1">
          <MomentsView
            assets={assets}
            segments={segments}
            moments={moments}
            settings={settings}
            aiProfiles={aiProfiles}
            activeAiConfig={activeAiConfig}
            onChangeActiveAi={handleChangeActiveAi}
            onAssertAiQuota={handleAssertAiQuota}
            onRecordAiUsage={handleRecordAiUsage}
            onChangeMoments={setMoments}
            onChangeSegments={handleChangeSegments}
            onUpdateSettings={setSettings}
            onLoadMomentToTimeline={handleLoadMomentToTimeline}
            onMergeMomentsToTimeline={handleMergeMomentsToTimeline}
          />
        </main>
      )}

      {activeTab === 'export' && (
        <main className="flex-1">
          <ExportView
            clips={clips}
            assets={assets}
            segments={segments}
            overlays={overlays}
            settings={settings}
            originalAudioMix={settings.dub.originalMix}
            driveAccessToken={driveAccessToken}
            onOpenDrive={() => setDriveModalOpen(true)}
            onUpdateExportSettings={(updater) =>
              setSettings((p) => ({
                ...p,
                exportDefaults: updater(p.exportDefaults),
              }))
            }
            onExportCompleted={(asset) => setAssets((prev) => [asset, ...prev])}
          />
        </main>
      )}

      {activeTab === 'settings' && (
        <main className="flex-1">
          <SettingsView
            settings={settings}
            theme={theme}
            userAccount={userAccount}
            usageLogs={usageLogs}
            aiProfiles={aiProfiles}
            activeAiProfileId={activeAiConfig.profile.id}
            activeModel={activeAiConfig.model}
            driveUserEmail={driveUserEmail}
            onUpdateSettings={setSettings}
            onChangeActiveAi={handleChangeActiveAi}
            onSignInStudio={handleSignInStudio}
            onSignOutStudio={handleSignOutStudio}
            onOpenAdminPanel={() => setActiveTab('admin')}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onOpenDrive={() => setDriveModalOpen(true)}
            onSignOutDrive={handleDriveSignOut}
            onResetDefaults={() => setSettings(DEFAULT_STUDIO_SETTINGS)}
          />
        </main>
      )}

      {activeTab === 'admin' && (!userAccount || isAdmin) && (
        <main className="flex-1">
          <AdminView
            currentUser={userAccount}
            isSignedIn={Boolean(userAccount)}
            isAdmin={isAdmin}
            profiles={aiProfiles}
            serverLimits={serverLimits}
            usersList={usersList}
            loadingUsers={loadingUsers}
            onSignInGoogle={handleSignInStudio}
            onRefreshUsers={handleRefreshUsers}
            onSaveServerLimits={async (limits) => {
              await adminSaveServerLimits(limits);
              setServerLimits(limits);
            }}
            onSaveAiProfile={async (profile) => {
              await adminSaveAiProfile(profile);
            }}
            onDeleteAiProfile={async (profileId) => {
              await adminDeleteAiProfile(profileId);
            }}
            onUpdateUser={async (target, patch) => {
              if (!userAccount) return;
              await adminUpdateUserAccount(target, patch, userAccount.uid);
              setUsersList((prev) =>
                prev.map((item) => (item.uid === target.uid ? { ...item, ...patch } : item))
              );
            }}
          />
        </main>
      )}

      <DriveModal
        isOpen={driveModalOpen}
        onClose={() => setDriveModalOpen(false)}
        driveUserEmail={driveUserEmail}
        accessToken={driveAccessToken}
        onSignIn={handleDriveSignIn}
        onSignOut={handleDriveSignOut}
        onImportedAsset={(asset) => {
          setAssets((prev) => [asset, ...prev]);
          handleAddAssetToTimeline(asset);
        }}
      />

      <LiveAssistantModal
        isOpen={liveModalOpen}
        onClose={() => setLiveModalOpen(false)}
      />
    </div>
  );
}
