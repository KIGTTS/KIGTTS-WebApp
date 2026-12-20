// Exact 1:1 TypeScript port of native Android KIGTTS `CubeLut.kt` + `CameraLookPresets.kt`:
// - Standard 3D `.cube` LUT parser (2..65 size, TITLE, DOMAIN_MIN/MAX, red varying fastest)
// - 5 native procedural 33^3 photographic look presets: BLACK_GOLD, INK, MONSOON, KYOTO, OLD_ALLEY
// - 2D tiled RGBA atlas builder for WebGL1 trilinear sampling (`LutShader.kt`) without needing WebGL2 3D textures
// - Exact CPU trilinear sampler for reference look thumbnails and non-WebGL fallback.

import type { PhotoFilterId } from '../types/app';
import { translateUi } from '../i18n/i18n';

export interface CubeLut {
  title: string;
  size: number;
  tiles: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  samples: Float32Array; // length = size^3 * 3, R fastest, then G, then B
}

export const PRESET_LUT_FILTER_IDS: readonly PhotoFilterId[] = [
  'BLACK_GOLD',
  'INK',
  'MONSOON',
  'KYOTO',
  'OLD_ALLEY',
] as const;

export function isPresetLutFilter(id: PhotoFilterId): boolean {
  return (
    id === 'BLACK_GOLD' ||
    id === 'INK' ||
    id === 'MONSOON' ||
    id === 'KYOTO' ||
    id === 'OLD_ALLEY'
  );
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Exact port of `CameraLookPresets.kt` `grade()` */
function gradePresetPixel(
  filter: PhotoFilterId,
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const mid = 4 * y * (1 - y);
  const tone = (contrast: number, lift: number) => clamp01((y - 0.5) * contrast + 0.5 + lift);
  const channel = (source: number, base: number, saturation: number, tint = 0) =>
    base + (source - y) * saturation + tint * mid;

  switch (filter) {
    case 'BLACK_GOLD': {
      const cool = clamp01((b - (r + g) * 0.5) * 3);
      const warm = clamp01(((r + g) * 0.5 - b) * 3 + 0.2);
      const base = tone(1.24, -0.04) * (1 - 0.38 * cool);
      return [
        clamp01(channel(r, base, 0.18, 0.18 * warm)),
        clamp01(channel(g, base, 0.18, 0.065 * warm)),
        clamp01(channel(b, base, 0.12, -0.17 * warm)),
      ];
    }
    case 'INK': {
      const base = tone(1.16, 0.035);
      return [
        clamp01(channel(r, base, 0.12, -0.018)),
        clamp01(channel(g, base, 0.12, 0)),
        clamp01(channel(b, base, 0.12, 0.012)),
      ];
    }
    case 'MONSOON': {
      const base = tone(0.96, -0.015);
      return [
        clamp01(channel(r, base, 0.72, -0.055)),
        clamp01(channel(g, base, 0.8, 0.025)),
        clamp01(channel(b, base, 0.78, 0.045)),
      ];
    }
    case 'KYOTO': {
      const base = tone(0.94, 0.035);
      const foliage = clamp01((g - Math.max(r, b)) * 2);
      return [
        clamp01(channel(r, base, 0.83, 0.04)),
        clamp01(channel(g, base, 0.76, -0.025 * foliage)),
        clamp01(channel(b, base, 0.72, -0.035)),
      ];
    }
    case 'OLD_ALLEY': {
      const base = tone(0.88, -0.015);
      return [
        clamp01(channel(r, base, 0.66, 0.055)),
        clamp01(channel(g, base, 0.6, 0.008)),
        clamp01(channel(b, base, 0.5, -0.065)),
      ];
    }
    default:
      return [r, g, b];
  }
}

const PRESET_TITLES: Partial<Record<PhotoFilterId, string>> = {
  BLACK_GOLD: '黑金',
  INK: '写意',
  MONSOON: '季风',
  KYOTO: '京都',
  OLD_ALLEY: '旧巷',
};

const presetLutCache = new Map<PhotoFilterId, CubeLut>();

export function getPresetCubeLut(filter: PhotoFilterId): CubeLut | null {
  if (!isPresetLutFilter(filter)) return null;
  const cached = presetLutCache.get(filter);
  if (cached) return cached;

  const size = 33;
  const tiles = Math.ceil(Math.sqrt(size)); // 6
  const samples = new Float32Array(size * size * size * 3);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const [nr, ng, nb] = gradePresetPixel(filter, r / 32, g / 32, b / 32);
        const offset = ((b * size + g) * size + r) * 3;
        samples[offset] = nr;
        samples[offset + 1] = ng;
        samples[offset + 2] = nb;
      }
    }
  }
  const lut: CubeLut = {
    title: PRESET_TITLES[filter] ?? filter,
    size,
    tiles,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    samples,
  };
  presetLutCache.set(filter, lut);
  return lut;
}

const MAX_CUBE_BYTES = 16 * 1024 * 1024;

/** Exact port of `CubeLut.read` for standard 3D `.cube` files. */
export function parseCubeLut(rawText: string, fallbackTitle?: string): CubeLut {
  if (rawText.length > MAX_CUBE_BYTES) {
    throw new Error(translateUi('camera.lut_too_large', undefined, 'LUT 文件过大'));
  }
  let title = fallbackTitle ?? translateUi('camera.filter.custom', undefined, '自定义 LUT');
  let size = 0;
  let count = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  let samples: Float32Array | null = null;

  const lines = rawText.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    const hash = line.indexOf('#');
    if (hash >= 0) line = line.slice(0, hash);
    line = line.replace(/^\uFEFF/, '').trim();
    if (!line) continue;

    const fields = line.split(/\s+/);
    const head = fields[0];
    if (head === 'TITLE') {
      const rest = line.slice(5).trim().replace(/^"+|"+$/g, '').slice(0, 80);
      if (rest) title = rest;
    } else if (head === 'LUT_3D_SIZE') {
      if (size !== 0 || fields.length !== 2) {
        throw new Error(translateUi('error.lut_invalid_size', undefined, 'LUT_3D_SIZE 格式无效'));
      }
      const parsed = Number.parseInt(fields[1], 10);
      if (!Number.isInteger(parsed) || parsed < 2 || parsed > 65) {
        throw new Error(translateUi('error.lut_size_range', undefined, '支持 2–65 阶 3D LUT'));
      }
      size = parsed;
      samples = new Float32Array(size * size * size * 3);
    } else if (head === 'DOMAIN_MIN' || head === 'DOMAIN_MAX') {
      if (fields.length !== 4) {
        throw new Error(translateUi('error.lut_domain_count', undefined, 'LUT 范围需要三个数值'));
      }
      const vec: [number, number, number] = [
        Number.parseFloat(fields[1]),
        Number.parseFloat(fields[2]),
        Number.parseFloat(fields[3]),
      ];
      if (!vec.every((v) => Number.isFinite(v) && v >= -64 && v <= 64)) {
        throw new Error(translateUi('error.lut_domain_invalid', undefined, 'LUT 范围数值无效'));
      }
      if (head === 'DOMAIN_MIN') domainMin = vec;
      else domainMax = vec;
    } else if (head === 'LUT_1D_SIZE') {
      throw new Error(translateUi('error.lut_no_1d', undefined, '请选择独立的 3D .cube LUT，暂不支持混合 1D LUT'));
    } else if (/^[A-Z0-9_]+$/.test(head)) {
      // Skip benign optional metadata keywords (e.g. LUT_3D_INPUT_RANGE)
      continue;
    } else {
      if (!samples) throw new Error(translateUi('error.lut_missing_size', undefined, '缺少 LUT_3D_SIZE'));
      if (fields.length !== 3 || count + 3 > samples.length) {
        throw new Error(translateUi('error.lut_row_count', undefined, 'LUT 数据行数不正确'));
      }
      for (let c = 0; c < 3; c++) {
        const v = Number.parseFloat(fields[c]);
        if (!Number.isFinite(v) || v < -64 || v > 64) {
          throw new Error(translateUi('error.lut_data_invalid', undefined, 'LUT 数据无效'));
        }
        samples[count++] = clamp01(v);
      }
    }
  }

  if (!samples || count !== samples.length) {
    throw new Error(translateUi('error.lut_data_incomplete', undefined, 'LUT 数据不完整'));
  }
  for (let c = 0; c < 3; c++) {
    if (!(domainMax[c] > domainMin[c])) {
      throw new Error(translateUi('error.lut_range_invalid', undefined, 'LUT 范围无效'));
    }
  }

  return {
    title,
    size,
    tiles: Math.ceil(Math.sqrt(size)),
    domainMin,
    domainMax,
    samples,
  };
}

const atlasCache = new WeakMap<CubeLut, { edge: number; data: Uint8Array }>();

/** Builds the exact `tiles * size` 2D RGBA atlas expected by `LutShader.GLSL`. */
export function getLutAtlasRgba(lut: CubeLut): { edge: number; data: Uint8Array } {
  const existing = atlasCache.get(lut);
  if (existing) return existing;

  const { size, tiles, samples } = lut;
  const edge = tiles * size;
  const data = new Uint8Array(edge * edge * 4);
  for (let b = 0; b < size; b++) {
    const tileX = (b % tiles) * size;
    const tileY = Math.floor(b / tiles) * size;
    for (let g = 0; g < size; g++) {
      const y = tileY + g;
      for (let r = 0; r < size; r++) {
        const x = tileX + r;
        const src = ((b * size + g) * size + r) * 3;
        const dst = (y * edge + x) * 4;
        data[dst] = Math.round(clamp01(samples[src]) * 255);
        data[dst + 1] = Math.round(clamp01(samples[src + 1]) * 255);
        data[dst + 2] = Math.round(clamp01(samples[src + 2]) * 255);
        data[dst + 3] = 255;
      }
    }
  }
  const built = { edge, data };
  atlasCache.set(lut, built);
  return built;
}

/** Exact CPU trilinear LUT sampling matching `CubeLut.map` (used for thumbnails & non-WebGL fallback). */
export function applyCubeLutToImageData(
  img: ImageData,
  lut: CubeLut,
  strength = 1,
): void {
  const weight = clamp01(strength);
  if (weight <= 0.001) return;

  const { size, domainMin, domainMax, samples } = lut;
  const maxIdx = size - 1;
  const spanR = domainMax[0] - domainMin[0];
  const spanG = domainMax[1] - domainMin[1];
  const spanB = domainMax[2] - domainMin[2];
  const minR = domainMin[0];
  const minG = domainMin[1];
  const minB = domainMin[2];
  const d = img.data;
  const inv255 = 1 / 255;

  for (let i = 0; i < d.length; i += 4) {
    const rN = d[i] * inv255;
    const gN = d[i + 1] * inv255;
    const bN = d[i + 2] * inv255;

    const rc = clamp01((rN - minR) / spanR) * maxIdx;
    const gc = clamp01((gN - minG) / spanG) * maxIdx;
    const bc = clamp01((bN - minB) / spanB) * maxIdx;

    const r0 = Math.floor(rc);
    const g0 = Math.floor(gc);
    const b0 = Math.floor(bc);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const rf = rc - r0;
    const gf = gc - g0;
    const bf = bc - b0;

    const c000 = ((b0 * size + g0) * size + r0) * 3;
    const c100 = ((b0 * size + g0) * size + r1) * 3;
    const c010 = ((b0 * size + g1) * size + r0) * 3;
    const c110 = ((b0 * size + g1) * size + r1) * 3;
    const c001 = ((b1 * size + g0) * size + r0) * 3;
    const c101 = ((b1 * size + g0) * size + r1) * 3;
    const c011 = ((b1 * size + g1) * size + r0) * 3;
    const c111 = ((b1 * size + g1) * size + r1) * 3;

    const orig = [rN, gN, bN];
    for (let ch = 0; ch < 3; ch++) {
      const low0 = samples[c000 + ch] + (samples[c100 + ch] - samples[c000 + ch]) * rf;
      const low1 = samples[c010 + ch] + (samples[c110 + ch] - samples[c010 + ch]) * rf;
      const low = low0 + (low1 - low0) * gf;

      const high0 = samples[c001 + ch] + (samples[c101 + ch] - samples[c001 + ch]) * rf;
      const high1 = samples[c011 + ch] + (samples[c111 + ch] - samples[c011 + ch]) * rf;
      const high = high0 + (high1 - high0) * gf;

      const mapped = low + (high - low) * bf;
      const mixed = orig[ch] + (mapped - orig[ch]) * weight;
      d[i + ch] = Math.round(clamp01(mixed) * 255);
    }
  }
}
