// Cross-platform gravity / tilt sensor mirroring native Android KIGTTS 1.0.2
// `rememberOnboardingTilt` (`OnboardingFlowers.kt`) & `WelcomeMotion.kt`.
// - Uses `devicemotion` (`accelerationIncludingGravity`) as primary source (zero gimbal lock,
//   matches Android `Sensor.TYPE_GRAVITY` / `TYPE_ACCELEROMETER`), with automatic
//   `deviceorientation` fallback for environments that only emit orientation events.
// - Normalizes iOS WebKit's inverted `accelerationIncludingGravity` axis sign to match Android.
// - Rotates sensor axes with `screen.orientation.angle` (0 / 90 / 180 / 270 deg).
// - Handles iOS 13–27 Safari / Standalone PWA `DeviceMotionEvent.requestPermission()`
//   inside a direct user gesture while staying zero-prompt on Android.

import { isIosDevice } from './iosViewportFix';

export interface GravityVec2 {
  x: number;
  y: number;
}

export interface GravityReading {
  /** Clamped [-1, 1] gravity vector in current display coordinates (Android TYPE_GRAVITY sign). */
  sample: GravityVec2;
  /** Smoothly interpolated gravity for decorative parallax (matches OnboardingFlowers tilt). */
  flowerTilt: GravityVec2;
  /** Relative offset from initial resting posture (matches characterTilt = sample - resting). */
  characterTilt: GravityVec2;
}

export type GravityPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

const GRAVITY_EARTH = 9.80665;
const DEG = Math.PI / 180;

type RequestPermissionFn = () => Promise<'granted' | 'denied'>;

interface Subscriber {
  onSample: (reading: GravityReading) => void;
  resting: GravityVec2 | null;
  flowerTilt: GravityVec2;
}

const subscribers = new Set<Subscriber>();
const permListeners = new Set<(state: GravityPermissionState) => void>();

let listening = false;
let gestureArmed = false;
let hasDeviceMotionGravity = false;
let filteredRaw: GravityVec2 | null = null;
let permissionState: GravityPermissionState = detectInitialPermission();

function getMotionRequestFn(): RequestPermissionFn | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { DeviceMotionEvent?: { requestPermission?: RequestPermissionFn } })
    .DeviceMotionEvent;
  return typeof ctor?.requestPermission === 'function' ? ctor.requestPermission.bind(ctor) : null;
}

function getOrientationRequestFn(): RequestPermissionFn | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: RequestPermissionFn } })
    .DeviceOrientationEvent;
  return typeof ctor?.requestPermission === 'function' ? ctor.requestPermission.bind(ctor) : null;
}

function detectInitialPermission(): GravityPermissionState {
  if (typeof window === 'undefined') return 'unsupported';
  const hasApi = 'DeviceMotionEvent' in window || 'DeviceOrientationEvent' in window;
  if (!hasApi) return 'unsupported';
  // Only mobile/touch platforms (specifically iOS 13–27 WebKit) require an explicit user-gesture prompt.
  // Never show an iOS motion-permission pill on desktop browsers without touch sensors.
  const isTouchCapable =
    isIosDevice() ||
    (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  if (isTouchCapable && (getMotionRequestFn() || getOrientationRequestFn())) {
    return 'prompt';
  }
  return 'granted';
}

function setPermissionState(next: GravityPermissionState): void {
  if (permissionState === next) return;
  permissionState = next;
  permListeners.forEach((cb) => cb(next));
}

export function getGravityPermissionState(): GravityPermissionState {
  return permissionState;
}

export function subscribeGravityPermission(cb: (state: GravityPermissionState) => void): () => void {
  permListeners.add(cb);
  cb(permissionState);
  return () => {
    permListeners.delete(cb);
  };
}

function getScreenRotationAngle(): 0 | 90 | 180 | 270 {
  if (typeof window === 'undefined') return 0;
  let raw = 0;
  if (typeof window.screen?.orientation?.angle === 'number') {
    raw = window.screen.orientation.angle;
  } else if (typeof (window as unknown as { orientation?: number }).orientation === 'number') {
    raw = (window as unknown as { orientation: number }).orientation;
  }
  const norm = ((Math.round(raw / 90) * 90) % 360 + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function rotateToDisplay(x: number, y: number): GravityVec2 {
  const angle = getScreenRotationAngle();
  // Exact match with OnboardingFlowers.kt Surface.ROTATION_0/90/180/270
  switch (angle) {
    case 90:
      return { x: -y, y: x };
    case 180:
      return { x: -x, y: -y };
    case 270:
      return { x: y, y: -x };
    default:
      return { x, y };
  }
}

function dispatchSample(sampleX: number, sampleY: number): void {
  // If passive events arrive on a platform that reported 'prompt', promote to 'granted' automatically
  if (permissionState === 'prompt') {
    setPermissionState('granted');
  }
  const sample: GravityVec2 = {
    x: clamp(sampleX, -1, 1),
    y: clamp(sampleY, -1, 1),
  };
  subscribers.forEach((sub) => {
    if (!sub.resting) {
      sub.resting = { x: sample.x, y: sample.y };
    }
    sub.flowerTilt = {
      x: sub.flowerTilt.x + (sample.x - sub.flowerTilt.x) * 0.18,
      y: sub.flowerTilt.y + (sample.y - sub.flowerTilt.y) * 0.18,
    };
    sub.onSample({
      sample,
      flowerTilt: { x: sub.flowerTilt.x, y: sub.flowerTilt.y },
      characterTilt: {
        x: sample.x - sub.resting.x,
        y: sample.y - sub.resting.y,
      },
    });
  });
}

function handleDeviceMotion(e: DeviceMotionEvent): void {
  const ag = e.accelerationIncludingGravity;
  if (!ag || typeof ag.x !== 'number' || typeof ag.y !== 'number') return;
  if (!Number.isFinite(ag.x) || !Number.isFinite(ag.y)) return;
  // Ignore degenerate zero-all samples emitted by some desktop browsers
  const az = typeof ag.z === 'number' && Number.isFinite(ag.z) ? ag.z : 0;
  if (ag.x === 0 && ag.y === 0 && az === 0) return;

  hasDeviceMotionGravity = true;
  // WebKit on iOS negates accelerationIncludingGravity compared to W3C / Android TYPE_GRAVITY
  const sign = isIosDevice() ? -1 : 1;
  const normX = (ag.x * sign) / GRAVITY_EARTH;
  const normY = (ag.y * sign) / GRAVITY_EARTH;

  // Gentle low-pass filter emulating Android hardware-fused Sensor.TYPE_GRAVITY
  if (!filteredRaw) {
    filteredRaw = { x: normX, y: normY };
  } else {
    filteredRaw = {
      x: filteredRaw.x + (normX - filteredRaw.x) * 0.28,
      y: filteredRaw.y + (normY - filteredRaw.y) * 0.28,
    };
  }

  const rotated = rotateToDisplay(filteredRaw.x, filteredRaw.y);
  dispatchSample(rotated.x, rotated.y);
}

function handleDeviceOrientation(e: DeviceOrientationEvent): void {
  // Prefer accelerationIncludingGravity (no gimbal lock near vertical holding posture)
  if (hasDeviceMotionGravity) return;
  if (typeof e.beta !== 'number' || typeof e.gamma !== 'number') return;
  if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;

  // Map W3C Euler angles (beta, gamma) to Android TYPE_GRAVITY sign convention:
  // upright (beta = 90, gamma = 0) -> (0, +1); tilt right edge down (gamma > 0) -> x < 0
  const gx = -Math.sin(e.gamma * DEG);
  const gy = Math.sin(e.beta * DEG);
  const rotated = rotateToDisplay(gx, gy);
  dispatchSample(rotated.x, rotated.y);
}

function handleOrientationChange(): void {
  filteredRaw = null;
  subscribers.forEach((sub) => {
    sub.resting = null;
  });
}

function attachListeners(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('devicemotion', handleDeviceMotion, { passive: true });
  window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
  window.addEventListener('orientationchange', handleOrientationChange, { passive: true });
  window.screen?.orientation?.addEventListener?.('change', handleOrientationChange);
}

function detachListeners(): void {
  if (!listening || typeof window === 'undefined') return;
  listening = false;
  hasDeviceMotionGravity = false;
  filteredRaw = null;
  window.removeEventListener('devicemotion', handleDeviceMotion);
  window.removeEventListener('deviceorientation', handleDeviceOrientation);
  window.removeEventListener('orientationchange', handleOrientationChange);
  window.screen?.orientation?.removeEventListener?.('change', handleOrientationChange);
}

/**
 * Request motion sensor permission on iOS 13–27 Safari / Standalone PWA.
 * MUST be invoked synchronously inside a user gesture handler (`click` / `touchend`).
 */
export function requestGravityPermission(): Promise<GravityPermissionState> {
  if (permissionState === 'granted' || permissionState === 'unsupported') {
    if (permissionState === 'granted' && subscribers.size > 0) attachListeners();
    return Promise.resolve(permissionState);
  }

  const reqMotion = getMotionRequestFn();
  const reqOrient = getOrientationRequestFn();
  if (!reqMotion && !reqOrient) {
    setPermissionState('granted');
    if (subscribers.size > 0) attachListeners();
    return Promise.resolve('granted');
  }

  // Trigger both synchronously within the same user-activation turn
  const promises: Promise<'granted' | 'denied'>[] = [];
  if (reqMotion) {
    try {
      promises.push(reqMotion().catch(() => 'denied'));
    } catch {
      promises.push(Promise.resolve('denied'));
    }
  }
  if (reqOrient) {
    try {
      promises.push(reqOrient().catch(() => 'denied'));
    } catch {
      promises.push(Promise.resolve('denied'));
    }
  }

  return Promise.all(promises).then((results) => {
    const granted = results.some((r) => r === 'granted');
    const next: GravityPermissionState = granted ? 'granted' : 'denied';
    setPermissionState(next);
    if (granted && subscribers.size > 0) {
      // Re-attach cleanly so newly permitted events start delivering right away
      detachListeners();
      attachListeners();
    }
    return next;
  });
}

function onGestureUnlock(): void {
  disarmGestureUnlock();
  if (permissionState === 'prompt') {
    void requestGravityPermission();
  }
}

function armGestureUnlock(): void {
  if (gestureArmed || permissionState !== 'prompt' || typeof window === 'undefined') return;
  gestureArmed = true;
  window.addEventListener('touchend', onGestureUnlock, { capture: true, passive: true });
  window.addEventListener('click', onGestureUnlock, { capture: true, passive: true });
}

function disarmGestureUnlock(): void {
  if (!gestureArmed || typeof window === 'undefined') return;
  gestureArmed = false;
  window.removeEventListener('touchend', onGestureUnlock, { capture: true });
  window.removeEventListener('click', onGestureUnlock, { capture: true });
}

/**
 * Subscribe to live gravity tilt updates. Automatically starts & stops global sensor
 * listeners based on active subscriber count (zero battery cost when inactive).
 */
export function subscribeGravityTilt(onSample: (reading: GravityReading) => void): () => void {
  const sub: Subscriber = {
    onSample,
    resting: null,
    flowerTilt: { x: 0, y: 0 },
  };
  subscribers.add(sub);
  if (permissionState === 'prompt') {
    armGestureUnlock();
  }
  if (permissionState !== 'denied' && permissionState !== 'unsupported') {
    attachListeners();
  }
  return () => {
    subscribers.delete(sub);
    if (subscribers.size === 0) {
      disarmGestureUnlock();
      detachListeners();
    }
  };
}
