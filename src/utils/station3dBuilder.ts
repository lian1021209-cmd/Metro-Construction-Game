import * as THREE from 'three';
import type {
  FloorDisplayState,
  FreeformFixture,
  FreeformSlab,
  FreeformStationLayout,
  MetroLine,
  StationFloorId,
  StationVec2,
} from '../types/metro';
import {
  FORMATION_SPECS,
  RENDER_PALETTE,
  STATION_CONSTANTS,
  type TrainFormationPreset,
} from './stationConstants';
import {
  buildSwitchCurves,
  buildTrackCurve,
  findNearestConcourseEdgePoint,
  FLOOR_HEIGHT_M,
  getFloorY,
  getStationOrigin,
  pointInPolygon,
  RAIL_GAUGE_M,
  RAIL_HEIGHT_M,
  SLAB_H,
  SLEEPER_HEIGHT_M,
  TRACK_BED_WIDTH_M,
  TRACK_DROP_M,
} from './stationInteriorFreeform';
import {
  buildSlopedTrackVerticalProfile,
  computeStationFootprintBounds,
  getEffectiveGroundHeight,
  getTerrainConfig,
  sampleTerrainHeight,
  sampleTerracedHeight,
  signedDistanceToStationBox,
  stationLocalToWorld,
} from './stationTerrain';

export interface BuildStationOptions {
  layout: FreeformStationLayout;
  floorStates: Record<StationFloorId, FloorDisplayState>;
  servingLines: MetroLine[];
  selectedId?: string | null;
  maxAniso: number;
}

const FLOOR_ORDER: StationFloorId[] = ['B1', 'B2', 'B3'];

export function createInfiniteGridMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColorMinor: { value: new THREE.Color(RENDER_PALETTE.gridMinor) },
      uColorMajor: { value: new THREE.Color(RENDER_PALETTE.gridMajor) },
      uColorAxisX: { value: new THREE.Color(RENDER_PALETTE.axisX) },
      uColorAxisZ: { value: new THREE.Color(RENDER_PALETTE.axisZ) },
      uCenter: { value: new THREE.Vector3(0, 0, 0) },
      uFadeDist: { value: 210.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      uniform vec3 uColorMinor;
      uniform vec3 uColorMajor;
      uniform vec3 uColorAxisX;
      uniform vec3 uColorAxisZ;
      uniform vec3 uCenter;
      uniform float uFadeDist;

      float gridFactor(vec2 coord, float scale) {
        vec2 p = coord / scale;
        vec2 deriv = max(fwidth(p), vec2(0.0005));
        vec2 grid = abs(fract(p - 0.5) - 0.5) / deriv;
        float line = min(grid.x, grid.y);
        return 1.0 - min(line, 1.0);
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float minor = gridFactor(xz, 1.0);
        float major = gridFactor(xz, 10.0);

        float dist = length(xz - cameraPosition.xz);
        float targetDist = length(xz - uCenter.xz);
        float fade = smoothstep(uFadeDist, uFadeDist * 0.18, min(dist, targetDist * 1.15));

        vec3 col = mix(uColorMinor, uColorMajor, major);
        float alpha = max(minor * 0.28, major * 0.72) * fade;

        // 原點 X（紅 #d96c6c）與 Z（藍 #6c9bd9）基準十字軸
        float fx = max(fwidth(xz.y), 0.02);
        float fz = max(fwidth(xz.x), 0.02);
        float axisXMask = (1.0 - smoothstep(0.0, fx * 1.9, abs(xz.y))) * fade;
        float axisZMask = (1.0 - smoothstep(0.0, fz * 1.9, abs(xz.x))) * fade;

        if (axisXMask > 0.05) {
          col = mix(col, uColorAxisX, clamp(axisXMask * 0.85, 0.0, 1.0));
          alpha = max(alpha, axisXMask * 0.75);
        }
        if (axisZMask > 0.05) {
          col = mix(col, uColorAxisZ, clamp(axisZMask * 0.85, 0.0, 1.0));
          alpha = max(alpha, axisZMask * 0.75);
        }

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  mesh.name = 'infinite-grid';
  return mesh;
}

function createTerrazzoTexture(
  baseHex: string,
  seamHex: string,
  speckA: string,
  speckB: string,
  maxAniso: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 620; i += 1) {
    const px = (i * 97 + (i % 7) * 19) % size;
    const py = (i * 53 + (i % 11) * 13) % size;
    const r = 0.9 + (i % 3) * 0.55;
    ctx.fillStyle = i % 2 === 0 ? speckA : speckB;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = seamHex;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(0.7, 0.7, size - 1.4, size - 1.4);
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.16, 0.16);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTactileTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e5c95c';
  ctx.fillRect(0, 0, 128, 32);

  for (let y = 7; y <= 25; y += 9) {
    for (let x = 8; x < 128; x += 12) {
      ctx.fillStyle = '#cbb042';
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f2df8a';
      ctx.beginPath();
      ctx.arc(x - 0.6, y - 0.6, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTactileGrayTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9aa3af';
  ctx.fillRect(0, 0, 128, 32);
  for (let y = 7; y <= 25; y += 9) {
    for (let x = 8; x < 128; x += 12) {
      ctx.fillStyle = '#7e8896';
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b9c0c9';
      ctx.beginPath();
      ctx.arc(x - 0.6, y - 0.6, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createSignageTexture(label: string, lineHex: string, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 384, 96);
  ctx.fillStyle = lineHex;
  ctx.fillRect(0, 0, 20, 96);
  ctx.fillRect(0, 82, 384, 14);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px "Inter", "Noto Sans TC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 14), 202, 44);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createWarningStripeTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = '#1e293b';
  for (let x = -32; x < 160; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 12, 0);
    ctx.lineTo(x + 28, 32);
    ctx.lineTo(x + 16, 32);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createExitSignTextureWithColor(label: string, accentHex: string, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, 192, 192);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 192, 24);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 30, 164, 148);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 104px "Inter", "SF Pro Display", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 2), 96, 108);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** 程序化預製軌道板（無砟道床）貼圖：板縫、中央排水槽陰影、微骨材顆粒與軌道磨耗帶 */
function createSlabTrackTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#a2aab4';
  ctx.fillRect(0, 0, w, h);

  // 中央淺排水凹槽微暗影
  const trough = ctx.createLinearGradient(w * 0.36, 0, w * 0.64, 0);
  trough.addColorStop(0, 'rgba(60,72,86,0)');
  trough.addColorStop(0.22, 'rgba(60,72,86,0.18)');
  trough.addColorStop(0.5, 'rgba(48,58,72,0.26)');
  trough.addColorStop(0.78, 'rgba(60,72,86,0.18)');
  trough.addColorStop(1, 'rgba(60,72,86,0)');
  ctx.fillStyle = trough;
  ctx.fillRect(0, 0, w, h);

  // 兩側鋼軌下方微深色磨耗軌跡
  for (const cx of [w * 0.28, w * 0.72]) {
    const g = ctx.createLinearGradient(cx - 18, 0, cx + 18, 0);
    g.addColorStop(0, 'rgba(51,65,85,0)');
    g.addColorStop(0.5, 'rgba(51,65,85,0.16)');
    g.addColorStop(1, 'rgba(51,65,85,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 18, 0, 36, h);
  }

  // 混凝土微骨材噪點
  for (let i = 0; i < 900; i += 1) {
    const px = (i * 89 + (i % 13) * 17) % w;
    const py = (i * 61 + (i % 17) * 19) % h;
    const r = 0.7 + (i % 3) * 0.45;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(51,65,85,0.12)';
    ctx.fillRect(px, py, r, r);
  }

  // 橫向軌道板伸縮縫（每 2.5m 一道）
  ctx.fillStyle = 'rgba(51,65,85,0.38)';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillRect(0, h * 0.5, w, 2);
  ctx.fillStyle = 'rgba(248,250,252,0.18)';
  ctx.fillRect(0, 2, w, 1);
  ctx.fillRect(0, h * 0.5 + 2, w, 1);

  // 兩側肩部微亮倒角高光
  ctx.fillStyle = 'rgba(241,245,249,0.22)';
  ctx.fillRect(0, 0, 12, h);
  ctx.fillRect(w - 12, 0, 12, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** 程序化碎石道砟貼圖：多色調花崗岩顆粒與邊坡深淺層次 */
function createBallastTrackTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#5c6672';
  ctx.fillRect(0, 0, w, h);

  const tones = ['#7c8692', '#687380', '#4d5764', '#8e969f', '#575f6b', '#726e68'];
  for (let i = 0; i < 2400; i += 1) {
    const px = (i * 73 + (i % 19) * 31) % w;
    const py = (i * 137 + (i % 23) * 11) % h;
    const sw = 2 + (i % 4);
    const sh = 2 + ((i * 3) % 4);
    ctx.fillStyle = tones[i % tones.length];
    ctx.fillRect(px, py, sw, sh);
  }

  // 兩側邊坡微暗陰影
  const sideL = ctx.createLinearGradient(0, 0, 32, 0);
  sideL.addColorStop(0, 'rgba(30,41,59,0.34)');
  sideL.addColorStop(1, 'rgba(30,41,59,0)');
  ctx.fillStyle = sideL;
  ctx.fillRect(0, 0, 32, h);

  const sideR = ctx.createLinearGradient(w - 32, 0, w, 0);
  sideR.addColorStop(0, 'rgba(30,41,59,0)');
  sideR.addColorStop(1, 'rgba(30,41,59,0.34)');
  ctx.fillStyle = sideR;
  ctx.fillRect(w - 32, 0, 32, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** 削角單塊預應力混凝土枕木（兩側軌座加厚、中央略收腰，細節遠超方塊） */
function buildContouredSleeperGeometry(
  width: number,
  height: number,
  thickness: number
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const h = height;
  const waistH = h * 0.78;
  const shoulderX = hw * 0.42;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, h * 0.65);
  shape.lineTo(hw * 0.94, h);
  shape.lineTo(shoulderX, h);
  shape.lineTo(shoulderX * 0.78, waistH);
  shape.lineTo(-shoulderX * 0.78, waistH);
  shape.lineTo(-shoulderX, h);
  shape.lineTo(-hw * 0.94, h);
  shape.lineTo(-hw, h * 0.65);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.007,
    bevelSegments: 1,
    curveSegments: 1,
  });
  // 精準對齊 bevelSize，使軌座頂面嚴格貼合鋼軌底腳（零懸浮、零下陷）
  geo.translate(0, -h * 0.5 - 0.007, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** 計算跨層設施於上層樓板的開孔投影矩形（四邊外擴 0.35m 安全餘量，§2.4） */
interface FloorCutoutSpec {
  id: string;
  x: number;
  z: number;
  rotation: number;
  halfLen: number;
  halfWid: number;
}

function getFloorCutouts(
  layout: FreeformStationLayout,
  fid: StationFloorId
): FloorCutoutSpec[] {
  const nextFloor: StationFloorId | null =
    fid === 'B1' ? 'B2' : fid === 'B2' && layout.hasB3 ? 'B3' : null;
  if (!nextFloor) return [];
  const margin = STATION_CONSTANTS.CUTOUT_MARGIN;
  const cutouts: FloorCutoutSpec[] = [];
  for (const fx of layout.fixtures) {
    if (fx.floor !== fid || fx.connectsDown === false) continue;
    if (fx.kind === 'escalator') {
      cutouts.push({
        id: fx.id,
        x: fx.x,
        z: fx.z,
        rotation: fx.rotation,
        halfLen: 5.4 + margin,
        halfWid: 1.05 + margin,
      });
    } else if (fx.kind === 'stairs') {
      cutouts.push({
        id: fx.id,
        x: fx.x,
        z: fx.z,
        rotation: fx.rotation,
        halfLen: 4.9 + margin,
        halfWid: 1.2 + margin,
      });
    } else if (fx.kind === 'elevator') {
      cutouts.push({
        id: fx.id,
        x: fx.x,
        z: fx.z,
        rotation: fx.rotation,
        halfLen: 1.38 + margin,
        halfWid: 1.38 + margin,
      });
    }
  }
  return cutouts;
}

function getCutoutCorners(c: FloorCutoutSpec): StationVec2[] {
  const rad = (c.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const locals = [
    { lx: -c.halfLen, lz: -c.halfWid },
    { lx: c.halfLen, lz: -c.halfWid },
    { lx: c.halfLen, lz: c.halfWid },
    { lx: -c.halfLen, lz: c.halfWid },
  ];
  return locals.map(({ lx, lz }) => ({
    x: c.x + lx * cos - lz * sin,
    z: c.z + lx * sin + lz * cos,
  }));
}

interface AxisRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function getCutoutAabb(c: FloorCutoutSpec): AxisRect {
  const corners = getCutoutCorners(c);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const pt of corners) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
  }
  return { minX, maxX, minZ, maxZ };
}

/** 將單一矩形挖除後拆解為周圍最多 4 塊非重疊實心矩形（避免 paid 樓板蓋住扶梯井道） */
function subtractRectFromRects(rects: AxisRect[], cut: AxisRect): AxisRect[] {
  const next: AxisRect[] = [];
  const eps = 0.05;
  for (const r of rects) {
    if (cut.maxX <= r.minX + eps || cut.minX >= r.maxX - eps || cut.maxZ <= r.minZ + eps || cut.minZ >= r.maxZ - eps) {
      next.push(r);
      continue;
    }
    if (cut.minZ > r.minZ + eps) {
      next.push({ minX: r.minX, maxX: r.maxX, minZ: r.minZ, maxZ: cut.minZ });
    }
    if (cut.maxZ < r.maxZ - eps) {
      next.push({ minX: r.minX, maxX: r.maxX, minZ: cut.maxZ, maxZ: r.maxZ });
    }
    const midMinZ = Math.max(r.minZ, cut.minZ);
    const midMaxZ = Math.min(r.maxZ, cut.maxZ);
    if (midMaxZ - midMinZ > eps) {
      if (cut.minX > r.minX + eps) {
        next.push({ minX: r.minX, maxX: cut.minX, minZ: midMinZ, maxZ: midMaxZ });
      }
      if (cut.maxX < r.maxX - eps) {
        next.push({ minX: cut.maxX, maxX: r.maxX, minZ: midMinZ, maxZ: midMaxZ });
      }
    }
  }
  return next;
}

/** 將 4 點近似矩形樓板依跨層井道拆解成實心子矩形（用於 paid 層與邊界重疊開孔） */
function splitSlabRectAroundCutouts(slab: FreeformSlab, cutouts: FloorCutoutSpec[]): AxisRect[] | null {
  if (slab.points.length !== 4 || cutouts.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of slab.points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  // 僅對軸對齊近似矩形啟用 4 塊切分
  const isAxisAligned = slab.points.every(
    (p) => (Math.abs(p.x - minX) < 0.08 || Math.abs(p.x - maxX) < 0.08) &&
           (Math.abs(p.z - minZ) < 0.08 || Math.abs(p.z - maxZ) < 0.08)
  );
  if (!isAxisAligned) return null;

  let rects: AxisRect[] = [{ minX, maxX, minZ, maxZ }];
  for (const c of cutouts) {
    rects = subtractRectFromRects(rects, getCutoutAabb(c));
    if (rects.length === 0) break;
  }
  return rects;
}

/** 合併彼此重疊的井道 AABB，避免同一塊樓板的 Shape.holes 產生交叉邊導致 earcut 失敗 */
function mergeOverlappingHoleRects(cutouts: FloorCutoutSpec[]): AxisRect[] {
  const boxes = cutouts.map(getCutoutAabb);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.minX <= b.maxX + 0.06 && a.maxX >= b.minX - 0.06 && a.minZ <= b.maxZ + 0.06 && a.maxZ >= b.minZ - 0.06) {
          boxes[i] = {
            minX: Math.min(a.minX, b.minX),
            maxX: Math.max(a.maxX, b.maxX),
            minZ: Math.min(a.minZ, b.minZ),
            maxZ: Math.max(a.maxZ, b.maxZ),
          };
          boxes.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }
  return boxes;
}

/**
 * 支援單點 filletRadius、全域 cornerRadius、二次貝茲曲線邊緣與自動樓板開孔（THREE.Shape.holes）的多邊形輪廓。
 */
export function buildSlabShape(
  slab: FreeformSlab,
  cutouts?: FloorCutoutSpec[]
): THREE.Shape | null {
  const pts = slab.points;
  if (pts.length < 3) return null;

  const shape = new THREE.Shape();
  const n = pts.length;

  // 曲線平滑邊緣模式：中點連線 + 二次貝茲轉角
  if (slab.curvedEdges) {
    const startX = (pts[n - 1].x + pts[0].x) * 0.5;
    const startY = -(pts[n - 1].z + pts[0].z) * 0.5;
    shape.moveTo(startX, startY);
    for (let i = 0; i < n; i += 1) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const midX = (curr.x + next.x) * 0.5;
      const midY = -(curr.z + next.z) * 0.5;
      shape.quadraticCurveTo(curr.x, -curr.z, midX, midY);
    }
    shape.closePath();
  } else {
    const defaultRadius = Math.max(0, slab.cornerRadius ?? 0);
    const hasAnyFillet =
      defaultRadius > 0.05 || pts.some((p) => (p.filletRadius ?? 0) > 0.05);
    if (hasAnyFillet) {
      for (let i = 0; i < n; i += 1) {
        const prev = pts[(i - 1 + n) % n];
        const curr = pts[i];
        const next = pts[(i + 1) % n];
        const radius = Math.max(0, curr.filletRadius ?? defaultRadius);

        const v1x = prev.x - curr.x;
        const v1z = prev.z - curr.z;
        const v2x = next.x - curr.x;
        const v2z = next.z - curr.z;
        const l1 = Math.hypot(v1x, v1z);
        const l2 = Math.hypot(v2x, v2z);
        const r = Math.min(radius, l1 * 0.42, l2 * 0.42);

        if (r <= 0.02) {
          if (i === 0) shape.moveTo(curr.x, -curr.z);
          else shape.lineTo(curr.x, -curr.z);
        } else {
          const p1x = curr.x + (v1x / Math.max(l1, 1e-6)) * r;
          const p1y = -(curr.z + (v1z / Math.max(l1, 1e-6)) * r);
          const p2x = curr.x + (v2x / Math.max(l2, 1e-6)) * r;
          const p2y = -(curr.z + (v2z / Math.max(l2, 1e-6)) * r);
          if (i === 0) shape.moveTo(p1x, p1y);
          else shape.lineTo(p1x, p1y);
          shape.quadraticCurveTo(curr.x, -curr.z, p2x, p2y);
        }
      }
      shape.closePath();
    } else {
      shape.moveTo(pts[0].x, -pts[0].z);
      for (let i = 1; i < n; i += 1) shape.lineTo(pts[i].x, -pts[i].z);
      shape.closePath();
    }
  }

  // §2.4 自動樓板開孔（Void / Holes）：將位於本樓板內的跨層扶梯／樓梯／垂梯轉為與外框相反繞向的 Path 孔洞
  // 先檢查哪些井道與樓板重疊，並把彼此重疊的井道合併避免交叉邊導致三角化失效
  if (cutouts && cutouts.length > 0) {
    const outerIsCW = THREE.ShapeUtils.isClockWise(
      pts.map((p) => new THREE.Vector2(p.x, -p.z))
    );
    const intersecting = cutouts.filter((c) => {
      if (pointInPolygon(c.x, c.z, pts)) return true;
      return getCutoutCorners(c).some((pt) => pointInPolygon(pt.x, pt.z, pts));
    });

    const pushHolePoly = (polyXZ: StationVec2[]) => {
      if (polyXZ.length < 3) return;
      const holePts2 = polyXZ.map((pt) => new THREE.Vector2(pt.x, -pt.z));
      const holeIsCW = THREE.ShapeUtils.isClockWise(holePts2);
      const ordered = holeIsCW === outerIsCW ? [...holePts2].reverse() : holePts2;
      const hole = new THREE.Path();
      hole.moveTo(ordered[0].x, ordered[0].y);
      for (let i = 1; i < ordered.length; i += 1) hole.lineTo(ordered[i].x, ordered[i].y);
      hole.closePath();
      shape.holes.push(hole);
    };

    const fullInside: FloorCutoutSpec[] = [];
    const partialCutouts: FloorCutoutSpec[] = [];
    for (const c of intersecting) {
      const corners = getCutoutCorners(c);
      if (corners.every((pt) => pointInPolygon(pt.x, pt.z, pts))) {
        fullInside.push(c);
      } else {
        partialCutouts.push(c);
      }
    }

    // 檢查完整在樓板內的井道是否有相互重疊，有重疊則合併為單一無交叉孔洞
    let hasOverlap = false;
    const boxes = fullInside.map(getCutoutAabb);
    for (let i = 0; i < boxes.length && !hasOverlap; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.minX <= b.maxX + 0.06 && a.maxX >= b.minX - 0.06 && a.minZ <= b.maxZ + 0.06 && a.maxZ >= b.minZ - 0.06) {
          hasOverlap = true;
          break;
        }
      }
    }

    if (hasOverlap || partialCutouts.length > 0) {
      // 對有重疊或貼邊的井道：合併 AABB 後往外框內側微縮，確保孔洞嚴格位於樓板內且不蓋住電扶梯
      let sMinX = Infinity;
      let sMaxX = -Infinity;
      let sMinZ = Infinity;
      let sMaxZ = -Infinity;
      for (const p of pts) {
        if (p.x < sMinX) sMinX = p.x;
        if (p.x > sMaxX) sMaxX = p.x;
        if (p.z < sMinZ) sMinZ = p.z;
        if (p.z > sMaxZ) sMaxZ = p.z;
      }
      const mergedBoxes = mergeOverlappingHoleRects(intersecting);
      const inset = 0.14;
      for (const b of mergedBoxes) {
        const cx0 = Math.max(b.minX, sMinX + inset);
        const cx1 = Math.min(b.maxX, sMaxX - inset);
        const cz0 = Math.max(b.minZ, sMinZ + inset);
        const cz1 = Math.min(b.maxZ, sMaxZ - inset);
        if (cx1 - cx0 < 0.4 || cz1 - cz0 < 0.4) continue;
        const rectPoly: StationVec2[] = [
          { x: cx0, z: cz0 },
          { x: cx1, z: cz0 },
          { x: cx1, z: cz1 },
          { x: cx0, z: cz1 },
        ];
        if (rectPoly.every((pt) => pointInPolygon(pt.x, pt.z, pts))) {
          pushHolePoly(rectPoly);
        } else {
          // 非矩形斜邊樓板：逐點向中心內縮 10% 直到嚴格落在樓板內
          const mx = (cx0 + cx1) * 0.5;
          const mz = (cz0 + cz1) * 0.5;
          for (const k of [0.85, 0.72, 0.58]) {
            const shrunk = rectPoly.map((pt) => ({
              x: mx + (pt.x - mx) * k,
              z: mz + (pt.z - mz) * k,
            }));
            if (shrunk.every((pt) => pointInPolygon(pt.x, pt.z, pts))) {
              pushHolePoly(shrunk);
              break;
            }
          }
        }
      }
    } else {
      for (const c of fullInside) {
        pushHolePoly(getCutoutCorners(c));
      }
    }
  }

  return shape;
}

/** §3.3 真實止衝擋（Buffer Stop）：紅白警示橫樑、鋼構 A 型支架與緩衝彈簧 */
function buildBufferStopGroup(
  point: THREE.Vector3,
  tangentOutward: THREE.Vector3,
  darkMetalMat: THREE.Material,
  stainlessMat: THREE.Material,
  extraDisposables: Array<{ dispose: () => void }>
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(point.x, -TRACK_DROP_M + STATION_CONSTANTS.OFFSET_RAIL_BOTTOM, point.z);
  g.rotation.y = Math.atan2(tangentOutward.x, tangentOutward.z);

  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.48, metalness: 0.15 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55, metalness: 0.05 });
  extraDisposables.push(redMat, whiteMat);

  // 左右 A 型鋼構斜撐
  for (const sx of [-RAIL_GAUGE_M * 0.5, RAIL_GAUGE_M * 0.5]) {
    const legF = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.14), darkMetalMat);
    legF.position.set(sx, 0.62, 0.35);
    legF.rotation.x = 0.42;
    g.add(legF);
    const legB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.4, 0.14), darkMetalMat);
    legB.position.set(sx, 0.62, 1.05);
    legB.rotation.x = -0.35;
    g.add(legB);
  }
  // 紅白警示橫樑
  for (let i = 0; i < 5; i += 1) {
    const seg = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.34, 0.18),
      i % 2 === 0 ? redMat : whiteMat
    );
    seg.position.set(-0.92 + i * 0.46, 1.02, 0.08);
    g.add(seg);
  }
  // 雙緩衝彈簧圓盤
  for (const sx of [-0.68, 0.68]) {
    const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.32, 12), stainlessMat);
    spring.rotation.x = Math.PI / 2;
    spring.position.set(sx, 1.02, -0.14);
    g.add(spring);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 12), darkMetalMat);
    pad.rotation.x = Math.PI / 2;
    pad.position.set(sx, 1.02, -0.3);
    g.add(pad);
  }
  // 頂部紅色尾燈
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.12), redMat);
  lamp.position.set(0, 1.32, 0.12);
  g.add(lamp);

  return g;
}

/**
 * 單一中心線 Curve3 等距取樣帶狀幾何產生器（支援可選的豎曲線縱坡偏移 profileOffsetY）。
 */
function buildCurveStripGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  width: number,
  thickness: number,
  offsetX: number,
  yTop: number,
  segments: number,
  profileOffsetY?: (t: number) => number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const half = width * 0.5;
  const totalLen = Math.max(0.1, curve.getLength());

  let lastRightX = 0;
  let lastRightZ = 1;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const dy = profileOffsetY ? profileOffsetY(t) : 0;
    const curYTop = yTop + dy;
    const curYBot = curYTop - thickness;
    const tan = curve.getTangentAt(t);
    const tLen = Math.hypot(tan.x, tan.z);
    if (tLen > 1e-5) {
      lastRightX = -tan.z / tLen;
      lastRightZ = tan.x / tLen;
    }

    const cx = p.x + lastRightX * offsetX;
    const cz = p.z + lastRightZ * offsetX;

    const lx = cx - lastRightX * half;
    const lz = cz - lastRightZ * half;
    const rx = cx + lastRightX * half;
    const rz = cz + lastRightZ * half;

    positions.push(lx, curYTop, lz, rx, curYTop, rz, lx, curYBot, lz, rx, curYBot, rz);
    const v = (t * totalLen) / 2.5;
    uvs.push(0, v, 1, v, 0, v, 1, v);

    if (i < segments) {
      const b = i * 4;
      const n = (i + 1) * 4;
      indices.push(b, b + 1, n, b + 1, n + 1, n);
      indices.push(b + 2, b, n + 2, b, n, n + 2);
      indices.push(b + 1, b + 3, n + 1, b + 3, n + 3, n + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 沿中心線掃掠任意 2D 截面 [offsetRight, yRel] 的閉合擠出幾何（支援硬邊分法線與平滑縱向法線，徹底消除曲面斜向陰影接縫）。
 */
function buildProfileSweepGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  profile: ReadonlyArray<readonly [number, number]>,
  offsetX: number,
  yOrigin: number,
  segments: number,
  profileOffsetY?: (t: number) => number,
  uvRepeatLength = 2.5,
  capEnds = true,
  splitHardAngles = true
): THREE.BufferGeometry {
  const m = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const totalLen = Math.max(0.1, curve.getLength());

  // 計算截面弧長比例作為 U 座標
  const uCoords: number[] = [0];
  let perim = 0;
  for (let k = 1; k < m; k += 1) {
    perim += Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]);
    uCoords.push(perim);
  }
  const safePerim = Math.max(perim, 1e-4);

  // 預先取樣中心線座標與橫向向量，確保頂底端面與側面法線一致且高效
  const frames: Array<{ px: number; pz: number; rx: number; rz: number; dy: number; v: number }> = [];
  let lastRightX = 0;
  let lastRightZ = 1;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const dy = profileOffsetY ? profileOffsetY(t) : 0;
    const tan = curve.getTangentAt(t);
    const tLen = Math.hypot(tan.x, tan.z);
    if (tLen > 1e-5) {
      lastRightX = -tan.z / tLen;
      lastRightZ = tan.x / tLen;
    }
    frames.push({
      px: p.x,
      pz: p.z,
      rx: lastRightX,
      rz: lastRightZ,
      dy,
      v: (t * totalLen) / uvRepeatLength,
    });
  }

  if (splitHardAngles && m >= 2) {
    // 依每條截面折邊獨立發射頂點帶：橫向稜角銳利乾淨，縱向曲線維持平滑法線
    const edgeCount = m - 1;
    for (let k = 0; k < edgeCount; k += 1) {
      const pA = profile[k];
      const pB = profile[k + 1];
      const uA = uCoords[k] / safePerim;
      const uB = uCoords[k + 1] / safePerim;
      const latA = offsetX + pA[0];
      const latB = offsetX + pB[0];
      const baseStripIdx = positions.length / 3;

      for (let i = 0; i <= segments; i += 1) {
        const f = frames[i];
        positions.push(
          f.px + f.rx * latA,
          yOrigin + f.dy + pA[1],
          f.pz + f.rz * latA,
          f.px + f.rx * latB,
          yOrigin + f.dy + pB[1],
          f.pz + f.rz * latB
        );
        uvs.push(uA, f.v, uB, f.v);

        if (i < segments) {
          const a = baseStripIdx + i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, b, c, b, d, c);
        }
      }
    }
  } else {
    for (let i = 0; i <= segments; i += 1) {
      const f = frames[i];
      for (let k = 0; k < m; k += 1) {
        const lateral = offsetX + profile[k][0];
        positions.push(
          f.px + f.rx * lateral,
          yOrigin + f.dy + profile[k][1],
          f.pz + f.rz * lateral
        );
        uvs.push(uCoords[k] / safePerim, f.v);
      }
      if (i < segments) {
        const rowA = i * m;
        const rowB = (i + 1) * m;
        for (let k = 0; k < m - 1; k += 1) {
          const a = rowA + k;
          const b = rowA + k + 1;
          const c = rowB + k;
          const d = rowB + k + 1;
          indices.push(a, b, c, b, d, c);
        }
      }
    }
  }

  // 端頭封口（避免開放軌道端頭出現空心穿透感）
  if (capEnds && m >= 3) {
    const addCap = (frameIdx: number, reverse: boolean) => {
      const baseIdx = positions.length / 3;
      const f = frames[frameIdx];
      const shape2: THREE.Vector2[] = [];
      for (let k = 0; k < m - 1; k += 1) {
        const px = profile[k][0];
        const py = profile[k][1];
        positions.push(
          f.px + f.rx * (offsetX + px),
          yOrigin + f.dy + py,
          f.pz + f.rz * (offsetX + px)
        );
        uvs.push(0.5, 0.5);
        shape2.push(new THREE.Vector2(px, py));
      }
      const tris = THREE.ShapeUtils.triangulateShape(shape2, []);
      for (const [i0, i1, i2] of tris) {
        if (reverse) indices.push(baseIdx + i0, baseIdx + i1, baseIdx + i2);
        else indices.push(baseIdx + i0, baseIdx + i2, baseIdx + i1);
      }
    };
    addCap(0, true);
    addCap(segments, false);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 梯形倒角道床截面（底寬 3.52m、肩寬 3.12m、頂面平整 [-1.46, 1.46]、高 0.28m） */
const TRACK_BED_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-1.76, -0.26],
  [-1.56, -0.02],
  [-1.46, 0.02],
  [1.46, 0.02],
  [1.56, -0.02],
  [1.76, -0.26],
  [-1.76, -0.26],
];

/** 倒角混凝土護坎截面（底寬 0.14m、頂寬 0.10m、高 0.18m，實心收邊不穿模） */
const CURB_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-0.07, -0.18],
  [-0.06, -0.02],
  [-0.045, 0.0],
  [0.045, 0.0],
  [0.06, -0.02],
  [0.07, -0.18],
  [-0.07, -0.18],
];

/** Vignoles 60kg 標準工字鋼軌截面（底腳 0.14m、軌腰 0.036m、圓弧軌頭 0.074m，總高 0.15m） */
const RAIL_VIGNOLES_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-0.072, 0.0],
  [-0.072, 0.022],
  [-0.02, 0.038],
  [-0.017, 0.098],
  [-0.038, 0.112],
  [-0.038, 0.136],
  [-0.031, 0.145],
  [-0.016, 0.15],
  [0.016, 0.15],
  [0.031, 0.145],
  [0.038, 0.136],
  [0.038, 0.112],
  [0.017, 0.098],
  [0.02, 0.038],
  [0.072, 0.022],
  [0.072, 0.0],
  [-0.072, 0.0],
];

/**
 * 2.5D 階梯等高層／連續山地地形層（含 CAD 等高邊線、明挖基坑邊線與剖面挖空防遮擋）。
 * 獨立於 stationGroup 之外掛載，避免擋住 B1/B2/B3 Raycasting 選取。
 */
export function buildTerrainGroup(layout: FreeformStationLayout): THREE.Group | null {
  const cfg = getTerrainConfig(layout);
  if (!cfg.enabled || cfg.displayMode === 'off' || cfg.amplitude <= 0.01) {
    return null;
  }

  const group = new THREE.Group();
  group.name = 'terrainGroup';
  const origin = getStationOrigin(layout);
  const bounds = computeStationFootprintBounds(layout, 4.5);
  const isGhost = cfg.displayMode === 'ghost';
  const style = cfg.style ?? 'terraced';

  const colValley = new THREE.Color('#cbd8cf');
  const colMid = new THREE.Color('#dbe2d6');
  const colRidge = new THREE.Color('#d2d5d0');
  const colRock = new THREE.Color('#bcc4cc');
  const colSteep = new THREE.Color('#a4aeb8');
  const tmpCol = new THREE.Color();

  // 預設：2.5D 階梯／擠出等高層沙盤模型（建築模型與 CAD 剖面感）
  if (style === 'terraced') {
    const size = 240;
    const cellSize = 6;
    const cols = Math.round(size / cellSize);
    const halfCols = cols * 0.5;
    const heights = new Float32Array(cols * cols);
    const cutMask = new Uint8Array(cols * cols);
    let minH = Infinity;
    let visibleCount = 0;

    const rad = (origin.yaw * Math.PI) / 180;
    const cosY = Math.cos(rad);
    const sinY = Math.sin(rad);

    for (let iz = 0; iz < cols; iz += 1) {
      for (let ix = 0; ix < cols; ix += 1) {
        const idx = iz * cols + ix;
        const wx = origin.x + (ix + 0.5 - halfCols) * cellSize;
        const wz = origin.z + (iz + 0.5 - halfCols) * cellSize;
        const h = sampleTerracedHeight(wx, wz, cfg);
        heights[idx] = h;
        if (h < minH) minH = h;

        if (cfg.displayMode === 'cutaway') {
          const dx = wx - origin.x;
          const dz = wz - origin.z;
          const lx = dx * cosY + dz * sinY;
          const lz = -dx * sinY + dz * cosY;
          if (signedDistanceToStationBox(lx, lz, bounds) < 0) {
            cutMask[idx] = 1;
            continue;
          }
        }
        visibleCount += 1;
      }
    }

    const baseY = Math.min(-22, minH - 6);
    if (visibleCount > 0) {
      const prismGeo = new THREE.BoxGeometry(cellSize + 0.02, 1, cellSize + 0.02);
      const terraceMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
        transparent: isGhost,
        opacity: isGhost ? 0.28 : 1,
        depthWrite: !isGhost,
      });

      const inst = new THREE.InstancedMesh(prismGeo, terraceMat, visibleCount);
      const dummy = new THREE.Object3D();
      let ptr = 0;

      const edgePositions: number[] = [];
      const cutEdgePositions: number[] = [];

      for (let iz = 0; iz < cols; iz += 1) {
        for (let ix = 0; ix < cols; ix += 1) {
          const idx = iz * cols + ix;
          if (cutMask[idx]) continue;

          const wx = origin.x + (ix + 0.5 - halfCols) * cellSize;
          const wz = origin.z + (iz + 0.5 - halfCols) * cellSize;
          const h = heights[idx];
          const colH = Math.max(0.4, h - baseY);

          dummy.position.set(wx, baseY + colH * 0.5, wz);
          dummy.scale.set(1, colH, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(ptr, dummy.matrix);

          // 溫潤建築沙盤分層設色（低谷灰綠 → 中坡暖灰綠 → 山脊石灰 → 高處岩灰）
          if (h < -3) {
            const t = THREE.MathUtils.clamp((h + 18) / 15, 0, 1);
            tmpCol.lerpColors(colValley, colMid, t);
          } else if (h < 7) {
            const t = THREE.MathUtils.clamp((h + 3) / 10, 0, 1);
            tmpCol.lerpColors(colMid, colRidge, t);
          } else {
            const t = THREE.MathUtils.clamp((h - 7) / 14, 0, 1);
            tmpCol.lerpColors(colRidge, colRock, t);
          }
          inst.setColorAt(ptr, tmpCol);
          ptr += 1;

          const half = cellSize * 0.5;
          // 右鄰邊 CAD 等高線／開挖剖面線
          if (ix + 1 < cols) {
            const nIdx = idx + 1;
            const nH = heights[nIdx];
            if (cutMask[nIdx]) {
              const ey = h + 0.05;
              cutEdgePositions.push(wx + half, ey, wz - half, wx + half, ey, wz + half);
            } else if (Math.abs(nH - h) > 0.05) {
              const ey = Math.max(h, nH) + 0.04;
              edgePositions.push(wx + half, ey, wz - half, wx + half, ey, wz + half);
            }
          }
          if (ix > 0 && cutMask[idx - 1]) {
            const ey = h + 0.05;
            cutEdgePositions.push(wx - half, ey, wz - half, wx - half, ey, wz + half);
          }
          // 下鄰邊 CAD 等高線／開挖剖面線
          if (iz + 1 < cols) {
            const nIdx = idx + cols;
            const nH = heights[nIdx];
            if (cutMask[nIdx]) {
              const ey = h + 0.05;
              cutEdgePositions.push(wx - half, ey, wz + half, wx + half, ey, wz + half);
            } else if (Math.abs(nH - h) > 0.05) {
              const ey = Math.max(h, nH) + 0.04;
              edgePositions.push(wx - half, ey, wz + half, wx + half, ey, wz + half);
            }
          }
          if (iz > 0 && cutMask[idx - cols]) {
            const ey = h + 0.05;
            cutEdgePositions.push(wx - half, ey, wz - half, wx + half, ey, wz - half);
          }
        }
      }

      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.receiveShadow = !isGhost;
      inst.castShadow = false;
      inst.userData.nonPickable = true;
      inst.name = 'terrain-terraced-mesh';
      group.add(inst);

      if (edgePositions.length > 0) {
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
        const lineMat = new THREE.LineBasicMaterial({
          color: 0x5f6b76,
          transparent: true,
          opacity: isGhost ? 0.22 : 0.45,
          depthWrite: false,
        });
        const lines = new THREE.LineSegments(lineGeo, lineMat);
        lines.userData.nonPickable = true;
        group.add(lines);
      }

      if (cutEdgePositions.length > 0) {
        const cutGeo = new THREE.BufferGeometry();
        cutGeo.setAttribute('position', new THREE.Float32BufferAttribute(cutEdgePositions, 3));
        const cutMat = new THREE.LineBasicMaterial({
          color: 0x1e293b,
          transparent: true,
          opacity: isGhost ? 0.35 : 0.82,
          depthWrite: false,
        });
        const cutLines = new THREE.LineSegments(cutGeo, cutMat);
        cutLines.userData.nonPickable = true;
        group.add(cutLines);
      }
    }

    // 明挖基坑 CAD 邊線框（cutaway 模式下標示車站與山體咬合邊界）
    if (cfg.displayMode === 'cutaway') {
      const pitPts = [
        new THREE.Vector3(bounds.minX, 0.08, bounds.minZ),
        new THREE.Vector3(bounds.maxX, 0.08, bounds.minZ),
        new THREE.Vector3(bounds.maxX, 0.08, bounds.maxZ),
        new THREE.Vector3(bounds.minX, 0.08, bounds.maxZ),
        new THREE.Vector3(bounds.minX, 0.08, bounds.minZ),
      ];
      const pitGeo = new THREE.BufferGeometry().setFromPoints(pitPts);
      const pitLine = new THREE.Line(
        pitGeo,
        new THREE.LineDashedMaterial({
          color: 0x334155,
          dashSize: 1.8,
          gapSize: 1.0,
          transparent: true,
          opacity: 0.78,
        })
      );
      pitLine.computeLineDistances();
      pitLine.position.set(origin.x, origin.y, origin.z);
      pitLine.rotation.y = (-origin.yaw * Math.PI) / 180;
      pitLine.userData.nonPickable = true;
      group.add(pitLine);
    }

    return group;
  }

  // 次選：連續平滑坡面 + 等高線著色器
  const size = 280;
  const segs = 88;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  geo.translate(origin.x, 0, origin.z);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const vertexCount = posAttr.count;
  const colors = new Float32Array(vertexCount * 3);
  const insideMask = new Uint8Array(vertexCount);

  // 世界空間高度取樣 + 剖面挖空遮罩
  for (let i = 0; i < vertexCount; i += 1) {
    const wx = posAttr.getX(i);
    const wz = posAttr.getZ(i);
    const y = sampleTerrainHeight(wx, wz, cfg);
    posAttr.setY(i, y);

    if (cfg.displayMode === 'cutaway') {
      const dx = wx - origin.x;
      const dz = wz - origin.z;
      const rad = (origin.yaw * Math.PI) / 180;
      const lx = dx * Math.cos(rad) + dz * Math.sin(rad);
      const lz = -dx * Math.sin(rad) + dz * Math.cos(rad);
      if (signedDistanceToStationBox(lx, lz, bounds) < 0) {
        insideMask[i] = 1;
      }
    }
  }
  geo.computeVertexNormals();

  // 依據海拔與坡度給予柔和建築沙盤配色
  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < vertexCount; i += 1) {
    const y = posAttr.getY(i);
    const ny = normAttr.getY(i);
    if (y < -3) {
      const t = THREE.MathUtils.clamp((y + 18) / 15, 0, 1);
      tmpCol.lerpColors(colValley, colMid, t);
    } else if (y < 7) {
      const t = THREE.MathUtils.clamp((y + 3) / 10, 0, 1);
      tmpCol.lerpColors(colMid, colRidge, t);
    } else {
      const t = THREE.MathUtils.clamp((y - 7) / 14, 0, 1);
      tmpCol.lerpColors(colRidge, colRock, t);
    }
    const steep = THREE.MathUtils.clamp((0.88 - ny) / 0.25, 0, 1);
    tmpCol.lerp(colSteep, steep * 0.65);
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // cutaway 模式剔除覆蓋在車站開挖區上方的三角形，確保 B1/B2/B3 清晰可見
  if (cfg.displayMode === 'cutaway' && geo.index) {
    const src = geo.index.array;
    const filtered: number[] = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i];
      const b = src[i + 1];
      const c = src[i + 2];
      if (insideMask[a] && insideMask[b] && insideMask[c]) continue;
      filtered.push(a, b, c);
    }
    geo.setIndex(filtered);
  }

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
    transparent: isGhost,
    opacity: isGhost ? 0.3 : 1,
    depthWrite: !isGhost,
  });

  // 注入等高線著色器（每 2m 細線、每 10m 粗線，保留完整 PBR 柔光陰影與霧氣）
  terrainMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vTerrainElev;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTerrainElev = (modelMatrix * vec4(transformed, 1.0)).y;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTerrainElev;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fw = max(fwidth(vTerrainElev), 0.02);
        float cMinor = 1.0 - smoothstep(0.0, fw * 1.35, abs(fract(vTerrainElev / 2.0 + 0.5) - 0.5) * 2.0);
        float cMajor = 1.0 - smoothstep(0.0, fw * 1.85, abs(fract(vTerrainElev / 10.0 + 0.5) - 0.5) * 10.0);
        float contourMask = max(cMinor * 0.16, cMajor * 0.34);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.38, 0.42), contourMask);`
      );
  };
  terrainMat.customProgramCacheKey = () => `mf-terrain-contour-${isGhost ? 'ghost' : 'solid'}`;

  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.receiveShadow = !isGhost;
  mesh.castShadow = false;
  mesh.userData.nonPickable = true;
  mesh.name = 'terrain-mesh';
  group.add(mesh);

  return group;
}

function distToPointSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return Math.hypot(px - ax, pz - az);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - bx, pz - bz);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function tagEntity(obj: THREE.Object3D, id: string, entityType: string, floor: StationFloorId) {
  obj.traverse((child) => {
    child.userData.entityId = id;
    child.userData.entityType = entityType;
    child.userData.floor = floor;
  });
}

export function disposeObjectTree(root: THREE.Object3D): void {
  const disposed = new Set<unknown>();
  const safeDispose = (item: { dispose?: () => void } | null | undefined) => {
    if (!item || typeof item.dispose !== 'function' || disposed.has(item)) return;
    disposed.add(item);
    try {
      item.dispose();
    } catch {
      // ignore already-released GPU handles
    }
  };

  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.geometry) safeDispose(m.geometry);
    if (m.material) {
      const arr = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of arr) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) safeDispose(std.map);
        safeDispose(mat);
      }
    }
  });

  const extras = root.userData.extraDisposables as
    | Array<{ dispose: () => void }>
    | undefined;
  if (extras) {
    extras.forEach((d) => safeDispose(d));
    root.userData.extraDisposables = [];
  }
}

interface SharedStationTextures {
  concourseTex: THREE.CanvasTexture;
  paidTex: THREE.CanvasTexture;
  platformTex: THREE.CanvasTexture;
  tactileTex: THREE.CanvasTexture;
  tactileGrayTex: THREE.CanvasTexture;
  warningStripeTex: THREE.CanvasTexture;
  slabTrackTex: THREE.CanvasTexture;
  ballastTrackTex: THREE.CanvasTexture;
}
const sharedTextureCache = new Map<number, SharedStationTextures>();

function getSharedStationTextures(maxAniso: number): SharedStationTextures {
  const key = Math.max(1, Math.min(8, Math.round(maxAniso)));
  const cached = sharedTextureCache.get(key);
  if (cached) return cached;
  const bundle: SharedStationTextures = {
    concourseTex: createTerrazzoTexture(
      '#eee8dc',
      '#d9d0c0',
      'rgba(148,136,118,0.14)',
      'rgba(255,255,255,0.28)',
      key
    ),
    paidTex: createTerrazzoTexture(
      '#dfe7ef',
      '#c6d2de',
      'rgba(100,116,139,0.12)',
      'rgba(255,255,255,0.32)',
      key
    ),
    platformTex: createTerrazzoTexture(
      '#e3e6eb',
      '#cdd2da',
      'rgba(100,116,139,0.12)',
      'rgba(255,255,255,0.24)',
      key
    ),
    tactileTex: createTactileTexture(key),
    tactileGrayTex: createTactileGrayTexture(key),
    warningStripeTex: createWarningStripeTexture(key),
    slabTrackTex: createSlabTrackTexture(key),
    ballastTrackTex: createBallastTrackTexture(key),
  };
  sharedTextureCache.set(key, bundle);
  return bundle;
}

/**
 * 單一 stationGroup 架構（§1.1 樹狀規範）：
 * floorsGroup / tracksGroup / verticalCoresGroup / entrancesGroup / equipmentGroup / cadOverlayGroup
 * 所有站內物件統一歸屬於 stationGroup 並套用 stationOrigin 變換。
 */
export function buildFreeformStationGroup(options: BuildStationOptions): THREE.Group {
  const { layout, floorStates, servingLines, selectedId, maxAniso } = options;
  const stationGroup = new THREE.Group();
  stationGroup.name = 'stationGroup';

  const origin = getStationOrigin(layout);
  stationGroup.position.set(origin.x, origin.y, origin.z);
  stationGroup.rotation.y = (-origin.yaw * Math.PI) / 180;

  // §1.1 明確建立六大具名子群組
  const floorsGroup = new THREE.Group();
  floorsGroup.name = 'floorsGroup';
  const tracksGroup = new THREE.Group();
  tracksGroup.name = 'tracksGroup';
  const verticalCoresGroup = new THREE.Group();
  verticalCoresGroup.name = 'verticalCoresGroup';
  const entrancesGroup = new THREE.Group();
  entrancesGroup.name = 'entrancesGroup';
  const equipmentGroup = new THREE.Group();
  equipmentGroup.name = 'equipmentGroup';
  const cadOverlayGroup = new THREE.Group();
  cadOverlayGroup.name = 'cadOverlayGroup';

  stationGroup.add(
    floorsGroup,
    tracksGroup,
    verticalCoresGroup,
    entrancesGroup,
    equipmentGroup,
    cadOverlayGroup
  );

  const extraDisposables: Array<{ dispose: () => void }> = [];
  const lineColorMap = new Map<string, string>();
  for (const ln of servingLines) lineColorMap.set(ln.id, ln.color);

  const visibleFloors = FLOOR_ORDER.filter((fid) => {
    if (fid === 'B3' && !layout.hasB3) return false;
    return floorStates[fid] !== 'hidden';
  });

  // 共用快取的高粗糙度建築磨石子與盲道貼圖（避免每次選取或編修重繪 8 張 CanvasTexture 造成卡頓）
  const {
    concourseTex,
    paidTex,
    platformTex,
    tactileTex,
    tactileGrayTex,
    warningStripeTex,
    slabTrackTex,
    ballastTrackTex,
  } = getSharedStationTextures(maxAniso);

  // 溫潤低反光建築沙盤 PBR 材質（§6.2）
  const concreteMat = new THREE.MeshStandardMaterial({ color: RENDER_PALETTE.concrete, roughness: 0.88, metalness: 0.03 });
  const darkConcreteMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.84, metalness: 0.06 });
  const columnMat = new THREE.MeshStandardMaterial({ color: 0xdce1e7, roughness: 0.82, metalness: 0.03 });
  const ballastSlabMat = new THREE.MeshStandardMaterial({
    map: slabTrackTex,
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.03,
  });
  const ballastMat = new THREE.MeshStandardMaterial({
    map: ballastTrackTex,
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.01,
  });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x7a8593, roughness: 0.84, metalness: 0.05 });
  const sleeperMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.03 });
  const fastenerMat = new THREE.MeshStandardMaterial({ color: 0x2f3b4a, roughness: 0.44, metalness: 0.72 });
  const railSteelMat = new THREE.MeshStandardMaterial({
    color: 0xd8e0ea,
    roughness: 0.24,
    metalness: 0.86,
    envMapIntensity: 0.95,
  });
  const guardRailMat = new THREE.MeshStandardMaterial({
    color: 0x6b7788,
    roughness: 0.36,
    metalness: 0.78,
    envMapIntensity: 0.72,
  });
  const frogPlateMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.42,
    metalness: 0.65,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.32, metalness: 0.74 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2a3545, roughness: 0.48, metalness: 0.5 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.88, metalness: 0.02 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    roughness: 0.16,
    metalness: 0.02,
    envMapIntensity: 0.55,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const liftGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc7d2fe,
    roughness: 0.18,
    metalness: 0.04,
    envMapIntensity: 0.55,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  const yellowCombMat = new THREE.MeshStandardMaterial({ color: 0xe5c95c, roughness: 0.62, metalness: 0.04 });
  const ledGreenMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.65,
    roughness: 0.35,
  });
  const ledAmberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
    roughness: 0.35,
  });
  const ledRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.65,
    roughness: 0.35,
  });
  const selectedMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x0284c7,
    emissiveIntensity: 0.28,
    roughness: 0.45,
    transparent: true,
    opacity: 0.8,
  });
  extraDisposables.push(
    concreteMat,
    darkConcreteMat,
    columnMat,
    ballastSlabMat,
    ballastMat,
    curbMat,
    sleeperMat,
    fastenerMat,
    railSteelMat,
    guardRailMat,
    frogPlateMat,
    stainlessMat,
    darkMetalMat,
    rubberMat,
    glassMat,
    liftGlassMat,
    yellowCombMat,
    ledGreenMat,
    ledAmberMat,
    ledRedMat,
    selectedMat
  );

  const sleeperMatrices: THREE.Matrix4[] = [];
  const sleeperColors: THREE.Color[] = [];
  const fastenerMatrices: THREE.Matrix4[] = [];
  const tempObj = new THREE.Object3D();

  const makeMat = (
    params: THREE.MeshStandardMaterialParameters,
    isGhost: boolean,
    ghostOpacity = 0.2
  ) => {
    const m = new THREE.MeshStandardMaterial(
      isGhost
        ? { ...params, transparent: true, opacity: ghostOpacity, depthWrite: false, roughness: 0.82 }
        : params
    );
    extraDisposables.push(m);
    return m;
  };

  // 取樣軌道中心線點位（供自動盲道偵測與結構柱避讓）
  const trackSamplesByFloor = new Map<StationFloorId, StationVec2[]>();
  for (const tr of layout.tracks) {
    if (tr.points.length < 2) continue;
    const curve = buildTrackCurve(tr.points);
    const n = Math.max(24, Math.round(curve.getLength() / 1.5));
    const list = trackSamplesByFloor.get(tr.floor) ?? [];
    for (let i = 0; i <= n; i += 1) {
      const p = curve.getPointAt(i / n);
      list.push({ x: p.x, z: p.z });
    }
    trackSamplesByFloor.set(tr.floor, list);
  }

  // 逐層建構並加入單一 stationGroup
  for (const fid of visibleFloors) {
    const floorY = getFloorY(fid);
    const isGhost = floorStates[fid] === 'ghost';

    const concourseMat = makeMat({ map: concourseTex, roughness: 0.82, metalness: 0.02 }, isGhost, 0.16);
    const paidMat = makeMat({ map: paidTex, roughness: 0.8, metalness: 0.02 }, isGhost, 0.16);
    const platformMat = makeMat({ map: platformTex, roughness: 0.84, metalness: 0.02 }, isGhost, 0.18);
    const edgeFasciaMat = makeMat({ color: 0x5c6672, roughness: 0.86, metalness: 0.05 }, isGhost, 0.2);
    const tactileMat = makeMat({ map: tactileTex, roughness: 0.68, metalness: 0.03 }, isGhost, 0.2);
    const tactileGrayMat = makeMat({ map: tactileGrayTex, roughness: 0.72, metalness: 0.03 }, isGhost, 0.2);

    const floorLevelContainer = new THREE.Group();
    floorLevelContainer.name = `floors-${fid}`;
    floorLevelContainer.position.y = floorY;

    const floorTrackContainer = new THREE.Group();
    floorTrackContainer.name = `tracks-${fid}`;
    floorTrackContainer.position.y = floorY;

    const floorCoreContainer = new THREE.Group();
    floorCoreContainer.name = `cores-${fid}`;
    floorCoreContainer.position.y = floorY;

    const floorEntranceContainer = new THREE.Group();
    floorEntranceContainer.name = `entrances-${fid}`;
    floorEntranceContainer.position.y = floorY;

    const floorEquipContainer = new THREE.Group();
    floorEquipContainer.name = `equipment-${fid}`;
    floorEquipContainer.position.y = floorY;

    // 1) 多邊形／單點圓角／曲線樓板 + §2.4 自動樓板開孔與 1.1m 玻璃護欄
    const floorCutouts = getFloorCutouts(layout, fid);
    const floorSlabs = layout.slabs.filter((s) => s.floor === fid);
    const floorTrackSamples = trackSamplesByFloor.get(fid) ?? [];

    for (const slab of floorSlabs) {
      try {
        const isPaidInlay = slab.kind === 'paid';
        const topMat =
          slab.kind === 'concourse'
            ? concourseMat
            : slab.kind === 'paid'
            ? paidMat
            : platformMat;
        const isSelected = selectedId === slab.id;

        // paid 地坪層或矩形樓板若與跨層井道重疊，優先拆成 4 塊非重疊實心板，杜絕整片地板蓋死扶梯
        const rectPieces = isPaidInlay && floorCutouts.length > 0
          ? splitSlabRectAroundCutouts(slab, floorCutouts)
          : null;

        if (rectPieces && rectPieces.length > 0) {
          for (const r of rectPieces) {
            const rw = r.maxX - r.minX;
            const rd = r.maxZ - r.minZ;
            const boxGeo = new THREE.BoxGeometry(rw, 0.03, rd);
            const piece = new THREE.Mesh(boxGeo, isSelected ? selectedMat : topMat);
            // 明確 Y 層差：結構樓板頂面 0.000，paid 地坪底面 -0.015、頂面 +0.015
            piece.position.set((r.minX + r.maxX) * 0.5, 0.0, (r.minZ + r.maxZ) * 0.5);
            piece.receiveShadow = !isGhost;
            piece.renderOrder = 1;
            tagEntity(piece, slab.id, 'slab', fid);
            floorLevelContainer.add(piece);
          }
          continue;
        }

        const shape = buildSlabShape(slab, floorCutouts);
        if (!shape) continue;

        const slabThick = Math.max(0.25, slab.thickness ?? SLAB_H);
        const depth = isPaidInlay ? 0.03 : slabThick;
        const bevelThick = isPaidInlay ? 0 : 0.04;
        const geo = new THREE.ExtrudeGeometry(shape, {
          depth,
          bevelEnabled: !isPaidInlay,
          bevelThickness: bevelThick,
          bevelSize: bevelThick,
          bevelSegments: 2,
          curveSegments: 16,
        });
        geo.rotateX(-Math.PI / 2);
        // 修正 ExtrudeGeometry bevelThickness 偏移：使有倒角樓板頂面精準落在 Y = 0.000，paid 頂面落在 +0.015
        geo.translate(0, isPaidInlay ? -0.015 : -(slabThick + bevelThick), 0);

        const mesh = new THREE.Mesh(
          geo,
          isSelected ? [selectedMat, edgeFasciaMat] : [topMat, edgeFasciaMat]
        );
        mesh.receiveShadow = !isGhost;
        mesh.castShadow = !isGhost;
        mesh.renderOrder = isPaidInlay ? 1 : 0;
        tagEntity(mesh, slab.id, 'slab', fid);
        floorLevelContainer.add(mesh);

        if (isSelected) {
          const edges = new THREE.EdgesGeometry(geo, 22);
          const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: 0x0369a1 })
          );
          line.renderOrder = 2;
          floorLevelContainer.add(line);
        }

        // 站台邊緣自動盲道警示帶（明確 Y 層差：底面 +0.016，頂面 +0.038，無 polygonOffset）
        if (!isGhost && slab.kind === 'platform' && floorTrackSamples.length > 0) {
          const activeTactileMat = slab.tactileStyle === 'gray' ? tactileGrayMat : tactileMat;
          for (let i = 0; i < slab.points.length; i += 1) {
            const a = slab.points[i];
            const b = slab.points[(i + 1) % slab.points.length];
            const segLen = Math.hypot(b.x - a.x, b.z - a.z);
            if (segLen < 1.8) continue;
            const midX = (a.x + b.x) * 0.5;
            const midZ = (a.z + b.z) * 0.5;

            let minDist = Infinity;
            for (const tp of floorTrackSamples) {
              const d = distToPointSegment(tp.x, tp.z, a.x, a.z, b.x, b.z);
              if (d < minDist) minDist = d;
            }
            if (minDist < 3.4) {
              const tx = (b.x - a.x) / segLen;
              const tz = (b.z - a.z) / segLen;
              let nx = -tz;
              let nz = tx;
              if (!pointInPolygon(midX + nx * 0.4, midZ + nz * 0.4, slab.points)) {
                nx = -nx;
                nz = -nz;
              }
              const strip = new THREE.Mesh(
                new THREE.BoxGeometry(Math.max(0.6, segLen - 1.1), 0.022, 0.52),
                activeTactileMat
              );
              strip.position.set(midX + nx * 0.62, 0.027, midZ + nz * 0.62);
              strip.rotation.y = -Math.atan2(tz, tx);
              strip.renderOrder = 2;
              floorLevelContainer.add(strip);
            }
          }
        }
      } catch (err) {
        console.error(`[Station3D] slab build failed (${slab.id}):`, err);
      }
    }

    // §2.4 樓板開孔周圍 1.1m 淺藍灰透明玻璃護欄 + 不鏽鋼圓管扶手
    if (!isGhost && floorCutouts.length > 0) {
      const railH = STATION_CONSTANTS.HANDRAIL_HEIGHT;
      for (const c of floorCutouts) {
        const insideAnySlab = floorSlabs.some(
          (s) => s.kind !== 'paid' && pointInPolygon(c.x, c.z, s.points)
        );
        if (!insideAnySlab) continue;
        // 垂梯已有玻璃井道，僅電扶梯與步梯外圈加裝開孔護欄
        const srcFx = layout.fixtures.find((f) => f.id === c.id);
        if (srcFx?.kind === 'elevator') continue;

        const railG = new THREE.Group();
        railG.position.set(c.x, 0, c.z);
        railG.rotation.y = (-c.rotation * Math.PI) / 180;
        const w = c.halfLen * 2;
        const d = c.halfWid * 2;

        // 兩側長邊玻璃護欄 + 圓管扶手
        for (const sz of [-c.halfWid, c.halfWid]) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(w, railH, 0.05), glassMat);
          panel.position.set(0, railH * 0.5, sz);
          panel.renderOrder = 4;
          railG.add(panel);
          const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, w + 0.08, 10), stainlessMat);
          tube.rotation.z = Math.PI / 2;
          tube.position.set(0, railH + 0.02, sz);
          railG.add(tube);
        }
        // 後側端邊玻璃護欄（留一端進出）
        const endPanel = new THREE.Mesh(new THREE.BoxGeometry(0.05, railH, d), glassMat);
        endPanel.position.set(-c.halfLen, railH * 0.5, 0);
        endPanel.renderOrder = 4;
        railG.add(endPanel);
        const endTube = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, d + 0.08, 10), stainlessMat);
        endTube.rotation.x = Math.PI / 2;
        endTube.position.set(-c.halfLen, railH + 0.02, 0);
        railG.add(endTube);

        // 四角不鏽鋼立柱
        for (const px of [-c.halfLen, 0, c.halfLen]) {
          for (const pz of [-c.halfWid, c.halfWid]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, railH + 0.05, 0.07), stainlessMat);
            post.position.set(px, railH * 0.5, pz);
            railG.add(post);
          }
        }
        floorCoreContainer.add(railG);
      }
    }

    // 2) 單一中心線 Curve3 軌道 + 豎曲線縱坡 + 道床 + 枕木 + 扣件 + 鋼軌 + 倒角拱形洞門 + 橋墩
    const floorTracks = layout.tracks.filter((t) => t.floor === fid && t.points.length >= 2);
    const floorTrackSampleSets = floorTracks.map((t) => {
      const c = buildTrackCurve(t.points);
      const len = c.getLength();
      const isLine = c instanceof THREE.LineCurve3 || t.points.length <= 2;
      const count = isLine ? Math.max(2, Math.round(len / 8)) : Math.max(16, Math.min(96, Math.round(len / 0.85)));
      const pts: StationVec2[] = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i <= count; i += 1) {
        const p = c.getPointAt(i / count);
        pts.push({ x: p.x, z: p.z });
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      return { id: t.id, pts, minX, maxX, minZ, maxZ };
    });
    const distToTrackSet = (
      wx: number,
      wz: number,
      set: { pts: StationVec2[]; minX: number; maxX: number; minZ: number; maxZ: number },
      maxCheckDist = Infinity
    ): number => {
      if (
        Number.isFinite(maxCheckDist) &&
        (wx < set.minX - maxCheckDist ||
          wx > set.maxX + maxCheckDist ||
          wz < set.minZ - maxCheckDist ||
          wz > set.maxZ + maxCheckDist)
      ) {
        return Infinity;
      }
      let minD = Infinity;
      const pts = set.pts;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const d = distToPointSegment(wx, wz, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
        if (d < minD) minD = d;
      }
      return minD;
    };
    const aabbOverlap = (
      a: { minX: number; maxX: number; minZ: number; maxZ: number },
      b: { minX: number; maxX: number; minZ: number; maxZ: number },
      pad: number
    ) =>
      a.minX <= b.maxX + pad &&
      a.maxX >= b.minX - pad &&
      a.minZ <= b.maxZ + pad &&
      a.maxZ >= b.minZ - pad;
    const terrainCfg = getTerrainConfig(layout);
    const trackSlopeProfiles = new Map<string, ReturnType<typeof buildSlopedTrackVerticalProfile>>();
    const freeTrackEndpoints: Array<{
      id: string;
      x: number;
      z: number;
      y: number;
      tx: number;
      tz: number;
      hasPortal: boolean;
    }> = [];
    for (let trIdx = 0; trIdx < floorTracks.length; trIdx += 1) {
      const tr = floorTracks[trIdx];
      try {
        const curve = buildTrackCurve(tr.points);
        const slopeProfile = buildSlopedTrackVerticalProfile(curve, floorY, origin, layout);
        trackSlopeProfiles.set(tr.id, slopeProfile);
        const len = curve.getLength();
        const myBounds = floorTrackSampleSets[trIdx];

        const otherTrackSamples = floorTrackSampleSets.filter(
          (s, idx) => idx !== trIdx && aabbOverlap(myBounds, s, 2.2)
        );
        const higherPrioritySets = floorTrackSampleSets.filter(
          (s, idx) => idx < trIdx && aabbOverlap(myBounds, s, 3.6)
        );
        const isNearOtherTrack = (wx: number, wz: number, margin: number) =>
          otherTrackSamples.some((set) => distToTrackSet(wx, wz, set, margin) < margin);
        const distToHigherPriority = (wx: number, wz: number, maxD = 3.6) => {
          let minD = Infinity;
          for (const set of higherPrioritySets) {
            const d = distToTrackSet(wx, wz, set, maxD);
            if (d < minD) minD = d;
          }
          return minD;
        };

        // 支線／後建軌道在交會主線道床重疊區預先取樣平滑微降 18mm 表，避免建構時數十萬次距離運算
        let hasDip = false;
        const dipTableSize = Math.max(16, Math.min(80, Math.round(len / 1.0)));
        const dipTable = higherPrioritySets.length > 0 ? new Float32Array(dipTableSize + 1) : null;
        if (dipTable) {
          for (let i = 0; i <= dipTableSize; i += 1) {
            const p = curve.getPointAt(i / dipTableSize);
            const d = distToHigherPriority(p.x, p.z, 3.5);
            if (d < 3.4) {
              const dip = -0.018 * (1.0 - THREE.MathUtils.smoothstep(d, 1.4, 3.4));
              dipTable[i] = dip;
              hasDip = true;
            }
          }
        }
        const bedOffsetY = (t: number) => {
          const base = slopeProfile.getOffsetY(t);
          if (!dipTable || !hasDip) return base;
          const f = THREE.MathUtils.clamp(t, 0, 1) * dipTableSize;
          const i0 = Math.floor(f);
          const i1 = Math.min(dipTableSize, i0 + 1);
          return base + THREE.MathUtils.lerp(dipTable[i0], dipTable[i1], f - i0);
        };

        // 依實際曲率自適應分段：直線軌道大幅減少冗餘頂點，曲線軌道保持柔滑高密度
        let isEffectivelyStraight = curve instanceof THREE.LineCurve3 || tr.points.length <= 2;
        if (!isEffectivelyStraight && tr.points.length >= 3) {
          const tStart = curve.getTangentAt(0);
          let maxAngle = 0;
          for (let s = 1; s <= 6; s += 1) {
            const ts = curve.getTangentAt(s / 6);
            const dot = THREE.MathUtils.clamp(tStart.x * ts.x + tStart.z * ts.z, -1, 1);
            if (1 - dot > maxAngle) maxAngle = 1 - dot;
          }
          if (maxAngle < 0.0004) isEffectivelyStraight = true;
        }
        const segs = isEffectivelyStraight
          ? hasDip || terrainCfg.enabled
            ? Math.max(16, Math.min(88, Math.round(len * 0.9)))
            : Math.max(4, Math.min(20, Math.round(len / 6)))
          : Math.max(24, Math.min(156, Math.round(len * 1.95)));
        const lineHex = lineColorMap.get(tr.lineId) ?? '#0284c7';
        const isSelected = selectedId === tr.id;

        const accentMat = new THREE.MeshStandardMaterial({
          color: isSelected ? '#0ea5e9' : lineHex,
          roughness: 0.42,
          metalness: 0.06,
          emissive: isSelected ? '#0284c7' : lineHex,
          emissiveIntensity: isSelected ? 0.36 : 0.08,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        extraDisposables.push(accentMat);

        const trackGroup = new THREE.Group();
        const bedBaseY = -TRACK_DROP_M;
        const bedTopY = bedBaseY + (isSelected ? 0.024 : 0.02);
        const activeBallastMat = tr.ballastType === 'ballast' ? ballastMat : ballastSlabMat;

        // §3.4 梯形倒角整體混凝土／碎石道床（帶銳利倒角硬邊法線與實心端頭封口）
        const bedGeo = buildProfileSweepGeometry(
          curve,
          TRACK_BED_PROFILE,
          0,
          bedTopY - 0.02,
          segs,
          bedOffsetY,
          2.6,
          true,
          true
        );
        const bedMesh = new THREE.Mesh(bedGeo, activeBallastMat);
        bedMesh.receiveShadow = !isGhost;
        bedMesh.castShadow = !isGhost;
        bedMesh.renderOrder = 1;
        trackGroup.add(bedMesh);

        if (isSelected) {
          const glowRailMat = new THREE.MeshBasicMaterial({
            color: 0x0ea5e9,
            transparent: true,
            opacity: 0.85,
          });
          extraDisposables.push(glowRailMat);
          for (const side of [-1, 1]) {
            const sideGlow = new THREE.Mesh(
              buildCurveStripGeometry(
                curve,
                0.085,
                0.045,
                side * 1.62,
                bedTopY + 0.042,
                segs,
                bedOffsetY
              ),
              glowRailMat
            );
            sideGlow.renderOrder = 3;
            trackGroup.add(sideGlow);
          }
          const haloMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.18,
            depthWrite: false,
          });
          extraDisposables.push(haloMat);
          const haloMesh = new THREE.Mesh(
            buildCurveStripGeometry(
              curve,
              TRACK_BED_WIDTH_M + 0.54,
              0.028,
              0,
              bedBaseY - 0.22,
              segs,
              bedOffsetY
            ),
            haloMat
          );
          haloMesh.renderOrder = 0;
          trackGroup.add(haloMesh);
        }

        // 左右倒角混凝土護坎（封口無空心）與連續俐落肩部識別線（避開枕木與斜角邊緣，絕不斷裂閃爍）
        const curbTopY = bedBaseY + 0.15;
        const curbOffset = 1.48; // 覆蓋 [1.41, 1.55]
        const stripeOffset = 1.30; // 覆蓋 [1.25, 1.35]，與枕木(±1.20)及護坎(±1.41)各有 5cm 俐落間隙
        const stripeTopY = bedTopY + 0.008;

        if (otherTrackSamples.length === 0) {
          for (const side of [-1, 1]) {
            const curb = new THREE.Mesh(
              buildProfileSweepGeometry(
                curve,
                CURB_PROFILE,
                side * curbOffset,
                curbTopY,
                segs,
                bedOffsetY,
                3.0,
                true,
                true
              ),
              curbMat
            );
            curb.receiveShadow = !isGhost;
            curb.renderOrder = 1;
            trackGroup.add(curb);

            const stripe = new THREE.Mesh(
              buildCurveStripGeometry(
                curve,
                0.10,
                0.012,
                side * stripeOffset,
                stripeTopY,
                segs,
                bedOffsetY
              ),
              accentMat
            );
            stripe.renderOrder = 2;
            trackGroup.add(stripe);
          }
        } else {
          // 以高密度線段距離精準切分護坎與肩線連續區間，交會邊界俐落收口
          for (const side of [-1, 1]) {
            let runPts: THREE.Vector3[] = [];
            let runDys: number[] = [];
            let stripePts: THREE.Vector3[] = [];
            let stripeDys: number[] = [];
            const makeIndexedOffset = (dys: number[]) => (t: number) => {
              if (dys.length === 0) return 0;
              const f = THREE.MathUtils.clamp(t, 0, 1) * (dys.length - 1);
              const i0 = Math.floor(f);
              const i1 = Math.min(dys.length - 1, i0 + 1);
              return THREE.MathUtils.lerp(dys[i0], dys[i1], f - i0);
            };
            const flushCurb = () => {
              if (runPts.length >= 2) {
                const subCurve = new THREE.CatmullRomCurve3(runPts, false, 'centripetal', 0.5);
                const subSegs = isEffectivelyStraight
                  ? Math.max(4, Math.min(24, Math.round(subCurve.getLength() / 4)))
                  : Math.max(8, Math.min(120, Math.round(subCurve.getLength() * 1.9)));
                const curb = new THREE.Mesh(
                  buildProfileSweepGeometry(
                    subCurve,
                    CURB_PROFILE,
                    0,
                    curbTopY,
                    subSegs,
                    makeIndexedOffset(runDys),
                    3.0,
                    true,
                    true
                  ),
                  curbMat
                );
                curb.receiveShadow = !isGhost;
                curb.renderOrder = 1;
                trackGroup.add(curb);
              }
              runPts = [];
              runDys = [];
            };
            const flushStripe = () => {
              if (stripePts.length >= 2) {
                const sCurve = new THREE.CatmullRomCurve3(stripePts, false, 'centripetal', 0.5);
                const sSegs = isEffectivelyStraight
                  ? Math.max(4, Math.min(24, Math.round(sCurve.getLength() / 4)))
                  : Math.max(8, Math.min(120, Math.round(sCurve.getLength() * 1.9)));
                const stripe = new THREE.Mesh(
                  buildCurveStripGeometry(
                    sCurve,
                    0.10,
                    0.012,
                    0,
                    stripeTopY,
                    sSegs,
                    makeIndexedOffset(stripeDys)
                  ),
                  accentMat
                );
                stripe.renderOrder = 2;
                trackGroup.add(stripe);
              }
              stripePts = [];
              stripeDys = [];
            };
            const sampleSteps = Math.max(20, Math.min(180, Math.round(len / 0.6)));
            for (let i = 0; i <= sampleSteps; i += 1) {
              const t = i / sampleSteps;
              const p = curve.getPointAt(t);
              const tan = curve.getTangentAt(t);
              const tLen = Math.hypot(tan.x, tan.z);
              const rx = tLen > 1e-5 ? -tan.z / tLen : 0;
              const rz = tLen > 1e-5 ? tan.x / tLen : 1;
              const dy = bedOffsetY(t);
              const cx = p.x + rx * side * curbOffset;
              const cz = p.z + rz * side * curbOffset;
              const sx = p.x + rx * side * stripeOffset;
              const sz = p.z + rz * side * stripeOffset;
              if (isNearOtherTrack(cx, cz, 1.62)) {
                flushCurb();
              } else {
                runPts.push(new THREE.Vector3(cx, 0, cz));
                runDys.push(dy);
              }
              if (isNearOtherTrack(sx, sz, 1.56)) {
                flushStripe();
              } else {
                stripePts.push(new THREE.Vector3(sx, 0, sz));
                stripeDys.push(dy);
              }
            }
            flushCurb();
            flushStripe();
          }
        }

        // §3.4 Vignoles 工字鋼軌（軌距 1.435m，硬邊分法線讓軌頭高光俐落逼真，底腳貼合枕木頂面 -0.92，軌頭頂面 -0.77）
        const sleeperBottomY = bedBaseY + 0.06;
        const sleeperTopY = sleeperBottomY + SLEEPER_HEIGHT_M;
        const railBottomY = sleeperTopY;
        const railTopY = railBottomY + RAIL_HEIGHT_M;
        for (const side of [-1, 1]) {
          const railMesh = new THREE.Mesh(
            buildProfileSweepGeometry(
              curve,
              RAIL_VIGNOLES_PROFILE,
              side * (RAIL_GAUGE_M * 0.5),
              railBottomY,
              segs,
              slopeProfile.getOffsetY,
              2.5,
              true,
              true
            ),
            railSteelMat
          );
          railMesh.castShadow = false;
          railMesh.renderOrder = 4;
          trackGroup.add(railMesh);
        }

        // 道岔／交會區低矮內嵌轍叉襯板與喇叭口導軌（嚴格收斂於軌距內側，不再覆蓋枕木與鋼軌）
        if (!isGhost && otherTrackSamples.length > 0) {
          for (const endT of [0, 1]) {
            const ep = curve.getPointAt(endT);
            const eTan = curve.getTangentAt(endT);
            const eLen = Math.hypot(eTan.x, eTan.z);
            const nearOther = otherTrackSamples.some((set) => distToTrackSet(ep.x, ep.z, set, 1.45) < 1.35);
            if (nearOther && eLen > 1e-4 && len > 3.2) {
              const dyE = slopeProfile.getOffsetY(endT);
              const tx = eTan.x / eLen;
              const tz = eTan.z / eLen;
              const sign = endT === 0 ? 1 : -1;
              const cx = ep.x + tx * sign * 1.45;
              const cz = ep.z + tz * sign * 1.45;
              const yaw = Math.atan2(tx, tz);

              // 低矮內嵌轍叉鑄鋼板（僅 0.56m 寬，藏於雙軌內部）
              const plate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.018, 1.05), frogPlateMat);
              plate.position.set(cx, sleeperTopY + dyE + 0.008, cz);
              plate.rotation.y = yaw;
              plate.renderOrder = 2;
              trackGroup.add(plate);

              // 雙側喇叭口防脫軌護軌（端頭微向軌心內收）
              const rx = -tz;
              const rz = tx;
              const baseOff = RAIL_GAUGE_M * 0.5 - 0.11;
              for (const side of [-1, 1]) {
                const grPts = [
                  new THREE.Vector3(cx - tx * 1.05 + rx * side * (baseOff - 0.055), 0, cz - tz * 1.05 + rz * side * (baseOff - 0.055)),
                  new THREE.Vector3(cx - tx * 0.72 + rx * side * baseOff, 0, cz - tz * 0.72 + rz * side * baseOff),
                  new THREE.Vector3(cx + tx * 0.72 + rx * side * baseOff, 0, cz + tz * 0.72 + rz * side * baseOff),
                  new THREE.Vector3(cx + tx * 1.05 + rx * side * (baseOff - 0.055), 0, cz + tz * 1.05 + rz * side * (baseOff - 0.055)),
                ];
                const grCurve = new THREE.CatmullRomCurve3(grPts, false, 'centripetal', 0.5);
                const gr = new THREE.Mesh(
                  buildCurveStripGeometry(grCurve, 0.044, 0.095, 0, railBottomY + dyE + 0.118, 12),
                  guardRailMat
                );
                gr.renderOrder = 4;
                trackGroup.add(gr);
              }
            }
          }
        }

        // §3.4 InstancedMesh 削角單塊枕木（微色差變化）與彈條扣件（以精準線段距離自動讓位避免交會重疊閃爍）
        if (!isGhost) {
          const sleeperStep = STATION_CONSTANTS.SLEEPER_SPACING;
          const count = Math.max(2, Math.floor(len / sleeperStep));
          for (let i = 0; i <= count; i += 1) {
            const t = i / count;
            const p = curve.getPointAt(t);
            const dy = slopeProfile.getOffsetY(t);
            // 若後建立的分支枕木落入主線核心（< 1.08m），精準省略重疊枕木杜絕穿透閃爍
            if (higherPrioritySets.length > 0 && distToHigherPriority(p.x, p.z, 1.2) < 1.08) {
              continue;
            }
            const tanRaw = curve.getTangentAt(t);
            const tanLen = Math.hypot(tanRaw.x, tanRaw.z);
            if (tanLen < 1e-5) continue;
            const tanX = tanRaw.x / tanLen;
            const tanZ = tanRaw.z / tanLen;
            const yaw = Math.atan2(tanX, tanZ);
            const rightX = -tanZ;
            const rightZ = tanX;

            tempObj.position.set(
              p.x,
              floorY + sleeperBottomY + dy + SLEEPER_HEIGHT_M * 0.5,
              p.z
            );
            tempObj.rotation.set(0, yaw, 0);
            tempObj.scale.set(1, 1, 1);
            tempObj.updateMatrix();
            sleeperMatrices.push(tempObj.matrix.clone());
            const tint = tr.ballastType === 'ballast'
              ? 0.52 + ((i * 17 + trIdx * 31) % 7) * 0.025
              : 0.58 + ((i * 13 + trIdx * 23) % 7) * 0.018;
            sleeperColors.push(new THREE.Color(tint, tint + 0.015, tint + 0.032));

            for (const side of [-1, 1]) {
              tempObj.position.set(
                p.x + rightX * side * (RAIL_GAUGE_M * 0.5),
                floorY + sleeperTopY + dy + 0.022,
                p.z + rightZ * side * (RAIL_GAUGE_M * 0.5)
              );
              tempObj.rotation.set(0, yaw, 0);
              tempObj.scale.set(1, 1, 1);
              tempObj.updateMatrix();
              fastenerMatrices.push(tempObj.matrix.clone());
            }
          }
        }

      // 經過山谷或低窪處自動生成橋墩／高架引道支撐
      if (terrainCfg.enabled && !isGhost) {
        const pierCount = Math.max(2, Math.floor(len / 12));
        for (let i = 0; i <= pierCount; i += 1) {
          const t = i / pierCount;
          const p = curve.getPointAt(t);
          const dy = slopeProfile.getOffsetY(t);
          const worldPt = stationLocalToWorld(p.x, p.z, origin);
          const groundY = getEffectiveGroundHeight(worldPt.x, worldPt.z, terrainCfg);
          const trackBottomLocalY = bedBaseY + dy - 0.24;
          const groundLocalY = groundY - origin.y - floorY;
          const gap = trackBottomLocalY - groundLocalY;
          if (gap > 0.9) {
            const pierH = gap + 1.0;
            const pier = new THREE.Mesh(
              new THREE.CylinderGeometry(0.48, 0.62, pierH, 10),
              concreteMat
            );
            pier.position.set(p.x, groundLocalY - 1.0 + pierH * 0.5, p.z);
            pier.castShadow = true;
            pier.receiveShadow = true;
            trackGroup.add(pier);

            const pierCap = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.42, 1.35), darkConcreteMat);
            pierCap.position.set(p.x, trackBottomLocalY - 0.21, p.z);
            const tan = curve.getTangentAt(t).normalize();
            pierCap.rotation.y = Math.atan2(tan.x, tan.z);
            trackGroup.add(pierCap);
          }
        }
      }

      // 軌道終端（死端／折返／端頭）保持開放乾淨，不生成隧道洞門，僅在需要時保留端頭止衝擋
      const p0 = curve.getPointAt(0);
      const dy0 = slopeProfile.getOffsetY(0);
      const t0 = curve.getTangentAt(0).normalize().negate();
      if (tr.hasStartBuffer || tr.isTurnback) {
        const buf = buildBufferStopGroup(p0, t0, darkMetalMat, stainlessMat, extraDisposables);
        buf.position.y += dy0;
        trackGroup.add(buf);
      }

      const p1 = curve.getPointAt(1);
      const dy1 = slopeProfile.getOffsetY(1);
      const t1 = curve.getTangentAt(1).normalize();
      if (tr.hasEndBuffer || tr.isTurnback) {
        const buf = buildBufferStopGroup(p1, t1, darkMetalMat, stainlessMat, extraDisposables);
        buf.position.y += dy1;
        trackGroup.add(buf);
      }

      freeTrackEndpoints.push(
        { id: tr.id, x: p0.x, z: p0.z, y: -TRACK_DROP_M + dy0 + 0.32, tx: t0.x, tz: t0.z, hasPortal: false },
        { id: tr.id, x: p1.x, z: p1.z, y: -TRACK_DROP_M + dy1 + 0.32, tx: t1.x, tz: t1.z, hasPortal: false }
      );

        tagEntity(trackGroup, tr.id, 'track', fid);
        floorTrackContainer.add(trackGroup);
      } catch (err) {
        console.error(`[Station3D] track build failed (${tr.id}):`, err);
      }
    }

    // 斷點提示環：兩段相鄰且未閉合（近距重疊或彼此對向有缺口）的自由端點顯示琥珀警示環；排除 4.4m 平行雙線洞門
    if (!isGhost && freeTrackEndpoints.length >= 2) {
      const bpGeo = new THREE.RingGeometry(0.55, 0.88, 20);
      bpGeo.rotateX(-Math.PI / 2);
      const bpMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      extraDisposables.push(bpGeo, bpMat);
      const marked = new Set<string>();
      for (let i = 0; i < freeTrackEndpoints.length; i += 1) {
        for (let j = i + 1; j < freeTrackEndpoints.length; j += 1) {
          const a = freeTrackEndpoints[i];
          const b = freeTrackEndpoints[j];
          if (a.id === b.id) continue;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const d = Math.hypot(dx, dz);
          if (d <= 0.25 || d >= 6.5) continue;
          const ux = dx / d;
          const uz = dz / d;
          const facingEachOther = a.tx * ux + a.tz * uz > 0.35 && -(b.tx * ux + b.tz * uz) > 0.35;
          if (d < 2.6 || facingEachOther) {
            for (const pt of [a, b]) {
              const mk = `${pt.id}:${Math.round(pt.x * 2)}:${Math.round(pt.z * 2)}`;
              if (marked.has(mk)) continue;
              marked.add(mk);
              const ring = new THREE.Mesh(bpGeo, bpMat);
              ring.position.set(pt.x, pt.y, pt.z);
              ring.renderOrder = 6;
              ring.userData.handleType = 'track-breakpoint';
              ring.userData.nonPickable = true;
              floorTrackContainer.add(ring);
            }
          }
        }
      }
    }

    // 3) 切線銜接渡線／八字剪刀渡線／分叉道岔（與主線共用同一中心線與縱坡，無共面撕裂）
    const floorSwitches = layout.switches.filter((sw) => sw.floor === fid);
    for (const sw of floorSwitches) {
      try {
        const curves = buildSwitchCurves(sw, layout.tracks);
        if (curves.length === 0) continue;
        const isSelected = selectedId === sw.id;
        const swGroup = new THREE.Group();
        const bedBaseY = -TRACK_DROP_M;
        const swBedTopY = bedBaseY + 0.012; // 略低於主線道床(-1.08) 8mm，徹底杜絕共面隆起與色線閃爍
        const swSleeperBottomY = bedBaseY + 0.052; // 比主線枕木(-1.04)低 8mm，交叉處無 Z-fighting
        const sleeperTopY = bedBaseY + 0.06 + SLEEPER_HEIGHT_M;
        const railTopY = sleeperTopY + RAIL_HEIGHT_M;

        const profA = trackSlopeProfiles.get(sw.trackAId);
        const profB = trackSlopeProfiles.get(sw.trackBId);
        const dyA = profA ? profA.getOffsetY(sw.tA) : 0;
        const dyB = profB ? profB.getOffsetY(sw.tB) : 0;
        const swOffsetY = (t: number) => THREE.MathUtils.lerp(dyA, dyB, t);

        for (const curve of curves) {
          const len = curve.getLength();
          const segs = Math.max(32, Math.round(len * 3.0));

          const swBed = new THREE.Mesh(
            buildProfileSweepGeometry(
              curve,
              [
                [-1.42, -0.22],
                [-1.24, 0.0],
                [1.24, 0.0],
                [1.42, -0.22],
                [-1.42, -0.22],
              ],
              0,
              swBedTopY,
              segs,
              swOffsetY,
              2.6,
              true,
              true
            ),
            isSelected ? selectedMat : ballastSlabMat
          );
          swBed.renderOrder = 1;
          swGroup.add(swBed);

          for (const side of [-1, 1]) {
            const rMesh = new THREE.Mesh(
              buildProfileSweepGeometry(
                curve,
                RAIL_VIGNOLES_PROFILE,
                side * (RAIL_GAUGE_M * 0.5),
                sleeperTopY,
                segs,
                swOffsetY,
                2.5,
                true,
                true
              ),
              railSteelMat
            );
            rMesh.renderOrder = 4;
            swGroup.add(rMesh);

            // 防脫軌內側護軌條
            const gMesh = new THREE.Mesh(
              buildCurveStripGeometry(curve, 0.048, 0.095, side * (RAIL_GAUGE_M * 0.5 - 0.12), railTopY - 0.025, segs, swOffsetY),
              guardRailMat
            );
            gMesh.renderOrder = 4;
            swGroup.add(gMesh);
          }

          // §3.3 尖軌外側電動轉轍機箱體與紅/綠指示燈
          if (!isGhost) {
            const pS = curve.getPointAt(0.06);
            const tanS = curve.getTangentAt(0.06).normalize();
            const rightS = new THREE.Vector3(-tanS.z, 0, tanS.x).normalize();
            const pm = new THREE.Group();
            pm.position.set(
              pS.x + rightS.x * 1.48,
              bedBaseY + 0.06 + swOffsetY(0.06) + 0.22,
              pS.z + rightS.z * 1.48
            );
            pm.rotation.y = Math.atan2(tanS.x, tanS.z);
            pm.add(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.92), darkMetalMat));
            const rod = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.07, 0.08), stainlessMat);
            rod.position.set(-0.62, -0.06, 0);
            pm.add(rod);
            const gLamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.08), ledGreenMat);
            gLamp.position.set(0.1, 0.2, 0.32);
            pm.add(gLamp);
            const rLamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.08), ledRedMat);
            rLamp.position.set(0.1, 0.2, -0.32);
            pm.add(rLamp);
            swGroup.add(pm);

            const cnt = Math.max(5, Math.floor(len / STATION_CONSTANTS.SLEEPER_SPACING));
            for (let i = 1; i < cnt; i += 1) {
              const t = i / cnt;
              const p = curve.getPointAt(t);
              const tan = curve.getTangentAt(t).normalize();
              const yaw = Math.atan2(tan.x, tan.z);
              tempObj.position.set(
                p.x,
                floorY + swSleeperBottomY + swOffsetY(t) + SLEEPER_HEIGHT_M * 0.5,
                p.z
              );
              tempObj.rotation.set(0, yaw, 0);
              tempObj.scale.set(1.14, 1, 1);
              tempObj.updateMatrix();
              sleeperMatrices.push(tempObj.matrix.clone());
              sleeperColors.push(new THREE.Color(0.54, 0.56, 0.59));
            }
          }
        }

        if (sw.kind === 'scissors' && curves.length === 2) {
          const c0 = curves[0].getPointAt(0.5);
          const c1 = curves[1].getPointAt(0.5);
          const frog = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.022, 0.86), fastenerMat);
          frog.position.set((c0.x + c1.x) * 0.5, sleeperTopY + swOffsetY(0.5) + 0.011, (c0.z + c1.z) * 0.5);
          frog.rotation.y = Math.PI / 4;
          frog.renderOrder = 3;
          swGroup.add(frog);
        }

        tagEntity(swGroup, sw.id, 'switch', fid);
        floorTrackContainer.add(swGroup);
      } catch (err) {
        console.error(`[Station3D] switch build failed (${sw.id}):`, err);
      }
    }

    // 4) 全站內設施（依 §1.1 精準分流至 verticalCoresGroup / entrancesGroup / equipmentGroup）
    const floorFixtures = layout.fixtures.filter((f) => f.floor === fid);
    for (const fx of floorFixtures) {
      const fxGroup = buildFixtureGroup(
        fx,
        layout,
        fid,
        visibleFloors,
        isGhost,
        lineColorMap,
        selectedId === fx.id,
        {
          concreteMat,
          darkConcreteMat,
          stainlessMat,
          darkMetalMat,
          rubberMat,
          glassMat,
          liftGlassMat,
          yellowCombMat,
          ledGreenMat,
          ledAmberMat,
          ledRedMat,
          selectedMat,
          warningStripeTex,
          extraDisposables,
          maxAniso,
        }
      );
      tagEntity(fxGroup, fx.id, 'fixture', fid);
      if (fx.kind === 'escalator' || fx.kind === 'stairs' || fx.kind === 'elevator') {
        floorCoreContainer.add(fxGroup);
      } else if (fx.kind === 'exit') {
        floorEntranceContainer.add(fxGroup);
      } else {
        floorEquipContainer.add(fxGroup);
      }
    }

    floorsGroup.add(floorLevelContainer);
    tracksGroup.add(floorTrackContainer);
    verticalCoresGroup.add(floorCoreContainer);
    entrancesGroup.add(floorEntranceContainer);
    equipmentGroup.add(floorEquipContainer);
  }

  // 5) 結構柱（等距配置 + 柱帽收邊 + 柱腳基座）
  const colPairs: Array<[StationFloorId, StationFloorId]> = layout.hasB3
    ? [['B1', 'B2'], ['B2', 'B3']]
    : [['B1', 'B2']];
  const colGeo = new THREE.CylinderGeometry(0.32, 0.34, FLOOR_HEIGHT_M - SLAB_H * 0.85, 14);
  const capGeo = new THREE.CylinderGeometry(0.62, 0.34, 0.44, 14);
  const baseGeo = new THREE.CylinderGeometry(0.42, 0.48, 0.28, 14);
  extraDisposables.push(colGeo, capGeo, baseGeo);

  for (const [upperF, lowerF] of colPairs) {
    if (!visibleFloors.includes(upperF) || !visibleFloors.includes(lowerF)) continue;
    const upperSlabs = layout.slabs.filter((s) => s.floor === upperF);
    const lowerSlabs = layout.slabs.filter((s) => s.floor === lowerF);
    const upperY = getFloorY(upperF);
    const lowerY = getFloorY(lowerF);
    const lowerTracks = trackSamplesByFloor.get(lowerF) ?? [];

    for (let gx = -24; gx <= 24; gx += 12) {
      for (let gz = -16; gz <= 16; gz += 8) {
        const inUpper = upperSlabs.some((s) => pointInPolygon(gx, gz, s.points));
        const inLower = lowerSlabs.some((s) => pointInPolygon(gx, gz, s.points));
        if (!inUpper || !inLower) continue;

        if (lowerTracks.some((p) => Math.hypot(p.x - gx, p.z - gz) < 2.4)) continue;
        if (
          layout.fixtures.some(
            (f) =>
              (f.floor === upperF || f.floor === lowerF) &&
              (f.kind === 'escalator' || f.kind === 'stairs' || f.kind === 'elevator') &&
              Math.hypot(f.x - gx, f.z - gz) < 3.6
          )
        ) {
          continue;
        }

        const col = new THREE.Mesh(colGeo, columnMat);
        col.position.set(gx, upperY - FLOOR_HEIGHT_M * 0.5, gz);
        col.castShadow = true;
        col.receiveShadow = true;
        floorsGroup.add(col);

        const capital = new THREE.Mesh(capGeo, columnMat);
        capital.position.set(gx, upperY - SLAB_H - 0.18, gz);
        floorsGroup.add(capital);

        const plinth = new THREE.Mesh(baseGeo, darkConcreteMat);
        plinth.position.set(gx, lowerY + 0.14, gz);
        floorsGroup.add(plinth);
      }
    }
  }

  // 6) 批次化 InstancedMesh 削角混凝土枕木（微色差變化）與扣件（加入 tracksGroup）
  if (sleeperMatrices.length > 0) {
    const sleeperGeo = buildContouredSleeperGeometry(
      STATION_CONSTANTS.SLEEPER_WIDTH,
      SLEEPER_HEIGHT_M,
      STATION_CONSTANTS.SLEEPER_THICKNESS
    );
    const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
    for (let i = 0; i < sleeperMatrices.length; i += 1) {
      sleeperInst.setMatrixAt(i, sleeperMatrices[i]);
      if (sleeperColors[i]) sleeperInst.setColorAt(i, sleeperColors[i]);
    }
    sleeperInst.instanceMatrix.needsUpdate = true;
    if (sleeperInst.instanceColor) sleeperInst.instanceColor.needsUpdate = true;
    sleeperInst.computeBoundingSphere();
    sleeperInst.receiveShadow = true;
    sleeperInst.castShadow = false;
    sleeperInst.renderOrder = 2;
    tracksGroup.add(sleeperInst);
    extraDisposables.push(sleeperGeo);
  }

  if (fastenerMatrices.length > 0) {
    const fGeo = new THREE.BoxGeometry(0.24, 0.04, 0.15);
    const fInst = new THREE.InstancedMesh(fGeo, fastenerMat, fastenerMatrices.length);
    for (let i = 0; i < fastenerMatrices.length; i += 1) fInst.setMatrixAt(i, fastenerMatrices[i]);
    fInst.instanceMatrix.needsUpdate = true;
    fInst.computeBoundingSphere();
    fInst.renderOrder = 3;
    tracksGroup.add(fInst);
    extraDisposables.push(fGeo);
  }

  // 7) 山地工程支擋：挖方岩壁／擋土牆與低窪橋墩基礎（隨 stationOrigin 同步變換）
  const terrainCfg = getTerrainConfig(layout);
  if (terrainCfg.enabled && terrainCfg.amplitude > 0.01) {
    const bounds = computeStationFootprintBounds(layout, 2.8);
    const lowestFloorY = layout.hasB3 ? getFloorY('B3') : getFloorY('B2');
    const wallGroup = new THREE.Group();
    wallGroup.name = 'terrain-cut-fill-supports';
    const segStep = 6.0;

    // 擋土牆與扶壁（深入山體處）
    const addWallSeg = (x0: number, z0: number, x1: number, z1: number) => {
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const w = stationLocalToWorld(mx, mz, origin);
      const gy = getEffectiveGroundHeight(w.x, w.z, terrainCfg);
      const localGroundY = gy - origin.y;
      if (localGroundY <= 0.5) return;

      const segLen = Math.hypot(x1 - x0, z1 - z0);
      const bottomY = lowestFloorY - SLAB_H;
      const wallH = Math.max(2.0, localGroundY + 0.35 - bottomY);
      const ang = -Math.atan2(z1 - z0, x1 - x0);

      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.2, wallH, 0.72),
        concreteMat
      );
      wall.position.set(mx, bottomY + wallH * 0.5, mz);
      wall.rotation.y = ang;
      wall.castShadow = true;
      wall.receiveShadow = true;
      wall.userData.nonPickable = true;
      wallGroup.add(wall);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.3, 0.3, 1.02),
        darkConcreteMat
      );
      cap.position.set(mx, localGroundY + 0.35, mz);
      cap.rotation.y = ang;
      cap.userData.nonPickable = true;
      wallGroup.add(cap);
    };

    for (let lx = bounds.minX; lx < bounds.maxX; lx += segStep) {
      const nx = Math.min(bounds.maxX, lx + segStep);
      addWallSeg(lx, bounds.minZ, nx, bounds.minZ);
      addWallSeg(lx, bounds.maxZ, nx, bounds.maxZ);
    }
    for (let lz = bounds.minZ; lz < bounds.maxZ; lz += segStep) {
      const nz = Math.min(bounds.maxZ, lz + segStep);
      addWallSeg(bounds.minX, lz, bounds.minX, nz);
      addWallSeg(bounds.maxX, lz, bounds.maxX, nz);
    }

    // 低窪山谷區：車站底板自動伸出基礎柱墩落至地面，杜絕懸空
    for (let lx = bounds.minX + 4; lx <= bounds.maxX - 4; lx += 12) {
      for (let lz = bounds.minZ + 4; lz <= bounds.maxZ - 4; lz += 12) {
        const w = stationLocalToWorld(lx, lz, origin);
        const gy = getEffectiveGroundHeight(w.x, w.z, terrainCfg);
        const localGroundY = gy - origin.y;
        const baseBottom = lowestFloorY - SLAB_H;
        if (localGroundY < baseBottom - 0.5) {
          const pierH = baseBottom - localGroundY + 1.2;
          const pier = new THREE.Mesh(
            new THREE.CylinderGeometry(0.65, 0.85, pierH, 10),
            concreteMat
          );
          pier.position.set(lx, localGroundY - 1.2 + pierH * 0.5, lz);
          pier.castShadow = true;
          pier.receiveShadow = true;
          pier.userData.nonPickable = true;
          wallGroup.add(pier);

          const foot = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 2.4), darkConcreteMat);
          foot.position.set(lx, localGroundY - 0.65, lz);
          foot.userData.nonPickable = true;
          wallGroup.add(foot);
        }
      }
    }

    stationGroup.add(wallGroup);
  }

  stationGroup.userData.extraDisposables = extraDisposables;
  return stationGroup;
}

interface FixtureMaterials {
  concreteMat: THREE.Material;
  darkConcreteMat: THREE.Material;
  stainlessMat: THREE.Material;
  darkMetalMat: THREE.Material;
  rubberMat: THREE.Material;
  glassMat: THREE.Material;
  liftGlassMat: THREE.Material;
  yellowCombMat: THREE.Material;
  ledGreenMat: THREE.Material;
  ledAmberMat: THREE.Material;
  ledRedMat: THREE.Material;
  selectedMat: THREE.Material;
  warningStripeTex: THREE.CanvasTexture;
  extraDisposables: Array<{ dispose: () => void }>;
  maxAniso: number;
}

function buildFixtureGroup(
  fx: FreeformFixture,
  layout: FreeformStationLayout,
  fid: StationFloorId,
  visibleFloors: StationFloorId[],
  isGhost: boolean,
  lineColorMap: Map<string, string>,
  isSelected: boolean,
  mats: FixtureMaterials
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(fx.x, 0, fx.z);
  g.rotation.y = (-fx.rotation * Math.PI) / 180;

  const nextFloor: StationFloorId | null =
    fid === 'B1' ? 'B2' : fid === 'B2' && layout.hasB3 ? 'B3' : null;
  const hasLowerVisible =
    Boolean(fx.connectsDown !== false) &&
    nextFloor !== null &&
    visibleFloors.includes(nextFloor);

  if (fx.kind === 'wall') {
    const len = Math.max(1, fx.length ?? 10);
    const h = 2.4;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(len, h, 0.34),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    body.position.y = h * 0.5;
    body.castShadow = !isGhost;
    body.receiveShadow = !isGhost;
    g.add(body);

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(len + 0.08, 0.14, 0.42),
      mats.darkConcreteMat
    );
    cap.position.y = h + 0.07;
    g.add(cap);
    return g;
  }

  if (fx.kind === 'gate') {
    const len = Math.max(2.2, fx.length ?? 8);
    const count = Math.max(2, Math.round(len / 1.15));
    const step = len / count;

    for (let i = 0; i <= count; i += 1) {
      const lx = -len * 0.5 + i * step;
      const cab = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 1.02, 1.52),
        isSelected ? mats.selectedMat : mats.stainlessMat
      );
      cab.position.set(lx, 0.51, 0);
      cab.castShadow = !isGhost;
      g.add(cab);

      // 刷卡感應斜面板
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.32), mats.darkMetalMat);
      pad.position.set(lx, 1.04, 0.48);
      g.add(pad);

      const top = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.06, 1.54), mats.darkMetalMat);
      top.position.set(lx, 1.03, 0);
      g.add(top);

      const ledG = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.04), mats.ledGreenMat);
      ledG.position.set(lx, 0.78, 0.77);
      g.add(ledG);

      const ledR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.04), mats.ledRedMat);
      ledR.position.set(lx, 0.78, -0.77);
      g.add(ledR);

      if (i < count) {
        const flap = new THREE.Mesh(new THREE.BoxGeometry(step - 0.34, 0.74, 0.04), mats.glassMat);
        flap.position.set(lx + step * 0.5, 0.52, 0);
        flap.renderOrder = 3;
        g.add(flap);
      }
    }
    return g;
  }

  if (fx.kind === 'psd') {
    const len = Math.max(4, fx.length ?? 24);
    const mode = fx.psdMode ?? 'full';
    const lineHex = (fx.lineId ? lineColorMap.get(fx.lineId) : undefined) ?? '#0ea5e9';

    // 無門模式：黃黑警示線 + 排隊箭頭
    if (mode === 'none') {
      const stripMat = new THREE.MeshStandardMaterial({
        map: mats.warningStripeTex,
        roughness: 0.72,
      });
      mats.warningStripeTex.repeat.set(Math.max(2, len / 2.2), 1);
      mats.extraDisposables.push(stripMat);
      const warnBar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, 0.36), stripMat);
      warnBar.position.y = STATION_CONSTANTS.OFFSET_TACTILE + 0.025;
      warnBar.renderOrder = 3;
      g.add(warnBar);
      const queueCount = Math.max(2, Math.floor(len / 4));
      for (let i = 0; i < queueCount; i += 1) {
        const ax = -len * 0.5 + ((i + 0.5) * len) / queueCount;
        const arr = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.65), mats.ledAmberMat);
        arr.position.set(ax, STATION_CONSTANTS.OFFSET_TACTILE + 0.012, -0.58);
        g.add(arr);
      }
      return g;
    }

    const isHalf = mode === 'half';
    const doorH = isHalf ? STATION_CONSTANTS.PSD_HEIGHT_HALF : STATION_CONSTANTS.PSD_HEIGHT_FULL;
    const ledEnabled = fx.ledStripEnabled !== false;
    const ledBandMat = new THREE.MeshStandardMaterial({
      color: lineHex,
      emissive: lineHex,
      emissiveIntensity: ledEnabled ? 0.55 : 0.05,
      roughness: 0.35,
    });
    mats.extraDisposables.push(ledBandMat);

    const sill = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 0.3), mats.darkMetalMat);
    sill.position.y = 0.07;
    g.add(sill);

    // 成對滑動玻璃門片與門縫
    const bayWidth = 3.2;
    const bays = Math.max(1, Math.round(len / bayWidth));
    const step = len / bays;
    for (let i = 0; i < bays; i += 1) {
      const bx = -len * 0.5 + (i + 0.5) * step;
      const leafL = new THREE.Mesh(new THREE.BoxGeometry(step * 0.42, doorH - 0.24, 0.06), mats.glassMat);
      leafL.position.set(bx - step * 0.24, doorH * 0.5, 0.02);
      leafL.renderOrder = 3;
      g.add(leafL);
      const leafR = new THREE.Mesh(new THREE.BoxGeometry(step * 0.42, doorH - 0.24, 0.06), mats.glassMat);
      leafR.position.set(bx + step * 0.24, doorH * 0.5, 0.02);
      leafR.renderOrder = 3;
      g.add(leafR);

      // 門框立柱
      const mullion = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, doorH, 0.24),
        isSelected ? mats.selectedMat : mats.stainlessMat
      );
      mullion.position.set(bx - step * 0.5, doorH * 0.5, 0);
      g.add(mullion);

      // 開關門狀態微燈
      const statusLamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.07, 0.06),
        i % 2 === 0 ? mats.ledGreenMat : mats.ledAmberMat
      );
      statusLamp.position.set(bx, doorH - 0.08, 0.18);
      g.add(statusLamp);
    }
    const endMullion = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, doorH, 0.24),
      isSelected ? mats.selectedMat : mats.stainlessMat
    );
    endMullion.position.set(len * 0.5, doorH * 0.5, 0);
    g.add(endMullion);

    const header = new THREE.Mesh(
      new THREE.BoxGeometry(len + 0.1, isHalf ? 0.12 : 0.3, 0.34),
      mats.darkMetalMat
    );
    header.position.y = doorH + (isHalf ? 0.04 : 0.09);
    g.add(header);

    if (ledEnabled) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.09, 0.38), ledBandMat);
      strip.position.y = doorH + (isHalf ? 0.04 : 0.09);
      g.add(strip);
    }
    return g;
  }

  // §4.2 新增設施：TVM 自動售票機 / 圓弧客服中心 / 懸吊導視燈箱 / 廣告燈箱 / 設備室 / 消防栓箱
  if (fx.kind === 'tvm') {
    const len = Math.max(1.4, fx.length ?? 4.2);
    const count = Math.max(1, Math.round(len / 1.4));
    const step = len / count;
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    });
    mats.extraDisposables.push(screenMat);
    for (let i = 0; i < count; i += 1) {
      const mx = -len * 0.5 + (i + 0.5) * step;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(1.1, step - 0.16), 1.95, 0.72),
        isSelected ? mats.selectedMat : mats.stainlessMat
      );
      body.position.set(mx, 0.975, 0);
      body.castShadow = !isGhost;
      g.add(body);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(Math.min(1.12, step - 0.14), 0.2, 0.78), mats.darkMetalMat);
      hood.position.set(mx, 1.98, 0);
      g.add(hood);
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.05), screenMat);
      screen.position.set(mx, 1.32, 0.37);
      g.add(screen);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.18, 0.06), mats.darkMetalMat);
      slot.position.set(mx, 0.62, 0.36);
      g.add(slot);
    }
    return g;
  }

  if (fx.kind === 'service-desk') {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(2.15, 2.25, 1.05, 24),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    base.position.y = 0.525;
    base.castShadow = !isGhost;
    g.add(base);
    const counter = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 0.12, 24), mats.darkMetalMat);
    counter.position.y = 1.08;
    g.add(counter);
    const glassRing = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 1.95, 1.28, 24, 1, true), mats.glassMat);
    glassRing.position.y = 1.76;
    glassRing.renderOrder = 4;
    g.add(glassRing);
    const canopy = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.35, 0.22, 24), mats.stainlessMat);
    canopy.position.y = 2.48;
    g.add(canopy);
    return g;
  }

  if (fx.kind === 'signage') {
    const len = Math.max(2.0, fx.length ?? 4.2);
    const lineHex = (fx.lineId ? lineColorMap.get(fx.lineId) : undefined) ?? '#0284c7';
    const tex = createSignageTexture(fx.label ?? '往月台 / 出口', lineHex, mats.maxAniso);
    const sMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, emissive: new THREE.Color(0x1e293b), emissiveIntensity: 0.35 });
    mats.extraDisposables.push(tex, sMat);
    const box = new THREE.Mesh(new THREE.BoxGeometry(len, 0.72, 0.22), isSelected ? mats.selectedMat : mats.darkMetalMat);
    box.position.y = 3.2;
    g.add(box);
    for (const sz of [-0.12, 0.12]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.12, 0.62), sMat);
      face.position.set(0, 3.2, sz);
      if (sz < 0) face.rotation.y = Math.PI;
      g.add(face);
    }
    for (const px of [-len * 0.38, len * 0.38]) {
      const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.0, 8), mats.stainlessMat);
      hanger.position.set(px, 4.56, 0);
      g.add(hanger);
    }
    return g;
  }

  if (fx.kind === 'ad-box') {
    const len = Math.max(1.8, fx.length ?? 3.2);
    const glowMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, emissive: 0xe2e8f0, emissiveIntensity: 0.4, roughness: 0.3 });
    mats.extraDisposables.push(glowMat);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(len, 1.85, 0.22), isSelected ? mats.selectedMat : mats.darkMetalMat);
    frame.position.y = 1.45;
    g.add(frame);
    for (const sz of [-0.12, 0.12]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.2, 1.62), glowMat);
      panel.position.set(0, 1.45, sz);
      if (sz < 0) panel.rotation.y = Math.PI;
      g.add(panel);
    }
    return g;
  }

  if (fx.kind === 'equipment-room') {
    const w = Math.max(2.6, fx.length ?? 5.6);
    const d = Math.max(2.2, fx.width ?? 3.8);
    const h = 3.2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), isSelected ? mats.selectedMat : mats.concreteMat);
    body.position.y = h * 0.5;
    body.castShadow = !isGhost;
    body.receiveShadow = !isGhost;
    g.add(body);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.16, d + 0.12), mats.darkConcreteMat);
    trim.position.y = h + 0.08;
    g.add(trim);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.08), mats.darkMetalMat);
    door.position.set(0, 1.1, d * 0.5 + 0.03);
    g.add(door);
    const vent = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.55, 0.08), mats.stainlessMat);
    vent.position.set(w * 0.28, 2.35, d * 0.5 + 0.03);
    g.add(vent);
    return g;
  }

  if (fx.kind === 'hydrant') {
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.2 });
    mats.extraDisposables.push(redMat);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.45, 0.36), isSelected ? mats.selectedMat : redMat);
    cab.position.y = 0.725;
    g.add(cab);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.62, 0.05), mats.glassMat);
    glass.position.set(0, 0.96, 0.19);
    g.add(glass);
    return g;
  }

  if (fx.kind === 'exit') {
    const origin = getStationOrigin(layout);
    const terrainCfg = getTerrainConfig(layout);
    let localGroundY = 0;
    if (terrainCfg.enabled && fid === 'B1') {
      const worldPt = stationLocalToWorld(fx.x, fx.z, origin);
      localGroundY = getEffectiveGroundHeight(worldPt.x, worldPt.z, terrainCfg) - origin.y;
    }

    const isDeepBuried = terrainCfg.enabled && fid === 'B1' && localGroundY > 0.35;
    const isOverValley = terrainCfg.enabled && fid === 'B1' && localGroundY < -0.45;
    const canopyBaseY = isDeepBuried ? localGroundY : 0;

    // 地下大廳層出口基座
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 2.75, 4.6),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    box.position.y = canopyBaseY + 1.375;
    box.castShadow = !isGhost;
    g.add(box);

    const throatMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 });
    mats.extraDisposables.push(throatMat);
    const throat = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 2.35, 3.2),
      throatMat
    );
    throat.position.set(0, canopyBaseY + 1.18, 0.8);
    g.add(throat);

    // 山區深埋：從 B1 自動拉起垂直玻璃電扶梯／樓梯井道連接地表出口
    if (isDeepBuried) {
      const shaftH = localGroundY;
      const shaftCore = new THREE.Mesh(new THREE.BoxGeometry(4.0, shaftH, 4.4), mats.concreteMat);
      shaftCore.position.y = shaftH * 0.5;
      shaftCore.castShadow = !isGhost;
      shaftCore.receiveShadow = !isGhost;
      g.add(shaftCore);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.35, 5.2), mats.darkConcreteMat);
      collar.position.y = localGroundY - 0.08;
      g.add(collar);
    }

    // 低窪山谷：出入口底部自動落下支撐橋墩與基座，避免懸空
    if (isOverValley) {
      const pierH = Math.abs(localGroundY) + 1.0;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.4, 5.2), mats.darkConcreteMat);
      deck.position.y = -0.2;
      g.add(deck);
      for (const px of [-1.8, 1.8]) {
        for (const pz of [-1.9, 1.9]) {
          const pier = new THREE.Mesh(
            new THREE.CylinderGeometry(0.26, 0.32, pierH, 8),
            mats.concreteMat
          );
          pier.position.set(px, -0.2 - pierH * 0.5, pz);
          pier.castShadow = !isGhost;
          g.add(pier);
        }
      }
    }

    // 玻璃採光雨棚（落在可行走地表 canopyBaseY 上）
    const canopyFrame = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.22, 5.9), mats.darkConcreteMat);
    canopyFrame.position.set(0, canopyBaseY + 2.95, 0.45);
    canopyFrame.castShadow = !isGhost;
    g.add(canopyFrame);
    const skylight = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.1, 4.5), mats.glassMat);
    skylight.position.set(0, canopyBaseY + 3.09, 0.45);
    skylight.renderOrder = 3;
    g.add(skylight);

    const accentHex = (fx.lineId ? lineColorMap.get(fx.lineId) : undefined) ?? Array.from(lineColorMap.values())[0] ?? '#0284c7';
    const tex = createExitSignTextureWithColor(fx.label ?? 'A', accentHex, mats.maxAniso);
    mats.extraDisposables.push(tex);
    const plaqueMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 });
    mats.extraDisposables.push(plaqueMat);
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(1.45, 1.45, 0.12),
      plaqueMat
    );
    plaque.position.set(0, canopyBaseY + 3.9, 2.85);
    g.add(plaque);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 10), mats.darkMetalMat);
    pole.position.set(0, canopyBaseY + 3.3, 2.85);
    g.add(pole);

    // §2.4 出入口強制接通站廳演算法：0.5m < d ≤ 80m 生成帶燈帶密封通道，d > 80m 橘黃警示虛線
    if (fid === 'B1') {
      const edge = findNearestConcourseEdgePoint(layout, fx.x, fx.z);
      if (edge && !edge.inside && edge.dist > STATION_CONSTANTS.MIN_ENTRANCE_DIRECT_M) {
        const dx = edge.point.x - fx.x;
        const dz = edge.point.z - fx.z;
        const localRad = (fx.rotation * Math.PI) / 180;
        const cosR = Math.cos(localRad);
        const sinR = Math.sin(localRad);
        // g.rotation.y = -localRad，故世界差向量 (dx, dz) 轉回局部座標須反向旋轉 (+localRad)
        const ldx = dx * cosR + dz * sinR;
        const ldz = -dx * sinR + dz * cosR;

        if (edge.dist <= STATION_CONSTANTS.MAX_ENTRANCE_LINK_M) {
          const connLen = Math.hypot(dx, dz) + 1.4;
          const midX = ldx * 0.5;
          const midZ = ldz * 0.5;
          const ang = -Math.atan2(ldz, ldx);

          const corridor = new THREE.Group();
          corridor.position.set(midX, 0, midZ);
          corridor.rotation.y = ang;

          const cFloor = new THREE.Mesh(new THREE.BoxGeometry(connLen, SLAB_H, 4.0), mats.concreteMat);
          cFloor.position.y = -SLAB_H * 0.5;
          cFloor.receiveShadow = !isGhost;
          corridor.add(cFloor);

          for (const wz of [-1.85, 1.85]) {
            const cWall = new THREE.Mesh(new THREE.BoxGeometry(connLen, 2.6, 0.28), mats.concreteMat);
            cWall.position.set(0, 1.3, wz);
            cWall.castShadow = !isGhost;
            corridor.add(cWall);
            // 不鏽鋼踢腳線
            const baseboard = new THREE.Mesh(new THREE.BoxGeometry(connLen, 0.14, 0.06), mats.stainlessMat);
            baseboard.position.set(0, 0.07, wz > 0 ? wz - 0.16 : wz + 0.16);
            corridor.add(baseboard);
          }

          const cRoof = new THREE.Mesh(new THREE.BoxGeometry(connLen, 0.26, 4.2), mats.darkConcreteMat);
          cRoof.position.y = 2.65;
          cRoof.castShadow = !isGhost;
          corridor.add(cRoof);

          // 頂部線型照明燈帶
          const lightStripMat = new THREE.MeshStandardMaterial({
            color: 0xf8fafc,
            emissive: 0xe0f2fe,
            emissiveIntensity: 0.7,
            roughness: 0.25,
          });
          mats.extraDisposables.push(lightStripMat);
          const cLight = new THREE.Mesh(new THREE.BoxGeometry(Math.max(1, connLen - 0.8), 0.05, 0.26), lightStripMat);
          cLight.position.y = 2.49;
          corridor.add(cLight);

          g.add(corridor);
        } else {
          // 超過 80m：橘黃警示虛線（嚴禁出現孤立方塊）
          const warnGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0.25, 0),
            new THREE.Vector3(ldx, 0.25, ldz),
          ]);
          const warnLine = new THREE.Line(
            warnGeo,
            new THREE.LineDashedMaterial({ color: 0xf59e0b, dashSize: 2.0, gapSize: 1.2 })
          );
          warnLine.computeLineDistances();
          warnLine.userData.nonPickable = true;
          g.add(warnLine);
        }
      }
    }

    return g;
  }

  if (fx.kind === 'escalator') {
    const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 2.2;
    const run = hasLowerVisible ? 10.8 : 4.6;
    const slopeLen = Math.hypot(run, drop);
    const slopeAngle = Math.atan2(drop, run);

    // 井道側邊細框收邊（不加實心橫板蓋住扶梯開口）
    for (const sz of [-1.06, 1.06]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(run, 0.1, 0.12), mats.darkMetalMat);
      curb.position.set(0, -0.02, sz);
      curb.renderOrder = 5;
      g.add(curb);
    }

    const combTop = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.05, 1.75), mats.yellowCombMat);
    combTop.position.set(-run * 0.5, 0.025, 0);
    combTop.renderOrder = 5;
    g.add(combTop);

    const flight = new THREE.Group();
    flight.position.set(0, -drop * 0.5, 0);
    flight.rotation.z = -slopeAngle;

    const truss = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.58, 1.94),
      isSelected ? mats.selectedMat : mats.darkMetalMat
    );
    truss.castShadow = !isGhost;
    truss.renderOrder = 5;
    flight.add(truss);

    const stepCount = hasLowerVisible ? 16 : 7;
    const stepGeo = new THREE.BoxGeometry((slopeLen * 0.9) / stepCount, 0.16, 1.42);
    for (let i = 0; i < stepCount; i += 1) {
      const t = (i / Math.max(1, stepCount - 1) - 0.5) * slopeLen * 0.86;
      const st = new THREE.Mesh(stepGeo, mats.stainlessMat);
      st.position.set(t, 0.34, 0);
      st.rotation.z = slopeAngle;
      st.renderOrder = 5;
      flight.add(st);
    }

    for (const sz of [-0.86, 0.86]) {
      const glass = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.96, 0.07), mats.glassMat);
      glass.position.set(0, 0.8, sz);
      glass.renderOrder = 6;
      flight.add(glass);

      const handrail = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.3, 0.14, 0.16), mats.rubberMat);
      handrail.position.set(0, 1.3, sz);
      handrail.renderOrder = 5;
      flight.add(handrail);
    }
    g.add(flight);

    if (hasLowerVisible) {
      const combBot = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.05, 1.75), mats.yellowCombMat);
      combBot.position.set(run * 0.5, -drop + 0.025, 0);
      combBot.renderOrder = 5;
      g.add(combBot);
    }
    return g;
  }

  if (fx.kind === 'stairs') {
    const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 2.0;
    const run = hasLowerVisible ? 9.8 : 4.2;
    const slopeLen = Math.hypot(run, drop);
    const slopeAngle = Math.atan2(drop, run);

    const flight = new THREE.Group();
    flight.position.set(0, -drop * 0.5, 0);
    flight.rotation.z = -slopeAngle;

    const waist = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.44, 2.24),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    waist.castShadow = !isGhost;
    waist.renderOrder = 5;
    flight.add(waist);

    const stepCount = hasLowerVisible ? 15 : 6;
    const treadGeo = new THREE.BoxGeometry((slopeLen * 0.92) / stepCount, 0.18, 2.1);
    for (let i = 0; i < stepCount; i += 1) {
      const t = (i / Math.max(1, stepCount - 1) - 0.5) * slopeLen * 0.88;
      const tread = new THREE.Mesh(treadGeo, mats.stainlessMat);
      tread.position.set(t, 0.28, 0);
      tread.rotation.z = slopeAngle;
      tread.renderOrder = 5;
      flight.add(tread);
    }

    for (const sz of [-1.04, 1.04]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.09, 0.09), mats.darkMetalMat);
      rail.position.set(0, 1.15, sz);
      rail.renderOrder = 5;
      flight.add(rail);
      for (const px of [-slopeLen * 0.42, 0, slopeLen * 0.42]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.95, 0.08), mats.darkMetalMat);
        post.position.set(px, 0.65, sz);
        post.rotation.z = slopeAngle;
        post.renderOrder = 5;
        flight.add(post);
      }
    }
    g.add(flight);
    return g;
  }

  // elevator glass shaft spanning floor-to-floor
  const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 0;
  const shaftH = drop + 3.15;
  const w = 2.65;
  const d = 2.65;

  const liftG = new THREE.Group();
  liftG.position.y = -drop;

  const collar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.36, 0.14, d + 0.36), mats.darkMetalMat);
  collar.position.y = drop - 0.04;
  collar.renderOrder = 5;
  liftG.add(collar);

  const glassShaft = new THREE.Mesh(new THREE.BoxGeometry(w, shaftH, d), mats.liftGlassMat);
  glassShaft.position.y = shaftH * 0.5;
  glassShaft.renderOrder = 6;
  liftG.add(glassShaft);

  for (const mx of [-w * 0.5, w * 0.5]) {
    for (const mz of [-d * 0.5, d * 0.5]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, shaftH + 0.1, 0.16),
        isSelected ? mats.selectedMat : mats.darkMetalMat
      );
      post.position.set(mx, shaftH * 0.5, mz);
      post.renderOrder = 5;
      liftG.add(post);
    }
  }

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 2.28, d * 0.78), mats.stainlessMat);
  cabin.position.y = drop > 0 ? drop * 0.5 + 1.14 : 1.14;
  cabin.renderOrder = 5;
  liftG.add(cabin);

  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.28, 0.24, d + 0.28), mats.darkMetalMat);
  roofCap.position.y = shaftH + 0.12;
  roofCap.renderOrder = 5;
  liftG.add(roofCap);

  g.add(liftG);
  return g;
}

/**
 * §4.2 編組長度標尺（6B / 8B / 6A / 8A 半透明車體包絡框與車門對齊刻度）
 */
export function buildFormationRulerGroup(
  layout: FreeformStationLayout,
  preset: TrainFormationPreset
): THREE.Group | null {
  if (preset === 'off') return null;
  const spec = FORMATION_SPECS[preset];
  const group = new THREE.Group();
  group.name = 'formation-ruler-group';

  const bodyMat = new THREE.MeshBasicMaterial({
    color: 0x0ea5e9,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x0284c7,
    transparent: true,
    opacity: 0.72,
  });
  const tickMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

  const b2Tracks = layout.tracks.filter((t) => t.floor === 'B2' && t.points.length >= 2);
  const track = b2Tracks[0] ?? layout.tracks[0];
  if (!track) return null;
  const floorY = getFloorY(track.floor);
  const curve = buildTrackCurve(track.points);
  const midPt = curve.getPointAt(0.5);
  const midTan = curve.getTangentAt(0.5).normalize();

  const rulerG = new THREE.Group();
  rulerG.position.set(midPt.x, floorY - TRACK_DROP_M + STATION_CONSTANTS.OFFSET_RAIL_BOTTOM + RAIL_HEIGHT_M, midPt.z);
  rulerG.rotation.y = Math.atan2(midTan.x, midTan.z);

  const carGap = 0.6;
  const startZ = -spec.totalLength * 0.5;
  for (let c = 0; c < spec.cars; c += 1) {
    const cz = startZ + c * (spec.carLength + carGap) + spec.carLength * 0.5;
    const carGeo = new THREE.BoxGeometry(spec.width, 3.3, spec.carLength);
    const carMesh = new THREE.Mesh(carGeo, bodyMat);
    carMesh.position.set(0, 1.85, cz);
    carMesh.userData.nonPickable = true;
    rulerG.add(carMesh);

    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(carGeo), edgeMat);
    wire.position.copy(carMesh.position);
    wire.userData.nonPickable = true;
    rulerG.add(wire);

    // 車門對齊刻度（每節車廂 4 對門）
    for (let d = 0; d < 4; d += 1) {
      const dz = cz - spec.carLength * 0.36 + (d * spec.carLength * 0.72) / 3;
      const tick = new THREE.Mesh(new THREE.BoxGeometry(spec.width + 0.75, 0.1, 0.22), tickMat);
      tick.position.set(0, 0.75, dz);
      tick.userData.nonPickable = true;
      rulerG.add(tick);
    }
  }

  group.add(rulerG);
  return group;
}

/**
 * §2.3 選取樓板時的 3D 頂點控制球與邊中點新增頂點菱形桿
 */
export function buildSlabEditHandlesGroup(slab: FreeformSlab): THREE.Group {
  const g = new THREE.Group();
  g.name = 'slab-edit-handles';
  const fy = getFloorY(slab.floor) + 0.22;

  const vertGeo = new THREE.SphereGeometry(0.46, 14, 14);
  const vertMat = new THREE.MeshBasicMaterial({ color: 0x0284c7 });
  const midGeo = new THREE.OctahedronGeometry(0.32, 0);
  const midMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });

  const pts = slab.points;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];

    const vHandle = new THREE.Mesh(vertGeo, vertMat);
    vHandle.position.set(a.x, fy, a.z);
    vHandle.userData.handleType = 'slab-vertex';
    vHandle.userData.slabId = slab.id;
    vHandle.userData.vertexIndex = i;
    g.add(vHandle);

    const mHandle = new THREE.Mesh(midGeo, midMat);
    mHandle.position.set((a.x + b.x) * 0.5, fy, (a.z + b.z) * 0.5);
    mHandle.userData.handleType = 'slab-midpoint';
    mHandle.userData.slabId = slab.id;
    mHandle.userData.afterIndex = i;
    g.add(mHandle);
  }
  return g;
}
