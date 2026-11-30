// 着色预测模型（CPU 版，与 GLSL 片元着色器共享同一套数学）
// 所有混合在线性光空间进行，模拟 Beer-Lambert 式的吸收/透射
import type { GrainSample, ProcessStep, RGB, Stain, StainMixItem, WoodSpecies } from '../types';
import { clampRgb, linearToRgb, mixLinear, rgbToLinear, srgbToLinear } from './color';

export interface CombinedStain {
  /** 线性空间混合后的染色剂颜色（滤波器） */
  filter: [number, number, number];
  /** 加权渗透力 0..1 */
  penetration: number;
  /** 加权基准浓度 0..1.5 */
  tint: number;
}

/** 多染色剂按份数配比：颜色在线性空间加权平均，渗透/浓度按份数加权 */
export function combineStains(stains: Stain[], mix: StainMixItem[]): CombinedStain {
  const items = mix
    .map((m) => ({ stain: stains.find((s) => s.id === m.stainId), parts: m.parts }))
    .filter((x): x is { stain: Stain; parts: number } => !!x.stain && x.parts > 0);
  if (items.length === 0) {
    return { filter: [1, 1, 1], penetration: 0, tint: 0 };
  }
  const total = items.reduce((sum, x) => sum + x.parts, 0);
  const filter: [number, number, number] = [0, 0, 0];
  let penetration = 0;
  let tint = 0;
  for (const { stain, parts } of items) {
    const w = parts / total;
    const lin = rgbToLinear(stain.color);
    filter[0] += lin[0] * w;
    filter[1] += lin[1] * w;
    filter[2] += lin[2] * w;
    penetration += stain.penetration * w;
    tint += stain.tint * w;
  }
  return { filter, penetration, tint };
}

/**
 * 某纹理点的吸色系数。
 * 软材（hardness 低）吃色深；早材（g 小）孔隙多吃色深；
 * 导管处滞留颜料；目数越高表面越封闭，整体渗透略降、越均匀。
 */
export function uptake(wood: WoodSpecies, grit: number, sample: GrainSample): number {
  const softness = 1.25 - wood.hardness; // 0.25..1.25
  const early = 1 + wood.earlyLateDelta * 1.6 * (1 - sample.g);
  const vessel = 1 + sample.vessel * wood.vesselSize * 1.4;
  // 180# -> 1.00，600# -> 0.78
  const gritFactor = 1.12 - 0.00055 * grit;
  return Math.max(0.05, softness * early * vessel * gritFactor);
}

/** 木纹对本色的调制：早材偏亮偏暖，晚材偏暗 */
export function woodBaseAt(wood: WoodSpecies, sample: GrainSample): RGB {
  const lin = rgbToLinear(wood.baseColor);
  const shade = 0.82 + 0.36 * sample.g - wood.grainContrast * 0.12 * (1 - sample.g);
  const warm = (1 - sample.g) * wood.earlyLateDelta * 0.06;
  const out: [number, number, number] = [
    lin[0] * shade * (1 + warm),
    lin[1] * shade,
    lin[2] * shade * (1 - warm),
  ];
  return linearToRgb(out);
}

export interface ProcessParams {
  grit: number;
  baseColor?: RGB;
  baseStrength: number;
  stain: CombinedStain;
  stainCoats: number;
  wipe: boolean;
  /** 清漆总厚度 μm */
  filmUm: number;
  /** 哑光清漆轻微漫反射泛白 */
  matte: boolean;
}

/** 底色强度：普通底色 0.55，推荐器可在 0.45..0.75 间选择 */
export const DEFAULT_BASE_STRENGTH = 0.55;

export function stepsToParams(
  steps: ProcessStep[],
  stains: Stain[],
): ProcessParams {
  let grit = 240;
  let baseColor: RGB | undefined;
  let baseStrength = 0;  let stain: CombinedStain = { filter: [1, 1, 1], penetration: 0, tint: 0 };
  let stainCoats = 1;
  let wipe = false;
  let filmUm = 0;
  let matte = false;

  for (const step of steps) {
    if (!step.enabled) continue;
    switch (step.kind) {
      case 'sanding':
        if (step.grit) grit = step.grit;
        break;
      case 'basecoat':
        if (step.color) {
          baseColor = step.color;
          baseStrength = step.baseStrength ?? DEFAULT_BASE_STRENGTH;
        }
        break;
      case 'stain':
        if (step.stainMix?.length) {
          stain = combineStains(stains, step.stainMix);
          stain.tint *= step.strength ?? 1;
          stainCoats = Math.max(1, step.coats ?? 1);
        }
        break;
      case 'wipe':
        wipe = true;
        break;
      case 'topcoat':
        filmUm += (step.thickness ?? 30) * (step.topCoats ?? 1);
        matte = step.finish === 'matte';
        break;
    }
  }
  return { grit, baseColor, baseStrength, stain, stainCoats, wipe, filmUm, matte };
}

/** 清漆黄变：每 100μm 漆膜带来的琥珀色滤波（线性） */
const AMBER_PER_100UM: [number, number, number] = [1.045, 0.975, 0.82];
/** 每 100μm 漆膜的整体变暗 */
const DARKEN_PER_100UM = 0.945;

function pow3(v: [number, number, number], e: number): [number, number, number] {
  return [Math.pow(v[0], e), Math.pow(v[1], e), Math.pow(v[2], e)];
}

function mul3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

/** 预测单个纹理点经过完整工序后的颜色（sRGB 输出） */
export function predictPoint(
  wood: WoodSpecies,
  params: ProcessParams,
  sample: GrainSample,
): RGB {
  let c = rgbToLinear(woodBaseAt(wood, sample));

  // 底色：线性混合
  if (params.baseColor) {
    const b = rgbToLinear(params.baseColor);
    const t = params.baseStrength;
    c = [c[0] * (1 - t) + b[0] * t, c[1] * (1 - t) + b[1] * t, c[2] * (1 - t) + b[2] * t];
  }

  // 染色：C *= lerp(1, F, k)，多遍 = Beer-Lambert 重复吸收，effective = 1-(1-k)^coats
  if (params.stain.tint > 0) {
    const up = uptake(wood, params.grit, sample);
    const kPer = Math.min(0.95, params.stain.tint * params.stain.penetration * up);
    let k = kPer;
    if (params.wipe) {
      // 擦色：带走表面浮色，渗透进去的颜料保留（导管处保留更多）
      const retain = 0.78 + sample.vessel * wood.vesselSize * 0.3;
      k *= retain;
    }
    const effective = 1 - Math.pow(1 - k, params.stainCoats);
    const f: [number, number, number] = [
      1 + (params.stain.filter[0] - 1) * effective,
      1 + (params.stain.filter[1] - 1) * effective,
      1 + (params.stain.filter[2] - 1) * effective,
    ];
    c = mul3(c, f);
  }

  // 清漆：黄变 + 哑光微泛白 + 厚膜轻微加深
  if (params.filmUm > 0) {
    const layers = params.filmUm / 100;
    const amber = pow3(AMBER_PER_100UM, layers);
    c = mul3(c, amber);
    const darken = Math.pow(DARKEN_PER_100UM, layers);
    c = mul3(c, [darken, darken, darken]);
    if (params.matte) {
      const haze = Math.min(0.06, 0.012 * layers);
      c = [c[0] + haze, c[1] + haze, c[2] + haze];
    }
  }

  return clampRgb(linearToRgb(c));
}

/** 确定性准随机纹理采样（Halton 2,3），用于平均色预测 */
function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** 预测板面平均色（推荐器与 ΔE 评估都用它） */
export function predictAverage(wood: WoodSpecies, params: ProcessParams, n = 96): RGB {
  let r = 0, g = 0, b = 0;
  for (let i = 1; i <= n; i++) {
    const gv = halton(i, 2);
    // 导管占比：约 12% 像素落在导管内，强度随 vesselSize
    const inVessel = halton(i, 3) < 0.12;
    const vessel = inVessel ? 0.5 + 0.5 * halton(i + 17, 5) : 0;
    const rgb = predictPoint(wood, params, { g: gv, vessel });
    r += srgbToLinear(rgb[0]);
    g += srgbToLinear(rgb[1]);
    b += srgbToLinear(rgb[2]);
  }
  return linearToRgb([r / n, g / n, b / n]);
}

/** 便捷：直接给木种、染色剂库、工序，算平均色 */
export function predictPlanAverage(
  wood: WoodSpecies,
  stains: Stain[],
  steps: ProcessStep[],
): RGB {
  return predictAverage(wood, stepsToParams(steps, stains));
}

export { mixLinear };
