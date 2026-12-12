// Authentic KIGTTS photo effects, organic non-uniform 35mm film grain, and local export helpers.
// Ports native `FilmGrain.kt` & `PhotoEffectsBitmap.kt` with multi-scale organic halide clumping
// and midtone luminance weighting so grain looks photographic rather than uniform grid noise.

import type { PolaroidFormat, PolaroidFrameKey, WatermarkStyle } from '../types/app';
import { POLAROID_FORMATS, POLAROID_FRAMES } from '../data/presets';
import { drawLogoWordmarkOnCanvas } from '../components/BrandMark';

export type PhotoEffectId = 'NONE' | 'VIGNETTE' | 'GRAIN' | 'ABERRATION' | 'BLOOM';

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

/**
 * Applies native KIGTTS photo effects (`VIGNETTE`, organic `GRAIN`, `ABERRATION`, `BLOOM`)
 * onto a 2D canvas context (used for both captured photos and reference filter/effect thumbnails).
 */
export function applyPhotoEffectsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: PhotoEffectId,
  strength: number,
): void {
  const s = Math.max(0, Math.min(1, strength));
  if (effect === 'NONE' || s <= 0.001) return;

  if (effect === 'VIGNETTE') {
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.26,
      width / 2,
      height / 2,
      Math.hypot(width, height) * 0.55,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.6, `rgba(0,0,0,${(s * 0.18).toFixed(3)})`);
    grad.addColorStop(1, `rgba(0,0,0,${(s * 0.72).toFixed(3)})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  if (effect === 'BLOOM') {
    const blurScale = Math.max(0.12, Math.min(0.25, 160 / Math.max(width, height)));
    const bw = Math.max(8, Math.round(width * blurScale));
    const bh = Math.max(8, Math.round(height * blurScale));
    const tmp = document.createElement('canvas');
    tmp.width = bw;
    tmp.height = bh;
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.filter = `brightness(${(1 + s * 0.22).toFixed(2)}) contrast(${(1.12 + s * 0.25).toFixed(2)}) blur(${Math.max(2, Math.round(bw * 0.045))}px)`;
      tctx.drawImage(ctx.canvas, 0, 0, bw, bh);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = s * 0.42;
      ctx.drawImage(tmp, 0, 0, width, height);
      ctx.restore();
    }
    return;
  }

  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;

  if (effect === 'GRAIN') {
    // Normalize grain coordinate scale so 128px thumbnails and 2000px photos have matched tactile scale
    const coordScale = Math.min(1.6, Math.max(0.55, 1100 / Math.max(width, height)));
    const amp = s * 46;
    for (let y = 0; y < height; y++) {
      const gy = y * coordScale;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Photographic midtone-weighted grain response (rolls off gently in deep shadows & highlights)
        const midWeight = 0.34 + 0.66 * Math.max(0, 4 * lum * (1 - lum));
        const gx = x * coordScale;
        const baseN = organicFilmGrain(gx, gy) * amp * midWeight;
        // Subtle color-film dye micro-variance
        const cr = filmGrainHash(Math.floor(gx) + 41, Math.floor(gy) + 13) * amp * 0.18 * midWeight;
        const cb = filmGrainHash(Math.floor(gx) + 97, Math.floor(gy) + 67) * amp * 0.2 * midWeight;
        data[i] = Math.max(0, Math.min(255, Math.round(r + baseN + cr)));
        data[i + 1] = Math.max(0, Math.min(255, Math.round(g + baseN)));
        data[i + 2] = Math.max(0, Math.min(255, Math.round(b + baseN + cb)));
      }
    }
    ctx.putImageData(img, 0, 0);
    return;
  }

  if (effect === 'ABERRATION') {
    const src = new Uint8ClampedArray(data);
    for (let y = 0; y < height; y++) {
      const uvY = (y + 0.5) / height;
      const dy = uvY - 0.5;
      for (let x = 0; x < width; x++) {
        const uvX = (x + 0.5) / width;
        const dx = uvX - 0.5;
        const edge = (dx * dx + dy * dy) * 2;
        const shiftX = dx * 0.018 * edge * s * width;
        const shiftY = dy * 0.018 * edge * s * height;
        const rx = Math.max(0, Math.min(width - 1, Math.round(x + shiftX)));
        const ry = Math.max(0, Math.min(height - 1, Math.round(y + shiftY)));
        const bx = Math.max(0, Math.min(width - 1, Math.round(x - shiftX)));
        const by = Math.max(0, Math.min(height - 1, Math.round(y - shiftY)));
        const i = (y * width + x) * 4;
        data[i] = src[(ry * width + rx) * 4];
        data[i + 2] = src[(by * width + bx) * 4 + 2];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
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
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
