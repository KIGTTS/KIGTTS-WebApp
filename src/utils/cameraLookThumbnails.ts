// Exact Web port of native Android KIGTTS `CameraReferencePhoto.kt` & `CameraLookThumbnails.kt`.
// Uses the bundled Android reference photo (`public/assets/camera/filter-reference.webp`),
// center-cropped to 128×128, to generate identical filter (ColorMatrix + 3D CubeLUT) & effect preview thumbnails.

import { useEffect, useState } from 'react';
import type { CustomLutRecord, PhotoFilterId } from '../types/app';
import { applyColorMatrixToCanvas, PHOTO_FILTERS } from '../data/presets';
import { getMediaBlob } from '../storage/db';
import { applyCubeLutToImageData, parseCubeLut, type CubeLut } from './cubeLut';
import { applyPhotoEffectsToCanvas, type PhotoEffectId } from './photoEffects';

export const CAMERA_REFERENCE_PHOTO_URL = './assets/camera/filter-reference.webp';

const THUMB_EDGE = 128;

export interface CameraLookThumbnailSet {
  ready: boolean;
  referenceUrl: string;
  filters: Record<PhotoFilterId, string>;
  effects: Record<PhotoEffectId, string>;
}

let cachedSet: CameraLookThumbnailSet | null = null;
let inflightPromise: Promise<CameraLookThumbnailSet> | null = null;
let cachedBaseCanvas: HTMLCanvasElement | null = null;
let baseCanvasPromise: Promise<HTMLCanvasElement | null> | null = null;

function buildEmptySet(): CameraLookThumbnailSet {
  const filters = {} as Record<PhotoFilterId, string>;
  for (const f of PHOTO_FILTERS) {
    filters[f.id] = CAMERA_REFERENCE_PHOTO_URL;
  }
  filters.CUSTOM = CAMERA_REFERENCE_PHOTO_URL;
  const effects: Record<PhotoEffectId, string> = {
    NONE: CAMERA_REFERENCE_PHOTO_URL,
    VIGNETTE: CAMERA_REFERENCE_PHOTO_URL,
    GRAIN: CAMERA_REFERENCE_PHOTO_URL,
    ABERRATION: CAMERA_REFERENCE_PHOTO_URL,
    BLOOM: CAMERA_REFERENCE_PHOTO_URL,
  };
  return { ready: false, referenceUrl: CAMERA_REFERENCE_PHOTO_URL, filters, effects };
}

function loadReferenceImage(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = CAMERA_REFERENCE_PHOTO_URL;
  });
}

async function getReferenceBaseCanvas(): Promise<HTMLCanvasElement | null> {
  if (cachedBaseCanvas) return cachedBaseCanvas;
  if (baseCanvasPromise) return baseCanvasPromise;
  if (typeof document === 'undefined') return null;

  baseCanvasPromise = (async () => {
    try {
      const img = await loadReferenceImage();
      const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
      const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);

      const base = document.createElement('canvas');
      base.width = THUMB_EDGE;
      base.height = THUMB_EDGE;
      const bctx = base.getContext('2d');
      if (!bctx) return null;
      bctx.imageSmoothingEnabled = true;
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(img, sx, sy, side, side, 0, 0, THUMB_EDGE, THUMB_EDGE);
      cachedBaseCanvas = base;
      return base;
    } catch {
      return null;
    } finally {
      baseCanvasPromise = null;
    }
  })();

  return baseCanvasPromise;
}

async function generateThumbnails(): Promise<CameraLookThumbnailSet> {
  if (cachedSet) return cachedSet;
  if (inflightPromise) return inflightPromise;

  inflightPromise = (async () => {
    const fallback = buildEmptySet();
    if (typeof document === 'undefined') return fallback;
    try {
      const base = await getReferenceBaseCanvas();
      if (!base) return fallback;

      const baseUrl = base.toDataURL('image/jpeg', 0.9);
      const work = document.createElement('canvas');
      work.width = THUMB_EDGE;
      work.height = THUMB_EDGE;
      const wctx = work.getContext('2d', { willReadFrequently: true });
      if (!wctx) return fallback;

      const filters = {} as Record<PhotoFilterId, string>;
      for (const f of PHOTO_FILTERS) {
        if (f.id === 'ORIGINAL') {
          filters[f.id] = baseUrl;
          continue;
        }
        wctx.clearRect(0, 0, THUMB_EDGE, THUMB_EDGE);
        wctx.drawImage(base, 0, 0);
        applyColorMatrixToCanvas(wctx, THUMB_EDGE, THUMB_EDGE, f.id, 1);
        filters[f.id] = work.toDataURL('image/jpeg', 0.9);
      }
      filters.CUSTOM = baseUrl;

      const effects: Record<PhotoEffectId, string> = {
        NONE: baseUrl,
        VIGNETTE: baseUrl,
        GRAIN: baseUrl,
        ABERRATION: baseUrl,
        BLOOM: baseUrl,
      };
      // Native `CameraEffectPicker.kt` renders effect previews at 0.8f strength
      const effectList: PhotoEffectId[] = ['VIGNETTE', 'GRAIN', 'ABERRATION', 'BLOOM'];
      for (const ef of effectList) {
        wctx.clearRect(0, 0, THUMB_EDGE, THUMB_EDGE);
        wctx.drawImage(base, 0, 0);
        applyPhotoEffectsToCanvas(wctx, THUMB_EDGE, THUMB_EDGE, ef, 0.8);
        effects[ef] = work.toDataURL('image/jpeg', 0.9);
      }

      cachedSet = {
        ready: true,
        referenceUrl: CAMERA_REFERENCE_PHOTO_URL,
        filters,
        effects,
      };
      return cachedSet;
    } catch {
      return fallback;
    } finally {
      inflightPromise = null;
    }
  })();

  return inflightPromise;
}

export async function renderCustomLutThumbnail(lut: CubeLut): Promise<string> {
  const base = await getReferenceBaseCanvas();
  if (!base) return CAMERA_REFERENCE_PHOTO_URL;
  const work = document.createElement('canvas');
  work.width = THUMB_EDGE;
  work.height = THUMB_EDGE;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  if (!wctx) return CAMERA_REFERENCE_PHOTO_URL;
  wctx.drawImage(base, 0, 0);
  const img = wctx.getImageData(0, 0, THUMB_EDGE, THUMB_EDGE);
  applyCubeLutToImageData(img, lut, 1);
  wctx.putImageData(img, 0, 0);
  return work.toDataURL('image/jpeg', 0.9);
}

// In-memory cache for parsed user `.cube` LUTs & their rendered reference thumbnails
export interface LoadedCustomLut {
  record: CustomLutRecord;
  lut: CubeLut;
  thumbnailUrl: string;
}

const loadedCustomLutCache = new Map<string, LoadedCustomLut>();

export async function loadCustomLutByRecord(record: CustomLutRecord): Promise<LoadedCustomLut | null> {
  const existing = loadedCustomLutCache.get(record.id);
  if (existing && existing.record.mediaId === record.mediaId) {
    return existing;
  }
  try {
    const blob = await getMediaBlob(record.mediaId);
    if (!blob) return null;
    const text = await blob.text();
    const lut = parseCubeLut(text, record.title);
    const thumbnailUrl = await renderCustomLutThumbnail(lut);
    const entry: LoadedCustomLut = { record, lut, thumbnailUrl };
    loadedCustomLutCache.set(record.id, entry);
    return entry;
  } catch {
    return null;
  }
}

export function primeCustomLutCache(record: CustomLutRecord, lut: CubeLut, thumbnailUrl: string) {
  loadedCustomLutCache.set(record.id, { record, lut, thumbnailUrl });
}

export function evictCustomLutCache(id: string) {
  loadedCustomLutCache.delete(id);
}

export function useCustomLutLibrary(records: CustomLutRecord[]): Record<string, LoadedCustomLut> {
  const [map, setMap] = useState<Record<string, LoadedCustomLut>>(() => {
    const init: Record<string, LoadedCustomLut> = {};
    for (const r of records) {
      const hit = loadedCustomLutCache.get(r.id);
      if (hit) init[r.id] = hit;
    }
    return init;
  });

  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Record<string, LoadedCustomLut> = {};
      for (const r of records) {
        const loaded = await loadCustomLutByRecord(r);
        if (loaded) next[r.id] = loaded;
      }
      if (alive) setMap(next);
    })();
    return () => {
      alive = false;
    };
  }, [records]);

  return map;
}

export function useCameraLookThumbnails(): CameraLookThumbnailSet {
  const [set, setSet] = useState<CameraLookThumbnailSet>(() => cachedSet ?? buildEmptySet());
  useEffect(() => {
    if (cachedSet) {
      setSet(cachedSet);
      return;
    }
    let alive = true;
    generateThumbnails().then((res) => {
      if (alive) setSet(res);
    });
    return () => {
      alive = false;
    };
  }, []);
  return set;
}
