import { createContext, useContext } from 'react';

export interface PredictiveReturnHandoff {
  progress: number;
  side: 'left' | 'right';
}

export interface PredictiveReturnPose {
  /** True while user is actively dragging an edge swipe-back gesture on a stack page. */
  active: boolean;
  /** Normalized 0..1 drag progress (smoothed via rAF spring). */
  progress: number;
  /** Which screen bezel originated the drag. */
  side: 'left' | 'right';
  /** True when the gesture was released without committing and is springing back to 0. */
  settling: boolean;
}

type PoseListener = (pose: PredictiveReturnPose) => void;

const IDLE_POSE: PredictiveReturnPose = {
  active: false,
  progress: 0,
  side: 'right',
  settling: false,
};

let currentPose: PredictiveReturnPose = IDLE_POSE;
const listeners = new Set<PoseListener>();

export function getPredictiveReturnPose(): PredictiveReturnPose {
  return currentPose;
}

export function setPredictiveReturnPose(next: PredictiveReturnPose): void {
  if (
    currentPose.active === next.active &&
    currentPose.settling === next.settling &&
    currentPose.side === next.side &&
    Math.abs(currentPose.progress - next.progress) < 0.0005
  ) {
    return;
  }
  currentPose = next;
  listeners.forEach((fn) => fn(currentPose));
}

export function resetPredictiveReturnPose(): void {
  setPredictiveReturnPose(IDLE_POSE);
}

/**
 * Silent reset used on gesture COMMIT so active/parent layers keep their exact dragged
 * DOM transform for seamless handoff into the page exit/restore transition.
 */
export function commitPredictiveReturnPose(): void {
  currentPose = IDLE_POSE;
}

export function subscribePredictiveReturn(fn: PoseListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Matches native KIGTTS `LocalPageActive`: true only for the active foreground layer
 * in the page stack so background/exiting layers ignore global shortcuts & back handlers.
 */
export const PageActiveContext = createContext<boolean>(true);

export function usePageActive(): boolean {
  return useContext(PageActiveContext);
}
