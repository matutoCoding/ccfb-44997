// ── 配方反解与推荐 ────────────────────────────────────────────
// 目标色板 → 需要的吸收谱 → 非负最小二乘选出少量染料 → Nelder-Mead 精修
// 目标函数用的就是界面上显示的那个 evaluate()，所以报出的 ΔE 一定可达。

import type { Dye, FigureType, Finish, Species, Step, VarnishKind, Vec3 } from './types';
import {
  clamp, clamp01, linearToLab, labToLinear, deltaE2000, labToLch, hexToLab, labToHex, hueName,
} from './color';
import {
  PIPE_CONST, absorbFactor, compileStack, evaluateStack, dyeTransmittance,
  invertTopcoatApprox, woodBaseAvg, sandEffect, bleachEffect, evaluateSteps,
} from './optics';
import { newStepId } from './library';

export interface RecipeMix { dyeId: string; conc: number }

export interface Recipe {
  speciesId: string;
  figure: FigureType;
  steps: Step[];
  mix: RecipeMix[];
  depth: number;
  bleach: number;
  glaze: { pigment: string; intensity: number; poreAccent: number } | null;
  finish: Finish;
  varnish: VarnishKind;
  coats: number;
  filmPerCoat: number;
  predictedLab: Vec3;
  predictedHex: string;
  deltaE: number;
  alternatives: { mix: RecipeMix[]; deltaE: number; predictedHex: string }[];
  warnings: string[];
  /** 相对于当前木种的可达性判断，用于在界面上如实告警 */
  feasibility: { level: 'good' | 'tight' | 'out-of-gamut'; message: string };
  iterations: number;
  solverNotes: string;
}

export interface SolveInput {
  species: Species;
  figure: FigureType;
  target: Vec3;              // Lab
  dyes: Dye[];
  /** 允许的漆种与光泽，默认 PU + 半哑 */
  varnishOptions?: VarnishKind[];
  finishOptions?: Finish[];
  allowBleach?: boolean;
  allowGlaze?: boolean;
  maxDyes?: number;
  seed?: number;
}

// ── 步骤构造 ──────────────────────────────────────────────────
export function buildSteps(p: {
  bleach: number;
  mix: RecipeMix[];
  depth: number;
  glaze: { pigment: string; intensity: number; poreAccent: number } | null;
  finish: Finish;
  varnish: VarnishKind;
  coats: number;
  filmPerCoat: number;
  groundSplit?: number;      // 0..1，把多少比例放到打底色
  grit?: number;
}): Step[] {
  const steps: Step[] = [
    { id: newStepId('s'), kind: 'sand', grit: p.grit ?? 180, raiseGrain: false },
    { id: newStepId('s'), kind: 'sand', grit: 240, raiseGrain: false },
  ];
  if (p.bleach > 0.001) {
    steps.push({ id: newStepId('s'), kind: 'bleach', level: clamp01(p.bleach) });
  }
  const split = p.groundSplit ?? 0;
  const depth = clamp(p.depth, 0.05, 1);
  if (split > 0.01 && p.mix.length) {
    const ground = p.mix.map((m) => ({ dyeId: m.dyeId, conc: m.conc * split }));
    const rest = p.mix.map((m) => ({ dyeId: m.dyeId, conc: m.conc * (1 - split) }));
    steps.push({ id: newStepId('s'), kind: 'ground', dyeId: ground[0].dyeId, conc: ground.reduce((a, b) => a + b.conc, 0), wipe: 0.32 });
    steps.push({ id: newStepId('s'), kind: 'stain', mix: rest, depth });
  } else {
    steps.push({ id: newStepId('s'), kind: 'stain', mix: p.mix.map((m) => ({ ...m })), depth });
  }
  if (p.glaze && p.glaze.intensity > 0.001) {
    steps.push({ id: newStepId('s'), kind: 'glaze', pigment: p.glaze.pigment, intensity: p.glaze.intensity, poreAccent: p.glaze.poreAccent });
  }
  steps.push({ id: newStepId('s'), kind: 'topcoat', finish: p.finish, varnish: p.varnish, coats: p.coats, film: p.filmPerCoat });
  return steps;
}

// ── 小工具 ────────────────────────────────────────────────────
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** 目标函数：ΔE2000 + 用量轻正则（偏好省染料的配方） */
function makeObjective(
  species: Species,
  figure: FigureType,
  target: Vec3,
  dyes: Dye[],
  dyeById: Map<string, Dye>,
  fixed: { finish: Finish; varnish: VarnishKind; coats: number; filmPerCoat: number; allowBleach: boolean; allowGlaze: boolean; glazePigment: string },
) {
  const nDyes = dyes.length;
  const iDepth = nDyes;
  const iBleach = nDyes + 1;
  const iGlaze = nDyes + 2;
  const iSplit = nDyes + 3;
  const dim = nDyes + 4;

  const api = {
    dim,
    iDepth, iBleach, iGlaze, iSplit,
    eval(x: number[]): { de: number; lab: Vec3; steps: Step[]; mix: RecipeMix[]; penalty: number } {
      let penalty = 0;
      const mix: RecipeMix[] = [];
      for (let i = 0; i < nDyes; i++) {
        let c = x[i];
        if (c < 0) { penalty += -c * 0.25; c = 0; }
        if (c > 1.5) { penalty += (c - 1.5) * 0.25; c = 1.5; }
        if (c > 0.0005) mix.push({ dyeId: dyes[i].id, conc: c });
      }
      let depth = x[iDepth];
      if (depth < 0.12) { penalty += (0.12 - depth) * 0.2; depth = 0.12; }
      if (depth > 1) { penalty += (depth - 1) * 0.2; depth = 1; }
      let bleach = fixed.allowBleach ? x[iBleach] : 0;
      if (bleach < 0) { penalty += -bleach * 0.2; bleach = 0; }
      if (bleach > 0.85) { penalty += (bleach - 0.85) * 0.2; bleach = 0.85; }
      let glazeI = fixed.allowGlaze ? x[iGlaze] : 0;
      if (glazeI < 0) { penalty += -glazeI * 0.2; glazeI = 0; }
      if (glazeI > 0.7) { penalty += (glazeI - 0.7) * 0.2; glazeI = 0.7; }
      let split = x[iSplit];
      if (!Number.isFinite(split)) split = 0;
      split = clamp(split, 0, 0.6);
      if (mix.length === 0) {
        // 无染料时只靠底色/清漆，也允许（本色方案）
      }
      const glaze = glazeI > 0.003 ? { pigment: fixed.glazePigment, intensity: glazeI, poreAccent: 0.45 } : null;
      const steps = buildSteps({
        bleach, mix, depth, glaze,
        finish: fixed.finish, varnish: fixed.varnish, coats: fixed.coats, filmPerCoat: fixed.filmPerCoat,
        groundSplit: split,
      });
      const stack = compileStack(species, figure, steps, dyeById);
      const lab = evaluateStack(stack);
      const de = deltaE2000(lab, target);
      // 省染料：每 1.0 总浓度约等于 0.05 的代价，足够打破简并但不影响 ΔE 精度
      const total = sum(mix.map((m) => m.conc));
      const reg = 0.035 * total + (glazeI > 0 ? 0.02 : 0) + (bleach > 0 ? 0.035 : 0);
      return { de, lab, steps, mix, penalty: penalty + reg };
    },
    cost(x: number[]): number {
      const r = api.eval(x);
      return r.de + r.penalty;
    },
  };
  return api;
}

/** Nelder–Mead，带界约束（在 cost 里以惩罚处理），多次重启 */
function nelderMead(
  f: (x: number[]) => number,
  x0: number[],
  opts: { maxIter?: number; step?: number; tol?: number } = {},
): { x: number[]; fx: number; iters: number } {
  const n = x0.length;
  const maxIter = opts.maxIter ?? 600;
  const tol = opts.tol ?? 1e-7;
  const step0 = opts.step ?? 0.18;

  const pts: { x: number[]; f: number }[] = [];
  const base = x0.slice();
  pts.push({ x: base.slice(), f: f(base) });
  for (let i = 0; i < n; i++) {
    const p = base.slice();
    p[i] += (base[i] > 0.4 ? -1 : 1) * step0;
    pts.push({ x: p, f: f(p) });
  }
  let iters = 0;
  const alpha = 1, gamma = 2, rho = 0.5, sigma = 0.5;
  for (; iters < maxIter; iters++) {
    pts.sort((a, b) => a.f - b.f);
    if (Math.abs(pts[n].f - pts[0].f) < tol) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += pts[i].x[j] / n;
    const worst = pts[n];
    const xr = centroid.map((c, j) => c + alpha * (c - worst.x[j]));
    const fr = f(xr);
    if (fr < pts[0].f) {
      const xe = centroid.map((c, j) => c + gamma * (xr[j] - c));
      const fe = f(xe);
      if (fe < fr) { pts[n] = { x: xe, f: fe }; } else { pts[n] = { x: xr, f: fr }; }
    } else if (fr < pts[n - 1].f) {
      pts[n] = { x: xr, f: fr };
    } else {
      const xc = centroid.map((c, j) => c + rho * (worst.x[j] - c));
      const fc = f(xc);
      if (fc < worst.f) {
        pts[n] = { x: xc, f: fc };
      } else {
        for (let i = 1; i <= n; i++) {
          const xs = pts[i].x.map((v, j) => pts[0].x[j] + sigma * (v - pts[0].x[j]));
          pts[i] = { x: xs, f: f(xs) };
        }
      }
    }
  }
  pts.sort((a, b) => a.f - b.f);
  return { x: pts[0].x, fx: pts[0].f, iters };
}

// ── 反解：从目标 Lab 推出需要的染料浓度初值 ────────────────────
function initialGuess(
  species: Species,
  target: Vec3,
  dyes: Dye[],
  finish: Finish,
  varnish: VarnishKind,
  filmUm: number,
): number[] {
  const targetLin = labToLinear(target);
  const clampLin = (v: Vec3): Vec3 => [clamp01(v[0]), clamp01(v[1]), clamp01(v[2])];
  const Rgoal = clampLin(invertTopcoatApprox(
    [clamp01(targetLin[0]), clamp01(targetLin[1]), clamp01(targetLin[2])],
    filmUm, finish, varnish,
  ));
  const base = woodBaseAvg(species);
  // 需要的等效透射
  const needT: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) needT[i] = clamp(Rgoal[i] / Math.max(0.01, base[i]), 0.01, 1);
  const needOD: Vec3 = [-Math.log(needT[0]), -Math.log(needT[1]), -Math.log(needT[2])];

  // 表 A: 每个染料单位浓度在 depth=0.6 下的光密度
  const depth = 0.6;
  const A: number[][] = [[], [], []];
  for (const d of dyes) {
    const T = dyeTransmittance(d);
    const s = absorbFactor(species, d, depth) / 0.6; // 归一到"每单位浓度"
    for (let i = 0; i < 3; i++) A[i].push(-Math.log(Math.max(PIPE_CONST.minTransmittance, T[i])) * s);
  }
  // 非负最小二乘（坐标下降 + 轻微 L1）
  const m = dyes.length;
  const c = new Array(m).fill(0);
  const lambda = 0.004;
  for (let sweep = 0; sweep < 60; sweep++) {
    for (let j = 0; j < m; j++) {
      let num = 0, den = 0;
      for (let i = 0; i < 3; i++) {
        const r = needOD[i] - (A[0][j] * 0 + A[1][j] * 0 + A[2][j] * 0) - sum(Array.from({ length: m }, (_, k) => (k === j ? 0 : A[i][k] * c[k])));
        num += A[i][j] * r;
        den += A[i][j] * A[i][j];
      }
      const nx = Math.max(0, (num - lambda) / (den + 1e-9));
      c[j] = Math.min(1.5, nx);
    }
  }
  return c;
}

// ── 主入口 ────────────────────────────────────────────────────
export function recommendRecipe(input: SolveInput): Recipe {
  const {
    species, figure, target, dyes,
    allowBleach = true, allowGlaze = true, maxDyes = 3,
  } = input;
  const dyeById = new Map(dyes.map((d) => [d.id, d]));
  const varnishOptions = input.varnishOptions ?? ['PU聚酯漆', 'NC硝基漆', '水性漆'];
  const finishOptions = input.finishOptions ?? ['半哑'];
  const targetLch = labToLch(target);

  // 擦色膏：挑最接近目标色相的暖/冷棕
  const glazePigment = pickGlazePigment(target);

  // 离散枚举：漆种 × 光泽 × 涂层组合
  // 粗筛只取一个代表性漆膜（2遍 × 30μm），选出最优漆种/光泽后再按厚度细选
  const coarseCoats = [{ coats: 2, film: 30 }];
  const fineCoats: { coats: number; film: number }[] = [];
  for (const coats of [2, 3]) for (const film of [20, 25, 30, 35, 40]) fineCoats.push({ coats, film });

  let best: {
    de: number; mix: RecipeMix[]; depth: number; bleach: number; glazeI: number;
    finish: Finish; varnish: VarnishKind; coats: number; film: number; split: number;
    lab: Vec3; steps: Step[]; warnings: string[]; total: number;
  } | null = null;
  let allIters = 0;
  const candidates: { mix: RecipeMix[]; de: number; lab: Vec3 }[] = [];

  interface Trial {
    de: number; dyeSet: Dye[]; x: number[];
    finish: Finish; varnish: VarnishKind; coats: number; film: number;
  }
  const trials: Trial[] = [];

  const runCase = (
    varnish: VarnishKind, finish: Finish, cc: { coats: number; film: number }, set: Dye[],
  ): Trial | null => {
    const filmUm = cc.coats * cc.film;
    const guess = initialGuess(species, target, dyes, finish, varnish, filmUm);
    const obj = makeObjective(species, figure, target, set, dyeById, {
      finish, varnish, coats: cc.coats, filmPerCoat: cc.film,
      allowBleach, allowGlaze, glazePigment,
    });
    const x0 = new Array(obj.dim).fill(0);
    for (let i = 0; i < set.length; i++) {
      const idx = dyes.findIndex((d) => d.id === set[i].id);
      x0[i] = Math.min(1.4, Math.max(0.01, guess[idx] ?? 0.05));
    }
    x0[obj.iDepth] = 0.62;
    x0[obj.iBleach] = targetLch[0] > 68 ? 0.35 : 0.08;
    x0[obj.iGlaze] = allowGlaze ? 0.18 : 0;
    x0[obj.iSplit] = targetLch[0] < 45 ? 0.3 : 0;

    let local = nelderMead(obj.cost, x0, { maxIter: 320, step: 0.22 });
    allIters += local.iters;
    // 已足够好就不再重启，省时间
    if (local.fx > 0.35) {
      for (let r = 0; r < 2; r++) {
        const jittered = local.x.map((v, i) => v + (i % 2 === 0 ? 1 : -1) * 0.05 * (r + 1));
        const again = nelderMead(obj.cost, jittered, { maxIter: 220, step: 0.07 });
        allIters += again.iters;
        if (again.fx < local.fx) local = again;
      }
    }
    const res = obj.eval(local.x);
    if (!Number.isFinite(res.de)) return null;
    const totalConc = sum(res.mix.map((m) => m.conc));
    if (totalConc > 2.6) return null;
    candidates.push({ mix: res.mix, de: res.de, lab: res.lab });
    return { de: res.de, dyeSet: set, x: local.x, finish, varnish, coats: cc.coats, film: cc.film };
  };

  // 依据目标色相/明度排序染料，取前若干作为候选集
  const ranked = dyes
    .map((d) => ({ d, s: dyeHueDist(d, targetLch) }))
    .sort((a, b) => a.s - b.s)
    .map((r) => r.d);

  // 候选染料集合：单染料全扫（保证任何目标至少有对口单色），
  // 再叠加色相相近的多染料组合。单染料全扫很便宜且是覆盖率的关键。
  const pointed = initialGuess(species, target, dyes, '半哑' as Finish, 'PU聚酯漆', 60);
  const byGuess = dyes
    .map((d, i) => ({ d, c: pointed[i] }))
    .sort((a, b) => b.c - a.c)
    .map((r) => r.d);

  const coarseSets: Dye[][] = [];
  const seenSets = new Set<string>();
  const pushSet = (s: Dye[]) => {
    if (!s.length) return;
    const k = s.map((d) => d.id).sort().join(',');
    if (seenSets.has(k)) return;
    seenSets.add(k);
    coarseSets.push(s);
  };
  for (const d of ranked.slice(0, 6)) pushSet([d]);
  for (const d of byGuess.slice(0, 4)) pushSet([d]);
  pushSet(ranked.slice(0, 2));
  pushSet(ranked.slice(0, 3));
  pushSet(ranked.slice(1, 3));
  pushSet([ranked[0], ranked[2]]);
  pushSet(ranked.slice(2, 6));
  pushSet([...byGuess.slice(0, 2)]);
  pushSet([...byGuess.slice(0, 3)]);
  pushSet([byGuess[0], ranked[0]]);
  pushSet(ranked.slice(0, maxDyes + 1));
  pushSet(ranked.slice(0, Math.min(8, ranked.length)));

  {
    for (const set of coarseSets) {
      for (const varnish of varnishOptions) {
        for (const finish of finishOptions) {
          const t = runCase(varnish, finish, coarseCoats[0], set);
          if (t) trials.push(t);
        }
      }
    }
  }

  // 细选：取粗筛前 3 组，按不同漆膜厚度继续
  trials.sort((a, b) => a.de - b.de);
  const topTrials = trials.slice(0, 3);
  for (const t of topTrials) {
    for (const cc of fineCoats) {
      if (cc.coats === t.coats && cc.film === t.film) continue;
      const obj = makeObjective(species, figure, target, t.dyeSet, dyeById, {
        finish: t.finish, varnish: t.varnish, coats: cc.coats, filmPerCoat: cc.film,
        allowBleach, allowGlaze, glazePigment,
      });
      const x0 = [...t.x.slice(0, t.dyeSet.length), t.x[t.x.length - 4], t.x[t.x.length - 3], t.x[t.x.length - 2], t.x[t.x.length - 1]];
      const local = nelderMead(obj.cost, x0, { maxIter: 180, step: 0.09 });
      allIters += local.iters;
      const res = obj.eval(local.x);
      if (!Number.isFinite(res.de)) continue;
      const totalConc = sum(res.mix.map((m) => m.conc));
      if (totalConc > 2.6) continue;
      candidates.push({ mix: res.mix, de: res.de, lab: res.lab });
      trials.push({ de: res.de, dyeSet: t.dyeSet, x: local.x, finish: t.finish, varnish: t.varnish, coats: cc.coats, film: cc.film });
    }
  }
  // 补跑：若最优仍不理想，对前几名做高精度重启（更多迭代 + 多起点）
  if (!trials.length || trials[0].de > 0.9) {
    const retry = trials.slice(0, 2);
    for (const t of retry) {
      const obj = makeObjective(species, figure, target, t.dyeSet, dyeById, {
        finish: t.finish, varnish: t.varnish, coats: t.coats, filmPerCoat: t.film,
        allowBleach, allowGlaze, glazePigment,
      });
      let local = { x: t.x, fx: obj.cost(t.x), iters: 0 };
      for (let r = 0; r < 3; r++) {
        const seeds = [
          t.x.map((v, i) => v * (0.75 + 0.12 * r) + (i === t.dyeSet.length ? 0 : 0.01)),
          t.x.map((v, i) => (i < t.dyeSet.length ? v * (1.15 + 0.1 * r) : v)),
        ];
        for (const s0 of seeds) {
          const again = nelderMead(obj.cost, s0, { maxIter: 500, step: 0.06, tol: 1e-9 });
          allIters += again.iters;
          if (again.fx < local.fx) local = again;
        }
      }
      const res = obj.eval(local.x);
      if (!Number.isFinite(res.de)) continue;
      if (sum(res.mix.map((m) => m.conc)) > 2.6) continue;
      candidates.push({ mix: res.mix, de: res.de, lab: res.lab });
      trials.push({ de: res.de, dyeSet: t.dyeSet, x: local.x, finish: t.finish, varnish: t.varnish, coats: t.coats, film: t.film });
    }
  }

  trials.sort((a, b) => a.de - b.de);
  for (const t of trials) {
    const obj = makeObjective(species, figure, target, t.dyeSet, dyeById, {
      finish: t.finish, varnish: t.varnish, coats: t.coats, filmPerCoat: t.film,
      allowBleach, allowGlaze, glazePigment,
    });
    const res = obj.eval(t.x);
    if (!Number.isFinite(res.de)) continue;
    const totalConc = sum(res.mix.map((m) => m.conc));
    if (totalConc > 2.6) continue;
    if (!best || res.de < best.de - 1e-4) {
      best = {
        de: res.de, mix: res.mix,
        depth: clamp(t.x[obj.iDepth], 0.12, 1),
        bleach: allowBleach ? clamp(t.x[obj.iBleach], 0, 0.85) : 0,
        glazeI: allowGlaze ? clamp(t.x[obj.iGlaze], 0, 0.7) : 0,
        finish: t.finish, varnish: t.varnish, coats: t.coats, film: t.film,
        split: clamp(t.x[obj.iSplit], 0, 0.6),
        lab: res.lab, steps: res.steps, warnings: [], total: totalConc,
      };
    }
  }

  if (!best) {
    // 极端目标（超出色域）：给出本色方案并明确告警
    const steps = buildSteps({
      bleach: 0, mix: [], depth: 0.6, glaze: null,
      finish: '半哑', varnish: 'PU聚酯漆', coats: 2, filmPerCoat: 30,
    });
    const stack = compileStack(species, figure, steps, dyeById);
    const lab = evaluateStack(stack);
    return {
      speciesId: species.id, figure, steps, mix: [], depth: 0.6, bleach: 0,
      glaze: null, finish: '半哑', varnish: 'PU聚酯漆', coats: 2, filmPerCoat: 30,
      predictedLab: lab, predictedHex: labToHex(lab), deltaE: deltaE2000(lab, target),
      alternatives: [],
      warnings: ['该目标色超出本木种可达范围，请改用更浅的基材或接受更大色差。'],
      feasibility: { level: 'out-of-gamut', message: '该目标色超出本木种可达范围。' },
      iterations: allIters, solverNotes: 'fallback',
    };
  }

  // 用最终参数重建步骤并重新求值（确保界面显示 = 求解结果）
  const glaze = best.glazeI > 0.003
    ? { pigment: glazePigment, intensity: best.glazeI, poreAccent: 0.45 }
    : null;
  const finalSteps = buildSteps({
    bleach: best.bleach, mix: best.mix, depth: best.depth, glaze,
    finish: best.finish, varnish: best.varnish, coats: best.coats, filmPerCoat: best.film,
    groundSplit: best.split,
  });
  const finalLab = evaluateStack(compileStack(species, figure, finalSteps, dyeById));
  const finalDe = deltaE2000(finalLab, target);

  const warnings = recipeWarnings(species, best.mix, best.depth, best.bleach, best.total, dyeById);
  const feasibility = assessFeasibility(species, target, finalLab, finalDe, dyeById);
  if (feasibility.level === 'out-of-gamut') warnings.unshift(feasibility.message);
  else if (feasibility.level === 'tight' && finalDe > 3) warnings.unshift(feasibility.message);

  candidates.sort((a, b) => a.de - b.de);
  const alternatives = candidates.slice(0, 6).map((c) => ({
    mix: c.mix, deltaE: deltaE2000(c.lab, target), predictedHex: labToHex(c.lab),
  }));

  return {
    speciesId: species.id,
    figure,
    steps: finalSteps,
    mix: best.mix,
    depth: best.depth,
    bleach: best.bleach,
    glaze,
    finish: best.finish,
    varnish: best.varnish,
    coats: best.coats,
    filmPerCoat: best.film,
    predictedLab: finalLab,
    predictedHex: labToHex(finalLab),
    deltaE: finalDe,
    alternatives,
    warnings,
    feasibility,
    iterations: allIters,
    solverNotes: `候选集 ${candidates.length} 组，精修 ${allIters} 次迭代`,
  };
}

function dyeHueDist(d: Dye, targetLch: Vec3): number {
  const l = labToLch(hexToLab(d.swatch));
  let dh = Math.abs(l[2] - targetLch[2]);
  if (dh > 180) dh = 360 - dh;
  return dh + Math.abs(l[0] - targetLch[0]) * 0.35;
}

function pickGlazePigment(target: Vec3): string {
  const l = labToLch(target);
  if (l[0] < 32) return 'g-ebony';
  if (l[0] < 45) return 'g-deepbrown';
  if (l[2] > 65) return 'g-redbrown';
  if (l[2] > 45) return 'g-amber';
  return 'g-natural';
}

function recipeWarnings(
  species: Species, mix: RecipeMix[], depth: number, bleach: number, total: number,
  dyeById: Map<string, Dye>,
): string[] {
  const w: string[] = [];
  if (!mix.length) w.push('未使用染料，实际为本色 + 漆膜方案。');
  if (total > 1.9) w.push('染料总浓度偏高（>' + total.toFixed(2) + '），可能浮色、遮纹，建议先试样。');
  if (depth > 0.85 && total > 1.2) w.push('高浓度 + 深渗透会压掉木纹层次，深色方案建议用"底色 + 擦色"分层。');
  if (bleach > 0.5) w.push('漂白剂会影响后续染色均匀性，漂白后需充分中和并干燥。');
  if (species.family === 'softwood') w.push('软材早晚材吸色差异大，建议先薄封边再做均色底。');
  if (species.id === 'rubberwood') w.push('橡胶木吸色不匀，务必先做均色底漆，否则易出花斑。');
  const dark = mix.filter((m) => m.conc > 0.55);
  if (dark.length) {
    const names = dark.map((m) => dyeById.get(m.dyeId)?.name ?? m.dyeId).join('、');
    w.push(`${names} 已接近饱和浓度，再加深建议改用金属络合染料。`);
  }
  return w;
}

/**
 * 可达性评估：判断目标主要差在哪个维度，并给出可执行建议。
 * 木器染色的物理限制：染色只能"减光"（变暗、降反射），无法把基材提亮到超出本身明度太多，
 * 也只能在染料吸收谱的张成空间内调色相。
 */
export function assessFeasibility(
  species: Species,
  target: Vec3,
  predicted: Vec3,
  de: number,
  dyeById: Map<string, Dye>,
): { level: 'good' | 'tight' | 'out-of-gamut'; message: string } {
  if (de < 2.2) return { level: 'good', message: '' };
  const baseLab = linearToLab(woodBaseAvg(species));
  const dL = target[0] - predicted[0];
  const [tL, tC, tH] = labToLch(target);
  const [pL, pC, pH] = labToLch(predicted);
  const hints: string[] = [];
  // 目标显著更亮：染色无法提亮，只能漂白/换浅色基材
  const canBleachLift = Math.min(0.85, 1) * 7.5;
  if (dL > 2.2) {
    if (target[0] - baseLab[0] > canBleachLift + 1) {
      hints.push(`目标 L*=${target[0].toFixed(0)} 高于 ${species.name} 漂白上限（约 L*=${(baseLab[0] + canBleachLift).toFixed(0)}），需改用硬枫木等浅色基材`);
    } else {
      hints.push('提高漂白档位并降低染色浓度');
    }
  } else if (dL < -2.2) {
    hints.push('目标更深，可提高染色浓度或改用渗透更强的染料');
  }
  let dHue = tH - pH;
  if (dHue > 180) dHue -= 360;
  if (dHue < -180) dHue += 360;
  if (Math.abs(dHue) > 6) hints.push(`色相需向${hueName(tH)}偏 ${Math.abs(dHue).toFixed(0)}°，当前染料库在该方向吸收不足`);
  if (tC - pC > 6) hints.push(`目标彩度 C*=${tC.toFixed(0)} 高于可达值 ${pC.toFixed(0)}，需更艳的染料或更浅基材`);
  if (!hints.length) hints.push('目标处于可达边缘，可微调染色浓度与漆膜厚度');
  const level = de > 6 ? 'out-of-gamut' : 'tight';
  return {
    level,
    message: `${level === 'out-of-gamut' ? '该目标色接近/超出本木种可达范围' : '配色余量较小'}（当前 ΔE=${de.toFixed(1)}）：${hints.join('；')}。`,
  };
}

/** 给方案做完整的逐步预览与指标 */
export function analyzePlan(species: Species, figure: FigureType, steps: Step[], dyes: Dye[], target: Vec3 | null) {
  const dyeById = new Map(dyes.map((d) => [d.id, d]));
  const r = evaluateSteps(species, figure, steps, dyeById);
  const de = target ? deltaE2000(r.lab, target) : null;
  return {
    ...r,
    deltaE: de,
    hex: labToHex(r.lab),
  };
}
