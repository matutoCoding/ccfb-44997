import { describe, expect, it } from 'vitest';
import {
  adaptIlluminant,
  deltaE2000,
  deltaE_RGB,
  hexToRgb,
  labToRgb,
  rgbToLab,
  rgbToXyz,
  xyzToRgb,
} from './color';

describe('色彩空间往返', () => {
  it('sRGB -> XYZ -> sRGB 往返误差 <= 1', () => {
    const cases: [number, number, number][] = [
      [200, 120, 60],
      [10, 10, 10],
      [250, 240, 220],
      [40, 90, 70],
    ];
    for (const rgb of cases) {
      const back = xyzToRgb(rgbToXyz(rgb));
      expect(Math.abs(back[0] - rgb[0])).toBeLessThanOrEqual(1);
      expect(Math.abs(back[1] - rgb[1])).toBeLessThanOrEqual(1);
      expect(Math.abs(back[2] - rgb[2])).toBeLessThanOrEqual(1);
    }
  });

  it('Lab 往返保持稳定', () => {
    const rgb: [number, number, number] = [176, 112, 72];
    const back = labToRgb(rgbToLab(rgb));
    expect(deltaE_RGB(rgb, back)).toBeLessThan(1);
  });

  it('ΔE2000 相同色为 0，差异色显著', () => {
    const lab = rgbToLab([150, 100, 60]);
    expect(deltaE2000(lab, lab)).toBeLessThan(0.0001);
    const d = deltaE_RGB([200, 180, 150], [80, 50, 30]);
    expect(d).toBeGreaterThan(20);
  });

  it('ΔE2000 对接近色小于 3', () => {
    expect(deltaE_RGB([180, 130, 80], [183, 133, 84])).toBeLessThan(3);
  });

  it('暖光让中性色偏暖（b 增大），冷光相反', () => {
    const neutral: [number, number, number] = [180, 170, 155];
    const warm = rgbToLab(adaptIlluminant(neutral, 'warm'));
    const cool = rgbToLab(adaptIlluminant(neutral, 'cool'));
    const base = rgbToLab(neutral);
    expect(warm.b).toBeGreaterThan(base.b);
    expect(cool.b).toBeLessThan(base.b);
  });

  it('hex 解析', () => {
    expect(hexToRgb('#a0b1c2')).toEqual([160, 177, 194]);
    expect(hexToRgb('zzz')).toBeNull();
  });
});
