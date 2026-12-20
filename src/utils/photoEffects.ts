// Authentic KIGTTS photo effects, organic non-uniform 35mm film grain, and local export helpers.
// Ports native `FilmGrain.kt` & `PhotoEffectsBitmap.kt` with multi-scale organic halide clumping
// and midtone luminance weighting so grain looks photographic rather than uniform grid noise.

import type {
  PhotoEffectLevels,
  PolaroidFormat,
  PolaroidFrameKey,
  WatermarkStyle,
} from '../types/app';
import { POLAROID_FORMATS, POLAROID_FRAMES } from '../data/presets';
import { drawLogoWordmarkOnCanvas } from '../components/BrandMark';

export type PhotoEffectId = 'NONE' | 'VIGNETTE' | 'GRAIN' | 'ABERRATION' | 'BLOOM';
export type ActivePhotoEffectId = Exclude<PhotoEffectId, 'NONE'>;

export const DEFAULT_PHOTO_EFFECTS: PhotoEffectLevels = {
  vignette: 0,
  grain: 0,
  aberration: 0,
  bloom: 0,
};

function safeLevel(v: unknown): number {
  const n = typeof v === 'number' ? v : 0;
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

export function normalizePhotoEffects(raw?: Partial<PhotoEffectLevels> | null): PhotoEffectLevels {
  if (!raw) return { ...DEFAULT_PHOTO_EFFECTS };
  return {
    vignette: safeLevel(raw.vignette),
    grain: safeLevel(raw.grain),
    aberration: safeLevel(raw.aberration),
    bloom: safeLevel(raw.bloom),
  };
}

export function hasActivePhotoEffects(effects?: Partial<PhotoEffectLevels> | null): boolean {
  if (!effects) return false;
  return (
    safeLevel(effects.vignette) > 0.001 ||
    safeLevel(effects.grain) > 0.001 ||
    safeLevel(effects.aberration) > 0.001 ||
    safeLevel(effects.bloom) > 0.001
  );
}

export function countActivePhotoEffects(effects?: Partial<PhotoEffectLevels> | null): number {
  if (!effects) return 0;
  let c = 0;
  if (safeLevel(effects.vignette) > 0.001) c++;
  if (safeLevel(effects.grain) > 0.001) c++;
  if (safeLevel(effects.aberration) > 0.001) c++;
  if (safeLevel(effects.bloom) > 0.001) c++;
  return c;
}

export function getPhotoEffectAmount(
  effects: PhotoEffectLevels,
  effect: PhotoEffectId,
): number {
  switch (effect) {
    case 'VIGNETTE':
      return effects.vignette;
    case 'GRAIN':
      return effects.grain;
    case 'ABERRATION':
      return effects.aberration;
    case 'BLOOM':
      return effects.bloom;
    default:
      return 0;
  }
}

export function setPhotoEffectAmount(
  effects: PhotoEffectLevels,
  effect: PhotoEffectId,
  amount: number,
): PhotoEffectLevels {
  const v = safeLevel(amount);
  switch (effect) {
    case 'VIGNETTE':
      return { ...effects, vignette: v };
    case 'GRAIN':
      return { ...effects, grain: v };
    case 'ABERRATION':
      return { ...effects, aberration: v };
    case 'BLOOM':
      return { ...effects, bloom: v };
    default:
      return { ...DEFAULT_PHOTO_EFFECTS };
  }
}

/** Native KIGTTS `FilmGrain.kt` two-round modular prime hash in [-0.5, 0.5] (zero lattice). */
export function filmGrainHash(x: number, y: number): number {
  const mod = (v: number, d: number) => v - Math.floor(v / d) * d;
  const a = mod(x, 251);
  const b = Math.floor(x / 251);
  const c = mod(y, 251);
  const d = Math.floor(y / 251);
  let val = mod(a * a * 73 + c * c * 151 + a * c * 31 + b * 7919 + d * 1543 + 1013, 65521);
  for (let i = 0; i < 2; i++) {
    const la = mod(val, 251);
    const lb = Math.floor(val / 251);
    val = mod(la * la * 53 + lb * lb * 97 + la * lb * 31 + 103, 65521);
  }
  return val / 65520 - 0.5;
}

/** Smooth 2D value noise using `filmGrainHash` at lattice corners for organic grain clumping. */
function smoothValueNoise(x: number, y: number, seedOffset: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = filmGrainHash(x0 + seedOffset, y0 + seedOffset);
  const n10 = filmGrainHash(x0 + 1 + seedOffset, y0 + seedOffset);
  const n01 = filmGrainHash(x0 + seedOffset, y0 + 1 + seedOffset);
  const n11 = filmGrainHash(x0 + 1 + seedOffset, y0 + 1 + seedOffset);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/**
 * Non-uniform organic 35mm silver-halide film grain in roughly [-0.65, 0.65]:
 * - Gaussian-like bell distribution from summing uncorrelated fine hashes
 * - Medium 2.4px irregular silver clumping
 * - Low-frequency macro density modulation so grain breathes naturally in organic patches
 */
export function organicFilmGrain(x: number, y: number): number {
  // Gaussian-like fine grain (sum of two uncorrelated prime hashes)
  const fine = (filmGrainHash(x, y) + filmGrainHash(x * 3 + 71, y * 3 + 137)) * 0.72;
  // Irregular 2–3px silver-halide clumps
  const clump = smoothValueNoise(x * 0.38, y * 0.38, 409);
  // Subtle organic patchiness across larger regions (prevents flat/uniform noise look)
  const patch = 0.62 + 0.76 * (smoothValueNoise(x * 0.062, y * 0.062, 1601) + 0.5);
  return (fine * 0.68 + clump * 0.62) * patch;
}

export interface LiveFilmGrainTextures {
  fineUrl: string;
  coarseUrl: string;
  fineSize: number;
  coarseSize: number;
}

let cachedLiveGrain: LiveFilmGrainTextures | null = null;

/**
 * Generates two coprime-sized seamless organic film grain textures (317px & 211px -> 66,887px period)
 * for live viewfinder overlay with `mix-blend-mode: overlay` / `soft-light`. Zero grid artifacts.
 */
export function getLiveFilmGrainTextures(): LiveFilmGrainTextures {
  if (cachedLiveGrain) return cachedLiveGrain;

  const makeTile = (size: number, clumpScale: number, patchScale: number, seed: number, chromaAmt: number) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(size, size);
    const data = img.data;

    // Tile-seamless domain wrapping via periodic blend near edges
    const wrapSample = (x: number, y: number) => {
      const fx = x / size;
      const fy = y / size;
      // Seamless toroidal fade weights
      const wx = Math.sin(fx * Math.PI);
      const wy = Math.sin(fy * Math.PI);
      const gA =
        (filmGrainHash(x + seed, y + seed) + filmGrainHash(x * 2 + seed + 37, y * 2 + seed + 89)) * 0.62 +
        smoothValueNoise(x * clumpScale, y * clumpScale, seed + 211) * 0.78;
      const gB =
        (filmGrainHash(((x + (size >> 1)) % size) + seed + 503, ((y + (size >> 1)) % size) + seed + 709) +
          smoothValueNoise(((x + (size >> 1)) % size) * clumpScale, ((y + (size >> 1)) % size) * clumpScale, seed + 911)) *
        0.72;
      const density =
        0.52 +
        0.96 *
          (smoothValueNoise(Math.cos(fx * Math.PI * 2) * patchScale + 12, Math.sin(fy * Math.PI * 2) * patchScale + 12, seed + 1301) +
            0.5);
      const mixW = Math.min(1, wx * wy * 1.45);
      return (gB + (gA - gB) * mixW) * density;
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const g = wrapSample(x, y);
        const cr = chromaAmt > 0 ? filmGrainHash(x + seed + 17, y + seed + 53) * chromaAmt : 0;
        const cb = chromaAmt > 0 ? filmGrainHash(x + seed + 83, y + seed + 29) * chromaAmt : 0;
        const base = 128 + g * 116;
        data[idx] = Math.max(0, Math.min(255, Math.round(base + cr * 26)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(base)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(base + cb * 28)));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  };

  cachedLiveGrain = {
    fineUrl: makeTile(317, 0.42, 3.2, 19, 0.35),
    coarseUrl: makeTile(211, 0.24, 2.4, 311, 0.18),
    fineSize: 317,
    coarseSize: 211,
  };
  return cachedLiveGrain;
}

// Exact native KIGTTS `PhotoBloom.kt` + `PhotoBloomBitmap.kt` constants & CPU dual-Gaussian bloom field
const BLOOM_LOW = 0.55;
const BLOOM_HIGH = 0.87;
const BLOOM_NEAR = 0.72;
const BLOOM_FAR = 0.78;
const BLOOM_GAUSSIAN = [0.227027, 0.194595, 0.121622, 0.054054, 0.016216];

export function computeBloomSize(width: number, height: number): [number, number] {
  const scale = Math.min(1, 156 / Math.min(width, height), 384 / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function bloomHighlightWeight(r: number, g: number, b: number): number {
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const peak = Math.max(r, g, b);
  const t = Math.max(0, Math.min(1, (luma * 0.65 + peak * 0.35 - BLOOM_LOW) / (BLOOM_HIGH - BLOOM_LOW)));
  return t * t * (3 - 2 * t);
}

interface BloomField {
  width: number;
  height: number;
  rgb: Float32Array;
}

function sampleBloomField(field: BloomField, x: number, y: number, ch: number): number {
  const xx = Math.max(0, Math.min(field.width - 1, x));
  const yy = Math.max(0, Math.min(field.height - 1, y));
  const x0 = Math.floor(xx);
  const y0 = Math.floor(yy);
  const x1 = Math.min(x0 + 1, field.width - 1);
  const y1 = Math.min(y0 + 1, field.height - 1);
  const fx = xx - x0;
  const fy = yy - y0;
  const w = field.width;
  const rgb = field.rgb;
  const a = rgb[(y0 * w + x0) * 3 + ch];
  const b = rgb[(y0 * w + x1) * 3 + ch];
  const c = rgb[(y1 * w + x0) * 3 + ch];
  const d = rgb[(y1 * w + x1) * 3 + ch];
  const top = a + (b - a) * fx;
  return top + (c + (d - c) * fx - top) * fy;
}

function blurBloomAxis(src: BloomField, width: number, height: number, horizontal: boolean): BloomField {
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const read = (off: number) => {
          const xx = ((x + 0.5 + (horizontal ? off : 0)) * src.width) / width - 0.5;
          const yy = ((y + 0.5 + (horizontal ? 0 : off)) * src.height) / height - 0.5;
          return sampleBloomField(src, xx, yy, ch);
        };
        let sum = read(0) * BLOOM_GAUSSIAN[0];
        for (let r = 1; r < BLOOM_GAUSSIAN.length; r++) {
          sum += (read(r) + read(-r)) * BLOOM_GAUSSIAN[r];
        }
        out[(y * width + x) * 3 + ch] = sum;
      }
    }
  }
  return { width, height, rgb: out };
}

function buildBloomFieldFromRgba(src: Uint8ClampedArray, width: number, height: number): BloomField {
  const [bw, bh] = computeBloomSize(width, height);
  const bright = new Float32Array(bw * bh * 3);
  const inv255 = 1 / 255;

  for (let y = 0; y < bh; y++) {
    for (const dy of [0.25, 0.75]) {
      const sy = Math.min(height - 1, Math.floor(((y + dy) * height) / bh));
      const rowBase = sy * width * 4;
      for (let x = 0; x < bw; x++) {
        const dst = (y * bw + x) * 3;
        for (const dx of [0.25, 0.75]) {
          const sx = Math.min(width - 1, Math.floor(((x + dx) * width) / bw));
          const p = rowBase + sx * 4;
          const r = src[p] * inv255;
          const g = src[p + 1] * inv255;
          const b = src[p + 2] * inv255;
          const amt = bloomHighlightWeight(r, g, b) * 0.25;
          bright[dst] += r * amt;
          bright[dst + 1] += g * amt;
          bright[dst + 2] += b * amt;
        }
      }
    }
  }

  const near = blurBloomAxis(blurBloomAxis({ width: bw, height: bh, rgb: bright }, bw, bh, true), bw, bh, false);
  const fw = Math.max(1, Math.floor(bw / 2));
  const fh = Math.max(1, Math.floor(bh / 2));
  const far = blurBloomAxis(blurBloomAxis(near, fw, fh, true), fw, fh, false);

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const off = (y * bw + x) * 3 + ch;
        const broad = sampleBloomField(far, ((x + 0.5) * fw) / bw - 0.5, ((y + 0.5) * fh) / bh - 0.5, ch);
        near.rgb[off] = Math.max(0, Math.min(1, near.rgb[off] * BLOOM_NEAR + broad * BLOOM_FAR));
      }
    }
  }
  return near;
}

/**
 * Applies the full stack of native KIGTTS photo effects (`aberration`, dual-Gaussian `bloom`,
 * smoothstep radial `vignette`, and organic non-uniform 35mm `grain`) onto a 2D canvas context
 * in a single combined pass matching `PhotoEffectsBitmap.kt` & `PhotoEffectsShader.kt`.
 */
export function applyPhotoEffectsStackToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  rawEffects: Partial<PhotoEffectLevels> | null | undefined,
): void {
  const effects = normalizePhotoEffects(rawEffects);
  if (!hasActivePhotoEffects(effects)) return;

  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const needSrcCopy = effects.aberration > 0.001;
  const src = needSrcCopy ? new Uint8ClampedArray(data) : data;
  const bloomField = effects.bloom > 0.001 ? buildBloomFieldFromRgba(src, width, height) : null;
  const inv255 = 1 / 255;
  const coordScale = Math.min(1.6, Math.max(0.55, 1100 / Math.max(width, height)));

  const sampleBilinear = (fx: number, fy: number, ch: number): number => {
    const xx = Math.max(0, Math.min(width - 1, fx));
    const yy = Math.max(0, Math.min(height - 1, fy));
    const x0 = Math.floor(xx);
    const y0 = Math.floor(yy);
    const x1 = x0 + 1 < width ? x0 + 1 : x0;
    const y1 = y0 + 1 < height ? y0 + 1 : y0;
    const tx = xx - x0;
    const ty = yy - y0;
    const a = src[(y0 * width + x0) * 4 + ch] * inv255;
    const b = src[(y0 * width + x1) * 4 + ch] * inv255;
    const c = src[(y1 * width + x0) * 4 + ch] * inv255;
    const d = src[(y1 * width + x1) * 4 + ch] * inv255;
    const top = a + (b - a) * tx;
    return top + (c + (d - c) * tx - top) * ty;
  };

  for (let y = 0; y < height; y++) {
    const uvY = (y + 0.5) / height;
    const dy = uvY - 0.5;
    const gy = y * coordScale;
    for (let x = 0; x < width; x++) {
      const uvX = (x + 0.5) / width;
      const dx = uvX - 0.5;
      const edge = (dx * dx + dy * dy) * 2;
      const i = (y * width + x) * 4;

      let r = src[i] * inv255;
      let g = src[i + 1] * inv255;
      let b = src[i + 2] * inv255;

      // 1. Radial chromatic aberration (exact PhotoEffectsShader/PhotoEffectsBitmap)
      if (effects.aberration > 0.001) {
        const shiftX = dx * 0.018 * edge * effects.aberration * width;
        const shiftY = dy * 0.018 * edge * effects.aberration * height;
        r = sampleBilinear(x + shiftX, y + shiftY, 0);
        b = sampleBilinear(x - shiftX, y - shiftY, 2);
      }

      // 2. Dual-Gaussian SDR highlight bloom (exact PhotoBloom screen composite)
      if (bloomField) {
        const bx = uvX * bloomField.width - 0.5;
        const by = uvY * bloomField.height - 0.5;
        r += (1 - r) * sampleBloomField(bloomField, bx, by, 0) * effects.bloom;
        g += (1 - g) * sampleBloomField(bloomField, bx, by, 1) * effects.bloom;
        b += (1 - b) * sampleBloomField(bloomField, bx, by, 2) * effects.bloom;
      }

      // 3. Smoothstep radial vignette (exact PhotoEffectsShader: 1 - 0.72 * vignette * smoothstep(0.15, 0.85, edge))
      if (effects.vignette > 0.001) {
        const t = Math.max(0, Math.min(1, (edge - 0.15) / 0.7));
        const smooth = t * t * (3 - 2 * t);
        const vig = 1 - 0.72 * effects.vignette * smooth;
        r *= vig;
        g *= vig;
        b *= vig;
      }

      // 4. Organic non-uniform 35mm film grain (midtone luminance weighted)
      if (effects.grain > 0.001) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const midWeight = 0.34 + 0.66 * Math.max(0, 4 * lum * (1 - lum));
        const gx = x * coordScale;
        const amp = effects.grain * 0.16 * midWeight;
        const baseN = organicFilmGrain(gx, gy) * amp;
        const cr = filmGrainHash(Math.floor(gx) + 41, Math.floor(gy) + 13) * amp * 0.18;
        const cb = filmGrainHash(Math.floor(gx) + 97, Math.floor(gy) + 67) * amp * 0.2;
        r += baseN + cr;
        g += baseN;
        b += baseN + cb;
      }

      data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Convenience single-effect wrapper (used by reference look thumbnails).
 */
export function applyPhotoEffectsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: PhotoEffectId,
  strength: number,
): void {
  if (effect === 'NONE' || strength <= 0.001) return;
  applyPhotoEffectsStackToCanvas(
    ctx,
    width,
    height,
    setPhotoEffectAmount(DEFAULT_PHOTO_EFFECTS, effect, strength),
  );
}

function formatDateTimeParts(ts: number): { date: string; time: string; full: string } {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return {
    date: `${yyyy}.${mm}.${dd}`,
    time: `${hh}:${min}`,
    full: `${yyyy}/${mm}/${dd} ${hh}:${min}`,
  };
}

/**
 * Renders a captured photo canvas with optional Watermark (`STANDARD`, `CLASSIC`, `CHECK_IN`)
 * or Polaroid paper frame into a final JPEG Blob for automatic local saving.
 */
export async function renderFinalCaptureBlob(
  sourceCanvas: HTMLCanvasElement,
  opts: {
    watermark: WatermarkStyle;
    polaroidFormat: PolaroidFormat | null;
    polaroidFrame?: PolaroidFrameKey;
    createdAt: number;
  },
): Promise<Blob | null> {
  const { watermark, polaroidFormat, polaroidFrame = 'classic', createdAt } = opts;
  const { date, time, full } = formatDateTimeParts(createdAt);
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  // Plain photo with no watermark and no polaroid paper
  if (!polaroidFormat && watermark === 'NONE') {
    return new Promise<Blob | null>((res) => sourceCanvas.toBlob(res, 'image/jpeg', 0.93));
  }

  const out = document.createElement('canvas');
  const ctx = out.getContext('2d');
  if (!ctx) return null;

  if (polaroidFormat) {
    const spec = POLAROID_FORMATS[polaroidFormat];
    const frameDef = POLAROID_FRAMES.find((f) => f.id === polaroidFrame) ?? POLAROID_FRAMES[0];
    const pad = Math.round(sw * 0.06);
    const bottomExtra = Math.round(sw * 0.24);
    const photoW = sw;
    const photoH = Math.round(photoW / spec.photoAspect);
    out.width = photoW + pad * 2;
    out.height = photoH + pad + bottomExtra;

    ctx.fillStyle = frameDef.bg;
    ctx.fillRect(0, 0, out.width, out.height);

    // Center-crop source onto Polaroid window
    const srcRatio = sw / sh;
    let cx = 0;
    let cy = 0;
    let cw = sw;
    let ch = sh;
    if (srcRatio > spec.photoAspect) {
      cw = sh * spec.photoAspect;
      cx = (sw - cw) / 2;
    } else {
      ch = sw / spec.photoAspect;
      cy = (sh - ch) / 2;
    }
    ctx.drawImage(sourceCanvas, cx, cy, cw, ch, pad, pad, photoW, photoH);

    const logoH = Math.max(18, Math.round(out.width * 0.042));
    const logoW = logoH * 4;
    drawLogoWordmarkOnCanvas(
      ctx,
      Math.round((out.width - logoW) / 2),
      pad + photoH + Math.round(bottomExtra * 0.24),
      logoH,
      frameDef.textColor,
    );
    ctx.fillStyle = frameDef.textColor;
    ctx.globalAlpha = 0.56;
    ctx.font = `500 ${Math.max(14, Math.round(out.width * 0.024))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(date, out.width / 2, pad + photoH + Math.round(bottomExtra * 0.58));
    ctx.globalAlpha = 1;
    return new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.93));
  }

  if (watermark === 'CHECK_IN') {
    out.width = sw;
    out.height = sh;
    ctx.drawImage(sourceCanvas, 0, 0);
    const bandH = Math.max(88, Math.round(sh * 0.16));
    const grad = ctx.createLinearGradient(0, sh - bandH * 1.45, 0, sh);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, sh - bandH * 1.45, sw, bandH * 1.45);

    const padX = Math.round(sw * 0.045);
    const padY = Math.round(sh * 0.032);
    const timePx = Math.max(24, Math.round(sw * 0.056));
    const datePx = Math.max(14, Math.round(sw * 0.025));
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = `700 ${timePx}px system-ui, sans-serif`;
    ctx.fillText(time, padX, sh - padY - datePx - 6);
    ctx.font = `500 ${datePx}px system-ui, sans-serif`;
    ctx.globalAlpha = 0.88;
    ctx.fillText(date, padX, sh - padY);
    ctx.globalAlpha = 1;

    const logoH = Math.max(22, Math.round(sw * 0.046));
    drawLogoWordmarkOnCanvas(ctx, sw - padX, sh - padY - logoH, logoH, '#FFFFFF', {
      alignRight: true,
      shadowColor: 'rgba(0,0,0,0.45)',
    });
    return new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.93));
  }

  // STANDARD (dark frosted bottom band) or CLASSIC (white gallery border + bottom band)
  const isClassic = watermark === 'CLASSIC';
  const sidePad = isClassic ? Math.round(sw * 0.032) : 0;
  const bandH = Math.max(68, Math.round(sh * (isClassic ? 0.13 : 0.1)));
  out.width = sw + sidePad * 2;
  out.height = sh + sidePad + bandH;

  ctx.fillStyle = isClassic ? '#FFFFFF' : '#141A1B';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(sourceCanvas, sidePad, sidePad, sw, sh);

  const ink = isClassic ? '#1A1C1C' : '#F4FAFA';
  const padX = Math.max(24, Math.round(out.width * 0.045));
  const bandMidY = sidePad + sh + bandH / 2;
  const logoH = Math.max(18, Math.round(bandH * 0.34));
  drawLogoWordmarkOnCanvas(ctx, padX, Math.round(bandMidY - logoH / 2), logoH, ink);

  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.72;
  ctx.font = `500 ${Math.max(14, Math.round(bandH * 0.24))}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(full, out.width - padX, bandMidY);
  ctx.globalAlpha = 1;

  return new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.93));
}

/** Triggers a clean local file download without navigating away from the current page. */
export function triggerLocalFileDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
