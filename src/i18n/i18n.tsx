import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { CategoryItem, QuickPhrase, UiLanguageCode } from '../types/app';
import { QUICK_TEXT_PRESET_DEFS } from '../data/presets';

export interface UiLanguageOption {
  code: UiLanguageCode;
  label: string;
  nativeLabel: string;
}

export const UI_LANGUAGES: UiLanguageOption[] = [
  { code: 'system', label: '跟随系统', nativeLabel: 'Follow System' },
  { code: 'zh-CN', label: '简体中文', nativeLabel: '简体中文' },
  { code: 'zh-CN-x-casual', label: '简体中文（轻松）', nativeLabel: '简体中文（轻松）' },
  { code: 'zh-TW', label: '繁體中文', nativeLabel: '繁體中文' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'ja', label: '日本語', nativeLabel: '日本語' },
  { code: 'ko', label: '한국어', nativeLabel: '한국어' },
];

type Dict = Record<string, string>;
const dictCache = new Map<string, Dict>();

export function resolveEffectiveLocale(choice: UiLanguageCode): Exclude<UiLanguageCode, 'system'> {
  if (choice !== 'system') return choice;
  const nav = (navigator.language || 'zh-CN').toLowerCase();
  if (nav.startsWith('zh-tw') || nav.startsWith('zh-hk') || nav.startsWith('zh-mo') || nav.includes('hant')) {
    return 'zh-TW';
  }
  if (nav.startsWith('zh')) return 'zh-CN';
  if (nav.startsWith('ja')) return 'ja';
  if (nav.startsWith('ko')) return 'ko';
  return 'en';
}

async function fetchDict(locale: string): Promise<Dict> {
  const hit = dictCache.get(locale);
  if (hit) return hit;
  try {
    const res = await fetch(`./assets/i18n/${locale}.json`);
    if (!res.ok) return {};
    const json = (await res.json()) as Dict;
    dictCache.set(locale, json);
    return json;
  } catch {
    return {};
  }
}

export interface I18nContextValue {
  language: UiLanguageCode;
  effectiveLocale: Exclude<UiLanguageCode, 'system'>;
  ready: boolean;
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
}

function interpolateParams(str: string, params?: Record<string, string | number>): string {
  if (!params) return str;
  let out = str;
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}

let activeTranslator: I18nContextValue['t'] = (key, params, fallback) =>
  interpolateParams(fallback ?? key, params);

export function translateUi(
  key: string,
  params?: Record<string, string | number>,
  fallback?: string,
): string {
  return activeTranslator(key, params, fallback);
}

export function getUiLanguageLabel(code: UiLanguageCode, t: I18nContextValue['t']): string {
  if (code === 'system') return t('language.system', undefined, '跟随系统');
  return UI_LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

export function getDisplayFontName(
  theme: { fontFamily: string; fontName: string },
  t: I18nContextValue['t'],
): string {
  if (theme.fontFamily === 'system' || !theme.fontName || theme.fontName === '系统默认') {
    return t('appearance.system_font', undefined, '系统默认');
  }
  return theme.fontName;
}

const I18nContext = createContext<I18nContextValue>({
  language: 'system',
  effectiveLocale: 'zh-CN',
  ready: false,
  t: (k, params, fb) => interpolateParams(fb ?? k, params),
});

export const I18nProvider: React.FC<{
  language: UiLanguageCode;
  children: React.ReactNode;
}> = ({ language, children }) => {
  const effectiveLocale = resolveEffectiveLocale(language);
  const [dicts, setDicts] = useState<{ primary: Dict; zh: Dict; en: Dict }>({
    primary: {},
    zh: {},
    en: {},
  });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [primary, zhFallback, enFallback] = await Promise.all([
        fetchDict(effectiveLocale),
        effectiveLocale === 'zh-CN' ? Promise.resolve({}) : fetchDict('zh-CN'),
        effectiveLocale === 'en' ? Promise.resolve({}) : fetchDict('en'),
      ]);
      if (cancelled) return;
      setDicts({ primary, zh: zhFallback, en: enFallback });
      setReady(true);
      document.documentElement.lang = effectiveLocale === 'zh-CN-x-casual' ? 'zh-CN' : effectiveLocale;
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveLocale]);

  const value = useMemo<I18nContextValue>(() => {
    const isChineseLocale =
      effectiveLocale === 'zh-CN' ||
      effectiveLocale === 'zh-CN-x-casual' ||
      effectiveLocale === 'zh-TW';
    const t: I18nContextValue['t'] = (key, params, fallback) => {
      const raw = isChineseLocale
        ? (dicts.primary[key] ?? dicts.zh[key] ?? dicts.en[key] ?? fallback ?? key)
        : (dicts.primary[key] ?? dicts.en[key] ?? dicts.zh[key] ?? fallback ?? key);
      return interpolateParams(raw, params);
    };
    activeTranslator = t;
    return { language, effectiveLocale, ready, t };
  }, [language, effectiveLocale, ready, dicts]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n() {
  return useContext(I18nContext);
}

export interface LocalizedPresetGroup {
  id: string;
  name: string;
  icon: string;
  phrases: { title: string; text: string }[];
}

export function buildLocalizedPresets(
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string,
): LocalizedPresetGroup[] {
  return QUICK_TEXT_PRESET_DEFS.map((def) => {
    const base = `quick_presets.${def.id}`;
    return {
      id: def.id,
      name: t(`${base}.name`, undefined, def.id),
      icon: def.icon,
      phrases: def.entries.map((entry) => ({
        title: t(`${base}.${entry}.title`, undefined, entry),
        text: t(`${base}.${entry}.text`, undefined, entry),
      })),
    };
  });
}

export function materializePresetSelection(
  selectedIds: string[],
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string,
  existingCategories: CategoryItem[] = [],
): { categories: CategoryItem[]; phrases: QuickPhrase[] } {
  const all = buildLocalizedPresets(t);
  const chosen = all.filter((g) => selectedIds.includes(g.id));
  const usedNames = new Set(existingCategories.map((c) => c.name));
  const newCategories: CategoryItem[] = [];
  const newPhrases: QuickPhrase[] = [];

  for (const group of chosen) {
    let catName = group.name;
    let suffix = 1;
    while (usedNames.has(catName)) {
      catName = `${group.name} (${suffix++})`;
    }
    usedNames.add(catName);
    newCategories.push({ name: catName, icon: group.icon });
    for (const p of group.phrases) {
      newPhrases.push({
        id: `phrase_${group.id}_${Math.random().toString(36).slice(2, 9)}`,
        category: catName,
        title: p.title,
        text: p.text,
        type: 'TEXT',
        colorMode: 'DEFAULT',
        color: '#038387',
        autoPlay: true,
      });
    }
  }

  if (existingCategories.length === 0 && newCategories.length === 0) {
    newCategories.push({ name: t('quick_presets.general.name', undefined, '常用'), icon: 'chat' });
  }

  return { categories: newCategories, phrases: newPhrases };
}
