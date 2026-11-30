// 程序化几何体：柜门（带框、芯板、门缝）与桌面（厚板 + 四条腿）
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

interface Box {
  cx: number; cy: number; cz: number;
  sx: number; sy: number; sz: number;
}

function buildBoxes(boxes: Box[]): MeshData {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  // 6 面，每面 4 顶点（位置、法线）
  const faces: { n: [number, number, number]; verts: [number, number, number][] }[] = [];
  for (const b of boxes) {
    const [hx, hy, hz] = [b.sx / 2, b.sy / 2, b.sz / 2];
    const x0 = b.cx - hx, x1 = b.cx + hx;
    const y0 = b.cy - hy, y1 = b.cy + hy;
    const z0 = b.cz - hz, z1 = b.cz + hz;
    faces.length = 0;
    // 前面（朝向 +Z）
    faces.push({ n: [0, 0, 1], verts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] });
    faces.push({ n: [0, 0, -1], verts: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] });
    faces.push({ n: [1, 0, 0], verts: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] });
    faces.push({ n: [-1, 0, 0], verts: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] });
    faces.push({ n: [0, 1, 0], verts: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] });
    faces.push({ n: [0, -1, 0], verts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] });
    const base = pos.length / 3;
    for (const f of faces) {
      for (const v of f.verts) {
        pos.push(...v);
        nor.push(...f.n);
        // 单位级 UV，三平面采样时主要用法线选择，这里给平面坐标
        uv.push(v[0], v[1]);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uv),
    indices: new Uint32Array(idx),
  };
}

/** 双门柜：柜体 + 门框 + 凸起芯板 + 门缝 + 内缩侧板 */
export function buildCabinet(): MeshData {
  const boxes: Box[] = [];
  const W = 2.4, H = 2.0, D = 0.62, T = 0.05;
  // 柜体板
  boxes.push({ cx: 0, cy: -H / 2 + T / 2, cz: 0, sx: W, sy: T, sz: D }); // 底
  boxes.push({ cx: 0, cy: H / 2 - T / 2, cz: 0, sx: W, sy: T, sz: D }); // 顶
  boxes.push({ cx: -W / 2 + T / 2, cy: 0, cz: 0, sx: T, sy: H, sz: D }); // 左
  boxes.push({ cx: W / 2 - T / 2, cy: 0, cz: 0, sx: T, sy: H, sz: D }); // 右
  boxes.push({ cx: 0, cy: 0, cz: -D / 2 + T / 2, sx: W, sy: H, sz: T }); // 背板

  // 两扇门，每扇带框和芯板
  const gap = 0.03;
  const doorW = (W - gap * 3) / 2;
  const doorH = H - gap * 2;
  const frame = 0.09;
  const doorZ = D / 2 + 0.025;
  for (const side of [-1, 1]) {
    const cx = side * (doorW / 2 + gap / 2);
    // 门板基底
    boxes.push({ cx, cy: 0, cz: doorZ, sx: doorW, sy: doorH, sz: 0.04 });
    const fz = doorZ + 0.035;
    // 上下左右框
    boxes.push({ cx, cy: doorH / 2 - frame / 2 - gap, cz: fz, sx: doorW, sy: frame, sz: 0.05 });
    boxes.push({ cx, cy: -doorH / 2 + frame / 2 + gap, cz: fz, sx: doorW, sy: frame, sz: 0.05 });
    boxes.push({ cx: cx - doorW / 2 + frame / 2, cy: 0, cz: fz, sx: frame, sy: doorH - frame * 2, sz: 0.05 });
    boxes.push({ cx: cx + doorW / 2 - frame / 2, cy: 0, cz: fz, sx: frame, sy: doorH - frame * 2, sz: 0.05 });
    // 芯板（凸起）
    const innerW = doorW - frame * 2 - 0.02;
    const innerH = doorH - frame * 2 - 0.02;
    boxes.push({ cx, cy: 0, cz: fz - 0.01, sx: innerW, sy: innerH, sz: 0.045 });
    // 把手
    const handleX = cx + side * (-doorW / 2 + frame + 0.05);
    boxes.push({ cx: handleX, cy: 0, cz: fz + 0.05, sx: 0.025, sy: 0.22, sz: 0.06 });
  }
  return buildBoxes(boxes);
}

/** 餐桌：厚桌面 + 四条腿 + 四根围板 */
export function buildTable(): MeshData {
  const boxes: Box[] = [];
  const W = 2.6, D = 1.3, topT = 0.09, H = 0.95;
  const topY = H - topT / 2;
  boxes.push({ cx: 0, cy: topY, cz: 0, sx: W, sy: topT, sz: D });
  const leg = 0.09;
  const lx = W / 2 - 0.14;
  const lz = D / 2 - 0.14;
  const legH = H - topT;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      boxes.push({ cx: sx * lx, cy: legH / 2, cz: sz * lz, sx: leg, sy: legH, sz: leg });
    }
  }
  // 围板
  const apronY = H - topT - 0.07;
  boxes.push({ cx: 0, cy: apronY, cz: lz, sx: W - 0.28, sy: 0.1, sz: 0.05 });
  boxes.push({ cx: 0, cy: apronY, cz: -lz, sx: W - 0.28, sy: 0.1, sz: 0.05 });
  boxes.push({ cx: lx, cy: apronY, cz: 0, sx: 0.05, sy: 0.1, sz: D - 0.28 });
  boxes.push({ cx: -lx, cy: apronY, cz: 0, sx: 0.05, sy: 0.1, sz: D - 0.28 });
  return buildBoxes(boxes);
}
