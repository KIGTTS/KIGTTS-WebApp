/**
 * Pure-TypeScript + ONNX Runtime Web (WASM) 1:1 port of KIGARFACE Android 1.1.8
 * (`KigFaceTracker` + `EdgeFrameEngine` + `EdgeNetworks` + `OrtYunetBackend` +
 * `YunetHeadDecoder` + `EdgeFlow` + `EdgeLipContour` + `EdgeTracks` +
 * `EdgeDisplayBox` + `HumanPointMotion` + `HumanLandmarkLock` +
 * `FivePointLayout` + `Complexion` + `FringeGuard`).
 *
 * Uses the exact three self-trained `.ort` models (371 KB total) with zero OpenCV dependency.
 */

import * as ort from 'onnxruntime-web/wasm';

export interface TrackedPoint {
  x: number;
  y: number;
  confidence: number;
}

export interface TrackedFaceSurface {
  /** ARGB packed uint32 color (`0xffRRGGBB`) */
  color: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  height: number;
  fringe: number[] | null;
}

export interface TrackedFace {
  id: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  score: number;
  opacity: number;
  human: boolean;
  leftEye: TrackedPoint;
  rightEye: TrackedPoint;
  nose: TrackedPoint;
  leftMouth: TrackedPoint;
  rightMouth: TrackedPoint;
  surface: TrackedFaceSurface | null;
}

export interface TrackerFrameResult {
  faces: TrackedFace[];
  measured: boolean;
  width: number;
  height: number;
  inferenceMs: number;
}

export interface KigFaceModelBuffers {
  yunet: Uint8Array;
  landmarks: Uint8Array;
  poseSearch: Uint8Array;
  humanLogitThreshold: number;
}

// ---------------------------------------------------------------------------
// Internal geometry helpers (`EdgeGeometry.java`)
// ---------------------------------------------------------------------------

interface Detection {
  classId: number;
  score: number;
  box: Float32Array; // [x1, y1, x2, y2]
  keypoints: Float32Array; // 5*3=15 or 22*3=66
}

interface NetworkRow {
  face: Detection;
  presence: number;
  owner: number;
  human: boolean;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function boxWidth(b: ArrayLike<number>): number {
  return b[2] - b[0];
}

function boxHeight(b: ArrayLike<number>): number {
  return b[3] - b[1];
}

function boxSpan(b: ArrayLike<number>): number {
  return Math.max(b[2] - b[0], b[3] - b[1]);
}

function boxCx(b: ArrayLike<number>): number {
  return (b[0] + b[2]) * 0.5;
}

function boxCy(b: ArrayLike<number>): number {
  return (b[1] + b[3]) * 0.5;
}

function makeBox(x: number, y: number, w: number, h: number): Float32Array {
  return new Float32Array([x - w * 0.5, y - h * 0.5, x + w * 0.5, y + h * 0.5]);
}

function clipBox(b: Float32Array, w: number, h: number): Float32Array {
  return new Float32Array([clamp(b[0], 0, w), clamp(b[1], 0, h), clamp(b[2], 0, w), clamp(b[3], 0, h)]);
}

function mixArray(a: Float32Array, b: Float32Array, fraction: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] + fraction * (b[i] - a[i]);
  }
  return out;
}

function medianOf(data: Float32Array | number[], n: number): number {
  if (n <= 0) return 0;
  const copy = new Float32Array(n);
  for (let i = 0; i < n; i++) copy[i] = data[i];
  copy.sort();
  return (copy[(n - 1) >> 1] + copy[n >> 1]) * 0.5;
}

function boxIou(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = iw * ih;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  return inter / Math.max(1e-6, areaA + areaB - inter);
}

/** Exact `EdgeGeometry.face(float[] p)` anatomical validity & box estimator */
function faceBoxFromKeypoints(p: Float32Array): Float32Array | null {
  const ex = (p[0] + p[3]) * 0.5;
  const ey = (p[1] + p[4]) * 0.5;
  const mx = (p[9] + p[12]) * 0.5;
  const my = (p[10] + p[13]) * 0.5;
  const dx = p[3] - p[0];
  const dy = p[4] - p[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 5 || dx < 0.4 * dist) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const vertical = -(mx - ex) * uy + (my - ey) * ux;
  const mouth = (p[12] - p[9]) * ux + (p[13] - p[10]) * uy;
  const nose = -(p[6] - ex) * uy + (p[7] - ey) * ux;
  if (
    vertical <= 0.13 * dist ||
    vertical >= 1.42 * dist ||
    mouth <= 0.09 * dist ||
    mouth >= 1.02 * dist ||
    nose <= -0.42 * vertical ||
    nose >= 1.45 * vertical
  ) {
    return null;
  }
  return makeBox(
    0.62 * ex + 0.38 * mx,
    0.62 * ey + 0.38 * my,
    2 * (Math.abs(ux) * 0.98 * dist + Math.abs(uy) * 1.1 * vertical),
    2 * (Math.abs(uy) * 0.98 * dist + Math.abs(ux) * 1.1 * vertical),
  );
}

// ---------------------------------------------------------------------------
// Image sampling & pyramid helpers (pure TypedArray, zero OpenCV)
// ---------------------------------------------------------------------------

function rgbaToGray(rgba: Uint8ClampedArray, w: number, h: number, out: Uint8Array): void {
  const n = w * h;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2] + 128) >> 8;
  }
}

function resizeGrayBilinear(
  src: Uint8Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  out: Uint8Array,
): void {
  const sx = sw / dw;
  const sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const fy = (y + 0.5) * sy - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = clamp(fy - y0, 0, 1);
    const r0 = y0 * sw;
    const r1 = y1 * sw;
    const rowOut = y * dw;
    for (let x = 0; x < dw; x++) {
      const fx = (x + 0.5) * sx - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = clamp(fx - x0, 0, 1);
      const v0 = src[r0 + x0] + (src[r0 + x1] - src[r0 + x0]) * wx;
      const v1 = src[r1 + x0] + (src[r1 + x1] - src[r1 + x0]) * wx;
      out[rowOut + x] = Math.round(v0 + (v1 - v0) * wy);
    }
  }
}

/** Sample ROI of RGBA buffer into stride-32 zero-padded BGR Uint8Array for YuNet */
function extractYunetBgrCrop(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  dstW: number,
  dstH: number,
  padW: number,
  padH: number,
): Uint8Array {
  const out = new Uint8Array(padW * padH * 3);
  const sx = rw / dstW;
  const sy = rh / dstH;
  for (let y = 0; y < dstH; y++) {
    const fy = ry + (y + 0.5) * sy - 0.5;
    const y0 = Math.max(0, Math.min(imgH - 1, Math.floor(fy)));
    const y1 = Math.min(imgH - 1, y0 + 1);
    const wy = clamp(fy - y0, 0, 1);
    const rowOut = y * padW * 3;
    for (let x = 0; x < dstW; x++) {
      const fx = rx + (x + 0.5) * sx - 0.5;
      const x0 = Math.max(0, Math.min(imgW - 1, Math.floor(fx)));
      const x1 = Math.min(imgW - 1, x0 + 1);
      const wx = clamp(fx - x0, 0, 1);

      const i00 = (y0 * imgW + x0) * 4;
      const i10 = (y0 * imgW + x1) * 4;
      const i01 = (y1 * imgW + x0) * 4;
      const i11 = (y1 * imgW + x1) * 4;

      const r0 = rgba[i00] + (rgba[i10] - rgba[i00]) * wx;
      const r1 = rgba[i01] + (rgba[i11] - rgba[i01]) * wx;
      const g0 = rgba[i00 + 1] + (rgba[i10 + 1] - rgba[i00 + 1]) * wx;
      const g1 = rgba[i01 + 1] + (rgba[i11 + 1] - rgba[i01 + 1]) * wx;
      const b0 = rgba[i00 + 2] + (rgba[i10 + 2] - rgba[i00 + 2]) * wx;
      const b1 = rgba[i01 + 2] + (rgba[i11 + 2] - rgba[i01 + 2]) * wx;

      const o = rowOut + x * 3;
      // BGR order for YuNet!
      out[o] = Math.round(b0 + (b1 - b0) * wy);
      out[o + 1] = Math.round(g0 + (g1 - g0) * wy);
      out[o + 2] = Math.round(r0 + (r1 - r0) * wy);
    }
  }
  return out;
}

/** Exact bilinear warp with BORDER_REPLICATE matching OpenCV warpAffine(WARP_INVERSE_MAP) */
function sampleGrayPatchFloat(
  gray: Uint8Array,
  imgW: number,
  imgH: number,
  stepX: number,
  stepY: number,
  ox: number,
  oy: number,
  outW: number,
  outH: number,
  out: Float32Array,
): void {
  const maxX = imgW - 1;
  const maxY = imgH - 1;
  const inv255 = 1 / 255;
  for (let y = 0; y < outH; y++) {
    const sy = clamp(oy + y * stepY, 0, maxY);
    const y0 = Math.floor(sy);
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const wy = sy - y0;
    const r0 = y0 * imgW;
    const r1 = y1 * imgW;
    const rowOut = y * outW;
    for (let x = 0; x < outW; x++) {
      const sx = clamp(ox + x * stepX, 0, maxX);
      const x0 = Math.floor(sx);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const wx = sx - x0;
      const v0 = gray[r0 + x0] + (gray[r0 + x1] - gray[r0 + x0]) * wx;
      const v1 = gray[r1 + x0] + (gray[r1 + x1] - gray[r1 + x0]) * wx;
      out[rowOut + x] = (v0 + (v1 - v0) * wy) * inv255;
    }
  }
}

function sampleBgrPatchUint8(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  step: number,
  ox: number,
  oy: number,
  outW: number,
  outH: number,
  out: Uint8Array,
): void {
  const maxX = imgW - 1;
  const maxY = imgH - 1;
  for (let y = 0; y < outH; y++) {
    const sy = clamp(oy + y * step, 0, maxY);
    const y0 = Math.floor(sy);
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const wy = sy - y0;
    const rowOut = y * outW * 3;
    for (let x = 0; x < outW; x++) {
      const sx = clamp(ox + x * step, 0, maxX);
      const x0 = Math.floor(sx);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const wx = sx - x0;
      const i00 = (y0 * imgW + x0) * 4;
      const i10 = (y0 * imgW + x1) * 4;
      const i01 = (y1 * imgW + x0) * 4;
      const i11 = (y1 * imgW + x1) * 4;
      const r0 = rgba[i00] + (rgba[i10] - rgba[i00]) * wx;
      const r1 = rgba[i01] + (rgba[i11] - rgba[i01]) * wx;
      const g0 = rgba[i00 + 1] + (rgba[i10 + 1] - rgba[i00 + 1]) * wx;
      const g1 = rgba[i01 + 1] + (rgba[i11 + 1] - rgba[i01 + 1]) * wx;
      const b0 = rgba[i00 + 2] + (rgba[i10 + 2] - rgba[i00 + 2]) * wx;
      const b1 = rgba[i01 + 2] + (rgba[i11 + 2] - rgba[i01 + 2]) * wx;
      const o = rowOut + x * 3;
      out[o] = Math.round(b0 + (b1 - b0) * wy);
      out[o + 1] = Math.round(g0 + (g1 - g0) * wy);
      out[o + 2] = Math.round(r0 + (r1 - r0) * wy);
    }
  }
}

// ---------------------------------------------------------------------------
// YuNet Three-Stride Decoder (`YunetHeadDecoder.java`)
// ---------------------------------------------------------------------------

const YUNET_THRESHOLD = 0.55;

function yunetOverlap(a: Float32Array, b: Float32Array): number {
  const x = Math.trunc(a[0]);
  const y = Math.trunc(a[1]);
  const w = Math.trunc(a[2]);
  const h = Math.trunc(a[3]);
  const bx = Math.trunc(b[0]);
  const by = Math.trunc(b[1]);
  const bw = Math.trunc(b[2]);
  const bh = Math.trunc(b[3]);
  const iw = Math.max(0, Math.min(x + w, bx + bw) - Math.max(x, bx));
  const ih = Math.max(0, Math.min(y + h, by + bh) - Math.max(y, by));
  const inter = iw * ih;
  return inter / Math.max(1, w * h + bw * bh - inter);
}

function decodeYunetHeads(
  outputs: Record<string, ort.Tensor>,
  height: number,
  width: number,
): Float32Array[] {
  const candidates: Float32Array[] = [];
  for (let level = 0; level < 3; level++) {
    const stride = 8 << level;
    const cols = Math.floor(width / stride);
    const count = cols * Math.floor(height / stride);
    const cls = outputs[`cls_${stride}`].data as Float32Array;
    const obj = outputs[`obj_${stride}`].data as Float32Array;
    const boxes = outputs[`bbox_${stride}`].data as Float32Array;
    const points = outputs[`kps_${stride}`].data as Float32Array;
    for (let i = 0; i < count; i++) {
      const c = clamp(cls[i], 0, 1);
      const o = clamp(obj[i], 0, 1);
      const score = Math.sqrt(c * o);
      if (!(score >= YUNET_THRESHOLD)) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const w = Math.exp(boxes[4 * i + 2]) * stride;
      const h = Math.exp(boxes[4 * i + 3]) * stride;
      const face = new Float32Array(15);
      face[0] = (col + boxes[4 * i]) * stride - w * 0.5;
      face[1] = (row + boxes[4 * i + 1]) * stride - h * 0.5;
      face[2] = w;
      face[3] = h;
      face[14] = score;
      for (let j = 0; j < 10; j += 2) {
        face[4 + j] = (col + points[10 * i + j]) * stride;
        face[5 + j] = (row + points[10 * i + j + 1]) * stride;
      }
      candidates.push(face);
    }
  }
  if (candidates.length < 2) return candidates;
  candidates.sort((a, b) => b[14] - a[14]);
  const keep: Float32Array[] = [];
  const limit = Math.min(5000, candidates.length);
  for (let i = 0; i < limit; i++) {
    const box = candidates[i];
    if (box[14] > YUNET_THRESHOLD && keep.every((other) => yunetOverlap(box, other) <= 0.3)) {
      keep.push(box);
    }
  }
  return keep;
}

// ---------------------------------------------------------------------------
// Pure-TS 3-level Pyramidal Lucas-Kanade Optical Flow (`EdgeFlow.java`)
// ---------------------------------------------------------------------------

interface GrayPyramid {
  levels: { data: Uint8Array; w: number; h: number }[];
}

function buildPyramid(gray: Uint8Array, w: number, h: number): GrayPyramid {
  const levels: { data: Uint8Array; w: number; h: number }[] = [{ data: gray, w, h }];
  let prev = gray;
  let pw = w;
  let ph = h;
  for (let l = 1; l <= 2; l++) {
    const nw = Math.max(1, pw >> 1);
    const nh = Math.max(1, ph >> 1);
    const next = new Uint8Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      const sy = Math.min(ph - 2, y * 2);
      const r0 = sy * pw;
      const r1 = (sy + 1) * pw;
      const ro = y * nw;
      for (let x = 0; x < nw; x++) {
        const sx = Math.min(pw - 2, x * 2);
        next[ro + x] = (prev[r0 + sx] + prev[r0 + sx + 1] + prev[r1 + sx] + prev[r1 + sx + 1] + 2) >> 2;
      }
    }
    levels.push({ data: next, w: nw, h: nh });
    prev = next;
    pw = nw;
    ph = nh;
  }
  return { levels };
}

function sampleGrayBilinear(data: Uint8Array, w: number, h: number, x: number, y: number): number {
  const cx = clamp(x, 0, w - 1.001);
  const cy = clamp(y, 0, h - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const wx = cx - x0;
  const wy = cy - y0;
  const i00 = y0 * w + x0;
  const i10 = i00 + 1;
  const i01 = i00 + w;
  const i11 = i01 + 1;
  const v0 = data[i00] + (data[i10] - data[i00]) * wx;
  const v1 = data[i01] + (data[i11] - data[i01]) * wx;
  return v0 + (v1 - v0) * wy;
}

function trackPointPyrLK(
  prevPyr: GrayPyramid,
  currPyr: GrayPyramid,
  px: number,
  py: number,
): { x: number; y: number; ok: boolean; err: number } {
  const half = 6; // 13x13 window (`EdgeFlow.WINDOW`)
  let vx = 0;
  let vy = 0;
  let lastErr = 999;

  for (let lvl = 2; lvl >= 0; lvl--) {
    const scale = 1 / (1 << lvl);
    const L0 = prevPyr.levels[lvl];
    const L1 = currPyr.levels[lvl];
    const ux = px * scale;
    const uy = py * scale;
    if (lvl < 2) {
      vx *= 2;
      vy *= 2;
    }
    if (ux < 2 || uy < 2 || ux >= L0.w - 3 || uy >= L0.h - 3) {
      return { x: px, y: py, ok: false, err: 999 };
    }

    // Precompute spatial gradients and patch in L0 around (ux, uy)
    let gxx = 0;
    let gxy = 0;
    let gyy = 0;
    const winSide = half * 2 + 1;
    const patchSize = winSide * winSide;
    const I0 = new Float32Array(patchSize);
    const Ix = new Float32Array(patchSize);
    const Iy = new Float32Array(patchSize);
    let idx = 0;
    for (let dy = -half; dy <= half; dy++) {
      const sy = uy + dy;
      for (let dx = -half; dx <= half; dx++) {
        const sx = ux + dx;
        const val = sampleGrayBilinear(L0.data, L0.w, L0.h, sx, sy);
        const ix =
          0.5 *
          (sampleGrayBilinear(L0.data, L0.w, L0.h, sx + 1, sy) -
            sampleGrayBilinear(L0.data, L0.w, L0.h, sx - 1, sy));
        const iy =
          0.5 *
          (sampleGrayBilinear(L0.data, L0.w, L0.h, sx, sy + 1) -
            sampleGrayBilinear(L0.data, L0.w, L0.h, sx, sy - 1));
        I0[idx] = val;
        Ix[idx] = ix;
        Iy[idx] = iy;
        gxx += ix * ix;
        gxy += ix * iy;
        gyy += iy * iy;
        idx++;
      }
    }
    const det = gxx * gyy - gxy * gxy;
    if (det < 1e-3) {
      return { x: px, y: py, ok: false, err: 999 };
    }
    const invDet = 1 / det;

    for (let iter = 0; iter < 12; iter++) {
      const tx = ux + vx;
      const ty = uy + vy;
      if (tx < 1 || ty < 1 || tx >= L1.w - 2 || ty >= L1.h - 2) {
        return { x: px, y: py, ok: false, err: 999 };
      }
      let bx = 0;
      let by = 0;
      let absSum = 0;
      idx = 0;
      for (let dy = -half; dy <= half; dy++) {
        const sy = ty + dy;
        for (let dx = -half; dx <= half; dx++) {
          const dt = I0[idx] - sampleGrayBilinear(L1.data, L1.w, L1.h, tx + dx, sy);
          bx += dt * Ix[idx];
          by += dt * Iy[idx];
          absSum += Math.abs(dt);
          idx++;
        }
      }
      lastErr = absSum / patchSize;
      const dvx = (gyy * bx - gxy * by) * invDet;
      const dvy = (-gxy * bx + gxx * by) * invDet;
      vx += dvx;
      vy += dvy;
      if (dvx * dvx + dvy * dvy < 0.0009) break; // eps 0.03
    }
  }
  return { x: px + vx, y: py + vy, ok: true, err: lastErr };
}

/** Fit similarity transform (scale + rotation + translation) via RANSAC (`Calib3d.estimateAffinePartial2D`) */
function estimateSimilarity2D(
  src: { x: number; y: number }[],
  dst: { x: number; y: number }[],
  threshold: number,
): number[] | null {
  const n = src.length;
  if (n < 5) return null;

  const fitPair = (i: number, j: number): number[] | null => {
    const sx = src[j].x - src[i].x;
    const sy = src[j].y - src[i].y;
    const denom = sx * sx + sy * sy;
    if (denom < 1e-4) return null;
    const dx = dst[j].x - dst[i].x;
    const dy = dst[j].y - dst[i].y;
    const a = (sx * dx + sy * dy) / denom;
    const b = (sx * dy - sy * dx) / denom;
    const tx = dst[i].x - (a * src[i].x - b * src[i].y);
    const ty = dst[i].y - (b * src[i].x + a * src[i].y);
    return [a, -b, tx, b, a, ty];
  };

  let bestInliers: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const m = fitPair(i, j);
      if (!m) continue;
      const inliers: number[] = [];
      for (let k = 0; k < n; k++) {
        const px = m[0] * src[k].x + m[1] * src[k].y + m[2];
        const py = m[3] * src[k].x + m[4] * src[k].y + m[5];
        if (Math.hypot(px - dst[k].x, py - dst[k].y) <= threshold) inliers.push(k);
      }
      if (inliers.length > bestInliers.length) {
        bestInliers = inliers;
      }
    }
  }
  if (bestInliers.length < 4) return null;

  // Least-squares similarity refit over inliers
  let smx = 0;
  let smy = 0;
  let dmx = 0;
  let dmy = 0;
  for (const k of bestInliers) {
    smx += src[k].x;
    smy += src[k].y;
    dmx += dst[k].x;
    dmy += dst[k].y;
  }
  const inv = 1 / bestInliers.length;
  smx *= inv;
  smy *= inv;
  dmx *= inv;
  dmy *= inv;
  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (const k of bestInliers) {
    const sx = src[k].x - smx;
    const sy = src[k].y - smy;
    const dx = dst[k].x - dmx;
    const dy = dst[k].y - dmy;
    denom += sx * sx + sy * sy;
    numA += sx * dx + sy * dy;
    numB += sx * dy - sy * dx;
  }
  if (denom < 1e-4) return null;
  const a = numA / denom;
  const b = numB / denom;
  const tx = dmx - (a * smx - b * smy);
  const ty = dmy - (b * smx + a * smy);
  return [a, -b, tx, b, a, ty];
}

// ---------------------------------------------------------------------------
// Lip Contour Refiner (`EdgeLipContour.java`)
// ---------------------------------------------------------------------------

class EdgeLipContour {
  private readonly W = 78;
  private readonly H = 58;
  private readonly N = 78 * 58;
  private readonly rgb = new Uint8Array(3 * 78 * 58);
  private readonly mask = new Uint8Array(78 * 58);
  private readonly histogram = new Int32Array(1021);
  private readonly chroma = new Int32Array(78 * 58);
  private readonly queue = new Int32Array(78 * 58);
  private readonly projections = new Float32Array(210);

  private medianBin(): number {
    let total = 0;
    const half = this.N >> 1;
    for (let i = 0; i < this.histogram.length; i++) {
      total += this.histogram[i];
      if (total >= half) return i;
    }
    return 0;
  }

  private quantile(count: number, q: number): number {
    const v = (count - 1) * q;
    const i = Math.floor(v);
    return this.projections[i] + (v - i) * (this.projections[Math.min(count - 1, i + 1)] - this.projections[i]);
  }

  refine(rgba: Uint8ClampedArray, imgW: number, imgH: number, obs: NetworkRow): void {
    const p = obs.face.keypoints;
    const step = boxSpan(obs.face.box) / 110;
    if (step <= 1e-4) return;
    const ox = (p[9] + p[12]) * 0.5 - this.W * step * 0.5;
    const oy = (p[10] + p[13]) * 0.5 - this.H * step * 0.5;
    sampleBgrPatchUint8(rgba, imgW, imgH, step, ox, oy, this.W, this.H, this.rgb);

    this.histogram.fill(0);
    for (let i = 0; i < this.N; i++) {
      const q = 3 * i;
      const ch = 2 * this.rgb[q + 2] - this.rgb[q] - this.rgb[q + 1];
      this.chroma[i] = ch;
      this.histogram[510 + ch]++;
    }
    const median = this.medianBin() - 510;
    this.histogram.fill(0);
    for (let i = 0; i < this.N; i++) {
      this.histogram[Math.abs(this.chroma[i] - median)]++;
    }
    const threshold = median + Math.max(28, 1.9 * this.medianBin());
    for (let i = 0; i < this.N; i++) {
      const q = 3 * i;
      const r = this.rgb[q + 2];
      this.mask[i] = this.chroma[i] > threshold && r > this.rgb[q + 1] + 12 && r > this.rgb[q] + 9 ? 1 : 0;
    }

    const ex = (p[9] - ox) / step;
    const ey = (p[10] - oy) / step;
    const fx = (p[12] - ox) / step;
    const fy = (p[13] - oy) / step;
    const wanted = Math.max(8, Math.hypot(fx - ex, fy - ey));
    let best = 0.18;
    let ends: number[] | null = null;

    for (let start = 0; start < this.N; start++) {
      if (this.mask[start] === 0) continue;
      this.queue[0] = start;
      this.mask[start] = 0;
      let count = 1;
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      let edge = false;
      for (let k = 0; k < count; k++) {
        const pos = this.queue[k];
        const x = pos % this.W;
        const y = Math.floor(pos / this.W);
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
        if (x === 0 || y === 0 || x === this.W - 1 || y === this.H - 1) edge = true;
        const yMin = Math.max(0, y - 1);
        const yMax = Math.min(this.H - 1, y + 1);
        const xMin = Math.max(0, x - 1);
        const xMax = Math.min(this.W - 1, x + 1);
        for (let dy = yMin; dy <= yMax; dy++) {
          for (let dx = xMin; dx <= xMax; dx++) {
            const at = dy * this.W + dx;
            if (this.mask[at] !== 0) {
              this.mask[at] = 0;
              this.queue[count++] = at;
            }
          }
        }
      }
      if (edge || count < 6 || count > 210) continue;
      const mx = sx / count;
      const my = sy / count;
      const a = sxx / count - mx * mx;
      const b = sxy / count - mx * my;
      const c = syy / count - my * my;
      const spread = Math.hypot(a - c, 2 * b);
      const minor = (a + c - spread) * 0.5;
      const major = (a + c + spread) * 0.5;
      const angle = 0.5 * Math.atan2(2 * b, a - c);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      if (major < 2.7 * Math.max(0.8, minor) || ux < 0.56) continue;
      for (let k = 0; k < count; k++) {
        const pos = this.queue[k];
        this.projections[k] = (pos % this.W - mx) * ux + (Math.floor(pos / this.W) - my) * uy;
      }
      const slice = this.projections.subarray(0, count);
      slice.sort();
      const lo = this.quantile(count, 0.03);
      const hi = this.quantile(count, 0.97);
      const length = hi - lo;
      if (length < Math.max(5, 0.41 * wanted) || length > Math.min(49, 1.95 * wanted)) continue;
      const lx = mx + lo * ux;
      const ly = my + lo * uy;
      const rx = mx + hi * ux;
      const ry = my + hi * uy;
      const shift = 0.5 * (Math.hypot(lx - ex, ly - ey) + Math.hypot(rx - fx, ry - fy));
      const limit = obs.presence < 2.5 && major > 5 * Math.max(0.8, minor) ? 25 : 15;
      const quality = 1 - shift / (limit + 3) - 0.23 * Math.abs(Math.log(length / wanted));
      if (shift <= limit && quality > best) {
        best = quality;
        ends = [ox + lx * step, oy + ly * step, ox + rx * step, oy + ry * step];
      }
    }
    if (ends) {
      for (let i = 0; i < 4; i++) {
        const k = i < 2 ? 9 + i : 10 + i;
        p[k] += 0.83 * (ends[i] - p[k]);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Display smoothing, Human motion & Landmark Lock, FivePointLayout
// ---------------------------------------------------------------------------

class EdgeDisplayBox {
  private previous = -1;
  private center = [0, 0];
  private logs = [0, 0];
  private raw: Float32Array | null = null;
  private points: Float32Array | null = null;

  update(d: Detection, flow: Float32Array | null, now: number, w: number, h: number): Float32Array {
    const b = d.box;
    const p = d.keypoints;
    const g = faceBoxFromKeypoints(p);
    const c = [boxCx(b), boxCy(b)];
    const s = [Math.max(1, boxWidth(b)), Math.max(1, boxHeight(b))];
    const target = [Math.log(s[0]), Math.log(s[1])];
    if (
      g &&
      boxWidth(g) > 0.52 * s[0] &&
      boxWidth(g) < 1.65 * s[0] &&
      boxHeight(g) > 0.52 * s[1] &&
      boxHeight(g) < 1.65 * s[1] &&
      Math.hypot((boxCx(g) - c[0]) / s[0], (boxCy(g) - c[1]) / s[1]) < 0.35
    ) {
      c[0] = 0.4 * c[0] + 0.6 * boxCx(g);
      c[1] = 0.4 * c[1] + 0.6 * boxCy(g);
      target[0] = 0.4 * target[0] + 0.6 * Math.log(boxWidth(g));
      target[1] = 0.4 * target[1] + 0.6 * Math.log(boxHeight(g));
    }
    const dt = (now - this.previous) * 0.001;
    if (this.previous < 0 || dt <= 0 || dt > 0.25 || !this.raw || !this.points) {
      this.center[0] = c[0];
      this.center[1] = c[1];
      this.logs[0] = target[0];
      this.logs[1] = target[1];
    } else {
      if (flow) {
        const z = clamp(
          0.5 * (Math.log(boxWidth(flow) / Math.max(1, boxWidth(this.raw))) + Math.log(boxHeight(flow) / Math.max(1, boxHeight(this.raw)))),
          -0.13,
          0.13,
        );
        this.center[0] = boxCx(flow) + (this.center[0] - boxCx(this.raw)) * Math.exp(z);
        this.center[1] = boxCy(flow) + (this.center[1] - boxCy(this.raw)) * Math.exp(z);
        this.logs[0] += 0.8 * z;
        this.logs[1] += 0.8 * z;
      } else {
        const dx = new Float32Array(5);
        const dy = new Float32Array(5);
        for (let i = 0; i < 5; i++) {
          dx[i] = p[3 * i] - this.points[3 * i];
          dy[i] = p[3 * i + 1] - this.points[3 * i + 1];
        }
        const mx = medianOf(dx, 5);
        const my = medianOf(dy, 5);
        let n = 0;
        for (let i = 0; i < 5; i++) {
          if (Math.hypot(dx[i] - mx, dy[i] - my) < 0.055 * boxSpan(b)) {
            dx[n] = dx[i];
            dy[n++] = dy[i];
          }
        }
        if (n >= 3 && Math.hypot(mx, my) < 0.55 * boxSpan(b)) {
          this.center[0] += medianOf(dx, n);
          this.center[1] += medianOf(dy, n);
        }
      }
      for (let k = 0; k < 2; k++) {
        this.center[k] += -Math.expm1(-dt / 0.105) * clamp(c[k] - this.center[k], -0.18 * s[k], 0.18 * s[k]);
        this.logs[k] += -Math.expm1(-dt / 0.19) * clamp(target[k] - this.logs[k], -0.2, 0.2);
      }
    }
    this.previous = now;
    this.raw = new Float32Array(b);
    this.points = new Float32Array(p);
    return clipBox(makeBox(this.center[0], this.center[1], Math.exp(this.logs[0]), Math.exp(this.logs[1])), w, h);
  }
}

class HumanPointMotion {
  private shown: Float32Array | null = null;
  private previous = -1;

  update(input: Detection, flow: Float32Array | null, now: number): Detection {
    const p = input.keypoints;
    const dt = (now - this.previous) / 1000;
    this.previous = now;
    if (!this.shown || dt <= 0 || dt > 0.24) {
      this.shown = new Float32Array(p);
      return input;
    }
    const size = Math.max(8, boxSpan(input.box));
    const xs = new Float32Array(5);
    const ys = new Float32Array(5);
    if (flow) {
      for (let i = 0; i < 5; i++) {
        xs[i] = flow[3 * i];
        ys[i] = flow[3 * i + 1];
      }
      const dx = medianOf(xs, 5);
      const dy = medianOf(ys, 5);
      if (Math.hypot(dx, dy) < 0.4 * size) {
        for (let i = 0; i < 15; i += 3) {
          const x = flow[i] - dx;
          const y = flow[i + 1] - dy;
          const k = Math.min(1, (0.027 * size) / Math.max(1e-5, Math.hypot(x, y)));
          this.shown[i] += dx + k * x;
          this.shown[i + 1] += dy + k * y;
        }
      }
    }
    for (let k = 0; k < 5; k++) {
      xs[k] = p[k * 3] - this.shown[k * 3];
      ys[k] = p[k * 3 + 1] - this.shown[k * 3 + 1];
    }
    const dx = medianOf(xs, 5);
    const dy = medianOf(ys, 5);
    const travel = clamp((Math.hypot(dx, dy) / size - 0.005) / 0.038, 0, 1);
    const common = -Math.expm1(-dt / (0.095 - 0.073 * travel));
    for (let i = 0; i < 15; i += 3) {
      const x = p[i] - this.shown[i] - dx;
      const y = p[i + 1] - this.shown[i + 1] - dy;
      const move = clamp((Math.hypot(x, y) / size - 0.009) / 0.055, 0, 1);
      const k = -Math.expm1(-dt / (0.095 - 0.056 * move));
      this.shown[i] += common * dx + k * x;
      this.shown[i + 1] += common * dy + k * y;
      this.shown[i + 2] = p[i + 2];
    }
    return { classId: input.classId, score: input.score, box: input.box, keypoints: new Float32Array(this.shown) };
  }
}

/** Exact `FivePointLayout.forStickers(Detection)` */
function fivePointToStickerLayout(face: Detection): Detection {
  const out = new Float32Array(66);
  const p = face.keypoints;
  const left = p[0] <= p[3] ? 0 : 1;
  const right = 1 - left;
  const dx = p[right * 3] - p[left * 3];
  const dy = p[right * 3 + 1] - p[left * 3 + 1];
  const eyes = Math.hypot(dx, dy);
  const w = face.box[2] - face.box[0];
  const h = face.box[3] - face.box[1];
  const ux = eyes > 1 ? dx / eyes : 1;
  const uy = eyes > 1 ? dy / eyes : 0;
  const radius = Math.min(w * 0.21, Math.max(eyes * 0.25, w * 0.11));

  const setPt = (k: number, x: number, y: number, score: number) => {
    out[3 * k] = x;
    out[3 * k + 1] = y;
    out[3 * k + 2] = score;
  };
  const copyPt = (from: number, to: number) => {
    out[3 * to] = p[3 * from];
    out[3 * to + 1] = p[3 * from + 1];
    out[3 * to + 2] = p[3 * from + 2];
  };
  const setEye = (eye: number, slot: number, isRight: boolean) => {
    const i = eye * 3;
    const x = p[i];
    const y = p[i + 1];
    const conf = p[i + 2];
    const side = isRight ? -1 : 1;
    setPt(slot, x + side * radius * ux, y + side * radius * uy, conf);
    setPt(slot + 1, x - side * radius * ux, y - side * radius * uy, conf);
    setPt(slot + 2, x + radius * 0.72 * uy, y - radius * 0.72 * ux, conf);
    setPt(slot + 3, x - radius * 0.72 * uy, y + radius * 0.72 * ux, conf);
  };

  setEye(left, 0, false);
  setEye(right, 4, true);
  copyPt(left, 20);
  copyPt(right, 21);
  copyPt(2, 8);
  const mouthLeft = p[9] <= p[12] ? 3 : 4;
  copyPt(mouthLeft, 13);
  copyPt(7 - mouthLeft, 14);
  const mx = (p[9] + p[12]) * 0.5;
  const my = (p[10] + p[13]) * 0.5;
  const mouthConf = Math.min(p[11], p[14]);
  setPt(15, mx, my, mouthConf);
  setPt(16, mx, my, mouthConf);
  const chinX = (p[0] + p[3] + 2 * mx) * 0.25 - uy * h * 0.17;
  const chinY = my + ux * h * 0.17;
  setPt(17, chinX, chinY, mouthConf);
  const cheekY = (p[1] + p[4] + 2 * my) * 0.25;
  setPt(18, face.box[0] + w * 0.12, cheekY, p[left * 3 + 2]);
  setPt(19, face.box[2] - w * 0.12, cheekY, p[right * 3 + 2]);

  return { classId: face.classId, score: face.score, box: face.box, keypoints: out };
}

// ---------------------------------------------------------------------------
// Complexion & FringeGuard (`Complexion.java` + `FringeGuard.java`)
// ---------------------------------------------------------------------------

interface ComplexionGeometry {
  x: number;
  y: number;
  dx: number;
  dy: number;
  height: number;
}

interface ComplexionSample {
  box: Float32Array;
  color: number;
  geometry: ComplexionGeometry;
  fringe: number[] | null;
}

const COMPLEXION_PROBES: readonly [number, number][] = [
  [-0.6, 0.36],
  [-0.48, 0.41],
  [-0.7, 0.52],
  [-0.58, 0.64],
  [0.6, 0.36],
  [0.48, 0.41],
  [0.7, 0.52],
  [0.58, 0.64],
  [0, 0.89],
];

function complexionGeometry(d: Detection): ComplexionGeometry | null {
  const p = d.keypoints;
  if (p.length < 54 || p[2] < 0.4 || p[5] < 0.4 || p[14] < 0.4 || p[17] < 0.4 || p[53] < 0.4) return null;
  const x1 = (p[0] + p[3]) * 0.5;
  const y1 = (p[1] + p[4]) * 0.5;
  const x2 = (p[12] + p[15]) * 0.5;
  const y2 = (p[13] + p[16]) * 0.5;
  const cx = (x1 + x2) * 0.5;
  const cy = (y1 + y2) * 0.5;
  let dx = x2 - x1;
  let dy = y2 - y1;
  if (dx < 0) {
    dx = -dx;
    dy = -dy;
  }
  const norm = dx * dx + dy * dy;
  if (norm < 144 || Math.abs(dy) > 1.5 * dx) return null;
  const h = ((p[52] - cy) * dx - (p[51] - cx) * dy) / norm;
  const centering = ((p[51] - cx) * dx + (p[52] - cy) * dy) / norm;
  if (h < 0.6 || h > 2.1 || Math.abs(centering) > 0.5) return null;
  return { x: cx, y: cy, dx, dy, height: h };
}

function readRgbaPixel(rgba: Uint8ClampedArray, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= w || y >= h) return 0;
  const idx = (y * w + x) * 4;
  return (0xff000000 | (rgba[idx] << 16) | (rgba[idx + 1] << 8) | rgba[idx + 2]) >>> 0;
}

function sampleComplexion(rgba: Uint8ClampedArray, w: number, h: number, d: Detection): number {
  const g = complexionGeometry(d);
  if (!g) return 0;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (const [pu, pv] of COMPLEXION_PROBES) {
    const fy = pv * g.height;
    const x = Math.round(g.x + g.dx * pu - g.dy * fy);
    const y = Math.round(g.y + g.dy * pu + g.dx * fy);
    if (x <= d.box[0] || x >= d.box[2] || y <= d.box[1] || y >= d.box[3]) continue;
    const color = readRgbaPixel(rgba, w, h, x, y);
    if (color === 0) continue;
    const r = (color >>> 16) & 255;
    const gr = (color >>> 8) & 255;
    const b = color & 255;
    const mx = Math.max(r, gr, b);
    const mn = Math.min(r, gr, b);
    if (mx < 46 || mx - mn > 125) continue;
    rs.push(r);
    gs.push(gr);
    bs.push(b);
  }
  if (rs.length < 3) return 0;
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  return (0xff000000 | (rs[mid] << 16) | (gs[mid] << 8) | bs[mid]) >>> 0;
}

function smoothComplexion(oldColor: number, nextColor: number): number {
  if (oldColor === 0 || nextColor === 0) return nextColor;
  const ch = (shift: number) =>
    Math.floor((((oldColor >>> shift) & 255) + 2 * ((nextColor >>> shift) & 255) + 1) / 3) << shift;
  return (0xff000000 | ch(16) | ch(8) | ch(0)) >>> 0;
}

function matchComplexionSample(box: Float32Array, samples: ComplexionSample[]): ComplexionSample | null {
  let match: ComplexionSample | null = null;
  for (const s of samples) {
    if (boxIou(box, s.box) > 0.53) {
      if (match !== null) return null;
      match = s;
    }
  }
  return match;
}

function estimateFringe(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  g: ComplexionGeometry | null,
  base: number,
): number[] | null {
  if (!g || base === 0) return null;
  const COLUMNS = 29;
  const LEFT = -1.08;
  const RIGHT = 1.08;
  const TOP = -1.1;
  const STEP = 0.048;
  const raw = new Float32Array(COLUMNS);
  const outline = new Array<number>(COLUMNS);
  const baseR = (base >>> 16) & 255;
  const baseG = (base >>> 8) & 255;
  const baseB = base & 255;

  for (let i = 0; i < COLUMNS; i++) {
    const x = LEFT + ((RIGHT - LEFT) * i) / (COLUMNS - 1);
    const limit = Math.abs(x) < 0.29 ? 0.6 : -0.09;
    let visible = 0;
    let hair = 0;
    let started = false;
    let topSkin = TOP;
    for (let y = TOP; y <= limit; y += STEP) {
      const u = x * 0.88;
      const v = y * g.height * 0.74;
      const px = Math.round(g.x + g.dx * u - g.dy * v);
      const py = Math.round(g.y + g.dy * u + g.dx * v);
      const c = readRgbaPixel(rgba, w, h, px, py);
      if (c === 0 && !started) continue;
      started = true;
      let isSkin = false;
      if (c !== 0) {
        const dr = ((c >>> 16) & 255) - baseR;
        const dg = ((c >>> 8) & 255) - baseG;
        const db = (c & 255) - baseB;
        const sum = dr + dg + db;
        isSkin = Math.abs(dr - dg) < 35 && Math.abs(dg - db) < 35 && sum > -178 && sum < 195;
      }
      if (isSkin) {
        if (visible === 0) topSkin = y;
        if (++visible >= 2) break;
      } else {
        visible = 0;
        hair++;
      }
    }
    raw[i] = hair >= 3 ? (visible >= 2 ? topSkin : limit) : TOP;
  }

  let occluded = false;
  for (let i = 0; i < COLUMNS; i++) {
    const a = raw[Math.max(0, i - 1)];
    const b = raw[i];
    const c = raw[Math.min(COLUMNS - 1, i + 1)];
    const med = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    outline[i] = med;
    if (med > TOP + 0.12) occluded = true;
  }
  return occluded ? outline : null;
}

// ---------------------------------------------------------------------------
// Multi-face Track Manager (`EdgeTracks.java` + Hungarian assignment)
// ---------------------------------------------------------------------------

interface TrackState {
  id: number;
  born: number;
  face: Detection;
  flowBox: Float32Array | null;
  flowPoints: Float32Array | null;
  human: boolean;
  motion: HumanPointMotion | null;
  last: number;
  global: number;
  local: number;
  until: number;
  hits: number;
  evidence: number;
  confirmed: boolean;
  display: EdgeDisplayBox | null;
}

function observeTrack(t: TrackState, row: NetworkRow, now: number): void {
  const other = row.face;
  const p = new Float32Array(t.face.keypoints);
  const q = other.keypoints;
  const size = Math.max(8, boxSpan(t.face.box));
  for (let i = 0; i < 15; i += 3) {
    const delta = Math.hypot(q[i] - p[i], q[i + 1] - p[i + 1]);
    const gain = clamp(0.31 + (3.2 * delta) / size, 0.31, now - t.last > 210 ? 0.65 : 0.86);
    p[i] += gain * (q[i] - p[i]);
    p[i + 1] += gain * (q[i + 1] - p[i + 1]);
  }
  t.face = { classId: 0, score: other.score, box: mixArray(t.face.box, other.box, 0.62), keypoints: p };
  t.last = now;
  t.until = now + 510;
  if (row.owner < 0) t.global = now;
  t.evidence = 0.55 * t.evidence + 0.45 * row.presence;
  t.hits++;
  if (t.hits >= (t.evidence >= 2.4 ? 2 : 4)) t.confirmed = true;
}

function trackCost(t: TrackState, r: NetworkRow): number {
  const ov = boxIou(t.face.box, r.face.box);
  if (ov <= 0.17 || (r.owner >= 0 && t.id !== r.owner)) return 50;
  let d = 0;
  const a = t.face.keypoints;
  const b = r.face.keypoints;
  for (let i = 0; i < 15; i += 3) d += Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1]);
  d /= 5 * Math.max(8, Math.hypot(boxWidth(t.face.box), boxHeight(t.face.box)));
  return d < 0.39 ? 1 - ov + 1.2 * d : 50;
}

function hungarianAssign(cost: number[][], n: number): Int32Array {
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j] = 1;
      const row = p[j];
      let next = 0;
      let delta = Infinity;
      for (let k = 1; k <= n; k++) {
        if (!used[k]) {
          const x = cost[row - 1][k - 1] - u[row] - v[k];
          if (x < minv[k]) {
            minv[k] = x;
            way[k] = j;
          }
          if (minv[k] < delta) {
            delta = minv[k];
            next = k;
          }
        }
      }
      for (let k = 0; k <= n; k++) {
        if (used[k]) {
          u[p[k]] += delta;
          v[k] -= delta;
        } else {
          minv[k] -= delta;
        }
      }
      j = next;
    } while (p[j] !== 0);
    do {
      const k = way[j];
      p[j] = p[k];
      j = k;
    } while (j !== 0);
  }
  return p;
}

const FLOW_GRID: readonly [number, number][] = [
  [0.23, 0.3],
  [0.5, 0.22],
  [0.77, 0.3],
  [0.23, 0.54],
  [0.77, 0.54],
  [0.4, 0.72],
  [0.6, 0.72],
];

// ---------------------------------------------------------------------------
// Main Tracker Class (`KigFaceTracker` + `EdgeFrameEngine` + `EdgeNetworks`)
// ---------------------------------------------------------------------------

export class KigFaceTracker {
  private yunetSession: ort.InferenceSession;
  private localSession: ort.InferenceSession;
  private searchSession: ort.InferenceSession;
  private readonly humanThreshold: number;
  private readonly lips = new EdgeLipContour();
  private readonly patch96 = new Float32Array(96 * 96);

  private states: TrackState[] = [];
  private nextTrackId = 1;
  private prevPyr: GrayPyramid | null = null;
  private width = 0;
  private height = 0;
  private scaleIndex = 0;
  private tileIndex = 0;
  private lastFull = -100000;
  private lastTile = -100000;
  private lastRescue = -100000;
  private lastFrame = -1;
  private lastColor = -1;
  private colors: ComplexionSample[] = [];
  private grayBuf = new Uint8Array(0);
  private smallGrayBuf = new Uint8Array(0);
  private lastDomainLogit = -10;
  private closed = false;

  private static readonly SCALES = [320, 576, 448];

  private constructor(
    yunet: ort.InferenceSession,
    local: ort.InferenceSession,
    search: ort.InferenceSession,
    humanThreshold: number,
  ) {
    this.yunetSession = yunet;
    this.localSession = local;
    this.searchSession = search;
    this.humanThreshold = humanThreshold;
  }

  static async create(
    buffers: KigFaceModelBuffers,
    wasmPaths?: string,
  ): Promise<KigFaceTracker> {
    ort.env.wasm.numThreads = 1;
    if (wasmPaths) {
      ort.env.wasm.wasmPaths = wasmPaths;
    }
    const opts: ort.InferenceSession.SessionOptions = {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    };
    const [yunet, local, search] = await Promise.all([
      ort.InferenceSession.create(buffers.yunet, opts),
      ort.InferenceSession.create(buffers.landmarks, opts),
      ort.InferenceSession.create(buffers.poseSearch, opts),
    ]);
    return new KigFaceTracker(yunet, local, search, buffers.humanLogitThreshold);
  }

  reset(): void {
    this.states = [];
    this.nextTrackId = 1;
    this.prevPyr = null;
    this.scaleIndex = 0;
    this.tileIndex = 0;
    this.lastFull = -100000;
    this.lastTile = -100000;
    this.lastRescue = -100000;
    this.lastFrame = -1;
    this.lastColor = -1;
    this.colors = [];
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.reset();
    await Promise.allSettled([
      this.yunetSession.release(),
      this.localSession.release(),
      this.searchSession.release(),
    ]);
  }

  private knownHuman(b: Float32Array): boolean {
    return this.states.some((t) => t.human && boxIou(t.face.box, b) > 0.4);
  }

  private nextTile(w: number, h: number): { x: number; y: number; width: number; height: number } {
    const side = Math.max(1, Math.round(0.73 * Math.min(w, h)));
    const nx = 1 + Math.ceil((w - side) / (0.72 * side));
    const ny = 1 + Math.ceil((h - side) / (0.72 * side));
    const idx = this.tileIndex++ % (nx * ny);
    return {
      x: Math.round(((idx % nx) * (w - side)) / Math.max(1, nx - 1)),
      y: Math.round((Math.floor(idx / nx) * (h - side)) / Math.max(1, ny - 1)),
      width: side,
      height: side,
    };
  }

  private advanceFlow(currPyr: GrayPyramid, w: number, h: number): void {
    for (const t of this.states) {
      t.flowBox = null;
      t.flowPoints = null;
    }
    if (this.states.length === 0 || !this.prevPyr) return;
    const smallW = currPyr.levels[0].w;
    const smallH = currPyr.levels[0].h;
    const sx = smallW / w;
    const sy = smallH / h;

    for (const t of this.states) {
      const b = t.face.box;
      const p = t.face.keypoints;
      const bw = boxWidth(b);
      const bh = boxHeight(b);
      const src: { x: number; y: number }[] = [];
      const dst: { x: number; y: number }[] = [];
      const valid: boolean[] = [];

      const pts: [number, number][] = [];
      for (let i = 0; i < 15; i += 3) pts.push([p[i] * sx, p[i + 1] * sy]);
      for (const [gx, gy] of FLOW_GRID) pts.push([(b[0] + gx * bw) * sx, (b[1] + gy * bh) * sy]);

      for (let k = 0; k < pts.length; k++) {
        const [ox, oy] = pts[k];
        const fwd = trackPointPyrLK(this.prevPyr, currPyr, ox, oy);
        let ok = false;
        if (fwd.ok && fwd.err < 32) {
          const bwd = trackPointPyrLK(currPyr, this.prevPyr, fwd.x, fwd.y);
          if (bwd.ok && Math.hypot(bwd.x - ox, bwd.y - oy) < 1.4) {
            ok = true;
          }
        }
        src.push({ x: ox / sx, y: oy / sy });
        dst.push({ x: fwd.x / sx, y: fwd.y / sy });
        valid.push(ok);
      }

      const dxs = new Float32Array(12);
      const dys = new Float32Array(12);
      let n = 0;
      for (let k = 0; k < 12; k++) {
        if (valid[k]) {
          dxs[n] = dst[k].x - src[k].x;
          dys[n++] = dst[k].y - src[k].y;
        }
      }
      if (n < 4) continue;
      const mx = medianOf(dxs, n);
      const my = medianOf(dys, n);
      const sp = boxSpan(b);
      if (Math.hypot(mx, my) > 0.38 * sp) continue;
      const gate = Math.max(3, 0.045 * sp);
      const inSrc: { x: number; y: number }[] = [];
      const inDst: { x: number; y: number }[] = [];
      n = 0;
      for (let k = 0; k < 12; k++) {
        if (valid[k] && Math.hypot(dst[k].x - src[k].x - mx, dst[k].y - src[k].y - my) <= gate) {
          inSrc.push(src[k]);
          inDst.push(dst[k]);
          dxs[n] = dst[k].x - src[k].x;
          dys[n++] = dst[k].y - src[k].y;
        }
      }
      if (n < 4) continue;

      let a = [1, 0, medianOf(dxs, n), 0, 1, medianOf(dys, n)];
      let hasRot = false;
      if (n >= 5) {
        const fit = estimateSimilarity2D(inSrc, inDst, gate * 0.65);
        if (fit) {
          const sc = Math.hypot(fit[0], fit[3]);
          if (sc >= 0.89 && sc <= 1.13 && Math.abs(Math.atan2(fit[3], fit[0])) < 0.28) {
            a = fit;
            hasRot = true;
          }
        }
      }

      const nextPts = new Float32Array(p);
      const sc = Math.hypot(a[0], a[3]);
      const bx = boxCx(b);
      const by = boxCy(b);
      t.flowBox = makeBox(a[0] * bx + a[1] * by + a[2], a[3] * bx + a[4] * by + a[5], bw * sc, bh * sc);
      for (let k = 0; k < 5; k++) {
        const i = 3 * k;
        let tx = a[0] * p[i] + a[1] * p[i + 1] + a[2];
        let ty = a[3] * p[i] + a[4] * p[i + 1] + a[5];
        if (hasRot && valid[k] && Math.hypot(dst[k].x - tx, dst[k].y - ty) < gate) {
          tx += 0.65 * (dst[k].x - tx);
          ty += 0.65 * (dst[k].y - ty);
        }
        nextPts[i] = tx;
        nextPts[i + 1] = ty;
      }
      t.flowPoints = new Float32Array(15);
      for (let i = 0; i < 15; i++) t.flowPoints[i] = nextPts[i] - p[i];
      t.face = { classId: 0, score: t.face.score, box: t.flowBox, keypoints: nextPts };
    }
  }

  private async runYunetRegion(
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    rect: { x: number; y: number; width: number; height: number },
  ): Promise<{ box: Float32Array; points: Float32Array; confidence: number }[]> {
    const INPUT = 320;
    const scale = INPUT / Math.max(rect.width, rect.height);
    const sw = Math.max(1, Math.round(rect.width * scale));
    const sh = Math.max(1, Math.round(rect.height * scale));
    const padW = sw + ((32 - (sw % 32)) % 32);
    const padH = sh + ((32 - (sh % 32)) % 32);
    const bgr = extractYunetBgrCrop(rgba, w, h, rect.x, rect.y, rect.width, rect.height, sw, sh, padW, padH);
    const tensor = new ort.Tensor('uint8', bgr, [1, padH, padW, 3]);
    const outputs = await this.yunetSession.run({ bgr: tensor });
    const decoded = decodeYunetHeads(outputs, padH, padW);

    const found: { box: Float32Array; points: Float32Array; confidence: number }[] = [];
    for (const row of decoded) {
      const x = rect.x + row[0] / scale;
      const y = rect.y + row[1] / scale;
      const r = x + row[2] / scale;
      const b = y + row[3] / scale;
      if (
        (rect.x > 0 && x < rect.x + 2) ||
        (rect.y > 0 && y < rect.y + 2) ||
        (rect.x + rect.width < w && r > rect.x + rect.width - 2) ||
        (rect.y + rect.height < h && b > rect.y + rect.height - 2)
      ) {
        continue;
      }
      const box = new Float32Array([Math.max(0, x), Math.max(0, y), Math.min(w, r), Math.min(h, b)]);
      if (Math.min(boxWidth(box), boxHeight(box)) < 8) continue;
      const landmarks = new Float32Array(15);
      for (let j = 0; j < 5; j++) {
        landmarks[3 * j] = rect.x + row[4 + 2 * j] / scale;
        landmarks[3 * j + 1] = rect.y + row[5 + 2 * j] / scale;
        landmarks[3 * j + 2] = 1;
      }
      found.push({ box, points: landmarks, confidence: row[14] });
    }
    return found;
  }

  private async runLocal(
    gray: Uint8Array,
    w: number,
    h: number,
    b: Float32Array,
    confidence: number,
    owner: number,
    aspect: number,
  ): Promise<NetworkRow> {
    const step = (1.42 * Math.max(8, boxSpan(b))) / 96;
    const sy = step * aspect;
    const ox = boxCx(b) - 48 * step;
    const oy = boxCy(b) - 48 * sy;
    sampleGrayPatchFloat(gray, w, h, step, sy, ox, oy, 96, 96, this.patch96);
    const tensor = new ort.Tensor('float32', this.patch96, [1, 1, 96, 96]);
    const res = await this.localSession.run({ gray: tensor });
    const maps = res.maps.data as Float32Array;
    const presence = (res.presence.data as Float32Array)[0];
    this.lastDomainLogit = (res.human_logit.data as Float32Array)[0];

    const p = new Float32Array(15);
    for (let k = 0; k < 5; k++) {
      let peak = 0;
      const base = k * 576;
      for (let i = 1; i < 576; i++) {
        if (maps[base + i] > maps[base + peak]) peak = i;
      }
      const dx = clamp(maps[(5 + 2 * k) * 576 + peak], -2, 2);
      const dy = clamp(maps[(6 + 2 * k) * 576 + peak], -2, 2);
      p[3 * k] = ((peak % 24) + dx) * 4 * step + ox;
      p[3 * k + 1] = (Math.floor(peak / 24) + dy) * 4 * sy + oy;
      p[3 * k + 2] = 1;
    }
    return {
      face: { classId: 0, score: confidence, box: b, keypoints: p },
      presence,
      owner,
      human: false,
    };
  }

  private async runForeshortened(
    gray: Uint8Array,
    w: number,
    h: number,
    box: Float32Array,
    score: number,
    owner: number,
    raw: NetworkRow,
  ): Promise<NetworkRow> {
    if (boxHeight(box) >= 0.94 * boxWidth(box)) return raw;
    const warped = await this.runLocal(gray, w, h, box, score, owner, clamp(boxHeight(box) / boxWidth(box), 0.48, 0.94));
    if (warped.presence < raw.presence - 2) return raw;
    return {
      face: {
        classId: 0,
        score,
        box,
        keypoints: mixArray(raw.face.keypoints, warped.face.keypoints, 0.82),
      },
      presence: Math.max(raw.presence, warped.presence),
      owner,
      human: false,
    };
  }

  private async runPrimary(
    gray: Uint8Array,
    w: number,
    h: number,
    box: Float32Array,
    score: number,
    nativePoints: Float32Array,
    previousHuman: boolean,
  ): Promise<NetworkRow> {
    const raw = await this.runLocal(gray, w, h, box, score, -1, 1);
    if (this.lastDomainLogit > this.humanThreshold || (previousHuman && this.lastDomainLogit > -0.6)) {
      return {
        face: { classId: 0, score, box, keypoints: nativePoints },
        presence: 4,
        owner: -1,
        human: true,
      };
    }
    return this.runForeshortened(gray, w, h, box, score, -1, raw);
  }

  private async runCorrect(
    gray: Uint8Array,
    w: number,
    h: number,
    box: Float32Array,
    score: number,
    owner: number,
  ): Promise<NetworkRow> {
    const raw = await this.runLocal(gray, w, h, box, score, owner, 1);
    return this.runForeshortened(gray, w, h, box, score, owner, raw);
  }

  private async runVerify(
    gray: Uint8Array,
    w: number,
    h: number,
    b: Float32Array,
    score: number,
    owner: number,
  ): Promise<NetworkRow | null> {
    let best: NetworkRow | null = null;
    let bounds: Float32Array | null = null;
    const passes = owner < 0 ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      const test = pass === 0 ? b : makeBox(boxCx(b), boxCy(b), 0.83 * boxWidth(b), 0.64 * boxHeight(b));
      const q = await this.runCorrect(gray, w, h, test, score, owner);
      if (q.presence < 0.75 || (best && best.presence >= q.presence)) continue;
      const g = faceBoxFromKeypoints(q.face.keypoints);
      if (
        !g ||
        boxWidth(g) < 0.43 * boxWidth(b) ||
        boxHeight(g) < 0.28 * boxHeight(b) ||
        boxWidth(g) > 1.65 * boxWidth(b) ||
        boxHeight(g) > 1.55 * boxHeight(b)
      ) {
        continue;
      }
      best = q;
      bounds = clipBox(mixArray(test, g, 0.88), w, h);
    }
    if (!best || !bounds || Math.min(boxWidth(bounds), boxHeight(bounds)) < 10) return null;
    const finalRow = await this.runCorrect(gray, w, h, bounds, score, owner);
    if (
      !faceBoxFromKeypoints(finalRow.face.keypoints) ||
      finalRow.presence < 0.65 ||
      Math.max(finalRow.presence, best.presence) < 1.6
    ) {
      return null;
    }
    const gaps = new Float32Array(5);
    for (let k = 0; k < 5; k++) {
      gaps[k] = Math.hypot(
        finalRow.face.keypoints[3 * k] - best.face.keypoints[3 * k],
        finalRow.face.keypoints[3 * k + 1] - best.face.keypoints[3 * k + 1],
      );
    }
    if (medianOf(gaps, 5) > 0.14 * boxSpan(b)) return null;
    return {
      face: {
        classId: 0,
        score,
        box: bounds,
        keypoints: mixArray(finalRow.face.keypoints, best.face.keypoints, 0.2),
      },
      presence: 0.5 * (best.presence + finalRow.presence),
      owner,
      human: false,
    };
  }

  private async runPoseSearch(gray: Uint8Array, w: number, h: number, side: number): Promise<Detection[]> {
    const scale = side / Math.max(w, h);
    const sw = Math.max(1, Math.round(w * scale));
    const sh = Math.max(1, Math.round(h * scale));
    const padW = sw + ((32 - (sw % 32)) % 32);
    const padH = sh + ((32 - (sh % 32)) % 32);

    const small = new Uint8Array(sw * sh);
    resizeGrayBilinear(gray, w, h, sw, sh, small);
    const input = new Float32Array(padW * padH);
    const inv255 = 1 / 255;
    for (let y = 0; y < sh; y++) {
      const sr = y * sw;
      const dr = y * padW;
      for (let x = 0; x < sw; x++) {
        input[dr + x] = small[sr + x] * inv255;
      }
    }

    const tensor = new ort.Tensor('float32', input, [1, 1, padH, padW]);
    const res = await this.searchSession.run({ gray: tensor });
    const v = res.heads.data as Float32Array;
    const cols = padW >> 3;
    const rows = padH >> 3;
    const n = cols * rows;
    const result: Detection[] = [];

    for (let i = 0; i < n; i++) {
      if (v[i] < -0.847298) continue;
      const px = i % cols;
      const py = Math.floor(i / cols);
      let isPeak = true;
      for (let y = Math.max(0, py - 1); y <= Math.min(rows - 1, py + 1) && isPeak; y++) {
        for (let j = Math.max(0, px - 1); j <= Math.min(cols - 1, px + 1); j++) {
          if (v[y * cols + j] > v[i]) {
            isPeak = false;
            break;
          }
        }
      }
      if (!isPeak) continue;
      const cx = ((px + clamp(v[n + i], 0, 1)) * 8) / scale;
      const cy = ((py + clamp(v[2 * n + i], 0, 1)) * 8) / scale;
      const bw = (Math.exp(clamp(v[3 * n + i], -2, 2)) * 32) / scale;
      const bh = (Math.exp(clamp(v[4 * n + i], -2, 2)) * 32) / scale;
      const b = clipBox(makeBox(cx, cy, bw, bh), w, h);
      if (cx <= w && cy <= h && Math.min(boxWidth(b), boxHeight(b)) >= 12) {
        result.push({
          classId: 0,
          score: 1 / (1 + Math.exp(-v[i])),
          box: b,
          keypoints: new Float32Array(0),
        });
      }
    }
    result.sort((a, b) => b.score - a.score);
    return result.slice(0, 8);
  }

  /**
   * Analyze one upright RGBA frame (`width × height`) and return tracked faces + optional skin/fringe surface.
   * For single-photo testing, pass `singleFrameMode = true` to immediately confirm detections on frame 1.
   */
  async analyze(
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    nowMs: number,
    sampleSurface: boolean,
    singleFrameMode = false,
  ): Promise<TrackerFrameResult> {
    if (this.closed) {
      return { faces: [], measured: false, width: w, height: h, inferenceMs: 0 };
    }
    const t0 = performance.now();

    if (
      this.width !== w ||
      this.height !== h ||
      (!singleFrameMode && (nowMs < this.lastFrame || (this.lastFrame >= 0 && nowMs - this.lastFrame > 420)))
    ) {
      this.reset();
      this.width = w;
      this.height = h;
    }
    this.lastFrame = nowMs;

    if (this.grayBuf.length !== w * h) {
      this.grayBuf = new Uint8Array(w * h);
    }
    rgbaToGray(rgba, w, h, this.grayBuf);

    // Build 400px pyramid and advance LK flow
    const maxDim = Math.max(w, h);
    const smallW = Math.max(1, Math.round((400 * w) / maxDim));
    const smallH = Math.max(1, Math.round((400 * h) / maxDim));
    if (this.smallGrayBuf.length !== smallW * smallH) {
      this.smallGrayBuf = new Uint8Array(smallW * smallH);
    }
    resizeGrayBilinear(this.grayBuf, w, h, smallW, smallH, this.smallGrayBuf);
    const currPyr = buildPyramid(new Uint8Array(this.smallGrayBuf), smallW, smallH);
    if (!singleFrameMode) {
      this.advanceFlow(currPyr, w, h);
    }
    this.prevPyr = currPyr;

    const active = this.states.some((t) => t.confirmed);
    let region: { x: number; y: number; width: number; height: number } | null = null;
    if (singleFrameMode || nowMs - this.lastFull >= (active ? 120 : 95)) {
      region = { x: 0, y: 0, width: w, height: h };
      this.lastFull = nowMs;
    } else if (nowMs - this.lastTile >= (active ? 115 : 85)) {
      region = this.nextTile(w, h);
      this.lastTile = nowMs;
    }

    const rows: NetworkRow[] = [];
    if (region) {
      const accepted: Float32Array[] = [];
      const found = await this.runYunetRegion(rgba, w, h, region);
      found.sort((a, b) => b.confidence - a.confidence);
      for (const f of found) {
        if (accepted.some((old) => boxIou(old, f.box) >= 0.35)) continue;
        accepted.push(f.box);
        const row = await this.runPrimary(
          this.grayBuf,
          w,
          h,
          f.box,
          f.confidence,
          f.points,
          this.knownHuman(f.box),
        );
        if (row.presence >= 0) rows.push(row);
      }
    }

    const rescue = singleFrameMode || nowMs - this.lastRescue >= 140;
    if (rescue) {
      this.lastRescue = nowMs;
      const side = KigFaceTracker.SCALES[this.scaleIndex++ % KigFaceTracker.SCALES.length];
      const seeds = await this.runPoseSearch(this.grayBuf, w, h, side);
      for (const seed of seeds) {
        if (
          this.knownHuman(seed.box) ||
          rows.some((r) => r.presence >= 3.5 && boxIou(seed.box, r.face.box) > 0.48)
        ) {
          continue;
        }
        const verified = await this.runVerify(this.grayBuf, w, h, seed.box, seed.score, -1);
        if (verified) rows.push(verified);
      }
    }

    if (!singleFrameMode) {
      for (const t of this.states) {
        if (
          t.human ||
          !t.confirmed ||
          nowMs - t.global > 800 ||
          nowMs - t.local < 120 ||
          nowMs - t.last < 80 ||
          rows.some((r) => boxIou(t.face.box, r.face.box) > 0.32)
        ) {
          continue;
        }
        t.local = nowMs;
        const row = await this.runVerify(this.grayBuf, w, h, t.face.box, t.face.score, t.id);
        if (row && row.presence >= 2.2) rows.push(row);
      }
    }

    rows.sort((a, b) => {
      const ao = a.owner >= 0 ? 1 : 0;
      const bo = b.owner >= 0 ? 1 : 0;
      if (ao !== bo) return ao - bo;
      if (b.presence !== a.presence) return b.presence - a.presence;
      return b.face.score - a.face.score;
    });

    const kept: NetworkRow[] = [];
    for (const r of rows) {
      if (kept.every((other) => boxIou(other.face.box, r.face.box) < 0.36)) {
        if (!r.human) this.lips.refine(rgba, w, h, r);
        kept.push(r);
      }
    }

    // Track association & update (`EdgeTracks.update`)
    const n = Math.max(kept.length, this.states.length);
    const taken = new Uint8Array(kept.length);
    if (kept.length > 0 && this.states.length > 0) {
      const costs: number[][] = Array.from({ length: n }, (_, i) =>
        Array.from({ length: n }, (_, j) =>
          i < this.states.length && j < kept.length ? trackCost(this.states[i], kept[j]) : 50,
        ),
      );
      const matches = hungarianAssign(costs, n);
      for (let j = 0; j < kept.length; j++) {
        const i = matches[j + 1] - 1;
        if (i >= 0 && i < this.states.length && costs[i][j] < 5) {
          observeTrack(this.states[i], kept[j], nowMs);
          taken[j] = 1;
        }
      }
    }
    for (let j = 0; j < kept.length; j++) {
      const r = kept[j];
      if (!taken[j] && r.owner < 0 && this.states.every((t) => boxIou(t.face.box, r.face.box) <= 0.31)) {
        const st: TrackState = {
          id: this.nextTrackId++,
          born: nowMs,
          face: r.face,
          flowBox: null,
          flowPoints: null,
          human: r.human,
          motion: null,
          last: nowMs,
          global: nowMs,
          local: -100000,
          until: nowMs + 510,
          hits: 1,
          evidence: r.presence,
          confirmed: singleFrameMode,
          display: null,
        };
        this.states.push(st);
      }
    }
    this.states = this.states.filter(
      (t) => nowMs - t.last < (t.confirmed && t.flowBox ? 670 : 340),
    );
    for (const t of this.states) {
      for (const r of kept) {
        if (r.owner < 0 && boxIou(t.face.box, r.face.box) > 0.48) {
          t.human = r.human;
          break;
        }
      }
    }

    const ordered = [...this.states].sort((a, b) =>
      b.hits !== a.hits ? b.hits - a.hits : b.face.score - a.face.score,
    );
    const shown: TrackState[] = [];
    const stickerDetections: { id: number; det: Detection; alpha: number; human: boolean }[] = [];

    for (const t of ordered) {
      if (nowMs > t.last && !t.flowBox) {
        t.until = Math.min(t.until, Math.max(t.last + 180, nowMs + 110));
      }
      if (
        !t.confirmed ||
        nowMs >= t.until ||
        (!singleFrameMode && nowMs - t.born < 80) ||
        shown.some((s) => boxIou(s.face.box, t.face.box) > 0.46)
      ) {
        t.display = null;
        continue;
      }
      shown.push(t);
      if (!t.display) t.display = new EdgeDisplayBox();
      const dispBox = t.display.update(t.face, t.flowBox, nowMs, w, h);
      if (!t.motion) t.motion = new HumanPointMotion();
      const smoothed = t.motion.update(t.face, t.flowPoints, nowMs);
      const sticker = fivePointToStickerLayout(smoothed);
      const alpha = singleFrameMode
        ? 1
        : Math.min(1, Math.min((t.until - nowMs) / 120, Math.max(0.35, (nowMs - t.born) / 120)));
      stickerDetections.push({
        id: t.id,
        det: { classId: 0, score: sticker.score, box: dispBox, keypoints: sticker.keypoints },
        alpha,
        human: t.human,
      });
    }

    // Optional skin complexion & forehead fringe guard sampling (`StickerPipeline.java:104-130`)
    if (!sampleSurface || stickerDetections.length === 0 || (!singleFrameMode && nowMs - this.lastColor > 240)) {
      this.colors = [];
    }
    if (
      sampleSurface &&
      stickerDetections.length > 0 &&
      (singleFrameMode || this.lastColor < 0 || nowMs - this.lastColor >= 100)
    ) {
      const sampled: ComplexionSample[] = [];
      for (const item of stickerDetections) {
        const d = item.det;
        const prev = matchComplexionSample(d.box, this.colors);
        const color = smoothComplexion(prev?.color ?? 0, sampleComplexion(rgba, w, h, d));
        const geom = complexionGeometry(d);
        if (color !== 0 && geom) {
          sampled.push({
            box: new Float32Array(d.box),
            color,
            geometry: geom,
            fringe: estimateFringe(rgba, w, h, geom, color),
          });
        }
      }
      this.colors = sampled;
      this.lastColor = nowMs;
    }

    // Emit final TrackedFace snapshots (`KigFaceTracker.Frame`)
    const pt = (k: Float32Array, slot: number): TrackedPoint => ({
      x: k[slot * 3],
      y: k[slot * 3 + 1],
      confidence: k[slot * 3 + 2],
    });

    const faces: TrackedFace[] = stickerDetections.slice(0, 12).map((item) => {
      const b = item.det.box;
      const k = item.det.keypoints;
      const match = sampleSurface ? matchComplexionSample(b, this.colors) : null;
      return {
        id: item.id,
        left: b[0],
        top: b[1],
        right: b[2],
        bottom: b[3],
        score: clamp(item.det.score, 0, 1),
        opacity: clamp(item.alpha, 0, 1),
        human: item.human,
        leftEye: pt(k, 20),
        rightEye: pt(k, 21),
        nose: pt(k, 8),
        leftMouth: pt(k, 13),
        rightMouth: pt(k, 14),
        surface: match
          ? {
              color: match.color,
              x: match.geometry.x,
              y: match.geometry.y,
              dx: match.geometry.dx,
              dy: match.geometry.dy,
              height: match.geometry.height,
              fringe: match.fringe,
            }
          : null,
      };
    });

    return {
      faces,
      measured: region !== null || rescue || kept.length > 0,
      width: w,
      height: h,
      inferenceMs: performance.now() - t0,
    };
  }
}
