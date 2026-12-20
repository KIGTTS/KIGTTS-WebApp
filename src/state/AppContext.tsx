import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  AlbumPhoto,
  CameraSettings,
  CategoryItem,
  CustomFontRecord,
  CustomLutRecord,
  Destination,
  ExpressionEffect,
  FeedbackSettings,
  LedSettings,
  MediaScaleMode,
  PersonalProfile,
  QuickActionSettings,
  QuickPhrase,
  RecognitionSettings,
  SketchArtwork,
  SpeechSettings,
  SubtitleAppearance,
  ThemeSettings,
  UiLanguageCode,
} from '../types/app';
import {
  applyThemeToDocument,
  DEFAULT_THEME_SEED,
  resolvePalette,
} from '../theme/colorEngine';
import { dispatchCustomBackHandler, markBackHandled, wasBackRecentlyHandled } from '../utils/backNavigation';
import type { PredictiveReturnHandoff } from '../utils/pageNavigationMotion';
import { installIosHapticTriggers, isHapticProxyEvent, triggerHapticFeedback } from '../utils/iosHaptics';
import { installM3Ripples } from '../utils/m3Ripple';
import { isAndroidDevice, isIosDevice } from '../utils/iosViewportFix';
import {
  blobToDataUrl,
  clearAllMedia,
  dataUrlToBlob,
  deleteMediaRecord,
  getMediaObjectUrl,
  getMediaRecord,
  listAllMedia,
  revokeMediaObjectUrl,
  saveMediaBlob,
} from '../storage/db';
import { DEFAULT_PRESET_IDS } from '../data/presets';
import { translateUi } from '../i18n/i18n';

const STORAGE_KEY = 'kigtts_web_state_v1';

export const DEFAULT_THEME: ThemeSettings = {
  seed: DEFAULT_THEME_SEED,
  contrast: 'DEFAULT',
  deeperDark: false,
  cornerLevel: 'LARGE',
  mode: 'SYSTEM',
  colorSource: 'CUSTOM',
  backgroundId: null,
  backgroundDim: 0.35,
  backgroundSeed: null,
  secondaryPageBackground: true,
  fontFamily: 'system',
  fontName: '系统默认',
  fontWeight: 400,
  fontBold: false,
  inkScreen: false,
};

export const DEFAULT_SUBTITLE_APPEARANCE: SubtitleAppearance = {
  bold: false,
  alignment: 'CENTER',
  richTextEditing: true,
  reducedMotion: false,
  displayReflow: true,
  customWeight: null,
};

export const DEFAULT_LED: LedSettings = {
  enabled: false,
  foreground: '#FFFFFF',
  background: '#08090A',
  dotSize: 0.78,
  pitch: 10,
  glow: 0.45,
  squareDots: false,
  scroll: false,
  speed: 95,
};

export const DEFAULT_SPEECH: SpeechSettings = {
  voiceURI: '',
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  lang: 'zh-CN',
};

export const DEFAULT_RECOGNITION: RecognitionSettings = {
  lang: 'zh-CN',
  continuous: true,
  finalOnly: false,
  captionTextSize: 20,
};

export const DEFAULT_FEEDBACK: FeedbackSettings = {
  hapticsEnabled: true,
  edgeSwipeBack: isIosDevice(),
  mediaQuickTextCollapse: 'KEEP',
  quickPageKeys: false,
  skipQuickPageKeysPrompt: false,
};

export const DEFAULT_QUICK_ACTIONS: QuickActionSettings = {
  gesturesEnabled: false,
  gestureBindings: {
    m_shape: '',
    w_shape: '',
    z_shape: '',
    lightning: '',
  },
};

export const DEFAULT_CAMERA: CameraSettings = {
  shutterSound: true,
  showGrid: true,
  mirrorFront: true,
  aspect: '3:4',
  watermark: 'NONE',
  defaultFilter: 'ORIGINAL',
  filterStrength: 1,
  customLutId: null,
  effects: {
    vignette: 0,
    grain: 0,
    aberration: 0,
    bloom: 0,
  },
  expressionId: null,
  faceFocus: false,
  timerSeconds: 0,
  preferSystemCamera: false,
  cameraChoicePrompted: false,
  autoSaveToDevice: !isIosDevice(),
  autoSaveToDeviceCustomized: false,
  iosCameraShortcutName: '',
};

export function normalizeSubtitlePlaceholder(value: string): string {
  const cleaned = value.replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const chars = Array.from(cleaned);
  return chars.slice(0, 200).join('');
}

export interface PersistedState {
  onboardingDone: boolean;
  language: UiLanguageCode;
  theme: ThemeSettings;
  subtitleAppearance: SubtitleAppearance;
  subtitleSizePercent: number;
  /** null = use localized default ("点击输入文字"); explicit "" = hide placeholder ("不显示") */
  subtitlePlaceholder: string | null;
  subtitlePlaceholderCustomized?: boolean;
  lastExpandedPanelHeight?: number;
  panelColumns?: number;
  autoPlayback: boolean;
  led: LedSettings;
  categories: CategoryItem[];
  phrases: QuickPhrase[];
  selectedCategory: string;
  speech: SpeechSettings;
  recognition: RecognitionSettings;
  feedback: FeedbackSettings;
  quickActions: QuickActionSettings;
  camera: CameraSettings;
  profile: PersonalProfile | null;
  favorites: PersonalProfile[];
  sketchDraft: SketchArtwork | null;
  sketchGallery: SketchArtwork[];
  albumPhotos: AlbumPhoto[];
  customFonts: CustomFontRecord[];
  customLuts: CustomLutRecord[];
  /** Custom or overridden camera face expression stickers (compatible with `.kigexpression` packs) */
  customExpressions?: ExpressionEffect[];
  /** Custom display order of camera face expression IDs */
  expressionOrder?: string[];
}

function loadPersisted(): PersistedState {
  const fallback: PersistedState = {
    onboardingDone: false,
    language: 'system',
    theme: DEFAULT_THEME,
    subtitleAppearance: DEFAULT_SUBTITLE_APPEARANCE,
    subtitleSizePercent: 3800 / 393, // ~9.67% exact 1.0.2 default
    subtitlePlaceholder: null,
    subtitlePlaceholderCustomized: false,
    lastExpandedPanelHeight: 184,
    panelColumns: 1,
    autoPlayback: false,
    led: DEFAULT_LED,
    categories: [],
    phrases: [],
    selectedCategory: '',
    speech: DEFAULT_SPEECH,
    recognition: DEFAULT_RECOGNITION,
    feedback: DEFAULT_FEEDBACK,
    quickActions: DEFAULT_QUICK_ACTIONS,
    camera: DEFAULT_CAMERA,
    profile: null,
    favorites: [],
    sketchDraft: null,
    sketchGallery: [],
    albumPhotos: [],
    customFonts: [],
    customLuts: [],
    customExpressions: [],
    expressionOrder: [],
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    // Migrate pre-v2 empty string default to null unless explicitly customized
    const migratedPlaceholder =
      parsed.subtitlePlaceholderCustomized
        ? parsed.subtitlePlaceholder ?? ''
        : parsed.subtitlePlaceholder && parsed.subtitlePlaceholder.trim() !== ''
        ? parsed.subtitlePlaceholder
        : null;
    // Clear untouched legacy fake template profile ("KIGTTS 娃娘" / "flower") to match clean 1.0.2 empty default
    const rawProfile = parsed.profile ?? null;
    const isUntouchedLegacyFake =
      rawProfile &&
      rawProfile.nickname === 'KIGTTS 娃娘' &&
      rawProfile.bio === '套上头壳，一起集邮扩列吧！' &&
      rawProfile.avatarFrame === 'flower' &&
      !rawProfile.avatarId &&
      !rawProfile.backgroundId;
    return {
      ...fallback,
      ...parsed,
      profile: isUntouchedLegacyFake ? null : rawProfile,
      subtitlePlaceholder: migratedPlaceholder,
      theme: { ...DEFAULT_THEME, ...(parsed.theme ?? {}) },
      subtitleAppearance: { ...DEFAULT_SUBTITLE_APPEARANCE, ...(parsed.subtitleAppearance ?? {}) },
      led: { ...DEFAULT_LED, ...(parsed.led ?? {}) },
      speech: { ...DEFAULT_SPEECH, ...(parsed.speech ?? {}) },
      recognition: { ...DEFAULT_RECOGNITION, ...(parsed.recognition ?? {}) },
      feedback: { ...DEFAULT_FEEDBACK, ...(parsed.feedback ?? {}) },
      quickActions: {
        ...DEFAULT_QUICK_ACTIONS,
        ...(parsed.quickActions ?? {}),
        gestureBindings: {
          ...DEFAULT_QUICK_ACTIONS.gestureBindings,
          ...(parsed.quickActions?.gestureBindings ?? {}),
        },
      },
      camera: (() => {
        const rawCam: Partial<CameraSettings> = parsed.camera ?? {};
        const autoSaveCustomized = Boolean(rawCam.autoSaveToDeviceCustomized);
        const resolvedAutoSave =
          isIosDevice() && !autoSaveCustomized
            ? false
            : typeof rawCam.autoSaveToDevice === 'boolean'
            ? rawCam.autoSaveToDevice
            : !isIosDevice();
        return {
          ...DEFAULT_CAMERA,
          ...rawCam,
          autoSaveToDevice: resolvedAutoSave,
          autoSaveToDeviceCustomized: autoSaveCustomized,
          effects: {
            ...DEFAULT_CAMERA.effects!,
            ...(rawCam.effects ?? {}),
          },
        };
      })(),
      customLuts: Array.isArray(parsed.customLuts) ? parsed.customLuts : [],
      customExpressions: Array.isArray(parsed.customExpressions) ? parsed.customExpressions : [],
      expressionOrder: Array.isArray(parsed.expressionOrder) ? parsed.expressionOrder : [],
    };
  } catch {
    return fallback;
  }
}

export interface StackEntry {
  id: number;
  dest: Destination;
}

export interface ExitingStackEntry extends StackEntry {
  handoff?: PredictiveReturnHandoff | null;
}

export interface ActiveMediaCard {
  phraseId: string;
  type: QuickPhrase['type'];
  title: string;
  mediaId?: string | null;
  webUrl?: string;
  webHtml?: string;
  autoPlay: boolean;
}

export interface AppContextValue {
  // Persisted
  persisted: PersistedState;
  updatePersisted: (updater: (prev: PersistedState) => PersistedState) => void;
  setTheme: (next: ThemeSettings | ((prev: ThemeSettings) => ThemeSettings)) => void;
  setSubtitleAppearance: (next: SubtitleAppearance | ((prev: SubtitleAppearance) => SubtitleAppearance)) => void;
  setLed: (next: LedSettings | ((prev: LedSettings) => LedSettings)) => void;
  setLanguage: (lang: UiLanguageCode) => void;
  quickPageKeysPromptOpen: boolean;
  setQuickPageKeys: (enabled: boolean) => void;
  answerQuickPageKeysPrompt: (enable: boolean, never: boolean) => void;
  // Navigation
  destination: Destination;
  stack: StackEntry[];
  exitingEntries: ExitingStackEntry[];
  canGoBack: boolean;
  navigate: (dest: Destination) => void;
  navigateBack: (handoff?: PredictiveReturnHandoff) => void;
  retireExitingEntry: (id: number) => void;
  // Live home state
  subtitleText: string;
  setSubtitleText: (t: string) => void;
  subtitleHtml: string;
  setSubtitleHtml: (h: string) => void;
  subtitleFlipped: boolean;
  setSubtitleFlipped: React.Dispatch<React.SetStateAction<boolean>>;
  subtitleFullscreen: boolean;
  setSubtitleFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  activeMedia: ActiveMediaCard | null;
  setActiveMedia: (m: ActiveMediaCard | null) => void;
  mediaScale: MediaScaleMode;
  setMediaScale: (s: MediaScaleMode) => void;
  // Quick text panel & triggers
  triggerPhrase: (phrase: QuickPhrase) => void;
  // Speech (TTS)
  voices: SpeechSynthesisVoice[];
  speaking: boolean;
  speakText: (text?: string) => void;
  stopSpeaking: () => void;
  // Recognition (ASR / Listening & Hold-to-Talk Voice Input)
  speechRecognitionSupported: boolean;
  captionsVisible: boolean;
  setCaptionsVisible: (v: boolean) => void;
  listening: boolean;
  transcript: string;
  interimTranscript: string;
  toggleListening: (mode?: 'captions' | 'subtitle') => void;
  stopListening: () => void;
  clearTranscript: () => void;
  voiceInputActive: boolean;
  voiceInputText: string;
  voiceInputSubmitting: boolean;
  continuousVoiceInput: boolean;
  startVoiceInput: () => boolean;
  endVoiceInput: (submit?: boolean, read?: boolean) => void;
  continueVoiceInput: () => void;
  // Theme background image URL & effective theme (includes temporary LED dark override)
  effectiveTheme: ThemeSettings;
  ledDarkOverride: boolean;
  backgroundUrl: string | null;
  systemDark: boolean;
  // Toast & haptics
  toastMessage: string | null;
  showToast: (msg: string) => void;
  haptic: (pattern?: number | number[]) => void;
  // Backup & Reset
  exportFullBackup: () => Promise<void>;
  importFullBackup: (file: File) => Promise<void>;
  clearWebData: () => Promise<void>;
  // Shared card import prompt from URL hash
  incomingSharedCard: PersonalProfile | null;
  dismissIncomingCard: () => void;
  saveIncomingCard: () => void;
  // Helper for onboarding skip
  completeOnboardingWithPresets: (
    presetIds: string[],
    categories: CategoryItem[],
    phrases: QuickPhrase[],
  ) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [persisted, setPersisted] = useState<PersistedState>(() => loadPersisted());
  const nextEntryIdRef = useRef(2);
  const [navState, setNavState] = useState<{
    stack: StackEntry[];
    exiting: ExitingStackEntry[];
  }>({
    stack: [{ id: 1, dest: { name: 'home' } }],
    exiting: [],
  });
  const stack = navState.stack;
  const exitingEntries = navState.exiting;
  const destination = stack[stack.length - 1].dest;
  const instantMotionRef = useRef(false);
  instantMotionRef.current =
    persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion;

  const [systemDark, setSystemDark] = useState(() =>
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
  );
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);

  // Live home editor state
  const [subtitleText, setSubtitleText] = useState('');
  const [subtitleHtml, setSubtitleHtml] = useState('');
  const [subtitleFlipped, setSubtitleFlipped] = useState(false);
  const [subtitleFullscreen, setSubtitleFullscreen] = useState(false);
  const [activeMedia, setActiveMedia] = useState<ActiveMediaCard | null>(null);
  const [mediaScale, setMediaScale] = useState<MediaScaleMode>('FIT');

  // TTS state
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);

  // ASR state (Listening captions + Native Hold-to-Talk Voice Input)
  const [captionsVisible, setCaptionsVisible] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceInputActive, setVoiceInputActive] = useState(false);
  const [voiceInputText, setVoiceInputText] = useState('');
  const [voiceInputSubmitting, setVoiceInputSubmitting] = useState(false);
  const [continuousVoiceInput, setContinuousVoiceInput] = useState(false);
  const recognitionRef = useRef<any>(null);
  const listeningModeRef = useRef<'captions' | 'subtitle' | 'voice'>('captions');
  const shouldKeepListeningRef = useRef(false);
  const voiceSessionIdRef = useRef(0);
  const voiceCommittedRef = useRef('');
  const voiceLatestTextRef = useRef('');
  const voiceActiveRef = useRef(false);
  const voiceContinuousRef = useRef(false);
  const voiceSubmittingRef = useRef(false);
  const voiceReadOnSubmitRef = useRef(false);
  const voiceSubmitTimerRef = useRef<number | null>(null);
  const autoPlaybackRef = useRef(persisted.autoPlayback);
  autoPlaybackRef.current = persisted.autoPlayback;
  const speakTextRef = useRef<(t?: string) => void>(() => {});

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // E-ink recommendation prompt for quick phrase paging controls (`QuickPageKeysPreference.kt`)
  const [quickPageKeysPromptOpen, setQuickPageKeysPromptOpen] = useState(false);
  const prevInkScreenRef = useRef(persisted.theme.inkScreen);
  const quickPageKeysRef = useRef(persisted.feedback.quickPageKeys);
  quickPageKeysRef.current = persisted.feedback.quickPageKeys;
  const skipQuickPageKeysPromptRef = useRef(persisted.feedback.skipQuickPageKeysPrompt);
  skipQuickPageKeysPromptRef.current = persisted.feedback.skipQuickPageKeysPrompt;

  useEffect(() => {
    const prevInk = prevInkScreenRef.current;
    const nextInk = persisted.theme.inkScreen;
    prevInkScreenRef.current = nextInk;
    if (prevInk === nextInk) return;
    setQuickPageKeysPromptOpen(
      nextInk && !quickPageKeysRef.current && !skipQuickPageKeysPromptRef.current,
    );
  }, [persisted.theme.inkScreen]);

  const setQuickPageKeys = useCallback((enabled: boolean) => {
    setPersisted((prev) => ({
      ...prev,
      feedback: { ...prev.feedback, quickPageKeys: enabled },
    }));
    setQuickPageKeysPromptOpen(false);
  }, []);

  const answerQuickPageKeysPrompt = useCallback((enable: boolean, never: boolean) => {
    setPersisted((prev) => ({
      ...prev,
      feedback: {
        ...prev.feedback,
        ...(never ? { skipQuickPageKeysPrompt: true } : {}),
        ...(enable ? { quickPageKeys: true } : {}),
      },
    }));
    setQuickPageKeysPromptOpen(false);
  }, []);

  // Shared incoming card via URL hash
  const [incomingSharedCard, setIncomingSharedCard] = useState<PersonalProfile | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), msg.length > 40 ? 3400 : 2200);
  }, []);

  const haptic = useCallback(
    (pattern: number | number[] = 12) => {
      if (!persisted.feedback.hapticsEnabled) return;
      triggerHapticFeedback(pattern);
    },
    [persisted.feedback.hapticsEnabled],
  );

  // Install iOS 17.4–27 real-tap switch haptic overlays on interactive buttons/controls
  useEffect(
    () => installIosHapticTriggers(persisted.feedback.hapticsEnabled),
    [persisted.feedback.hapticsEnabled],
  );

  // Install modern Android 12–16 / Material 3 soft diffused ripples globally (disabled in ink/reduced-motion)
  useEffect(
    () => installM3Ripples(!persisted.theme.inkScreen && !persisted.subtitleAppearance.reducedMotion),
    [persisted.theme.inkScreen, persisted.subtitleAppearance.reducedMotion],
  );

  // Global button/control haptic feedback matching native KIGTTS `feedbackClick` (Android vibration + iOS fallback)
  useEffect(() => {
    if (!persisted.feedback.hapticsEnabled) return;
    if (isIosDevice()) return; // iOS uses real-tap `<label><input switch></label>` overlays from installIosHapticTriggers
    const INTERACTIVE_SELECTOR =
      'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="switch"], [role="radio"], [role="tab"], [data-haptic-tap="true"]';
    const onInteractiveClick = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      if (isHapticProxyEvent(e.target)) return;
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('[data-no-haptic="true"], .subtitle-body-wrap')) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable)
      ) {
        return;
      }
      if (e.target.closest(INTERACTIVE_SELECTOR)) {
        triggerHapticFeedback(10);
      }
    };
    document.addEventListener('click', onInteractiveClick, false);
    return () => document.removeEventListener('click', onInteractiveClick, false);
  }, [persisted.feedback.hapticsEnabled]);

  // Persist to localStorage (debounced 280ms to prevent main-thread JSON stalls during 120Hz pinch/sliders,
  // with synchronous flush on pagehide/backgrounding so zero state is ever lost)
  const latestPersistedRef = useRef(persisted);
  latestPersistedRef.current = persisted;
  const persistDirtyRef = useRef(false);

  useEffect(() => {
    persistDirtyRef.current = true;
    const timer = window.setTimeout(() => {
      persistDirtyRef.current = false;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistedRef.current));
      } catch {
        // storage quota full
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [persisted]);

  useEffect(() => {
    const flushNow = () => {
      if (!persistDirtyRef.current) return;
      persistDirtyRef.current = false;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistedRef.current));
      } catch {
        // ignore
      }
    };
    const onVisChange = () => {
      if (document.hidden) flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      flushNow();
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, []);

  // Listen to OS dark mode changes
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Load custom fonts stored in IndexedDB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const f of persisted.customFonts) {
        const rec = await getMediaRecord(f.mediaId);
        if (!rec || cancelled) continue;
        try {
          const buf = await rec.blob.arrayBuffer();
          const face = new FontFace(f.family, buf);
          await face.load();
          document.fonts.add(face);
        } catch {
          // ignore broken font
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [persisted.customFonts]);

  // Native KIGTTS 1.0.2 LED temporary dark theme (`NativeLedAppearanceTest.kt:42`):
  // When LED mode is active on Home (and inkScreen is off, no media card open), temporarily
  // switch to pure-black dark mode with dimmed backdrop without mutating saved user theme settings.
  const ledDarkOverride =
    persisted.led.enabled &&
    !persisted.theme.inkScreen &&
    activeMedia === null &&
    destination.name === 'home';

  const effectiveTheme = useMemo<ThemeSettings>(
    () =>
      ledDarkOverride
        ? { ...persisted.theme, mode: 'DARK', deeperDark: true, backgroundDim: 1 }
        : persisted.theme,
    [ledDarkOverride, persisted.theme],
  );

  // Resolve and apply Material 3 Expressive theme synchronously before paint & child effects
  useLayoutEffect(() => {
    const palette = resolvePalette(effectiveTheme, systemDark);
    const customFont =
      effectiveTheme.fontFamily !== 'system'
        ? persisted.customFonts.find((f) => f.id === effectiveTheme.fontFamily)?.family ||
          effectiveTheme.fontFamily
        : undefined;
    applyThemeToDocument(
      effectiveTheme,
      palette,
      persisted.subtitleAppearance.reducedMotion,
      customFont ? `"${customFont}"` : undefined,
    );
  }, [effectiveTheme, persisted.subtitleAppearance.reducedMotion, persisted.customFonts, systemDark]);

  // Load background image URL from IndexedDB
  useEffect(() => {
    let active = true;
    if (!persisted.theme.backgroundId || persisted.theme.inkScreen) {
      setBackgroundUrl(null);
      return;
    }
    getMediaObjectUrl(persisted.theme.backgroundId).then((url) => {
      if (active) setBackgroundUrl(url);
    });
    return () => {
      active = false;
    };
  }, [persisted.theme.backgroundId, persisted.theme.inkScreen]);

  // Load browser TTS voices
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length) setVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  // Parse incoming shared card from URL hash (#card=base64json)
  useEffect(() => {
    const checkHash = () => {
      const hash = window.location.hash;
      if (!hash.startsWith('#card=')) return;
      try {
        const b64 = decodeURIComponent(hash.slice(6));
        const bin = atob(b64);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const json = new TextDecoder().decode(bytes);
        const parsed = JSON.parse(json) as PersonalProfile;
        if (parsed && typeof parsed.nickname === 'string') {
          setIncomingSharedCard(parsed);
        }
      } catch {
        // invalid hash
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, []);

  const updatePersisted = useCallback((updater: (prev: PersistedState) => PersistedState) => {
    setPersisted(updater);
  }, []);

  const setTheme = useCallback(
    (next: ThemeSettings | ((prev: ThemeSettings) => ThemeSettings)) => {
      setPersisted((prev) => ({
        ...prev,
        theme: typeof next === 'function' ? next(prev.theme) : next,
      }));
    },
    [],
  );

  const setSubtitleAppearance = useCallback(
    (next: SubtitleAppearance | ((prev: SubtitleAppearance) => SubtitleAppearance)) => {
      setPersisted((prev) => ({
        ...prev,
        subtitleAppearance: typeof next === 'function' ? next(prev.subtitleAppearance) : next,
      }));
    },
    [],
  );

  const setLed = useCallback((next: LedSettings | ((prev: LedSettings) => LedSettings)) => {
    setPersisted((prev) => ({
      ...prev,
      led: typeof next === 'function' ? next(prev.led) : next,
    }));
  }, []);

  const setLanguage = useCallback((lang: UiLanguageCode) => {
    setPersisted((prev) => ({ ...prev, language: lang }));
  }, []);

  const canGoBack = stack.length > 1;
  const stackLenRef = useRef(stack.length);
  stackLenRef.current = stack.length;

  const retireExitingEntry = useCallback((id: number) => {
    setNavState((prev) => {
      if (!prev.exiting.some((e) => e.id === id)) return prev;
      return {
        ...prev,
        exiting: prev.exiting.filter((e) => e.id !== id),
      };
    });
  }, []);

  const navigate = useCallback((dest: Destination) => {
    haptic(8);
    const id = nextEntryIdRef.current++;
    setNavState((prev) => ({
      stack: [...prev.stack, { id, dest }],
      exiting: prev.exiting,
    }));
    // Only sync browser history on Android so hardware/system Back button works cleanly.
    // On iOS, NEVER pushState because WebKit's native Back/Forward edge swipes conflict
    // with our in-app lower-edge swipe-back gesture and create broken Forward states.
    if (isAndroidDevice()) {
      try {
        window.history.pushState({ kigttsRoute: dest.name }, '');
      } catch {
        // ignore history errors in restricted frames
      }
    }
  }, [haptic]);

  const popTopEntry = useCallback((handoff?: PredictiveReturnHandoff) => {
    setNavState((prev) => {
      if (prev.stack.length <= 1) return prev;
      const popped = prev.stack[prev.stack.length - 1];
      const nextStack = prev.stack.slice(0, -1);
      if (instantMotionRef.current) {
        return { stack: nextStack, exiting: [] };
      }
      return {
        stack: nextStack,
        exiting: [...prev.exiting.slice(-2), { ...popped, handoff: handoff ?? null }],
      };
    });
  }, []);

  const navigateBack = useCallback(
    (handoff?: PredictiveReturnHandoff) => {
      haptic(8);
      popTopEntry(handoff);
    },
    [haptic, popTopEntry],
  );

  // Sync Android hardware/system Back button via popstate (disabled on iOS to prevent WebApp swipe conflict)
  useEffect(() => {
    if (!isAndroidDevice()) return;
    const onPopState = () => {
      if (wasBackRecentlyHandled()) return;
      markBackHandled();
      if (dispatchCustomBackHandler()) {
        haptic(8);
        return;
      }
      if (stackLenRef.current > 1) {
        haptic(8);
        popTopEntry();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [haptic, popTopEntry]);

  // TTS playback
  const stopSpeaking = useCallback(() => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }, []);

  const speakText = useCallback(
    (overrideText?: string) => {
      const target = (overrideText ?? subtitleText).trim();
      if (!target) return;
      if (!('speechSynthesis' in window)) {
        showToast(translateUi('speech.unsupported', undefined, '当前浏览器不支持内置语音合成 (Web Speech API)'));
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(target);
      utter.rate = persisted.speech.rate;
      utter.pitch = persisted.speech.pitch;
      utter.volume = persisted.speech.volume;
      utter.lang = persisted.speech.lang || 'zh-CN';
      if (persisted.speech.voiceURI) {
        const matched = voices.find((v) => v.voiceURI === persisted.speech.voiceURI);
        if (matched) utter.voice = matched;
      }
      utter.onstart = () => setSpeaking(true);
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(utter);
    },
    [subtitleText, persisted.speech, voices, showToast],
  );

  // Trigger quick phrase card
  const triggerPhrase = useCallback(
    (phrase: QuickPhrase) => {
      haptic(10);
      if (phrase.type === 'MEDIA' || phrase.type === 'PAGE' || phrase.type === 'AUDIO') {
        setActiveMedia({
          phraseId: phrase.id,
          type: phrase.type,
          title: phrase.title || phrase.text,
          mediaId: phrase.mediaId,
          webUrl: phrase.webUrl,
          webHtml: phrase.webHtml,
          autoPlay: phrase.autoPlay,
        });
        if (phrase.type === 'AUDIO' && phrase.text) {
          setSubtitleText(phrase.text);
          setSubtitleHtml(phrase.richHtml || '');
        }
      } else {
        setActiveMedia(null);
        setSubtitleText(phrase.text);
        setSubtitleHtml(phrase.richHtml || '');
        if (persisted.autoPlayback) {
          speakText(phrase.text);
        }
      }
    },
    [haptic, persisted.autoPlayback, speakText],
  );

  // Web Speech Recognition (Captions + Native Hold-to-Talk Voice Input with single microphone lease)
  speakTextRef.current = speakText;

  const speechRecognitionSupported = useMemo(() => {
    const w = window as any;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  const clearVoiceSubmitTimer = useCallback(() => {
    if (voiceSubmitTimerRef.current !== null) {
      window.clearTimeout(voiceSubmitTimerRef.current);
      voiceSubmitTimerRef.current = null;
    }
  }, []);

  const tearDownRecognition = useCallback(
    (abort = false) => {
      voiceSessionIdRef.current += 1;
      clearVoiceSubmitTimer();
      shouldKeepListeningRef.current = false;
      voiceActiveRef.current = false;
      voiceContinuousRef.current = false;
      voiceSubmittingRef.current = false;
      voiceReadOnSubmitRef.current = false;
      voiceCommittedRef.current = '';
      voiceLatestTextRef.current = '';
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.onstart = null;
          rec.onresult = null;
          rec.onend = null;
          rec.onerror = null;
          if (abort && typeof rec.abort === 'function') rec.abort();
          else rec.stop();
        } catch {
          // ignore
        }
      }
      setListening(false);
      setInterimTranscript('');
      setVoiceInputActive(false);
      setVoiceInputSubmitting(false);
      setContinuousVoiceInput(false);
      setVoiceInputText('');
    },
    [clearVoiceSubmitTimer],
  );

  const stopListening = useCallback(() => {
    tearDownRecognition(false);
  }, [tearDownRecognition]);

  const deliverVoiceInputText = useCallback((raw: string, explicitRead: boolean) => {
    const text = raw.trim();
    if (!text) return;
    setActiveMedia(null);
    setSubtitleText(text);
    setSubtitleHtml('');
    if (explicitRead || autoPlaybackRef.current) {
      speakTextRef.current(text);
    }
  }, []);

  const startVoiceInput = useCallback((): boolean => {
    const w = window as any;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      showToast(translateUi('listening.browser_unsupported', undefined, '当前浏览器不支持实时语音识别（建议使用 Chrome / Edge / Safari）'));
      return false;
    }

    tearDownRecognition(true);
    const epoch = ++voiceSessionIdRef.current;
    listeningModeRef.current = 'voice';
    shouldKeepListeningRef.current = true;
    voiceActiveRef.current = true;
    voiceContinuousRef.current = false;
    voiceSubmittingRef.current = false;
    voiceReadOnSubmitRef.current = false;
    voiceCommittedRef.current = '';
    voiceLatestTextRef.current = '';
    setCaptionsVisible(false);
    setVoiceInputActive(true);
    setContinuousVoiceInput(false);
    setVoiceInputSubmitting(false);
    setVoiceInputText('');

    const rec = new Ctor();
    rec.lang = persisted.recognition.lang || 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      if (epoch !== voiceSessionIdRef.current) return;
      setListening(true);
    };

    rec.onresult = (event: any) => {
      if (epoch !== voiceSessionIdRef.current) return;
      let finalChunk = '';
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalChunk += piece;
        } else {
          interim += piece;
        }
      }

      if (voiceContinuousRef.current) {
        if (finalChunk.trim()) {
          const clean = finalChunk.trim();
          setActiveMedia(null);
          setSubtitleText(clean);
          setSubtitleHtml('');
          voiceLatestTextRef.current = clean;
          setVoiceInputText(clean);
        } else if (interim.trim()) {
          voiceLatestTextRef.current = interim.trim();
          setVoiceInputText(interim.trim());
        }
        return;
      }

      if (finalChunk) {
        voiceCommittedRef.current = voiceCommittedRef.current
          ? `${voiceCommittedRef.current}${finalChunk}`
          : finalChunk;
      }
      const combined = `${voiceCommittedRef.current}${interim}`.trim();
      voiceLatestTextRef.current = combined;
      setVoiceInputText(combined);
    };

    rec.onerror = (e: any) => {
      if (epoch !== voiceSessionIdRef.current) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        showToast(translateUi('listening.mic_denied_web', undefined, '未获得麦克风权限，请在浏览器地址栏允许麦克风权限'));
        tearDownRecognition(true);
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        if (voiceSubmittingRef.current) {
          const text = voiceLatestTextRef.current;
          const read = voiceReadOnSubmitRef.current;
          tearDownRecognition(true);
          deliverVoiceInputText(text, read);
        } else {
          showToast(
            e.error === 'network'
              ? translateUi('listening.network_required', undefined, '语音识别需要网络连接，请检查网络后重试')
              : translateUi('listening.interrupted', { error: e.error }, `语音识别中断：${e.error}`),
          );
          tearDownRecognition(true);
        }
      }
    };

    rec.onend = () => {
      if (epoch !== voiceSessionIdRef.current) return;
      if (voiceSubmittingRef.current) {
        const text = voiceLatestTextRef.current;
        const read = voiceReadOnSubmitRef.current;
        tearDownRecognition(false);
        deliverVoiceInputText(text, read);
        return;
      }
      if (voiceActiveRef.current && shouldKeepListeningRef.current) {
        try {
          rec.start();
          return;
        } catch {
          // fall through to clean teardown if browser rejects auto-restart
        }
      }
      tearDownRecognition(false);
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      return true;
    } catch {
      tearDownRecognition(true);
      showToast(translateUi('listening.start_failed', undefined, '无法启动语音输入，请重试'));
      return false;
    }
  }, [persisted.recognition.lang, showToast, tearDownRecognition, deliverVoiceInputText]);

  const endVoiceInput = useCallback(
    (submit = false, read = false) => {
      if (!voiceActiveRef.current) return;
      if (!submit || voiceContinuousRef.current) {
        tearDownRecognition(true);
        return;
      }
      if (voiceSubmittingRef.current) return;
      voiceSubmittingRef.current = true;
      voiceReadOnSubmitRef.current = read;
      shouldKeepListeningRef.current = false;
      setVoiceInputSubmitting(true);

      const epoch = voiceSessionIdRef.current;
      const rec = recognitionRef.current;
      try {
        rec?.stop();
      } catch {
        // ignore
      }

      clearVoiceSubmitTimer();
      // Native RELEASE_GRACE_MS fallback: flush latest recognized text quickly if onend lags
      voiceSubmitTimerRef.current = window.setTimeout(() => {
        if (epoch !== voiceSessionIdRef.current) return;
        const text = voiceLatestTextRef.current;
        const shouldRead = voiceReadOnSubmitRef.current;
        tearDownRecognition(true);
        deliverVoiceInputText(text, shouldRead);
      }, 380);
    },
    [tearDownRecognition, clearVoiceSubmitTimer, deliverVoiceInputText],
  );

  const continueVoiceInput = useCallback(() => {
    if (!voiceActiveRef.current || voiceContinuousRef.current) return;
    voiceContinuousRef.current = true;
    setContinuousVoiceInput(true);
    const current = voiceLatestTextRef.current.trim();
    if (current) {
      setActiveMedia(null);
      setSubtitleText(current);
      setSubtitleHtml('');
    }
    voiceCommittedRef.current = '';
    showToast(translateUi('listening.continuous_voice_started', undefined, '已进入持续语音输入，长按底栏可停止'));
  }, [showToast]);

  const startRecognitionSession = useCallback(
    (mode: 'captions' | 'subtitle') => {
      const w = window as any;
      const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!Ctor) {
        showToast(translateUi('listening.browser_unsupported', undefined, '当前浏览器不支持实时语音识别（建议使用 Chrome / Edge / Safari）'));
        return;
      }
      tearDownRecognition(true);
      const epoch = ++voiceSessionIdRef.current;
      listeningModeRef.current = mode;
      shouldKeepListeningRef.current = true;
      if (mode === 'captions') setCaptionsVisible(true);

      const rec = new Ctor();
      rec.lang = persisted.recognition.lang || 'zh-CN';
      rec.continuous = persisted.recognition.continuous;
      rec.interimResults = !persisted.recognition.finalOnly;

      rec.onstart = () => {
        if (epoch !== voiceSessionIdRef.current) return;
        setListening(true);
      };
      rec.onresult = (event: any) => {
        if (epoch !== voiceSessionIdRef.current) return;
        let finalChunk = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalChunk += text;
          } else {
            interim += text;
          }
        }
        if (listeningModeRef.current === 'subtitle') {
          if (finalChunk) {
            setSubtitleText((prev) => (prev ? `${prev}${finalChunk}` : finalChunk));
          }
          setInterimTranscript(interim);
        } else {
          if (finalChunk) {
            setTranscript((prev) => (prev ? `${prev}\n${finalChunk.trim()}` : finalChunk.trim()));
          }
          setInterimTranscript(interim);
        }
      };
      rec.onerror = (e: any) => {
        if (epoch !== voiceSessionIdRef.current) return;
        if (e.error === 'not-allowed') {
          showToast(translateUi('listening.mic_denied_web', undefined, '未获得麦克风权限，请在浏览器地址栏允许麦克风权限'));
          shouldKeepListeningRef.current = false;
          setListening(false);
        } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
          showToast(translateUi('listening.interrupted', { error: e.error }, `语音识别中断：${e.error}`));
        }
      };
      rec.onend = () => {
        if (epoch !== voiceSessionIdRef.current) return;
        if (shouldKeepListeningRef.current && persisted.recognition.continuous) {
          try {
            rec.start();
          } catch {
            setListening(false);
            shouldKeepListeningRef.current = false;
          }
        } else {
          setListening(false);
          setInterimTranscript('');
        }
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch {
        setListening(false);
      }
    },
    [persisted.recognition, showToast, tearDownRecognition],
  );

  const toggleListening = useCallback(
    (mode: 'captions' | 'subtitle' = 'captions') => {
      haptic(12);
      if (listening && !voiceActiveRef.current) {
        stopListening();
      } else {
        startRecognitionSession(mode);
      }
    },
    [haptic, listening, stopListening, startRecognitionSession],
  );

  const clearTranscript = useCallback(() => {
    setTranscript('');
    setInterimTranscript('');
  }, []);

  // Full backup & restore (including IndexedDB blobs as base64 data URLs)
  const exportFullBackup = useCallback(async () => {
    const allMedia = await listAllMedia();
    const encodedMedia = await Promise.all(
      allMedia.map(async (m) => ({
        id: m.id,
        kind: m.kind,
        name: m.name,
        mimeType: m.mimeType,
        createdAt: m.createdAt,
        dataUrl: await blobToDataUrl(m.blob),
      })),
    );
    const payload = {
      format: 'kigtts-web-backup',
      version: '1.0.0',
      exportedAt: Date.now(),
      state: persisted,
      media: encodedMedia,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kigtts-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(translateUi('backup.exported_toast', undefined, '备份已导出'));
  }, [persisted, showToast]);

  const importFullBackup = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (data.format !== 'kigtts-web-backup' || !data.state) {
          showToast(translateUi('backup.unrecognized_format', undefined, '无法识别的备份文件格式'));
          return;
        }
        if (Array.isArray(data.media)) {
          for (const item of data.media) {
            if (item.id && item.dataUrl) {
              const blob = dataUrlToBlob(item.dataUrl);
              await saveMediaBlob(blob, item.kind || 'IMAGE', item.name || item.id, item.id);
              revokeMediaObjectUrl(item.id);
            }
          }
        }
        const importedInk = Boolean(data.state?.theme?.inkScreen);
        prevInkScreenRef.current = importedInk;
        setQuickPageKeysPromptOpen(false);
        setPersisted((prev) => ({
          ...prev,
          ...data.state,
          feedback: { ...DEFAULT_FEEDBACK, ...(data.state.feedback ?? {}) },
          onboardingDone: true,
        }));
        showToast(translateUi('backup.restored_toast', undefined, '备份还原成功'));
      } catch {
        showToast(translateUi('backup.parse_error_toast', undefined, '备份解析失败，请检查文件'));
      }
    },
    [showToast],
  );

  const clearWebData = useCallback(async () => {
    await clearAllMedia();
    localStorage.removeItem(STORAGE_KEY);
    setPersisted((prev) => ({
      ...loadPersisted(),
      onboardingDone: true,
      categories: prev.categories,
      phrases: prev.phrases,
      selectedCategory: prev.selectedCategory,
    }));
    showToast(translateUi('backup.web_cache_cleared', undefined, '网页缓存与媒体数据已清除'));
  }, [showToast]);

  const dismissIncomingCard = useCallback(() => {
    setIncomingSharedCard(null);
    if (window.location.hash.startsWith('#card=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const saveIncomingCard = useCallback(() => {
    if (!incomingSharedCard) return;
    setPersisted((prev) => {
      const exists = prev.favorites.some((f) => f.id === incomingSharedCard.id);
      const nextFavs = exists
        ? prev.favorites.map((f) => (f.id === incomingSharedCard.id ? incomingSharedCard : f))
        : [incomingSharedCard, ...prev.favorites];
      return { ...prev, favorites: nextFavs };
    });
    showToast(
      translateUi(
        'profile.incoming_saved',
        { name: incomingSharedCard.nickname },
        `已将「${incomingSharedCard.nickname}」收进扩列收藏夹`,
      ),
    );
    dismissIncomingCard();
  }, [incomingSharedCard, dismissIncomingCard, showToast]);

  const completeOnboardingWithPresets = useCallback(
    (_presetIds: string[], categories: CategoryItem[], phrases: QuickPhrase[]) => {
      setPersisted((prev) => ({
        ...prev,
        onboardingDone: true,
        categories: categories.length > 0 ? categories : prev.categories,
        phrases: phrases.length > 0 ? phrases : prev.phrases,
        selectedCategory: categories[0]?.name || prev.selectedCategory,
      }));
    },
    [],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      persisted,
      updatePersisted,
      setTheme,
      setSubtitleAppearance,
      setLed,
      setLanguage,
      quickPageKeysPromptOpen,
      setQuickPageKeys,
      answerQuickPageKeysPrompt,
      destination,
      stack,
      exitingEntries,
      canGoBack,
      navigate,
      navigateBack,
      retireExitingEntry,
      subtitleText,
      setSubtitleText,
      subtitleHtml,
      setSubtitleHtml,
      subtitleFlipped,
      setSubtitleFlipped,
      subtitleFullscreen,
      setSubtitleFullscreen,
      activeMedia,
      setActiveMedia,
      mediaScale,
      setMediaScale,
      triggerPhrase,
      voices,
      speaking,
      speakText,
      stopSpeaking,
      speechRecognitionSupported,
      captionsVisible,
      setCaptionsVisible,
      listening,
      transcript,
      interimTranscript,
      toggleListening,
      stopListening,
      clearTranscript,
      voiceInputActive,
      voiceInputText,
      voiceInputSubmitting,
      continuousVoiceInput,
      startVoiceInput,
      endVoiceInput,
      continueVoiceInput,
      effectiveTheme,
      ledDarkOverride,
      backgroundUrl,
      systemDark,
      toastMessage,
      showToast,
      haptic,
      exportFullBackup,
      importFullBackup,
      clearWebData,
      incomingSharedCard,
      dismissIncomingCard,
      saveIncomingCard,
      completeOnboardingWithPresets,
    }),
    [
      persisted,
      updatePersisted,
      setTheme,
      setSubtitleAppearance,
      setLed,
      setLanguage,
      quickPageKeysPromptOpen,
      setQuickPageKeys,
      answerQuickPageKeysPrompt,
      destination,
      stack,
      exitingEntries,
      canGoBack,
      navigate,
      navigateBack,
      retireExitingEntry,
      subtitleText,
      subtitleHtml,
      subtitleFlipped,
      subtitleFullscreen,
      activeMedia,
      mediaScale,
      triggerPhrase,
      voices,
      speaking,
      speakText,
      stopSpeaking,
      speechRecognitionSupported,
      captionsVisible,
      listening,
      transcript,
      interimTranscript,
      toggleListening,
      stopListening,
      clearTranscript,
      voiceInputActive,
      voiceInputText,
      voiceInputSubmitting,
      continuousVoiceInput,
      startVoiceInput,
      endVoiceInput,
      continueVoiceInput,
      effectiveTheme,
      ledDarkOverride,
      backgroundUrl,
      systemDark,
      toastMessage,
      showToast,
      haptic,
      exportFullBackup,
      importFullBackup,
      clearWebData,
      incomingSharedCard,
      dismissIncomingCard,
      saveIncomingCard,
      completeOnboardingWithPresets,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export { DEFAULT_PRESET_IDS, deleteMediaRecord, getMediaObjectUrl, getMediaRecord, saveMediaBlob };
