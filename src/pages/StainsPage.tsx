import { useState } from 'react';
import type { Stain } from '../types';
import { useApp } from '../store';
import { uid } from '../lib/id';
import { WoodCanvas } from '../components/WoodCanvas';
import { ColorField, Modal, SliderField } from '../components/ui';
import type { ProcessStep } from '../types';

const blank = (): Stain => ({
  id: uid('stain'),
  name: '新染色剂',
  color: [120, 80, 50],
  penetration: 0.6,
  tint: 1,
  note: '',
});

export function StainsPage() {
  const { stains, woods, saveStain, deleteStain } = useApp();
  const [selectedId, setSelectedId] = useState(stains[0]?.id ?? '');
  const [editing, setEditing] = useState<Stain | null>(null);
  const selected = stains.find((s) => s.id === selectedId) ?? stains[0];
  const demoWood = woods.find((w) => w.id === 'wood_oak_white') ?? woods[0];

  if (!selected || !demoWood) return <div className="muted">暂无染色剂</div>;

  const demoSteps: ProcessStep[] = [
    { id: 's', kind: 'sanding', label: '打磨', enabled: true, grit: 240 },
    { id: 't', kind: 'stain', label: '试染', enabled: true, stainMix: [{ stainId: selected.id, parts: 100 }], strength: 0.8, coats: 1 },
    { id: 'w', kind: 'wipe', label: '擦色', enabled: true },
  ];

  return (
    <div>
      <div className="page-head">
        <h2>染色剂库</h2>
        <button className="btn" onClick={() => setEditing(blank())}>新增染色剂</button>
      </div>

      <div className="grid" style={{ gridTemplateColumns: '300px 1fr' }}>
        <div className="card" style={{ padding: 8, maxHeight: '70vh', overflowY: 'auto' }}>
          {stains.map((s) => (
            <div
              key={s.id}
              className="row"
              style={{
                padding: '9px 10px', borderRadius: 6, cursor: 'pointer',
                background: s.id === selected.id ? 'var(--panel-2)' : 'transparent',
              }}
              onClick={() => setSelectedId(s.id)}
            >
              <span className="swatch" style={{ background: `rgb(${s.color.join(',')})` }} />
              <div style={{ flex: 1 }}>
                <div>{s.name}</div>
                <div className="muted" style={{ fontSize: 11 }}>渗透 {s.penetration.toFixed(2)} · 浓度 {s.tint.toFixed(2)}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0, flex: 1 }}>{selected.name}（白橡试染）</h3>
            <button className="btn ghost sm" onClick={() => setEditing({ ...selected })}>编辑</button>
            <button className="btn danger sm" onClick={() => {
              if (confirm(`删除染色剂「${selected.name}」？`)) deleteStain(selected.id);
            }}>删除</button>
          </div>
          <WoodCanvas wood={demoWood} stains={stains} steps={demoSteps} cut="plainsawn" illuminant="D65" height={320} />
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{selected.note || '无备注'}</p>
          <div className="grid cols-4" style={{ marginTop: 12 }}>
            <Box label="颜色" value={`rgb(${selected.color.join(',')})`} />
            <Box label="渗透能力" value={selected.penetration.toFixed(2)} />
            <Box label="基准浓度" value={selected.tint.toFixed(2)} />
            <Box label="试染木种" value={demoWood.name} />
          </div>
        </div>
      </div>

      {editing && (
        <Modal
          title={editing.name === '新染色剂' ? '新增染色剂' : `编辑 · ${editing.name}`}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setEditing(null)}>取消</button>
              <button className="btn" onClick={async () => { await saveStain(editing); setSelectedId(editing.id); setEditing(null); }}>保存</button>
            </>
          }
        >
          <div className="grid cols-2">
            <label className="field"><b>名称</b><input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
            <ColorField label="染色剂颜色" value={editing.color} onChange={(v) => setEditing({ ...editing, color: v })} />
            <SliderField label="渗透能力" value={editing.penetration} min={0.2} max={1} onChange={(v) => setEditing({ ...editing, penetration: v })} />
            <SliderField label="基准浓度" value={editing.tint} min={0.3} max={1.6} step={0.05} onChange={(v) => setEditing({ ...editing, tint: v })} />
          </div>
          <label className="field" style={{ marginTop: 10 }}><b>备注</b>
            <textarea rows={2} value={editing.note ?? ''} onChange={(e) => setEditing({ ...editing, note: e.target.value })} />
          </label>
        </Modal>
      )}
    </div>
  );
}

function Box({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: 'var(--panel-2)', borderRadius: 6, padding: '8px 10px' }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div className="mono" style={{ marginTop: 2 }}>{value}</div>
    </div>
  );
}
