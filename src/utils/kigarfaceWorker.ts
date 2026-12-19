/// <reference lib="webworker" />
import {
  KigFaceTracker,
  type KigFaceModelBuffers,
  type TrackerFrameResult,
} from './kigarfaceTracker';

export type KigFaceWorkerRequest =
  | { type: 'init'; baseUrl: string }
  | {
      type: 'analyze';
      id: number;
      rgba: ArrayBuffer;
      width: number;
      height: number;
      nowMs: number;
      sampleSurface: boolean;
      singleFrame?: boolean;
    }
  | { type: 'reset' }
  | { type: 'close' };

export type KigFaceWorkerResponse =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'frame'; id: number; result: TrackerFrameResult };

let tracker: KigFaceTracker | null = null;
let initPromise: Promise<void> | null = null;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function initTracker(baseUrl: string): Promise<void> {
  if (tracker) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const modelBase = new URL('./assets/models/kigarface/', baseUrl).href;
    const wasmBase = new URL('./assets/ort/', baseUrl).href;
    const [metaRes, yunet, landmarks, poseSearch] = await Promise.all([
      fetch(`${modelBase}human-kig.json`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} fetching human-kig.json`);
        return r.json() as Promise<{ human_logit_threshold?: number }>;
      }),
      fetchBytes(`${modelBase}yunet-human.ort`),
      fetchBytes(`${modelBase}landmarks-routed-int8.ort`),
      fetchBytes(`${modelBase}pose-search-int8.ort`),
    ]);
    const buffers: KigFaceModelBuffers = {
      yunet,
      landmarks,
      poseSearch,
      humanLogitThreshold: typeof metaRes.human_logit_threshold === 'number' ? metaRes.human_logit_threshold : 1.4,
    };
    tracker = await KigFaceTracker.create(buffers, wasmBase);
  })();
  return initPromise;
}

self.onmessage = async (event: MessageEvent<KigFaceWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      await initTracker(msg.baseUrl);
      self.postMessage({ type: 'ready' } satisfies KigFaceWorkerResponse);
    } else if (msg.type === 'analyze') {
      if (!tracker) {
        self.postMessage({
          type: 'frame',
          id: msg.id,
          result: { faces: [], measured: false, width: msg.width, height: msg.height, inferenceMs: 0 },
        } satisfies KigFaceWorkerResponse);
        return;
      }
      const rgba = new Uint8ClampedArray(msg.rgba);
      const result = await tracker.analyze(
        rgba,
        msg.width,
        msg.height,
        msg.nowMs,
        msg.sampleSurface,
        Boolean(msg.singleFrame),
      );
      self.postMessage({ type: 'frame', id: msg.id, result } satisfies KigFaceWorkerResponse);
    } else if (msg.type === 'reset') {
      tracker?.reset();
    } else if (msg.type === 'close') {
      const t = tracker;
      tracker = null;
      initPromise = null;
      await t?.close();
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    } satisfies KigFaceWorkerResponse);
  }
};
