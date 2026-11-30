import { useMemo, useState } from 'react';
import type { CoatFinish, Illuminant, Plan, ProcessStep, StepKind } from '../types';
import { CUT_LABELS, FINISH_LABELS, ILLUMINANT_LABELS, STEP_KIND_LABELS } from '../types';
import { useApp } from '../store';
import { uid, nowTs } from '../lib/id';
import { defaultSteps } from '../lib/seed';
import { WoodCanvas } from '../components/WoodCanvas';
import { ColorField, NumberField } from '../components/ui';
import { deltaE_RGB, rgbCss } from '../lib/color';
import { predictPlanAverage } from '../lib/stainModel';

function newStep(kind: StepKind): ProcessStep {
  const base = { id: uid('step'), kind, enabled: true, label: STEP_KIND_LABELS[kind] };
  switch (kind) {
    case 'sanding': return { ...base, label: '打磨 240#', grit: 240 };
    case 'basecoat': return { ...base, label: '底色', color: [210, 190, 160], baseStrength: 0.55 };
    case 'stain': return { ...base, label: '染色', stainMix: [], strength: 0.8, coats: 1 };
    case 'wipe': return { ...base, label: '擦色' };
    case 'topcoat': return { ...base, label: '清漆 哑光', finish: 'matte', thickness: 30, topCoats: 2 };
  }
}

interface Props {
  plan: Plan;
  onChange: (p: Plan) => void;
}

export function ProcessEditor({ plan, onChange }: Props) {
  const { stains, woods } = useApp();
  const wood = woods.find((w) => w.id === plan.woodId) ?? woods[0];
  const [illuminant, setIlluminant] = useState<Illuminant>(plan.illuminant);
  const predicted = useMemo(() => {
    if (!wood) return null;
    return predictPlanAverage(wood, stains, plan.steps);
  }, [wood, stains, plan.steps]);

  if (!wood) return <div className="muted">请先在木种库添加木种</div>;

  const update = (mut: (steps: ProcessStep[]) => ProcessStep[]) => {
    onChange({ ...plan, steps: mut(plan.steps.map((s) => ({ ...s }))), updatedAt: nowTs(), illuminant });
  };
  const updateStep = (id: string, patch: Partial<ProcessStep>) =>
    update((steps) => steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (i: number, dir: -1 | 1) =>
    update((steps) => {
      const j = i + dir;
      if (j < 0 || j >= steps.length) return steps;
      const cp = [...steps];
      [cp[i], cp[j]] = [cp[j], cp[i]];
      return cp;
    });

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(360px, 460px) 1fr', alignItems: 'start' }}>
      {/* 左：工序流 */}
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <b>工序流（{plan.steps.filter((s) => s.enabled).length} 道生效）</b>
          <span className="spacer" />
          <button className="btn ghost sm" onClick={() => update((s) => [...s, ...defaultSteps()])}>载入模板</button>
        </div>

        {plan.steps.map((step, i) => (
          <div key={step.id} className={`step-card ${step.enabled ? '' : 'off'}`}>
            <div className="step-head">
              <input
                type="checkbox"
                checked={step.enabled}
                onChange={(e) => updateStep(step.id, { enabled: e.target.checked })}
                style={{ width: 'auto' }}
              />
              <span className="tag">{i + 1}</span>
              <span className="kind">{STEP_KIND_LABELS[step.kind]}</span>
              <span className="spacer" />
              <button className="btn ghost sm" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button className="btn ghost sm" onClick={() => move(i, 1)} disabled={i === plan.steps.length - 1}>↓</button>
              <button className="btn danger sm" onClick={() => update((s) => s.filter((x) => x.id !== step.id))}>删</button>
            </div>
            <StepBody step={step} onChange={(patch) => updateStep(step.id, patch)} />
          </div>
        ))}

        <div className="row" style={{ marginTop: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>追加工序：</span>
          {(Object.keys(STEP_KIND_LABELS) as StepKind[]).map((k) => (
            <button key={k} className="btn ghost sm" onClick={() => update((s) => [...s, newStep(k)])}>
              + {STEP_KIND_LABELS[k]}
            </button>
          ))}
        </div>
      </div>

      {/* 右：实时预览 */}
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <b>{wood.name} · {CUT_LABELS[plan.cut]}</b>
          <span className="spacer" />
          {(Object.keys(ILLUMINANT_LABELS) as Illuminant[]).map((il) => (
            <button key={il} className={`btn sm ${illuminant === il ? '' : 'ghost'}`}
              onClick={() => { setIlluminant(il); onChange({ ...plan, illuminant: il }); }}>
              {ILLUMINANT_LABELS[il].split(' ')[0]}
            </button>
          ))}
        </div>
        <WoodCanvas wood={wood} stains={stains} steps={plan.steps} cut={plan.cut} illuminant={illuminant} height={380} repeat={[1.5, 1.5]} />
        {predicted && (
          <div className="row" style={{ marginTop: 12 }}>
            <span className="swatch" style={{ background: rgbCss(predicted), width: 46, height: 46 }} />
            <div>
              <div className="muted" style={{ fontSize: 11 }}>当前工序板面平均色</div>
              <div className="mono">rgb({predicted.join(', ')})</div>
            </div>
            {plan.targetColor && (
              <>
                <span className="spacer" />
                <span className="swatch" style={{ background: rgbCss(plan.targetColor), width: 46, height: 46 }} />
                <div>
                  <div className="muted" style={{ fontSize: 11 }}>目标色板</div>
                  <div className="mono">ΔE₂₀₀₀ = {deltaE_RGB(predicted, plan.targetColor).toFixed(2)}</div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function StepBody({ step, onChange }: { step: ProcessStep; onChange: (patch: Partial<ProcessStep>) => void }) {
  const { stains } = useApp();
  switch (step.kind) {
    case 'sanding':
      return (
        <div className="row">
          {[180, 240, 320, 400, 600].map((g) => (
            <button key={g} className={`btn sm ${step.grit === g ? '' : 'ghost'}`} onClick={() => onChange({ grit: g, label: `打磨 ${g}#` })}>{g}#</button>
          ))}
          <span className="muted" style={{ fontSize: 12 }}>目数越高表面越封闭、吸色越均匀</span>
        </div>
      );
    case 'basecoat':
      return (
        <div className="grid cols-2">
          <ColorField label="底色" value={step.color ?? [200, 180, 150]} onChange={(v) => onChange({ color: v })} />
          <NumberField label="底色强度（0..1）" value={step.baseStrength ?? 0.55} min={0.1} max={0.95} step={0.05}
            onChange={(v) => onChange({ baseStrength: v })} />
        </div>
      );
    case 'stain':
      return <StainBody step={step} onChange={onChange} stainNames={stains.map((s) => ({ id: s.id, name: s.name }))} />;
    case 'wipe':
      return <div className="muted" style={{ fontSize: 12 }}>擦去表面浮色，导管内颜料保留，颜色整体变浅、纹理更清晰</div>;
    case 'topcoat':
      return (
        <div className="grid cols-2">
          <label className="field"><b>光泽</b>
            <select value={step.finish} onChange={(e) => onChange({ finish: e.target.value as CoatFinish })}>
              {(Object.keys(FINISH_LABELS) as CoatFinish[]).map((f) => <option key={f} value={f}>{FINISH_LABELS[f]}</option>)}
            </select>
          </label>
          <NumberField label="单遍膜厚 μm" value={step.thickness ?? 30} min={10} max={80} step={5} onChange={(v) => onChange({ thickness: v })} />
          <NumberField label="清漆遍数" value={step.topCoats ?? 2} min={1} max={6} onChange={(v) => onChange({ topCoats: v })} />
          <div className="muted" style={{ fontSize: 12, alignSelf: 'end' }}>
            总膜厚 {((step.thickness ?? 30) * (step.topCoats ?? 2)).toFixed(0)}μm，厚膜黄变加深
          </div>
        </div>
      );
  }
}

function StainBody({ step, onChange, stainNames }: {
  step: ProcessStep;
  onChange: (patch: Partial<ProcessStep>) => void;
  stainNames: { id: string; name: string }[];
}) {
  const mix = step.stainMix ?? [];
  const setParts = (id: string, parts: number) =>
    onChange({ stainMix: mix.map((m) => (m.stainId === id ? { ...m, parts } : m)) });
  const add = (id: string) => {
    if (mix.some((m) => m.stainId === id)) return;
    onChange({ stainMix: [...mix, { stainId: id, parts: 50 }] });
  };
  return (
    <div>
      {mix.map((m) => {
        const s = stainNames.find((x) => x.id === m.stainId);
        return (
          <div key={m.stainId} className="row" style={{ marginBottom: 6 }}>
            <span style={{ minWidth: 70 }}>{s?.name ?? '已删除'}</span>
            <input type="range" min={5} max={100} value={m.parts} onChange={(e) => setParts(m.stainId, parseInt(e.target.value))} />
            <span className="mono muted" style={{ width: 42 }}>{m.parts} 份</span>
            <button className="btn danger sm" onClick={() => onChange({ stainMix: mix.filter((x) => x.stainId !== m.stainId) })}>移除</button>
          </div>
        );
      })}
      <div className="row" style={{ marginTop: 6 }}>
        <select value="" onChange={(e) => e.target.value && add(e.target.value)}>
          <option value="">+ 添加染色剂…</option>
          {stainNames.filter((s) => !mix.some((m) => m.stainId === s.id)).map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <NumberField label="浓度（相对原液）" value={step.strength ?? 0.8} min={0.05} max={1.6} step={0.05}
          onChange={(v) => onChange({ strength: v })} />
        <NumberField label="染色遍数" value={step.coats ?? 1} min={1} max={4} onChange={(v) => onChange({ coats: v })} />
      </div>
    </div>
  );
}
