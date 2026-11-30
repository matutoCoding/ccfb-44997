import { useMemo, useRef, useState } from 'react';
import type { Plan, SampleOrder } from '../types';
import { CUT_LABELS, STEP_KIND_LABELS } from '../types';
import { useApp } from '../store';
import { fmtDate, nowTs, uid } from '../lib/id';
import { deltaE_RGB, rgbCss } from '../lib/color';
import { predictPlanAverage } from '../lib/stainModel';
import { WoodGLRenderer } from '../gl/WoodGLRenderer';
import { Modal } from '../components/ui';

/** 离屏渲染预览图 */
function makePreview(plan: Plan, getWood: (id: string) => any, stains: any[]): string {
  const wood = getWood(plan.woodId);
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 320;
  const r = new WoodGLRenderer(canvas);
  r.resize(560, 320);
  r.render({ wood, stains, steps: plan.steps, cut: plan.cut, illuminant: plan.illuminant });
  const url = r.toDataURL();
  r.dispose();
  return url;
}

export function OrdersPage() {
  const { orders, plans, woods, stains, saveOrder, deleteOrder } = useApp();
  const [sourcePlanId, setSourcePlanId] = useState(plans[0]?.id ?? '');
  const [viewing, setViewing] = useState<SampleOrder | null>(null);
  const seqRef = useRef(orders.length + 1);

  const woodName = (id: string) => woods.find((w) => w.id === id)?.name ?? '（已删除木种）';

  const createOrder = async () => {
    const plan = plans.find((p) => p.id === sourcePlanId);
    if (!plan) { alert('请先在试色页创建方案'); return; }
    const wood = woods.find((w) => w.id === plan.woodId);
    if (!wood) { alert('方案引用的木种不存在'); return; }
    const preview = makePreview(plan, (id) => woods.find((w) => w.id === id)!, stains);
    const result = predictPlanAverage(wood, stains, plan.steps);
    const d = plan.targetColor ? deltaE_RGB(result, plan.targetColor) : undefined;
    const dObj = new Date();
    const code = `SO-${dObj.getFullYear()}${String(dObj.getMonth() + 1).padStart(2, '0')}${String(dObj.getDate()).padStart(2, '0')}-${String(seqRef.current++).padStart(3, '0')}`;
    const order: SampleOrder = {
      id: uid('order'),
      code,
      planId: plan.id,
      planName: plan.name,
      woodName: wood.name,
      cut: plan.cut,
      targetColor: plan.targetColor,
      resultColor: result,
      deltaE: d,
      steps: plan.steps,
      preview,
      createdAt: nowTs(),
    };
    await saveOrder(order);
    setViewing(order);
  };

  return (
    <div>
      <div className="page-head">
        <h2>打样单</h2>
        <span className="hint">发给车间的配比与工序单</span>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row">
          <label className="field" style={{ minWidth: 260 }}>
            <b>选择方案生成打样单</b>
            <select value={sourcePlanId} onChange={(e) => setSourcePlanId(e.target.value)}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}（{woodName(p.woodId)}）</option>)}
            </select>
          </label>
          <button className="btn" style={{ alignSelf: 'end' }} onClick={createOrder}>生成打样单</button>
        </div>
      </div>

      <div className="grid cols-3">
        {orders.map((o) => (
          <div key={o.id} className="card">
            {o.preview
              ? <img src={o.preview} alt="预览" style={{ width: '100%', borderRadius: 6, marginBottom: 8 }} />
              : <div style={{ height: 120, background: 'var(--panel-2)', borderRadius: 6 }} />}
            <div className="row">
              <b style={{ flex: 1 }}>{o.code}</b>
              {o.deltaE !== undefined && (
                <span className={`tag ${o.deltaE < 3 ? 'ok' : o.deltaE < 6 ? 'warn' : 'err'}`}>ΔE {o.deltaE.toFixed(1)}</span>
              )}
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{o.planName} · {o.woodName} · {CUT_LABELS[o.cut]}</div>
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{fmtDate(o.createdAt)}</div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn sm" onClick={() => setViewing(o)}>查看/打印</button>
              <button className="btn danger sm" onClick={() => confirm('删除该打样单？') && deleteOrder(o.id)}>删除</button>
            </div>
          </div>
        ))}
        {orders.length === 0 && <div className="muted">还没有打样单</div>}
      </div>

      {viewing && <OrderPrint order={viewing} stains={stains} onClose={() => setViewing(null)} />}
    </div>
  );
}

function OrderPrint({ order, stains, onClose }: { order: SampleOrder; stains: any[]; onClose: () => void }) {
  const stainName = (id: string) => stains.find((s) => s.id === id)?.name ?? '（已删除）';
  const enabledSteps = useMemo(() => order.steps.filter((s) => s.enabled), [order.steps]);

  return (
    <Modal title={`打样单 ${order.code}`} onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>关闭</button>
          <button className="btn" onClick={() => window.print()}>打印 / 导出 PDF</button>
        </>
      }>
      <div className="print-sheet">
        <div className="row" style={{ borderBottom: '2px solid #333', paddingBottom: 8 }}>
          <h2 style={{ margin: 0, flex: 1 }}>木器染色打样单</h2>
          <div className="mono">{order.code}</div>
        </div>
        <table style={{ marginTop: 10 }}>
          <tbody>
            <tr><td style={{ width: 90 }} className="muted">方案</td><td>{order.planName}</td></tr>
            <tr><td className="muted">木种 / 切法</td><td>{order.woodName} / {CUT_LABELS[order.cut]}</td></tr>
            <tr><td className="muted">日期</td><td>{fmtDate(order.createdAt)}</td></tr>
            <tr>
              <td className="muted">颜色</td>
              <td>
                {order.targetColor && (
                  <span className="row" style={{ gap: 16 }}>
                    <span>目标 <i className="swatch" style={{ background: rgbCss(order.targetColor), width: 26, height: 26 }} /></span>
                    <span>实测目标 <i className="swatch" style={{ background: rgbCss(order.resultColor!), width: 26, height: 26 }} /></span>
                    {order.deltaE !== undefined && <b>ΔE₂₀₀₀ = {order.deltaE.toFixed(2)}{order.deltaE < 3 ? '（达标）' : '（需微调）'}</b>}
                  </span>
                )}
              </td>
            </tr>
          </tbody>
        </table>

        {order.preview && <img src={order.preview} alt="板面预览" style={{ width: '100%', borderRadius: 6, margin: '10px 0' }} />}

        <h4 style={{ margin: '12px 0 6px' }}>工序与配比</h4>
        <table>
          <thead><tr><th style={{ width: 40 }}>#</th><th style={{ width: 80 }}>工序</th><th>参数与配比</th></tr></thead>
          <tbody>
            {enabledSteps.map((s, i) => (
              <tr key={s.id}>
                <td>{i + 1}</td>
                <td>{STEP_KIND_LABELS[s.kind]}</td>
                <td>
                  {s.kind === 'sanding' && <>打磨 {s.grit}# 砂纸</>}
                  {s.kind === 'basecoat' && <>底色 rgb({s.color?.join(',')})，强度 {Math.round((s.baseStrength ?? 0.55) * 100)}%</>}
                  {s.kind === 'stain' && (
                    <div>
                      {s.stainMix?.map((m) => {
                        const total = s.stainMix!.reduce((sum, x) => sum + x.parts, 0);
                        return <div key={m.stainId}>{stainName(m.stainId)}：{m.parts} 份（{Math.round((m.parts / total) * 100)}%）</div>;
                      })}
                      <div className="muted">浓度 {Math.round((s.strength ?? 1) * 100)}%（相对原液），染色 {s.coats} 遍</div>
                    </div>
                  )}
                  {s.kind === 'wipe' && <>顺木纹擦匀，静置后擦净浮色</>}
                  {s.kind === 'topcoat' && (
                    <>{s.finish === 'gloss' ? '亮光' : '哑光'}清漆，单遍 {s.thickness}μm，共 {s.topCoats} 遍（总膜厚 {(s.thickness ?? 0) * (s.topCoats ?? 0)}μm）</>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 24 }}>
          <div style={{ flex: 1 }}>车间主管签字：____________</div>
          <div style={{ flex: 1 }}>打样员签字：____________</div>
        </div>
      </div>
    </Modal>
  );
}
