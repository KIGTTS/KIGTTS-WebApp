import type { TrackedFace, TrackerFrameResult } from './kigarfaceTracker';
import type { KigFaceWorkerRequest, KigFaceWorkerResponse } from './kigarfaceWorker';

/**
 * Main-thread client managing the KIGARFACE Web Worker lifecycle with zero-copy Transferable
 * RGBA frames, strict 1-in-flight backpressure, and adaptive sticker tracking smoothing
 * (`StickerTrackingFilter.kt`).
 */
export class KigFaceWorkerClient {
  private worker: Worker | null = null;
  private ready = false;
  private failed = false;
  private inFlight = false;
  private nextId = 1;
  private pendingResolve: ((res: TrackerFrameResult) => void) | null = null;
  private initPromise: Promise<void> | null = null;

  get isReady(): boolean {
    return this.ready && !this.failed;
  }

  get isBusy(): boolean {
    return this.inFlight;
  }

  get hasFailed(): boolean {
    return this.failed;
  }

  async ensureReady(): Promise<void> {
    if (this.ready) return;
    if (this.failed) throw new Error('KIGARFACE tracker unavailable');
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const w = new Worker(new URL('./kigarfaceWorker.ts', import.meta.url), { type: 'module' });
        this.worker = w;
        let settled = false;

        w.onmessage = (event: MessageEvent<KigFaceWorkerResponse>) => {
          const msg = event.data;
          if (msg.type === 'ready') {
            this.ready = true;
            if (!settled) {
              settled = true;
              resolve();
            }
          } else if (msg.type === 'frame') {
            this.inFlight = false;
            const res = this.pendingResolve;
            this.pendingResolve = null;
            res?.(msg.result);
          } else if (msg.type === 'error') {
            this.inFlight = false;
            const res = this.pendingResolve;
            this.pendingResolve = null;
            if (!settled) {
              settled = true;
              this.failed = true;
              reject(new Error(msg.message));
            } else {
              res?.({ faces: [], measured: false, width: 0, height: 0, inferenceMs: 0 });
            }
          }
        };

        w.onerror = (ev) => {
          this.inFlight = false;
          this.failed = true;
          const res = this.pendingResolve;
          this.pendingResolve = null;
          res?.({ faces: [], measured: false, width: 0, height: 0, inferenceMs: 0 });
          if (!settled) {
            settled = true;
            reject(new Error(ev.message || 'Worker error'));
          }
        };

        const baseUrl = new URL('./', window.location.href).href;
        w.postMessage({ type: 'init', baseUrl } satisfies KigFaceWorkerRequest);
      } catch (err) {
        this.failed = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    return this.initPromise;
  }

  /**
   * Transfer an RGBA frame buffer to the worker (caller must not reuse `rgba` after calling).
   * Returns `null` immediately if a frame is already being analyzed (drops excess frames cleanly).
   */
  analyze(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    nowMs: number,
    sampleSurface: boolean,
    singleFrame = false,
  ): Promise<TrackerFrameResult> | null {
    if (!this.ready || !this.worker || this.failed || this.inFlight) return null;
    this.inFlight = true;
    const id = this.nextId++;
    const buf =
      rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
        ? rgba.buffer
        : rgba.slice().buffer;
    return new Promise<TrackerFrameResult>((resolve) => {
      this.pendingResolve = resolve;
      const msg: KigFaceWorkerRequest = {
        type: 'analyze',
        id,
        rgba: buf as ArrayBuffer,
        width,
        height,
        nowMs,
        sampleSurface,
        singleFrame,
      };
      this.worker!.postMessage(msg, [buf as ArrayBuffer]);
    });
  }

  reset(): void {
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'reset' } satisfies KigFaceWorkerRequest);
    }
  }

  dispose(): void {
    const w = this.worker;
    this.worker = null;
    this.ready = false;
    this.inFlight = false;
    this.initPromise = null;
    this.pendingResolve = null;
    if (w) {
      try {
        w.postMessage({ type: 'close' } satisfies KigFaceWorkerRequest);
      } catch {
        // ignore
      }
      w.terminate();
    }
  }
}

// ---------------------------------------------------------------------------
// Exact port of `StickerTrackingFilter.kt` (smooths jitter without lag)
// ---------------------------------------------------------------------------

interface FilterSample {
  face: TrackedFace;
  timeMs: number;
}

export class StickerTrackingFilter {
  private static readonly MAX_GAP_MS = 250;
  private readonly samples = new Map<number, FilterSample>();

  reset(): void {
    this.samples.clear();
  }

  update(faces: TrackedFace[], timeMs: number): TrackedFace[] {
    for (const [id, s] of this.samples) {
      if (timeMs - s.timeMs > StickerTrackingFilter.MAX_GAP_MS) {
        this.samples.delete(id);
      }
    }
    const visible =
      faces.length < 2
        ? faces
        : faces.filter((face) => !faces.some((other) => other !== face && this.containsSmallFace(other, face)));

    return visible.map((face) => {
      const prev = this.samples.get(face.id);
      const elapsed = prev ? timeMs - prev.timeMs : -1;
      const shown =
        prev && elapsed >= 1 && elapsed <= StickerTrackingFilter.MAX_GAP_MS
          ? this.smooth(prev.face, face, elapsed)
          : face;
      this.samples.set(face.id, { face: shown, timeMs });
      return shown;
    });
  }

  private containsSmallFace(larger: TrackedFace, smaller: TrackedFace): boolean {
    const eyeDist = Math.hypot(larger.rightEye.x - larger.leftEye.x, larger.rightEye.y - larger.leftEye.y);
    if (larger.opacity < 0.5 || eyeDist <= 1) return false;
    const ow = larger.right - larger.left;
    const oh = larger.bottom - larger.top;
    const iw = smaller.right - smaller.left;
    const ih = smaller.bottom - smaller.top;
    const area = iw * ih;
    if (area <= 0 || area > ow * oh * 0.35) return false;
    const scx = (smaller.left + smaller.right) * 0.5;
    const scy = (smaller.top + smaller.bottom) * 0.5;
    if (scx < larger.left || scx > larger.right || scy < larger.top || scy > larger.bottom) return false;
    const ox = Math.min(larger.right, smaller.right) - Math.max(larger.left, smaller.left);
    const oy = Math.min(larger.bottom, smaller.bottom) - Math.max(larger.top, smaller.top);
    return ox * oy >= area * 0.9;
  }

  private smooth(prev: TrackedFace, next: TrackedFace, elapsedMs: number): TrackedFace {
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const movement = Math.max(
      Math.abs(prev.left - next.left),
      Math.abs(prev.top - next.top),
      Math.abs(prev.right - next.right),
      Math.abs(prev.bottom - next.bottom),
      dist(prev.leftEye, next.leftEye),
      dist(prev.rightEye, next.rightEye),
      dist(prev.nose, next.nose),
      dist(prev.leftMouth, next.leftMouth),
      dist(prev.rightMouth, next.rightMouth),
    );
    const prevW = prev.right - prev.left;
    const nextW = next.right - next.left;
    const speed = ((movement / Math.max(1, prevW, nextW)) * 1000) / elapsedMs;
    const motion = Math.max(0, Math.min(1, (speed - 0.35) / 1.65));
    const tau = 110 + (18 - 110) * motion;
    const weight = 1 - Math.exp(-elapsedMs / tau);
    const mix = (a: number, b: number) => a + (b - a) * weight;
    const mixPt = (a: TrackedFace['leftEye'], b: TrackedFace['leftEye']) => ({
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      confidence: b.confidence,
    });
    return {
      ...next,
      left: mix(prev.left, next.left),
      top: mix(prev.top, next.top),
      right: mix(prev.right, next.right),
      bottom: mix(prev.bottom, next.bottom),
      leftEye: mixPt(prev.leftEye, next.leftEye),
      rightEye: mixPt(prev.rightEye, next.rightEye),
      nose: mixPt(prev.nose, next.nose),
      leftMouth: mixPt(prev.leftMouth, next.leftMouth),
      rightMouth: mixPt(prev.rightMouth, next.rightMouth),
    };
  }
}
