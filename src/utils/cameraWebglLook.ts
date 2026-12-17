// Exact WebGL1 GPU port of native Android KIGTTS camera shader pipeline:
// - `CameraPreviewShader.kt`: 5x4 ColorMatrix (normalized bias) + Pro EV/contrast/WB
// - `LutShader.kt`: 2D tiled RGBA atlas trilinear 3D LUT (WebGL1 compatible, zero 3D texture ext)
// - `PhotoEffectsShader.kt`: radial chromatic aberration + SDR bloom + smoothstep radial vignette
//   + non-uniform organic 35mm silver-halide film grain
// - `GlPhotoBloom.kt` & `PhotoBloom.kt`: 4-tap highlight extract + dual-scale 9-tap separable Gaussian
//
// Used by:
// 1. Live camera viewfinder (`CameraLiveWebGlRenderer`) at 60fps + filtered video recording
// 2. Instant GPU photo capture & Album editing/export (`renderSourceWithWebGlLook`) with automatic CPU fallback

import type { PhotoEffectLevels, PhotoFilterId } from '../types/app';
import { getFilterCoefficients, resolveFilterLut } from '../data/presets';
import { getLutAtlasRgba, type CubeLut } from './cubeLut';
import { computeBloomSize, DEFAULT_PHOTO_EFFECTS, normalizePhotoEffects } from './photoEffects';

export interface CameraLookRenderParams {
  filter: PhotoFilterId;
  filterStrength: number;
  customLut?: CubeLut | null;
  effects?: Partial<PhotoEffectLevels> | null;
  mirrorX?: boolean;
  zoom?: number;
  brightness?: number; // default 1
  contrast?: number; // default 1
  wbKelvin?: number; // default 5500
  grainSeed?: number; // optional subtle frame jitter for live preview
}

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
  vUv = aPosition * 0.5 + 0.5;
}
`;

const PRECISION_HEADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const PRO_ADJUST_GLSL = `
uniform float uBrightness;
uniform float uContrast;
uniform vec3 uWbGain;
vec3 applyProAdjust(vec3 rgb) {
  vec3 c = rgb * uBrightness * uWbGain;
  c = (c - 0.5) * uContrast + 0.5;
  return clamp(c, 0.0, 1.0);
}
`;

const BLOOM_EXTRACT_FRAGMENT =
  PRECISION_HEADER +
  `
varying vec2 vUv;
uniform sampler2D uInput;
uniform vec2 uInputScale;
uniform vec2 uOffset;
` +
  PRO_ADJUST_GLSL +
  `
vec3 bloomHighlight(vec3 rgb) {
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(max(rgb.r, rgb.g), rgb.b);
  return rgb * smoothstep(0.55, 0.87, mix(luma, peak, 0.35));
}
vec3 sampleBright(vec2 photoUv) {
  vec2 inUv = clamp(vec2(0.5) + (photoUv - vec2(0.5)) * uInputScale, vec2(0.0), vec2(1.0));
  vec3 rgb = applyProAdjust(texture2D(uInput, inUv).rgb);
  return bloomHighlight(rgb);
}
void main() {
  vec2 diag = vec2(uOffset.x, -uOffset.y);
  vec3 avg = (
    sampleBright(vUv - uOffset) +
    sampleBright(vUv + uOffset) +
    sampleBright(vUv - diag) +
    sampleBright(vUv + diag)
  ) * 0.25;
  gl_FragColor = vec4(avg, 1.0);
}
`;

const BLOOM_BLUR_FRAGMENT =
  PRECISION_HEADER +
  `
varying vec2 vUv;
uniform sampler2D uInput;
uniform vec2 uStep;
void main() {
  vec3 sum = texture2D(uInput, vUv).rgb * 0.227027;
  sum += (texture2D(uInput, vUv + uStep * 1.384615).rgb + texture2D(uInput, vUv - uStep * 1.384615).rgb) * 0.316217;
  sum += (texture2D(uInput, vUv + uStep * 3.230769).rgb + texture2D(uInput, vUv - uStep * 3.230769).rgb) * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const MAIN_FRAGMENT =
  PRECISION_HEADER +
  `
varying vec2 vUv;
uniform sampler2D uInput;
uniform vec2 uInputScale;
uniform vec2 uOutputSize;
uniform float uGrainSeed;
uniform vec4 uEffects; // x=vignette, y=grain, z=aberration, w=bloom
uniform sampler2D uBloomNear;
uniform sampler2D uBloomFar;
uniform vec4 uRow0;
uniform vec4 uRow1;
uniform vec4 uRow2;
uniform vec4 uRow3;
uniform vec4 uBias;
uniform sampler2D uLut;
uniform float uLutSize;
uniform float uLutTiles;
uniform float uLutStrength;
uniform vec3 uLutDomainMin;
uniform vec3 uLutDomainSpan;
` +
  PRO_ADJUST_GLSL +
  `
vec3 effectSample(vec2 photoUv) {
  vec2 inUv = clamp(vec2(0.5) + (photoUv - vec2(0.5)) * uInputScale, vec2(0.0), vec2(1.0));
  return applyProAdjust(texture2D(uInput, inUv).rgb);
}

// Fast precision-safe hash in [-0.5, 0.5] (zero trig banding, mobile GPU safe)
float grainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) - 0.5;
}

float smoothValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = grainHash(i);
  float b = grainHash(i + vec2(1.0, 0.0));
  float c = grainHash(i + vec2(0.0, 1.0));
  float d = grainHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 applyOrganicGrain(vec2 photoUv, vec3 color, float amount) {
  // Normalize film plane to ~1080px long side so grain scale matches between live preview & full-res capture
  float longEdge = max(1.0, max(uOutputSize.x, uOutputSize.y));
  float normScale = min(1.0, 1080.0 / longEdge);
  vec2 px = photoUv * uOutputSize * normScale + vec2(uGrainSeed * 17.0, uGrainSeed * 29.0);

  float fine = (grainHash(px) + grainHash(px * 1.73 + vec2(71.3, 137.7))) * 0.72;
  float clump = smoothValueNoise(px * 0.38 + vec2(409.1, 211.7));
  float patchDensity = 0.62 + 0.76 * (smoothValueNoise(px * 0.062 + vec2(160.1, 91.3)) + 0.5);
  float grain = (fine * 0.68 + clump * 0.62) * patchDensity;

  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float lumaWeight = 0.42 + 0.58 * clamp(4.0 * luma * (1.0 - luma), 0.0, 1.0);
  float amp = 0.145 * amount * lumaWeight;
  float delta = grain * amp;
  float cr = grainHash(px + vec2(19.7, 53.3)) * amp * 0.22;
  float cb = grainHash(px + vec2(83.1, 29.9)) * amp * 0.24;
  return color + vec3(delta + cr, delta, delta + cb);
}

vec3 applyBloom(vec2 uv, vec3 color, float strength) {
  vec3 glow = clamp(texture2D(uBloomNear, uv).rgb * 0.72 + texture2D(uBloomFar, uv).rgb * 0.78, 0.0, 1.0);
  return color + (vec3(1.0) - color) * glow * strength;
}

vec3 applyPhotoEffects(vec2 uv, vec3 source) {
  vec2 radial = uv - vec2(0.5);
  float edge = dot(radial, radial) * 2.0;
  vec3 color = source;
  if (uEffects.z > 0.0001) {
    vec2 delta = radial * 0.018 * edge * uEffects.z;
    color.r = effectSample(clamp(uv + delta, vec2(0.0), vec2(1.0))).r;
    color.b = effectSample(clamp(uv - delta, vec2(0.0), vec2(1.0))).b;
  }
  if (uEffects.w > 0.0001) {
    color = applyBloom(uv, color, uEffects.w);
  }
  if (uEffects.x > 0.0001) {
    color *= 1.0 - 0.72 * uEffects.x * smoothstep(0.15, 0.85, edge);
  }
  if (uEffects.y > 0.0001) {
    color = applyOrganicGrain(uv, color, uEffects.y);
  }
  return clamp(color, 0.0, 1.0);
}

vec2 lutUv(vec3 p, float slice) {
  vec2 tile = vec2(mod(slice, uLutTiles), floor(slice / uLutTiles));
  return (tile * uLutSize + p.rg * (uLutSize - 1.0) + 0.5) / (uLutTiles * uLutSize);
}

vec3 applyLut(vec3 color) {
  if (uLutStrength <= 0.0001) return color;
  vec3 p = clamp((color - uLutDomainMin) / uLutDomainSpan, 0.0, 1.0);
  float slice = p.b * (uLutSize - 1.0);
  float s0 = floor(slice);
  float s1 = min(s0 + 1.0, uLutSize - 1.0);
  vec3 low = texture2D(uLut, lutUv(p, s0)).rgb;
  vec3 high = texture2D(uLut, lutUv(p, s1)).rgb;
  return mix(color, mix(low, high, fract(slice)), uLutStrength);
}

void main() {
  vec3 baseRgb = effectSample(vUv);
  vec4 source = vec4(applyPhotoEffects(vUv, baseRgb), 1.0);
  vec4 color = clamp(
    vec4(
      dot(uRow0, source),
      dot(uRow1, source),
      dot(uRow2, source),
      dot(uRow3, source)
    ) + uBias,
    0.0,
    1.0
  );
  vec3 finalRgb = applyLut(color.rgb);
  gl_FragColor = vec4(finalRgb, 1.0);
}
`;

interface FboTarget {
  width: number;
  height: number;
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL createShader failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'compile error';
    gl.deleteShader(shader);
    throw new Error(`WebGL shader error: ${log}`);
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('WebGL createProgram failed');
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'link error';
    gl.deleteProgram(program);
    throw new Error(`WebGL program link error: ${log}`);
  }
  return program;
}

function createConfiguredTexture(gl: WebGLRenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('WebGL createTexture failed');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function createFboTarget(gl: WebGLRenderingContext, width: number, height: number): FboTarget {
  const texture = createConfiguredTexture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    gl.deleteTexture(texture);
    throw new Error('WebGL createFramebuffer failed');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    throw new Error(`WebGL FBO incomplete: ${status}`);
  }
  return { width, height, texture, framebuffer };
}

function destroyFboTarget(gl: WebGLRenderingContext, target: FboTarget | null) {
  if (!target) return;
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}

/** Converts Kelvin white balance (default 5500K) to gentle RGB gain multipliers. */
export function wbKelvinToRgbGain(wbKelvin = 5500): [number, number, number] {
  const diff = (wbKelvin - 5500) / 2200; // roughly [-1.2, +1.0]
  if (Math.abs(diff) < 0.02) return [1, 1, 1];
  if (diff > 0) {
    // Warmer
    return [1 + diff * 0.14, 1 + diff * 0.03, Math.max(0.74, 1 - diff * 0.18)];
  }
  // Cooler
  const cool = -diff;
  return [Math.max(0.76, 1 - cool * 0.16), 1 - cool * 0.02, 1 + cool * 0.15];
}

export class CameraWebGlLookRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGLRenderingContext;
  private readonly quadBuffer: WebGLBuffer;
  private readonly inputTex: WebGLTexture;
  private readonly lutTex: WebGLTexture;
  private readonly dummyTex: WebGLTexture;

  private readonly mainProgram: WebGLProgram;
  private readonly extractProgram: WebGLProgram;
  private readonly blurProgram: WebGLProgram;

  // Cached uniform & attribute locations
  private readonly mainPosLoc: number;
  private readonly mainUniforms: Record<string, WebGLUniformLocation | null>;
  private readonly extractPosLoc: number;
  private readonly extractUniforms: Record<string, WebGLUniformLocation | null>;
  private readonly blurPosLoc: number;
  private readonly blurUniforms: Record<string, WebGLUniformLocation | null>;

  // Lazy bloom FBO targets (allocated only when bloom > 0)
  private bloomNear: FboTarget | null = null;
  private bloomNearScratch: FboTarget | null = null;
  private bloomFar: FboTarget | null = null;
  private bloomFarScratch: FboTarget | null = null;
  private bloomBaseW = 0;
  private bloomBaseH = 0;

  private uploadedLut: CubeLut | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer = false) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL1 unavailable');
    }
    this.canvas = canvas;
    this.gl = gl;

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    const quadBuffer = gl.createBuffer();
    if (!quadBuffer) throw new Error('WebGL createBuffer failed');
    this.quadBuffer = quadBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    this.inputTex = createConfiguredTexture(gl);
    this.lutTex = createConfiguredTexture(gl);
    this.dummyTex = createConfiguredTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]),
    );
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]),
    );

    this.mainProgram = createProgram(gl, VERTEX_SHADER, MAIN_FRAGMENT);
    this.extractProgram = createProgram(gl, VERTEX_SHADER, BLOOM_EXTRACT_FRAGMENT);
    this.blurProgram = createProgram(gl, VERTEX_SHADER, BLOOM_BLUR_FRAGMENT);

    this.mainPosLoc = gl.getAttribLocation(this.mainProgram, 'aPosition');
    this.mainUniforms = {
      uInput: gl.getUniformLocation(this.mainProgram, 'uInput'),
      uInputScale: gl.getUniformLocation(this.mainProgram, 'uInputScale'),
      uOutputSize: gl.getUniformLocation(this.mainProgram, 'uOutputSize'),
      uGrainSeed: gl.getUniformLocation(this.mainProgram, 'uGrainSeed'),
      uEffects: gl.getUniformLocation(this.mainProgram, 'uEffects'),
      uBloomNear: gl.getUniformLocation(this.mainProgram, 'uBloomNear'),
      uBloomFar: gl.getUniformLocation(this.mainProgram, 'uBloomFar'),
      uRow0: gl.getUniformLocation(this.mainProgram, 'uRow0'),
      uRow1: gl.getUniformLocation(this.mainProgram, 'uRow1'),
      uRow2: gl.getUniformLocation(this.mainProgram, 'uRow2'),
      uRow3: gl.getUniformLocation(this.mainProgram, 'uRow3'),
      uBias: gl.getUniformLocation(this.mainProgram, 'uBias'),
      uLut: gl.getUniformLocation(this.mainProgram, 'uLut'),
      uLutSize: gl.getUniformLocation(this.mainProgram, 'uLutSize'),
      uLutTiles: gl.getUniformLocation(this.mainProgram, 'uLutTiles'),
      uLutStrength: gl.getUniformLocation(this.mainProgram, 'uLutStrength'),
      uLutDomainMin: gl.getUniformLocation(this.mainProgram, 'uLutDomainMin'),
      uLutDomainSpan: gl.getUniformLocation(this.mainProgram, 'uLutDomainSpan'),
      uBrightness: gl.getUniformLocation(this.mainProgram, 'uBrightness'),
      uContrast: gl.getUniformLocation(this.mainProgram, 'uContrast'),
      uWbGain: gl.getUniformLocation(this.mainProgram, 'uWbGain'),
    };

    this.extractPosLoc = gl.getAttribLocation(this.extractProgram, 'aPosition');
    this.extractUniforms = {
      uInput: gl.getUniformLocation(this.extractProgram, 'uInput'),
      uInputScale: gl.getUniformLocation(this.extractProgram, 'uInputScale'),
      uOffset: gl.getUniformLocation(this.extractProgram, 'uOffset'),
      uBrightness: gl.getUniformLocation(this.extractProgram, 'uBrightness'),
      uContrast: gl.getUniformLocation(this.extractProgram, 'uContrast'),
      uWbGain: gl.getUniformLocation(this.extractProgram, 'uWbGain'),
    };

    this.blurPosLoc = gl.getAttribLocation(this.blurProgram, 'aPosition');
    this.blurUniforms = {
      uInput: gl.getUniformLocation(this.blurProgram, 'uInput'),
      uStep: gl.getUniformLocation(this.blurProgram, 'uStep'),
    };
  }

  get maxTextureSize(): number {
    return (this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number) || 4096;
  }

  isContextLost(): boolean {
    return this.disposed || this.gl.isContextLost();
  }

  private ensureBloomTargets(outW: number, outH: number): boolean {
    const [bw, bh] = computeBloomSize(outW, outH);
    if (this.bloomNear && this.bloomBaseW === bw && this.bloomBaseH === bh) {
      return true;
    }
    this.releaseBloomTargets();
    try {
      const farW = Math.max(1, Math.floor(bw / 2));
      const farH = Math.max(1, Math.floor(bh / 2));
      this.bloomNear = createFboTarget(this.gl, bw, bh);
      this.bloomNearScratch = createFboTarget(this.gl, bw, bh);
      this.bloomFar = createFboTarget(this.gl, farW, farH);
      this.bloomFarScratch = createFboTarget(this.gl, farW, farH);
      this.bloomBaseW = bw;
      this.bloomBaseH = bh;
      return true;
    } catch {
      this.releaseBloomTargets();
      return false;
    }
  }

  private releaseBloomTargets() {
    const gl = this.gl;
    destroyFboTarget(gl, this.bloomNear);
    destroyFboTarget(gl, this.bloomNearScratch);
    destroyFboTarget(gl, this.bloomFar);
    destroyFboTarget(gl, this.bloomFarScratch);
    this.bloomNear = null;
    this.bloomNearScratch = null;
    this.bloomFar = null;
    this.bloomFarScratch = null;
    this.bloomBaseW = 0;
    this.bloomBaseH = 0;
  }

  private ensureLutUploaded(lut: CubeLut | null) {
    if (!lut || lut === this.uploadedLut) return;
    const gl = this.gl;
    const { edge, data } = getLutAtlasRgba(lut);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, edge, edge, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.uploadedLut = lut;
  }

  private bindQuad(posLoc: number) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
  }

  private runBlurPass(input: FboTarget, output: FboTarget, horizontal: boolean) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.framebuffer);
    gl.viewport(0, 0, output.width, output.height);
    gl.useProgram(this.blurProgram);
    this.bindQuad(this.blurPosLoc);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, input.texture);
    gl.uniform1i(this.blurUniforms.uInput, 0);
    gl.uniform2f(
      this.blurUniforms.uStep,
      horizontal ? 1 / output.width : 0,
      horizontal ? 0 : 1 / output.height,
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  render(
    source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
    srcW: number,
    srcH: number,
    outW: number,
    outH: number,
    params: CameraLookRenderParams,
  ): boolean {
    if (this.isContextLost() || srcW <= 0 || srcH <= 0 || outW <= 0 || outH <= 0) {
      return false;
    }

    const gl = this.gl;
    const targetW = Math.max(1, Math.round(outW));
    const targetH = Math.max(1, Math.round(outH));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    // Upload current video/image/canvas frame to TEXTURE0
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.inputTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return false;
    }

    // Match CSS `object-fit: cover` + digital `zoom` + optional horizontal mirror
    const zoom = Math.max(1, params.zoom ?? 1);
    const srcAspect = srcW / srcH;
    const outAspect = targetW / targetH;
    let cropX = 1 / zoom;
    let cropY = 1 / zoom;
    if (srcAspect > outAspect) {
      cropX = (outAspect / srcAspect) / zoom;
    } else {
      cropY = (srcAspect / outAspect) / zoom;
    }
    const scaleX = params.mirrorX ? -cropX : cropX;
    const scaleY = -cropY; // flip Y cleanly in UV space (UNPACK_FLIP_Y_WEBGL = 0)

    const brightness = Math.max(0.4, Math.min(1.85, params.brightness ?? 1));
    const contrast = Math.max(0.7, Math.min(1.35, params.contrast ?? 1));
    const wbGain = wbKelvinToRgbGain(params.wbKelvin ?? 5500);

    const eff = normalizePhotoEffects(params.effects ?? DEFAULT_PHOTO_EFFECTS);
    const strength = Math.max(0, Math.min(1, params.filterStrength ?? 1));
    const lut = resolveFilterLut(params.filter, params.customLut);
    const coeffs = getFilterCoefficients(params.filter, strength);

    // Dual-scale SDR Gaussian Bloom pass (only when bloom > 0.001)
    let bloomActive = false;
    if (eff.bloom > 0.001 && this.ensureBloomTargets(targetW, targetH)) {
      const near = this.bloomNear!;
      const nearScratch = this.bloomNearScratch!;
      const far = this.bloomFar!;
      const farScratch = this.bloomFarScratch!;

      // Extract bright regions (4 diagonal taps matching GlPhotoBloom.kt)
      gl.bindFramebuffer(gl.FRAMEBUFFER, near.framebuffer);
      gl.viewport(0, 0, near.width, near.height);
      gl.useProgram(this.extractProgram);
      this.bindQuad(this.extractPosLoc);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.inputTex);
      gl.uniform1i(this.extractUniforms.uInput, 0);
      gl.uniform2f(this.extractUniforms.uInputScale, scaleX, scaleY);
      gl.uniform2f(this.extractUniforms.uOffset, 0.25 / near.width, 0.25 / near.height);
      gl.uniform1f(this.extractUniforms.uBrightness, brightness);
      gl.uniform1f(this.extractUniforms.uContrast, contrast);
      gl.uniform3f(this.extractUniforms.uWbGain, wbGain[0], wbGain[1], wbGain[2]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Separable Gaussian passes: near (H+V) + far half-res (H+V)
      this.runBlurPass(near, nearScratch, true);
      this.runBlurPass(nearScratch, near, false);
      this.runBlurPass(near, farScratch, true);
      this.runBlurPass(farScratch, far, false);
      bloomActive = true;
    }

    // Ensure LUT texture is uploaded when needed
    const lutStrength = lut ? strength : 0;
    if (lut && lutStrength > 0.001) {
      this.ensureLutUploaded(lut);
    }

    // Final composite pass onto screen / output canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(this.mainProgram);
    this.bindQuad(this.mainPosLoc);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.inputTex);
    gl.uniform1i(this.mainUniforms.uInput, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomActive ? this.bloomNear!.texture : this.dummyTex);
    gl.uniform1i(this.mainUniforms.uBloomNear, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloomActive ? this.bloomFar!.texture : this.dummyTex);
    gl.uniform1i(this.mainUniforms.uBloomFar, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, lut && lutStrength > 0.001 ? this.lutTex : this.dummyTex);
    gl.uniform1i(this.mainUniforms.uLut, 3);

    gl.uniform2f(this.mainUniforms.uInputScale, scaleX, scaleY);
    gl.uniform2f(this.mainUniforms.uOutputSize, targetW, targetH);
    gl.uniform1f(this.mainUniforms.uGrainSeed, params.grainSeed ?? 0);
    gl.uniform4f(
      this.mainUniforms.uEffects,
      eff.vignette,
      eff.grain,
      eff.aberration,
      bloomActive ? eff.bloom : 0,
    );

    gl.uniform1f(this.mainUniforms.uBrightness, brightness);
    gl.uniform1f(this.mainUniforms.uContrast, contrast);
    gl.uniform3f(this.mainUniforms.uWbGain, wbGain[0], wbGain[1], wbGain[2]);

    gl.uniform4f(this.mainUniforms.uRow0, coeffs[0], coeffs[1], coeffs[2], coeffs[3]);
    gl.uniform4f(this.mainUniforms.uRow1, coeffs[5], coeffs[6], coeffs[7], coeffs[8]);
    gl.uniform4f(this.mainUniforms.uRow2, coeffs[10], coeffs[11], coeffs[12], coeffs[13]);
    gl.uniform4f(this.mainUniforms.uRow3, coeffs[15], coeffs[16], coeffs[17], coeffs[18]);
    gl.uniform4f(
      this.mainUniforms.uBias,
      coeffs[4] / 255,
      coeffs[9] / 255,
      coeffs[14] / 255,
      coeffs[19] / 255,
    );

    if (lut && lutStrength > 0.001) {
      gl.uniform1f(this.mainUniforms.uLutSize, lut.size);
      gl.uniform1f(this.mainUniforms.uLutTiles, lut.tiles);
      gl.uniform1f(this.mainUniforms.uLutStrength, lutStrength);
      gl.uniform3f(
        this.mainUniforms.uLutDomainMin,
        lut.domainMin[0],
        lut.domainMin[1],
        lut.domainMin[2],
      );
      gl.uniform3f(
        this.mainUniforms.uLutDomainSpan,
        Math.max(1e-5, lut.domainMax[0] - lut.domainMin[0]),
        Math.max(1e-5, lut.domainMax[1] - lut.domainMin[1]),
        Math.max(1e-5, lut.domainMax[2] - lut.domainMin[2]),
      );
    } else {
      gl.uniform1f(this.mainUniforms.uLutSize, 2);
      gl.uniform1f(this.mainUniforms.uLutTiles, 2);
      gl.uniform1f(this.mainUniforms.uLutStrength, 0);
      gl.uniform3f(this.mainUniforms.uLutDomainMin, 0, 0, 0);
      gl.uniform3f(this.mainUniforms.uLutDomainSpan, 1, 1, 1);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.releaseBloomTargets();
    gl.deleteTexture(this.inputTex);
    gl.deleteTexture(this.lutTex);
    gl.deleteTexture(this.dummyTex);
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteProgram(this.mainProgram);
    gl.deleteProgram(this.extractProgram);
    gl.deleteProgram(this.blurProgram);
    this.uploadedLut = null;
  }
}

// ---------------------------------------------------------------------------
// Shared Offscreen WebGL1 Renderer for Photo Capture & Album Edit / Export
// ---------------------------------------------------------------------------

let sharedOffscreenCanvas: HTMLCanvasElement | null = null;
let sharedOffscreenRenderer: CameraWebGlLookRenderer | null = null;
let sharedOffscreenFailed = false;

function getSharedOffscreenRenderer(): {
  canvas: HTMLCanvasElement;
  renderer: CameraWebGlLookRenderer;
} | null {
  if (sharedOffscreenFailed || typeof document === 'undefined') return null;
  if (sharedOffscreenRenderer && !sharedOffscreenRenderer.isContextLost() && sharedOffscreenCanvas) {
    return { canvas: sharedOffscreenCanvas, renderer: sharedOffscreenRenderer };
  }
  if (sharedOffscreenRenderer) {
    sharedOffscreenRenderer.dispose();
    sharedOffscreenRenderer = null;
  }
  try {
    const canvas = document.createElement('canvas');
    const renderer = new CameraWebGlLookRenderer(canvas, true);
    sharedOffscreenCanvas = canvas;
    sharedOffscreenRenderer = renderer;
    return { canvas, renderer };
  } catch {
    sharedOffscreenFailed = true;
    return null;
  }
}

/**
 * Renders a source `HTMLCanvasElement | HTMLImageElement | HTMLVideoElement` through the exact
 * native WebGL1 look pipeline (stackable photo effects -> ColorMatrix -> 3D CubeLUT) and draws
 * the result onto `targetCtx`. Returns `false` if WebGL is unavailable so callers can cleanly
 * fall back to CPU `applyPhotoEffectsStackToCanvas` + `applyColorMatrixToCanvas`.
 */
export function renderSourceWithWebGlLookToContext(
  source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  targetCtx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  params: CameraLookRenderParams,
): boolean {
  const shared = getSharedOffscreenRenderer();
  if (!shared) return false;
  const maxTex = shared.renderer.maxTextureSize;
  if (srcW > maxTex || srcH > maxTex || outW > maxTex || outH > maxTex) {
    return false;
  }
  const ok = shared.renderer.render(source, srcW, srcH, outW, outH, params);
  if (!ok) return false;
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.clearRect(0, 0, outW, outH);
  targetCtx.drawImage(shared.canvas, 0, 0, outW, outH);
  targetCtx.restore();
  return true;
}
