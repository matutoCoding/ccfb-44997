import { useState } from 'react';
import { useApp } from '../store';
import { uid, nowTs, fmtDate } from '../lib/id';
import { CUT_LABELS } from '../types';
import { deltaE_RGB, rgbCss } from '../lib/color';
import { predictPlanAverage } from '../lib/stainModel';
import { WoodCanvas } from '../components/WoodCanvas';
import { Modal } from '../components/ui';
import type { Plan } from '../types';

export function PlansPage() {
  const { plans, woods, stains, savePlan, deletePlan } = useApp();
  const [detail, setDetail] = useState<Plan | null>(null);

  const duplicate = async (p: Plan) => {
    const copy: Plan = {
      ...p,
      id: uid('plan'),
      name: p.name + '（副本）',
      steps: p.steps.map((s) => ({ ...s, id: uid('step') })),
      createdAt: nowTs(),
      updatedAt: nowTs(),
    };
    await savePlan(copy);
  };

  return (
    <div>
      <div className="page-head">
        <h2>客户方案</h2>
        <span className="hint">共 {plans.length} 个方案，数据保存在浏览器 IndexedDB</span>
      </div>
      <div className="grid cols-3">
        {plans.map((p) => {
          const wood = woods.find((w) => w.id === p.woodId);
          if (!wood) return null;
          const avg = predictPlanAverage(wood, stains, p.steps);
          const d = p.targetColor ? deltaE_RGB(avg, p.targetColor) : null;
          return (
            <div key={p.id} className="card">
              <div className="row" style={{ marginBottom: 8 }}>
                <b style={{ flex: 1 }}>{p.name}</b>
                {d !== null && <span className={`tag ${d < 3 ? 'ok' : d < 6 ? 'warn' : 'err'}`}>ΔE {d.toFixed(1)}</span>}
              </div>
              <WoodCanvas wood={wood} stains={stains} steps={p.steps} cut={p.cut} illuminant={p.illuminant} height={130} />
              <div className="row" style={{ marginTop: 8, fontSize: 12 }}>
                <span className="tag">{wood.name}</span>
                <span className="tag">{CUT_LABELS[p.cut]}</span>
                <span className="swatch" style={{ width: 18, height: 18, background: rgbCss(avg) }} />
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>更新于 {fmtDate(p.updatedAt)}</div>
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn sm" onClick={() => setDetail(p)}>查看</button>
                <button className="btn ghost sm" onClick={() => duplicate(p)}>复制</button>
                <button className="btn danger sm" onClick={() => confirm('删除该方案？') && deletePlan(p.id)}>删除</button>
              </div>
            </div>
          );
        })}
      </div>

      {detail && (
        <Modal title={detail.name} onClose={() => setDetail(null)} footer={<button className="btn" onClick={() => setDetail(null)}>关闭</button>}>
          {(() => {
            const wood = woods.find((w) => w.id === detail.woodId)!;
            return (
              <>
                <WoodCanvas wood={wood} stains={stains} steps={detail.steps} cut={detail.cut} illuminant={detail.illuminant} height={220} />
                <table style={{ marginTop: 12 }}>
                  <thead><tr><th>#</th><th>工序</th><th>参数</th><th>状态</th></tr></thead>
                  <tbody>
                    {detail.steps.map((s, i) => (
                      <tr key={s.id}>
                        <td>{i + 1}</td><td>{s.label}</td>
                        <td className="muted mono" style={{ fontSize: 11 }}>
                          {s.grit ? `${s.grit}#` : ''}
                          {s.stainMix ? `浓度${(s.strength ?? 1) * 100}% ×${s.coats}遍` : ''}
                          {s.thickness ? `${s.thickness}μm ×${s.topCoats}遍` : ''}
                        </td>
                        <td>{s.enabled ? <span className="tag ok">生效</span> : <span className="tag">停用</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.note && <p className="muted" style={{ marginTop: 10 }}>{detail.note}</p>}
              </>
            );
          })()}
        </Modal>
      )}
    </div>
  );
}
