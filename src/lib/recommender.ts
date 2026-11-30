// 配方推荐器：目标色 -> 染色剂配比 / 强度 / 遍数 / 底色 / 工序建议
// 粗网格全量扫描 -> 保留 top-N 候选 -> 各自坐标下降精调，指标为板面平均色 ΔE2000
import type {
  CoatFinish,
  ProcessStep,
  RGB,
  Stain,
  StainMixItem,
  WoodSpecies,
} from '../types';
import { deltaE_RGB, mixLinear, rgbToLab } from './color';
import { predictAverage, stepsToParams } from './stainModel';
import { uid } from './id';

export interface RecipeRecommendation {
  deltaE: number;
  predictedColor: RGB;
  stainMix: StainMixItem[];
  strength: number;
  coats: number;
  baseColor?: RGB;
  baseStrength: number;
  baseNeeded: boolean;
  steps: ProcessStep[];
  explanation: string[];
  tried: number;
}

export interface RecipeContext {
  wood: WoodSpecies;
  stains: Stain[];
  targetColor: RGB;
  /** 现有工序（取打磨目数与清漆设置，推荐器只替换底色/染色段） */
  existingSteps: ProcessStep[];
  finish?: CoatFinish;
}

interface Candidate {
  mix: StainMixItem[];
  strength: number;
  coats: number;
  baseColor?: RGB;
  baseStrength: number;
  deltaE: number;
  predicted: RGB;
}

export function recommendRecipe(ctx: RecipeContext): RecipeRecommendation {
  const { wood, stains, targetColor } = ctx;
  let tried = 0;

  const targetLab = rgbToLab(targetColor);
  const woodLab = rgbToLab(wood.baseColor);
  const woodChroma = Math.hypot(woodLab.a, woodLab.b);
  const targetChroma = Math.hypot(targetLab.a, targetLab.b);
  const hueWood = (Math.atan2(woodLab.b, woodLab.a) * 180) / Math.PI;
  const hueTarget = (Math.atan2(targetLab.b, targetLab.a) * 180) / Math.PI;
  let hueDiff = Math.abs(hueWood - hueTarget);
  if (hueDiff > 180) hueDiff = 360 - hueDiff;
  const needsLightBase = targetLab.L > woodLab.L + 6;
  const needsToneBase = targetChroma < woodChroma - 7 || hueDiff > 30;
  const needsBase = needsLightBase || needsToneBase;
  interface BaseOpt { color?: RGB; strength: number }
  const baseOptions: BaseOpt[] = [{ color: undefined, strength: 0.55 }];
  if (needsBase) {
    for (const t of [0.5, 0.75]) {
      for (const strength of [0.45, 0.6, 0.75]) {
        baseOptions.push({ color: mixLinear(wood.baseColor, targetColor, t), strength });
      }
    }
  }

  // 骨架工序（打磨/擦色/清漆保留），染色段由推荐器生成
  const kept = ctx.existingSteps.filter(
    (s) => s.enabled && (s.kind === 'sanding' || s.kind === 'topcoat' || s.kind === 'wipe'),
  );
  if (!kept.some((s) => s.kind === 'sanding')) {
    kept.unshift({ id: uid('step'), kind: 'sanding', label: '打磨 240#', enabled: true, grit: 240 });
  }

  function buildSteps(mix: StainMixItem[], strength: number, coats: number, base: BaseOpt): ProcessStep[] {
    const ordered: ProcessStep[] = [...kept.filter((s) => s.kind === 'sanding')];
    if (base.color) {
      ordered.push({
        id: uid('step'),
        kind: 'basecoat',
        label: '底色（推荐）',
        enabled: true,
        color: base.color,
        baseStrength: base.strength,
      });
    }
    ordered.push({
      id: uid('step'),
      kind: 'stain',
      label: '染色（推荐配比）',
      enabled: true,
      stainMix: mix,
      strength,
      coats,
    });
    ordered.push(...kept.filter((s) => s.kind === 'wipe'));
    ordered.push(...kept.filter((s) => s.kind === 'topcoat'));
    return ordered;
  }

  function evaluate(mix: StainMixItem[], strength: number, coats: number, base: BaseOpt, n: number) {
    tried++;
    const params = stepsToParams(buildSteps(mix, strength, coats, base), stains);
    const predicted = predictAverage(wood, params, n);
    return { deltaE: deltaE_RGB(predicted, targetColor), predicted };
  }

  // 候选组合：单剂 + 全部两两
  const combos: StainMixItem[][] = stains.map((s) => [{ stainId: s.id, parts: 100 }]);
  for (let i = 0; i < stains.length; i++) {
    for (let j = i + 1; j < stains.length; j++) {
      combos.push([
        { stainId: stains[i].id, parts: 50 },
        { stainId: stains[j].id, parts: 50 },
      ]);
    }
  }

  // ---- 阶段 1：粗网格 ----
  const strengthGrid = [0.1, 0.2, 0.35, 0.5, 0.7, 0.95, 1.25, 1.5];
  const coatGrid = [1, 2, 3];
  const ranked: Candidate[] = [];
  for (const base of baseOptions) {
    for (const mix of combos) {
      for (const strength of strengthGrid) {
        for (const coats of coatGrid) {
          const r = evaluate(mix, strength, coats, base, 24);
          ranked.push({
            mix, strength, coats,
            baseColor: base.color, baseStrength: base.strength,
            deltaE: r.deltaE, predicted: r.predicted,
          });
        }
      }
    }
  }
  ranked.sort((a, b) => a.deltaE - b.deltaE);

  // ---- 阶段 2：top 8 候选坐标下降精调 ----
  const fineStrength = [0.08, 0.12, 0.18, 0.25, 0.33, 0.42, 0.52, 0.62, 0.74, 0.86, 1.0, 1.15, 1.3, 1.45, 1.6];
  const fineRatio = [0.05, 0.15, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85, 0.95];
  const fineBaseStrength = [0.45, 0.55, 0.65, 0.75, 0.85];

  function refine(start: Candidate): Candidate {
    let cur = { ...start };
    const baseOf = (c: Candidate): BaseOpt => ({ color: c.baseColor, strength: c.baseStrength });
    for (let round = 0; round < 3; round++) {
      let localBest = cur;
      for (const strength of fineStrength) {
        const r = evaluate(cur.mix, strength, cur.coats, baseOf(cur), 32);
        if (r.deltaE < localBest.deltaE) localBest = { ...cur, strength, deltaE: r.deltaE, predicted: r.predicted };
      }
      for (const coats of [1, 2, 3]) {
        const r = evaluate(localBest.mix, localBest.strength, coats, baseOf(localBest), 32);
        if (r.deltaE < localBest.deltaE) localBest = { ...localBest, coats, deltaE: r.deltaE, predicted: r.predicted };
      }
      if (localBest.baseColor) {
        for (const bs of fineBaseStrength) {
          const trial = { ...localBest, baseStrength: bs };
          const r = evaluate(trial.mix, trial.strength, trial.coats, baseOf(trial), 32);
          if (r.deltaE < localBest.deltaE) localBest = { ...trial, deltaE: r.deltaE, predicted: r.predicted };
        }
      }
      if (localBest.mix.length === 2) {
        for (const r0 of fineRatio) {
          const mix = [
            { stainId: localBest.mix[0].stainId, parts: Math.round(r0 * 100) },
            { stainId: localBest.mix[1].stainId, parts: Math.round((1 - r0) * 100) },
          ];
          const r = evaluate(mix, localBest.strength, localBest.coats, baseOf(localBest), 32);
          if (r.deltaE < localBest.deltaE) localBest = { ...localBest, mix, deltaE: r.deltaE, predicted: r.predicted };
        }
      }
      if (localBest.deltaE >= cur.deltaE - 1e-9) break;
      cur = localBest;
    }
    return cur;
  }

  const finals = ranked.slice(0, 8).map(refine);
  finals.sort((a, b) => a.deltaE - b.deltaE);
  let best = finals[0];

  // ---- 阶段 3：大样本复核，消除 Halton 噪声 ----
  const check = evaluate(best.mix, best.strength, best.coats, { color: best.baseColor, strength: best.baseStrength }, 192);
  best = { ...best, deltaE: check.deltaE, predicted: check.predicted };

  const steps = buildSteps(best.mix, best.strength, best.coats, { color: best.baseColor, strength: best.baseStrength });
  const explanation: string[] = [];
  const used = best.mix
    .map((m) => {
      const s = stains.find((x) => x.id === m.stainId)!;
      const total = best.mix.reduce((sum, x) => sum + x.parts, 0);
      return `${s.name} ${Math.round((m.parts / total) * 100)}%`;
    })
    .join(' + ');
  explanation.push(`染色剂：${used}`);
  explanation.push(`建议浓度 ${Math.round(best.strength * 100)}%（相对原液），染色 ${best.coats} 遍`);
  if (best.baseColor) {
    explanation.push(
      needsLightBase
        ? '目标色偏亮，先做浅底色打底再染色'
        : '目标与木材本色色相/饱和度差异大，先做调色色底中和再染色',
    );
  }
  explanation.push(
    `木种硬度 ${wood.hardness.toFixed(2)}，吸色系数 ${(1.25 - wood.hardness).toFixed(2)}，硬材建议延长渗透等待时间`,
  );
  if (steps.some((s) => s.kind === 'topcoat' && s.finish === 'gloss')) {
    explanation.push('亮光清漆厚膜会黄变，配比已按现有清漆厚度补偿');
  }
  explanation.push(
    best.deltaE < 3
      ? `预测 ΔE₂₀₀₀ = ${best.deltaE.toFixed(2)}，满足车间 ΔE<3 验收线`
      : `预测 ΔE₂₀₀₀ = ${best.deltaE.toFixed(2)}，已接近现有染色剂色域极限，建议打样后人工微调`,
  );

  return {
    deltaE: best.deltaE,
    predictedColor: best.predicted,
    stainMix: best.mix,
    strength: best.strength,
    coats: best.coats,
    baseColor: best.baseColor,
    baseStrength: best.baseStrength,
    baseNeeded: needsBase,
    steps,
    explanation,
    tried,
  };
}

/**
 * 换木种校验：同一工序在新木种上的颜色变化方向是否合理。
 * 硬材 -> 软材应变深；早材密度差大的木材纹理对比应增强。
 */
export function switchWoodSanity(
  fromWood: WoodSpecies,
  toWood: WoodSpecies,
  stains: Stain[],
  steps: ProcessStep[],
): { ok: boolean; messages: string[] } {
  const params = stepsToParams(steps, stains);
  const c1 = rgbToLab(predictAverage(fromWood, params, 96));
  const c2 = rgbToLab(predictAverage(toWood, params, 96));
  const messages: string[] = [];
  let ok = true;

  const dL = c2.L - c1.L;
  if (toWood.hardness < fromWood.hardness - 0.15) {
    if (dL > 4) {
      ok = false;
      messages.push(`异常：换到更软的${toWood.name}反而变亮（ΔL=${dL.toFixed(1)}），软材应吃色更深`);
    } else {
      messages.push(`合理：软材${toWood.name}吃色更深，明度变化 ΔL=${dL.toFixed(1)}`);
    }
  } else if (toWood.hardness > fromWood.hardness + 0.15) {
    if (dL < -4) {
      ok = false;
      messages.push(`异常：换到更硬的${toWood.name}反而变暗（ΔL=${dL.toFixed(1)}），硬材应吃色浅`);
    } else {
      messages.push(`合理：硬材${toWood.name}吃色较浅，明度变化 ΔL=${dL.toFixed(1)}`);
    }
  } else {
    messages.push(`两种木材硬度接近，明度变化 ΔL=${dL.toFixed(1)}`);
  }
  messages.push(`色相随木种本色偏移：Δa=${(c2.a - c1.a).toFixed(1)}，Δb=${(c2.b - c1.b).toFixed(1)}`);
  return { ok, messages };
}
