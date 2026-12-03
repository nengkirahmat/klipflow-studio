export type MediaKind = 'video' | 'audio' | 'image';
export type MediaSource = 'demo' | 'upload' | 'drive' | 'rendered' | 'synth';

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  source: MediaSource;
  url: string;
  duration: number;
  width?: number;
  height?: number;
  sizeBytes?: number;
  mimeType?: string;
  serverFileId?: string;
  driveFileId?: string;
  driveWebLink?: string;
  createdAt: number;
  captionText?: string;
  renderSummary?: string;
}

export type FilterPreset = 'none' | 'cinematic' | 'vivid' | 'warm' | 'mono' | 'noir' | 'soft';

export interface VisualFilterSettings {
  preset: FilterPreset;
  brightness: number; // 0.5 .. 1.5 (1 = normal)
  contrast: number;   // 0.5 .. 1.5 (1 = normal)
  saturate: number;   // 0 .. 2.0 (1 = normal)
  blur: number;       // 0 .. 10 px
  sepia: number;      // 0 .. 1
  vignette: number;   // 0 .. 1
}

export type TransitionType =
  | 'none'
  | 'fade'
  | 'crossfade'
  | 'slide-left'
  | 'slide-right'
  | 'wipe'
  | 'zoom';

export type AspectRatioMode = 'portrait' | 'landscape' | 'square' | 'original';
export type FitMode = 'crop' | 'fit';

export interface CropTransform {
  aspect: AspectRatioMode;
  mode: FitMode;
  fokus_x: number; // 0 .. 1
  fokus_y: number; // 0 .. 1
  zoom: number;    // 1.0 .. 2.0
}

export interface TimelineClip {
  id: string;
  assetId: string;
  name: string;
  track: 'video' | 'audio';
  timelineStart: number;
  duration: number;
  sourceIn: number;
  sourceOut: number;
  volume: number; // 0 .. 1.5
  muted: boolean;
  transitionIn: TransitionType;
  transitionDuration: number; // 0.2 .. 2.0s
  crop: CropTransform;
  filters: VisualFilterSettings;
  accentHex?: string;
}

/**
 * A picture placed on top of the video on its own G1 track.
 *
 * Unlike a `TimelineClip` this never becomes the background: it is composited
 * over whatever the video track shows, with its own time window and its own
 * size/position. `width` is a fraction of the frame width, and `x`/`y` are the
 * centre in normalised frame coordinates, so the look survives every export
 * resolution.
 */
export interface ImageOverlay {
  id: string;
  assetId: string;
  name: string;
  timelineStart: number;
  duration: number;
  /** Width as a fraction of the frame width (0.05 .. 1.5). */
  width: number;
  x: number;
  y: number;
}

export interface TranscriptWord {
  start: number;
  end: number;
  word: string;
}

/**
 * Where a line on the T1 track came from. Omitted means 'transcript', which is
 * what every transcribed line is; 'manual' is text typed by hand, which is not
 * a by-product of any video and so is never cleared along with one.
 */
export type SegmentSource = 'transcript' | 'manual';

export type TextFontFamily =
  | 'poppins'
  | 'jakarta'
  | 'montserrat'
  | 'bebas'
  | 'playfair'
  | 'arial'
  | 'georgia'
  | 'impact'
  | 'courier';

/**
 * Per-line look for text on the T1 track.
 *
 * Every field is optional: an absent field falls back to the global subtitle
 * config, so transcripts produced before styling existed keep rendering exactly
 * as they did. Position is normalised to the frame (0..1), with `.5/.5` being
 * the centre, which makes it independent of the export resolution.
 */
export interface TextStyleOverride {
  fontFamily?: TextFontFamily;
  /** Font size as a fraction of the frame's short edge (0.025 .. 0.16). */
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  background?: boolean;
  /** Horizontal anchor, 0 = left edge, 1 = right edge. */
  x?: number;
  /** Vertical anchor, 0 = top edge, 1 = bottom edge. */
  y?: number;
}

export interface TranscriptSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  translatedText?: string;
  words?: TranscriptWord[];
  speaker?: string;
  source?: SegmentSource;
  style?: TextStyleOverride;
}

export type VideoCategory =
  | 'auto'
  | 'podcast'
  | 'edukasi'
  | 'ceramah'
  | 'opini'
  | 'game'
  | 'musik'
  | 'hiburan';

export interface ViralMoment {
  id: string;
  start: number;
  end: number;
  title: string;
  caption: string;
  score: number;
  tipe: string;
  hook: string;
  alasan: string;
  fokus_x: number;
  crop: 'kiri' | 'tengah' | 'kanan';
  risiko?: string[];
  peringatan?: string[];
}

export interface SubtitleConfig {
  enabled: boolean;
  style: 'dinamis' | 'kalimat';
  pos: 'bawah' | 'tengah' | 'atas';
  useTranslation: boolean;
  highlightColor: string;
}

export type OriginalAudioMix = 'kecil' | 'bisukan' | 'campur';

export interface DubConfig {
  enabled: boolean;
  voice: string;
  gender: 'wanita' | 'pria';
  style: string;
  originalMix: OriginalAudioMix;
  generatedAudioUrl?: string;
}

export type ExportResolution = '720p' | '1080p' | '1440p' | '2160p';

export interface ExportSettings {
  resolution: ExportResolution;
  fps: 24 | 30 | 60;
  crf: number; // 14..28
  preset: 'ultrafast' | 'fast' | 'medium' | 'slow';
  audioBitrate: '96k' | '128k' | '192k' | '256k';
  aspect: AspectRatioMode;
  mode: FitMode;
  includeSubtitles: boolean;
  uploadToDrive: boolean;
}

export type UserRole = 'admin' | 'user';
export type AiProviderType = 'gemini' | 'openai_compatible';
export type ApiKeyEnvVar = 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'CUSTOM_AI_API_KEY' | 'NONE';

export interface AiProfile {
  id: string;
  name: string;
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  availableModels: string[];
  apiKeyEnvVar: ApiKeyEnvVar;
  vision: boolean;
  audio: boolean;
  enabled: boolean;
  createdAt?: string | number;
  updatedAt?: string | number;
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  isActive: boolean;
  activeAiProfileId: string;
  activeModel: string;
  quotaTokensPerDay: number;
  quotaAiJobsPerDay: number;
  usageDate: string;
  tokensUsedToday: number;
  aiJobsUsedToday: number;
  createdAt?: string | number;
  updatedAt?: string | number;
}

export interface AdminRecord {
  uid: string;
  email: string;
  grantedBy: string;
  createdAt?: string | number;
}

export interface ServerLimitsConfig {
  maxWorkers: number;
  maxJobsPerUser: number;
  defaultTokensPerDay: number;
  defaultAiJobsPerDay: number;
  allowLinkDownload: boolean;
  defaultProfileId: string;
  updatedAt?: string | number;
}

export interface UsageLog {
  id: string;
  uid: string;
  action: string;
  profileId: string;
  model: string;
  tokensEstimated: number;
  createdAt?: string | number;
}

export interface StudioSettings {
  clipCount: number;
  minSeconds: number;
  maxSeconds: number;
  minScore: number;
  category: VideoCategory;
  transcribeLang: string;
  translateLang: string;
  maxCharsPerLine: number;
  customInstruction: string;
  normalizeAudio: boolean;
  activeAiProfileId: string;
  activeModel: string;
  subtitle: SubtitleConfig;
  dub: DubConfig;
  exportDefaults: ExportSettings;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
}

/**
 * What the "Foto AI" tab can do to a photo.
 *
 * `enhance` is handled by the upscale endpoint rather than the edit one: redrawing
 * a photo through a generative model visibly changes it, so a resolution boost
 * uses the dedicated upscaler whenever the provider exposes one.
 */
export type PhotoEditMode = 'generatif' | 'hapus-objek' | 'background' | 'enhance';

export type PhotoImageSize = '1K' | '2K' | '4K';

/** One line of the photo tab's local session history. */
export interface PhotoEditRecord {
  id: string;
  mode: PhotoEditMode;
  prompt: string;
  model: string;
  asset: MediaAsset;
  sourceAssetId?: string;
  createdAt: number;
}

export type StudioTab =
  | 'studio'
  | 'photo'
  | 'transcript'
  | 'moments'
  | 'export'
  | 'settings'
  | 'admin';
