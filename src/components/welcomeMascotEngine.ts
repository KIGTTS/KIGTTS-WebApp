// Exact Web port of native KIGTTS 1.0.2 interactive mascot engine:
// WelcomeIllustration.kt, WelcomeMotion.kt, WelcomeStrands.kt, WelcomeLids.kt,
// WelcomeMesh.kt, WelcomeProjection.kt, and WelcomeRenderer.kt.
// Renders directly from public/assets/onboarding/welcome.svg onto HiDPI Canvas 2D
// with per-vertex Bézier skinning (zero triangle seams, crisp vector rendering).

export const WELCOME_ART_WIDTH = 1536;
export const WELCOME_ART_HEIGHT = 1024;
export const WELCOME_ART_ASPECT = WELCOME_ART_WIDTH / WELCOME_ART_HEIGHT;

const DEG = 0.01745329252; // Math.PI / 180

export interface Vec2 {
  x: number;
  y: number;
}

export type WelcomeStrandId =
  | 'EAR_L'
  | 'EAR_R'
  | 'LOCK_L'
  | 'LOCK_R'
  | 'REAR_L'
  | 'REAR_R'
  | 'BANG_L'
  | 'BANG_M'
  | 'BANG_R';

export type WelcomePart =
  | 'BODY'
  | 'COAT'
  | 'HOOD'
  | 'HEAD'
  | 'ARM'
  | 'ZIPPER'
  | 'LEFT_HAIR'
  | 'RIGHT_HAIR'
  | 'LEFT_EAR'
  | 'RIGHT_EAR'
  | 'LEFT_LOCK'
  | 'RIGHT_LOCK'
  | 'LEFT_BANG'
  | 'MID_BANG'
  | 'RIGHT_BANG';

const PART_STRAND: Partial<Record<WelcomePart, WelcomeStrandId>> = {
  LEFT_HAIR: 'REAR_L',
  RIGHT_HAIR: 'REAR_R',
  LEFT_EAR: 'EAR_L',
  RIGHT_EAR: 'EAR_R',
  LEFT_LOCK: 'LOCK_L',
  RIGHT_LOCK: 'LOCK_R',
  LEFT_BANG: 'BANG_L',
  MID_BANG: 'BANG_M',
  RIGHT_BANG: 'BANG_R',
};

interface StrandSpec {
  id: WelcomeStrandId;
  index: number;
  root: Vec2;
  hinge: Vec2;
  tip: Vec2;
  axis: Vec2;
  length: number;
  rootHz: number;
  tipHz: number;
  damping: number;
  wind: number;
  impulse: number;
  nod: number;
  period: number;
  phase: number;
}

function makeStrand(
  id: WelcomeStrandId,
  index: number,
  rx: number,
  ry: number,
  hx: number,
  hy: number,
  tx: number,
  ty: number,
  rootHz: number,
  tipHz: number,
  damping: number,
  wind: number,
  impulse: number,
  nod: number,
  period: number,
  phase: number,
): StrandSpec {
  const dx = tx - rx;
  const dy = ty - ry;
  const length = Math.hypot(dx, dy) || 1;
  return {
    id,
    index,
    root: { x: rx, y: ry },
    hinge: { x: hx, y: hy },
    tip: { x: tx, y: ty },
    axis: { x: dx / length, y: dy / length },
    length,
    rootHz,
    tipHz,
    damping,
    wind,
    impulse,
    nod,
    period,
    phase,
  };
}

const STRANDS: StrandSpec[] = [
  makeStrand('EAR_L', 0, 862, 86, 716, 297, 529, 506, 1.38, 1.1, 0.55, 0.88, 1.13, -0.5, 1.12, 0.1),
  makeStrand('EAR_R', 1, 1098, 73, 1274, 274, 1452, 521, 1.22, 1.0, 0.54, 0.96, 1.2, 0.47, 1.04, 1.1),
  makeStrand('LOCK_L', 2, 865, 210, 860, 571, 752, 892, 1.31, 1.02, 0.56, 1.04, 1.14, -0.25, 1.17, -0.35),
  makeStrand('LOCK_R', 3, 1117, 233, 1173, 446, 1122, 652, 1.57, 1.2, 0.58, 1.48, 1.49, 0.27, 1.31, 0.5),
  makeStrand('REAR_L', 4, 783, 567, 567, 781, 420, 1001, 0.97, 0.79, 0.59, 1.65, 1.46, -0.5, 0.94, -0.85),
  makeStrand('REAR_R', 5, 1196, 549, 1348, 767, 1490, 1001, 1.03, 0.87, 0.54, 1.7, 1.52, 0.51, 1.04, 1.16),
  makeStrand('BANG_L', 6, 948, 177, 939, 304, 984, 392, 1.83, 1.42, 0.59, 1.95, 2.2, -0.37, 1.49, -0.48),
  makeStrand('BANG_M', 7, 987, 190, 997, 286, 1016, 362, 2.16, 1.6, 0.61, 1.73, 2.01, 0.28, 1.67, 0.65),
  makeStrand('BANG_R', 8, 1042, 204, 1073, 260, 1119, 336, 1.72, 1.33, 0.57, 2.18, 2.31, 0.42, 1.42, 1.21),
];

const STRAND_MAP: Record<WelcomeStrandId, StrandSpec> = Object.fromEntries(
  STRANDS.map((s) => [s.id, s]),
) as Record<WelcomeStrandId, StrandSpec>;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smooth(start: number, end: number, value: number): number {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

function strandWeights(s: StrandSpec, px: number, py: number): [number, number] {
  if (s.id === 'REAR_L' || s.id === 'REAR_R') {
    return [smooth(s.root.y + 5, s.hinge.y, py), smooth(s.hinge.y + 4, 888, py)];
  }
  const along = (sx: number, sy: number, ex: number, ey: number): number => {
    const dx = ex - sx;
    const dy = ey - sy;
    const d2 = dx * dx + dy * dy;
    return d2 > 0 ? ((px - sx) * dx + (py - sy) * dy) / d2 : 0;
  };
  let seam = 1;
  if (s.id === 'BANG_L' || s.id === 'BANG_M') seam = smooth(257, 329, py);
  else if (s.id === 'BANG_R') seam = smooth(207, 264, py);
  return [
    smooth(0.14, 1.01, along(s.root.x, s.root.y, s.hinge.x, s.hinge.y)) * seam,
    smooth(0.01, 0.97, along(s.hinge.x, s.hinge.y, s.tip.x, s.tip.y)),
  ];
}

// ---------------------------------------------------------------------------
// Springs, Strand Chains & Full WelcomeMotion Physics (`WelcomeMotion.kt`)
// ---------------------------------------------------------------------------

class WelcomeSpring {
  value = 0;
  velocity = 0;
  constructor(
    private stiffness: number,
    private damping: number,
  ) {}

  step(target: number, dt: number, reduceMotion: boolean): number {
    if (reduceMotion) {
      this.value = target;
      this.velocity = 0;
    } else {
      this.velocity += ((target - this.value) * this.stiffness - this.damping * this.velocity) * dt;
      this.value += this.velocity * dt;
    }
    return this.value;
  }
}

function oscillator(hz: number, damping: number): WelcomeSpring {
  const w = 2 * Math.PI * hz;
  return new WelcomeSpring(w * w, 2 * w * damping);
}

class WelcomeChain {
  private root: WelcomeSpring;
  private tip: WelcomeSpring;

  constructor(private strand: StrandSpec) {
    this.root = oscillator(strand.rootHz, strand.damping);
    this.tip = oscillator(strand.tipHz, strand.damping * 0.94);
  }

  step(t: number, dt: number, driveX: number, driveY: number, lean: number, reduce: boolean): Vec2 {
    const wave = (rate: number, phase: number) => (reduce ? 0 : Math.sin(t * rate + phase));
    const s = this.strand;
    const breeze = s.wind * (0.78 * wave(s.period, s.phase) + 0.32 * wave(s.period * 1.78, s.phase - 0.69));
    const up = this.root.step(
      clamp(s.impulse * driveX + s.nod * driveY + lean + breeze, -4.5, 4.5),
      dt,
      reduce,
    );
    const tipWind = s.wind * 0.35 * wave(s.period * 1.37, s.phase - 0.92);
    const down = this.tip.step(
      clamp(0.66 * up - 0.12 * this.root.velocity + 0.15 * s.impulse * driveX + tipWind, -3.7, 3.7),
      dt,
      reduce,
    );
    return { x: up, y: down };
  }
}

export interface WelcomePose {
  alpha: number;
  entranceY: number;
  aim: Vec2;
  head: Vec2;
  headRoll: number;
  gaze: Vec2;
  bodyShift: Vec2;
  bodyRoll: number;
  strandAngles: Vec2[];
  armRoll: number;
  elbow: number;
  wrist: number;
  cuff: number;
  sleeve: number;
  breath: number;
  leftEar: number;
  rightEar: number;
  leftStretch: number;
  rightStretch: number;
  zipper: number;
  eyeOpen: number;
  rightEyeOpen: number;
  squeeze: boolean;
}

export function neutralPose(): WelcomePose {
  return {
    alpha: 1,
    entranceY: 0,
    aim: { x: 0, y: 0 },
    head: { x: 0, y: 0 },
    headRoll: 0,
    gaze: { x: 0, y: 0 },
    bodyShift: { x: 0, y: 0 },
    bodyRoll: 0,
    strandAngles: STRANDS.map(() => ({ x: 0, y: 0 })),
    armRoll: 0,
    elbow: 0,
    wrist: 0,
    cuff: 0,
    sleeve: 0,
    breath: 0,
    leftEar: 0,
    rightEar: 0,
    leftStretch: 0,
    rightStretch: 0,
    zipper: 0,
    eyeOpen: 1,
    rightEyeOpen: 1,
    squeeze: false,
  };
}

const BLINK_STARTS = [1.85, 5.32, 5.76, 9.42, 13.18];

export function hitWelcomePart(pos: Vec2): WelcomePart | null {
  if (pos.x < 80 || pos.x > 1540 || pos.y < 8 || pos.y > 1140) return null;
  if (pos.x >= 510 && pos.x <= 830 && pos.y >= 145 && pos.y <= 535) return 'LEFT_EAR';
  if (pos.x >= 1170 && pos.x <= 1510 && pos.y >= 145 && pos.y <= 560) return 'RIGHT_EAR';
  if (pos.x >= 1048 && pos.x <= 1130 && pos.y >= 731 && pos.y <= 850) return 'ZIPPER';
  return 'BODY';
}

export class WelcomeMotion {
  pose: WelcomePose = { ...neutralPose(), alpha: 0 };
  private held: Vec2 | null = null;
  private hoverPos: Vec2 | null = null;
  private anchor: Vec2 = { x: 0, y: 0 };
  private part: WelcomePart = 'BODY';
  private aim: Vec2 = { x: 0, y: 0 };
  private restingGravity: Vec2 = { x: 0, y: 0 };
  private stableSample: Vec2 = { x: 0, y: 0 };
  private stillTime = 0;
  private age = 0;
  private releaseAge = -Infinity;
  private pullAngle = 0;
  private pullSpeed = 0;
  private pullBias = 0;

  private headX = oscillator(1.28, 0.92);
  private headY = oscillator(1.39, 0.94);
  private roll = oscillator(1.18, 0.86);
  private rise = oscillator(0.88, 0.94);
  private irisX = oscillator(3.15, 0.93);
  private irisY = oscillator(3.05, 0.92);
  private torso = oscillator(0.81, 0.88);
  private leftEarSpring = new WelcomeSpring(116, 10);
  private rightEarSpring = new WelcomeSpring(95, 9);
  private leftStretchSpring = new WelcomeSpring(114, 12);
  private rightStretchSpring = new WelcomeSpring(98, 11);
  private chains = STRANDS.map((s) => new WelcomeChain(s));
  private arm = oscillator(1.02, 0.78);
  private elbow = oscillator(1.23, 0.71);
  private wrist = oscillator(1.58, 0.54);
  private cuff = oscillator(1.71, 0.46);
  private sleeve = oscillator(1.15, 0.68);

  press(pos: Vec2): WelcomePart | null {
    const hit = hitWelcomePart(pos);
    if (!hit) return null;
    this.anchor = pos;
    this.held = pos;
    this.part = hit;
    if (hit === 'ZIPPER') {
      this.pullBias = this.pullAngle - this.pinAngle(pos);
    }
    return hit;
  }

  drag(pos: Vec2): void {
    this.held = pos;
  }

  hover(pos: Vec2 | null): void {
    this.hoverPos = pos;
  }

  release(): void {
    if (this.held !== null && (this.part === 'LEFT_EAR' || this.part === 'RIGHT_EAR')) {
      this.releaseAge = this.age;
    }
    this.held = null;
  }

  get activePart(): WelcomePart | null {
    return this.held ? this.part : null;
  }

  private pinAngle(p: Vec2): number {
    return Math.atan2(
      1085.5 + this.pose.bodyShift.x - p.x,
      Math.max(3, p.y - 735 - this.pose.bodyShift.y),
    );
  }

  private tugLength(hand: Vec2, root: Vec2): number {
    const dHand = Math.hypot(hand.x - root.x, hand.y - root.y);
    const dAnchor = Math.hypot(this.anchor.x - root.x, this.anchor.y - root.y);
    return clamp(dHand - dAnchor, -35, 56);
  }

  private tugAngle(hand: Vec2, root: Vec2): number {
    const bx = this.anchor.x - root.x;
    const by = this.anchor.y - root.y;
    const ax = hand.x - root.x;
    const ay = hand.y - root.y;
    const cross = bx * ay - by * ax;
    const dot = bx * ax + by * ay;
    return clamp((Math.atan2(cross, dot) * 180) / Math.PI, -17, 17);
  }

  private tiltAim(value: number, range: number): number {
    return Math.sign(value) * clamp((Math.abs(value) - 0.022) / range, 0, 1);
  }

  private openness(time: number): number {
    const releaseTime = time - this.releaseAge;
    if (releaseTime >= 0 && releaseTime <= 0.137) {
      const t = clamp((releaseTime - 0.001) / 0.136, 0, 1);
      return t * t * (3 - 2 * t);
    }
    if (time < 0) return 1;
    const phase = time % 16;
    const start = BLINK_STARTS.find((s) => phase >= s && phase <= s + 0.265);
    if (start === undefined) return 1;
    const elapsed = phase - start;
    const closed =
      elapsed < 0.098
        ? elapsed / 0.098
        : elapsed < 0.129
          ? 1
          : 1 - (elapsed - 0.129) / 0.136;
    return 1 - closed * closed * (3 - 2 * closed);
  }

  step(dt: number, gravity: Vec2, reduceMotion: boolean): WelcomePose {
    this.age += dt;
    const progress = reduceMotion ? 1 : clamp(this.age / 0.52, 0, 1);
    const remaining = 1 - progress;
    const entrance = remaining * remaining * (3 * remaining - 2);
    const hand = this.held;
    const position = hand ?? this.hoverPos;

    const dgX = gravity.x - this.stableSample.x;
    const dgY = gravity.y - this.stableSample.y;
    if (dgX * dgX + dgY * dgY > 0.045 * 0.045) {
      this.stableSample = { x: gravity.x, y: gravity.y };
      this.stillTime = 0;
    } else {
      this.stillTime = Math.min(3.1, this.stillTime + dt);
    }
    const settled = this.stillTime >= 3;
    const restAlpha = 1 - Math.exp(-dt / (settled ? 0.52 : 2.1));
    this.restingGravity = {
      x: this.restingGravity.x + (gravity.x - this.restingGravity.x) * restAlpha,
      y: this.restingGravity.y + (gravity.y - this.restingGravity.y) * restAlpha,
    };
    const moveX = gravity.x - this.restingGravity.x;
    const moveY = gravity.y - this.restingGravity.y;

    const target: Vec2 =
      position === null
        ? {
            x: this.tiltAim(moveX, 0.32),
            y: this.tiltAim(-moveY, 0.22) + 0.58 * entrance,
          }
        : {
            x: clamp((position.x - 986) / (position.x < 986 ? 550 : 460), -1, 1),
            y: clamp((position.y - 392) / (position.y < 392 ? 350 : 430), -1, 1),
          };

    const ease = (value: number, goal: number): number => {
      const time =
        position !== null
          ? 0.065
          : Math.abs(goal) >= Math.abs(value) && value * goal >= 0
            ? 0.13
            : settled
              ? 0.24
              : 0.52;
      return reduceMotion ? goal : value + (goal - value) * (1 - Math.exp(-dt / time));
    };

    this.aim = { x: ease(this.aim.x, target.x), y: ease(this.aim.y, target.y) };

    const wave = (rate: number, phase = 0) => (reduceMotion ? 0 : Math.sin(this.age * rate + phase));
    const sway = wave(0.77);
    const breath = 0.85 * wave(1.42) + 0.15 * wave(2.84, -0.9);
    const head: Vec2 = {
      x: this.headX.step(this.aim.x + 0.05 * wave(0.73) + 0.018 * wave(1.61), dt, reduceMotion),
      y: this.headY.step(this.aim.y + 0.044 * wave(0.89) + 0.016 * wave(1.42), dt, reduceMotion),
    };
    const gaze: Vec2 = {
      x: this.irisX.step(this.aim.x + 0.052 * wave(1.65), dt, reduceMotion),
      y: this.irisY.step(this.aim.y + 0.045 * wave(1.14, 0.8), dt, reduceMotion),
    };
    const headVelocity = this.headX.velocity;

    const leftGrip = hand && this.part === 'LEFT_EAR' ? hand : null;
    const rightGrip = hand && this.part === 'RIGHT_EAR' ? hand : null;
    const leftRoot: Vec2 = { x: 862, y: 86 };
    const rightRoot: Vec2 = { x: 1098, y: 73 };
    const leftTarget = leftGrip ? this.tugAngle(leftGrip, leftRoot) : 0;
    const rightTarget = rightGrip ? this.tugAngle(rightGrip, rightRoot) : 0;

    const armSpeed = this.arm.velocity;
    const sleeveSpeed = this.sleeve.velocity;
    const torsoSpeed = this.torso.velocity;

    const armRoll = this.arm.step(
      -0.3 * head.y + 0.16 * head.x + 0.72 * wave(1.12) + 0.25 * wave(0.54),
      dt,
      reduceMotion,
    );
    const torsoRoll = this.torso.step(
      0.98 * head.x + 0.22 * wave(0.77, -0.3) + 0.075 * wave(1.37, 0.6),
      dt,
      reduceMotion,
    );
    const elbowAngle = this.elbow.step(
      -0.27 * armRoll - 0.21 * this.arm.velocity + 0.4 * wave(1.43, 0.28),
      dt,
      reduceMotion,
    );
    const sleeveAngle = this.sleeve.step(
      -0.23 * head.x + 0.6 * wave(1.34, -0.72) + 0.25 * breath,
      dt,
      reduceMotion,
    );

    const clothAcceleration =
      -(
        1.65 * 0.77 * 0.77 * sway +
        0.3 * (0.85 * 1.42 * 1.42 * wave(1.42) + 0.15 * 2.84 * 2.84 * wave(2.84, -0.9))
      ) +
      (301 * DEG * (this.torso.velocity - torsoSpeed)) / dt;
    const garment = clamp(
      clothAcceleration / 83 +
        (0.25 * (this.arm.velocity - armSpeed)) / dt -
        (0.36 * (this.sleeve.velocity - sleeveSpeed)) / dt,
      -6,
      6,
    );

    const controlled = hand !== null && this.part === 'ZIPPER';
    const goal = controlled ? clamp(this.pinAngle(hand) + this.pullBias, -0.72, 0.72) : 0;
    const torque = controlled
      ? 290 * (goal - this.pullAngle) - 24 * this.pullSpeed
      : garment - 44 * Math.sin(this.pullAngle + torsoRoll * DEG) - 2.5 * this.pullSpeed;
    if (reduceMotion) {
      this.pullAngle = goal;
      this.pullSpeed = 0;
    } else {
      this.pullSpeed = clamp(this.pullSpeed + torque * dt, -4.8, 4.8);
      this.pullAngle += this.pullSpeed * dt;
      if (Math.abs(this.pullAngle) > 0.84) {
        this.pullAngle = clamp(this.pullAngle, -0.84, 0.84);
        this.pullSpeed *= -0.15;
      }
    }

    const headRoll = this.roll.step(
      0.37 * head.x + 0.08 * head.y + 0.28 * sway + 0.12 * wave(1.38),
      dt,
      reduceMotion,
    );
    const bodyShift: Vec2 = {
      x: 1.65 * sway + 0.3 * breath,
      y: -3.15 * breath + this.rise.step(1.65 * head.y + 0.24 * wave(0.93, -0.62), dt, reduceMotion),
    };
    const driveX = clamp(headVelocity, -2.7, 2.7);
    const driveY = clamp(this.headY.velocity, -2.45, 2.45);
    const lean = 0.23 * this.roll.velocity + 0.14 * head.x + 0.12 * this.torso.velocity;

    this.pose = {
      alpha: Math.min(1, progress * 2.4),
      entranceY: entrance,
      aim: this.aim,
      head,
      gaze,
      headRoll,
      bodyShift,
      bodyRoll: torsoRoll,
      strandAngles: this.chains.map((c) => c.step(this.age, dt, driveX, driveY, lean, reduceMotion)),
      armRoll,
      elbow: elbowAngle,
      wrist: this.wrist.step(
        -0.38 * elbowAngle - 0.42 * this.elbow.velocity - 0.26 * this.arm.velocity + 0.47 * wave(1.87),
        dt,
        reduceMotion,
      ),
      cuff: this.cuff.step(
        -0.91 * this.arm.velocity - 0.68 * this.elbow.velocity + 0.64 * wave(1.66),
        dt,
        reduceMotion,
      ),
      sleeve: sleeveAngle,
      breath,
      leftEar: this.leftEarSpring.step(leftTarget, dt, reduceMotion),
      rightEar: this.rightEarSpring.step(rightTarget, dt, reduceMotion),
      leftStretch: this.leftStretchSpring.step(leftGrip ? this.tugLength(leftGrip, leftRoot) : 0, dt, reduceMotion),
      rightStretch: this.rightStretchSpring.step(rightGrip ? this.tugLength(rightGrip, rightRoot) : 0, dt, reduceMotion),
      zipper: this.pullAngle / DEG,
      eyeOpen: reduceMotion ? 1 : this.openness(this.age),
      rightEyeOpen: reduceMotion ? 1 : this.openness(this.age - 0.008),
      squeeze: hand !== null && (this.part === 'LEFT_EAR' || this.part === 'RIGHT_EAR'),
    };
    return this.pose;
  }
}

// ---------------------------------------------------------------------------
// SVG Path Parsing & Pre-bound Vector Rig (`WelcomeIllustration.kt` + `WelcomeMesh.kt`)
// ---------------------------------------------------------------------------

// Ops: 0 = M, 1 = L, 2 = C, 3 = Z
const OP_M = 0;
const OP_L = 1;
const OP_C = 2;
const OP_Z = 3;

interface ParsedPathData {
  ops: Uint8Array;
  coords: Float32Array;
}

const PATH_TOKEN_RE = /[MLCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

function parseSvgPathData(d: string): ParsedPathData {
  const tokens = d.match(PATH_TOKEN_RE) ?? [];
  const ops: number[] = [];
  const coords: number[] = [];
  let i = 0;
  let cmd = '';

  const readNum = (): number => parseFloat(tokens[i++] ?? '0');

  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[MLCZ]$/i.test(tok)) {
      cmd = tok.toUpperCase();
      i++;
      if (cmd === 'Z') {
        ops.push(OP_Z);
        continue;
      }
    }
    if (cmd === 'M') {
      ops.push(OP_M);
      coords.push(readNum(), readNum());
      cmd = 'L'; // Subsequent coordinate pairs after M are implicit L
    } else if (cmd === 'L') {
      ops.push(OP_L);
      coords.push(readNum(), readNum());
    } else if (cmd === 'C') {
      ops.push(OP_C);
      coords.push(readNum(), readNum(), readNum(), readNum(), readNum(), readNum());
    } else {
      i++;
    }
  }
  return { ops: new Uint8Array(ops), coords: new Float32Array(coords) };
}

interface StaticPathItem {
  path2d: Path2D;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

interface StrandDeformPath {
  ops: Uint8Array;
  coords: Float32Array;
  wx: Float32Array;
  wy: Float32Array;
  grip: Float32Array;
  rx: Float32Array;
  ry: Float32Array;
  hx: Float32Array;
  hy: Float32Array;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

interface ArmDeformPath {
  ops: Uint8Array;
  coords: Float32Array;
  shX: Float32Array;
  shY: Float32Array;
  elX: Float32Array;
  elY: Float32Array;
  wrX: Float32Array;
  wrY: Float32Array;
  cuff: Float32Array;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

interface CoatDeformPath {
  ops: Uint8Array;
  coords: Float32Array;
  slX: Float32Array;
  slY: Float32Array;
  hem: Float32Array;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

interface MorphedLidPath {
  ops: Uint8Array;
  openCoords: Float32Array;
  closedCoords: Float32Array;
  fill: string;
}

interface WelcomeEyeRig {
  white: StaticPathItem[];
  iris: StaticPathItem[];
  squeezed: StaticPathItem[];
  rimClip: Path2D | null;
  aperture: MorphedLidPath;
  crease: MorphedLidPath;
  lash: MorphedLidPath;
  glint: MorphedLidPath | null;
}

interface WelcomeLayerRig {
  part: WelcomePart;
  strand?: StrandSpec;
  clipPath?: Path2D | null;
  staticPaths?: StaticPathItem[];
  strandPaths?: StrandDeformPath[];
  armPaths?: ArmDeformPath[];
  coatPaths?: CoatDeformPath[];
}

export interface WelcomeRig {
  layers: WelcomeLayerRig[];
  eyes: [WelcomeEyeRig, WelcomeEyeRig];
}

function buildStrandPath(
  d: string,
  fill: string | null,
  stroke: string | null,
  strokeWidth: number,
  strand: StrandSpec,
): StrandDeformPath {
  const { ops, coords } = parseSvgPathData(d);
  const n = coords.length >> 1;
  const wx = new Float32Array(n);
  const wy = new Float32Array(n);
  const grip = new Float32Array(n);
  const rx = new Float32Array(n);
  const ry = new Float32Array(n);
  const hx = new Float32Array(n);
  const hy = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const px = coords[i * 2];
    const py = coords[i * 2 + 1];
    const [w0, w1] = strandWeights(strand, px, py);
    wx[i] = w0;
    wy[i] = w1;
    const dx = px - strand.root.x;
    const dy = py - strand.root.y;
    rx[i] = dx;
    ry[i] = dy;
    hx[i] = px - strand.hinge.x;
    hy[i] = py - strand.hinge.y;
    grip[i] = smooth(0.24, 0.76, (dx * strand.axis.x + dy * strand.axis.y) / strand.length);
  }
  return { ops, coords, wx, wy, grip, rx, ry, hx, hy, fill, stroke, strokeWidth };
}

function mound(px: number, py: number, x: number, y: number, rx: number, ry: number): number {
  const dx = (px - x) / rx;
  const dy = (py - y) / ry;
  return Math.exp(-dx * dx - dy * dy);
}

function buildArmPath(
  d: string,
  fill: string | null,
  stroke: string | null,
  strokeWidth: number,
): ArmDeformPath {
  const { ops, coords } = parseSvgPathData(d);
  const n = coords.length >> 1;
  const shX = new Float32Array(n);
  const shY = new Float32Array(n);
  const elX = new Float32Array(n);
  const elY = new Float32Array(n);
  const wrX = new Float32Array(n);
  const wrY = new Float32Array(n);
  const cuff = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const px = coords[i * 2];
    const py = coords[i * 2 + 1];
    const sw = (1 - smooth(609, 821, px)) * DEG;
    shX[i] = (659 - py) * sw;
    shY[i] = (px - 801) * sw;
    const ew = (1 - smooth(434, 618, px)) * DEG;
    elX[i] = (563 - py) * ew;
    elY[i] = (px - 496) * ew;
    const ww = (1 - smooth(216, 346, px)) * DEG;
    wrX[i] = (456 - py) * ww;
    wrY[i] = (px - 261) * ww;
    cuff[i] = mound(px, py, 682, 667, 62, 119) + 0.48 * mound(px, py, 263, 473, 46, 71);
  }
  return { ops, coords, shX, shY, elX, elY, wrX, wrY, cuff, fill, stroke, strokeWidth };
}

function buildCoatPath(
  d: string,
  fill: string | null,
  stroke: string | null,
  strokeWidth: number,
): CoatDeformPath {
  const { ops, coords } = parseSvgPathData(d);
  const n = coords.length >> 1;
  const slX = new Float32Array(n);
  const slY = new Float32Array(n);
  const hem = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const px = coords[i * 2];
    const py = coords[i * 2 + 1];
    const slw = smooth(1100, 1229, px) * smooth(677, 944, py) * DEG;
    slX[i] = (674 - py) * slw;
    slY[i] = (px - 1171) * slw;
    hem[i] = smooth(949, 1024, py);
  }
  return { ops, coords, slX, slY, hem, fill, stroke, strokeWidth };
}

const LAYER_PLAN: Array<{ part: WelcomePart; groups: string[]; clipId?: string }> = [
  { part: 'LEFT_HAIR', groups: ['rear-left'] },
  { part: 'RIGHT_HAIR', groups: ['rear-right'] },
  { part: 'LEFT_EAR', groups: ['bunny-ear-left'] },
  { part: 'HOOD', groups: ['hood'] },
  { part: 'RIGHT_EAR', groups: ['bunny-ear-right'] },
  { part: 'HOOD', groups: ['hood-clasp'] },
  { part: 'HEAD', groups: ['left-nape', 'nape', 'face'] },
  { part: 'LEFT_LOCK', groups: ['left-cheek-cast'], clipId: 'cheek-shadow-clip' },
  { part: 'RIGHT_LOCK', groups: ['right-cheek-cast'], clipId: 'cheek-shadow-clip' },
  { part: 'HOOD', groups: ['hood-facing'] },
  { part: 'RIGHT_LOCK', groups: ['ear-strand'], clipId: 'hood-opening-clip' },
  { part: 'HEAD', groups: ['right-human-ear'] },
  { part: 'LEFT_LOCK', groups: ['locks-behind-sleeve'] },
  { part: 'COAT', groups: ['coat'] },
  { part: 'ARM', groups: ['pointing-arm'] },
  { part: 'BODY', groups: ['collar-stand'] },
  { part: 'RIGHT_LOCK', groups: ['right-lock'] },
  { part: 'BODY', groups: ['lapel-shade'] },
  { part: 'ZIPPER', groups: ['zipper-pull'] },
  { part: 'BODY', groups: ['zipper-slider', 'coat-lapel'] },
  { part: 'MID_BANG', groups: ['fringe-cast'] },
  { part: 'RIGHT_BANG', groups: ['bang-right'] },
  { part: 'MID_BANG', groups: ['bang-middle'] },
  { part: 'LEFT_BANG', groups: ['bang-left'] },
  { part: 'LEFT_LOCK', groups: ['left-lock'] },
  { part: 'HEAD', groups: ['brows'] },
];

function collectPaths(el: Element | null): Element[] {
  if (!el) return [];
  return Array.from(el.querySelectorAll('path'));
}

function readPathAttrs(p: Element): {
  d: string;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
} {
  const d = p.getAttribute('d') ?? '';
  const rawFill = p.getAttribute('fill');
  const fill = rawFill && rawFill !== 'none' ? rawFill : null;
  const rawStroke = p.getAttribute('stroke');
  const stroke = rawStroke && rawStroke !== 'none' ? rawStroke : null;
  const sw = parseFloat(p.getAttribute('stroke-width') ?? '0');
  return { d, fill, stroke, strokeWidth: Number.isFinite(sw) ? sw : 0 };
}

function toStaticItems(paths: Element[]): StaticPathItem[] {
  const out: StaticPathItem[] = [];
  for (const el of paths) {
    const { d, fill, stroke, strokeWidth } = readPathAttrs(el);
    if (!d) continue;
    out.push({ path2d: new Path2D(d), fill, stroke, strokeWidth });
  }
  return out;
}

function parseMorphedLid(doc: Document, id: string): MorphedLidPath {
  const el = doc.getElementById(id);
  const d = el?.getAttribute('d') ?? '';
  const closed = el?.getAttribute('data-closed') ?? d;
  const fill = el?.getAttribute('fill') ?? '#2f3555';
  const openParsed = parseSvgPathData(d);
  const closedParsed = parseSvgPathData(closed);
  return {
    ops: openParsed.ops,
    openCoords: openParsed.coords,
    closedCoords:
      closedParsed.coords.length === openParsed.coords.length
        ? closedParsed.coords
        : openParsed.coords,
    fill,
  };
}

function buildRigFromSvg(svgText: string): WelcomeRig {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const clipCache = new Map<string, Path2D | null>();

  const getClipPath = (clipId: string): Path2D | null => {
    if (clipCache.has(clipId)) return clipCache.get(clipId) ?? null;
    const clipEl = doc.getElementById(clipId);
    const p = clipEl?.querySelector('path');
    const d = p?.getAttribute('d');
    const path2d = d ? new Path2D(d) : null;
    clipCache.set(clipId, path2d);
    return path2d;
  };

  const layers: WelcomeLayerRig[] = LAYER_PLAN.map(({ part, groups, clipId }) => {
    const allPaths: Element[] = [];
    for (const gid of groups) {
      allPaths.push(...collectPaths(doc.getElementById(gid)));
    }
    const strandId = PART_STRAND[part];
    const clipPath = clipId ? getClipPath(clipId) : null;

    if (strandId) {
      const strand = STRAND_MAP[strandId];
      const strandPaths = allPaths
        .map((el) => {
          const { d, fill, stroke, strokeWidth } = readPathAttrs(el);
          return d ? buildStrandPath(d, fill, stroke, strokeWidth, strand) : null;
        })
        .filter((x): x is StrandDeformPath => x !== null);
      return { part, strand, clipPath, strandPaths };
    }
    if (part === 'ARM') {
      const armPaths = allPaths
        .map((el) => {
          const { d, fill, stroke, strokeWidth } = readPathAttrs(el);
          return d ? buildArmPath(d, fill, stroke, strokeWidth) : null;
        })
        .filter((x): x is ArmDeformPath => x !== null);
      return { part, clipPath, armPaths };
    }
    if (part === 'COAT') {
      const coatPaths = allPaths
        .map((el) => {
          const { d, fill, stroke, strokeWidth } = readPathAttrs(el);
          return d ? buildCoatPath(d, fill, stroke, strokeWidth) : null;
        })
        .filter((x): x is CoatDeformPath => x !== null);
      return { part, clipPath, coatPaths };
    }
    return { part, clipPath, staticPaths: toStaticItems(allPaths) };
  });

  const buildEye = (side: 'left' | 'right'): WelcomeEyeRig => {
    const whiteEl = doc.getElementById(`eye-${side}-white`);
    const shadowEl = doc.getElementById(`eye-${side}-shadow`);
    const whitePaths: Element[] = [whiteEl, shadowEl].filter((x): x is HTMLElement => x !== null);
    const irisPaths = collectPaths(doc.getElementById(`eye-${side}-iris`));
    const squeezedPaths = collectPaths(doc.getElementById(`eye-${side}-squeeze`));
    return {
      white: toStaticItems(whitePaths),
      iris: toStaticItems(irisPaths),
      squeezed: toStaticItems(squeezedPaths),
      rimClip: getClipPath(`eye-${side}-rim`),
      aperture: parseMorphedLid(doc, `eye-${side}-aperture`),
      crease: parseMorphedLid(doc, `eye-${side}-crease`),
      lash: parseMorphedLid(doc, `eye-${side}-lash`),
      glint: side === 'right' ? parseMorphedLid(doc, 'eye-right-glint') : null,
    };
  };

  return {
    layers,
    eyes: [buildEye('left'), buildEye('right')],
  };
}

let cachedRig: WelcomeRig | null = null;
let rigPromise: Promise<WelcomeRig> | null = null;

export function loadWelcomeRig(): Promise<WelcomeRig> {
  if (cachedRig) return Promise.resolve(cachedRig);
  if (!rigPromise) {
    rigPromise = fetch('./assets/onboarding/welcome.svg')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        cachedRig = buildRigFromSvg(text);
        return cachedRig;
      });
  }
  return rigPromise;
}

export function getCachedWelcomeRig(): WelcomeRig | null {
  return cachedRig;
}

// ---------------------------------------------------------------------------
// Canvas 2D Vector Renderer (`WelcomeProjection.kt` + `WelcomeRenderer.kt`)
// ---------------------------------------------------------------------------

function applyProjection(ctx: CanvasRenderingContext2D, pose: WelcomePose, part: WelcomePart): void {
  let depth = 0;
  switch (part) {
    case 'HEAD':
      depth = 122;
      break;
    case 'LEFT_LOCK':
    case 'RIGHT_LOCK':
      depth = 119;
      break;
    case 'LEFT_BANG':
      depth = 126;
      break;
    case 'MID_BANG':
      depth = 125;
      break;
    case 'RIGHT_BANG':
      depth = 124;
      break;
    case 'HOOD':
    case 'LEFT_EAR':
    case 'RIGHT_EAR':
      depth = 86;
      break;
    case 'LEFT_HAIR':
    case 'RIGHT_HAIR':
      depth = 44;
      break;
    default:
      return;
  }

  const yaw = 0.128 * pose.head.x;
  const pitch = 0.074 * pose.head.y;
  const roll = pose.headRoll * DEG;
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  const sr = Math.sin(roll);
  const cr = Math.cos(roll);

  const ax = cr * cy + sr * sp * sy - 1;
  const ay = -sr * cp;
  const bx = sr * cy - cr * sp * sy;
  const by = cr * cp - 1;
  const dx = depth * (cr * sy - sr * sp * cy);
  const dy = depth * (sr * sy + cr * sp * cy);

  if (part === 'LEFT_HAIR' || part === 'RIGHT_HAIR') {
    const left = part === 'LEFT_HAIR';
    const x = (left ? 783 : 1196) - 1002;
    const y = (left ? 567 : 549) - 564;
    ctx.translate(0.85 * (dx + ax * x + ay * y), 0.85 * (dy + bx * x + by * y));
    return;
  }

  // Canvas 2D transform(a, b, c, d, e, f) maps column-major to Android Matrix row-major:
  // [ ax+1, ay, dx - ax*1002 - ay*564 ]
  // [ bx, by+1, dy - bx*1002 - by*564 ]
  ctx.transform(
    ax + 1,
    bx,
    ay,
    by + 1,
    dx - ax * 1002 - ay * 564,
    dy - bx * 1002 - by * 564,
  );
}

function paintCurrentPath(
  ctx: CanvasRenderingContext2D,
  fill: string | null,
  stroke: string | null,
  strokeWidth: number,
): void {
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function drawStaticPaths(ctx: CanvasRenderingContext2D, items: StaticPathItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.stroke && item.strokeWidth > 0) {
      ctx.strokeStyle = item.stroke;
      ctx.lineWidth = item.strokeWidth;
      ctx.stroke(item.path2d);
    }
    if (item.fill) {
      ctx.fillStyle = item.fill;
      ctx.fill(item.path2d);
    }
  }
}

function drawStrandLayer(
  ctx: CanvasRenderingContext2D,
  paths: StrandDeformPath[],
  strand: StrandSpec,
  pose: WelcomePose,
  part: WelcomePart,
): void {
  const angles = pose.strandAngles[strand.index] ?? { x: 0, y: 0 };
  const cross = part === 'LEFT_EAR' ? pose.leftEar : part === 'RIGHT_EAR' ? pose.rightEar : 0;
  const stretch = part === 'LEFT_EAR' ? pose.leftStretch : part === 'RIGHT_EAR' ? pose.rightStretch : 0;

  const up = angles.x * DEG;
  const tip = angles.y * DEG;
  const rear = strand.id === 'REAR_L' || strand.id === 'REAR_R';
  const upperCos = rear ? Math.cos(up) - 1 : 0;
  const upperSin = rear ? Math.sin(up) : up;
  const lowerCos = rear ? Math.cos(up + tip) - Math.cos(up) : 0;
  const lowerSin = rear ? Math.sin(up + tip) - Math.sin(up) : tip;

  const angle = cross * DEG;
  const dragCos = Math.cos(angle);
  const dragSin = Math.sin(angle);
  const dragCosM1 = dragCos - 1;
  const slideX = stretch * (dragCos * strand.axis.x - dragSin * strand.axis.y);
  const slideY = stretch * (dragSin * strand.axis.x + dragCos * strand.axis.y);

  for (let pIdx = 0; pIdx < paths.length; pIdx++) {
    const p = paths[pIdx];
    const { ops, coords, wx, wy, grip, rx, ry, hx, hy } = p;
    ctx.beginPath();
    let vi = 0;
    for (let o = 0; o < ops.length; o++) {
      const op = ops[o];
      if (op === OP_M || op === OP_L) {
        const c = vi * 2;
        const w0 = wx[vi];
        const w1 = wy[vi];
        const g = grip[vi];
        const rxi = rx[vi];
        const ryi = ry[vi];
        const hxi = hx[vi];
        const hyi = hy[vi];
        const qx =
          coords[c] +
          w0 * (upperCos * rxi - upperSin * ryi) +
          w1 * (lowerCos * hxi - lowerSin * hyi) +
          g * (dragCosM1 * rxi - dragSin * ryi + slideX);
        const qy =
          coords[c + 1] +
          w0 * (upperSin * rxi + upperCos * ryi) +
          w1 * (lowerSin * hxi + lowerCos * hyi) +
          g * (dragSin * rxi + dragCosM1 * ryi + slideY);
        if (op === OP_M) ctx.moveTo(qx, qy);
        else ctx.lineTo(qx, qy);
        vi++;
      } else if (op === OP_C) {
        const i0 = vi;
        const i1 = vi + 1;
        const i2 = vi + 2;
        const x0 =
          coords[i0 * 2] +
          wx[i0] * (upperCos * rx[i0] - upperSin * ry[i0]) +
          wy[i0] * (lowerCos * hx[i0] - lowerSin * hy[i0]) +
          grip[i0] * (dragCosM1 * rx[i0] - dragSin * ry[i0] + slideX);
        const y0 =
          coords[i0 * 2 + 1] +
          wx[i0] * (upperSin * rx[i0] + upperCos * ry[i0]) +
          wy[i0] * (lowerSin * hx[i0] + lowerCos * hy[i0]) +
          grip[i0] * (dragSin * rx[i0] + dragCosM1 * ry[i0] + slideY);
        const x1 =
          coords[i1 * 2] +
          wx[i1] * (upperCos * rx[i1] - upperSin * ry[i1]) +
          wy[i1] * (lowerCos * hx[i1] - lowerSin * hy[i1]) +
          grip[i1] * (dragCosM1 * rx[i1] - dragSin * ry[i1] + slideX);
        const y1 =
          coords[i1 * 2 + 1] +
          wx[i1] * (upperSin * rx[i1] + upperCos * ry[i1]) +
          wy[i1] * (lowerSin * hx[i1] + lowerCos * hy[i1]) +
          grip[i1] * (dragSin * rx[i1] + dragCosM1 * ry[i1] + slideY);
        const x2 =
          coords[i2 * 2] +
          wx[i2] * (upperCos * rx[i2] - upperSin * ry[i2]) +
          wy[i2] * (lowerCos * hx[i2] - lowerSin * hy[i2]) +
          grip[i2] * (dragCosM1 * rx[i2] - dragSin * ry[i2] + slideX);
        const y2 =
          coords[i2 * 2 + 1] +
          wx[i2] * (upperSin * rx[i2] + upperCos * ry[i2]) +
          wy[i2] * (lowerSin * hx[i2] + lowerCos * hy[i2]) +
          grip[i2] * (dragSin * rx[i2] + dragCosM1 * ry[i2] + slideY);
        ctx.bezierCurveTo(x0, y0, x1, y1, x2, y2);
        vi += 3;
      } else {
        ctx.closePath();
      }
    }
    paintCurrentPath(ctx, p.fill, p.stroke, p.strokeWidth);
  }
}

function drawArmLayer(ctx: CanvasRenderingContext2D, paths: ArmDeformPath[], pose: WelcomePose): void {
  const { armRoll, elbow, wrist, cuff: cuffVal } = pose;
  for (let pIdx = 0; pIdx < paths.length; pIdx++) {
    const p = paths[pIdx];
    const { ops, coords, shX, shY, elX, elY, wrX, wrY, cuff } = p;
    ctx.beginPath();
    let vi = 0;
    for (let o = 0; o < ops.length; o++) {
      const op = ops[o];
      if (op === OP_M || op === OP_L) {
        const c = vi * 2;
        const cf = cuff[vi] * cuffVal;
        const qx = coords[c] + shX[vi] * armRoll + elX[vi] * elbow + wrX[vi] * wrist + cf;
        const qy = coords[c + 1] + shY[vi] * armRoll + elY[vi] * elbow + wrY[vi] * wrist - 0.28 * cf;
        if (op === OP_M) ctx.moveTo(qx, qy);
        else ctx.lineTo(qx, qy);
        vi++;
      } else if (op === OP_C) {
        const i0 = vi;
        const i1 = vi + 1;
        const i2 = vi + 2;
        const cf0 = cuff[i0] * cuffVal;
        const cf1 = cuff[i1] * cuffVal;
        const cf2 = cuff[i2] * cuffVal;
        ctx.bezierCurveTo(
          coords[i0 * 2] + shX[i0] * armRoll + elX[i0] * elbow + wrX[i0] * wrist + cf0,
          coords[i0 * 2 + 1] + shY[i0] * armRoll + elY[i0] * elbow + wrY[i0] * wrist - 0.28 * cf0,
          coords[i1 * 2] + shX[i1] * armRoll + elX[i1] * elbow + wrX[i1] * wrist + cf1,
          coords[i1 * 2 + 1] + shY[i1] * armRoll + elY[i1] * elbow + wrY[i1] * wrist - 0.28 * cf1,
          coords[i2 * 2] + shX[i2] * armRoll + elX[i2] * elbow + wrX[i2] * wrist + cf2,
          coords[i2 * 2 + 1] + shY[i2] * armRoll + elY[i2] * elbow + wrY[i2] * wrist - 0.28 * cf2,
        );
        vi += 3;
      } else {
        ctx.closePath();
      }
    }
    paintCurrentPath(ctx, p.fill, p.stroke, p.strokeWidth);
  }
}

function drawCoatLayer(ctx: CanvasRenderingContext2D, paths: CoatDeformPath[], pose: WelcomePose): void {
  const { sleeve, breath } = pose;
  const breathY = 3.15 * breath;
  for (let pIdx = 0; pIdx < paths.length; pIdx++) {
    const p = paths[pIdx];
    const { ops, coords, slX, slY, hem } = p;
    ctx.beginPath();
    let vi = 0;
    for (let o = 0; o < ops.length; o++) {
      const op = ops[o];
      if (op === OP_M || op === OP_L) {
        const c = vi * 2;
        const h = hem[vi];
        const qx = coords[c] + slX[vi] * sleeve;
        const qy = coords[c + 1] + slY[vi] * sleeve * (1 - h) + breathY * h;
        if (op === OP_M) ctx.moveTo(qx, qy);
        else ctx.lineTo(qx, qy);
        vi++;
      } else if (op === OP_C) {
        const i0 = vi;
        const i1 = vi + 1;
        const i2 = vi + 2;
        const h0 = hem[i0];
        const h1 = hem[i1];
        const h2 = hem[i2];
        ctx.bezierCurveTo(
          coords[i0 * 2] + slX[i0] * sleeve,
          coords[i0 * 2 + 1] + slY[i0] * sleeve * (1 - h0) + breathY * h0,
          coords[i1 * 2] + slX[i1] * sleeve,
          coords[i1 * 2 + 1] + slY[i1] * sleeve * (1 - h1) + breathY * h1,
          coords[i2 * 2] + slX[i2] * sleeve,
          coords[i2 * 2 + 1] + slY[i2] * sleeve * (1 - h2) + breathY * h2,
        );
        vi += 3;
      } else {
        ctx.closePath();
      }
    }
    paintCurrentPath(ctx, p.fill, p.stroke, p.strokeWidth);
  }
}

function traceMorphedPath(ctx: CanvasRenderingContext2D, lid: MorphedLidPath, t: number): void {
  const { ops, openCoords, closedCoords } = lid;
  ctx.beginPath();
  let ci = 0;
  for (let o = 0; o < ops.length; o++) {
    const op = ops[o];
    if (op === OP_M || op === OP_L) {
      const x = openCoords[ci] + (closedCoords[ci] - openCoords[ci]) * t;
      const y = openCoords[ci + 1] + (closedCoords[ci + 1] - openCoords[ci + 1]) * t;
      if (op === OP_M) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      ci += 2;
    } else if (op === OP_C) {
      ctx.bezierCurveTo(
        openCoords[ci] + (closedCoords[ci] - openCoords[ci]) * t,
        openCoords[ci + 1] + (closedCoords[ci + 1] - openCoords[ci + 1]) * t,
        openCoords[ci + 2] + (closedCoords[ci + 2] - openCoords[ci + 2]) * t,
        openCoords[ci + 3] + (closedCoords[ci + 3] - openCoords[ci + 3]) * t,
        openCoords[ci + 4] + (closedCoords[ci + 4] - openCoords[ci + 4]) * t,
        openCoords[ci + 5] + (closedCoords[ci + 5] - openCoords[ci + 5]) * t,
      );
      ci += 6;
    } else {
      ctx.closePath();
    }
  }
}

export function renderWelcomeMascot(
  ctx: CanvasRenderingContext2D,
  rig: WelcomeRig,
  pose: WelcomePose,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(cssWidth * dpr), Math.round(cssHeight * dpr));

  if (pose.alpha <= 0.001) {
    ctx.restore();
    return;
  }

  ctx.globalAlpha = pose.alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Scale canvas to artboard coordinates (1536 x 1024)
  const scaleX = (cssWidth * dpr) / WELCOME_ART_WIDTH;
  const scaleY = (cssHeight * dpr) / WELCOME_ART_HEIGHT;
  ctx.scale(scaleX, scaleY);

  // Global body shift, entrance rise (`18dp` in CSS pixels converted to artboard units), and torso roll around (990, 1036)
  const entranceArtY = (18 * (WELCOME_ART_WIDTH / Math.max(1, cssWidth))) * pose.entranceY;
  ctx.translate(pose.bodyShift.x, entranceArtY + pose.bodyShift.y);
  if (pose.bodyRoll !== 0) {
    ctx.translate(990, 1036);
    ctx.rotate(pose.bodyRoll * DEG);
    ctx.translate(-990, -1036);
  }

  // Draw all 26 layers in exact SVG stacking order
  for (let i = 0; i < rig.layers.length; i++) {
    const layer = rig.layers[i];
    ctx.save();
    applyProjection(ctx, pose, layer.part);
    if (layer.part === 'ZIPPER' && pose.zipper !== 0) {
      ctx.translate(1085.5, 735);
      ctx.rotate(pose.zipper * DEG);
      ctx.translate(-1085.5, -735);
    }
    if (layer.clipPath) {
      ctx.clip(layer.clipPath);
    }
    if (layer.strandPaths && layer.strand) {
      drawStrandLayer(ctx, layer.strandPaths, layer.strand, pose, layer.part);
    } else if (layer.armPaths) {
      drawArmLayer(ctx, layer.armPaths, pose);
    } else if (layer.coatPaths) {
      drawCoatLayer(ctx, layer.coatPaths, pose);
    } else if (layer.staticPaths) {
      drawStaticPaths(ctx, layer.staticPaths);
    }
    ctx.restore();
  }

  // Draw eyes inside HEAD projection
  ctx.save();
  applyProjection(ctx, pose, 'HEAD');
  for (let i = 0; i < 2; i++) {
    const eye = rig.eyes[i];
    if (pose.squeeze) {
      drawStaticPaths(ctx, eye.squeezed);
    } else {
      const open = i === 0 ? pose.eyeOpen : pose.rightEyeOpen;
      const t = 1 - clamp(open, 0, 1);
      if (open > 0.005) {
        ctx.save();
        traceMorphedPath(ctx, eye.aperture, t);
        ctx.clip();
        if (eye.rimClip) ctx.clip(eye.rimClip);
        drawStaticPaths(ctx, eye.white);
        ctx.translate(pose.gaze.x * (i === 0 ? 3.8 : 4.5), pose.gaze.y * 2.65);
        drawStaticPaths(ctx, eye.iris);
        ctx.restore();
      }
      // Crease: FILL_AND_STROKE with strokeWidth 0.35 (WelcomeLids.kt)
      traceMorphedPath(ctx, eye.crease, t);
      ctx.strokeStyle = eye.crease.fill;
      ctx.lineWidth = 0.35;
      ctx.stroke();
      ctx.fillStyle = eye.crease.fill;
      ctx.fill();

      // Lash
      traceMorphedPath(ctx, eye.lash, t);
      ctx.fillStyle = eye.lash.fill;
      ctx.fill();

      // Right-eye glint
      if (eye.glint) {
        traceMorphedPath(ctx, eye.glint, t);
        ctx.fillStyle = eye.glint.fill;
        ctx.fill();
      }
    }
  }
  ctx.restore();

  ctx.restore();
}
