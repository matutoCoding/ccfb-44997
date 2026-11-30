// 三维渲染器：三平面投影木纹 + Blinn-Phong，轨道相机，FPS 统计
import type { CutType, Illuminant, ProcessStep, Stain, WoodSpecies } from '../types';
import { GLSL_COMMON } from './shaders';
import { buildCabinet, buildTable, type MeshData } from './geometry';
import type { RenderState } from './WoodGLRenderer';
import { stepsToParams } from '../lib/stainModel';

const VS_3D = /* glsl */ `#version 300 es
in vec3 aPos;
in vec3 aNormal;
uniform mat4 uMVP;
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const FS_3D = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
uniform vec3 uCamPos;
uniform int uIllum;   // 0 D65 1 warm 2 cool
// uMatte 复用 GLSL_COMMON 中的 int 声明

// 三平面：按法线权重在三个投影面采样木纹，消除侧面拉伸
vec3 triplanar() {
  vec3 n = normalize(vNormal);
  vec3 w = abs(n);
  w = pow(w, vec3(4.0));
  w /= (w.x + w.y + w.z + 1e-5);
  float s = 1.7; // 纹理尺度
  vec3 cx = applyProcess(vWorld.yz * s);
  vec3 cy = applyProcess(vWorld.xz * s);
  vec3 cz = applyProcess(vWorld.xy * s);
  return cx * w.x + cy * w.y + cz * w.z;
}

void main() {
  vec3 base = triplanar();
  vec3 N = normalize(vNormal);
  // 两种光源：暖光主光 + 冷光补光，按观察场景切换
  vec3 lightDir = normalize(vec3(0.7, 1.1, 1.0));
  vec3 keyColor = uIllum == 1 ? vec3(1.0, 0.86, 0.66) : (uIllum == 2 ? vec3(0.78, 0.88, 1.0) : vec3(1.0, 0.97, 0.92));
  float ndl = max(dot(N, lightDir), 0.0);
  vec3 ambient = (uIllum == 1 ? vec3(0.42, 0.36, 0.28) : uIllum == 2 ? vec3(0.3, 0.34, 0.42) : vec3(0.36, 0.36, 0.36));
  vec3 V = normalize(uCamPos - vWorld);
  vec3 H = normalize(lightDir + V);
  float matteF = float(uMatte);
  float specPow = mix(90.0, 14.0, matteF);
  float spec = pow(max(dot(N, H), 0.0), specPow) * mix(0.55, 0.12, matteF);
  vec3 color = base * (ambient + keyColor * ndl) + keyColor * spec;
  // 边缘轻微 AO 感
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

type Mat4 = Float32Array;

function ident(): Mat4 {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}
function lookAt(eye: number[], center: number[], up: number[]): Mat4 {
  const z = norm3(sub3(eye, center));
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1,
  ]);
}
function mul4(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}
function sub3(a: number[], b: number[]): number[] { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross3(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a: number[], b: number[]): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm3(a: number[]): number[] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('3D 着色器失败: ' + gl.getShaderInfoLog(sh));
  return sh;
}

export type ModelKind = 'cabinet' | 'table';
const ILLUM_INDEX: Record<Illuminant, number> = { D65: 0, warm: 1, cool: 2 };
const CUT_INDEX: Record<CutType, number> = { quartersawn: 0, plainsawn: 1, rotary: 2 };

export class SceneRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private indexCount = 0;
  private u = new Map<string, WebGLUniformLocation | null>();
  private yaw = 0.6;
  private pitch = 0.25;
  private dist = 4.2;
  private raf = 0;
  private frames = 0;
  private fpsTime = 0;
  fps = 0;
  onFps?: (fps: number) => void;
  private state: RenderState;
  private kind: ModelKind;

  constructor(canvas: HTMLCanvasElement, state: RenderState, kind: ModelKind) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.state = state;
    this.kind = kind;
    const fs = GLSL_COMMON + '\n' + FS_3D;
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS_3D));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('3D 链接失败: ' + gl.getProgramInfoLog(p));
    this.prog = p;
    gl.useProgram(p);
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p, i)!;
      this.u.set(info.name, gl.getUniformLocation(p, info.name));
    }
    this.vao = gl.createVertexArray()!;
    this.uploadMesh(kind === 'cabinet' ? buildCabinet() : buildTable());
    gl.enable(gl.DEPTH_TEST);
    this.bindControls(canvas);
  }

  private uploadMesh(mesh: MeshData) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);

    const nBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
    const nLoc = gl.getAttribLocation(this.prog, 'aNormal');
    gl.enableVertexAttribArray(nLoc);
    gl.vertexAttribPointer(nLoc, 3, gl.FLOAT, false, 0, 0);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    this.indexCount = mesh.indices.length;
  }

  private uni(name: string) { return this.u.get(name) ?? null; }

  private bindControls(canvas: HTMLCanvasElement) {
    let dragging = false;
    let lx = 0, ly = 0;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true; lx = e.clientX; ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.yaw -= (e.clientX - lx) * 0.01;
      this.pitch = Math.max(-0.2, Math.min(1.2, this.pitch + (e.clientY - ly) * 0.01));
      lx = e.clientX; ly = e.clientY;
    });
    canvas.addEventListener('pointerup', () => (dragging = false));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.dist = Math.max(2.2, Math.min(8, this.dist + e.deltaY * 0.003));
    }, { passive: false });
  }

  setState(state: RenderState) { this.state = state; }
  setKind(kind: ModelKind) {
    if (kind === this.kind) return;
    this.kind = kind;
    this.uploadMesh(kind === 'cabinet' ? buildCabinet() : buildTable());
  }

  private pushUniforms() {
    const gl = this.gl;
    const { wood, stains, steps, cut, illuminant } = this.state;
    const sp = stepsToParams(steps, stains);
    gl.uniform3fv(this.uni('uWoodBase'), new Float32Array(wood.baseColor.map((v: number) => v / 255)));
    gl.uniform1f(this.uni('uHardness'), wood.hardness);
    gl.uniform1f(this.uni('uEarlyLate'), wood.earlyLateDelta);
    gl.uniform1f(this.uni('uVesselSize'), wood.vesselSize);
    gl.uniform1f(this.uni('uRingFreq'), wood.ringFreq);
    gl.uniform1f(this.uni('uContrast'), wood.grainContrast);
    gl.uniform1f(this.uni('uSeed'), wood.seed);
    gl.uniform1i(this.uni('uCut'), CUT_INDEX[cut]);
    gl.uniform1i(this.uni('uHasBase'), sp.baseColor ? 1 : 0);
    if (sp.baseColor) gl.uniform3fv(this.uni('uBaseColor'), new Float32Array(sp.baseColor.map((v: number) => v / 255)));
    gl.uniform1f(this.uni('uBaseStrength'), sp.baseStrength);
    gl.uniform1i(this.uni('uHasStain'), sp.stain.tint > 0 ? 1 : 0);
    gl.uniform3fv(this.uni('uStainFilter'), new Float32Array(sp.stain.filter));
    gl.uniform1f(this.uni('uStainTint'), sp.stain.tint);
    gl.uniform1f(this.uni('uPenetration'), sp.stain.penetration);
    gl.uniform1i(this.uni('uStainCoats'), sp.stainCoats);
    gl.uniform1i(this.uni('uWipe'), sp.wipe ? 1 : 0);
    gl.uniform1i(this.uni('uGrit'), sp.grit);
    gl.uniform1f(this.uni('uFilmUm'), sp.filmUm);
    gl.uniform1i(this.uni('uMatte'), sp.matte ? 1 : 0);
    gl.uniform1i(this.uni('uIllum'), ILLUM_INDEX[illuminant]);
    gl.uniform1f(this.uni('uMatte'), sp.matte ? 1 : 0);
  }

  private frame = (t: number) => {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.12, 0.13, 0.15, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const eye = [
      this.dist * Math.cos(this.pitch) * Math.sin(this.yaw),
      this.dist * Math.sin(this.pitch) + 0.4,
      this.dist * Math.cos(this.pitch) * Math.cos(this.yaw),
    ];
    const proj = perspective(Math.PI / 4, canvas.width / canvas.height, 0.1, 50);
    const view = lookAt(eye, [0, 0.2, 0], [0, 1, 0]);
    const model = ident();
    const mvp = mul4(proj, mul4(view, model));
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.uniformMatrix4fv(this.uni('uMVP'), false, mvp);
    gl.uniformMatrix4fv(this.uni('uModel'), false, model);
    gl.uniform3fv(this.uni('uCamPos'), new Float32Array(eye));
    this.pushUniforms();
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);

    this.frames++;
    if (t - this.fpsTime >= 1000) {
      this.fps = Math.round((this.frames * 1000) / (t - this.fpsTime));
      this.frames = 0;
      this.fpsTime = t;
      this.onFps?.(this.fps);
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  start() {
    if (!this.raf) {
      this.fpsTime = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }
  }
  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  dispose() {
    this.stop();
    this.gl.deleteProgram(this.prog);
    this.gl.deleteVertexArray(this.vao);
  }
}
