import { useEffect, useMemo, useRef, useState } from 'react';
import type { Illuminant, Plan, RGB, CutType } from '../types';
import { CUT_LABELS, ILLUMINANT_LABELS } from '../types';
import { useApp } from '../store';
import { uid, nowTs } from '../lib/id';
import { defaultSteps } from '../lib/seed';
import { recommendRecipe, type RecipeRecommendation, switchWoodSanity } from '../lib/recommender';
import { deltaE_RGB, rgbCss, rgbToHex, hexToRgb } from '../lib/color';
import { predictPlanAverage } from '../lib/stainModel';
import { WoodCanvas } from '../components/WoodCanvas';
import { ProcessEditor } from './ProcessEditor';
import { SceneRenderer, type ModelKind } from '../gl/SceneRenderer';
import type { RenderState } from '../gl/WoodGLRenderer';

function newPlan(woodId: string): Plan {
  return {
    id: uid('plan'),
    name: '未命名方案',
    woodId,
    cut: 'plainsawn',
    illuminant: 'D65',
    steps: defaultSteps(),
    createdAt: nowTs(),
    updatedAt: nowTs(),
  };
}

export function TrialPage() {
  const { woods, stains, plans, savePlan, deletePlan } = useApp();
  const [planId, setPlanId] = useState(plans[0]?.id ?? '');
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const [rec, setRec] = useState<RecipeRecommendation | null>(null);
  const [recommending, setRecommending] = useState(false);
  const [sanity, setSanity] = useState<{ ok: boolean; messages: string[] } | null>(null);
  const [tab, setTab] = useState<'process' | 'model'>('process');

  useEffect(() => {
    if (!plan && woods[0]) {
      const p = newPlan(woods[0].id);
      savePlan(p).then(() => setPlanId(p.id));
    }
  }, [plan, woods, savePlan]);

  if (!plan) return <div className="muted">初始化中…</div>;
  const wood = woods.find((w) => w.id === plan.woodId)!;

  const update = async (p: Plan) => { await savePlan(p); setRec(null); };

  const runRecommend = () => {
    if (!plan.targetColor) return;
    setRecommending(true);
    setTimeout(() => {
      const r = recommendRecipe({
        wood, stains, targetColor: plan.targetColor!, existingSteps: plan.steps,
      });
      setRec(r);
      setRecommending(false);
    }, 30);
  };

  const applyRecipe = async () => {
    if (!rec) return;
    await savePlan({ ...plan, steps: rec.steps, updatedAt: nowTs() });
    setRec(null);
  };

  const switchWood = async (woodId: string) => {
    const from = woods.find((w) => w.id === plan.woodId)!;
    const to = woods.find((w) => w.id === woodId)!;
    setSanity(switchWoodSanity(from, to, stains, plan.steps));
    await savePlan({ ...plan, woodId, updatedAt: nowTs() });
  };

  return (
    <div>
      <div className="page-head">
        <h2>试色工作台</h2>
        <div className="row">
          <select value={planId} onChange={(e) => setPlanId(e.target.value)} style={{ width: 180 }}>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn ghost" onClick={async () => {
            const p = newPlan(woods[0].id);
            await savePlan(p); setPlanId(p.id);
          }}>新建方案</button>
          <button className="btn danger sm" onClick={() => {
            if (confirm('删除当前方案？')) { deletePlan(plan.id); setPlanId(plans.find((p) => p.id !== plan.id)?.id ?? ''); }
          }}>删除</button>
        </div>
      </div>

      {/* 方案全局设置 */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="grid cols-4">
          <label className="field"><b>方案名称</b>
            <input value={plan.name} onChange={(e) => savePlan({ ...plan, name: e.target.value })} />
          </label>
          <label className="field"><b>木种</b>
            <select value={plan.woodId} onChange={(e) => switchWood(e.target.value)}>
              {woods.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label className="field"><b>切法</b>
            <select value={plan.cut} onChange={(e) => savePlan({ ...plan, cut: e.target.value as CutType })}>
              {(Object.keys(CUT_LABELS) as CutType[]).map((c) => <option key={c} value={c}>{CUT_LABELS[c]}</option>)}
            </select>
          </label>
          <TargetPicker plan={plan} onPick={(rgb) => savePlan({ ...plan, targetColor: rgb, updatedAt: nowTs() })} />
        </div>
        {sanity && (
          <div style={{ marginTop: 10, padding: 10, borderRadius: 6, background: 'var(--panel-2)' }}>
            {sanity.messages.map((m, i) => (
              <div key={i} style={{ color: sanity.ok ? 'var(--ok)' : 'var(--err)', fontSize: 12 }}>• {m}</div>
            ))}
          </div>
        )}
        {plan.targetColor && (
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" disabled={recommending} onClick={runRecommend}>
              {recommending ? '正在搜索配方…' : '🎯 自动推荐染色剂配比与工序'}
            </button>
            <CurrentDelta plan={plan} wood={wood} stains={stains} />
          </div>
        )}
      </div>

      {rec && <RecipeCard rec={rec} stains={stains} onApply={applyRecipe} onClose={() => setRec(null)} />}

      <div className="row" style={{ marginBottom: 10 }}>
        <button className={`btn sm ${tab === 'process' ? '' : 'ghost'}`} onClick={() => setTab('process')}>工序与板面</button>
        <button className={`btn sm ${tab === 'model' ? '' : 'ghost'}`} onClick={() => setTab('model')}>三维预览</button>
      </div>

      {tab === 'process' ? (
        <ProcessEditor plan={plan} onChange={update} />
      ) : (
        <Model3DPanel plan={plan} wood={wood} stains={stains} />
      )}
    </div>
  );
}

function CurrentDelta({ plan, wood, stains }: { plan: Plan; wood: any; stains: any }) {
  const predicted = useMemo(() => predictPlanAverage(wood, stains, plan.steps), [wood, stains, plan.steps]);
  const d = deltaE_RGB(predicted, plan.targetColor!);
  return (
    <span className={`tag ${d < 3 ? 'ok' : d < 6 ? 'warn' : 'err'}`}>
      当前 ΔE₂₀₀₀ = {d.toFixed(2)} {d < 3 ? '✓ 达标' : ''}
    </span>
  );
}

function TargetPicker({ plan, onPick }: { plan: Plan; onPick: (rgb: RGB) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  const handleFile = (file: File) => {
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      const max = 220;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      const ctx = cv.getContext('2d')!;
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      cv.onclick = null;
      cv.style.cursor = 'crosshair';
      cv.style.maxWidth = '100%';
      cv.addEventListener('click', (e) => {
        const rect = cv.getBoundingClientRect();
        const x = Math.floor(((e.clientX - rect.left) / rect.width) * cv.width);
        const y = Math.floor(((e.clientY - rect.top) / rect.height) * cv.height);
        const data = ctx.getImageData(x, y, 1, 1).data;
        onPick([data[0], data[1], data[2]]);
      });
      const holder = document.getElementById('img-pick-holder');
      holder?.replaceChildren(cv);
    };
    img.src = url;
  };

  return (
    <label className="field">
      <b>目标色板</b>
      <div className="row">
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
        <button className="btn ghost sm" onClick={() => fileRef.current?.click()}>导入照片</button>
        <input type="color" style={{ width: 40, padding: 2 }} value={plan.targetColor ? rgbToHex(plan.targetColor) : '#a07850'}
          onChange={(e) => { const rgb = hexToRgb(e.target.value); if (rgb) onPick(rgb); }} />
        {plan.targetColor && <span className="mono muted" style={{ fontSize: 12 }}>{rgbToHex(plan.targetColor)}</span>}
      </div>
      <div id="img-pick-holder" style={{ marginTop: 6 }} />
      {imgUrl && <div className="muted" style={{ fontSize: 11 }}>在图片上点击取色</div>}
    </label>
  );
}

function RecipeCard({ rec, stains, onApply, onClose }: {
  rec: RecipeRecommendation;
  stains: any[];
  onApply: () => void;
  onClose: () => void;
}) {
  return (
    <div className="card" style={{ marginBottom: 14, borderColor: rec.deltaE < 3 ? 'var(--ok)' : 'var(--warn)' }}>
      <div className="row">
        <b>推荐配方</b>
        <span className={`delta ${rec.deltaE < 3 ? 'ok' : 'warn'}`} style={{ fontSize: 20 }}>ΔE {rec.deltaE.toFixed(2)}</span>
        <span className="spacer" />
        <button className="btn" onClick={onApply}>应用到工序</button>
        <button className="btn ghost sm" onClick={onClose}>关闭</button>
      </div>
      <div className="grid cols-2" style={{ marginTop: 10 }}>
        <div>
          {rec.explanation.map((e, i) => <div key={i} style={{ fontSize: 12, marginBottom: 4 }} className="muted">• {e}</div>)}
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>共评估 {rec.tried} 个候选组合</div>
        </div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <ColorCompare label="目标色" rgb={undefined} />
          <span style={{ fontSize: 20 }}>→</span>
          <ColorCompare label="预测结果" rgb={rec.predictedColor} />
        </div>
      </div>
    </div>
  );
}
function ColorCompare({ label, rgb }: { label: string; rgb?: RGB }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div className="swatch" style={{ width: 64, height: 64, background: rgb ? rgbCss(rgb) : 'transparent', border: '1px dashed var(--border)' }} />
      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{label}{rgb ? ` ${rgb.join(',')}` : ''}</div>
    </div>
  );
}

function Model3DPanel({ plan, wood, stains }: { plan: Plan; wood: any; stains: any[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SceneRenderer | null>(null);
  const [kind, setKind] = useState<ModelKind>('cabinet');
  const [fps, setFps] = useState(0);
  const [ill, setIll] = useState<Illuminant>(plan.illuminant);

  const state: RenderState = { wood, stains, steps: plan.steps, cut: plan.cut, illuminant: ill };

  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new SceneRenderer(canvasRef.current, state, kind);
    r.onFps = setFps;
    r.start();
    rendererRef.current = r;
    return () => r.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { rendererRef.current?.setState(state); }, [plan, wood, stains, ill]);
  useEffect(() => { rendererRef.current?.setKind(kind); }, [kind]);

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <b>三维预览</b>
        <button className={`btn sm ${kind === 'cabinet' ? '' : 'ghost'}`} onClick={() => setKind('cabinet')}>柜门</button>
        <button className={`btn sm ${kind === 'table' ? '' : 'ghost'}`} onClick={() => setKind('table')}>桌面</button>
        <span className="spacer" />
        {(Object.keys(ILLUMINANT_LABELS) as Illuminant[]).map((x) => (
          <button key={x} className={`btn sm ${ill === x ? '' : 'ghost'}`} onClick={() => setIll(x)}>
            {ILLUMINANT_LABELS[x].split(' ')[0]}
          </button>
        ))}
      </div>
      <div className="canvas-wrap" style={{ height: 480 }}>
        <canvas ref={canvasRef} style={{ height: 480 }} />
        <span className={`fps-badge ${fps >= 45 ? 'good' : 'low'}`}>{fps} FPS {fps >= 45 ? '✓' : ''}</span>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>拖拽旋转 · 滚轮缩放 · 木纹按三平面投影映射，侧面不拉伸</div>
      <div className="grid cols-3" style={{ marginTop: 10 }}>
        {(['D65', 'warm', 'cool'] as Illuminant[]).map((x) => (
          <div key={x} style={{ textAlign: 'center' }}>
            <WoodCanvas wood={wood} stains={stains} steps={plan.steps} cut={plan.cut} illuminant={x} height={130} />
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{ILLUMINANT_LABELS[x]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
