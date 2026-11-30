import { useEffect, useRef } from 'react';
import type { CutType, Illuminant, ProcessStep, Stain, WoodSpecies } from '../types';
import { WoodGLRenderer, type RenderState } from '../gl/WoodGLRenderer';

interface Props {
  wood: WoodSpecies;
  stains: Stain[];
  steps: ProcessStep[];
  cut: CutType;
  illuminant: Illuminant;
  height?: number;
  repeat?: [number, number];
  onReady?: (r: WoodGLRenderer) => void;
}

/** 2D 板面实时预览 */
export function WoodCanvas({ wood, stains, steps, cut, illuminant, height = 320, repeat, onReady }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<WoodGLRenderer | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new WoodGLRenderer(canvasRef.current);
    rendererRef.current = r;
    onReady?.(r);
    return () => {
      r.dispose();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const r = rendererRef.current;
    const canvas = canvasRef.current;
    if (!r || !canvas) return;
    const state: RenderState = { wood, stains, steps, cut, illuminant, repeat };
    const draw = () => {
      r.resize(canvas.clientWidth, height);
      r.render(state);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [wood, stains, steps, cut, illuminant, height, repeat]);

  return (
    <div className="canvas-wrap" style={{ height }}>
      <canvas ref={canvasRef} style={{ height }} />
    </div>
  );
}
