// 色彩科学：sRGB <-> 线性 RGB <-> XYZ <-> CIELAB，ΔE2000，光谱光源变换
import type { Illuminant, RGB } from '../types';

// ---------- sRGB / linear ----------
export function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
}

export function rgbToLinear(rgb: RGB): [number, number, number] {
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
}

export function linearToRgb(lin: [number, number, number]): RGB {
  return [linearToSrgb(lin[0]), linearToSrgb(lin[1]), linearToSrgb(lin[2])];
}

// ---------- XYZ (D65, sRGB 矩阵) ----------
const M_RGB2XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];
const M_XYZ2RGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];

function mat3(m: number[][], v: number[]): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

export function rgbToXyz(rgb: RGB): [number, number, number] {
  return mat3(M_RGB2XYZ, rgbToLinear(rgb));
}

export function xyzToRgb(xyz: [number, number, number]): RGB {
  return linearToRgb(mat3(M_XYZ2RGB, xyz));
}

// D65 白点
const D65: [number, number, number] = [0.95047, 1.0, 1.08883];

// ---------- CIELAB ----------
function labF(t: number): number {
  const d = 6 / 29;
  return t > d * d * d ? Math.cbrt(t) : t / (3 * d * d) + 4 / 29;
}

function labFInv(t: number): number {
  const d = 6 / 29;
  return t > d ? t * t * t : 3 * d * d * (t - 4 / 29);
}

export interface Lab {
  L: number;
  a: number;
  b: number;
}

export function xyzToLab(xyz: [number, number, number], white = D65): Lab {
  const fx = labF(xyz[0] / white[0]);
  const fy = labF(xyz[1] / white[1]);
  const fz = labF(xyz[2] / white[2]);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

export function labToXyz(lab: Lab, white = D65): [number, number, number] {
  const fy = (lab.L + 16) / 116;
  const fx = lab.a / 500 + fy;
  const fz = fy - lab.b / 200;
  return [
    labFInv(fx) * white[0],
    labFInv(fy) * white[1],
    labFInv(fz) * white[2],
  ];
}

export function rgbToLab(rgb: RGB): Lab {
  return xyzToLab(rgbToXyz(rgb));
}

export function labToRgb(lab: Lab): RGB {
  return xyzToRgb(labToXyz(lab));
}

// ---------- ΔE2000 ----------
export function deltaE2000(c1: Lab, c2: Lab): number {
  const { L: L1, a: a1, b: b1 } = c1;
  const { L: L2, a: a2, b: b2 } = c2;
  const kL = 1, kC = 1, kH = 1;

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cbar, 7) / (Math.pow(Cbar, 7) + Math.pow(25, 7))));
  const ap1 = a1 * (1 + G);
  const ap2 = a2 * (1 + G);
  const Cp1 = Math.hypot(ap1, b1);
  const Cp2 = Math.hypot(ap2, b2);
  let hp1 = Math.atan2(b1, ap1) * 180 / Math.PI;
  let hp2 = Math.atan2(b2, ap2) * 180 / Math.PI;
  if (hp1 < 0) hp1 += 360;
  if (hp2 < 0) hp2 += 360;

  const dLp = L2 - L1;
  const dCp = Cp2 - Cp1;
  let dhp: number;
  if (Cp1 * Cp2 === 0) dhp = 0;
  else if (Math.abs(hp2 - hp1) <= 180) dhp = hp2 - hp1;
  else if (hp2 - hp1 > 180) dhp = hp2 - hp1 - 360;
  else dhp = hp2 - hp1 + 360;
  const dHp = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin((dhp * Math.PI) / 360);

  const Lbp = (L1 + L2) / 2;
  const Cbp = (Cp1 + Cp2) / 2;
  let hbp: number;
  if (Cp1 * Cp2 === 0) hbp = hp1 + hp2;
  else if (Math.abs(hp1 - hp2) <= 180) hbp = (hp1 + hp2) / 2;
  else if (hp1 + hp2 < 360) hbp = (hp1 + hp2 + 360) / 2;
  else hbp = (hp1 + hp2 - 360) / 2;

  const T =
    1 -
    0.17 * Math.cos(((hbp - 30) * Math.PI) / 180) +
    0.24 * Math.cos(((2 * hbp) * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hbp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hbp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
  const RC = 2 * Math.sqrt(Math.pow(Cbp, 7) / (Math.pow(Cbp, 7) + Math.pow(25, 7)));
  const SL = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin((2 * dTheta * Math.PI) / 180) * RC;

  return Math.sqrt(
    Math.pow(dLp / (kL * SL), 2) +
      Math.pow(dCp / (kC * SC), 2) +
      Math.pow(dHp / (kH * SH), 2) +
      RT * (dCp / (kC * SC)) * (dHp / (kH * SH)),
  );
}

export function deltaE_RGB(rgb1: RGB, rgb2: RGB): number {
  return deltaE2000(rgbToLab(rgb1), rgbToLab(rgb2));
}

// ---------- 光源变换（简化光谱：von Kries 色适应 + 黑体辐射体白点）----------
// 由色温得到白点（D65 归一化坐标系），用 Bradford 锥响应做 von Kries 适应
const BRADFORD = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];
const BRADFORD_INV = [
  [0.9869929, -0.1470543, 0.1599627],
  [0.4323053, 0.5183603, 0.0492912],
  [-0.0085287, 0.0400428, 0.9684867],
];

/** Planck 黑体色温 -> XYZ（归一化 Y=1） */
function blackBodyXYZ(kelvin: number): [number, number, number] {
  const T = kelvin;
  // CIE 1931 5nm 查表太重，用 McCamy 近似求 xy 再转 XYZ
  const n = 1.4388 / (1.4388 / (1.4388 / T)); // no-op 保护，下面直接用 McCamy
  void n;
  let x: number;
  if (T <= 4000) {
    x =
      (-0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991) ;
  } else {
    x = -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039;
  }
  const y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  return [x / y, 1, (1 - x - y) / y];
}

const ILLUM_WHITE: Record<Exclude<Illuminant, 'D65'>, [number, number, number]> = {
  warm: blackBodyXYZ(2700),
  cool: blackBodyXYZ(6500),
};

function mat3v(m: number[][], v: number[]): number[] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/**
 * 把 D65 下成立的表面色 XYZ 换到目标光源下观察的结果（仍按 D65 编码输出 RGB）。
 * 做法：von Kries 适应把表面色从 D65 白点映射到目标白点，再乘光源相对功率的亮度色调。
 */
export function adaptIlluminant(rgb: RGB, ill: Illuminant): RGB {
  if (ill === 'D65') return [...rgb] as RGB;
  const xyz = rgbToXyz(rgb);
  const targetWhite = ILLUM_WHITE[ill];

  const srcCone = mat3v(BRADFORD, D65);
  const dstCone = mat3v(BRADFORD, targetWhite);
  const gain = [dstCone[0] / srcCone[0], dstCone[1] / srcCone[1], dstCone[2] / srcCone[2]];
  const cone = mat3v(BRADFORD, xyz).map((c, i) => c * gain[i]);
  let adapted = mat3v(BRADFORD_INV, cone) as [number, number, number];

  // 暖光整体偏暖、冷光偏冷：再叠加光源白点的色度偏移（混合系数 0.55，视觉强度）
  const warmth = ill === 'warm' ? 0.55 : 0.45;
  adapted = [
    adapted[0] * (1 + (targetWhite[0] / D65[0] - 1) * warmth),
    adapted[1],
    adapted[2] * (1 + (targetWhite[2] / D65[2] - 1) * warmth),
  ];
  return xyzToRgb(adapted);
}

// ---------- 颜色混合工具 ----------
/** 线性光空间混合 */
export function mixLinear(rgb1: RGB, rgb2: RGB, t: number): RGB {
  const a = rgbToLinear(rgb1);
  const b = rgbToLinear(rgb2);
  return linearToRgb([
    a[0] * (1 - t) + b[0] * t,
    a[1] * (1 - t) + b[1] * t,
    a[2] * (1 - t) + b[2] * t,
  ]);
}

export function rgbCss(rgb: RGB, alpha = 1): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function rgbToHex(rgb: RGB): string {
  return (
    '#' +
    rgb
      .map((v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function clampRgb(rgb: RGB): RGB {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0]))),
    Math.max(0, Math.min(255, Math.round(rgb[1]))),
    Math.max(0, Math.min(255, Math.round(rgb[2]))),
  ];
}
