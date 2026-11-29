// 模拟"客户拿手机拍的色板"：随机色相亮度 + 白平衡偏差 + 传感器噪声 + JPEG 块效应
import { SPECIES, DYES, DYE_BY_ID } from '../src/core/library';
import { recommendRecipe } from '../src/core/solver';
import { compileStack, evaluateStack } from '../src/core/optics';
import { deltaE2000, labToHex, hexToLab, linearToLab, srgbToLinear, linearToSrgb, clamp } from '../src/core/color';
import type { Vec3 } from '../src/core/types';

let seed = 987654321;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function photoOf(lab: Vec3): { hex: string; lab: Vec3 } {
  // 1) 白平衡偏差：通道增益
  const g = [1 + gauss() * 0.035, 1 + gauss() * 0.03, 1 + gauss() * 0.045];
  // 2) 曝光/伽马偏差
  const ev = 1 + gauss() * 0.05;
  // 3) 噪声
  const rgb = lab.map(v => v) as Vec3;
  const lin = (() => { const [L,a,b]=lab; const fy=(L+16)/116, fx=fy+a/500, fz=fy-b/200;
    const inv=(f:number)=>{const f3=f*f*f; return f3>216/24389?f3:(116*f-16)/(24389/27);};
    const X=inv(fx)*0.95047,Y=inv(fy),Z=inv(fz)*1.08883;
    return [3.2404542*X-1.5371385*Y-0.4985314*Z, -0.969266*X+1.8760108*Y+0.041556*Z, 0.0556434*X-0.2040259*Y+1.0572252*Z];
  })();
  const out: Vec3 = [0,0,0];
  for (let i=0;i<3;i++) {
    let v = lin[i] * g[i] * ev;
    v = Math.pow(clamp(v,0,1), 1 + gauss()*0.04);
    v = clamp(v + gauss()*0.012, 0, 1);
    out[i] = linearToSrgb(v)/255;
  }
  const quant = out.map(v => Math.round(clamp(v,0,1)*255)/255) as Vec3;
  const hex = '#'+quant.map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
  return { hex, lab: linearToLab(quant.map((v) => srgbToLinear(v * 255)) as Vec3) };
}

const N = 30;
const shown: number[] = [];
const trueDe: number[] = [];
let under3 = 0, under5 = 0; let worst = 0; const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const sp = SPECIES[Math.floor(rnd()*SPECIES.length)];
  const n = 1 + Math.floor(rnd()*2);
  const pool = [...DYES]; const mix: {dyeId:string;conc:number}[] = [];
  for (let k=0;k<n;k++){ const d = pool.splice(Math.floor(rnd()*pool.length),1)[0]; mix.push({dyeId:d.id, conc:0.08+rnd()*0.5}); }
  const depth = 0.3+rnd()*0.6;
  const bleach = rnd()<0.2 ? rnd()*0.45 : 0;
  const steps = [
    {id:'a',kind:'sand',grit:180,raiseGrain:false},{id:'b',kind:'sand',grit:240,raiseGrain:false},
    ...(bleach>0?[{id:'c',kind:'bleach',level:bleach}]:[]),
    {id:'d',kind:'stain',mix,depth},{id:'e',kind:'topcoat',finish:'半哑',varnish:'PU聚酯漆',coats:2,film:30},
  ] as any;
  const trueLab = evaluateStack(compileStack(sp,'flat',steps,DYE_BY_ID));
  const photo = photoOf(trueLab);
  const r = recommendRecipe({ species: sp, figure:'flat', target: photo.lab, dyes: DYES });
  const deShown = deltaE2000(r.predictedLab, photo.lab);
  const deTrue = deltaE2000(r.predictedLab, trueLab);
  shown.push(deShown); trueDe.push(deTrue);
  if (deShown<3) under3++; if (deTrue<3) under5++;
  if (deShown>worst) worst=deShown;
  const simNoise = deltaE2000(photo.lab, trueLab);
  console.log(`${i} ${sp.name.padEnd(7)} 照片ΔE=${deShown.toFixed(2)} 对真实色ΔE=${deTrue.toFixed(2)} 模拟噪声ΔE=${simNoise.toFixed(2)} ${labToHex(photo.lab)} vs ${labToHex(trueLab)}`);
}
const avg=(a:number[])=>a.reduce((x,y)=>x+y,0)/a.length;
console.log(`\n对"照片色"ΔE<3: ${under3}/${N}, 平均 ${avg(shown).toFixed(2)}, 最差 ${Math.max(...shown).toFixed(2)}`);
console.log(`对"真实色"ΔE<3: ${under5}/${N}, 平均 ${avg(trueDe).toFixed(2)}, 最差 ${Math.max(...trueDe).toFixed(2)}`);
console.log('耗时', Date.now()-t0,'ms 平均',((Date.now()-t0)/N).toFixed(0));
