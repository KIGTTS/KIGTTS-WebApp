// Exact Web port of native Android KIGTTS 1.0.2 `CameraReferencePhoto.kt` & `CameraLookThumbnails.kt`.
// Uses the bundled Android reference photo (`public/assets/camera/filter-reference.webp`),
// center-cropped to 128×128, to generate identical filter & effect preview thumbnails.

import { useEffect, useState } from 'react';
import type { PhotoFilterId } from '../types/app';
import { applyColorMatrixToCanvas, PHOTO_FILTERS } from '../data/presets';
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

function buildEmptySet(): CameraLookThumbnailSet {
  const filters = {} as Record<PhotoFilterId, string>;
  for (const f of PHOTO_FILTERS) {
    filters[f.id] = CAMERA_REFERENCE_PHOTO_URL;
  }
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

async function generateThumbnails(): Promise<CameraLookThumbnailSet> {
  if (cachedSet) return cachedSet;
  if (inflightPromise) return inflightPromise;

  inflightPromise = (async () => {
    const fallback = buildEmptySet();
    if (typeof document === 'undefined') return fallback;
    try {
      const img = await loadReferenceImage();
      const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
      const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);

      const base = document.createElement('canvas');
      base.width = THUMB_EDGE;
      base.height = THUMB_EDGE;
      const bctx = base.getContext('2d');
      if (!bctx) return fallback;
      bctx.imageSmoothingEnabled = true;
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(img, sx, sy, side, side, 0, 0, THUMB_EDGE, THUMB_EDGE);

      const baseUrl = base.toDataURL('image/jpeg', 0.9);
      const work = document.createElement('canvas');
      work.width = THUMB_EDGE;
      work.height = THUMB_EDGE;
      const wctx = work.getContext('2d');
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

      const effects: Record<PhotoEffectId, string> = {
        NONE: baseUrl,
        VIGNETTE: baseUrl,
        GRAIN: baseUrl,
        ABERRATION: baseUrl,
        BLOOM: baseUrl,
      };
      const effectList: PhotoEffectId[] = ['VIGNETTE', 'GRAIN', 'ABERRATION', 'BLOOM'];
      for (const ef of effectList) {
        wctx.clearRect(0, 0, THUMB_EDGE, THUMB_EDGE);
        wctx.drawImage(base, 0, 0);
        applyPhotoEffectsToCanvas(wctx, THUMB_EDGE, THUMB_EDGE, ef, ef === 'GRAIN' ? 0.85 : 0.78);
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
