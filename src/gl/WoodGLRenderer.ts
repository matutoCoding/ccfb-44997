// WebGL2 板面渲染器：编译 GLSL、管理 uniform、输出平均色回读
import type { CutType, Illuminant, ProcessStep, RGB, Stain, WoodSpecies } from '../types';
import { adaptIlluminant, rgbToLinear, srgbToLinear } from '../lib/color';
import { stepsToParams } from '../lib/stainModel';
import { GLSL_COMMON, GLSL_QUAD_FS, GLSL_QUAD_VS } from './shaders';

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('着色器编译失败: ' + log);
  }
  return sh;
}

function program(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

const CUT_INDEX: Record<CutType, number> = { quartersawn: 0, plainsawn: 1, rotary: 2 };

export interface RenderState {
  wood: WoodSpecies;
  stains: Stain[];
  steps: ProcessStep[];
  cut: CutType;
  illuminant: Illuminant;
  /** 板面平铺次数，避免肉眼看出重复 */
  repeat?: [number, number];
}

export class WoodGLRenderer {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private u = new Map<string, WebGLUniformLocation | null>();
  private width = 0;
  private height = 0;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.prog = program(gl, GLSL_QUAD_VS, GLSL_COMMON + '\n' + GLSL_QUAD_FS);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const loc = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(this.prog);
    // 缓存 uniform
    const count = gl.getProgramParameter(this.prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(this.prog, i)!;
      this.u.set(info.name.replace('[0]', ''), gl.getUniformLocation(this.prog, info.name));
    }
  }

  resize(w: number, h: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(64, Math.round(w * dpr));
    const ph = Math.max(64, Math.round(h * dpr));
    if (pw !== this.width || ph !== this.height) {
      this.gl.canvas.width = pw;
      this.gl.canvas.height = ph;
      this.width = pw;
      this.height = ph;
    }
    this.gl.viewport(0, 0, pw, ph);
  }

  private uni(name: string): WebGLUniformLocation | null {
    return this.u.get(name) ?? null;
  }

  /** 把工序状态推给 uniform */
  private setUniforms(state: RenderState) {
    const gl = this.gl;
    const { wood, stains, steps, cut } = state;
    const p = stepsToParams(steps, stains);

    const base = adaptIlluminant(wood.baseColor, state.illuminant);
    gl.uniform3fv(this.uni('uWoodBase'), new Float32Array(base.map((v: number) => v / 255)));
    gl.uniform1f(this.uni('uHardness'), wood.hardness);
    gl.uniform1f(this.uni('uEarlyLate'), wood.earlyLateDelta);
    gl.uniform1f(this.uni('uVesselSize'), wood.vesselSize);
    gl.uniform1f(this.uni('uRingFreq'), wood.ringFreq);
    gl.uniform1f(this.uni('uContrast'), wood.grainContrast);
    gl.uniform1f(this.uni('uSeed'), wood.seed);
    gl.uniform1i(this.uni('uCut'), CUT_INDEX[cut]);

    gl.uniform1i(this.uni('uHasBase'), p.baseColor ? 1 : 0);
    if (p.baseColor) {
      const bc = adaptIlluminant(p.baseColor, state.illuminant);
      gl.uniform3fv(this.uni('uBaseColor'), new Float32Array(bc.map((v: number) => v / 255)));
    }
    gl.uniform1f(this.uni('uBaseStrength'), p.baseStrength);

    gl.uniform1i(this.uni('uHasStain'), p.stain.tint > 0 ? 1 : 0);
    gl.uniform3fv(this.uni('uStainFilter'), new Float32Array(p.stain.filter));
    gl.uniform1f(this.uni('uStainTint'), p.stain.tint);
    gl.uniform1f(this.uni('uPenetration'), p.stain.penetration);
    gl.uniform1i(this.uni('uStainCoats'), p.stainCoats);
    gl.uniform1i(this.uni('uWipe'), p.wipe ? 1 : 0);
    gl.uniform1i(this.uni('uGrit'), p.grit);
    gl.uniform1f(this.uni('uFilmUm'), p.filmUm);
    gl.uniform1i(this.uni('uMatte'), p.matte ? 1 : 0);

    const rep = state.repeat ?? [1, 1];
    gl.uniform2fv(this.uni('uRepeat'), new Float32Array(rep));
    gl.uniform2fv(this.uni('uOffset'), new Float32Array([0, 0]));
  }

  render(state: RenderState) {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    this.setUniforms(state);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 回读渲染结果平均色（sRGB 0..255，已含光源） */
  readAverage(): RGB {
    const gl = this.gl;
    const w = Math.min(64, this.width);
    const h = Math.min(64, this.height);
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let r = 0, g = 0, b = 0;
    // 在线性空间平均后回 sRGB
    const n = w * h;
    for (let i = 0; i < n; i++) {
      r += srgbToLinear(px[i * 4]);
      g += srgbToLinear(px[i * 4 + 1]);
      b += srgbToLinear(px[i * 4 + 2]);
    }
    const lin: [number, number, number] = [r / n, g / n, b / n];
    const out: RGB = [
      Math.round(Math.min(1, Math.max(0, lin[0])) ** (1 / 2.4) * 255),
      Math.round(Math.min(1, Math.max(0, lin[1])) ** (1 / 2.4) * 255),
      Math.round(Math.min(1, Math.max(0, lin[2])) ** (1 / 2.4) * 255),
    ];
    return out;
  }

  /** 导出当前画面 dataURL（打样单预览图） */
  toDataURL(): string {
    return (this.gl.canvas as HTMLCanvasElement).toDataURL('image/png');
  }

  dispose() {
    this.gl.deleteProgram(this.prog);
    this.gl.deleteVertexArray(this.vao);
  }
}

export { rgbToLinear };
