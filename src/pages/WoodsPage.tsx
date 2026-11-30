import { useState } from 'react';
import type { CutType, WoodSpecies } from '../types';
import { CUT_LABELS } from '../types';
import { useApp } from '../store';
import { uid } from '../lib/id';
import { WoodCanvas } from '../components/WoodCanvas';
import { ColorField, Modal, SliderField } from '../components/ui';

const blank = (): WoodSpecies => ({
  id: uid('wood'),
  name: '新木种',
  baseColor: [200, 180, 150],
  hardness: 0.6,
  earlyLateDelta: 0.4,
  vesselSize: 0.4,
  ringFreq: 4,
  grainContrast: 0.4,
  seed: Math.floor(Math.random() * 1000) + 1,
  note: '',
});

export function WoodsPage() {
  const { woods, stains, saveWood, deleteWood } = useApp();
  const [selectedId, setSelectedId] = useState(woods[0]?.id ?? '');
  const [cut, setCut] = useState<CutType>('plainsawn');
  const [editing, setEditing] = useState<WoodSpecies | null>(null);
  const selected = woods.find((w) => w.id === selectedId) ?? woods[0];

  if (!selected) return <div className="muted">暂无木种，点击「新增木种」</div>;

  return (
    <div>
      <div className="page-head">
        <h2>木种库</h2>
        <div className="row">
          <button className="btn" onClick={() => setEditing(blank())}>新增木种</button>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: '280px 1fr' }}>
        <div className="card" style={{ padding: 8 }}>
          {woods.map((w) => (
            <div
              key={w.id}
              className="row"
              style={{
                padding: '9px 10px', borderRadius: 6, cursor: 'pointer',
                background: w.id === selected.id ? 'var(--panel-2)' : 'transparent',
              }}
              onClick={() => setSelectedId(w.id)}
            >
              <span className="swatch" style={{ background: `rgb(${w.baseColor.join(',')})` }} />
              <div style={{ flex: 1 }}>
                <div>{w.name}</div>
                <div className="muted" style={{ fontSize: 11 }}>硬度 {w.hardness.toFixed(2)} · 导管 {w.vesselSize.toFixed(2)}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0, flex: 1 }}>{selected.name}</h3>
            {(Object.keys(CUT_LABELS) as CutType[]).map((c) => (
              <button key={c} className={`btn sm ${cut === c ? '' : 'ghost'}`} onClick={() => setCut(c)}>
                {CUT_LABELS[c]}
              </button>
            ))}
            <button className="btn ghost sm" onClick={() => setEditing({ ...selected })}>编辑</button>
            <button className="btn danger sm" onClick={() => {
              if (confirm(`删除木种「${selected.name}」？`)) deleteWood(selected.id);
            }}>删除</button>
          </div>

          <WoodCanvas
            wood={selected}
            stains={stains}
            steps={[{ id: 'raw', kind: 'sanding', label: '打磨', enabled: true, grit: 240 }]}
            cut={cut}
            illuminant="D65"
            height={340}
            repeat={[1.4, 1.4]}
          />
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{selected.note}</p>

          <div className="grid cols-4" style={{ marginTop: 12 }}>
            <Metric label="基色" value={`rgb(${selected.baseColor.join(',')})`} />
            <Metric label="硬度（吸色反向）" value={selected.hardness.toFixed(2)} />
            <Metric label="早晚材密度差" value={selected.earlyLateDelta.toFixed(2)} />
            <Metric label="导管大小" value={selected.vesselSize.toFixed(2)} />
            <Metric label="年轮频率" value={selected.ringFreq.toFixed(1)} />
            <Metric label="纹理对比" value={selected.grainContrast.toFixed(2)} />
            <Metric label="随机种子" value={String(selected.seed)} />
            <Metric label="纹理类型" value={CUT_LABELS[cut]} />
          </div>
        </div>
      </div>

      {editing && (
        <WoodEditor
          wood={editing}
          onClose={() => setEditing(null)}
          onSave={async (w) => { await saveWood(w); setSelectedId(w.id); setEditing(null); }}
        />
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: 'var(--panel-2)', borderRadius: 6, padding: '8px 10px' }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div className="mono" style={{ marginTop: 2 }}>{value}</div>
    </div>
  );
}

function WoodEditor({ wood, onClose, onSave }: {
  wood: WoodSpecies;
  onClose: () => void;
  onSave: (w: WoodSpecies) => void;
}) {
  const [w, setW] = useState<WoodSpecies>(wood);
  const set = <K extends keyof WoodSpecies>(k: K, v: WoodSpecies[K]) => setW((p) => ({ ...p, [k]: v }));
  return (
    <Modal
      title={woods_name(wood)}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn" onClick={() => onSave(w)}>保存</button>
        </>
      }
    >
      <div className="grid cols-2">
        <label className="field"><b>名称</b><input value={w.name} onChange={(e) => set('name', e.target.value)} /></label>
        <ColorField label="基色" value={w.baseColor} onChange={(v) => set('baseColor', v)} />
        <SliderField label="硬度" value={w.hardness} min={0.2} max={1} onChange={(v) => set('hardness', v)} />
        <SliderField label="早晚材密度差" value={w.earlyLateDelta} min={0} max={1} onChange={(v) => set('earlyLateDelta', v)} />
        <SliderField label="导管大小" value={w.vesselSize} min={0} max={1} onChange={(v) => set('vesselSize', v)} />
        <SliderField label="年轮频率" value={w.ringFreq} min={1} max={9} step={0.1} onChange={(v) => set('ringFreq', v)} />
        <SliderField label="纹理对比" value={w.grainContrast} min={0} max={1} onChange={(v) => set('grainContrast', v)} />
        <label className="field"><b>随机种子</b><input type="number" value={w.seed} onChange={(e) => set('seed', parseInt(e.target.value) || 1)} /></label>
      </div>
      <label className="field" style={{ marginTop: 10 }}><b>备注</b>
        <textarea rows={2} value={w.note ?? ''} onChange={(e) => set('note', e.target.value)} />
      </label>
    </Modal>
  );
}
function woods_name(w: WoodSpecies) { return w.name ? `编辑木种 · ${w.name}` : '新增木种'; }
