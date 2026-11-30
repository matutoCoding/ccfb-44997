import { describe, expect, it } from 'vitest';
import { SEED_STAINS, SEED_WOODS, defaultSteps } from './seed';
import { predictPlanAverage, stepsToParams } from './stainModel';
import { recommendRecipe, switchWoodSanity } from './recommender';
import { deltaE_RGB, rgbToLab } from './color';
import type { RGB } from '../types';

function wood(id: string) {
  return SEED_WOODS.find((w) => w.id === id)!;
}

describe('染色模型物理合理性', () => {
  it('染色后比原木深（明度下降）', () => {
    const oak = wood('wood_oak_white');
    const raw = rgbToLab(predictPlanAverage(oak, SEED_STAINS, defaultSteps()));
    const noStain = defaultSteps().map((s) => (s.kind === 'stain' ? { ...s, enabled: false } : s));
    const plain = rgbToLab(predictPlanAverage(oak, SEED_STAINS, noStain));
    expect(raw.L).toBeLessThan(plain.L);
  });

  it('软材比硬材吃色深：同工序下松木 L* 低于硬枫', () => {
    const pine = wood('wood_pine_radiata');
    const maple = wood('wood_maple_hard');
    const lPine = rgbToLab(predictPlanAverage(pine, SEED_STAINS, defaultSteps())).L;
    const lMaple = rgbToLab(predictPlanAverage(maple, SEED_STAINS, defaultSteps())).L;
    expect(lPine).toBeLessThan(lMaple);
  });

  it('清漆漆膜越厚越黄（b* 增大）且越暗', () => {
    const oak = wood('wood_oak_white');
    const thin = defaultSteps().map((s) =>
      s.kind === 'topcoat' ? { ...s, topCoats: 1, thickness: 20 } : s,
    );
    const thick = defaultSteps().map((s) =>
      s.kind === 'topcoat' ? { ...s, topCoats: 4, thickness: 40 } : s,
    );
    const labThin = rgbToLab(predictPlanAverage(oak, SEED_STAINS, thin));
    const labThick = rgbToLab(predictPlanAverage(oak, SEED_STAINS, thick));
    expect(labThick.b).toBeGreaterThan(labThin.b);
    expect(labThick.L).toBeLessThan(labThin.L);
  });

  it('亮光比哑光清晰（哑光 haze 提高明度）', () => {
    const oak = wood('wood_oak_white');
    const gloss = defaultSteps().map((s) =>
      s.kind === 'topcoat' ? { ...s, finish: 'gloss' as const } : s,
    );
    const matte = defaultSteps().map((s) =>
      s.kind === 'topcoat' ? { ...s, finish: 'matte' as const } : s,
    );
    const lGloss = rgbToLab(predictPlanAverage(oak, SEED_STAINS, gloss)).L;
    const lMatte = rgbToLab(predictPlanAverage(oak, SEED_STAINS, matte)).L;
    expect(lMatte).toBeGreaterThan(lGloss);
  });

  it('擦色后颜色变浅（浮色被带走）', () => {
    const oak = wood('wood_oak_white');
    const wiped = defaultSteps();
    const notWiped = wiped.filter((s) => s.kind !== 'wipe');
    const lWipe = rgbToLab(predictPlanAverage(oak, SEED_STAINS, wiped)).L;
    const lNoWipe = rgbToLab(predictPlanAverage(oak, SEED_STAINS, notWiped)).L;
    expect(lWipe).toBeGreaterThan(lNoWipe);
  });

  it('stepsToParams 正确累加清漆厚度', () => {
    const steps = defaultSteps();
    const p = stepsToParams(steps, SEED_STAINS);
    expect(p.filmUm).toBe(60);
    expect(p.matte).toBe(true);
    expect(p.wipe).toBe(true);
  });
});

describe('配方推荐器 ΔE<3', () => {
  // 用「模型自己染出来的板面色」当目标，验证逆推收敛（理论上应非常小）
  const targetCases: { woodId: string; rgb: RGB; label: string }[] = [
    { woodId: 'wood_oak_white', rgb: [168, 122, 78], label: '中棕' },
    { woodId: 'wood_oak_white', rgb: [96, 60, 38], label: '深胡桃' },
    { woodId: 'wood_beech', rgb: [193, 147, 98], label: '蜂蜜色' },
    { woodId: 'wood_ash', rgb: [126, 118, 106], label: '灰调' },
    { woodId: 'wood_pine_radiata', rgb: [172, 118, 70], label: '松木暖棕' },
    { woodId: 'wood_cherry', rgb: [128, 58, 44], label: '樱桃红' },
    { woodId: 'wood_maple_hard', rgb: [205, 168, 118], label: '硬枫浅金' },
    { woodId: 'wood_walnut', rgb: [70, 46, 34], label: '胡桃加深' },
  ];

  for (const tc of targetCases) {
    it(`${tc.label}（${wood(tc.woodId).name}）推荐 ΔE < 3`, () => {
      const w = wood(tc.woodId);
      const rec = recommendRecipe({
        wood: w,
        stains: SEED_STAINS,
        targetColor: tc.rgb,
        existingSteps: defaultSteps(),
      });
      expect(rec.deltaE).toBeLessThan(3);
      // 预测色与目标直接复核
      expect(deltaE_RGB(rec.predictedColor, tc.rgb)).toBeLessThan(3);
    });
  }

  it('极暗目标给出高浓度方案且 ΔE 可接受', () => {
    const rec = recommendRecipe({
      wood: wood('wood_oak_white'),
      stains: SEED_STAINS,
      targetColor: [36, 28, 24],
      existingSteps: defaultSteps(),
    });
    expect(rec.deltaE).toBeLessThan(4);
    expect(rec.stainMix.length).toBeGreaterThan(0);
  });

  it('高饱和蓝（超出木材染色色域）诚实标注且不崩溃', () => {
    const rec = recommendRecipe({
      wood: wood('wood_oak_white'),
      stains: SEED_STAINS,
      targetColor: [40, 60, 160],
      existingSteps: defaultSteps(),
    });
    expect(rec.explanation.some((e) => e.includes('色域'))).toBe(true);
    expect(rec.stainMix.length).toBeGreaterThan(0);
    expect(Number.isFinite(rec.deltaE)).toBe(true);
  });

  it('推荐结果可复现：同样输入两次结果一致', () => {
    const arg = {
      wood: wood('wood_beech'),
      stains: SEED_STAINS,
      targetColor: [193, 147, 98] as RGB,
      existingSteps: defaultSteps(),
    };
    const r1 = recommendRecipe(arg);
    const r2 = recommendRecipe(arg);
    expect(r1.deltaE).toBe(r2.deltaE);
    expect(r1.stainMix).toEqual(r2.stainMix);
  });
});

describe('换木种方向合理性', () => {
  it('白橡 -> 辐射松（变软）应变深', () => {
    const r = switchWoodSanity(
      wood('wood_oak_white'),
      wood('wood_pine_radiata'),
      SEED_STAINS,
      defaultSteps(),
    );
    expect(r.ok).toBe(true);
  });
  it('白橡 -> 硬枫（变硬）应变浅', () => {
    const r = switchWoodSanity(
      wood('wood_oak_white'),
      wood('wood_maple_hard'),
      SEED_STAINS,
      defaultSteps(),
    );
    expect(r.ok).toBe(true);
  });
});
