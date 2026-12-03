import type { TimelineClip } from '../types/studio';

export interface MediaSyncParams {
  isPlaying: boolean;
  isSeeking: boolean;
  readyState: number;
  currentMediaTime: number;
  targetMediaTime: number;
  mediaDuration: number;
  lastHardSeekAtMs: number;
  nowMs: number;
}

export interface MediaSyncAction {
  action: 'none' | 'seek' | 'rate';
  seekTo?: number;
  playbackRate: number;
}

/**
 * Computes how an HTMLMediaElement (video/audio) should synchronize with the
 * timeline target time without triggering 1-second hard-seek stutter loops.
 */
export function computeMediaSyncAction(params: MediaSyncParams): MediaSyncAction {
  const {
    isPlaying,
    isSeeking,
    readyState,
    currentMediaTime,
    targetMediaTime,
    mediaDuration,
    lastHardSeekAtMs,
    nowMs,
  } = params;

  const safeTarget =
    mediaDuration > 0
      ? Math.max(0, Math.min(Math.max(0, mediaDuration - 0.02), targetMediaTime))
      : Math.max(0, targetMediaTime);

  if (isSeeking) {
    return { action: 'none', playbackRate: 1 };
  }

  const drift = safeTarget - currentMediaTime;
  const absDrift = Math.abs(drift);

  if (!isPlaying) {
    if (readyState >= 1 && absDrift > 0.04) {
      return { action: 'seek', seekTo: safeTarget, playbackRate: 1 };
    }
    return { action: 'none', playbackRate: 1 };
  }

  // Only hard-seek during playback on a genuine large jump (> 1.0s) and obey cooldown
  if (absDrift > 1.0) {
    if (readyState >= 1 && nowMs - lastHardSeekAtMs >= 850) {
      return { action: 'seek', seekTo: safeTarget, playbackRate: 1 };
    }
    return { action: 'none', playbackRate: 1 };
  }

  // Micro-adjust playbackRate for moderate drift (0.08s .. 1.0s) so audio never drops out
  if (absDrift > 0.08 && absDrift <= 1.0) {
    const nudge = Math.max(-0.06, Math.min(0.06, drift * 0.15));
    return { action: 'rate', playbackRate: Number((1 + nudge).toFixed(3)) };
  }

  return { action: 'rate', playbackRate: 1 };
}

export interface MasterClockParams {
  playing: boolean;
  activeVideoClip: TimelineClip | null;
  hasTransitionOverlap: boolean;
  activeVideoCurrentTime: number;
  activeVideoReadyState: number;
  activeVideoPaused: boolean;
  activeVideoSeeking: boolean;
  activeVideoEnded: boolean;
  prevTimelineTime: number;
  elapsedWallSec: number;
  maxDuration: number;
}

export interface MasterClockResult {
  nextTime: number;
  reachedEnd: boolean;
}

/**
 * Advances the timeline playhead smoothly using the active video element's
 * hardware audio/media clock when available, falling back to high-precision
 * wall-clock delta when showing images, transitions, or gaps.
 */
export function resolveMasterClockTime(params: MasterClockParams): MasterClockResult {
  const {
    playing,
    activeVideoClip,
    hasTransitionOverlap,
    activeVideoCurrentTime,
    activeVideoReadyState,
    activeVideoPaused,
    activeVideoSeeking,
    activeVideoEnded,
    prevTimelineTime,
    elapsedWallSec,
    maxDuration,
  } = params;

  if (!playing) {
    return { nextTime: prevTimelineTime, reachedEnd: false };
  }

  const wallCandidate = prevTimelineTime + Math.max(0, elapsedWallSec);
  let nextTime = wallCandidate;

  if (
    activeVideoClip &&
    !hasTransitionOverlap &&
    !activeVideoPaused &&
    !activeVideoSeeking &&
    !activeVideoEnded &&
    activeVideoReadyState >= 3
  ) {
    const mediaMappedTime =
      activeVideoClip.timelineStart + (activeVideoCurrentTime - activeVideoClip.sourceIn);
    const clipEnd = activeVideoClip.timelineStart + activeVideoClip.duration;
    // Lock to hardware media clock if it's inside the clip and advancing coherently
    if (
      mediaMappedTime >= activeVideoClip.timelineStart &&
      mediaMappedTime <= clipEnd - 0.04 &&
      Math.abs(mediaMappedTime - wallCandidate) < 0.45 &&
      mediaMappedTime >= prevTimelineTime - 0.02
    ) {
      nextTime = Math.max(prevTimelineTime, mediaMappedTime);
    }
  }

  if (nextTime >= maxDuration) {
    return { nextTime: 0, reachedEnd: true };
  }

  return { nextTime, reachedEnd: false };
}
