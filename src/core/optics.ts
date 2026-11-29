// ── 木器染色正向光学模型 ──────────────────────────────────────
// 一条链路: 木材基色 → 漂白 → 底色(ground) → 染色(stain) → 擦色(glaze) → 清漆(topcoat)
// 用 Beer–Lambert 透射率叠加，染料吸收谱由"满浓度在枫木上的呈色"反解。
//
// 关键设计: CPU 侧算的是"面积加权平均反射率"（相当于色差仪读数），
// GLSL 侧逐像素算同一套公式，只是把早/晚材、导管、木纹权重摊到每个片元。
// 两边共用同一组常量（见 PIPE_CONST），保证预览与 ΔE 读数一致。

import type {
  Dye, Finish, FigureType, Species, Step, StainStep, GlazeStep, TopcoatStep,
  GroundStep, BleachStep, SandStep, VarnishKind, Vec3, LightPreset,
} from './types';
import {
  clamp, clamp01, linearToLab, hexToLinear, mixLab, deltaE2000, labToLch, hueName,
} from './color';

// 统一常量，shader 里以相同数值出现
export const PIPE_CONST = {
  refMapleR: 0.78,          // 漂白枫木参考反射率（用于把色卡 hex 反解成吸收谱）
  minTransmittance: 0.015,  // 透射率下限，防止吸收谱过深导致数值病态
  depthBase: 0.55,          // 渗透档对所有染色的最低乘子
  depthSpan: 0.95,          // 渗透档的额外乘子范围
  glazePigmentMix: 0.42,    // 擦色膏在表层覆盖率 1 时的混合比
  glazePoreBoost: 0.75,     // 导管加深对擦色可见度的影响
  topcoatK: [0.00052, 0.00105, 0.00305] as Vec3, // 漆膜吸收系数 / μm（蓝通道最强 → 发黄）
  ncYellowBoost: 1.55,      // 硝基漆黄变快
  waterYellowBoost: 0.55,   // 水性漆黄变小
  waxYellowBoost: 0.45,     // 木蜡油几乎不黄变
  coatScatter: 0.010,       // 漆膜本身的漫散射（轻微提亮）
  glossLift: { 亮光: 0.048, 半哑: 0.030, 哑光: 0.014 } as Record<Finish, number>,
  glossAperture: [1.35, 1.0, 0.62] as Vec3, // 亮光漆使明暗对比更强（更"透"）
};

export interface DyeUsage { dyeId: string; conc: number }

export interface StainLayer {
  usages: DyeUsage[];
  depth: number;
  trans: Vec3;        // 合成后的等效透射率（已含浓度）
}

export interface OpticalStack {
  speciesId: string;
  figure: FigureType;
  baseLinear: Vec3;         // 面积加权基色（线性）
  baseEarlyLinear: Vec3;
  baseLateLinear: Vec3;
  bleach: number;
  stain: StainLayer | null;
  glaze: { pigmentLinear: Vec3; intensity: number; poreAccent: number } | null;
  topcoat: { filmUm: number; finish: Finish; varnish: VarnishKind } | null;
  sand: { grit: number; raiseGrain: boolean } | null;
}

export interface EvalResult {
  lab: Vec3;
  linear: Vec3;
  stack: OpticalStack;
  perStep: { stepId: string; label: string; lab: Vec3 }[];
  reaches: boolean;         // 是否超出 sRGB 色域
}

// ── 工具 ──────────────────────────────────────────────────────
const luma = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** 把染料色卡反解成逐通道透射率 T（在参考枫木上呈色） */
export function dyeTransmittance(dye: Dye): Vec3 {
  const sw = hexToLinear(dye.swatch);
  const t: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    t[i] = clamp(sw[i] / PIPE_CONST.refMapleR, PIPE_CONST.minTransmittance, 1);
  }
  return t;
}

/** 某木种对某染料的整体吸色系数 s（越大上色越深） */
export function absorbFactor(species: Species, dye: Dye, depth = 1): number {
  const affinity = species.hardness === 'soft' ? dye.softwoodAffinity : dye.hardwoodAffinity;
  // 渗透力强的染料在致密木材里受阻碍小；渗透差的在硬材里更难下去
  const pen = 0.62 + 0.55 * dye.penetration;
  const porosityTerm = 0.72 + 0.55 * species.porosity;
  const depthTerm = PIPE_CONST.depthBase + PIPE_CONST.depthSpan * clamp01(depth);
  return species.absorb * affinity * pen * porosityTerm * depthTerm * dye.strength;
}

/** 砂光目数：越细表面越亮、纹理越平；粗砂 + 起毛 → 纹理反差更大 */
export function sandEffect(grit: number, raiseGrain: boolean): { lift: number; contrast: number } {
  const fine = clamp01((grit - 100) / 300); // 100→0, 400→1
  const lift = 0.012 + fine * 0.028;
  const contrast = (1 - fine) * 0.22 + (raiseGrain ? 0.16 : 0);
  return { lift, contrast };
}

/** 漂白：提升明度、压低彩度 */
export function bleachEffect(level: number) {
  const t = clamp01(level);
  return { lift: t * 0.10, desat: t * 0.55 };
}

// ── 逐层应用 ──────────────────────────────────────────────────
function applyTopcoatAvg(
  R: Vec3,
  filmUm: number,
  finish: Finish,
  varnish: VarnishKind,
): Vec3 {
  const boost =
    varnish === 'NC硝基漆' ? PIPE_CONST.ncYellowBoost
      : varnish === '水性漆' ? PIPE_CONST.waterYellowBoost
        : varnish === '木蜡油' ? PIPE_CONST.waxYellowBoost
          : 1;
  const out: Vec3 = [0, 0, 0];
  const scatter = PIPE_CONST.coatScatter * (1 - Math.exp(-filmUm / 90));
  const spec = PIPE_CONST.glossLift[finish];
  for (let i = 0; i < 3; i++) {
    const absorb = Math.exp(-PIPE_CONST.topcoatK[i] * boost * filmUm);
    let v = R[i] * absorb + scatter;
    v = v + spec * (1 - v) * 0.62;
    out[i] = clamp01(v);
  }
  return out;
}

/** 近似反演清漆层，用于推荐算法给求解器一个好初值 */
export function invertTopcoatApprox(
  R: Vec3,
  filmUm: number,
  finish: Finish,
  varnish: VarnishKind,
): Vec3 {
  const boost =
    varnish === 'NC硝基漆' ? PIPE_CONST.ncYellowBoost
      : varnish === '水性漆' ? PIPE_CONST.waterYellowBoost
        : varnish === '木蜡油' ? PIPE_CONST.waxYellowBoost
          : 1;
  const scatter = PIPE_CONST.coatScatter * (1 - Math.exp(-filmUm / 90));
  const spec = PIPE_CONST.glossLift[finish];
  const out: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    let v = (R[i] - spec * 0.62) / Math.max(1e-3, 1 - spec * 0.62);
    v = (v - scatter) / Math.exp(-PIPE_CONST.topcoatK[i] * boost * filmUm);
    out[i] = clamp(v, 0.002, 1);
  }
  return out;
}

/** 面积加权基色 */
export function woodBaseAvg(species: Species): Vec3 {
  const e = hexToLinear(species.early);
  const l = hexToLinear(species.late);
  const wl = clamp01(species.lateFrac);
  return [e[0] * (1 - wl) + l[0] * wl, e[1] * (1 - wl) + l[1] * wl, e[2] * (1 - wl) + l[2] * wl];
}

function findStepKinds(steps: Step[]) {
  const sand = steps.find((s): s is SandStep => s.kind === 'sand') ?? null;
  const bleach = steps.find((s): s is BleachStep => s.kind === 'bleach') ?? null;
  const ground = steps.find((s): s is GroundStep => s.kind === 'ground') ?? null;
  const stain = steps.find((s): s is StainStep => s.kind === 'stain') ?? null;
  const glaze = steps.find((s): s is GlazeStep => s.kind === 'glaze') ?? null;
  const coats = steps.filter((s): s is TopcoatStep => s.kind === 'topcoat');
  return { sand, bleach, ground, stain, glaze, coats };
}

/** 把工序编译成可求值的光学栈 */
export function compileStack(species: Species, figure: FigureType, steps: Step[], dyeById: Map<string, Dye>): OpticalStack {
  const { sand, bleach, ground, stain, glaze, coats } = findStepKinds(steps);
  const baseLate = hexToLinear(species.late);
  const baseEarly = hexToLinear(species.early);

  let baseEarlyLinear = baseEarly;
  let baseLateLinear = baseLate;
  let bl = 0;

  if (sand) {
    const eff = sandEffect(sand.grit, sand.raiseGrain);
    // 起毛会让早材被磨掉更多 → 晚材占比看起来升高（反差加大）
    baseEarlyLinear = [baseEarlyLinear[0], baseEarlyLinear[1], baseEarlyLinear[2]].map((v) => clamp01(v + eff.lift)) as Vec3;
    baseLateLinear = [baseLateLinear[0], baseLateLinear[1], baseLateLinear[2]].map((v) => clamp01(v + eff.lift * 0.8)) as Vec3;
  }
  if (bleach) {
    bl = clamp01(bleach.level);
    const eff = bleachEffect(bl);
    const apply = (c: Vec3): Vec3 => {
      const L = luma(c);
      return c.map((v) => clamp01(v + eff.lift * (0.4 + L))) as Vec3;
    };
    baseEarlyLinear = apply(baseEarlyLinear);
    baseLateLinear = apply(baseLateLinear);
  }

  // 底色 + 染色合并成一层等效透射
  const usages: DyeUsage[] = [];
  let depth = 0.6;
  if (ground) usages.push({ dyeId: ground.dyeId, conc: ground.conc * (1 - ground.wipe * 0.45) });
  if (stain) {
    for (const m of stain.mix) if (m.conc > 0.001) usages.push({ dyeId: m.dyeId, conc: m.conc });
    depth = stain.depth;
  }
  let stainLayer: StainLayer | null = null;
  if (usages.length) {
    // Beer–Lambert 叠加: T_total = Π T_i^(c_i * s_i)
    const acc: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let logT = 0;
      for (const u of usages) {
        const dye = dyeById.get(u.dyeId);
        if (!dye) continue;
        const T = dyeTransmittance(dye);
        const s = absorbFactor(species, dye, depth);
        logT += Math.log(Math.max(PIPE_CONST.minTransmittance, T[i])) * u.conc * s;
      }
      acc[i] = Math.exp(logT);
    }
    stainLayer = { usages, depth, trans: acc };
  }

  const wl = clamp01(species.lateFrac);
  // 起毛/粗砂会让早晚材吸色差异更明显
  const sandC = sand ? sandEffect(sand.grit, sand.raiseGrain).contrast : 0;
  const contrastMul = 1 + sandC;
  const baseLinear: Vec3 = [
    baseEarlyLinear[0] * (1 - wl) + baseLateLinear[0] * wl,
    baseEarlyLinear[1] * (1 - wl) + baseLateLinear[1] * wl,
    baseEarlyLinear[2] * (1 - wl) + baseLateLinear[2] * wl,
  ];

  const glazeLayer = glaze
    ? { pigmentLinear: hexToLinear(glaze.pigment), intensity: clamp01(glaze.intensity), poreAccent: clamp01(glaze.poreAccent) }
    : null;

  let filmUm = 0;
  let finish: Finish = '哑光';
  let varnish: VarnishKind = 'PU聚酯漆';
  if (coats.length) {
    for (const c of coats) filmUm += c.coats * c.film;
    finish = coats[coats.length - 1].finish;
    varnish = coats[coats.length - 1].varnish;
  }

  return {
    speciesId: species.id,
    figure,
    baseLinear,
    baseEarlyLinear,
    baseLateLinear,
    bleach: bl,
    stain: stainLayer,
    glaze: glazeLayer,
    topcoat: filmUm > 0 ? { filmUm, finish, varnish } : null,
    sand: sand ? { grit: sand.grit, raiseGrain: sand.raiseGrain } : null,
  };
}

/** 用编译好的栈求平均 Lab */
export function evaluateStack(stack: OpticalStack): Vec3 {
  let R: Vec3 = [...stack.baseLinear] as Vec3;
  if (stack.stain) {
    R = [R[0] * stack.stain.trans[0], R[1] * stack.stain.trans[1], R[2] * stack.stain.trans[2]];
  }
  if (stack.glaze) {
    const g = stack.glaze.intensity * (0.42 + 0.5 * stack.glaze.poreAccent * PIPE_CONST.glazePoreBoost);
    const amt = clamp01(g * PIPE_CONST.glazePigmentMix * 1.9);
    R = [
      R[0] + (stack.glaze.pigmentLinear[0] - R[0]) * amt,
      R[1] + (stack.glaze.pigmentLinear[1] - R[1]) * amt,
      R[2] + (stack.glaze.pigmentLinear[2] - R[2]) * amt,
    ];
  }
  if (stack.topcoat) {
    R = applyTopcoatAvg(R, stack.topcoat.filmUm, stack.topcoat.finish, stack.topcoat.varnish);
  }
  return linearToLab(R);
}

/** 完整求值：带逐步明细，供"每一步都能看效果" */
export function evaluateSteps(species: Species, figure: FigureType, steps: Step[], dyeById: Map<string, Dye>): EvalResult {
  const stack = compileStack(species, figure, steps, dyeById);
  const perStep: EvalResult['perStep'] = [];
  const ordered = steps;

  // 逐步累积
  const acc: Step[] = [];
  const labelOf = (s: Step): string => {
    switch (s.kind) {
      case 'sand': { const x = s as SandStep; return `打磨 ${x.grit}目`; }
      case 'bleach': return `漂白 ${Math.round((s as BleachStep).level * 100)}%`;
      case 'ground': return '打底色';
      case 'stain': return '染色';
      case 'glaze': return '擦色';
      case 'topcoat': { const t = s as TopcoatStep; return `${t.varnish} ${t.coats}遍`; }
    }
  };
  for (const s of ordered) {
    acc.push(s);
    const st = compileStack(species, figure, acc, dyeById);
    perStep.push({ stepId: s.id, label: labelOf(s), lab: evaluateStack(st) });
  }
  if (perStep.length === 0) {
    perStep.push({ stepId: '__base', label: '原木', lab: evaluateStack(stack) });
  }

  const lab = evaluateStack(stack);
  const R = labToLinearRough(lab);
  const reaches = R.some((v) => v < -0.002 || v > 1.002);
  return { lab, linear: R, stack, perStep, reaches };
}

function labToLinearRough(lab: Vec3): Vec3 {
  // 避免循环依赖，内联一份最小实现
  const [L, a, b] = lab;
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (f: number) => {
    const f3 = f * f * f;
    return f3 > 216 / 24389 ? f3 : (116 * f - 16) / (24389 / 27);
  };
  const X = inv(fx) * 0.95047;
  const Y = inv(fy);
  const Z = inv(fz) * 1.08883;
  return [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
}

// ── 光照：暖光 / 中性 / 冷光下的观感对比 ─────────────────────
export interface LightSpec { name: string; cct: number; xyzMul: Vec3; note: string }

// 用简化的"色适应 + 光源色度"近似：暖光压低蓝、抬红
export const LIGHTS: Record<LightPreset, LightSpec> = {
  warm: { name: '暖光 2700K', cct: 2700, xyzMul: [1.09, 1.0, 0.79], note: '家居主灯，木色偏红黄' },
  neutral: { name: '中性 4000K', cct: 4000, xyzMul: [1.0, 1.0, 1.0], note: '自然光/中性白' },
  cool: { name: '冷光 6500K', cct: 6500, xyzMul: [0.93, 1.0, 1.16], note: '窗边天光，木色偏青灰' },
};

export function labUnderLight(lab: Vec3, preset: LightPreset): Vec3 {
  const mul = LIGHTS[preset].xyzMul;
  const [L, a, b] = lab;
  // 在 LAB 空间做近似：暖光 L 略升、b* 升；冷光反之
  const warm = preset === 'warm' ? 1 : preset === 'cool' ? -1 : 0;
  return [L + warm * 1.2, a + warm * 1.1, b + warm * 4.6 * (mul[2] > 1 ? -1 : 1)];
}

export interface SpeciesShift {
  toSpeciesId: string;
  toSpeciesName: string;
  dL: number;
  dC: number;
  dH: number;
  deltaE: number;
  direction: string;
}

/** 换木种时颜色变化方向是否合理：更深的木材应更暗、更暖的木材应更暖 */
export function speciesDirectionReport(
  baseLab: Vec3,
  otherLab: Vec3,
  baseSp: Species,
  otherSp: Species,
): SpeciesShift {
  const [L1, , ] = baseLab;
  const [, , h1] = labToLch(baseLab);
  const [L2, C2] = [otherLab[0], labToLch(otherLab)[1]];
  const h2 = labToLch(otherLab)[2];
  const dL = L2 - L1;
  const dC = C2 - labToLch(baseLab)[1];
  let dH = h2 - h1;
  if (dH > 180) dH -= 360;
  if (dH < -180) dH += 360;

  const baseDensity = baseSp.density;
  const otherDensity = otherSp.density;
  const expectDarker = otherDensity > baseDensity;
  const parts: string[] = [];
  const darker = dL < -0.8;
  const lighter = dL > 0.8;
  if (expectDarker && darker) parts.push(`密度 ${baseDensity}→${otherDensity}，上色更深（ΔL ${dL.toFixed(1)}）`);
  else if (!expectDarker && lighter) parts.push(`密度 ${baseDensity}→${otherDensity}，上色更浅（ΔL +${dL.toFixed(1)}）`);
  else if (expectDarker && lighter) parts.push(`密度升高但明度反升，是导热/吸色差异主导（ΔL +${dL.toFixed(1)}）`);
  else if (!expectDarker && darker) parts.push(`密度降低但明度下降，是底色偏深主导（ΔL ${dL.toFixed(1)}）`);
  else parts.push(`明度基本持平（ΔL ${dL.toFixed(1)}）`);
  if (Math.abs(dH) > 1.5) parts.push(`色相向${hueName(h2)}偏 ${dH > 0 ? '+' : ''}${dH.toFixed(0)}°`);
  if (Math.abs(dC) > 1.5) parts.push(`彩度${dC > 0 ? '升高' : '降低'} ${Math.abs(dC).toFixed(1)}`);

  return {
    toSpeciesId: otherSp.id,
    toSpeciesName: otherSp.name,
    dL, dC, dH,
    deltaE: deltaE2000(baseLab, otherLab),
    direction: parts.join('；'),
  };
}

/** 渲染用参数：CPU/GPU 共用的 uniform 集合 */
export interface RenderParams {
  earlyLin: Vec3;
  lateLin: Vec3;
  lateFrac: number;
  earlyLateDiff: number;
  poreSize: number;
  porosity: number;
  rayIntensity: number;
  ringSpacing: number;
  contrast: number;
  absorb: number;
  stainTrans: Vec3;
  stainEarlyBoost: number;   // 早材吃色更深的倍数
  glazePigment: Vec3;
  glazeIntensity: number;
  glazePoreAccent: number;
  filmUm: number;
  finish: Finish;
  varnish: VarnishKind;
  grainSeed: number;
  figureKind: number;        // 0 径切 1 弦切 2 旋切
  lightPreset: number;       // 0 暖 1 中性 2 冷
  highlight: number;
}

export function toRenderParams(
  species: Species,
  figure: FigureType,
  steps: Step[],
  dyeById: Map<string, Dye>,
  seed = 1,
): RenderParams {
  const stack = compileStack(species, figure, steps, dyeById);
  const stain = stack.stain;
  const { stain: stainStep } = findStepKinds(steps);
  const depth = stainStep ? stainStep.depth : 0.6;

  // 早材吃色深: 环孔材最明显；早晚材密度差越大越明显
  const ringPorous = species.family === 'ring-porous';
  const earlyBoost = 1 + (ringPorous ? 0.55 : 0.18) * species.contrast * (1 + species.earlyLateDiff) * (0.5 + depth);

  const figureKind = figure === 'rift' ? 0 : figure === 'flat' ? 1 : 2;

  return {
    earlyLin: stack.baseEarlyLinear,
    lateLin: stack.baseLateLinear,
    lateFrac: clamp01(species.lateFrac),
    earlyLateDiff: species.earlyLateDiff,
    poreSize: species.poreSize,
    porosity: species.porosity,
    rayIntensity: species.rayIntensity,
    ringSpacing: species.ringSpacing,
    contrast: species.contrast,
    absorb: species.absorb,
    stainTrans: stain ? stain.trans : [1, 1, 1],
    stainEarlyBoost: earlyBoost,
    glazePigment: stack.glaze ? stack.glaze.pigmentLinear : [0, 0, 0],
    glazeIntensity: stack.glaze ? stack.glaze.intensity : 0,
    glazePoreAccent: stack.glaze ? stack.glaze.poreAccent : 0,
    filmUm: stack.topcoat ? stack.topcoat.filmUm : 0,
    finish: stack.topcoat ? stack.topcoat.finish : '哑光',
    varnish: stack.topcoat ? stack.topcoat.varnish : 'PU聚酯漆',
    grainSeed: seed,
    figureKind,
    lightPreset: 1,
    highlight: PIPE_CONST.glossAperture[stack.topcoat ? (stack.topcoat.finish === '亮光' ? 0 : stack.topcoat.finish === '半哑' ? 1 : 2) : 2],
  };
}

export { mixLab };
