// 共享 GLSL：程序化木纹 + 工序着色，数学与 stainModel.ts 严格对应
// 暴露 woodGrain() / applyProcess()，2D 板面与 3D 模型共用

export const GLSL_COMMON = /* glsl */ `#version 300 es
precision highp float;

// ---------- 噪声 / 分形 ----------
vec3 hash3(vec2 p) {
  vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
  return fract(sin(q) * 43758.5453);
}

float hash12(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03;
    a *= 0.5;
  }
  return v;
}

// ---------- 木种 / 工序 uniform ----------
uniform vec3 uWoodBase;      // sRGB 0..1
uniform float uHardness;
uniform float uEarlyLate;
uniform float uVesselSize;
uniform float uRingFreq;
uniform float uContrast;
uniform float uSeed;
uniform int uCut;            // 0 径切 1 弦切 2 旋切

uniform int uHasBase;
uniform vec3 uBaseColor;
uniform float uBaseStrength;
uniform int uHasStain;
uniform vec3 uStainFilter;   // linear
uniform float uStainTint;    // 已含 strength
uniform float uPenetration;
uniform int uStainCoats;
uniform int uWipe;
uniform int uGrit;
uniform float uFilmUm;
uniform int uMatte;

struct Grain { float g; float vessel; };

// 径切：平行直纹，少量波动；髓线射线
Grain grainQuarter(vec2 uv) {
  float warp = fbm(vec2(uv.y * 1.6 + uSeed, uv.x * 0.5)) * 0.9;
  float bands = 0.5 + 0.5 * sin((uv.x * uRingFreq * 6.28318) + warp * 2.4);
  float fine = fbm(vec2(uv.x * 18.0 + uSeed * 2.0, uv.y * 3.0));
  float g = clamp(bands * 0.75 + fine * 0.25, 0.0, 1.0);
  // 髓线（横向短射线）
  float ray = step(0.93, vnoise(vec2(uv.y * 26.0, uv.x * 1.4 + uSeed)));
  g = mix(g, g * 0.82, ray * uContrast);
  float pore = step(1.0 - 0.12 * uVesselSize, vnoise(uv * vec2(60.0, 90.0) + uSeed));
  return Grain(g, pore);
}

// 弦切： cathedral 大山纹（拱形年轮）
Grain grainPlain(vec2 uv) {
  vec2 c = uv - vec2(0.5 + 0.18 * sin(uSeed), -0.35);
  float r = length(c * vec2(1.0, 1.7));
  float ang = atan(c.y, c.x);
  float warp = fbm(vec2(r * 5.0, ang * 2.0 + uSeed)) * 0.55;
  float rings = 0.5 + 0.5 * sin(r * uRingFreq * 15.0 + warp * 3.0);
  float fine = fbm(uv * 9.0 + uSeed);
  float g = clamp(rings * 0.78 + fine * 0.22, 0.0, 1.0);
  float pore = step(1.0 - 0.12 * uVesselSize, vnoise(uv * vec2(70.0, 50.0) + uSeed * 1.7));
  return Grain(g, pore);
}

// 旋切：绕芯扭曲的涡纹，宽幅低重复
Grain grainRotary(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  float radius = length(p) + 0.08 * fbm(p * 3.0 + uSeed);
  float swirl = atan(p.y, p.x) * 0.35;
  float rings = 0.5 + 0.5 * sin((radius + swirl) * uRingFreq * 9.0 + fbm(uv * 4.0 + uSeed) * 2.2);
  float cat = fbm(vec2(radius * 4.0, uv.y * 6.0) + uSeed);
  float g = clamp(rings * 0.7 + cat * 0.3, 0.0, 1.0);
  float pore = step(1.0 - 0.12 * uVesselSize, vnoise(uv * vec2(45.0, 80.0) + uSeed * 2.3));
  return Grain(g, pore);
}

Grain sampleGrain(vec2 uv) {
  if (uCut == 0) return grainQuarter(uv);
  if (uCut == 1) return grainPlain(uv);
  return grainRotary(uv);
}

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 linearToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// 与 stainModel.uptake 同构
float uptakeFn(Grain gr) {
  float softness = 1.25 - uHardness;
  float early = 1.0 + uEarlyLate * 1.6 * (1.0 - gr.g);
  float vessel = 1.0 + gr.vessel * uVesselSize * 1.4;
  float gritFactor = 1.12 - 0.00055 * float(uGrit);
  return max(0.05, softness * early * vessel * gritFactor);
}

// 与 stainModel.woodBaseAt 同构
vec3 woodBaseAt(Grain gr) {
  vec3 lin = srgbToLinear(uWoodBase);
  float shade = 0.82 + 0.36 * gr.g - uContrast * 0.12 * (1.0 - gr.g);
  float warm = (1.0 - gr.g) * uEarlyLate * 0.06;
  return lin * vec3(shade * (1.0 + warm), shade, shade * (1.0 - warm));
}

vec3 applyProcess(vec2 uv) {
  Grain gr = sampleGrain(uv);
  vec3 c = woodBaseAt(gr);

  if (uHasBase == 1) {
    vec3 b = srgbToLinear(uBaseColor);
    c = mix(c, b, uBaseStrength);
  }

  if (uHasStain == 1) {
    float up = uptakeFn(gr);
    float kPer = clamp(uStainTint * uPenetration * up, 0.0, 0.95);
    float k = kPer;
    if (uWipe == 1) {
      float retain = 0.78 + gr.vessel * uVesselSize * 0.3;
      k *= retain;
    }
    float effective = 1.0 - pow(1.0 - k, float(uStainCoats));
    vec3 f = 1.0 + (uStainFilter - 1.0) * effective;
    c *= f;
  }

  if (uFilmUm > 0.0) {
    float layers = uFilmUm / 100.0;
    vec3 amber = pow(vec3(1.045, 0.975, 0.82), vec3(layers));
    c *= amber;
    float darken = pow(0.945, layers);
    c *= darken;
    if (uMatte == 1) {
      float haze = min(0.06, 0.012 * layers);
      c += vec3(haze);
    }
  }
  return linearToSrgb(c);
}
`;

export const GLSL_QUAD_VS = /* glsl */ `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const GLSL_QUAD_FS = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform vec2 uRepeat;
uniform vec2 uOffset;
void main() {
  vec2 uv = fract(vUv * uRepeat + uOffset);
  outColor = vec4(applyProcess(uv), 1.0);
}`;
