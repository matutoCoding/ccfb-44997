import type { ReactNode } from 'react';
import type { RGB } from '../types';
import { hexToRgb, rgbToHex } from '../lib/color';

export function Modal({ title, onClose, children, footer }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
        {footer && <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>{footer}</div>}
      </div>
    </div>
  );
}

export function ColorField({ label, value, onChange }: {
  label: string;
  value: RGB;
  onChange: (rgb: RGB) => void;
}) {
  return (
    <label className="field">
      <b>{label}</b>
      <div className="row">
        <input
          type="color"
          style={{ width: 52 }}
          value={rgbToHex(value)}
          onChange={(e) => {
            const rgb = hexToRgb(e.target.value);
            if (rgb) onChange(rgb);
          }}
        />
        <span className="mono muted">{rgbToHex(value)}</span>
        <span className="muted">RGB {value.join(',')}</span>
      </div>
    </label>
  );
}

export function SliderField({ label, value, min, max, step = 0.01, unit, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      <b>{label} <span className="muted mono">{value.toFixed(2)}{unit}</span></b>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))} />
    </label>
  );
}

export function NumberField({ label, value, min, max, step = 1, onChange }: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      <b>{label}</b>
      <input type="number" value={value} min={min} max={max} step={step}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)} />
    </label>
  );
}
