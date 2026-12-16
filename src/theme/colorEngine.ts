import {
  argbFromHex,
  Contrast,
  DynamicColor,
  Hct,
  hexFromArgb,
  QuantizerCelebi,
  Score,
  TonalPalette,
} from '@material/material-color-utilities';
import type { ContrastLevel, CornerLevel, ThemeSettings } from '../types/app';

export const DEFAULT_THEME_SEED = '#038387';

export const CORNER_RADIUS_MAP: Record<CornerLevel, number> = {
  SMALL: 4,
  MEDIUM: 14,
  LARGE: 24,
};

export const CONTRAST_VALUE_MAP: Record<ContrastLevel, number> = {
  DEFAULT: 0,
  MEDIUM: 0.5,
  HIGH: 1.0,
};

export const PRESET_SEEDS = [
  '#038387', // KIGTTS Cyan Teal (Default)
  '#2E7D6F', // Jade Mint
  '#5A6ACF', // Periwinkle Indigo
  '#7D5BA6', // Soft Lilac
  '#C85A82', // Sakura Rose
  '#D46A4C', // Coral Terracotta
  '#C48A2D', // Warm Amber
  '#4F7D3B', // Matcha Green
  '#3A6EA5', // Cerulean Sky
  '#607D8B', // Cool Slate
];

export interface ResolvedPalette {
  isDark: boolean;
  inkScreen: boolean;
  colors: Record<string, string>;
  compact: {
    container: string;
    content: string;
    plainContent: string;
  };
}

// =========================================================================
// Exact Port of Google Material Color Utilities ColorSpec2025 (SPEC_2025)
// for Variant.TONAL_SPOT + DynamicScheme.Platform.PHONE (matches KIGTTS 1.0.2)
// =========================================================================

function clampDouble(min: number, max: number, input: number): number {
  return input < min ? min : input > max ? max : input;
}

function sanitizeDegrees(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function isYellowHue(hue: number): boolean {
  return hue >= 105 && hue < 125;
}

function getPiecewiseValue(sourceHue: number, hueBreakpoints: number[], values: number[]): number {
  const size = Math.min(hueBreakpoints.length - 1, values.length);
  for (let i = 0; i < size; i++) {
    if (sourceHue >= hueBreakpoints[i] && sourceHue < hueBreakpoints[i + 1]) {
      return sanitizeDegrees(values[i]);
    }
  }
  return sourceHue;
}

function getRotatedHue(sourceHue: number, hueBreakpoints: number[], rotations: number[]): number {
  let rotation = getPiecewiseValue(sourceHue, hueBreakpoints, rotations);
  if (Math.min(hueBreakpoints.length - 1, rotations.length) <= 0) {
    rotation = 0;
  }
  return sanitizeDegrees(sourceHue + rotation);
}

function findBestToneForChroma(
  hue: number,
  chroma: number,
  startTone: number,
  byDecreasingTone: boolean,
): number {
  let tone = startTone;
  let answer = tone;
  let bestCandidate = Hct.from(hue, chroma, answer);
  while (bestCandidate.chroma < chroma) {
    if (tone < 0 || tone > 100) break;
    tone += byDecreasingTone ? -1.0 : 1.0;
    const newCandidate = Hct.from(hue, chroma, tone);
    if (bestCandidate.chroma < newCandidate.chroma) {
      bestCandidate = newCandidate;
      answer = tone;
    }
  }
  return answer;
}

function tMaxC(palette: TonalPalette, lowerBound = 0, upperBound = 100, chromaMultiplier = 1): number {
  const answer = findBestToneForChroma(palette.hue, palette.chroma * chromaMultiplier, 100, true);
  return clampDouble(lowerBound, upperBound, answer);
}

function tMinC(palette: TonalPalette, lowerBound = 0, upperBound = 100): number {
  const answer = findBestToneForChroma(palette.hue, palette.chroma, 0, false);
  return clampDouble(lowerBound, upperBound, answer);
}

function contrastCurveValue(defaultContrast: number, contrastLevel: number): number {
  let low: number, normal: number, medium: number, high: number;
  switch (defaultContrast) {
    case 1.5:
      [low, normal, medium, high] = [1.5, 1.5, 3, 5.5];
      break;
    case 3:
      [low, normal, medium, high] = [3, 3, 4.5, 7];
      break;
    case 4.5:
      [low, normal, medium, high] = [4.5, 4.5, 7, 11];
      break;
    case 6:
      [low, normal, medium, high] = [6, 6, 7, 11];
      break;
    case 7:
      [low, normal, medium, high] = [7, 7, 11, 21];
      break;
    case 9:
      [low, normal, medium, high] = [9, 9, 11, 21];
      break;
    case 11:
      [low, normal, medium, high] = [11, 11, 21, 21];
      break;
    case 21:
      [low, normal, medium, high] = [21, 21, 21, 21];
      break;
    default:
      [low, normal, medium, high] = [defaultContrast, defaultContrast, 7, 21];
  }
  if (contrastLevel <= -1) return low;
  if (contrastLevel < 0) return low + (normal - low) * (contrastLevel + 1);
  if (contrastLevel < 0.5) return normal + (medium - normal) * (contrastLevel / 0.5);
  if (contrastLevel < 1) return medium + (high - medium) * ((contrastLevel - 0.5) / 0.5);
  return high;
}

function solveTone(
  initialTone: number,
  bgTone: number | null,
  defaultContrast: number | null,
  contrastLevel: number,
  isBackground: boolean,
): number {
  let answer = initialTone;
  if (bgTone !== null && defaultContrast !== null) {
    const desiredRatio = contrastCurveValue(defaultContrast, contrastLevel);
    answer =
      Contrast.ratioOfTones(bgTone, answer) >= desiredRatio && contrastLevel >= 0
        ? answer
        : DynamicColor.foregroundTone(bgTone, desiredRatio);
    if (isBackground) {
      if (answer >= 57) {
        answer = clampDouble(65, 100, answer);
      } else {
        answer = clampDouble(0, 49, answer);
      }
    }
  }
  return answer;
}

function solveToneWithDeltaFarther(
  initialSelfTone: number,
  referenceTone: number,
  isDark: boolean,
  bgTone: number,
  defaultContrast: number,
  contrastLevel: number,
): number {
  // RELATIVE_LIGHTER with roleA = container, roleB = accent (we are roleB), delta = 5, FARTHER
  // absoluteDelta = isDark ? -5 : +5; relativeDelta = absoluteDelta * (-1) = isDark ? +5 : -5
  const relativeDelta = isDark ? 5.0 : -5.0;
  let selfTone =
    relativeDelta > 0
      ? clampDouble(referenceTone + relativeDelta, 100, initialSelfTone)
      : clampDouble(0, referenceTone + relativeDelta, initialSelfTone);

  const desiredRatio = contrastCurveValue(defaultContrast, contrastLevel);
  selfTone =
    Contrast.ratioOfTones(bgTone, selfTone) >= desiredRatio && contrastLevel >= 0
      ? selfTone
      : DynamicColor.foregroundTone(bgTone, desiredRatio);

  if (selfTone >= 57) {
    selfTone = clampDouble(65, 100, selfTone);
  } else {
    selfTone = clampDouble(0, 49, selfTone);
  }
  return selfTone;
}

function paletteColorHex(palette: TonalPalette, tone: number, chromaMultiplier = 1.0): string {
  if (chromaMultiplier === 1.0) {
    return hexFromArgb(palette.tone(Math.round(tone)));
  }
  const chroma = palette.chroma * chromaMultiplier;
  if (tone === 99.0 && isYellowHue(palette.hue)) {
    return hexFromArgb(TonalPalette.fromHueAndChroma(palette.hue, chroma).tone(Math.round(tone)));
  }
  return hexFromArgb(Hct.from(palette.hue, chroma, tone).toInt());
}

function paletteColorHexExact(palette: TonalPalette, tone: number, chromaMultiplier = 1.0): string {
  const chroma = palette.chroma * chromaMultiplier;
  if (chromaMultiplier === 1.0) {
    return hexFromArgb(Hct.from(palette.hue, palette.chroma, tone).toInt());
  }
  if (tone === 99.0 && isYellowHue(palette.hue)) {
    return hexFromArgb(TonalPalette.fromHueAndChroma(palette.hue, chroma).getHct(tone).toInt());
  }
  return hexFromArgb(Hct.from(palette.hue, chroma, tone).toInt());
}

interface Spec2025Result {
  colors: Record<string, string>;
  neutralPalette: TonalPalette;
}

export function generateSpec2025TonalSpot(
  seedHex: string,
  isDark: boolean,
  contrastLevel: number,
  deeperDark = false,
): Spec2025Result {
  let seedArgb: number;
  try {
    seedArgb = argbFromHex(seedHex);
  } catch {
    seedArgb = argbFromHex(DEFAULT_THEME_SEED);
  }
  const source = Hct.fromInt(seedArgb);
  const hue = source.hue;

  // SPEC_2025 TONAL_SPOT PHONE Palettes
  const primaryPalette = TonalPalette.fromHueAndChroma(hue, isDark ? 26 : 32);
  const secondaryPalette = TonalPalette.fromHueAndChroma(hue, 16);
  const tertiaryHue = getRotatedHue(hue, [0, 20, 71, 161, 333, 360], [-40, 48, -32, 40, -32]);
  const tertiaryPalette = TonalPalette.fromHueAndChroma(tertiaryHue, 28);
  const neutralPalette = TonalPalette.fromHueAndChroma(hue, 5);
  const errorHue = getPiecewiseValue(
    hue,
    [0, 3, 13, 23, 33, 43, 153, 273, 360],
    [12, 22, 32, 12, 22, 32, 22, 12],
  );
  const errorPalette = TonalPalette.fromHueAndChroma(errorHue, 60);

  const yellowNeutral = isYellowHue(neutralPalette.hue);
  const deeper = deeperDark && isDark;

  // Surface Tones (SPEC_2025 TONAL_SPOT PHONE)
  const surfaceTone = isDark ? 4.0 : yellowNeutral ? 99.0 : 98.0;
  const surfaceDimTone = isDark ? 4.0 : yellowNeutral ? 90.0 : 87.0;
  const surfaceBrightTone = isDark ? 18.0 : yellowNeutral ? 99.0 : 98.0;
  const lowestTone = isDark ? 0.0 : 100.0;
  const lowTone = isDark ? 6.0 : yellowNeutral ? 98.0 : 96.0;
  const containerTone = isDark ? 9.0 : yellowNeutral ? 96.0 : 94.0;
  const highTone = isDark ? 12.0 : yellowNeutral ? 94.0 : 92.0;
  const highestTone = isDark ? 15.0 : yellowNeutral ? 92.0 : 90.0;

  const refBgTone = isDark ? surfaceBrightTone : surfaceDimTone;

  // OnSurface / OnSurfaceVariant / Outline / OutlineVariant
  // In SPEC_2025, foreground colors omit .setTone() so DynamicColor uses bgTone as initial tone,
  // meaning getTone() resolves directly via foregroundTone(bgTone, desiredContrast).
  const onSurfaceTone = solveTone(refBgTone, refBgTone, isDark ? 11 : 9, contrastLevel, false);
  const onSurfaceVariantTone = solveTone(
    refBgTone,
    refBgTone,
    isDark ? 6 : 4.5,
    contrastLevel,
    false,
  );
  const outlineTone = solveTone(refBgTone, refBgTone, 3, contrastLevel, false);
  const outlineVariantTone = solveTone(refBgTone, refBgTone, 1.5, contrastLevel, false);

  const inverseSurfaceTone = isDark ? 98.0 : 4.0;
  const inverseOnSurfaceTone = solveTone(
    inverseSurfaceTone,
    inverseSurfaceTone,
    7,
    contrastLevel,
    false,
  );

  // Primaries
  const primaryContainerInit = isDark
    ? tMinC(primaryPalette, 35, 93)
    : tMaxC(primaryPalette, 0, 90);
  const primaryContainerTone = solveTone(
    primaryContainerInit,
    refBgTone,
    contrastLevel > 0 ? 1.5 : null,
    contrastLevel,
    true,
  );
  const primaryInit = isDark ? 80.0 : tMaxC(primaryPalette);
  const primaryTone = solveToneWithDeltaFarther(
    primaryInit,
    primaryContainerTone,
    isDark,
    refBgTone,
    4.5,
    contrastLevel,
  );
  const onPrimaryTone = solveTone(primaryTone, primaryTone, 6, contrastLevel, false);
  const onPrimaryContainerTone = solveTone(
    primaryContainerTone,
    primaryContainerTone,
    6,
    contrastLevel,
    false,
  );
  const inversePrimaryTone = solveTone(
    tMaxC(primaryPalette),
    inverseSurfaceTone,
    6,
    contrastLevel,
    false,
  );

  // Secondaries
  const secondaryContainerInit = isDark ? 25.0 : 90.0;
  const secondaryContainerTone = solveTone(
    secondaryContainerInit,
    refBgTone,
    contrastLevel > 0 ? 1.5 : null,
    contrastLevel,
    true,
  );
  const secondaryInit = isDark ? 80.0 : tMaxC(secondaryPalette);
  const secondaryTone = solveToneWithDeltaFarther(
    secondaryInit,
    secondaryContainerTone,
    isDark,
    refBgTone,
    4.5,
    contrastLevel,
  );
  const onSecondaryTone = solveTone(secondaryTone, secondaryTone, 6, contrastLevel, false);
  const onSecondaryContainerTone = solveTone(
    secondaryContainerTone,
    secondaryContainerTone,
    6,
    contrastLevel,
    false,
  );

  // Tertiaries
  const tertiaryContainerInit = tMaxC(tertiaryPalette, 0, isDark ? 93 : 100);
  const tertiaryContainerTone = solveTone(
    tertiaryContainerInit,
    refBgTone,
    contrastLevel > 0 ? 1.5 : null,
    contrastLevel,
    true,
  );
  const tertiaryInit = isDark ? tMaxC(tertiaryPalette, 0, 98) : tMaxC(tertiaryPalette);
  const tertiaryTone = solveToneWithDeltaFarther(
    tertiaryInit,
    tertiaryContainerTone,
    isDark,
    refBgTone,
    4.5,
    contrastLevel,
  );
  const onTertiaryTone = solveTone(tertiaryTone, tertiaryTone, 6, contrastLevel, false);
  const onTertiaryContainerTone = solveTone(
    tertiaryContainerTone,
    tertiaryContainerTone,
    6,
    contrastLevel,
    false,
  );

  // Errors
  const errorContainerInit = isDark
    ? tMinC(errorPalette, 30, 93)
    : tMaxC(errorPalette, 0, 90);
  const errorContainerTone = solveTone(
    errorContainerInit,
    refBgTone,
    contrastLevel > 0 ? 1.5 : null,
    contrastLevel,
    true,
  );
  const errorInit = isDark ? tMinC(errorPalette, 0, 98) : tMaxC(errorPalette);
  const errorTone = solveToneWithDeltaFarther(
    errorInit,
    errorContainerTone,
    isDark,
    refBgTone,
    4.5,
    contrastLevel,
  );
  const onErrorTone = solveTone(errorTone, errorTone, 6, contrastLevel, false);
  const onErrorContainerTone = solveTone(
    errorContainerTone,
    errorContainerTone,
    4.5,
    contrastLevel,
    false,
  );

  const deeperTone = (t: number) => hexFromArgb(neutralPalette.tone(t));
  const surfaceHex = deeper ? deeperTone(0) : paletteColorHexExact(neutralPalette, surfaceTone, 1.0);

  const colors: Record<string, string> = {
    primary: paletteColorHexExact(primaryPalette, primaryTone, 1.0),
    'on-primary': paletteColorHexExact(primaryPalette, onPrimaryTone, 1.0),
    'primary-container': paletteColorHexExact(primaryPalette, primaryContainerTone, 1.0),
    'on-primary-container': paletteColorHexExact(primaryPalette, onPrimaryContainerTone, 1.0),
    'inverse-primary': paletteColorHexExact(primaryPalette, inversePrimaryTone, 1.0),
    secondary: paletteColorHexExact(secondaryPalette, secondaryTone, 1.0),
    'on-secondary': paletteColorHexExact(secondaryPalette, onSecondaryTone, 1.0),
    'secondary-container': paletteColorHexExact(secondaryPalette, secondaryContainerTone, 1.0),
    'on-secondary-container': paletteColorHexExact(secondaryPalette, onSecondaryContainerTone, 1.0),
    tertiary: paletteColorHexExact(tertiaryPalette, tertiaryTone, 1.0),
    'on-tertiary': paletteColorHexExact(tertiaryPalette, onTertiaryTone, 1.0),
    'tertiary-container': paletteColorHexExact(tertiaryPalette, tertiaryContainerTone, 1.0),
    'on-tertiary-container': paletteColorHexExact(tertiaryPalette, onTertiaryContainerTone, 1.0),
    background: surfaceHex,
    'on-background': paletteColorHexExact(neutralPalette, onSurfaceTone, 1.7),
    surface: surfaceHex,
    'on-surface': paletteColorHexExact(neutralPalette, onSurfaceTone, 1.7),
    'surface-variant': paletteColorHexExact(neutralPalette, highestTone, 1.7),
    'on-surface-variant': paletteColorHexExact(neutralPalette, onSurfaceVariantTone, 1.7),
    'surface-container-lowest': deeper
      ? deeperTone(0)
      : paletteColorHexExact(neutralPalette, lowestTone, 1.0),
    'surface-container-low': deeper
      ? deeperTone(4)
      : paletteColorHexExact(neutralPalette, lowTone, 1.25),
    'surface-container': deeper
      ? deeperTone(6)
      : paletteColorHexExact(neutralPalette, containerTone, 1.4),
    'surface-container-high': deeper
      ? deeperTone(10)
      : paletteColorHexExact(neutralPalette, highTone, 1.5),
    'surface-container-highest': deeper
      ? deeperTone(12)
      : paletteColorHexExact(neutralPalette, highestTone, 1.7),
    'surface-bright': paletteColorHexExact(neutralPalette, surfaceBrightTone, isDark ? 1.7 : 1.0),
    'surface-dim': paletteColorHexExact(neutralPalette, surfaceDimTone, isDark ? 1.0 : 1.7),
    outline: paletteColorHexExact(neutralPalette, outlineTone, 1.7),
    'outline-variant': paletteColorHexExact(neutralPalette, outlineVariantTone, 1.7),
    error: paletteColorHexExact(errorPalette, errorTone, 1.0),
    'on-error': paletteColorHexExact(errorPalette, onErrorTone, 1.0),
    'error-container': paletteColorHexExact(errorPalette, errorContainerTone, 1.0),
    'on-error-container': paletteColorHexExact(errorPalette, onErrorContainerTone, 1.0),
    'inverse-surface': paletteColorHex(neutralPalette, inverseSurfaceTone, 1.0),
    'inverse-on-surface': paletteColorHexExact(neutralPalette, inverseOnSurfaceTone, 1.0),
    scrim: '#000000',
  };

  return { colors, neutralPalette };
}

function buildInkPalette(isDark: boolean): ResolvedPalette {
  const paper = isDark ? '#000000' : '#FFFFFF';
  const ink = isDark ? '#FFFFFF' : '#000000';
  return {
    isDark,
    inkScreen: true,
    colors: {
      primary: ink,
      'on-primary': paper,
      'primary-container': paper,
      'on-primary-container': ink,
      'inverse-primary': paper,
      secondary: ink,
      'on-secondary': paper,
      'secondary-container': paper,
      'on-secondary-container': ink,
      tertiary: ink,
      'on-tertiary': paper,
      'tertiary-container': paper,
      'on-tertiary-container': ink,
      background: paper,
      'on-background': ink,
      surface: paper,
      'on-surface': ink,
      'surface-variant': paper,
      'on-surface-variant': ink,
      'surface-container-lowest': paper,
      'surface-container-low': paper,
      'surface-container': paper,
      'surface-container-high': paper,
      'surface-container-highest': paper,
      'surface-bright': paper,
      'surface-dim': paper,
      outline: ink,
      'outline-variant': ink,
      error: ink,
      'on-error': paper,
      'error-container': paper,
      'on-error-container': ink,
      'inverse-surface': ink,
      'inverse-on-surface': paper,
      scrim: '#000000',
    },
    compact: {
      container: paper,
      content: ink,
      plainContent: ink,
    },
  };
}

export function resolvePalette(settings: ThemeSettings, systemDark: boolean): ResolvedPalette {
  const isDark =
    settings.mode === 'DARK' ? true : settings.mode === 'LIGHT' ? false : systemDark;

  if (settings.inkScreen) {
    return buildInkPalette(isDark);
  }

  const effectiveHex =
    settings.colorSource === 'BACKGROUND' && settings.backgroundId && settings.backgroundSeed
      ? settings.backgroundSeed
      : settings.seed || DEFAULT_THEME_SEED;

  const contrastVal = CONTRAST_VALUE_MAP[settings.contrast] ?? 0;
  const { colors } = generateSpec2025TonalSpot(effectiveHex, isDark, contrastVal, settings.deeperDark);

  // Match KIGTTS CompactControlPalette.kt:
  // Small light-mode actions use SPEC_2025 medium-contrast secondaryContainer / onSecondaryContainer / onSurface
  const compactColors =
    !isDark && settings.contrast === 'DEFAULT'
      ? generateSpec2025TonalSpot(effectiveHex, false, 0.5, false).colors
      : colors;

  const compact = {
    container: compactColors['secondary-container'],
    content: compactColors['on-secondary-container'],
    plainContent: compactColors['on-surface'],
  };

  return { isDark, inkScreen: false, colors, compact };
}

export function applyThemeToDocument(
  settings: ThemeSettings,
  palette: ResolvedPalette,
  reducedMotion: boolean,
  customFontFamilyCss?: string,
) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(palette.colors)) {
    root.style.setProperty(`--md-sys-color-${key}`, value);
  }
  root.style.setProperty('--kigtts-compact-container', palette.compact.container);
  root.style.setProperty('--kigtts-compact-content', palette.compact.content);
  root.style.setProperty('--kigtts-compact-plain', palette.compact.plainContent);

  const radius = CORNER_RADIUS_MAP[settings.cornerLevel] ?? 24;
  const homeRadius = Math.min(20, Math.max(4, radius));
  const innerRadius = Math.max(4, Math.min(homeRadius, Math.round(radius * 0.22)));
  root.style.setProperty('--kigtts-corner', `${radius}px`);
  root.style.setProperty('--kigtts-corner-home', `${homeRadius}px`);
  root.style.setProperty('--kigtts-corner-inner', `${innerRadius}px`);
  root.style.setProperty('--kigtts-corner-small', `${Math.max(4, Math.round(radius * 0.6))}px`);
  root.style.setProperty('--kigtts-corner-large', `${Math.min(24, radius + 4)}px`);
  root.style.setProperty('--kigtts-corner-xl', `${Math.min(28, radius + 8)}px`);

  const fontStack = customFontFamilyCss
    ? `${customFontFamilyCss}, "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`
    : `"Google Sans Flex", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif`;
  root.style.setProperty('--kigtts-font-family', fontStack);

  // Exact AppearanceFont.kt global relative weight scale: base + (roleWeight - 400), +300 when fontBold
  const baseWeight = Math.max(
    100,
    Math.min(900, Math.round(settings.fontWeight + (settings.fontBold ? 300 : 0))),
  );
  const weightAt = (delta: number) =>
    String(Math.max(100, Math.min(900, baseWeight + delta)));
  root.style.setProperty('--kigtts-font-weight', weightAt(0));
  root.style.setProperty('--kigtts-weight-medium', weightAt(100));
  root.style.setProperty('--kigtts-weight-semibold', weightAt(200));
  root.style.setProperty('--kigtts-weight-bold', weightAt(300));
  root.style.setProperty('--kigtts-heading-weight', weightAt(200));

  root.classList.toggle('dark-theme', palette.isDark);
  root.dataset.theme = palette.isDark ? 'dark' : 'light';
  root.style.colorScheme = palette.isDark ? 'dark' : 'light';
  root.dataset.inkScreen = settings.inkScreen ? 'true' : 'false';
  root.dataset.reducedMotion = settings.inkScreen || reducedMotion ? 'true' : 'false';
}

export async function extractSeedFromBlob(blob: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const maxDim = 96;
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const { data } = ctx.getImageData(0, 0, w, h);
    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 200) continue;
      const argb = ((a << 24) | (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >>> 0;
      pixels.push(argb);
    }
    if (pixels.length === 0) return null;
    const quantized = QuantizerCelebi.quantize(pixels, 64);
    const ranked = Score.score(quantized);
    return ranked.length > 0 ? hexFromArgb(ranked[0]) : DEFAULT_THEME_SEED;
  } catch {
    return null;
  }
}

export function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0.5;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [246, 250, 250];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * Synchronously blends a cached top-edge RGB tuple with the active dim scrim color.
 */
export function blendRgbWithScrimHex(
  rgb: [number, number, number],
  scrimHex: string,
  scrimOpacity: number,
): string {
  const alpha = Math.max(0, Math.min(1, scrimOpacity));
  const [sr, sg, sb] = parseHexRgb(scrimHex);
  const r = rgb[0] * (1 - alpha) + sr * alpha;
  const g = rgb[1] * (1 - alpha) + sg * alpha;
  const b = rgb[2] * (1 - alpha) + sb * alpha;
  return rgbToHex(r, g, b);
}

/**
 * Samples the raw top-edge and bottom-edge 5% RGB averages of a `cover`-fitted background image
 * once per image/aspect so subsequent page switches blend synchronously with zero flicker.
 */
export async function sampleEdgeRgbs(
  imageUrl: string,
  viewportW = typeof window !== 'undefined' ? window.innerWidth : 390,
  viewportH = typeof window !== 'undefined' ? window.innerHeight : 844,
): Promise<{ top: [number, number, number]; bottom: [number, number, number] } | null> {
  try {
    const img = new Image();
    // Never set crossOrigin on local blob:/data: URLs (some iOS WebKit builds reject it)
    if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('load failed'));
      img.src = imageUrl;
    });
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) return null;

    // Match CSS `object-fit: cover` crop to read the exact pixels rendered at top & bottom edges
    const vpAspect = Math.max(0.2, viewportW / Math.max(1, viewportH));
    const imgAspect = iw / ih;
    let sx = 0;
    let sy = 0;
    let sw = iw;
    let sh = ih;
    if (imgAspect > vpAspect) {
      sw = ih * vpAspect;
      sx = (iw - sw) / 2;
    } else {
      sh = iw / vpAspect;
      sy = (ih - sh) / 2;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 6;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const sampleStrip = (stripY: number, stripH: number): [number, number, number] => {
      ctx.clearRect(0, 0, 24, 6);
      ctx.drawImage(img, sx, stripY, sw, stripH, 0, 0, 24, 6);
      const { data } = ctx.getImageData(0, 0, 24, 6);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const count = 24 * 6;
      for (let i = 0; i < data.length; i += 4) {
        rSum += data[i];
        gSum += data[i + 1];
        bSum += data[i + 2];
      }
      return [rSum / count, gSum / count, bSum / count];
    };

    const stripH = Math.max(1, sh * 0.05);
    const top = sampleStrip(sy, stripH);
    const bottom = sampleStrip(Math.max(sy, sy + sh - stripH), stripH);
    return { top, bottom };
  } catch {
    return null;
  }
}

export async function sampleTopEdgeRgb(
  imageUrl: string,
  viewportW = typeof window !== 'undefined' ? window.innerWidth : 390,
  viewportH = typeof window !== 'undefined' ? window.innerHeight : 844,
): Promise<[number, number, number] | null> {
  const res = await sampleEdgeRgbs(imageUrl, viewportW, viewportH);
  return res ? res.top : null;
}
