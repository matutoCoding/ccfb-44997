// 领域模型 —— 木种 / 染色剂 / 工序 / 方案 / 打样单

export type RGB = [number, number, number]; // sRGB 0-255

export type CutType = 'quartersawn' | 'plainsawn' | 'rotary';
export const CUT_LABELS: Record<CutType, string> = {
  quartersawn: '径切',
  plainsawn: '弦切',
  rotary: '旋切',
};

export type CoatFinish = 'gloss' | 'matte';
export const FINISH_LABELS: Record<CoatFinish, string> = {
  gloss: '亮光',
  matte: '哑光',
};

export type Illuminant = 'D65' | 'warm' | 'cool';
export const ILLUMINANT_LABELS: Record<Illuminant, string> = {
  D65: '标准日光 D65',
  warm: '暖光 2700K',
  cool: '冷光 6500K',
};

export type StepKind = 'sanding' | 'basecoat' | 'stain' | 'wipe' | 'topcoat';
export const STEP_KIND_LABELS: Record<StepKind, string> = {
  sanding: '打磨',
  basecoat: '底色',
  stain: '染色',
  wipe: '擦色',
  topcoat: '清漆',
};

export interface WoodSpecies {
  id: string;
  name: string;
  /** 标准打磨后本色 sRGB */
  baseColor: RGB;
  /** 整体密度 0..1，硬材吸色慢 */
  hardness: number;
  /** 早晚材密度差 0..1，越大早材吃色越深 */
  earlyLateDelta: number;
  /** 导管（木纹孔）大小 0..1 */
  vesselSize: number;
  /** 年轮频率（每单位长度的环数） */
  ringFreq: number;
  /** 纹理明暗对比 0..1 */
  grainContrast: number;
  /** 纹理随机种子 */
  seed: number;
  note?: string;
}

export interface Stain {
  id: string;
  name: string;
  /** 染色剂色 sRGB（满浓度参考色） */
  color: RGB;
  /** 渗透能力 0..1 */
  penetration: number;
  /** 基准着色强度（浓度）0..1.5 */
  tint: number;
  note?: string;
}

export interface StainMixItem {
  stainId: string;
  /** 配比份数 */
  parts: number;
}

export interface ProcessStep {
  id: string;
  kind: StepKind;
  label: string;
  enabled: boolean;
  /** 打磨目数 */
  grit?: number;
  /** 底色（basecoat）sRGB */
  color?: RGB;
  /** 底色覆盖强度 0..1，默认 0.55 */
  baseStrength?: number;
  /** 染色配比 */
  stainMix?: StainMixItem[];
  /** 染色剂相对强度（稀释后浓度）0..1，1 为原液 */
  strength?: number;
  /** 染色遍数 */
  coats?: number;
  /** 清漆光泽 */
  finish?: CoatFinish;
  /** 单遍漆膜厚度 μm */
  thickness?: number;
  /** 清漆遍数 */
  topCoats?: number;
}

export interface Plan {
  id: string;
  name: string;
  woodId: string;
  cut: CutType;
  illuminant: Illuminant;
  /** 目标色板颜色（照片取色）sRGB */
  targetColor?: RGB;
  steps: ProcessStep[];
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SampleOrder {
  id: string;
  code: string;
  planId: string;
  planName: string;
  woodName: string;
  cut: CutType;
  targetColor?: RGB;
  resultColor?: RGB;
  deltaE?: number;
  steps: ProcessStep[];
  /** 预览图 dataURL */
  preview?: string;
  createdAt: number;
}

export interface GrainSample {
  /** 纹理明暗因子 0(早材/暗)..1(晚材/亮) */
  g: number;
  /** 导管占比 0..1 */
  vessel: number;
}
