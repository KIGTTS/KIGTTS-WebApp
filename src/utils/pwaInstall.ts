import { useEffect, useState } from 'react';

export type InstallPlatform = 'ios' | 'android' | 'desktop';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaInstallState {
  isStandalone: boolean;
  canNativePrompt: boolean;
  platform: InstallPlatform;
  isIosNonSafari: boolean;
  isMacSafari: boolean;
  isInAppBrowser: boolean;
}

const DISMISS_KEY = 'kigtts_web_install_banner_dismissed_v1';
const ANDROID_APP_DISMISS_KEY = 'kigtts_android_app_banner_dismissed_v1';

export const ANDROID_APP_LINKS = {
  apk: 'https://github.com/KIGTTS/KIGTTSNEXT/releases/latest/download/KIGTTS.apk',
  releases: 'https://github.com/KIGTTS/KIGTTSNEXT/releases/latest',
  website: 'https://kigtts.lhtstudio.com',
} as const;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedOverride = false;
let initialized = false;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function detectStandalone(): boolean {
  if (installedOverride) return true;
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.matchMedia?.('(display-mode: minimal-ui)').matches === true
  );
}

function detectEnvironment(): Omit<PwaInstallState, 'isStandalone' | 'canNativePrompt'> {
  if (typeof navigator === 'undefined') {
    return { platform: 'desktop', isIosNonSafari: false, isMacSafari: false, isInAppBrowser: false };
  }
  const ua = navigator.userAgent || '';
  const isIPadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const isIos = /iPhone|iPad|iPod/i.test(ua) || isIPadOs;
  const isAndroid = /Android/i.test(ua);
  const isInAppBrowser = /MicroMessenger|QQ\/|Weibo|ByteLocale|Aweme|Douyin|BiliApp/i.test(ua);

  const isIosNonSafari =
    isIos &&
    (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Quark|UCBrowser|baiduboxapp/i.test(ua) ||
      isInAppBrowser ||
      !/Safari/i.test(ua));

  const isMacSafari =
    !isIos &&
    /Macintosh/i.test(ua) &&
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|Edg|Firefox|OPR/i.test(ua);

  const platform: InstallPlatform = isIos ? 'ios' : isAndroid ? 'android' : 'desktop';
  return { platform, isIosNonSafari, isMacSafari, isInAppBrowser };
}

function getSnapshot(): PwaInstallState {
  const env = detectEnvironment();
  return {
    isStandalone: detectStandalone(),
    canNativePrompt: deferredPrompt !== null && !detectStandalone(),
    ...env,
  };
}

export function initPwaInstallListener(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedOverride = true;
    notify();
  });

  const mq = window.matchMedia?.('(display-mode: standalone)');
  mq?.addEventListener?.('change', notify);
}

export async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const evt = deferredPrompt;
  try {
    await evt.prompt();
    const choice = await evt.userChoice;
    if (choice.outcome === 'accepted') {
      deferredPrompt = null;
      installedOverride = true;
      notify();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export function isInstallBannerDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstallBanner(): void {
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function isAndroidAppBannerDismissed(): boolean {
  try {
    return localStorage.getItem(ANDROID_APP_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissAndroidAppBanner(): void {
  try {
    localStorage.setItem(ANDROID_APP_DISMISS_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function usePwaInstall() {
  const [state, setState] = useState<PwaInstallState>(() => {
    initPwaInstallListener();
    return getSnapshot();
  });

  useEffect(() => {
    initPwaInstallListener();
    const update = () => setState(getSnapshot());
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);

  return {
    ...state,
    promptInstall: triggerNativeInstall,
  };
}
