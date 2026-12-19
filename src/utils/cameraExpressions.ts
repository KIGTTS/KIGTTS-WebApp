/**
 * 1:1 Web port of native KIGTTS Camera Face Expression Stickers:
 * - `ExpressionPresets.kt` (all 10 procedural vector presets)
 * - `ExpressionLibrary.kt` (4 packaged SVG illustrations + `.kigexpression` pack codec + custom ordering)
 * - `ExpressionLayerPlacement.kt` (`placement()` & `transform()` shared by live renderer & editor)
 * - `ExpressionFaceSurface.kt` (feathered radial complexion base + 29-column even-odd fringe cutout)
 * - `ExpressionEffect.kt` (multi-layer compiler & Canvas2D compositor for both preview & photo capture)
 * - `ExpressionPreviewPortrait.kt` & `ExpressionThumbnail.kt` (avatar preview & 160x160 thumbnail cache)
 */

import type { ExpressionAnchor, ExpressionEffect, ExpressionLayer } from '../types/app';
import type { TrackedFace, TrackedFaceSurface } from './kigarfaceTracker';

export const EXPRESSION_LAYER_EDGE = 320;
export const EXPRESSION_MAX_SVG = 180 * 1024;
export const EXPRESSION_MAX_PACK = 3 * 1024 * 1024;
export const EMPTY_EXPRESSION_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"/>';
export const DEFAULT_EXPRESSION_SPARKLE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><path d="M160 20Q184 134 300 160Q184 186 160 300Q135 186 20 160Q135 135 160 20Z" fill="#ffd661" stroke="#803e25" stroke-width="12"/></svg>';

export const EXPRESSION_ANCHORS: readonly ExpressionAnchor[] = [
  'FACE',
  'EYES',
  'LEFT_EYE',
  'RIGHT_EYE',
  'MOUTH',
  'NOSE',
  'FOREHEAD',
];

export interface ExpressionPack {
  version: number;
  effects: ExpressionEffect[];
}

export function isBlurFaceEnabled(effect: ExpressionEffect): boolean {
  if (typeof effect.blurFace === 'boolean') return effect.blurFace;
  return effect.layers.some((l) => Boolean(l.blurBase));
}

export function expressionSamplesSurface(effect: ExpressionEffect): boolean {
  return isBlurFaceEnabled(effect) || effect.layers.some((l) => Boolean(l.hideUnderFringe));
}

// ---------------------------------------------------------------------------
// Exact built-in procedural presets (`ExpressionPresets.kt`) & illustrations
// ---------------------------------------------------------------------------

function makePresetLayer(
  innerSvg: string,
  anchor: ExpressionAnchor,
  scale: number,
  opts?: { x?: number; y?: number; rotation?: number; blurBase?: boolean; hideUnderFringe?: boolean },
): ExpressionLayer {
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1.25 -1.25 2.5 2.5">${innerSvg}</svg>`,
    anchor,
    scale,
    x: opts?.x ?? 0,
    y: opts?.y ?? 0,
    rotation: opts?.rotation ?? 0,
    opacity: 1,
    hideUnderFringe: Boolean(opts?.hideUnderFringe),
    blurBase: Boolean(opts?.blurBase),
    pivotY: 0.5,
    bitmapWebp: null,
    flipX: false,
  };
}

const SVG_BLUSH = `<ellipse rx="1" ry=".47" fill="#ff788e" fill-opacity=".67"/><path d="M-.47 .13l.16-.27m.23 .27l.16-.27m.23 .27l.16-.27" stroke="#fff0f2" stroke-width=".09" stroke-linecap="round" fill="none"/>`;
const SVG_GRIN = `<path d="M-.87-.26H.87Q1.02-.26 .96-.10C.83 .24 .53 .42 0 .42S-.83 .24-.96-.10Q-1.02-.26-.87-.26Z" fill="#fffdf8" stroke="#35262d" stroke-width=".066"/><path d="M-.55-.23v.49m.275-.49v.59m.275-.59v.63m.275-.63v.59m.275-.59v.49" stroke="#816d75" stroke-width=".04"/>`;
const SVG_PUPILS = `<circle r=".95" fill="#fffefc" stroke="#201923" stroke-width=".071"/><circle cx=".36" cy="-.23" r=".34" fill="#161318"/>`;
const SVG_MOUSTACHE = `<path d="M0-.12C.38-.62 .65 .48 1.13-.23C1.08 .46 .54 .61 0 .22C-.54 .61-1.08 .46-1.13-.23C-.65 .48-.38-.62 0-.12Z" fill="#332323" stroke="#d1956b" stroke-width=".045"/>`;
const SVG_ANGER = `<path d="M-.76-.30Q-.27-.24-.29-.76M.76-.30Q.27-.24 .29-.76M-.76 .30Q-.27 .24-.29 .76M.76 .30Q.27 .24 .29 .76" stroke="#471728" stroke-width=".30" stroke-linecap="round" fill="none"/><path d="M-.76-.30Q-.27-.24-.29-.76M.76-.30Q.27-.24 .29-.76M-.76 .30Q-.27 .24-.29 .76M.76 .30Q.27 .24 .29 .76" stroke="#ff475b" stroke-width=".19" stroke-linecap="round" fill="none"/>`;
const SVG_DROP = `<defs><linearGradient id="drop" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#56c9fd"/><stop offset="1" stop-color="#075792"/></linearGradient></defs><path d="M-.09-1.18C-.25-.82-.66-.13-.65 .30S-.42 .99-.02 1 .66 .73 .65 .31C.61-.12 .20-.90 .02-1.18Z" fill="url(#drop)" stroke="#135985" stroke-width=".073"/><path d="M-.32-.42Q-.49-.08-.45 .18" fill="none" stroke="#d3f9ff" stroke-width=".10" stroke-linecap="round"/>`;
const SVG_GLASSES = `<g fill="none" stroke="#161a27" stroke-width=".10"><circle cx="-.65" r=".49"/><circle cx=".65" r=".49"/><path d="M-.17 0Q0-.18 .17 0"/></g>`;
const SVG_FLARE = `<defs><radialGradient id="flare"><stop stop-color="#fff4d5"/><stop offset=".36" stop-color="#ff3a22"/><stop offset="1" stop-color="#ff150e" stop-opacity="0"/></radialGradient></defs><ellipse rx="1.23" ry=".22" fill="url(#flare)"/><ellipse rx=".52" ry=".57" fill="url(#flare)"/>`;

const PROCEDURAL_PRESETS: Record<string, { i18nKey: string; fallback: string; layers: ExpressionLayer[]; blurFace?: boolean }> = {
  giggle: {
    i18nKey: 'expression.preset.giggle',
    fallback: '嘻嘻',
    layers: [makePresetLayer(SVG_GRIN, 'MOUTH', 0.92, { y: 0.045 })],
  },
  not_giggle: {
    i18nKey: 'expression.preset.not_giggle',
    fallback: '不嘻嘻',
    layers: [makePresetLayer(SVG_GRIN, 'MOUTH', 0.92, { y: 0.045, rotation: 180 })],
  },
  wise: {
    i18nKey: 'expression.preset.wise',
    fallback: '智慧',
    layers: [
      makePresetLayer(SVG_PUPILS, 'LEFT_EYE', 1.18, { hideUnderFringe: true }),
      makePresetLayer(SVG_PUPILS, 'RIGHT_EYE', 1.18, { rotation: 180, hideUnderFringe: true }),
    ],
  },
  blush: {
    i18nKey: 'expression.preset.blush',
    fallback: '脸红',
    layers: [
      makePresetLayer(SVG_BLUSH, 'EYES', 0.46, { x: -0.23, y: 0.18 }),
      makePresetLayer(SVG_BLUSH, 'EYES', 0.46, { x: 0.23, y: 0.18 }),
    ],
  },
  glasses: {
    i18nKey: 'expression.preset.glasses',
    fallback: '圆框眼镜',
    layers: [makePresetLayer(SVG_GLASSES, 'EYES', 0.97, { hideUnderFringe: true })],
  },
  moustache: {
    i18nKey: 'expression.preset.moustache',
    fallback: '胡子',
    layers: [makePresetLayer(SVG_MOUSTACHE, 'MOUTH', 1, { y: -0.09 })],
  },
  anger: {
    i18nKey: 'expression.preset.anger',
    fallback: '生气青筋',
    layers: [makePresetLayer(SVG_ANGER, 'FOREHEAD', 0.42, { x: -0.29, y: -0.085 })],
  },
  hunt: {
    i18nKey: 'expression.preset.hunt',
    fallback: '猎杀时刻',
    layers: [makePresetLayer(SVG_FLARE, 'LEFT_EYE', 2.4, { hideUnderFringe: true })],
  },
  sweat: {
    i18nKey: 'expression.preset.sweat',
    fallback: '流汗',
    layers: [makePresetLayer(SVG_DROP, 'FOREHEAD', 0.32, { x: 0.28, y: -0.025 })],
  },
  erase: {
    i18nKey: 'expression.preset.erase',
    fallback: '去五官',
    layers: [makePresetLayer('<circle r="1" fill="none"/>', 'FACE', 1, { blurBase: true, hideUnderFringe: true })],
    blurFace: true,
  },
};

const ILLUSTRATION_META: Record<string, { i18nKey: string; fallback: string }> = {
  agni: { i18nKey: 'expression.ink.agni', fallback: '对他使用' },
  side_eye: { i18nKey: 'expression.ink.side_eye', fallback: '笑而不语' },
  kim: { i18nKey: 'expression.ink.kim', fallback: '大笑' },
  lau: { i18nKey: 'expression.ink.lau', fallback: '吔*了你' },
};

/** Exact `ExpressionLibrary.kt:21-23` ordering */
export const BUILTIN_EXPRESSION_NAMES: readonly string[] = [
  'giggle',
  'not_giggle',
  'wise',
  'blush',
  'glasses',
  'moustache',
  'anger',
  'hunt',
  'sweat',
  'erase',
  'agni',
  'side_eye',
  'kim',
  'lau',
];

const illustrationSvgCache = new Map<string, string>();
let illustrationsPromise: Promise<void> | null = null;

export async function preloadBuiltinExpressionIllustrations(): Promise<void> {
  if (illustrationsPromise) return illustrationsPromise;
  illustrationsPromise = Promise.all(
    Object.keys(ILLUSTRATION_META).map(async (name) => {
      if (illustrationSvgCache.has(name)) return;
      try {
        const res = await fetch(`./assets/camera-expressions/${name}.svg`);
        if (res.ok) {
          illustrationSvgCache.set(name, await res.text());
        }
      } catch {
        // ignore transient load failure
      }
    }),
  ).then(() => {});
  return illustrationsPromise;
}

export function buildExpressionCatalog(
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string,
  customExpressions: ExpressionEffect[] = [],
  order: string[] = [],
): ExpressionEffect[] {
  const overrideById = new Map<string, ExpressionEffect>();
  const extras: ExpressionEffect[] = [];
  for (const fx of customExpressions) {
    if (fx.id.startsWith('builtin.')) {
      overrideById.set(fx.id, fx);
    } else {
      extras.push(fx);
    }
  }

  const builtins: ExpressionEffect[] = [];
  for (const name of BUILTIN_EXPRESSION_NAMES) {
    const id = `builtin.${name}`;
    const override = overrideById.get(id);
    if (override) {
      builtins.push(override);
      continue;
    }
    const proc = PROCEDURAL_PRESETS[name];
    if (proc) {
      builtins.push({
        id,
        name: t(proc.i18nKey, undefined, proc.fallback),
        layers: proc.layers.map((l) => ({ ...l })),
        blurFace: proc.blurFace ?? null,
      });
      continue;
    }
    const illus = ILLUSTRATION_META[name];
    if (illus) {
      const svg = illustrationSvgCache.get(name) ?? EMPTY_EXPRESSION_SVG;
      builtins.push({
        id,
        name: t(illus.i18nKey, undefined, illus.fallback),
        layers: [
          {
            svg,
            anchor: 'FACE',
            scale: 0.95,
            x: 0.006,
            y: 0.05,
            rotation: 0,
            opacity: 1,
            hideUnderFringe: true,
            blurBase: false,
            pivotY: null,
            bitmapWebp: null,
            flipX: false,
          },
        ],
        blurFace: true,
      });
    }
  }

  const all = [...builtins, ...extras];
  if (order.length === 0) return all;
  const byId = new Map(all.map((e) => [e.id, e]));
  const ordered: ExpressionEffect[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (item) {
      ordered.push(item);
      byId.delete(id);
    }
  }
  for (const item of byId.values()) ordered.push(item);
  return ordered;
}

export function createNewExpressionDraft(): ExpressionEffect {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `local.${crypto.randomUUID()}`
      : `local.${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  return {
    id,
    name: '',
    layers: [
      {
        svg: DEFAULT_EXPRESSION_SPARKLE,
        anchor: 'FOREHEAD',
        scale: 0.65,
        x: 0,
        y: -0.18,
        rotation: 0,
        opacity: 1,
        hideUnderFringe: false,
        blurBase: false,
        pivotY: 0.5,
        bitmapWebp: null,
        flipX: false,
      },
    ],
    blurFace: false,
  };
}

// ---------------------------------------------------------------------------
// `.kigexpression` JSON Pack Import / Export (`ExpressionEffect.kt`)
// ---------------------------------------------------------------------------

export function validateExpressionEffect(raw: unknown): ExpressionEffect {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid expression object');
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/.test(obj.id)
    ? obj.id
    : `pack.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  const name = typeof obj.name === 'string' && obj.name.trim().length > 0 ? obj.name.trim().slice(0, 80) : '';
  if (!name) throw new Error('Expression name missing');
  if (!Array.isArray(obj.layers) || obj.layers.length < 1 || obj.layers.length > 8) {
    throw new Error('Expression layers must be 1..8');
  }
  const layers: ExpressionLayer[] = obj.layers.map((rawLayer) => {
    if (!rawLayer || typeof rawLayer !== 'object') throw new Error('Invalid layer');
    const l = rawLayer as Record<string, unknown>;
    const svg = typeof l.svg === 'string' && l.svg.length > 0 ? l.svg : EMPTY_EXPRESSION_SVG;
    const anchor: ExpressionAnchor =
      typeof l.anchor === 'string' && (EXPRESSION_ANCHORS as readonly string[]).includes(l.anchor)
        ? (l.anchor as ExpressionAnchor)
        : 'FACE';
    const num = (v: unknown, def: number, lo: number, hi: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def;
    return {
      svg,
      anchor,
      scale: num(l.scale, 1, 0.15, 3),
      x: num(l.x, 0, -1, 1),
      y: num(l.y, 0, -1, 1),
      rotation: num(l.rotation, 0, -180, 180),
      opacity: num(l.opacity, 1, 0.1, 1),
      hideUnderFringe: Boolean(l.hideUnderFringe),
      blurBase: Boolean(l.blurBase),
      pivotY: typeof l.pivotY === 'number' && Number.isFinite(l.pivotY) ? Math.max(0, Math.min(1, l.pivotY)) : null,
      bitmapWebp: typeof l.bitmapWebp === 'string' && l.bitmapWebp.length >= 16 ? l.bitmapWebp : null,
      flipX: Boolean(l.flipX),
    };
  });
  return {
    id,
    name,
    layers,
    blurFace: typeof obj.blurFace === 'boolean' ? obj.blurFace : null,
  };
}

export function parseExpressionPackText(text: string): ExpressionPack {
  const cleaned = text.replace(/^\uFEFF/, '');
  if (cleaned.length < 2 || cleaned.length > EXPRESSION_MAX_PACK) {
    throw new Error('Expression pack exceeds size limit');
  }
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  if (parsed.version !== 1 || !Array.isArray(parsed.effects) || parsed.effects.length < 1 || parsed.effects.length > 24) {
    throw new Error('Invalid expression pack header');
  }
  const effects = parsed.effects.map((e) => validateExpressionEffect(e));
  return { version: 1, effects };
}

export function serializeExpressionPack(effect: ExpressionEffect): string {
  const pack: ExpressionPack = {
    version: 1,
    effects: [effect],
  };
  return JSON.stringify(pack);
}

/** Encode a user-uploaded image/SVG file into a 320px WebP base64 string (`ExpressionLayerImage.kt`) */
export async function encodeImageFileToExpressionLayer(file: File): Promise<ExpressionLayer> {
  if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
    const svgText = await file.text();
    if (svgText.length > 0 && svgText.length <= EXPRESSION_MAX_SVG) {
      return {
        svg: svgText,
        anchor: 'FACE',
        scale: 1,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        hideUnderFringe: false,
        blurBase: false,
        pivotY: 0.5,
        bitmapWebp: null,
        flipX: false,
      };
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    const maxDim = Math.max(1, img.naturalWidth || img.width, img.naturalHeight || img.height);
    const scale = Math.min(1, EXPRESSION_LAYER_EDGE / maxDim);
    const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, w, h);

    for (const q of [0.9, 0.76, 0.6, 0.42]) {
      const dataUrl = canvas.toDataURL('image/webp', q);
      if (dataUrl.startsWith('data:image/webp;base64,')) {
        const b64 = dataUrl.slice('data:image/webp;base64,'.length);
        if (b64.length <= EXPRESSION_MAX_SVG) {
          return {
            svg: EMPTY_EXPRESSION_SVG,
            anchor: 'FACE',
            scale: 1,
            x: 0,
            y: 0,
            rotation: 0,
            opacity: 1,
            hideUnderFringe: false,
            blurBase: false,
            pivotY: 0.5,
            bitmapWebp: b64,
            flipX: false,
          };
        }
      }
    }
    // Fallback PNG data URL wrapped in SVG <image> if browser lacks WebP encode (older Safari)
    const pngDataUrl = canvas.toDataURL('image/png');
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><image href="${pngDataUrl}" width="${w}" height="${h}"/></svg>`,
      anchor: 'FACE',
      scale: 1,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      hideUnderFringe: false,
      blurBase: false,
      pivotY: 0.5,
      bitmapWebp: null,
      flipX: false,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------------------
// Exact Layer Placement & Transform (`ExpressionLayerPlacement.kt`)
// ---------------------------------------------------------------------------

export interface ExpressionLayerPlacement {
  anchorX: number;
  anchorY: number;
  offsetX: number;
  offsetY: number;
  faceRollDeg: number;
  rotationDeg: number;
  angleDeg: number;
  edge: number;
  pivotY: number;
  centerX: number;
  centerY: number;
}

function rotatePoint(x: number, y: number, degrees: number): { x: number; y: number } {
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: x * c - y * s, y: x * s + y * c };
}

export function faceMetrics(face: TrackedFace) {
  const width = face.right - face.left;
  const height = face.bottom - face.top;
  const eyeDistance = Math.hypot(face.rightEye.x - face.leftEye.x, face.rightEye.y - face.leftEye.y);
  const eyeCenterX = (face.leftEye.x + face.rightEye.x) * 0.5;
  const eyeCenterY = (face.leftEye.y + face.rightEye.y) * 0.5;
  const mouthCenterX = (face.leftMouth.x + face.rightMouth.x) * 0.5;
  const mouthCenterY = (face.leftMouth.y + face.rightMouth.y) * 0.5;
  const rollDeg = (Math.atan2(face.rightEye.y - face.leftEye.y, face.rightEye.x - face.leftEye.x) * 180) / Math.PI;
  return { width, height, eyeDistance, eyeCenterX, eyeCenterY, mouthCenterX, mouthCenterY, rollDeg };
}

export function computeLayerPlacement(layer: ExpressionLayer, face: TrackedFace): ExpressionLayerPlacement {
  const m = faceMetrics(face);
  let anchorX = (face.left + face.right) * 0.5;
  let anchorY = (face.top + face.bottom) * 0.5;
  switch (layer.anchor) {
    case 'FACE':
      anchorX = (face.left + face.right) * 0.5;
      anchorY = (face.top + face.bottom) * 0.5;
      break;
    case 'EYES':
      anchorX = m.eyeCenterX;
      anchorY = m.eyeCenterY;
      break;
    case 'LEFT_EYE':
      anchorX = face.leftEye.x;
      anchorY = face.leftEye.y;
      break;
    case 'RIGHT_EYE':
      anchorX = face.rightEye.x;
      anchorY = face.rightEye.y;
      break;
    case 'MOUTH':
      anchorX = m.mouthCenterX;
      anchorY = m.mouthCenterY;
      break;
    case 'NOSE':
      anchorX = face.nose.x;
      anchorY = face.nose.y;
      break;
    case 'FOREHEAD':
      anchorX = m.eyeCenterX;
      anchorY = m.eyeCenterY - m.eyeDistance * 0.65;
      break;
  }

  let base = m.width;
  if (layer.anchor === 'EYES') base = m.eyeDistance * 2;
  else if (layer.anchor === 'LEFT_EYE' || layer.anchor === 'RIGHT_EYE' || layer.anchor === 'NOSE') {
    base = m.eyeDistance * 0.72;
  } else if (layer.anchor === 'MOUTH') {
    base = m.eyeDistance * 1.4;
  }

  const pivotY = typeof layer.pivotY === 'number' ? layer.pivotY : layer.anchor === 'EYES' ? 99 / 320 : 0.5;
  const offsetX = m.width * layer.x;
  const offsetY = m.width * layer.y;
  const edge = base * layer.scale;
  const angleDeg = m.rollDeg + layer.rotation;
  const rotOff = rotatePoint(offsetX, offsetY, m.rollDeg);
  const rotPiv = rotatePoint(0, edge * (0.5 - pivotY), angleDeg);

  return {
    anchorX,
    anchorY,
    offsetX,
    offsetY,
    faceRollDeg: m.rollDeg,
    rotationDeg: layer.rotation,
    angleDeg,
    edge,
    pivotY,
    centerX: anchorX + rotOff.x + rotPiv.x,
    centerY: anchorY + rotOff.y + rotPiv.y,
  };
}

export function transformExpressionLayer(
  layer: ExpressionLayer,
  face: TrackedFace,
  panX: number,
  panY: number,
  zoomFactor: number,
  turnDeg: number,
): ExpressionLayer {
  const width = face.right - face.left;
  if (width <= 0 || !Number.isFinite(zoomFactor) || zoomFactor <= 0) return layer;
  const rawAngle = ((((layer.rotation + turnDeg + 180) % 360) + 360) % 360) - 180;
  const next: ExpressionLayer = {
    ...layer,
    scale: Math.max(0.15, Math.min(3, layer.scale * zoomFactor)),
    rotation: rawAngle,
  };
  const oldP = computeLayerPlacement(layer, face);
  const newP = computeLayerPlacement(next, face);
  const shift = rotatePoint(oldP.centerX - newP.centerX + panX, oldP.centerY - newP.centerY + panY, -oldP.faceRollDeg);
  return {
    ...next,
    x: Math.max(-1, Math.min(1, layer.x + shift.x / width)),
    y: Math.max(-1, Math.min(1, layer.y + shift.y / width)),
  };
}

// ---------------------------------------------------------------------------
// Artwork Rasterizer Cache & Surface / Fringe Painter (`ExpressionFaceSurface.kt`)
// ---------------------------------------------------------------------------

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode artwork image'));
    img.src = src;
  });
}

const artworkCanvasCache = new Map<string, HTMLCanvasElement>();
const artworkPromiseCache = new Map<string, Promise<HTMLCanvasElement>>();

function artworkKey(layer: ExpressionLayer): string {
  return layer.bitmapWebp ? `webp:${layer.bitmapWebp}` : `svg:${layer.svg}`;
}

export function getCachedLayerCanvas(layer: ExpressionLayer): HTMLCanvasElement | null {
  return artworkCanvasCache.get(artworkKey(layer)) ?? null;
}

export async function renderLayerArtworkCanvas(layer: ExpressionLayer): Promise<HTMLCanvasElement> {
  const key = artworkKey(layer);
  const cached = artworkCanvasCache.get(key);
  if (cached) return cached;
  const pending = artworkPromiseCache.get(key);
  if (pending) return pending;

  const task = (async () => {
    let url = '';
    let revoke = false;
    if (layer.bitmapWebp) {
      url = layer.bitmapWebp.startsWith('data:')
        ? layer.bitmapWebp
        : `data:image/webp;base64,${layer.bitmapWebp}`;
    } else {
      const blob = new Blob([layer.svg], { type: 'image/svg+xml;charset=utf-8' });
      url = URL.createObjectURL(blob);
      revoke = true;
    }
    try {
      const img = await loadHtmlImage(url);
      const edge = EXPRESSION_LAYER_EDGE;
      const canvas = document.createElement('canvas');
      canvas.width = edge;
      canvas.height = edge;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const iw = img.naturalWidth || img.width || edge;
        const ih = img.naturalHeight || img.height || edge;
        const scale = edge / Math.max(1, iw, ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, (edge - dw) * 0.5, (edge - dh) * 0.5, dw, dh);
      }
      if (artworkCanvasCache.size > 96) {
        const first = artworkCanvasCache.keys().next().value;
        if (first) artworkCanvasCache.delete(first);
      }
      artworkCanvasCache.set(key, canvas);
      return canvas;
    } finally {
      if (revoke) URL.revokeObjectURL(url);
      artworkPromiseCache.delete(key);
    }
  })();

  artworkPromiseCache.set(key, task);
  return task;
}

export interface CompiledWebExpression {
  effect: ExpressionEffect;
  artworks: HTMLCanvasElement[];
  blurFace: boolean;
  samplesSurface: boolean;
}

export async function compileExpressionEffect(effect: ExpressionEffect): Promise<CompiledWebExpression> {
  const artworks = await Promise.all(effect.layers.map((layer) => renderLayerArtworkCanvas(layer)));
  const blurFace = isBlurFaceEnabled(effect);
  return {
    effect,
    artworks,
    blurFace,
    samplesSurface: expressionSamplesSurface(effect),
  };
}

function drawFaceSurfaceBase(
  ctx: CanvasRenderingContext2D,
  surface: TrackedFaceSurface,
  opacity: number,
): void {
  const r = (surface.color >>> 16) & 255;
  const g = (surface.color >>> 8) & 255;
  const b = surface.color & 255;
  const span = Math.hypot(surface.dx, surface.dy);
  if (span <= 1) return;

  ctx.save();
  ctx.globalAlpha *= Math.max(0, Math.min(1, opacity));
  ctx.translate(surface.x, surface.y);
  ctx.rotate(Math.atan2(surface.dy, surface.dx));
  ctx.scale(span * 0.88, span * surface.height * 0.74);
  ctx.translate(0, 0.23);
  ctx.scale(1.04, 1.12);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
  grad.addColorStop(0.83, `rgba(${r},${g},${b},1)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Exact Canvas2D equivalent of Android `canvas.clipOutPath(fringeCutout)` using even-odd clip rule */
function clipOutFaceFringe(
  ctx: CanvasRenderingContext2D,
  surface: TrackedFaceSurface,
  clipSpan: number,
): void {
  const fringe = surface.fringe;
  if (!fringe || fringe.length < 2) return;
  const point = (u: number, v: number) => {
    const fx = u * 0.88;
    const fy = v * surface.height * 0.74;
    return {
      px: surface.x + surface.dx * fx - surface.dy * fy,
      py: surface.y + surface.dy * fx + surface.dx * fy,
    };
  };
  ctx.beginPath();
  // Outer bounding rectangle (includes everything outside the fringe cutout)
  const pad = clipSpan * 4;
  ctx.rect(-pad, -pad, pad * 2, pad * 2);
  // Inner fringe cutout polygon (excluded via evenodd winding!)
  const lastIdx = fringe.length - 1;
  for (let i = 0; i < fringe.length; i++) {
    const { px, py } = point(-1.08 + (2.16 * i) / lastIdx, fringe[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  const topRight = point(1.08, -3);
  const topLeft = point(-1.08, -3);
  ctx.lineTo(topRight.px, topRight.py);
  ctx.lineTo(topLeft.px, topLeft.py);
  ctx.closePath();
  ctx.clip('evenodd');
}

/** Draw a compiled multi-layer expression over one or more tracked faces (`CompiledExpression.draw`) */
export function drawCompiledExpression(
  ctx: CanvasRenderingContext2D,
  compiled: CompiledWebExpression,
  faces: TrackedFace[],
  clipSpan = 2000,
): void {
  const { effect, artworks, blurFace } = compiled;
  for (const face of faces) {
    const fw = face.right - face.left;
    const eyeDist = Math.hypot(face.rightEye.x - face.leftEye.x, face.rightEye.y - face.leftEye.y);
    if (fw <= 0 || eyeDist <= 1 || face.opacity <= 0) continue;

    if (blurFace && face.surface) {
      drawFaceSurfaceBase(ctx, face.surface, face.opacity);
    }

    for (let i = 0; i < effect.layers.length; i++) {
      const layer = effect.layers[i];
      const art = artworks[i];
      if (!art) continue;
      const p = computeLayerPlacement(layer, face);
      ctx.save();
      if (layer.hideUnderFringe && face.surface) {
        clipOutFaceFringe(ctx, face.surface, clipSpan);
      }
      ctx.globalAlpha *= Math.max(0, Math.min(1, layer.opacity * face.opacity));
      ctx.translate(p.anchorX, p.anchorY);
      ctx.rotate((p.faceRollDeg * Math.PI) / 180);
      ctx.translate(p.offsetX, p.offsetY);
      ctx.rotate((p.rotationDeg * Math.PI) / 180);
      if (layer.flipX) ctx.scale(-1, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(art, -p.edge * 0.5, -p.edge * p.pivotY, p.edge, p.edge);
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------------------
// Avatar Preview & Thumbnail Renderer (`ExpressionPreviewPortrait.kt` + `ExpressionThumbnail.kt`)
// ---------------------------------------------------------------------------

const portraitPt = (x: number, y: number) => ({
  x: (x * EXPRESSION_LAYER_EDGE) / 1536,
  y: (y * EXPRESSION_LAYER_EDGE) / 1536,
  confidence: 1,
});

/** Exact `expressionPreviewFace` landmarks in 320px preview coordinate space */
export const EXPRESSION_PREVIEW_FACE: TrackedFace = {
  id: 0,
  left: 70,
  top: 104,
  right: 251,
  bottom: 278,
  score: 1,
  opacity: 1,
  human: false,
  leftEye: portraitPt(507, 852),
  rightEye: portraitPt(1027, 849),
  nose: portraitPt(750, 993),
  leftMouth: portraitPt(744, 1156),
  rightMouth: portraitPt(786, 1156),
  surface: null,
};

const previewPortraitCache = new Map<boolean, Promise<HTMLImageElement>>();

export function loadExpressionPreviewPortrait(faceless: boolean): Promise<HTMLImageElement> {
  let pending = previewPortraitCache.get(faceless);
  if (!pending) {
    const file = faceless ? 'preview-avatar-faceless.svg' : 'preview-avatar.svg';
    pending = loadHtmlImage(`./assets/camera-expressions/${file}`);
    previewPortraitCache.set(faceless, pending);
  }
  return pending;
}

const thumbnailUrlCache = new Map<string, string>();

export function expressionThumbnailCacheKey(effect: ExpressionEffect): string {
  return JSON.stringify({
    b: isBlurFaceEnabled(effect),
    l: effect.layers.map((l) => [
      l.anchor,
      l.scale,
      l.x,
      l.y,
      l.rotation,
      l.opacity,
      l.hideUnderFringe,
      l.flipX,
      l.pivotY,
      l.bitmapWebp ? l.bitmapWebp.slice(0, 48) + l.bitmapWebp.length : l.svg.length + l.svg.slice(0, 64),
    ]),
  });
}

export async function renderExpressionThumbnailUrl(effect: ExpressionEffect): Promise<string> {
  const key = expressionThumbnailCacheKey(effect);
  const cached = thumbnailUrlCache.get(key);
  if (cached) return cached;

  const blur = isBlurFaceEnabled(effect);
  const [portrait, compiled] = await Promise.all([
    loadExpressionPreviewPortrait(blur),
    compileExpressionEffect(effect),
  ]);

  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const scale = size / EXPRESSION_LAYER_EDGE;
  ctx.scale(scale, scale);
  ctx.drawImage(portrait, 0, 0, EXPRESSION_LAYER_EDGE, EXPRESSION_LAYER_EDGE);
  // Don't re-draw complexion blob over the already-faceless preview avatar (matches Android ExpressionPreviewPortrait)
  const previewCompiled: CompiledWebExpression = { ...compiled, blurFace: false };
  drawCompiledExpression(ctx, previewCompiled, [EXPRESSION_PREVIEW_FACE], EXPRESSION_LAYER_EDGE);

  const url = canvas.toDataURL('image/png');
  if (thumbnailUrlCache.size > 64) {
    const first = thumbnailUrlCache.keys().next().value;
    if (first) thumbnailUrlCache.delete(first);
  }
  thumbnailUrlCache.set(key, url);
  return url;
}
