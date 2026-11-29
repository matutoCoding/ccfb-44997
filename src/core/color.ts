// ── 色彩科学内核 ─────────────────────────────────────────────
// sRGB ↔ 线性光 ↔ CIEXYZ(D65) ↔ CIELAB，以及 ΔE76 / ΔE94 / CIEDE2000。
// 参考: Sharma et al. (2005) 的 CIEDE2000 测试数据，tests/unit/color.test.ts 校验。

export type Vec3 = [number, number, number];

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);

// ── sRGB 传输函数 ─────────────────────────────────────────────
export function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(clamp01(v), 1 / 2.4) - 0.055;
  return clamp01(c) * 255;
}

export function hexToRgb(hex: string): Vec3 {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgbToHex(rgb: Vec3): string {
  const f = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${f(rgb[0])}${f(rgb[1])}${f(rgb[2])}`;
}
export function hexToLinear(hex: string): Vec3 {
  const [r, g, b] = hexToRgb(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}
export function linearToHex(rgb: Vec3): string {
  return rgbToHex([linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2])]);
}

// ── 反射率 ↔ XYZ，D65 / 2° 观察者（sRGB 白点）─────────────────
const M_RGB2XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
] as const;
const M_XYZ2RGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
] as const;
const WHITE_D65: Vec3 = [0.95047, 1.0, 1.08883];

function mul3(m: readonly (readonly number[])[], v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

export function linearToXyz(rgb: Vec3): Vec3 {
  return mul3(M_RGB2XYZ, rgb);
}
export function xyzToLinear(xyz: Vec3): Vec3 {
  return mul3(M_XYZ2RGB, xyz);
}

const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const fLab = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);

export function xyzToLab(xyz: Vec3): Vec3 {
  const fx = fLab(xyz[0] / WHITE_D65[0]);
  const fy = fLab(xyz[1] / WHITE_D65[1]);
  const fz = fLab(xyz[2] / WHITE_D65[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export function labToXyz(lab: Vec3): Vec3 {
  const fy = (lab[0] + 16) / 116;
  const fx = fy + lab[1] / 500;
  const fz = fy - lab[2] / 200;
  const inv = (f: number) => {
    const f3 = f * f * f;
    return f3 > EPS ? f3 : (116 * f - 16) / KAPPA;
  };
  return [inv(fx) * WHITE_D65[0], inv(fy) * WHITE_D65[1], inv(fz) * WHITE_D65[2]];
}

/** 线性 RGB 反射率 → Lab */
export function linearToLab(rgb: Vec3): Vec3 {
  return xyzToLab(linearToXyz(rgb));
}
/** Lab → 线性 RGB（可能超出 [0,1]，调用方按需裁剪） */
export function labToLinear(lab: Vec3): Vec3 {
  return xyzToLinear(labToXyz(lab));
}
export function labToHex(lab: Vec3): string {
  const rgb = labToLinear(lab);
  return linearToHex([clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])]);
}
export function hexToLab(hex: string): Vec3 {
  return linearToLab(hexToLinear(hex));
}

// ── 色差 ──────────────────────────────────────────────────────
export function deltaE76(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function deltaE2000(a: Vec3, b: Vec3): number {
  const [L1, a1, b1] = a;
  const [L2, a2, b2] = b;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const deg = (r: number) => r / rad;
  const h1p = a1p === 0 && b1 === 0 ? 0 : (deg(Math.atan2(b1, a1p)) + 360) % 360;
  const h2p = a2p === 0 && b2 === 0 ? 0 : (deg(Math.atan2(b2, a2p)) + 360) % 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);

  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = 0;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbp = (h1p + h2p + 360) / 2;
    else hbp = (h1p + h2p - 360) / 2;
  } else {
    hbp = h1p + h2p;
  }

  const T =
    1 -
    0.17 * Math.cos((hbp - 30) * rad) +
    0.24 * Math.cos(2 * hbp * rad) +
    0.32 * Math.cos((3 * hbp + 6) * rad) -
    0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
  const Cbp7 = Math.pow(Cbp, 7);
  const Rc = 2 * Math.sqrt(Cbp7 / (Cbp7 + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;

  const tL = dLp / Sl;
  const tC = dCp / Sc;
  const tH = dHp / Sh;
  return Math.sqrt(tL * tL + tC * tC + tH * tH + Rt * tC * tH);
}

export const deltaE = deltaE2000;

/** 感知容差分级，用于界面提示 */
export function deGrade(d: number): { label: string; tone: 'ok' | 'warn' | 'bad' } {
  if (d < 1) return { label: '几乎无差', tone: 'ok' };
  if (d < 2) return { label: '专业级一致', tone: 'ok' };
  if (d < 3) return { label: '肉眼难辨', tone: 'ok' };
  if (d < 5) return { label: '轻微偏差', tone: 'warn' };
  if (d < 8) return { label: '可见色差', tone: 'bad' };
  return { label: '明显不符', tone: 'bad' };
}

// ── 色相 / 明度辅助 ───────────────────────────────────────────
export function labToLch(lab: Vec3): Vec3 {
  const C = Math.hypot(lab[1], lab[2]);
  let h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [lab[0], C, h];
}
export function lchToLab(lch: Vec3): Vec3 {
  const r = (lch[2] * Math.PI) / 180;
  return [lch[0], Math.cos(r) * lch[1], Math.sin(r) * lch[1]];
}

/** 色相方向描述，用于"换木种后往哪边偏"的自然语言 */
export function hueName(h: number): string {
  if (h < 15 || h >= 345) return '红';
  if (h < 40) return '橙红';
  if (h < 70) return '橙黄';
  if (h < 95) return '黄';
  if (h < 150) return '黄绿';
  if (h < 200) return '绿';
  if (h < 260) return '蓝';
  if (h < 300) return '紫';
  return '洋红';
}

export function labDistanceWeighted(a: Vec3, b: Vec3): number {
  // ΔL 权重更高：木器染色里明度差比色度差更扎眼
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(1.35 * dl * dl + da * da + db * db);
}

export function mixLab(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
