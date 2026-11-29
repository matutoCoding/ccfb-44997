import { SPECIES, DYES, DYE_BY_ID } from '../src/core/library';
import { buildSteps, recommendRecipe } from '../src/core/solver';
import { compileStack, evaluateStack } from '../src/core/optics';
import { deltaE2000, labToHex, hexToLab, labToLch } from '../src/core/color';
import type { FigureType } from '../src/core/types';

let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function truthRecipe() {
  const sp = SPECIES[Math.floor(rnd() * SPECIES.length)];
  const n = 1 + Math.floor(rnd() * 3);
  const pool = [...DYES];
  const mix: { dyeId: string; conc: number }[] = [];
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rnd() * pool.length);
    const d = pool.splice(idx, 1)[0];
    mix.push({ dyeId: d.id, conc: 0.05 + rnd() * 0.5 });
  }
  const depth = 0.3 + rnd() * 0.6;
  const bleach = rnd() < 0.25 ? rnd() * 0.5 : 0;
  const stepList = buildSteps({
    bleach, mix, depth,
    glaze: rnd() < 0.25 ? { pigment: 'g-amber', intensity: 0.15 + rnd() * 0.25, poreAccent: 0.4 } : null,
    finish: '半哑', varnish: 'PU聚酯漆', coats: 2, filmPerCoat: 30,
  });
  const target = evaluateStack(compileStack(sp, 'flat', stepList, DYE_BY_ID));
  return { sp, target, mix, depth };
}

const N = 40;
let worst = 0, worstInfo = '', under3 = 0, total = 0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const { sp, target, mix, depth } = truthRecipe();
  const r = recommendRecipe({ species: sp, figure: 'flat', target, dyes: DYES });
  const de = deltaE2000(r.predictedLab, target);
  total++; if (de < 3) under3++;
  if (de > worst) { worst = de; worstInfo = `${sp.name} tgt=${labToHex(target)} got=${r.predictedHex} mix=${JSON.stringify(mix.map(m=>[m.dyeId,m.conc.toFixed(2)]))} depth=${depth.toFixed(2)} rec=${JSON.stringify(r.mix.map(m=>[m.dyeId,m.conc.toFixed(2)]))}`; }
  console.log(`${i}: ${sp.name.padEnd(7)} ΔE=${de.toFixed(2)} ${de<3?'OK':'!!'} de=${r.deltaE.toFixed(2)} ${labToHex(target)}→${r.predictedHex}  ${r.warnings.length? 'W':''}`);
}
console.log(`\n最终 ΔE<3: ${under3}/${total}, worst=${worst.toFixed(2)}`);
console.log('worst:', worstInfo);
console.log('耗时', Date.now() - t0, 'ms, 平均', ((Date.now()-t0)/N).toFixed(0), 'ms/个');
