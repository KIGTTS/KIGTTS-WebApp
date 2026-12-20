/**
 * Native KIGTTS 1.0.2 bidirectional Personal Card Export / Import / Parse codecs:
 *  - ProfileArchive.kt     (.mhtml multipart/related with X-KIGTTS-Profile: 1)
 *  - ProfilePngPayload.kt  (PNG ancillary `kiGT` chunk + IEEE CRC32)
 *  - ProfileGrayCode.kt    (4-level Reed-Solomon GF(256) 0x11D `KIGCARD1` barcode + zlib)
 *  - ProfileLongCardRestore.kt (lossless kiGT or recompressed JPEG/PNG GrayCode + crop restore)
 *  - ProfileLongImage.kt   (840px long-card PNG export with GrayCode + optional kiGT source)
 */

import { unzlibSync, zlibSync } from 'fflate';
import QRCode from 'qrcode';
import type {
  ContactLink,
  PersonalProfile,
  ProfileDividerStyle,
  ProfileQrStyle,
  ProfileTile,
  ProfileTileKind,
} from '../types/app';
import { getMediaBlob, getMediaObjectUrl, saveMediaBlob } from './db';
import { AVATAR_FRAMES } from '../data/presets';
import { translateUi } from '../i18n/i18n';

// ---------------------------------------------------------------------------
// 1. IEEE CRC-32 (exact match to java.util.zip.CRC32)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// 2. GF(256) (0x11D = ZXing QR_CODE_FIELD_256) Reed-Solomon Encoder & Decoder
// ---------------------------------------------------------------------------
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfInv(a: number): number {
  if (a === 0) throw new Error('GF(256) divide by zero');
  return GF_EXP[255 - GF_LOG[a]];
}

const RS_GEN_CACHE = new Map<number, Uint8Array>();

function rsGenerator(degree: number): Uint8Array {
  const hit = RS_GEN_CACHE.get(degree);
  if (hit) return hit;
  // Matches ZXing ReedSolomonEncoder with GenericGF.QR_CODE_FIELD_256 (generatorBase = 0):
  // g(x) = prod_{i=0..degree-1} (x - alpha^i)
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  RS_GEN_CACHE.set(degree, poly);
  return poly;
}

/** In-place RS encode matching ZXing ReedSolomonEncoder.encode(toEncode, ecBytes). */
export function rsEncode(buf: Uint8Array, ecBytes: number): void {
  const dataBytes = buf.length - ecBytes;
  const gen = rsGenerator(ecBytes);
  const rem = new Uint8Array(ecBytes);
  for (let i = 0; i < dataBytes; i++) {
    const factor = buf[i] ^ rem[0];
    for (let j = 0; j < ecBytes - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecBytes - 1] = gfMul(gen[ecBytes], factor);
  }
  for (let i = 0; i < ecBytes; i++) {
    buf[dataBytes + i] = rem[i];
  }
}

/** Polynomial eval at x (coeffs[0] is highest degree, matching ZXing GenericGFPoly). */
function gfPolyEvalDesc(coeffs: Uint8Array, x: number): number {
  let acc = 0;
  for (let i = 0; i < coeffs.length; i++) {
    acc = gfMul(acc, x) ^ coeffs[i];
  }
  return acc;
}

/** Polynomial eval at x (coeffs[0] is constant term, ascending degree). */
function gfPolyEvalAsc(coeffs: number[], x: number): number {
  let acc = 0;
  let pow = 1;
  for (let i = 0; i < coeffs.length; i++) {
    acc ^= gfMul(coeffs[i], pow);
    pow = gfMul(pow, x);
  }
  return acc;
}

/**
 * In-place RS decode matching ZXing ReedSolomonDecoder (GenericGF.QR_CODE_FIELD_256,
 * generatorBase = 0). Returns true on success.
 */
export function rsDecode(received: Uint8Array, ecBytes: number): boolean {
  const syndromes = new Array<number>(ecBytes);
  let noError = true;
  for (let i = 0; i < ecBytes; i++) {
    const evalVal = gfPolyEvalDesc(received, GF_EXP[i]);
    syndromes[i] = evalVal;
    if (evalVal !== 0) noError = false;
  }
  if (noError) return true;

  // Berlekamp-Massey algorithm (ascending degree polynomials: sigma[0] = 1)
  let sigma = [1];
  let prevSigma = [1];
  let L = 0;
  let m = 1;
  let b = 1;

  for (let n = 0; n < ecBytes; n++) {
    let d = syndromes[n];
    for (let i = 1; i <= L; i++) {
      if (i < sigma.length) {
        d ^= gfMul(sigma[i], syndromes[n - i]);
      }
    }
    if (d === 0) {
      m++;
    } else {
      const t = sigma.slice();
      const coef = gfMul(d, gfInv(b));
      while (sigma.length < prevSigma.length + m) sigma.push(0);
      for (let i = 0; i < prevSigma.length; i++) {
        sigma[i + m] ^= gfMul(coef, prevSigma[i]);
      }
      if (2 * L <= n) {
        L = n + 1 - L;
        prevSigma = t;
        b = d;
        m = 1;
      } else {
        m++;
      }
    }
  }

  // Trim trailing zeros in sigma
  while (sigma.length > 1 && sigma[sigma.length - 1] === 0) sigma.pop();
  const numErrors = sigma.length - 1;
  if (numErrors === 0 || numErrors * 2 > ecBytes) return false;

  // Compute error evaluator polynomial omega = (S(x) * sigma(x)) mod x^ecBytes
  const omega = new Array<number>(ecBytes).fill(0);
  for (let i = 0; i < ecBytes; i++) {
    for (let j = 0; j < sigma.length && i + j < ecBytes; j++) {
      omega[i + j] ^= gfMul(syndromes[i], sigma[j]);
    }
  }

  // Chien search: find roots X_k^{-1} of sigma(x) -> error positions
  const errorLocations: number[] = [];
  const xInvList: number[] = [];
  for (let i = 1; i < 256 && errorLocations.length < numErrors; i++) {
    if (gfPolyEvalAsc(sigma, i) === 0) {
      const xInv = i;
      const xVal = gfInv(xInv);
      const posFromEnd = GF_LOG[xVal];
      const pos = received.length - 1 - posFromEnd;
      if (pos < 0 || pos >= received.length) return false;
      errorLocations.push(pos);
      xInvList.push(xInv);
    }
  }
  if (errorLocations.length !== numErrors) return false;

  // Formal derivative of sigma in GF(2^m): sigma'(x) has only odd terms shifted down by 1
  const sigmaDeriv = new Array<number>(Math.max(1, sigma.length - 1)).fill(0);
  for (let i = 1; i < sigma.length; i += 2) {
    sigmaDeriv[i - 1] = sigma[i];
  }

  // Forney algorithm (generatorBase = 0 => magnitude = X_k * omega(X_k^{-1}) / sigma'(X_k^{-1}))
  for (let i = 0; i < numErrors; i++) {
    const xInv = xInvList[i];
    const xVal = gfInv(xInv);
    const num = gfMul(xVal, gfPolyEvalAsc(omega, xInv));
    const den = gfPolyEvalAsc(sigmaDeriv, xInv);
    if (den === 0) return false;
    received[errorLocations[i]] ^= gfMul(num, gfInv(den));
  }

  // Final syndrome verification
  for (let i = 0; i < ecBytes; i++) {
    if (gfPolyEvalDesc(received, GF_EXP[i]) !== 0) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 3. ProfileGrayCode.kt (`KIGCARD1` 4-level barcode) Encoder & Decoder
// ---------------------------------------------------------------------------
export const GRAY_WIDTH = 840;
export const GRAY_CELL = 4;
export const GRAY_MARGIN = 32;
const GRAY_LEGACY_LOGO_FOOTER = 76;
const GRAY_LEFT = 36;
const GRAY_COLUMNS = 192;
const GRAY_ROW_BYTES = GRAY_COLUMNS / 4; // 48
const GRAY_DATA_ROWS = 4;
const GRAY_BLOCK_DATA = 152;
const GRAY_BLOCK_TOTAL = GRAY_DATA_ROWS * GRAY_ROW_BYTES; // 192
const GRAY_DATA_LIMIT = 48 * 1024;
const GRAY_PLAIN_LIMIT = 256 * 1024;
const GRAY_MAGIC = new TextEncoder().encode('KIGCARD1');
const GRAY_RULER = [0, 3, 1, 3, 0, 2, 2, 1, 3, 0, 1, 2, 0, 3, 2, 1];

function bytesToCells(block: Uint8Array, startByte: number): Uint8Array {
  const cells = new Uint8Array(GRAY_COLUMNS);
  for (let col = 0; col < GRAY_COLUMNS; col++) {
    cells[col] = (block[startByte + (col >> 2)] >> (6 - (col & 3) * 2)) & 3;
  }
  return cells;
}

export interface GrayCodeGrid {
  rows: Uint8Array[];
  height: number;
}

export function encodeProfileGrayCode(json: string): GrayCodeGrid {
  const plain = new TextEncoder().encode(json);
  if (plain.length > GRAY_PLAIN_LIMIT) throw new Error(translateUi('error.profile_too_large', undefined, '名片资料过多，无法生成还原码'));
  const data = zlibSync(plain);
  if (data.length < 1 || data.length > GRAY_DATA_LIMIT) throw new Error(translateUi('error.profile_too_large', undefined, '名片资料过多，无法生成还原码'));

  const checksum = crc32(data);
  const header = new Uint8Array(GRAY_ROW_BYTES);
  header.set(GRAY_MAGIC, 0);
  const view = new DataView(header.buffer);
  view.setUint32(8, data.length, false);
  view.setUint32(12, checksum, false);
  rsEncode(header, GRAY_ROW_BYTES - 32);

  const rows: Uint8Array[] = [];
  const rulerRow = new Uint8Array(GRAY_COLUMNS);
  for (let i = 0; i < GRAY_COLUMNS; i++) rulerRow[i] = GRAY_RULER[i % GRAY_RULER.length];
  rows.push(rulerRow);
  rows.push(bytesToCells(header, 0));

  for (let start = 0; start < data.length; start += GRAY_BLOCK_DATA) {
    const block = new Uint8Array(GRAY_BLOCK_TOTAL);
    const len = Math.min(GRAY_BLOCK_DATA, data.length - start);
    block.set(data.subarray(start, start + len), 0);
    rsEncode(block, GRAY_BLOCK_TOTAL - GRAY_BLOCK_DATA);
    for (let r = 0; r < GRAY_DATA_ROWS; r++) {
      rows.push(bytesToCells(block, r * GRAY_ROW_BYTES));
    }
  }
  return { rows, height: rows.length * GRAY_CELL };
}

export function drawProfileGrayCode(
  ctx: CanvasRenderingContext2D,
  grid: GrayCodeGrid,
  bottomY: number,
  accentHex: string,
): void {
  const clean = accentHex.replace('#', '');
  const ar = parseInt(clean.slice(0, 2) || '03', 16);
  const ag = parseInt(clean.slice(2, 4) || '83', 16);
  const ab = parseInt(clean.slice(4, 6) || '87', 16);
  const palette = [18, 91, 163, 244].map((neutral) => {
    const r = Math.round(neutral * 0.78 + ar * 0.22);
    const g = Math.round(neutral * 0.78 + ag * 0.22);
    const b = Math.round(neutral * 0.78 + ab * 0.22);
    return `rgb(${r},${g},${b})`;
  });

  for (let row = 0; row < grid.rows.length; row++) {
    const values = grid.rows[row];
    const y = bottomY - (row + 1) * GRAY_CELL;
    for (let x = 0; x < GRAY_WIDTH; x += GRAY_CELL) {
      const col = Math.floor((x - GRAY_LEFT) / GRAY_CELL);
      const wrapped = ((col % GRAY_COLUMNS) + GRAY_COLUMNS) % GRAY_COLUMNS;
      ctx.fillStyle = palette[values[wrapped]];
      ctx.fillRect(x, y, GRAY_CELL, GRAY_CELL);
    }
  }
}

export function decodeProfileGrayCode(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width < 420 || width > 4096 || height < width / 2 || height > 40000) return null;

  const luminanceAt = (x: number, y: number): number => {
    const off = (y * width + x) * 4;
    return Math.floor((pixels[off] * 3 + pixels[off + 1] * 6 + pixels[off + 2]) / 10);
  };

  for (const margin of [0, GRAY_LEGACY_LOGO_FOOTER, GRAY_MARGIN]) {
    const scale = width / GRAY_WIDTH;
    const footer = Math.round(margin * scale);
    const rowHeight = GRAY_CELL * scale;

    const sampleRow = (shift: number, rowIdx: number): number[] | null => {
      const y = height - footer - Math.round((rowIdx + 0.5) * rowHeight) + shift;
      if (y < 0 || y >= height) return null;
      const out = new Array<number>(GRAY_COLUMNS);
      for (let x = 0; x < GRAY_COLUMNS; x++) {
        const colX = Math.max(0, Math.min(width - 1, Math.floor((GRAY_LEFT + (x + 0.5) * GRAY_CELL) * scale)));
        out[x] = luminanceAt(colX, y);
      }
      return out;
    };

    const calibrateLevels = (values: number[]): number[] | null => {
      const sums = [0, 0, 0, 0];
      const counts = [0, 0, 0, 0];
      for (let i = 0; i < values.length; i++) {
        const lv = GRAY_RULER[i % GRAY_RULER.length];
        sums[lv] += values[i];
        counts[lv]++;
      }
      const levels = sums.map((s, i) => Math.round(s / Math.max(1, counts[i])));
      for (let i = 0; i < 3; i++) {
        if (levels[i + 1] - levels[i] < 29) return null;
      }
      let outliers = 0;
      for (let i = 0; i < values.length; i++) {
        if (Math.abs(values[i] - levels[GRAY_RULER[i % GRAY_RULER.length]]) > 21) outliers++;
      }
      if (outliers > 24) return null;
      return levels;
    };

    const decodeRowBytes = (shift: number, rowIdx: number, levels: number[]): Uint8Array | null => {
      const samples = sampleRow(shift, rowIdx);
      if (!samples) return null;
      const bytes = new Uint8Array(GRAY_ROW_BYTES);
      for (let i = 0; i < GRAY_ROW_BYTES; i++) {
        let value = 0;
        for (let j = 0; j < 4; j++) {
          const s = samples[i * 4 + j];
          let bestLv = 0;
          let bestDist = Math.abs(levels[0] - s);
          for (let lv = 1; lv < 4; lv++) {
            const d = Math.abs(levels[lv] - s);
            if (d < bestDist) {
              bestDist = d;
              bestLv = lv;
            }
          }
          value = (value << 2) | bestLv;
        }
        bytes[i] = value;
      }
      return bytes;
    };

    let foundHeader: { shift: number; levels: number[]; size: number; crc: number } | null = null;
    for (const shift of [0, -1, 1, -2, 2]) {
      const rulerSamples = sampleRow(shift, 0);
      if (!rulerSamples) continue;
      const levels = calibrateLevels(rulerSamples);
      if (!levels) continue;
      const headerBytes = decodeRowBytes(shift, 1, levels);
      if (!headerBytes) continue;
      if (!rsDecode(headerBytes, GRAY_ROW_BYTES - 32)) continue;
      let magicOk = true;
      for (let i = 0; i < GRAY_MAGIC.length; i++) {
        if (headerBytes[i] !== GRAY_MAGIC[i]) {
          magicOk = false;
          break;
        }
      }
      if (!magicOk) continue;
      const dv = new DataView(headerBytes.buffer);
      const size = dv.getUint32(8, false);
      const crc = dv.getUint32(12, false);
      if (size >= 1 && size <= GRAY_DATA_LIMIT) {
        foundHeader = { shift, levels, size, crc };
        break;
      }
    }

    if (!foundHeader) continue;

    const blockCount = Math.ceil(foundHeader.size / GRAY_BLOCK_DATA);
    const packed = new Uint8Array(foundHeader.size);
    let ok = true;
    for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
      const block = new Uint8Array(GRAY_BLOCK_TOTAL);
      for (let sub = 0; sub < GRAY_DATA_ROWS; sub++) {
        const rBytes = decodeRowBytes(
          foundHeader.shift,
          2 + blockIdx * GRAY_DATA_ROWS + sub,
          foundHeader.levels,
        );
        if (!rBytes) {
          ok = false;
          break;
        }
        block.set(rBytes, sub * GRAY_ROW_BYTES);
      }
      if (!ok || !rsDecode(block, GRAY_BLOCK_TOTAL - GRAY_BLOCK_DATA)) {
        ok = false;
        break;
      }
      const start = blockIdx * GRAY_BLOCK_DATA;
      const copyLen = Math.min(GRAY_BLOCK_DATA, packed.length - start);
      packed.set(block.subarray(0, copyLen), start);
    }

    if (!ok) continue;
    if (crc32(packed) !== foundHeader.crc) continue;

    try {
      const plain = unzlibSync(packed);
      if (plain.length > GRAY_PLAIN_LIMIT) continue;
      const text = new TextDecoder('utf-8').decode(plain);
      if (text.trim()) return text;
    } catch {
      continue;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. ProfilePngPayload.kt (`kiGT` ancillary PNG chunk)
// ---------------------------------------------------------------------------
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const KIGT_TYPE = new Uint8Array([107, 105, 71, 84]); // "kiGT" = 0x6b694754
const KIGT_INT = 0x6b694754;
const IEND_INT = 0x49454e44;

function isPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return false;
  return true;
}

export function embedPngKiGT(pngBytes: Uint8Array, payload: Uint8Array): Uint8Array {
  if (!isPngSignature(pngBytes)) throw new Error(translateUi('error.png_invalid', undefined, '无效的 PNG 数据'));
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let iendOffset = -1;
  while (pos + 12 <= pngBytes.length) {
    const len = view.getUint32(pos, false);
    const type = view.getUint32(pos + 4, false);
    if (type === IEND_INT) {
      iendOffset = pos;
      break;
    }
    pos += 12 + len;
  }
  if (iendOffset < 0) throw new Error(translateUi('error.png_no_iend', undefined, 'PNG 缺少 IEND 块'));

  const chunk = new Uint8Array(12 + payload.length);
  const cView = new DataView(chunk.buffer);
  cView.setUint32(0, payload.length, false);
  chunk.set(KIGT_TYPE, 4);
  chunk.set(payload, 8);
  const cVal = crc32(chunk.subarray(4, 8 + payload.length));
  cView.setUint32(8 + payload.length, cVal, false);

  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(pngBytes.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

export function extractPngKiGT(pngBytes: Uint8Array): Uint8Array | null {
  if (!isPngSignature(pngBytes)) return null;
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let chunks = 0;
  while (pos + 12 <= pngBytes.length && chunks++ < 65536) {
    const len = view.getUint32(pos, false);
    const type = view.getUint32(pos + 4, false);
    if (pos + 12 + len > pngBytes.length) return null;
    if (type === IEND_INT) return null;
    if (type === KIGT_INT) {
      if (len < 1) return null;
      const expectedCrc = view.getUint32(pos + 8 + len, false);
      const actualCrc = crc32(pngBytes.subarray(pos + 4, pos + 8 + len));
      if (expectedCrc !== actualCrc) return null;
      return pngBytes.slice(pos + 8, pos + 8 + len);
    }
    pos += 12 + len;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 5. ProfileArchive.kt (.mhtml multipart/related) Encoder & Parser
// ---------------------------------------------------------------------------
const MHTML_ORIGIN = 'https://kigtts.invalid/';
const MHTML_MARKER = 'X-KIGTTS-Profile: 1';
const MHTML_JSON_MIME = 'application/vnd.kigtts.profile+json';

function bytesToBase64Mime(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64 = btoa(bin);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function blobToJpegBytes(blob: Blob, maxDim = 1280, quality = 0.88): Promise<Uint8Array> {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const jpegBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
  if (!jpegBlob) throw new Error(translateUi('error.jpeg_encode', undefined, 'JPEG 编码失败'));
  return new Uint8Array(await jpegBlob.arrayBuffer());
}

function toNativePublicProfileJson(profile: PersonalProfile, avatarBase64?: string) {
  return {
    nickname: profile.nickname || translateUi('profile.my_card', undefined, '我的名片'),
    bio: profile.bio || '',
    avatar: avatarBase64 || '',
    avatarFrame: profile.avatarFrame || 'circle',
    contacts: profile.contacts.slice(0, 8).map((c) => ({
      label: c.label,
      value: c.value,
      ...(c.qrContent ? { qrContent: c.qrContent } : {}),
    })),
    tags: profile.tags.slice(0, 12),
    tiles: profile.tiles.slice(0, 24).map((t) => ({
      id: t.id,
      kind: t.kind,
      title: t.title || '',
      text: t.kind === 'QR' || t.kind === 'LINK' ? t.text || t.contact || '' : t.text || '',
      contact: t.contact || '',
      columns: t.columns,
      rows: t.rows,
      image: '',
      ...(t.social ? { social: { label: t.social.label, value: t.social.value, qrContent: t.social.qrContent } } : {}),
      ...(t.kind === 'QR' ? { qrStyle: t.qrStyle || 'THEME', qrKeepLight: Boolean(t.qrKeepLight) } : {}),
      ...(t.kind === 'DIVIDER' ? { dividerStyle: t.dividerStyle || 'LINE' } : {}),
      ...(t.kind !== 'TITLE' && t.kind !== 'DIVIDER' && typeof t.columnHint === 'number'
        ? { columnHint: t.columnHint }
        : {}),
      ...(t.kind !== 'TITLE' && t.kind !== 'DIVIDER' && typeof t.rowHint === 'number'
        ? { rowHint: t.rowHint }
        : {}),
    })),
    identityId: profile.id,
    coverButtonsBaked: false,
    coverIsBackground: true,
  };
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildStandaloneProfileHtml(profile: PersonalProfile): string {
  const tagsHtml = profile.tags.map((tg) => `<span class="tag">${escapeHtml(tg)}</span>`).join('');
  const contactsHtml = profile.contacts
    .map((c) => `<div class="row"><strong>${escapeHtml(c.label)}</strong><span>${escapeHtml(c.value)}</span></div>`)
    .join('');
  const tilesHtml = profile.tiles
    .map((t) => {
      if (t.kind === 'TITLE') return `<h2>${escapeHtml(t.title)}</h2>`;
      if (t.kind === 'DIVIDER') return `<hr/>`;
      return `<div class="tile"><strong>${escapeHtml(t.title || t.kind)}</strong><p>${escapeHtml(t.text || t.contact || '')}</p></div>`;
    })
    .join('');
  const fallbackTitle = translateUi('profile.my_card', undefined, '我的名片');
  const htmlLang = document.documentElement.lang || 'zh-CN';
  return `<!doctype html><html lang="${escapeHtml(htmlLang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(profile.nickname || fallbackTitle)}</title><style>body{font-family:system-ui,sans-serif;max-width:560px;margin:24px auto;padding:0 16px;background:#f6fafa;color:#2a3435}.hero{position:relative;border-radius:24px;overflow:hidden;aspect-ratio:16/9;background:#245e63;color:#fff;display:flex;flex-direction:column;justify-content:flex-end;padding:20px;box-sizing:border-box}.hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.85}.hero>*:not(img){position:relative;z-index:1;margin:2px 0}.tags{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.tag{padding:6px 12px;border-radius:999px;background:#cce8e9;color:#3d5657;font-size:13px}.tile,.row{background:#e1eaea;border-radius:20px;padding:14px 16px;margin:10px 0}.row{display:flex;justify-content:space-between;gap:12px}</style></head><body><div class="hero"><img src="${MHTML_ORIGIN}cover.jpg" alt=""/><h1>${escapeHtml(profile.nickname || fallbackTitle)}</h1><p>${escapeHtml(profile.bio || '')}</p></div><div class="tags">${tagsHtml}</div>${contactsHtml}${tilesHtml}</body></html>`;
}

async function renderCoverJpegBytes(profile: PersonalProfile): Promise<Uint8Array> {
  const w = 840;
  const h = Math.round((w * 9) / 16);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = profile.backgroundColor || '#245E63';
  ctx.fillRect(0, 0, w, h);

  if (!profile.useSolidBackground) {
    const bgSrc = profile.backgroundId
      ? await getMediaObjectUrl(profile.backgroundId)
      : './assets/profile/default-bg.webp';
    if (bgSrc) {
      await new Promise<void>((res) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const scale = Math.max(w / img.width, h / img.height);
          const dw = img.width * scale;
          const dh = img.height * scale;
          ctx.drawImage(img, (w - dw) / 2, h - dh, dw, dh);
          res();
        };
        img.onerror = () => res();
        img.src = bgSrc;
      });
    }
  }
  const jpegBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.88));
  if (!jpegBlob) throw new Error(translateUi('error.cover_generate', undefined, '无法生成名片封面'));
  return new Uint8Array(await jpegBlob.arrayBuffer());
}

/** Generate an Android KIGTTS 1.0.2 byte-compatible `profile.mhtml` archive. */
export async function buildProfileMhtmlBytes(profile: PersonalProfile): Promise<Uint8Array> {
  let avatarBase64 = '';
  if (profile.avatarId) {
    const avBlob = await getMediaBlob(profile.avatarId);
    if (avBlob) {
      const avJpeg = await blobToJpegBytes(avBlob, 128, 0.86);
      avatarBase64 = bytesToBase64Mime(avJpeg).replace(/\r\n/g, '');
    }
  }

  const coverJpeg = await renderCoverJpegBytes(profile);
  const imageIndex: Record<string, string> = {};
  const tileParts: { name: string; bytes: Uint8Array }[] = [];

  for (let i = 0; i < Math.min(profile.tiles.length, 24); i++) {
    const t = profile.tiles[i];
    if (t.kind === 'IMAGE' && t.imageId) {
      const b = await getMediaBlob(t.imageId);
      if (b) {
        const jpg = await blobToJpegBytes(b, 1440, 0.86);
        const name = `tile-${i}.jpg`;
        imageIndex[name] = t.id;
        tileParts.push({ name, bytes: jpg });
      }
    }
  }

  const metadata = {
    profile: toNativePublicProfileJson(profile, avatarBase64),
    images: imageIndex,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(metadata));
  const htmlBytes = new TextEncoder().encode(buildStandaloneProfileHtml(profile));
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().toLowerCase()
      : '00000000-0000-4000-8000-000000000000'.replace(/0/g, () =>
          Math.floor(Math.random() * 16).toString(16),
        );
  const boundary = `kigtts-${uuid}`;

  const parts: string[] = [
    `MIME-Version: 1.0\r\n${MHTML_MARKER}\r\nContent-Type: multipart/related; type="text/html"; boundary="${boundary}"\r\n\r\n`,
  ];

  const appendPart = (mime: string, name: string, data: Uint8Array) => {
    parts.push(
      `--${boundary}\r\nContent-Type: ${mime}\r\nContent-Location: ${MHTML_ORIGIN}${name}\r\nContent-Transfer-Encoding: base64\r\n\r\n${bytesToBase64Mime(data)}\r\n`,
    );
  };

  appendPart('text/html; charset=UTF-8', 'profile.html', htmlBytes);
  appendPart(MHTML_JSON_MIME, 'profile.json', jsonBytes);
  appendPart('image/jpeg', 'cover.jpg', coverJpeg);
  for (const tp of tileParts) {
    appendPart('image/jpeg', tp.name, tp.bytes);
  }
  parts.push(`--${boundary}--\r\n`);
  return new TextEncoder().encode(parts.join(''));
}

async function normalizeSnapshotToProfile(
  rawProfile: Record<string, unknown>,
  coverBlob?: Blob | null,
  avatarBlob?: Blob | null,
  tileBlobs?: Record<string, Blob>,
): Promise<PersonalProfile> {
  const validFrames = new Set(AVATAR_FRAMES.map((f) => f.id));
  let avatarId: string | null = null;
  if (avatarBlob) {
    const rec = await saveMediaBlob(avatarBlob, 'IMAGE', 'avatar.jpg');
    avatarId = rec.id;
  } else if (typeof rawProfile.avatar === 'string' && rawProfile.avatar.length >= 16) {
    try {
      const avBytes = base64ToBytes(rawProfile.avatar);
      const rec = await saveMediaBlob(
        new Blob([avBytes.slice().buffer as ArrayBuffer], { type: 'image/jpeg' }),
        'IMAGE',
        'avatar.jpg',
      );
      avatarId = rec.id;
    } catch {
      // ignore invalid avatar base64
    }
  }

  let backgroundId: string | null = null;
  if (coverBlob) {
    const rec = await saveMediaBlob(coverBlob, 'IMAGE', 'cover.jpg');
    backgroundId = rec.id;
  }

  const rawContacts = Array.isArray(rawProfile.contacts) ? rawProfile.contacts : [];
  const contacts: ContactLink[] = rawContacts
    .slice(0, 8)
    .map((c: unknown, idx: number) => {
      const obj = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `c_${Date.now()}_${idx}`,
        label: String(obj.label ?? '').slice(0, 24),
        value: String(obj.value ?? '').slice(0, 2048),
        qrContent: typeof obj.qrContent === 'string' && obj.qrContent ? obj.qrContent : undefined,
      };
    })
    .filter((c) => c.value.trim().length > 0);

  const rawTags = Array.isArray(rawProfile.tags) ? rawProfile.tags : [];
  const tags = Array.from(
    new Set(
      rawTags
        .slice(0, 12)
        .map((x) => (typeof x === 'string' ? x.trim().slice(0, 20) : ''))
        .filter(Boolean),
    ),
  );

  const validKinds = new Set<ProfileTileKind>([
    'TEXT',
    'STATUS',
    'CONTACT',
    'LINK',
    'TITLE',
    'IMAGE',
    'QR',
    'DIVIDER',
  ]);
  const rawTiles = Array.isArray(rawProfile.tiles) ? rawProfile.tiles : [];
  const tiles: ProfileTile[] = [];

  for (let i = 0; i < Math.min(rawTiles.length, 24); i++) {
    const item = rawTiles[i];
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const kind = validKinds.has(o.kind as ProfileTileKind) ? (o.kind as ProfileTileKind) : 'TEXT';
    const id = typeof o.id === 'string' && o.id ? o.id : `tile_${Date.now()}_${i}`;
    let imageId: string | undefined;
    if (kind === 'IMAGE' && tileBlobs && tileBlobs[id]) {
      const rec = await saveMediaBlob(tileBlobs[id], 'IMAGE', `${id}.jpg`);
      imageId = rec.id;
    }
    const maxR = kind === 'QR' ? 4 : 3;
    const socialObj = o.social && typeof o.social === 'object' ? (o.social as Record<string, unknown>) : null;
    tiles.push({
      id,
      kind,
      title: String(o.title ?? '').slice(0, 40),
      text: String(o.text ?? '').slice(0, 2048),
      contact: String(o.contact ?? (kind === 'LINK' || kind === 'QR' ? o.text ?? '' : '')).slice(0, 2048),
      columns: Math.max(1, Math.min(4, Number(o.columns) || 2)),
      rows: Math.max(1, Math.min(maxR, Number(o.rows) || 1)),
      imageId,
      social: socialObj
        ? {
            id: `soc_${id}`,
            label: String(socialObj.label ?? ''),
            value: String(socialObj.value ?? ''),
            qrContent: typeof socialObj.qrContent === 'string' ? socialObj.qrContent : undefined,
          }
        : undefined,
      qrStyle: (['THEME', 'INK', 'DOTS'].includes(String(o.qrStyle))
        ? String(o.qrStyle)
        : 'THEME') as ProfileQrStyle,
      qrKeepLight: Boolean(o.qrKeepLight),
      dividerStyle: (['LINE', 'WAVE'].includes(String(o.dividerStyle))
        ? String(o.dividerStyle)
        : 'LINE') as ProfileDividerStyle,
      columnHint:
        typeof o.columnHint === 'number' && o.columnHint >= 0 && o.columnHint <= 3
          ? Math.floor(o.columnHint)
          : null,
      rowHint:
        typeof o.rowHint === 'number' && o.rowHint >= 0 && o.rowHint <= 96
          ? Math.floor(o.rowHint)
          : null,
    });
  }

  const frameStr = String(rawProfile.avatarFrame ?? 'circle');
  return {
    id:
      (typeof rawProfile.identityId === 'string' && rawProfile.identityId) ||
      (typeof rawProfile.id === 'string' && rawProfile.id) ||
      `card_${Date.now()}`,
    nickname: String(rawProfile.nickname ?? '').slice(0, 40),
    bio: String(rawProfile.bio ?? '').slice(0, 240),
    avatarId,
    avatarFrame: validFrames.has(frameStr) ? frameStr : 'circle',
    backgroundId,
    backgroundColor:
      typeof rawProfile.backgroundColor === 'string' ? rawProfile.backgroundColor : '#245E63',
    useSolidBackground: Boolean(rawProfile.useSolidBackground) && !backgroundId,
    tags,
    contacts,
    tiles,
    updatedAt: Date.now(),
  };
}

/** Parse a native KIGTTS 1.0.2 `.mhtml` profile archive (`ProfileArchive.restore`). */
export async function parseProfileMhtmlBytes(bytes: Uint8Array): Promise<PersonalProfile> {
  const text = new TextDecoder('utf-8').decode(bytes);
  if (!text.includes(MHTML_MARKER)) {
    throw new Error(translateUi('error.mhtml_not_kigtts', undefined, '只能导入 KIGTTS 导出的 MHTML 名片'));
  }
  const bMatch = text.match(/boundary="([^"]+)"/);
  if (!bMatch) throw new Error(translateUi('error.mhtml_no_boundary', undefined, '名片归档缺少边界标记'));
  const boundary = bMatch[1];
  const rawParts = text.split(`--${boundary}`);

  let metadata: { profile?: Record<string, unknown>; images?: Record<string, string> } | null = null;
  const imageFiles: Record<string, Blob> = {};

  for (const rawPart of rawParts) {
    const trimmed = rawPart.trim();
    if (!trimmed || trimmed === '--') continue;
    const sepIdx = trimmed.indexOf('\r\n\r\n') >= 0 ? trimmed.indexOf('\r\n\r\n') : trimmed.indexOf('\n\n');
    if (sepIdx < 0) continue;
    const headerBlock = trimmed.slice(0, sepIdx);
    const bodyBlock = trimmed.slice(sepIdx).trim();

    const typeMatch = headerBlock.match(/^Content-Type:\s*(.+)$/im);
    const locMatch = headerBlock.match(/^Content-Location:\s*(.+)$/im);
    const encMatch = headerBlock.match(/^Content-Transfer-Encoding:\s*base64/im);
    if (!encMatch || !typeMatch || !locMatch) continue;

    const mime = typeMatch[1].trim();
    const loc = locMatch[1].trim();
    if (!loc.startsWith(MHTML_ORIGIN)) continue;
    const name = loc.slice(MHTML_ORIGIN.length);

    if (mime === MHTML_JSON_MIME && name === 'profile.json') {
      const jsonBytes = base64ToBytes(bodyBlock);
      metadata = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));
    } else if (mime === 'image/jpeg' && /^(cover|tile-\d+)\.jpg$/.test(name)) {
      const imgBytes = base64ToBytes(bodyBlock);
      imageFiles[name] = new Blob([imgBytes.slice().buffer as ArrayBuffer], { type: 'image/jpeg' });
    }
  }

  if (!metadata?.profile) {
    throw new Error(translateUi('error.mhtml_no_profile', undefined, '名片归档中未找到有效的 profile.json 数据'));
  }

  const tileBlobs: Record<string, Blob> = {};
  if (metadata.images) {
    for (const [partName, tileId] of Object.entries(metadata.images)) {
      if (imageFiles[partName]) {
        tileBlobs[tileId] = imageFiles[partName];
      }
    }
  }

  return normalizeSnapshotToProfile(metadata.profile, imageFiles['cover.jpg'] ?? null, null, tileBlobs);
}

// ---------------------------------------------------------------------------
// 6. Export Long-Card PNG (840px + GrayCode `KIGCARD1` + optional `kiGT` chunk)
// ---------------------------------------------------------------------------
async function cropCanvasRegion(
  source: HTMLCanvasElement,
  rect: [number, number, number, number],
  scale: number,
): Promise<Blob | null> {
  const l = Math.max(0, Math.round(rect[0] * scale));
  const t = Math.max(0, Math.round(rect[1] * scale));
  const r = Math.min(source.width, Math.round(rect[2] * scale));
  const b = Math.min(source.height, Math.round(rect[3] * scale));
  const w = r - l;
  const h = b - t;
  if (w <= 4 || h <= 4) return null;
  const sub = document.createElement('canvas');
  sub.width = w;
  sub.height = h;
  sub.getContext('2d')!.drawImage(source, l, t, w, h, 0, 0, w, h);
  return new Promise<Blob | null>((res) => sub.toBlob(res, 'image/jpeg', 0.88));
}

export async function exportProfileLongPngBytes(
  profile: PersonalProfile,
  embedSource = true,
): Promise<Uint8Array> {
  const W = GRAY_WIDTH; // 840px exact ProfileLongImage.kt width!
  const PAD = GRAY_MARGIN; // 32px
  const INNER = W - PAD * 2; // 776px
  const heroH = Math.round((W * 9) / 16); // 472px
  const styles = getComputedStyle(document.documentElement);
  const bgCol = styles.getPropertyValue('--md-sys-color-background').trim() || '#f6fafa';
  const tileCol = styles.getPropertyValue('--md-sys-color-surface-container-high').trim() || '#e1eaea';
  const tagBg = styles.getPropertyValue('--md-sys-color-secondary-container').trim() || '#cce8e9';
  const tagFg = styles.getPropertyValue('--md-sys-color-on-secondary-container').trim() || '#3d5657';
  const inkCol = styles.getPropertyValue('--md-sys-color-on-surface').trim() || '#2a3435';
  const subCol = styles.getPropertyValue('--md-sys-color-on-surface-variant').trim() || '#566161';
  const priCol = styles.getPropertyValue('--md-sys-color-primary').trim() || '#1a696c';

  // Compute tile heights & crop coordinates in 840px coordinate space
  const coverRect: [number, number, number, number] = [0, 0, W, heroH];
  let cursorY = heroH + 24;

  // Tags block height estimate
  const hasTags = profile.tags.length > 0;
  if (hasTags) cursorY += 54;

  // Tiles block (simplified 2-pass layout matching 4-column board)
  const tileGap = 16;
  const unit = (INNER - tileGap * 3) / 4;
  const tileItems: {
    tile: ProfileTile;
    x: number;
    y: number;
    w: number;
    h: number;
    imgUrl?: string | null;
  }[] = [];

  let rowY = cursorY;
  let colCursor = 0;
  let rowMaxH = 0;
  for (const t of profile.tiles) {
    if (t.kind === 'TITLE' || t.kind === 'DIVIDER') {
      if (colCursor > 0) {
        rowY += rowMaxH + tileGap;
        colCursor = 0;
        rowMaxH = 0;
      }
      tileItems.push({ tile: t, x: PAD, y: rowY, w: INNER, h: 48 });
      rowY += 48 + tileGap;
    } else {
      const cols = Math.max(1, Math.min(4, t.columns));
      const rows = Math.max(1, Math.min(t.kind === 'QR' ? 4 : 3, t.rows));
      if (colCursor + cols > 4) {
        rowY += rowMaxH + tileGap;
        colCursor = 0;
        rowMaxH = 0;
      }
      const x = PAD + colCursor * (unit + tileGap);
      const w = cols * unit + (cols - 1) * tileGap;
      const h = rows * unit + (rows - 1) * tileGap;
      const imgUrl = t.kind === 'IMAGE' && t.imageId ? await getMediaObjectUrl(t.imageId) : null;
      tileItems.push({ tile: t, x, y: rowY, w, h, imgUrl });
      colCursor += cols;
      rowMaxH = Math.max(rowMaxH, h);
    }
  }
  if (colCursor > 0) rowY += rowMaxH + tileGap;

  // Build GrayCode payload with exact native schema (`ProfileLongImage.kt:101-106`)
  const tileCrops = tileItems
    .filter((ti) => ti.tile.kind === 'IMAGE' && ti.imgUrl)
    .map((ti) => ({
      id: ti.tile.id,
      left: Math.round(ti.x),
      top: Math.round(ti.y),
      right: Math.round(ti.x + ti.w),
      bottom: Math.round(ti.y + ti.h),
    }));

  const publicProfile = toNativePublicProfileJson(profile);
  const grayPayload = JSON.stringify({
    profile: publicProfile,
    cover: coverRect,
    tileCrops,
  });
  const grayGrid = encodeProfileGrayCode(grayPayload);
  const wordmarkH = 68;
  const totalH = Math.max(heroH + 160, Math.round(rowY + 24 + wordmarkH + grayGrid.height));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, W, totalH);

  // 1. Hero 16:9 cover
  ctx.save();
  ctx.fillStyle = profile.backgroundColor || '#245E63';
  ctx.fillRect(0, 0, W, heroH);
  if (!profile.useSolidBackground) {
    const bgSrc = profile.backgroundId
      ? await getMediaObjectUrl(profile.backgroundId)
      : './assets/profile/default-bg.webp';
    if (bgSrc) {
      await new Promise<void>((res) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const s = Math.max(W / img.width, heroH / img.height);
          const dw = img.width * s;
          const dh = img.height * s;
          ctx.drawImage(img, (W - dw) / 2, heroH - dh, dw, dh);
          res();
        };
        img.onerror = () => res();
        img.src = bgSrc;
      });
    }
    const grad = ctx.createLinearGradient(0, heroH * 0.45, 0, heroH);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.58)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, heroH);
  }

  // Hero avatar + nickname + bio
  const avSize = 96;
  const avX = PAD;
  const avY = heroH - PAD - avSize;
  ctx.save();
  ctx.beginPath();
  ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = tagBg;
  ctx.fillRect(avX, avY, avSize, avSize);
  if (profile.avatarId) {
    const avSrc = await getMediaObjectUrl(profile.avatarId);
    if (avSrc) {
      await new Promise<void>((res) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          ctx.drawImage(img, avX, avY, avSize, avSize);
          res();
        };
        img.onerror = () => res();
        img.src = avSrc;
      });
    }
  }
  ctx.restore();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(profile.nickname || translateUi('profile.my_card', undefined, '我的名片'), avX + avSize + 22, avY + 46);
  if (profile.bio) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '24px sans-serif';
    ctx.fillText(profile.bio.slice(0, 44), avX + avSize + 22, avY + 82);
  }
  ctx.restore();

  // 2. Tags
  if (hasTags) {
    let tx = PAD;
    const ty = heroH + 20;
    ctx.font = '600 22px sans-serif';
    for (const tg of profile.tags) {
      const tw = ctx.measureText(tg).width + 30;
      if (tx + tw > W - PAD) break;
      ctx.fillStyle = tagBg;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, 38, 19);
      ctx.fill();
      ctx.fillStyle = tagFg;
      ctx.fillText(tg, tx + 15, ty + 26);
      tx += tw + 10;
    }
  }

  // 3. Tiles
  for (const item of tileItems) {
    const { tile, x, y, w, h, imgUrl } = item;
    if (tile.kind === 'TITLE') {
      ctx.fillStyle = inkCol;
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(tile.title, x, y + 32);
    } else if (tile.kind === 'DIVIDER') {
      ctx.strokeStyle = subCol;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(x + w, y + h / 2);
      ctx.stroke();
    } else if (tile.kind === 'IMAGE' && imgUrl) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 28);
      ctx.clip();
      await new Promise<void>((res) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const s = Math.max(w / img.width, h / img.height);
          const dw = img.width * s;
          const dh = img.height * s;
          ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
          res();
        };
        img.onerror = () => res();
        img.src = imgUrl;
      });
      ctx.restore();
    } else if (tile.kind === 'QR') {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 28);
      ctx.fill();
      const qrData = await QRCode.toDataURL(tile.contact || tile.text || profile.nickname || 'KIGTTS', {
        width: Math.round(Math.min(w, h) * 0.72),
        margin: 1,
        color: { dark: tile.qrStyle === 'INK' ? '#111111' : priCol, light: '#FFFFFF' },
      }).catch(() => '');
      if (qrData) {
        await new Promise<void>((res) => {
          const img = new Image();
          img.onload = () => {
            const qSize = Math.min(w, h) - (tile.title ? 48 : 28);
            ctx.drawImage(img, x + (w - qSize) / 2, y + 14, qSize, qSize);
            res();
          };
          img.onerror = () => res();
          img.src = qrData;
        });
      }
      if (tile.title) {
        ctx.fillStyle = inkCol;
        ctx.font = '600 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tile.title, x + w / 2, y + h - 14);
        ctx.textAlign = 'start';
      }
    } else {
      ctx.fillStyle = tileCol;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 28);
      ctx.fill();
      ctx.fillStyle = inkCol;
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText((tile.title || tile.kind).slice(0, 22), x + 22, y + 42);
      ctx.fillStyle = subCol;
      ctx.font = '20px sans-serif';
      ctx.fillText((tile.text || tile.contact || '').slice(0, 32), x + 22, y + 76);
    }
  }

  // 4. Footer Wordmark + Bottom 4-level GrayCode strip (`ProfileGrayCode.kt`)
  ctx.fillStyle = subCol;
  ctx.font = '600 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('KIGTTS', W / 2, totalH - grayGrid.height - 24);
  ctx.textAlign = 'start';
  drawProfileGrayCode(ctx, grayGrid, totalH, priCol);

  const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (!pngBlob) throw new Error(translateUi('error.png_export', undefined, 'PNG 导出失败'));
  const rawPng = new Uint8Array(await pngBlob.arrayBuffer());
  if (!embedSource) return rawPng;

  const mhtmlBytes = await buildProfileMhtmlBytes(profile);
  return embedPngKiGT(rawPng, mhtmlBytes);
}

// ---------------------------------------------------------------------------
// 7. Unified Profile Importer (MHTML / PNG kiGT / GrayCode PNG+JPG / JSON)
// ---------------------------------------------------------------------------
export async function importAnyProfileFile(file: File): Promise<{
  profile: PersonalProfile;
  sourceKind: 'mhtml' | 'png-kigt' | 'graycode' | 'json';
}> {
  const buf = new Uint8Array(await file.arrayBuffer());

  // 1) Direct MHTML archive (`X-KIGTTS-Profile: 1`)
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 512));
  if (headText.includes(MHTML_MARKER) || file.name.toLowerCase().endsWith('.mhtml') || file.name.toLowerCase().endsWith('.mht')) {
    const profile = await parseProfileMhtmlBytes(buf);
    return { profile, sourceKind: 'mhtml' };
  }

  // 2) PNG ancillary `kiGT` chunk (`ProfilePngPayload.kt`)
  if (isPngSignature(buf)) {
    const embedded = extractPngKiGT(buf);
    if (embedded) {
      const profile = await parseProfileMhtmlBytes(embedded);
      return { profile, sourceKind: 'png-kigt' };
    }
  }

  // 3) Image with 4-level Reed-Solomon `KIGCARD1` GrayCode (`ProfileLongCardRestore.kt`)
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name)) {
    const bmp = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const jsonStr = decodeProfileGrayCode(imgData.data, canvas.width, canvas.height);
      if (!jsonStr) {
        throw new Error(
          translateUi('error.image_no_card', undefined, '图片中未识别到 KIGTTS 名片数据（可能被过度压缩或裁剪）'),
        );
      }
      const data = JSON.parse(jsonStr) as {
        profile?: Record<string, unknown>;
        cover?: [number, number, number, number];
        avatarCrop?: [number, number, number, number];
        tileCrops?: { id: string; left: number; top: number; right: number; bottom: number }[];
      };
      if (!data.profile) throw new Error(translateUi('error.graycode_no_profile', undefined, '还原码中缺少名片内容'));

      const scale = canvas.width / GRAY_WIDTH;
      const coverBlob = data.cover ? await cropCanvasRegion(canvas, data.cover, scale) : null;
      const avatarBlob = data.avatarCrop ? await cropCanvasRegion(canvas, data.avatarCrop, scale) : null;
      const tileBlobs: Record<string, Blob> = {};
      if (Array.isArray(data.tileCrops)) {
        for (const c of data.tileCrops.slice(0, 24)) {
          const b = await cropCanvasRegion(canvas, [c.left, c.top, c.right, c.bottom], scale);
          if (b) tileBlobs[c.id] = b;
        }
      }
      const profile = await normalizeSnapshotToProfile(data.profile, coverBlob, avatarBlob, tileBlobs);
      return { profile, sourceKind: 'graycode' };
    } finally {
      bmp.close();
    }
  }

  // 4) JSON snapshot (`PublicIdentityProfile` / `OfflineProfileData` / Web JSON)
  const rawText = new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, '');
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const target =
    parsed.profile && typeof parsed.profile === 'object'
      ? (parsed.profile as Record<string, unknown>)
      : parsed;
  const profile = await normalizeSnapshotToProfile(target);
  return { profile, sourceKind: 'json' };
}
