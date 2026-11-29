// ── 领域类型定义 ─────────────────────────────────────────────
// 木种 / 染色剂 / 工序 / 客户方案 / 打样单

export type Vec3 = [number, number, number];
export type FigureType = 'rift' | 'flat' | 'rotary'; // 径切 / 弦切 / 旋切
export type Hardness = 'soft' | 'hard';
export type SpeciesFamily = 'ring-porous' | 'diffuse-porous' | 'softwood';
export type Finish = '亮光' | '半哑' | '哑光';
export type VarnishKind = 'PU聚酯漆' | 'NC硝基漆' | '水性漆' | '木蜡油';

export interface Species {
  id: string;
  name: string;
  latin: string;
  family: SpeciesFamily;
  hardness: Hardness;
  density: number;            // kg/m3
  cost: 1 | 2 | 3;
  early: string;              // 早材基色 (sRGB hex)
  late: string;               // 晚材基色
  lateFrac: number;           // 晚材面积占比 0..1
  earlyLateDiff: number;      // 早晚材密度差 0..1，影响吸色反差
  poreSize: number;           // 导管直径 μm
  porosity: number;           // 孔隙率 / 吸液能力 0..1
  rayIntensity: number;       // 木射线（径切斑点）0..1
  ringSpacing: number;        // 生长轮间距 mm
  absorb: number;             // 整体吸色系数 0.55..1.35
  contrast: number;           // 早晚材吸色反差系数 0..1
  figureHint: FigureType;     // 该木种最典型的切法
  notes: string;
  origin: string;
}

export interface Dye {
  id: string;
  name: string;
  category: '酸性染料' | '直接染料' | '金属络合染料' | '活性染料' | '醇溶性染料';
  swatch: string;             // 满浓度在漂白枫木上的呈色 (hex)
  strength: number;           // 着色力 0.6..1.5
  penetration: number;        // 渗透能力 0..1
  lightfast: number;          // 耐光 1..5
  softwoodAffinity: number;   // 软材亲和 0.7..1.3
  hardwoodAffinity: number;   // 硬材亲和 0.7..1.3
  cost: 1 | 2 | 3;
  notes: string;
}

export type StepKind = 'sand' | 'bleach' | 'ground' | 'stain' | 'glaze' | 'topcoat';

export interface BaseStep { id: string; kind: StepKind; note?: string }
export interface SandStep extends BaseStep { kind: 'sand'; grit: number; raiseGrain: boolean }
export interface BleachStep extends BaseStep { kind: 'bleach'; level: number }
export interface GroundStep extends BaseStep { kind: 'ground'; dyeId: string; conc: number; wipe: number }
export interface StainStep extends BaseStep {
  kind: 'stain';
  mix: { dyeId: string; conc: number }[];
  depth: number;              // 渗透档 0..1
}
export interface GlazeStep extends BaseStep {
  kind: 'glaze';
  pigment: string;            // 擦色膏颜色 hex
  intensity: number;          // 0..1
  poreAccent: number;         // 0..1 导管加深
}
export interface TopcoatStep extends BaseStep {
  kind: 'topcoat';
  finish: Finish;
  varnish: VarnishKind;
  coats: number;
  film: number;               // 单遍干膜厚度 μm
}
export type Step = SandStep | BleachStep | GroundStep | StainStep | GlazeStep | TopcoatStep;

export interface ProcessTemplate {
  id: string;
  name: string;
  description: string;
  steps: Step[];
  tags: string[];
  builtIn?: boolean;
}

export interface Plan {
  id: string;
  code: string;
  customer: string;
  contact: string;
  project: string;
  speciesId: string;
  figure: FigureType;
  steps: Step[];
  targetHex: string | null;
  targetLab: Vec3 | null;
  notes: string;
  status: '洽谈' | '打样中' | '已确认' | '已下单';
  createdAt: number;
  updatedAt: number;
}

export interface SampleOrder {
  id: string;
  no: string;
  planId: string | null;
  customer: string;
  project: string;
  speciesId: string;
  figure: FigureType;
  steps: Step[];
  targetHex: string | null;
  targetLab: Vec3 | null;
  predictedLab: Vec3;
  deltaE: number;
  previews: { board: string; detail: string; door: string } | null;
  issuedTo: string;
  issuedAt: number;
  status: '草稿' | '已发出' | '车间已确认';
  notes: string;
}

export type PageId = 'try' | 'species' | 'dyes' | 'process' | 'plans' | 'orders';

export type LightPreset = 'warm' | 'neutral' | 'cool';
