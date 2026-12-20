export type ContrastLevel = 'DEFAULT' | 'MEDIUM' | 'HIGH';
export type ThemeMode = 'SYSTEM' | 'LIGHT' | 'DARK';
export type CornerLevel = 'SMALL' | 'MEDIUM' | 'LARGE';
export type ThemeColorSource = 'CUSTOM' | 'BACKGROUND';

export interface ThemeSettings {
  seed: string; // #RRGGBB, default #038387
  contrast: ContrastLevel;
  deeperDark: boolean;
  cornerLevel: CornerLevel;
  mode: ThemeMode;
  colorSource: ThemeColorSource;
  backgroundId: string | null; // media id in IndexedDB
  backgroundDim: number; // 0..1
  backgroundSeed: string | null;
  secondaryPageBackground: boolean;
  fontFamily: string; // 'system' or font id
  fontName: string;
  fontWeight: number; // 100..900
  fontBold: boolean;
  inkScreen: boolean;
}

export type SubtitleAlignment =
  | 'TOP_LEFT'
  | 'TOP_CENTER'
  | 'TOP_RIGHT'
  | 'CENTER_LEFT'
  | 'CENTER'
  | 'CENTER_RIGHT'
  | 'BOTTOM_LEFT'
  | 'BOTTOM_CENTER'
  | 'BOTTOM_RIGHT';

export interface SubtitleAppearance {
  bold: boolean;
  alignment: SubtitleAlignment;
  richTextEditing: boolean;
  reducedMotion: boolean;
  displayReflow: boolean;
  customWeight: number | null;
}

export interface LedSettings {
  enabled: boolean;
  foreground: string;
  background: string;
  dotSize: number; // 0.35..0.95
  pitch: number; // 6..24
  glow: number; // 0..1
  squareDots: boolean;
  scroll: boolean;
  speed: number; // 20..260 px/s
}

export type QuickCardType = 'TEXT' | 'AUDIO' | 'MEDIA' | 'PAGE';
export type CardColorMode = 'DEFAULT' | 'CUSTOM' | 'NONE';

export interface QuickPhrase {
  id: string;
  category: string;
  title: string;
  text: string;
  richHtml?: string;
  type: QuickCardType;
  mediaId?: string | null;
  webUrl?: string;
  webHtml?: string;
  colorMode: CardColorMode;
  color: string;
  autoPlay: boolean;
}

export interface CategoryItem {
  name: string;
  icon: string; // Material symbol name
}

export type MediaKind = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'HTML' | 'LUT';

export interface MediaRecord {
  id: string;
  kind: MediaKind;
  name: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

export type MediaScaleMode = 'FIT' | 'FILL' | 'ORIGINAL';

export interface SpeechSettings {
  voiceURI: string;
  rate: number; // 0.5..2.0
  pitch: number; // 0.5..2.0
  volume: number; // 0..1
  lang: string;
}

export interface RecognitionSettings {
  lang: string;
  continuous: boolean;
  finalOnly: boolean;
  captionTextSize: number; // 14..48
}

export type GestureShapeId = 'm_shape' | 'w_shape' | 'z_shape' | 'lightning';

export interface QuickActionSettings {
  gesturesEnabled: boolean;
  gestureBindings: Record<GestureShapeId, string>; // phraseId
}

export interface FeedbackSettings {
  hapticsEnabled: boolean;
  edgeSwipeBack: boolean;
  mediaQuickTextCollapse: 'KEEP' | 'PEEK' | 'COLLAPSE';
  quickPageKeys: boolean;
  skipQuickPageKeysPrompt: boolean;
}

export type PenType = 'NORMAL' | 'MARKER' | 'FOUNTAIN' | 'DASHED';
export type EraserType = 'STROKE' | 'PIXEL';
export type PaperPattern = 'PLAIN' | 'GRID' | 'DOTS' | 'LINES';

export interface SketchPoint {
  x: number;
  y: number;
  p?: number;
}

export interface SketchStroke {
  id: string;
  points: SketchPoint[];
  color: string;
  size: number;
  penType: PenType;
  erase: boolean;
}

export interface SketchArtwork {
  id: string;
  title: string;
  strokes: SketchStroke[];
  paperPattern: PaperPattern;
  paperPatternEdited?: boolean;
  paperColor: string | null; // null = follow theme
  updatedAt: number;
  thumbnailDataUrl?: string;
}

export interface ContactLink {
  id: string;
  label: string;
  value: string;
  qrContent?: string;
}

export type ProfileTileKind = 'TEXT' | 'STATUS' | 'CONTACT' | 'LINK' | 'TITLE' | 'IMAGE' | 'QR' | 'DIVIDER';
export type ProfileQrStyle = 'THEME' | 'INK' | 'DOTS';
export type ProfileDividerStyle = 'LINE' | 'WAVE';

export interface ProfileTile {
  id: string;
  kind: ProfileTileKind;
  title: string;
  text: string;
  contact: string;
  columns: number; // 1..4
  rows: number; // 1..4
  imageId?: string;
  social?: ContactLink;
  qrStyle?: ProfileQrStyle;
  qrKeepLight?: boolean;
  dividerStyle?: ProfileDividerStyle;
  columnHint?: number | null;
  rowHint?: number | null;
}

export interface PersonalProfile {
  id: string;
  nickname: string;
  bio: string;
  avatarId: string | null;
  avatarFrame: string;
  backgroundId: string | null; // null = default mascot bg
  backgroundColor: string;
  useSolidBackground: boolean;
  tags: string[];
  contacts: ContactLink[];
  tiles: ProfileTile[];
  updatedAt: number;
}

export type PhotoFilterId =
  | 'ORIGINAL'
  | 'BW'
  | 'WARM'
  | 'COOL'
  | 'VINTAGE'
  | 'FILM_SOFT'
  | 'FILM_VIVID'
  | 'FILM_FADE'
  | 'BLACK_GOLD'
  | 'INK'
  | 'MONSOON'
  | 'KYOTO'
  | 'OLD_ALLEY'
  | 'CUSTOM';

export interface PhotoEffectLevels {
  vignette: number;
  grain: number;
  aberration: number;
  bloom: number;
}

export interface CustomLutRecord {
  id: string;
  title: string;
  mediaId: string;
  createdAt: number;
}

export type PolaroidFormat = 'MINI' | 'SQUARE' | 'WIDE';
export type PolaroidFrameKey = 'classic' | 'night' | 'slim' | 'soft';
export type WatermarkStyle = 'NONE' | 'STANDARD' | 'CLASSIC' | 'CHECK_IN';
export type CameraAspect = '4:3' | '3:4' | '1:1' | '16:9' | 'FULL';
export type CameraMode = 'SCAN' | 'PRO' | 'VIDEO' | 'PHOTO';

export type ExpressionAnchor =
  | 'FACE'
  | 'EYES'
  | 'LEFT_EYE'
  | 'RIGHT_EYE'
  | 'MOUTH'
  | 'NOSE'
  | 'FOREHEAD';

export interface ExpressionLayer {
  svg: string;
  anchor: ExpressionAnchor;
  scale: number;
  x: number;
  y: number;
  rotation: number;
  opacity: number;
  hideUnderFringe?: boolean;
  blurBase?: boolean;
  pivotY?: number | null;
  bitmapWebp?: string | null;
  flipX?: boolean;
}

export interface ExpressionEffect {
  id: string;
  name: string;
  layers: ExpressionLayer[];
  blurFace?: boolean | null;
}

export interface CameraSettings {
  shutterSound: boolean;
  showGrid: boolean;
  mirrorFront: boolean;
  aspect: CameraAspect;
  watermark: WatermarkStyle;
  defaultFilter: PhotoFilterId;
  filterStrength?: number;
  customLutId?: string | null;
  effects?: PhotoEffectLevels;
  /** Active camera face expression sticker ID (`builtin.*`, `local.*`, `pack.*`) or null when off */
  expressionId?: string | null;
  /** Live KIGARFACE face tracking indicator & focus assist */
  faceFocus?: boolean;
  timerSeconds: 0 | 3 | 5 | 10;
  /** Prefer directly opening the device System Camera on Home camera tap (long-press opens KIGTTS Camera) */
  preferSystemCamera: boolean;
  /** Whether the first-run camera choice modal has been answered */
  cameraChoicePrompted: boolean;
  /** Auto-download captured KIGTTS photos to local device storage (defaults to false on iOS, true on Android/Desktop) */
  autoSaveToDevice: boolean;
  /** Whether the user has explicitly toggled autoSaveToDevice (used to migrate legacy iOS defaults cleanly) */
  autoSaveToDeviceCustomized?: boolean;
  /** Optional iOS Shortcuts name (e.g. "打开相机") to jump straight into standalone Camera.app on iOS */
  iosCameraShortcutName?: string;
}

export interface PlacedSticker {
  id: string;
  src: string;
  x: number; // 0..1
  y: number; // 0..1
  scale: number; // 0.1..1.2
  rotation: number; // deg
}

export interface AlbumPhoto {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  mediaId: string;
  createdAt: number;
  caption: string;
  polaroidFormat: PolaroidFormat | null;
  polaroidFrame: PolaroidFrameKey;
  filter: PhotoFilterId;
  filterStrength: number;
  customLutId?: string | null;
  effects?: PhotoEffectLevels;
  watermark: WatermarkStyle;
  stickers: PlacedSticker[];
}

export interface CustomFontRecord {
  id: string;
  name: string;
  family: string;
  mediaId: string;
}

export type UiLanguageCode = 'system' | 'zh-CN' | 'zh-CN-x-casual' | 'zh-TW' | 'en' | 'ja' | 'ko';

export type Destination =
  | { name: 'home' }
  | { name: 'sketch' }
  | { name: 'camera'; initialMode?: CameraMode }
  | { name: 'album'; initialPhotoId?: string }
  | { name: 'settings' }
  | { name: 'settings-appearance' }
  | { name: 'settings-language' }
  | { name: 'settings-fonts' }
  | { name: 'settings-speech' }
  | { name: 'settings-recognition' }
  | { name: 'settings-feedback' }
  | { name: 'settings-quick-actions' }
  | { name: 'settings-camera' }
  | { name: 'settings-camera-watermark' }
  | { name: 'settings-backup' }
  | { name: 'settings-about' }
  | { name: 'personal-card' }
  | { name: 'favorites' }
  | { name: 'favorite-detail'; id: string };
