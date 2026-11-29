// ── GLSL 着色器 ───────────────────────────────────────────────
// 木纹：年轮 = 生长的相位场。径切/弦切/旋切只是相位场的形状不同，
// 域扭曲按"轮距百分比"施加，不会出现高频涡旋和平铺重复。
// 染色/擦色/清漆公式与 src/core/optics.ts 同一套。

export const BOARD_VERT = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vGrainMm;
out float vPartSeed;
out vec2 vUv;
void main() {
  vWorldPos = vec3(aPos, 0.0);
  vNormal = vec3(0.0, 0.0, 1.0);
  vGrainMm = aPos;
  vPartSeed = 0.0;
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const BOARD_OR_BOX_VERT = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aGrainMm;
layout(location = 3) in float aPartSeed;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vGrainMm;
out float vPartSeed;
out vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(uNormalMat * aNormal);
  vGrainMm = aGrainMm;
  vPartSeed = aPartSeed;
  vUv = aPos.xy;
  gl_Position = uViewProj * wp;
}
`;

export const WOOD_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vGrainMm;
in float vPartSeed;
in vec2 vUv;
out vec4 fragColor;

uniform float uIs3D;
uniform float uIsGround;
uniform vec2  uBoardSize;
uniform vec2  uOrigin;
uniform float uZoom;

uniform vec3  uEarlyLin;
uniform vec3  uLateLin;
uniform float uLateFrac;
uniform float uEarlyLateDiff;
uniform float uPoreSize;
uniform float uPorosity;
uniform float uRayIntensity;
uniform float uRingSpacing;
uniform float uContrast;
uniform float uAbsorb;
uniform float uFigureKind;
uniform float uSeed;
uniform float uPxPerMm;   // 屏幕像素 / 毫米，用于纹理 LOD

uniform vec3  uStainTrans;
uniform float uStainEarlyBoost;
uniform vec3  uGlazePigment;
uniform float uGlazeIntensity;
uniform float uGlazePoreAccent;
uniform float uFilmUm;
uniform float uFinishKind;
uniform float uVarnishKind;

uniform float uLightPreset;
uniform vec3  uCamPos;
uniform vec3  uLightDir;
uniform float uExposure;
uniform float uHighlight;
uniform vec2  uShadowC;
uniform vec2  uShadowSize;
uniform float uShadowRot;

const float PI = 3.14159265359;

// ── 噪声 ─────────────────────────────────────────────────────
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoiseQ(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm2(vec2 p) {
  return vnoiseQ(p) * 0.667 + vnoiseQ(p * 2.11 + 5.3) * 0.333;
}

// ── 年轮相位场 ───────────────────────────────────────────────
// 物理模型：年轮是绕髓心的同心圆柱面。板面切过这组圆柱 → 交线就是纹理。
// 所以相位 = 板面点到"虚拟髓心轴"的距离 / 轮距。三种切法只是轴的位置与朝向不同：
//   径切 → 轴平行板面且很深，交线近似直线
//   弦切 → 轴在板面之外上方，交线是抛物线（山纹）
//   旋切 → 轴与板面成小角度，交线是宽波浪
// 域扭曲作用在"髓心坐标"上而不是相位上，因此不会产生等高线式的假纹理。

struct RingSample {
  float phase;
  float idx;
  vec2  dir;      // 顺纹方向（单位向量）
  float early;    // 1 = 早材中心
  float strength; // 该年轮的可见强度（逐环不同）
};

RingSample ringSample(vec2 mm) {
  RingSample rs;
  float sp = max(uRingSpacing, 0.75);

  // 髓心的位置（mm）。用低频噪声缓慢扰动髓心，
  // 模拟树干偏心/自然弯曲，也让纹理不可能平铺重复。
  vec2 heartOffset = vec2(
    (fbm2(mm * 0.0011 + uSeed * 0.37) - 0.5) * 260.0,
    (fbm2(mm * 0.0009 + uSeed * 0.71) - 0.5) * 260.0
  );

  vec2 d;           // 到髓心的向量
  vec2 dir;
  float r;
  if (uFigureKind < 0.5) {
    // 径切：纹理顺板长（y）。到髓心的距离几乎只随横向（x）变化，
    // 加一点弯曲与极缓的纵向漂移，避免绝对平行。
    float along = fbm2(mm * vec2(0.00055, 0.0011) + uSeed * 2.3);
    r = (mm.x * 1.0 + 620.0) + (along - 0.5) * 34.0;
    r = max(r, 12.0);
    dir = normalize(vec2(0.02, 1.0));
  } else if (uFigureKind < 1.5) {
    // 弦切：髓心在板外上方相对近处 → 明显抛物山纹
    d = vec2(-90.0 - uSeed * 60.0, 520.0 + uSeed * 140.0) - mm + heartOffset;
    r = length(d);
    dir = normalize(vec2(0.18, 1.0));
  } else {
    // 旋切：髓心很远但在斜向 → 宽缓波浪
    d = vec2(260.0 + uSeed * 90.0, -760.0 - uSeed * 40.0) - mm + heartOffset;
    r = length(d);
    dir = normalize(vec2(0.55, 0.83));
  }
  // 轮距随半径变化：内圈窄、外圈宽（真实的树干生长规律）
  float spLocal = sp * (0.82 + 0.30 * smoothstep(200.0, 1400.0, r));
  float s = r / spLocal;

  // 局部年轮不闭合：只做低频相位漂移，绝不叠加高频（否则晚材碎成虚线）
  s += (fbm2(mm * 0.0031 + uSeed * 1.9) - 0.5) * 0.42
     + (fbm2(mm * 0.00072 + uSeed * 4.3) - 0.5) * 0.30;

  rs.idx = floor(s);
  rs.phase = fract(s);
  rs.dir = dir;
  rs.early = smoothstep(0.0, 0.18, rs.phase) * (1.0 - smoothstep(0.30, 0.52, rs.phase));
  rs.strength = 0.28 + 0.72 * hash11(rs.idx * 3.17 + uSeed * 13.7);
  // 大范围的"环带强弱"：某些区段年轮非常清晰，某些区段几乎看不见
  rs.strength *= 0.45 + 0.75 * fbm2(mm * 0.0032 + uSeed * 21.3);
  rs.strength = clamp(rs.strength, 0.12, 1.0);
  return rs;
}

float latewood(RingSample rs) {
  float h1 = hash11(rs.idx + uSeed * 7.3);
  float h2 = hash11(rs.idx * 1.91 + uSeed * 3.1);
  float lateStart = 0.60 + 0.10 * h1;
  float lateEnd = min(0.998, lateStart + 0.06 + 0.07 * h2);
  // 平滑连续的窄带：用两侧 tanh 形状，避免出现"虚线"
  float up = smoothstep(lateStart, lateStart + (lateEnd - lateStart) * 0.75, rs.phase);
  float down = 1.0 - smoothstep(lateEnd - (lateEnd - lateStart) * 0.28, lateEnd + 0.012, rs.phase);
  float band = up * down;
  // 早材内部由浅到深的缓慢过渡
  band *= 0.55 + 0.45 * smoothstep(0.05, lateStart, rs.phase);
  // 偶发假年轮
  if (h2 > 0.90) {
    float fr = smoothstep(0.26, 0.32, rs.phase) * (1.0 - smoothstep(0.38, 0.44, rs.phase));
    band = max(band, fr * 0.26);
  }
  return clamp(band, 0.0, 1.0);
}

// ── 导管 ─────────────────────────────────────────────────────
// 管孔直径只有 0.02~0.3mm，在整板预览里通常是亚像素。
// 硬画散点会产生"印刷网点"式的摩尔纹，所以按像素密度做 LOD：
// 可分辨时画真实孔洞，不可分辨时退化为平均吸光率。
float poreField(vec2 mm, vec2 gdir, float density) {
  float d = max(uPoreSize, 24.0) * 0.001;     // mm
  float porePx = d * uPxPerMm;
  float detail = smoothstep(2.2, 6.0, porePx);  // 1 = 画真实孔，0 = 用平均值

  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx), dot(mm, gy));

  // 平均覆盖率：孔面积占比 = 密度 × 孔隙率；始终保留低频成簇分布
  float cluster = smoothstep(0.28, 0.76, fbm2(uv * 0.035 + uSeed * 5.1));
  float avg = density * mix(0.30, 0.85, cluster) * 0.42;

  if (detail < 0.01) return avg;

  vec2 cell = vec2(d * 2.4, d * 7.5) * mix(1.6, 1.0, detail);
  vec2 g = uv / cell;
  vec2 gi = floor(g);
  vec2 gf = fract(g);
  float best = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = hash22(gi + o + uSeed * 3.7);
      vec2 c = o + vec2(0.15, 0.15) + h * 0.7;
      vec2 dd = (gf - c) * cell;
      float rad = d * (0.55 + 0.45 * hash12(gi + o + uSeed));
      float m = 1.0 - smoothstep(rad * 0.5, rad * 1.05, length(dd));
      best = max(best, m);
    }
  }
  float hards = best * mix(0.3, 1.0, cluster) * density * 0.9;
  return mix(avg, hards, detail);
}

float poreStreaks(vec2 mm, vec2 gdir) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.022, dot(mm, gy) * 0.30);
  // 双阈值：只保留稀疏的短划，不形成密排灯芯绒
  float n = vnoiseQ(uv * 1.35 + uSeed) * 0.7 + vnoiseQ(uv * 3.3 + 7.7) * 0.3;
  return smoothstep(0.76, 0.97, n);
}

float rayFlecks(vec2 mm, vec2 gdir) {
  if (uRayIntensity < 0.015) return 0.0;
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.14, dot(mm, gy) * 1.9);
  float n = vnoiseQ(uv + uSeed * 1.9) * 0.6 + vnoiseQ(uv * 2.4 + 3.1) * 0.4;
  float fleck = smoothstep(0.62, 0.90, n);
  float band = smoothstep(0.42, 0.82, fbm2(mm * vec2(0.005, 0.13) + uSeed * 7.7));
  return fleck * band;
}

float fiberTex(vec2 mm, vec2 gdir) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.07, dot(mm, gy) * 1.15);
  return fbm2(uv + uSeed * 0.37) * 0.66 + fbm2(uv * 2.7 + 8.0) * 0.34;
}

float macroTex(vec2 mm) {
  return mix(fbm2(mm * 0.0024 + uSeed * 0.21), fbm2(mm * 0.0007 + uSeed * 0.83), 0.55);
}

// ── 顺纹丝缕 ─────────────────────────────────────────────────
// 木面的"丝缕感"来自纤维沿纹理方向的长程走向，但绝不是直线：
// 真实木材的纤维是轻微弯曲、成束、长短不一的。
// 做法：在横向坐标上加一个沿顺纹方向缓慢变化的剪切位移，
// 使每条丝缕都是一条缓慢弯曲的长曲线，而不是垂直的细线。
float grainStreaks(vec2 mm, vec2 gdir, float detail) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  float u = dot(mm, gx);
  float v = dot(mm, gy);

  // 三档剪切：长程大弯曲 + 中程摆动 + 极细抖动
  float shearA = (fbm2(vec2(u * 0.00055, v * 0.0009) + uSeed * 3.3) - 0.5) * 95.0;
  float shearB = (fbm2(vec2(u * 0.0021, v * 0.0026) + uSeed * 7.1) - 0.5) * 17.0;
  float shearC = (fbm2(vec2(u * 0.0090, v * 0.0060) + uSeed * 11.5) - 0.5) * 2.4;
  float vs = v + shearA + shearB + shearC;

  // 横向频率：粗条 ~2.2mm、细丝 ~0.45mm
  float coarse = vnoiseQ(vec2(u * 0.0022, vs * 0.46) + uSeed * 2.7);
  float fine = vnoiseQ(vec2(u * 0.0055, vs * 2.15) + uSeed * 5.9);

  // 丝缕成束：束内密、束间疏
  float bunch = smoothstep(0.24, 0.82, fbm2(vec2(u * 0.0012, vs * 0.038) + uSeed * 13.3));
  float density = mix(0.30, 1.0, bunch);

  // 长度参差：有的丝缕中途消失
  float fade = smoothstep(0.0, 0.35, vnoiseQ(vec2(u * 0.0018, vs * 0.02) + uSeed * 17.7));

  float g = mix(0.5, coarse, detail) * 0.52 + mix(0.5, fine, smoothstep(0.30, 1.0, detail)) * 0.48;
  g = mix(0.5, g, density * (0.45 + 0.55 * fade));
  return clamp(g, 0.0, 1.0);
}

void main() {
  vWorldPos = vec3(aPos, 0.0);
  vNormal = vec3(0.0, 0.0, 1.0);
  vGrainMm = aPos;
  vPartSeed = 0.0;
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const BOARD_OR_BOX_VERT = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aGrainMm;
layout(location = 3) in float aPartSeed;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vGrainMm;
out float vPartSeed;
out vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(uNormalMat * aNormal);
  vGrainMm = aGrainMm;
  vPartSeed = aPartSeed;
  vUv = aPos.xy;
  gl_Position = uViewProj * wp;
}
`;

export const WOOD_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vGrainMm;
in float vPartSeed;
in vec2 vUv;
out vec4 fragColor;

uniform float uIs3D;
uniform float uIsGround;
uniform vec2  uBoardSize;
uniform vec2  uOrigin;
uniform float uZoom;

uniform vec3  uEarlyLin;
uniform vec3  uLateLin;
uniform float uLateFrac;
uniform float uEarlyLateDiff;
uniform float uPoreSize;
uniform float uPorosity;
uniform float uRayIntensity;
uniform float uRingSpacing;
uniform float uContrast;
uniform float uAbsorb;
uniform float uFigureKind;
uniform float uSeed;
uniform float uPxPerMm;   // 屏幕像素 / 毫米，用于纹理 LOD

uniform vec3  uStainTrans;
uniform float uStainEarlyBoost;
uniform vec3  uGlazePigment;
uniform float uGlazeIntensity;
uniform float uGlazePoreAccent;
uniform float uFilmUm;
uniform float uFinishKind;
uniform float uVarnishKind;

uniform float uLightPreset;
uniform vec3  uCamPos;
uniform vec3  uLightDir;
uniform float uExposure;
uniform float uHighlight;
uniform vec2  uShadowC;
uniform vec2  uShadowSize;
uniform float uShadowRot;

const float PI = 3.14159265359;

// ── 噪声 ─────────────────────────────────────────────────────
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoiseQ(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm2(vec2 p) {
  return vnoiseQ(p) * 0.667 + vnoiseQ(p * 2.11 + 5.3) * 0.333;
}

// ── 年轮相位场 ───────────────────────────────────────────────
// 物理模型：年轮是绕髓心的同心圆柱面。板面切过这组圆柱 → 交线就是纹理。
// 所以相位 = 板面点到"虚拟髓心轴"的距离 / 轮距。三种切法只是轴的位置与朝向不同：
//   径切 → 轴平行板面且很深，交线近似直线
//   弦切 → 轴在板面之外上方，交线是抛物线（山纹）
//   旋切 → 轴与板面成小角度，交线是宽波浪
// 域扭曲作用在"髓心坐标"上而不是相位上，因此不会产生等高线式的假纹理。

struct RingSample {
  float phase;
  float idx;
  vec2  dir;      // 顺纹方向（单位向量）
  float early;    // 1 = 早材中心
  float strength; // 该年轮的可见强度（逐环不同）
};

RingSample ringSample(vec2 mm) {
  RingSample rs;
  float sp = max(uRingSpacing, 0.75);

  // 髓心的位置（mm）。用低频噪声缓慢扰动髓心，
  // 模拟树干偏心/自然弯曲，也让纹理不可能平铺重复。
  vec2 heartOffset = vec2(
    (fbm2(mm * 0.0011 + uSeed * 0.37) - 0.5) * 260.0,
    (fbm2(mm * 0.0009 + uSeed * 0.71) - 0.5) * 260.0
  );

  vec2 d;           // 到髓心的向量
  vec2 dir;
  float r;
  if (uFigureKind < 0.5) {
    // 径切：纹理顺板长（y）。到髓心的距离几乎只随横向（x）变化，
    // 加一点弯曲与极缓的纵向漂移，避免绝对平行。
    float along = fbm2(mm * vec2(0.00055, 0.0011) + uSeed * 2.3);
    r = (mm.x * 1.0 + 620.0) + (along - 0.5) * 34.0;
    r = max(r, 12.0);
    dir = normalize(vec2(0.02, 1.0));
  } else if (uFigureKind < 1.5) {
    // 弦切：髓心在板外上方相对近处 → 明显抛物山纹
    d = vec2(-90.0 - uSeed * 60.0, 520.0 + uSeed * 140.0) - mm + heartOffset;
    r = length(d);
    dir = normalize(vec2(0.18, 1.0));
  } else {
    // 旋切：髓心很远但在斜向 → 宽缓波浪
    d = vec2(260.0 + uSeed * 90.0, -760.0 - uSeed * 40.0) - mm + heartOffset;
    r = length(d);
    dir = normalize(vec2(0.55, 0.83));
  }
  // 轮距随半径变化：内圈窄、外圈宽（真实的树干生长规律）
  float spLocal = sp * (0.82 + 0.30 * smoothstep(200.0, 1400.0, r));
  float s = r / spLocal;

  // 局部年轮不闭合：只做低频相位漂移，绝不叠加高频（否则晚材碎成虚线）
  s += (fbm2(mm * 0.0031 + uSeed * 1.9) - 0.5) * 0.42
     + (fbm2(mm * 0.00072 + uSeed * 4.3) - 0.5) * 0.30;

  rs.idx = floor(s);
  rs.phase = fract(s);
  rs.dir = dir;
  rs.early = smoothstep(0.0, 0.18, rs.phase) * (1.0 - smoothstep(0.30, 0.52, rs.phase));
  rs.strength = 0.28 + 0.72 * hash11(rs.idx * 3.17 + uSeed * 13.7);
  // 大范围的"环带强弱"：某些区段年轮非常清晰，某些区段几乎看不见
  rs.strength *= 0.45 + 0.75 * fbm2(mm * 0.0032 + uSeed * 21.3);
  rs.strength = clamp(rs.strength, 0.12, 1.0);
  return rs;
}

float latewood(RingSample rs) {
  float h1 = hash11(rs.idx + uSeed * 7.3);
  float h2 = hash11(rs.idx * 1.91 + uSeed * 3.1);
  float lateStart = 0.60 + 0.10 * h1;
  float lateEnd = min(0.998, lateStart + 0.06 + 0.07 * h2);
  // 平滑连续的窄带：用两侧 tanh 形状，避免出现"虚线"
  float up = smoothstep(lateStart, lateStart + (lateEnd - lateStart) * 0.75, rs.phase);
  float down = 1.0 - smoothstep(lateEnd - (lateEnd - lateStart) * 0.28, lateEnd + 0.012, rs.phase);
  float band = up * down;
  // 早材内部由浅到深的缓慢过渡
  band *= 0.55 + 0.45 * smoothstep(0.05, lateStart, rs.phase);
  // 偶发假年轮
  if (h2 > 0.90) {
    float fr = smoothstep(0.26, 0.32, rs.phase) * (1.0 - smoothstep(0.38, 0.44, rs.phase));
    band = max(band, fr * 0.26);
  }
  return clamp(band, 0.0, 1.0);
}

// ── 导管 ─────────────────────────────────────────────────────
// 管孔直径只有 0.02~0.3mm，在整板预览里通常是亚像素。
// 硬画散点会产生"印刷网点"式的摩尔纹，所以按像素密度做 LOD：
// 可分辨时画真实孔洞，不可分辨时退化为平均吸光率。
float poreField(vec2 mm, vec2 gdir, float density) {
  float d = max(uPoreSize, 24.0) * 0.001;     // mm
  float porePx = d * uPxPerMm;
  float detail = smoothstep(2.2, 6.0, porePx);  // 1 = 画真实孔，0 = 用平均值

  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx), dot(mm, gy));

  // 平均覆盖率：孔面积占比 = 密度 × 孔隙率；始终保留低频成簇分布
  float cluster = smoothstep(0.28, 0.76, fbm2(uv * 0.035 + uSeed * 5.1));
  float avg = density * mix(0.30, 0.85, cluster) * 0.42;

  if (detail < 0.01) return avg;

  vec2 cell = vec2(d * 2.4, d * 7.5) * mix(1.6, 1.0, detail);
  vec2 g = uv / cell;
  vec2 gi = floor(g);
  vec2 gf = fract(g);
  float best = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = hash22(gi + o + uSeed * 3.7);
      vec2 c = o + vec2(0.15, 0.15) + h * 0.7;
      vec2 dd = (gf - c) * cell;
      float rad = d * (0.55 + 0.45 * hash12(gi + o + uSeed));
      float m = 1.0 - smoothstep(rad * 0.5, rad * 1.05, length(dd));
      best = max(best, m);
    }
  }
  float hards = best * mix(0.3, 1.0, cluster) * density * 0.9;
  return mix(avg, hards, detail);
}

float poreStreaks(vec2 mm, vec2 gdir) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.022, dot(mm, gy) * 0.30);
  // 双阈值：只保留稀疏的短划，不形成密排灯芯绒
  float n = vnoiseQ(uv * 1.35 + uSeed) * 0.7 + vnoiseQ(uv * 3.3 + 7.7) * 0.3;
  return smoothstep(0.76, 0.97, n);
}

float rayFlecks(vec2 mm, vec2 gdir) {
  if (uRayIntensity < 0.015) return 0.0;
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.14, dot(mm, gy) * 1.9);
  float n = vnoiseQ(uv + uSeed * 1.9) * 0.6 + vnoiseQ(uv * 2.4 + 3.1) * 0.4;
  float fleck = smoothstep(0.62, 0.90, n);
  float band = smoothstep(0.42, 0.82, fbm2(mm * vec2(0.005, 0.13) + uSeed * 7.7));
  return fleck * band;
}

float fiberTex(vec2 mm, vec2 gdir) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  vec2 uv = vec2(dot(mm, gx) * 0.07, dot(mm, gy) * 1.15);
  return fbm2(uv + uSeed * 0.37) * 0.66 + fbm2(uv * 2.7 + 8.0) * 0.34;
}

float macroTex(vec2 mm) {
  return mix(fbm2(mm * 0.0024 + uSeed * 0.21), fbm2(mm * 0.0007 + uSeed * 0.83), 0.55);
}

// ── 顺纹丝缕：沿纹理方向无限拉长的条状密度变化 ───────────────
// 这是木面"纤维感"的来源。用极扁的噪声坐标制造横纹方向的高频、顺纹方向的低频。
// 低频大条 + 中频细丝两级叠加，并做 LOD 衰减。
float grainStreaks(vec2 mm, vec2 gdir, float detail) {
  vec2 gx = normalize(gdir);
  vec2 gy = vec2(-gx.y, gx.x);
  float u = dot(mm, gx);
  float v = dot(mm, gy);

  // 丝缕沿纹理方向要"长程"，否则会变成细密直条纹。
  // 横向 (v) 高频、顺纹 (u) 极低频 —— 这个各向异性比是关键。
  float coarse = fbm2(vec2(u * 0.0016, v * 0.42) + uSeed * 2.7);
  float fine = vnoiseQ(vec2(u * 0.0035, v * 1.85) + uSeed * 5.9);
  float wob = fbm2(vec2(u * 0.0011, v * 0.045) + uSeed * 9.1);

  // 丝缕束：成束出现，束内密、束间疏（真实木材的"花"感）
  float bunch = smoothstep(0.30, 0.80, fbm2(vec2(u * 0.0009, v * 0.075) + uSeed * 13.3));
  float density = mix(0.45, 1.0, bunch);

  float g = mix(0.5, coarse, detail) * 0.55 + mix(0.5, fine, smoothstep(0.35, 1.0, detail)) * 0.45;
  g = mix(0.5, g, (0.55 + 0.45 * wob) * density);
  return clamp(g, 0.0, 1.0);
}

void main() {
  // ── 地面 ──────────────────────────────────────────────────
  if (uIsGround > 0.5) {
    vec2 d = vWorldPos.xz - uShadowC;
    float cs = cos(uShadowRot), sn = sin(uShadowRot);
    vec2 r = vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y) / uShadowSize;
    float sd = length(r);
    float shadow = 1.0 - smoothstep(0.45, 1.25, sd);
    float contact = 1.0 - smoothstep(0.0, 0.45, sd);
    vec3 base = vec3(0.216, 0.208, 0.198);
    float vig = smoothstep(0.25, 1.5, length(vWorldPos.xz) / 2600.0);
    base *= mix(1.0, 0.45, vig);
    base *= (1.0 - shadow * 0.40 - contact * 0.32);
    vec3 c = pow(clamp(base, 0.0, 1.0), vec3(1.0 / 2.2));
    fragColor = vec4(c, 1.0);
    return;
  }

  vec2 mm;
  if (uIs3D > 0.5) {
    mm = vGrainMm + vec2(vPartSeed * 137.3, vPartSeed * 61.1);
  } else {
    mm = (vUv - 0.5) * uBoardSize / max(uZoom, 0.05) + uOrigin;
  }

  RingSample rs = ringSample(mm);
  float late = latewood(rs);
  // 界面上的"早晚材反差"由 uContrast 控制，但结果需柔和：木面天然是连绵渐变
  float lateW = clamp(late * (0.62 + 0.58 * uContrast), 0.0, 1.0);
  lateW = mix(lateW, late, 0.45);
  lateW = lateW * lateW * (3.0 - 2.0 * lateW) * 0.82 + lateW * 0.18;

  float poreDensity;
  if (uFigureKind < 0.5)      poreDensity = mix(0.20, 1.0, rs.early) * uPorosity;
  else if (uFigureKind < 1.5) poreDensity = mix(0.42, 1.0, rs.early) * uPorosity;
  else                        poreDensity = 0.85 * uPorosity;

  // 年轮 LOD：轮距在屏幕上过密时混向均值，避免摩尔纹
  float ringPx = max(uRingSpacing, 0.75) * uPxPerMm * 0.5;
  float ringDetail = smoothstep(1.6, 5.0, ringPx);
  lateW = mix(0.34, lateW, ringDetail);

  float pores = poreField(mm, rs.dir, poreDensity);
  float streaks = poreStreaks(mm, rs.dir) * uPorosity * (1.0 - lateW * 0.7) * ringDetail;
  float fleck = rayFlecks(mm, rs.dir) * (uFigureKind < 0.5 ? 1.0 : 0.28);
  // 纤维条需要约 1mm 以上 3px 才画得出，否则退化成均值
  float streakDetail = smoothstep(1.0, 4.0, 1.0 * uPxPerMm);
  float gstreak = grainStreaks(mm, rs.dir, streakDetail);
  float fib = mix(0.5, fiberTex(mm, rs.dir), smoothstep(0.5, 2.0, 1.15 * uPxPerMm));
  float macro = macroTex(mm);

  // ── 基色 ──────────────────────────────────────────────────
  // 晚材的实际可见度受逐环强度主导：有的年轮很重，有的几乎看不出
  float ringVisible = lateW * rs.strength;
  vec3 base = mix(uEarlyLin, uLateLin, clamp(ringVisible, 0.0, 1.0));

  // 丝缕：横向明暗条纹，是木面质感的主体
  // 深色丝缕偏冷、浅色丝缕偏暖，色相也有细微差别
  float stripe = (gstreak - 0.5) * 2.0;          // -1..1
  base *= (1.0 + stripe * (0.105 + 0.075 * uContrast));
  base += vec3(0.004, 0.0025, 0.0) * stripe;
  // 细纤维
  base *= (0.965 + 0.07 * fib);
  // 导管：可分辨时是孔，不可分辨时是轻微压暗
  base *= (1.0 - pores * 0.55);
  base *= (1.0 - streaks * 0.10);
  // 木射线：径切虎斑是略亮的缎面
  base = mix(base, base * 1.20 + vec3(0.010, 0.009, 0.007), fleck * 0.85);
  // 大尺度色差：整块板深浅不均
  base *= (0.955 + 0.09 * macro);
  // 早材偏暖、晚材偏冷
  base *= mix(vec3(1.016, 1.000, 0.976), vec3(0.982, 0.994, 1.020), clamp(ringVisible * 1.15, 0.0, 1.0));

  // ── 染色：早材吃色深 ─────────────────────────────────────
  vec3 Te = pow(max(uStainTrans, vec3(0.02)), vec3(uStainEarlyBoost));
  vec3 T = mix(Te, uStainTrans, lateW);
  float ink = pores * (1.0 - dot(uStainTrans, vec3(0.3333))) * 1.38;
  T *= (1.0 - clamp(ink, 0.0, 0.88));
  // 丝缕处的木质更致密，吸色略浅；这一层让染色后纹理依然"活"
  T *= (1.0 + stripe * 0.055 * uAbsorb);
  vec3 col = base * T;
  float stainDepth = 1.0 - dot(uStainTrans, vec3(0.3333));
  col = mix(col, col * mix(1.18, 0.72, stainDepth), fleck * 0.5);

  // ── 擦色 ──────────────────────────────────────────────────
  if (uGlazeIntensity > 0.001) {
    float surf = 0.28 + 0.44 * fib;
    float amt = uGlazeIntensity * (0.52 * surf + 0.92 * pores * uGlazePoreAccent + 0.1 * streaks) * 0.5;
    amt = clamp(amt, 0.0, 0.9);
    vec3 gl = uGlazePigment * (0.88 + 0.22 * fib);
    col = mix(col, gl, amt);
  }

  // ── 清漆（与 CPU 同公式）─────────────────────────────────
  if (uFilmUm > 0.01) {
    float boost = uVarnishKind < 0.5 ? 1.0
                : uVarnishKind < 1.5 ? 1.55
                : uVarnishKind < 2.5 ? 0.55 : 0.45;
    vec3 k = vec3(0.00052, 0.00105, 0.00305) * boost;
    col = col * exp(-k * uFilmUm) + vec3(0.010 * (1.0 - exp(-uFilmUm / 90.0)));
  }

  // ── 光照 ──────────────────────────────────────────────────
  vec3 lightMul = uLightPreset < 0.5 ? vec3(1.075, 1.005, 0.852)
                : uLightPreset < 1.5 ? vec3(1.0, 1.0, 1.0)
                : vec3(0.945, 0.995, 1.075);

  float spec = 0.0;
  if (uIs3D > 0.5) {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L = normalize(uLightDir);
    vec3 H = normalize(V + L);
    float rough = uFinishKind < 0.5 ? 0.12 : uFinishKind < 1.5 ? 0.34 : 0.66;
    float shin = mix(260.0, 18.0, rough);
    float f0 = uFilmUm > 0.01 ? 0.048 : 0.022;
    spec = f0 * pow(max(dot(N, H), 0.0), shin);
    spec *= (uFinishKind < 0.5 ? 1.0 : uFinishKind < 1.5 ? 0.6 : 0.3);
    float wrap = uFinishKind > 1.5 ? 0.62 : 0.16;
    float diff = max(0.0, (dot(N, L) + wrap) / (1.0 + wrap));
    float amb = 0.44 + 0.20 * max(0.0, N.y);
    col *= mix(amb, 1.0, diff);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    col += vec3(0.016, 0.018, 0.022) * fres * uHighlight;
  }
  col *= lightMul;

  vec3 outc = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  outc = clamp(outc + spec * 1.15, 0.0, 1.0);
  fragColor = vec4(outc, 1.0);
}
`;
