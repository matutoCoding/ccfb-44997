// 内置测试数据：8 种木材 + 12 种染色剂 + 默认工序模板
import type { ProcessStep, Stain, WoodSpecies } from '../types';
import { uid } from './id';

export const SEED_WOODS: WoodSpecies[] = [
  {
    id: 'wood_oak_white',
    name: '白橡木',
    baseColor: [214, 196, 164],
    hardness: 0.72,
    earlyLateDelta: 0.62,
    vesselSize: 0.66,
    ringFreq: 3.2,
    grainContrast: 0.55,
    seed: 11,
    note: '大山纹，导管粗、吃色不均，染色后纹理突出',
  },
  {
    id: 'wood_oak_red',
    name: '红橡木',
    baseColor: [196, 142, 108],
    hardness: 0.68,
    earlyLateDelta: 0.58,
    vesselSize: 0.62,
    ringFreq: 3.4,
    grainContrast: 0.5,
    seed: 23,
    note: '自带粉红棕底，冷色染色剂容易发灰',
  },
  {
    id: 'wood_ash',
    name: '白蜡木',
    baseColor: [222, 206, 178],
    hardness: 0.78,
    earlyLateDelta: 0.55,
    vesselSize: 0.58,
    ringFreq: 3.8,
    grainContrast: 0.48,
    seed: 37,
    note: '纹理粗犷明亮，适合浅色系',
  },
  {
    id: 'wood_walnut',
    name: '黑胡桃木',
    baseColor: [122, 84, 58],
    hardness: 0.66,
    earlyLateDelta: 0.34,
    vesselSize: 0.42,
    ringFreq: 4.6,
    grainContrast: 0.38,
    seed: 41,
    note: '深棕带紫，深色染色后色差收敛',
  },
  {
    id: 'wood_cherry',
    name: '樱桃木',
    baseColor: [198, 138, 112],
    hardness: 0.6,
    earlyLateDelta: 0.3,
    vesselSize: 0.3,
    ringFreq: 5.2,
    grainContrast: 0.3,
    seed: 53,
    note: '细腻暖红底，随时间氧化加深',
  },
  {
    id: 'wood_maple_hard',
    name: '硬枫木',
    baseColor: [232, 218, 190],
    hardness: 0.9,
    earlyLateDelta: 0.22,
    vesselSize: 0.18,
    ringFreq: 6.4,
    grainContrast: 0.2,
    seed: 67,
    note: '极硬且致密，吃色浅、易花，需慢干染色剂',
  },
  {
    id: 'wood_beech',
    name: '榉木',
    baseColor: [214, 168, 132],
    hardness: 0.76,
    earlyLateDelta: 0.4,
    vesselSize: 0.34,
    ringFreq: 5.6,
    grainContrast: 0.34,
    seed: 71,
    note: '均匀暖黄，导管细，染色表现稳定',
  },
  {
    id: 'wood_pine_radiata',
    name: '辐射松',
    baseColor: [226, 198, 150],
    hardness: 0.32,
    earlyLateDelta: 0.85,
    vesselSize: 0.46,
    ringFreq: 2.6,
    grainContrast: 0.72,
    seed: 83,
    note: '软材早晚材差极大，易深浅不均，建议先做底得宝',
  },
];

export const SEED_STAINS: Stain[] = [
  { id: 'stain_walnut_dark', name: '深胡桃', color: [74, 46, 28], penetration: 0.62, tint: 1.05, note: '深棕主剂' },
  { id: 'stain_walnut_light', name: '浅胡桃', color: [138, 96, 60], penetration: 0.66, tint: 0.95 },
  { id: 'stain_reddish_brown', name: '红棕', color: [128, 58, 36], penetration: 0.7, tint: 1.0, note: '暖调红棕' },
  { id: 'stain_cherry', name: '樱桃红', color: [156, 58, 44], penetration: 0.74, tint: 0.95 },
  { id: 'stain_mahogany', name: '红木色', color: [96, 34, 26], penetration: 0.6, tint: 1.1 },
  { id: 'stain_oak_golden', name: '金黄橡木', color: [196, 142, 58], penetration: 0.72, tint: 0.9 },
  { id: 'stain_honey', name: '蜂蜜色', color: [214, 168, 92], penetration: 0.76, tint: 0.85 },
  { id: 'stain_ebony', name: '乌木黑', color: [28, 24, 22], penetration: 0.55, tint: 1.25, note: '高浓度黑剂' },
  { id: 'stain_jet_black', name: '透漆黑', color: [14, 12, 11], penetration: 0.6, tint: 1.45, note: '极深黑，多遍可近纯黑' },
  { id: 'stain_gray', name: '摩登灰', color: [96, 98, 99], penetration: 0.64, tint: 0.95, note: '中性灰，带极轻冷调' },
  { id: 'stain_white_wash', name: '复古白', color: [226, 222, 212], penetration: 0.8, tint: 0.7, note: '高渗透擦白剂' },
  { id: 'stain_teal', name: '墨绿', color: [46, 84, 72], penetration: 0.58, tint: 1.0 },
  { id: 'stain_navy', name: '藏蓝', color: [38, 52, 84], penetration: 0.56, tint: 1.05 },
];

let stepSeq = 0;
function step(partial: Omit<ProcessStep, 'id' | 'enabled' | 'label'> & { label: string }): ProcessStep {
  stepSeq++;
  return { id: uid(`step${stepSeq}`), enabled: true, ...partial };
}

/** 新建方案时的默认工序 */
export function defaultSteps(): ProcessStep[] {
  stepSeq = 0;
  return [
    step({ kind: 'sanding', label: '打磨 240#', grit: 240 }),
    step({
      kind: 'stain',
      label: '染色 浅胡桃',
      stainMix: [{ stainId: 'stain_walnut_light', parts: 100 }],
      strength: 0.7,
      coats: 1,
    }),
    step({ kind: 'wipe', label: '擦色' }),
    step({ kind: 'topcoat', label: '清漆 哑光 ×2', finish: 'matte', thickness: 30, topCoats: 2 }),
  ];
}

export function emptySteps(): ProcessStep[] {
  stepSeq = 0;
  return [step({ kind: 'sanding', label: '打磨 240#', grit: 240 })];
}
