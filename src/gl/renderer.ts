// ── WebGL2 渲染器 ─────────────────────────────────────────────
// 两个用途：1) 板面预览（全屏四边形，正交投影，离屏截图无变形）
//          2) 整柜/柜门/桌面三维预览（透视相机 + 简化的 PBR 环境光）

import { BOARD_VERT, BOARD_OR_BOX_VERT, WOOD_FRAG } from './wood.glsl';
import type { RenderParams } from '../core/optics';
import { hexToLinear } from '../core/color';

const VARNISH_IDX: Record<string, number> = { 'PU聚酯漆': 0, 'NC硝基漆': 1, '水性漆': 2, '木蜡油': 3 };
const FINISH_IDX: Record<string, number> = { '亮光': 0, '半哑': 1, '哑光': 2 };

// 相机/构件矩阵（列主序）
type Mat4 = Float32Array;
function mat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}
function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}
function translation(x: number, y: number, z: number): Mat4 {
  const m = mat4();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}
function scaleM(x: number, y: number, z: number): Mat4 {
  const m = mat4();
  m[0] = x; m[5] = y; m[10] = z;
  return m;
}
function rotX(a: number): Mat4 {
  const m = mat4();
  const c = Math.cos(a), s = Math.sin(a);
  m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
  return m;
}
function rotY(a: number): Mat4 {
  const m = mat4();
  const c = Math.cos(a), s = Math.sin(a);
  m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
  return m;
}
function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}
function lookAt(eye: [number, number, number], center: [number, number, number], up: [number, number, number]): Mat4 {
  const zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  const z = [zx / zl, zy / zl, zz / zl];
  const x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]) || 1;
  x[0] /= xl; x[1] /= xl; x[2] /= xl;
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m = new Float32Array(16);
  m[0] = x[0]; m[4] = x[1]; m[8] = x[2];
  m[1] = y[0]; m[5] = y[1]; m[9] = y[2];
  m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
  m[12] = -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]);
  m[13] = -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]);
  m[14] = -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]);
  m[15] = 1;
  return m;
}

export interface GeoData {
  pos: Float32Array;
  normal: Float32Array;
  grain: Float32Array;   // 每个顶点的木纹坐标 (mm)
  seed: Float32Array;    // 每个顶点的零件种子
  index: Uint32Array;
}

/** 盒子：每个面独立顶点，木纹坐标沿面展开，顺纹方向为 u 轴 */
export function boxGeo(sx: number, sy: number, sz: number, grainScale = 1): GeoData {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const pos: number[] = [], nrm: number[] = [], gr: number[] = [], sd: number[] = [], idx: number[] = [];
  // 面: 法线, 四个角（逆时针）
  const faces: { n: [number, number, number]; c: [number, number, number][] }[] = [
    { n: [0, 0, 1], c: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },       // 前
    { n: [0, 0, -1], c: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },  // 后
    { n: [1, 0, 0], c: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },       // 右
    { n: [-1, 0, 0], c: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },  // 左
    { n: [0, 1, 0], c: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },       // 上
    { n: [0, -1, 0], c: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },  // 下
  ];
  for (const f of faces) {
    const start = pos.length / 3;
    for (const c of f.c) {
      pos.push(c[0], c[1], c[2]);
      nrm.push(f.n[0], f.n[1], f.n[2]);
      // 木纹：顺纹沿水平主轴（x 或 z 中较长的），横纹沿另一方向
      const vertical = Math.abs(f.n[1]) > 0.5;
      let gu: number, gv: number;
      if (vertical) {
        gu = c[0] * grainScale;
        gv = Math.abs(f.n[1]) > 0 ? c[2] * grainScale : c[2] * grainScale;
      } else if (Math.abs(f.n[0]) > 0.5) {
        gu = c[2] * grainScale;
        gv = c[1] * grainScale;
      } else {
        gu = c[0] * grainScale;
        gv = c[1] * grainScale;
      }
      gr.push(gu, gv);
      sd.push(0);
    }
    idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  return {
    pos: new Float32Array(pos), normal: new Float32Array(nrm),
    grain: new Float32Array(gr), seed: new Float32Array(sd), index: new Uint32Array(idx),
  };
}

export interface Part {
  geo: GeoData;
  model: Mat4;
  seed: number;
}

export interface ScenePart {
  kind: 'panel' | 'frame' | 'leg' | 'top';
  sx: number; sy: number; sz: number;
  x: number; y: number; z: number;
  rx?: number; ry?: number; rz?: number;
  seed: number;
}

export type SceneKind = 'door' | 'table' | 'cabinet';

/** 场景构件定义（mm） */
export function sceneParts(kind: SceneKind): { parts: ScenePart[]; ground: boolean; extent: [number, number] } {
  switch (kind) {
    case 'door': {
      // 柜门：门板 + 边框 + 拉手
      return {
        parts: [
          { kind: 'panel', sx: 420, sy: 700, sz: 18, x: 0, y: 350, z: 0, seed: 0.3 },
          { kind: 'frame', sx: 460, sy: 30, sz: 22, x: 0, y: 690, z: 2, seed: 0.7 },
          { kind: 'frame', sx: 460, sy: 30, sz: 22, x: 0, y: 10, z: 2, seed: 0.9 },
          { kind: 'frame', sx: 24, sy: 660, sz: 22, x: -218, y: 350, z: 2, seed: 1.4 },
          { kind: 'frame', sx: 24, sy: 660, sz: 22, x: 218, y: 350, z: 2, seed: 1.8 },
          { kind: 'leg', sx: 16, sy: 90, sz: 16, x: 170, y: 380, z: 22, seed: 2.2 },
        ],
        ground: true,
        extent: [600, 800],
      };
    }
    case 'table': {
      // 桌面：台面 + 四条腿 + 横撑
      return {
        parts: [
          { kind: 'top', sx: 1200, sy: 35, sz: 700, x: 0, y: 720, z: 0, seed: 0.2 },
          { kind: 'leg', sx: 55, sy: 702, sz: 55, x: -540, y: 351, z: -300, seed: 1.1 },
          { kind: 'leg', sx: 55, sy: 702, sz: 55, x: 540, y: 351, z: -300, seed: 1.6 },
          { kind: 'leg', sx: 55, sy: 702, sz: 55, x: -540, y: 351, z: 300, seed: 2.0 },
          { kind: 'leg', sx: 55, sy: 702, sz: 55, x: 540, y: 351, z: 300, seed: 2.4 },
          { kind: 'frame', sx: 1080, sy: 60, sz: 22, x: 0, y: 672, z: -300, seed: 2.9 },
          { kind: 'frame', sx: 1080, sy: 60, sz: 22, x: 0, y: 672, z: 300, seed: 3.2 },
        ],
        ground: true,
        extent: [1400, 1100],
      };
    }
    case 'cabinet':
    default: {
      // 两门地柜 + 顶板
      const parts: ScenePart[] = [
        { kind: 'panel', sx: 440, sy: 660, sz: 18, x: -226, y: 430, z: 280, seed: 0.3 },
        { kind: 'panel', sx: 440, sy: 660, sz: 18, x: 226, y: 430, z: 280, seed: 0.8 },
        { kind: 'panel', sx: 900, sy: 660, sz: 18, x: 0, y: 430, z: -280, seed: 1.2 },
        { kind: 'panel', sx: 900, sy: 18, sz: 560, x: 0, y: 100, z: 0, seed: 1.7 },
        { kind: 'panel', sx: 900, sy: 30, sz: 560, x: 0, y: 760, z: 0, seed: 2.1 },
        { kind: 'frame', sx: 18, sy: 660, sz: 560, x: -441, y: 430, z: 0, seed: 2.6 },
        { kind: 'frame', sx: 18, sy: 660, sz: 560, x: 441, y: 430, z: 0, seed: 3.0 },
        { kind: 'leg', sx: 26, sy: 90, sz: 26, x: -400, y: 55, z: 250, seed: 3.4 },
        { kind: 'leg', sx: 26, sy: 90, sz: 26, x: 400, y: 55, z: 250, seed: 3.7 },
      ];
      return { parts, ground: true, extent: [1100, 900] };
    }
  }
}

export interface RenderOptions {
  scene: SceneKind;
  yaw: number;
  pitch: number;
  distance: number;
}

export class WoodRenderer {
  private gl: WebGL2RenderingContext;
  private prog3d: WebGLProgram;
  private prog2d: WebGLProgram;
  private quadVao: WebGLVertexArrayObject;
  private geoCache = new Map<string, { vao: WebGLVertexArrayObject; count: number }>();
  private cache: Record<string, WebGLUniformLocation | null> = {};
  private canvas: HTMLCanvasElement;
  private dpr: number;
  lastCam: { eye: [number, number, number]; target: [number, number, number] } = {
    eye: [0, 400, 1500], target: [0, 380, 0],
  };
  frameStats: number[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: true, alpha: true, premultipliedAlpha: false,
      preserveDrawingBuffer: true, powerPreference: 'high-performance',
      desynchronized: true,
    });
    if (!gl) throw new Error('浏览器不支持 WebGL2，无法渲染木纹预览。请使用新版 Chrome / Edge / Safari。');
    this.gl = gl;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.prog2d = this.compile(BOARD_VERT, WOOD_FRAG);
    this.prog3d = this.compile(BOARD_OR_BOX_VERT, WOOD_FRAG);
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      1, -1, 1, 1, -1, 1,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.quadVao = vao;
  }

  private compile(vsSrc: string, fsSrc: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        const lines = src.split('\n');
        let ctx = '';
        const m = /:(\d+):/.exec(log || '');
        if (m) {
          const n = parseInt(m[1], 10);
          ctx = lines.slice(Math.max(0, n - 4), n + 2).map((l, i) => `${n - 3 + i}: ${l}`).join('\n');
        }
        throw new Error(`着色器编译失败: ${log}\n${ctx}`);
      }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(p));
    }
    return p;
  }

  private u(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    const key = name;
    if (!(key in this.cache)) this.cache[key] = this.gl.getUniformLocation(prog, name);
    return this.cache[key];
  }

  resize(cssW: number, cssH: number) {
    const w = Math.max(1, Math.round(cssW * this.dpr));
    const h = Math.max(1, Math.round(cssH * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { w, h };
  }

  private geo(key: string, data: GeoData) {
    const gl = this.gl;
    let g = this.geoCache.get(key);
    if (g) return g;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const mk = (arr: Float32Array, loc: number, size: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    mk(data.pos, 0, 3);
    mk(data.normal, 1, 3);
    mk(data.grain, 2, 2);
    mk(data.seed, 3, 1);
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    g = { vao, count: data.index.length };
    this.geoCache.set(key, g);
    return g;
  }

  /** 板面预览：uIs3D = 0 */
  renderBoard(p: RenderParams, opts: { light: number; zoom: number; origin: [number, number]; boardW: number; boardH: number }) {
    // 像素/毫米：决定纹理 LOD，避免亚像素细节产生摩尔纹

    const gl = this.gl;
    const { w, h } = this.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.prog2d);
    this.setCommon(this.prog2d, p, opts.light, 0);
    // 可见宽度 = boardW / zoom，换算成 CSS 像素再乘 DPR
    const visibleMm = opts.boardW / Math.max(opts.zoom, 0.05);
    gl.uniform1f(this.u(this.prog2d, 'uPxPerMm'), (this.canvas.clientWidth * this.dpr) / visibleMm);
    gl.uniform1f(this.u(this.prog2d, 'uIs3D'), 0);
    gl.uniform1f(this.u(this.prog2d, 'uIsGround'), 0);
    gl.uniform2f(this.u(this.prog2d, 'uBoardSize'), opts.boardW, opts.boardH);
    gl.uniform2f(this.u(this.prog2d, 'uOrigin'), opts.origin[0], opts.origin[1]);
    gl.uniform1f(this.u(this.prog2d, 'uZoom'), opts.zoom);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  /** 三维预览 */
  render3D(p: RenderParams, opts: RenderOptions & { light: number }) {
    const gl = this.gl;
    const { w, h } = this.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    const { parts, extent } = sceneParts(opts.scene);
    const aspect = w / h;
    const fovy = (42 * Math.PI) / 180;
    const centerY = opts.scene === 'table' ? 380 : opts.scene === 'door' ? 360 : 400;
    const target: [number, number, number] = [0, centerY, 0];
    const yaw = opts.yaw;
    const pitch = Math.max(-0.2, Math.min(0.85, opts.pitch));
    const dist = opts.distance;
    const eye: [number, number, number] = [
      target[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
      target[1] + Math.sin(pitch) * dist,
      target[2] + Math.cos(yaw) * Math.cos(pitch) * dist,
    ];
    this.lastCam = { eye, target };
    const view = lookAt(eye, target, [0, 1, 0]);
    const proj = perspective(fovy, aspect, 20, 20000);
    const vp = mul(proj, view);

    gl.useProgram(this.prog3d);
    this.setCommon(this.prog3d, p, opts.light, 1, eye);
    // 3D：用场景横向尺寸与视场角估算像素/毫米
    const visMm = Math.max(200, extent[0] * (dist / (extent[0] * 0.72)));
    gl.uniform1f(this.u(this.prog3d, 'uPxPerMm'), (this.canvas.clientWidth * this.dpr) / visMm);
    gl.uniform1f(this.u(this.prog3d, 'uIs3D'), 1);
    gl.uniform2f(this.u(this.prog3d, 'uBoardSize'), extent[0], extent[1]);
    gl.uniform2f(this.u(this.prog3d, 'uOrigin'), 0, 0);
    gl.uniform1f(this.u(this.prog3d, 'uZoom'), 1);
    gl.uniform1f(this.u(this.prog3d, 'uIsGround'), 0);
    gl.uniformMatrix4fv(this.u(this.prog3d, 'uViewProj'), false, vp);

    const iMat = mat4();
    for (const part of parts) {
      const geoKey = `${part.kind}:${part.sx.toFixed(0)}x${part.sy.toFixed(0)}x${part.sz.toFixed(0)}`;
      const data = boxGeo(part.sx, part.sy, part.sz, 1);
      const g = this.geo(geoKey, data);
      let model = translation(part.x, part.y, part.z);
      if (part.ry) model = mul(model, rotY(part.ry));
      if (part.rx) model = mul(model, rotX(part.rx));
      model = mul(model, scaleM(1, 1, 1));
      gl.uniformMatrix4fv(this.u(this.prog3d, 'uModel'), false, model);
      gl.uniformMatrix3fv(this.u(this.prog3d, 'uNormalMat'), false, normalMat(model));
      gl.uniform1f(this.u(this.prog3d, 'uPartSeed'), part.seed);
      gl.bindVertexArray(g.vao);
      gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
    }

    // 地面
    const groundGeo: GeoData = {
      pos: new Float32Array([-3000, 0, -3000, 3000, 0, -3000, 3000, 0, 3000, -3000, 0, 3000]),
      normal: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      grain: new Float32Array(8),
      seed: new Float32Array(4),
      index: new Uint32Array([0, 2, 1, 0, 3, 2]),
    };
    const gg = this.geo('ground', groundGeo);
    gl.uniform1f(this.u(this.prog3d, 'uIsGround'), 1);
    gl.uniformMatrix4fv(this.u(this.prog3d, 'uModel'), false, iMat);
    gl.uniformMatrix3fv(this.u(this.prog3d, 'uNormalMat'), false, normalMat(iMat));
    // 阴影：柜体投影在地面的椭圆
    const ex = extent[0] * 0.5;
    const ez = opts.scene === 'door' ? 260 : extent[1] * 0.28;
    gl.uniform2f(this.u(this.prog3d, 'uShadowC'), 0, opts.scene === 'door' ? 40 : 0);
    gl.uniform2f(this.u(this.prog3d, 'uShadowSize'), ex * 1.1, ez * 1.2);
    gl.uniform1f(this.u(this.prog3d, 'uShadowRot'), yaw);
    gl.bindVertexArray(gg.vao);
    gl.drawElements(gl.TRIANGLES, gg.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  private setCommon(prog: WebGLProgram, p: RenderParams, light: number, is3D: number, eye?: [number, number, number]) {
    const gl = this.gl;
    const U = (n: string) => this.u(prog, n);
    gl.uniform3fv(U('uEarlyLin'), p.earlyLin);
    gl.uniform3fv(U('uLateLin'), p.lateLin);
    gl.uniform1f(U('uLateFrac'), p.lateFrac);
    gl.uniform1f(U('uEarlyLateDiff'), p.earlyLateDiff);
    gl.uniform1f(U('uPoreSize'), p.poreSize);
    gl.uniform1f(U('uPorosity'), p.porosity);
    gl.uniform1f(U('uRayIntensity'), p.rayIntensity);
    gl.uniform1f(U('uRingSpacing'), p.ringSpacing);
    gl.uniform1f(U('uContrast'), p.contrast);
    gl.uniform1f(U('uAbsorb'), p.absorb);
    gl.uniform1f(U('uFigureKind'), p.figureKind);
    gl.uniform1f(U('uSeed'), p.grainSeed);
    gl.uniform3fv(U('uStainTrans'), p.stainTrans);
    gl.uniform1f(U('uStainEarlyBoost'), p.stainEarlyBoost);
    gl.uniform3fv(U('uGlazePigment'), p.glazePigment);
    gl.uniform1f(U('uGlazeIntensity'), p.glazeIntensity);
    gl.uniform1f(U('uGlazePoreAccent'), p.glazePoreAccent);
    gl.uniform1f(U('uFilmUm'), p.filmUm);
    gl.uniform1f(U('uFinishKind'), FINISH_IDX[p.finish] ?? 2);
    gl.uniform1f(U('uVarnishKind'), VARNISH_IDX[p.varnish] ?? 0);
    gl.uniform1f(U('uLightPreset'), light);
    gl.uniform1f(U('uExposure'), 1.0);
    gl.uniform1f(U('uHighlight'), p.highlight);
    if (is3D && eye) {
      gl.uniform3f(U('uCamPos'), eye[0], eye[1], eye[2]);
      gl.uniform3f(U('uLightDir'), -0.42, 0.86, 0.54);
    }
  }

  /** 离屏截图：用于打样单（与画布同尺寸，白色背景合成） */
  snapshot(render: () => void, cssW: number, cssH: number, scale = 1): string {
    const { w, h } = this.resize(cssW * scale, cssH * scale);
    render();
    const src = document.createElement('canvas');
    src.width = w; src.height = h;
    const sctx = src.getContext('2d')!;
    sctx.fillStyle = '#f4f1ea';
    sctx.fillRect(0, 0, w, h);
    sctx.drawImage(this.canvas, 0, 0);
    return src.toDataURL('image/png');
  }

  dispose() {
    const gl = this.gl;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function normalMat(m: Mat4): Float32Array {
  // 构件矩阵只有平移/旋转/等比缩放 → 3x3 取逆置等于本身（近似）
  return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
}

export { hexToLinear };
