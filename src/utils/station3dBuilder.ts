import * as THREE from 'three';
import type {
  FreeformFixture,
  FreeformSlab,
  FreeformStationLayout,
  FreeformSwitch,
  FreeformTrack,
  MetroLine,
  StationFloorId,
  StationVec2,
} from '../types/metro';
import {
  buildSwitchCurves,
  buildTrackCurve,
  FLOOR_HEIGHT_M,
  getFloorIndex,
  getFloorY,
  pointInPolygon,
  RAIL_GAUGE_M,
  SLAB_THICK_M,
  TRACK_BED_WIDTH_M,
  TRACK_DROP_M,
} from './stationInteriorFreeform';

export type StationCutawayMode = 'all' | 'ghost-upper' | 'single';

export interface BuildStationOptions {
  layout: FreeformStationLayout;
  activeFloor: StationFloorId;
  servingLines: MetroLine[];
  cutawayMode: StationCutawayMode;
  selectedId?: string | null;
  maxAniso: number;
}

const FLOOR_ORDER: StationFloorId[] = ['B1', 'B2', 'B3'];

export function createInfiniteGridMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(600, 600, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColorMinor: { value: new THREE.Color('#c8d1dc') },
      uColorMajor: { value: new THREE.Color('#9aa8b8') },
      uCenter: { value: new THREE.Vector3(0, 0, 0) },
      uFadeDist: { value: 135.0 },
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
      uniform vec3 uCenter;
      uniform float uFadeDist;

      float gridFactor(vec2 coord, float scale) {
        vec2 p = coord / scale;
        vec2 grid = abs(fract(p - 0.5) - 0.5) / fwidth(p);
        float line = min(grid.x, grid.y);
        return 1.0 - min(line, 1.0);
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float minor = gridFactor(xz, 2.0);
        float major = gridFactor(xz, 10.0);

        float dist = length(xz - uCenter.xz);
        float fade = smoothstep(uFadeDist, uFadeDist * 0.28, dist);

        vec3 col = mix(uColorMinor, uColorMajor, major);
        float alpha = max(minor * 0.36, major * 0.65) * fade;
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

  // delicate architectural terrazzo chips
  for (let i = 0; i < 650; i += 1) {
    const px = (i * 97 + (i % 7) * 19) % size;
    const py = (i * 53 + (i % 11) * 13) % size;
    const r = 1 + (i % 3) * 0.6;
    ctx.fillStyle = i % 2 === 0 ? speckA : speckB;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // subtle large-format stone panel joints
  ctx.strokeStyle = seamHex;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, size - 1.5, size - 1.5);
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
  tex.repeat.set(0.18, 0.18);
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

function createExitSignTexture(label: string, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, 192, 192);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 164, 164);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 112px "Inter", "SF Pro Display", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 2), 96, 102);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 沿任意 3D 水平樣條曲線產生連續扁平帶狀網格（道床、鋼軌頂面、側緣護坎）。
 */
function buildCurveStripGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  width: number,
  thickness: number,
  offsetX: number,
  yTop: number,
  segments: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const half = width * 0.5;
  const yBot = yTop - thickness;
  const totalLen = Math.max(0.1, curve.getLength());

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

    const cx = p.x + right.x * offsetX;
    const cz = p.z + right.z * offsetX;

    const lx = cx - right.x * half;
    const lz = cz - right.z * half;
    const rx = cx + right.x * half;
    const rz = cz + right.z * half;

    // 4 vertices per cross-section: LT, RT, LB, RB
    positions.push(lx, yTop, lz);
    positions.push(rx, yTop, rz);
    positions.push(lx, yBot, lz);
    positions.push(rx, yBot, rz);

    const v = (t * totalLen) / 2.5;
    uvs.push(0, v, 1, v, 0, v, 1, v);

    if (i < segments) {
      const b = i * 4;
      const n = (i + 1) * 4;
      // top face
      indices.push(b, b + 1, n, b + 1, n + 1, n);
      // left side
      indices.push(b + 2, b, n + 2, b, n, n + 2);
      // right side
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
 * 帶真實厚度與拱頂倒角的混凝土隧道洞門 + 深邃弧形暗色襯砌筒身。
 */
function buildTunnelPortalGroup(
  point: THREE.Vector3,
  tangentOutward: THREE.Vector3,
  concreteMat: THREE.Material,
  darkConcreteMat: THREE.Material,
  tunnelInnerMat: THREE.Material,
  lineAccentMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(point.x, -TRACK_DROP_M, point.z);
  // rotate so local +Z points outward into the tunnel mountain/wall
  const angle = Math.atan2(tangentOutward.x, tangentOutward.z);
  g.rotation.y = angle;

  const innerR = 2.15;
  const wallH = 1.65;
  const headW = 6.2;
  const headH = wallH + innerR + 1.05;

  // thick beveled concrete headwall frame with arched cutout
  const shape = new THREE.Shape();
  shape.moveTo(-headW / 2, -0.3);
  shape.lineTo(-headW / 2, headH - 0.5);
  shape.lineTo(-headW / 2 + 0.5, headH);
  shape.lineTo(headW / 2 - 0.5, headH);
  shape.lineTo(headW / 2, headH - 0.5);
  shape.lineTo(headW / 2, -0.3);
  shape.lineTo(innerR, -0.3);
  shape.lineTo(innerR, wallH);
  shape.absarc(0, wallH, innerR, 0, Math.PI, false);
  shape.lineTo(-innerR, -0.3);
  shape.closePath();

  const portalGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.45,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 2,
    curveSegments: 24,
  });
  const portalMesh = new THREE.Mesh(portalGeo, concreteMat);
  portalMesh.castShadow = true;
  portalMesh.receiveShadow = true;
  g.add(portalMesh);

  // parapet coping cap across the top
  const cap = new THREE.Mesh(new THREE.BoxGeometry(headW + 0.3, 0.28, 1.85), darkConcreteMat);
  cap.position.set(0, headH + 0.12, 0.72);
  g.add(cap);

  // subtle colored line identifier band above arch crown
  const accent = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 0.12), lineAccentMat);
  accent.position.set(0, headH - 0.52, -0.15);
  g.add(accent);

  // deep recessed arched concrete tunnel barrel extending outward behind portal
  const barrelOuterShape = new THREE.Shape();
  barrelOuterShape.moveTo(-innerR - 0.22, -0.2);
  barrelOuterShape.lineTo(-innerR - 0.22, wallH);
  barrelOuterShape.absarc(0, wallH, innerR + 0.22, Math.PI, 0, true);
  barrelOuterShape.lineTo(innerR + 0.22, -0.2);
  barrelOuterShape.lineTo(innerR - 0.02, -0.2);
  barrelOuterShape.lineTo(innerR - 0.02, wallH);
  barrelOuterShape.absarc(0, wallH, innerR - 0.02, 0, Math.PI, false);
  barrelOuterShape.lineTo(-innerR + 0.02, -0.2);
  barrelOuterShape.closePath();

  const barrelGeo = new THREE.ExtrudeGeometry(barrelOuterShape, {
    depth: 5.5,
    bevelEnabled: false,
    curveSegments: 20,
  });
  const barrel = new THREE.Mesh(barrelGeo, tunnelInnerMat);
  barrel.position.z = 1.2;
  g.add(barrel);

  // deep recessed end cap far inside tunnel so you look into real depth, not a flat sticker
  const capShape = new THREE.Shape();
  capShape.moveTo(-innerR, -0.2);
  capShape.lineTo(-innerR, wallH);
  capShape.absarc(0, wallH, innerR, Math.PI, 0, true);
  capShape.lineTo(innerR, -0.2);
  capShape.closePath();
  const capEnd = new THREE.Mesh(
    new THREE.ShapeGeometry(capShape, 20),
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 1,
      side: THREE.DoubleSide,
    })
  );
  capEnd.position.z = 6.6;
  g.add(capEnd);

  return g;
}

function buildSlabShape(points: StationVec2[]): THREE.Shape | null {
  if (points.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, -points[0].z);
  for (let i = 1; i < points.length; i += 1) {
    shape.lineTo(points[i].x, -points[i].z);
  }
  shape.closePath();
  return shape;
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
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.geometry) geometries.add(m.geometry);
    if (m.material) {
      const arr = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of arr) {
        materials.add(mat);
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) textures.add(std.map);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());

  const extras = root.userData.extraDisposables as
    | Array<{ dispose: () => void }>
    | undefined;
  if (extras) extras.forEach((d) => d.dispose());
}

/**
 * 將完整的自由 3D 車站設計資料建構為精細的建築剖面 Three.js Group（1 unit = 1m）。
 */
export function buildFreeformStationGroup(options: BuildStationOptions): THREE.Group {
  const { layout, activeFloor, servingLines, cutawayMode, selectedId, maxAniso } = options;
  const root = new THREE.Group();
  const extraDisposables: Array<{ dispose: () => void }> = [];

  const lineColorMap = new Map<string, string>();
  for (const ln of servingLines) lineColorMap.set(ln.id, ln.color);

  const visibleFloors = FLOOR_ORDER.filter((fid) => {
    if (fid === 'B3' && !layout.hasB3) return false;
    if (cutawayMode === 'single') return fid === activeFloor;
    return true;
  });
  const activeIdx = getFloorIndex(activeFloor);

  // shared procedural textures
  const concourseTex = createTerrazzoTexture(
    '#eee8dc',
    '#d9d0c0',
    'rgba(148,136,118,0.14)',
    'rgba(255,255,255,0.28)',
    maxAniso
  );
  const paidTex = createTerrazzoTexture(
    '#e0e8f0',
    '#c7d3df',
    'rgba(100,116,139,0.12)',
    'rgba(255,255,255,0.32)',
    maxAniso
  );
  const platformTex = createTerrazzoTexture(
    '#e3e6eb',
    '#cdd2da',
    'rgba(100,116,139,0.12)',
    'rgba(255,255,255,0.24)',
    maxAniso
  );
  const tactileTex = createTactileTexture(maxAniso);
  extraDisposables.push(concourseTex, paidTex, platformTex, tactileTex);

  // shared materials
  const fasciaMat = new THREE.MeshStandardMaterial({
    color: 0x5c6672,
    roughness: 0.85,
    metalness: 0.06,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xd6dce3,
    roughness: 0.82,
    metalness: 0.04,
  });
  const darkConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.82,
    metalness: 0.08,
  });
  const columnMat = new THREE.MeshStandardMaterial({
    color: 0xdde2e7,
    roughness: 0.78,
    metalness: 0.04,
  });
  const ballastMat = new THREE.MeshStandardMaterial({
    color: 0x4c5664,
    roughness: 0.94,
    metalness: 0.02,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0x6b7582,
    roughness: 0.86,
    metalness: 0.05,
  });
  const sleeperMat = new THREE.MeshStandardMaterial({
    color: 0x8b95a3,
    roughness: 0.9,
    metalness: 0.04,
  });
  const fastenerMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.72,
  });
  const railSteelMat = new THREE.MeshStandardMaterial({
    color: 0xd5dde6,
    roughness: 0.24,
    metalness: 0.9,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd9dfe7,
    roughness: 0.28,
    metalness: 0.76,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x263140,
    roughness: 0.42,
    metalness: 0.58,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x18202c,
    roughness: 0.85,
    metalness: 0.04,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    roughness: 0.12,
    metalness: 0.04,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const liftGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc7d2fe,
    roughness: 0.14,
    metalness: 0.06,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const yellowCombMat = new THREE.MeshStandardMaterial({
    color: 0xe5c95c,
    roughness: 0.55,
    metalness: 0.05,
  });
  const ledGreenMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.7,
    roughness: 0.3,
  });
  const ledRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.7,
    roughness: 0.3,
  });
  const selectedMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x0284c7,
    emissiveIntensity: 0.35,
    roughness: 0.4,
    transparent: true,
    opacity: 0.78,
  });
  const tunnelInnerMat = new THREE.MeshStandardMaterial({
    color: 0x263140,
    roughness: 0.92,
    metalness: 0.05,
  });
  extraDisposables.push(
    fasciaMat,
    concreteMat,
    darkConcreteMat,
    columnMat,
    ballastMat,
    curbMat,
    sleeperMat,
    fastenerMat,
    railSteelMat,
    stainlessMat,
    darkMetalMat,
    rubberMat,
    glassMat,
    liftGlassMat,
    yellowCombMat,
    ledGreenMat,
    ledRedMat,
    selectedMat,
    tunnelInnerMat
  );

  const sleeperMatrices: THREE.Matrix4[] = [];
  const fastenerMatrices: THREE.Matrix4[] = [];
  const tempObj = new THREE.Object3D();

  const makeGhostMat = (base: THREE.MeshStandardMaterialParameters, isGhost: boolean, opacity = 0.2) => {
    const m = new THREE.MeshStandardMaterial(
      isGhost
        ? { ...base, transparent: true, opacity, depthWrite: false, roughness: 0.75 }
        : base
    );
    extraDisposables.push(m);
    return m;
  };

  // sample track points per floor for automatic tactile edge detection & column clearance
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

  for (const fid of visibleFloors) {
    const floorY = getFloorY(fid);
    const fidIdx = getFloorIndex(fid);
    const isGhost = cutawayMode === 'ghost-upper' && fidIdx < activeIdx;
    const floorGroup = new THREE.Group();
    floorGroup.position.y = floorY;

    const concourseMat = makeGhostMat({ map: concourseTex, roughness: 0.78, metalness: 0.02 }, isGhost, 0.16);
    const paidMat = makeGhostMat({ map: paidTex, roughness: 0.76, metalness: 0.02 }, isGhost, 0.16);
    const platformMat = makeGhostMat({ map: platformTex, roughness: 0.8, metalness: 0.03 }, isGhost, 0.18);
    const edgeFasciaMat = makeGhostMat({ color: 0x5c6672, roughness: 0.85, metalness: 0.06 }, isGhost, 0.22);
    const tactileMat = makeGhostMat(
      {
        map: tactileTex,
        roughness: 0.62,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      },
      isGhost,
      0.2
    );

    // 1) Free-form Polygon Floor Slabs (ExtrudeGeometry)
    const floorSlabs = layout.slabs.filter((s) => s.floor === fid);
    const floorTrackSamples = trackSamplesByFloor.get(fid) ?? [];

    for (const slab of floorSlabs) {
      const shape = buildSlabShape(slab.points);
      if (!shape) continue;

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: SLAB_THICK_M,
        bevelEnabled: false,
      });
      geo.rotateX(-Math.PI / 2);
      // slight lift for 'paid' zone overlay on top of B1 concourse to prevent z-fighting
      const yLift = slab.kind === 'paid' ? 0.035 : 0;
      const thickOffset = slab.kind === 'paid' ? -0.14 : -SLAB_THICK_M;
      geo.translate(0, thickOffset + yLift, 0);

      const topMat =
        slab.kind === 'concourse'
          ? concourseMat
          : slab.kind === 'paid'
          ? paidMat
          : platformMat;

      const isSelected = selectedId === slab.id;
      const mesh = new THREE.Mesh(
        geo,
        isSelected ? [selectedMat, edgeFasciaMat] : [topMat, edgeFasciaMat]
      );
      mesh.receiveShadow = !isGhost;
      mesh.castShadow = !isGhost;
      tagEntity(mesh, slab.id, 'slab', fid);
      floorGroup.add(mesh);

      // crisp wireframe outline when selected
      if (isSelected) {
        const edges = new THREE.EdgesGeometry(geo, 20);
        const line = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0x0369a1 })
        );
        floorGroup.add(line);
      }

      // automatic yellow tactile paving safety strip along edges adjacent to tracks
      if (!isGhost && slab.kind === 'platform' && floorTrackSamples.length > 0) {
        for (let i = 0; i < slab.points.length; i += 1) {
          const a = slab.points[i];
          const b = slab.points[(i + 1) % slab.points.length];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (segLen < 1.5) continue;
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
            // push inward into polygon
            if (!pointInPolygon(midX + nx * 0.4, midZ + nz * 0.4, slab.points)) {
              nx = -nx;
              nz = -nz;
            }
            const strip = new THREE.Mesh(
              new THREE.BoxGeometry(Math.max(0.5, segLen - 0.6), 0.03, 0.52),
              tactileMat
            );
            strip.position.set(midX + nx * 0.55, 0.02, midZ + nz * 0.55);
            strip.rotation.y = -Math.atan2(tz, tx);
            floorGroup.add(strip);
          }
        }
      }
    }

    // 2) Continuous Free-form Spline Tracks + Recessed Roadbed + Tunnel Portals
    const floorTracks = layout.tracks.filter((t) => t.floor === fid && t.points.length >= 2);
    for (const tr of floorTracks) {
      const curve = buildTrackCurve(tr.points);
      const len = curve.getLength();
      const segs = Math.max(18, Math.min(180, Math.round(len * 1.4)));
      const lineHex = lineColorMap.get(tr.lineId) ?? '#0284c7';
      const isSelected = selectedId === tr.id;

      const accentMat = new THREE.MeshStandardMaterial({
        color: isSelected ? '#0284c7' : lineHex,
        emissive: isSelected ? '#0284c7' : '#000000',
        emissiveIntensity: isSelected ? 0.35 : 0,
        roughness: 0.48,
        metalness: 0.12,
      });
      extraDisposables.push(accentMat);

      const trackGroup = new THREE.Group();

      // recessed continuous concrete roadbed trough
      const bedGeo = buildCurveStripGeometry(curve, TRACK_BED_WIDTH_M, 0.28, 0, -TRACK_DROP_M, segs);
      const bedMesh = new THREE.Mesh(bedGeo, isSelected ? selectedMat : ballastMat);
      bedMesh.receiveShadow = !isGhost;
      trackGroup.add(bedMesh);

      // left & right raised concrete trough curbs
      for (const side of [-1, 1]) {
        const curbGeo = buildCurveStripGeometry(
          curve,
          0.22,
          TRACK_DROP_M * 0.65,
          side * (TRACK_BED_WIDTH_M * 0.5 - 0.08),
          -TRACK_DROP_M * 0.35,
          segs
        );
        const curb = new THREE.Mesh(curbGeo, curbMat);
        curb.receiveShadow = !isGhost;
        trackGroup.add(curb);
      }

      // subtle colored line identifier stripe along roadbed shoulders
      const stripeGeo = buildCurveStripGeometry(
        curve,
        0.22,
        0.04,
        0,
        -TRACK_DROP_M + 0.02,
        segs
      );
      trackGroup.add(new THREE.Mesh(stripeGeo, accentMat));

      // dual brushed metallic parallel steel rails (1.435m standard gauge)
      for (const side of [-1, 1]) {
        const railGeo = buildCurveStripGeometry(
          curve,
          0.11,
          0.16,
          side * (RAIL_GAUGE_M * 0.5),
          -TRACK_DROP_M + 0.22,
          segs
        );
        trackGroup.add(new THREE.Mesh(railGeo, railSteelMat));
      }

      // instanced concrete sleepers & rail fastener tie plates perpendicular to spline tangent
      if (!isGhost) {
        const sleeperStep = 0.95;
        const count = Math.max(2, Math.floor(len / sleeperStep));
        for (let i = 0; i <= count; i += 1) {
          const t = i / count;
          const p = curve.getPointAt(t);
          const tan = curve.getTangentAt(t).normalize();
          const yaw = Math.atan2(tan.x, tan.z);
          const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

          tempObj.position.set(p.x, floorY - TRACK_DROP_M + 0.06, p.z);
          tempObj.rotation.set(0, yaw, 0);
          tempObj.scale.set(1, 1, 1);
          tempObj.updateMatrix();
          sleeperMatrices.push(tempObj.matrix.clone());

          for (const side of [-1, 1]) {
            const ox = right.x * side * (RAIL_GAUGE_M * 0.5);
            const oz = right.z * side * (RAIL_GAUGE_M * 0.5);
            tempObj.position.set(p.x + ox, floorY - TRACK_DROP_M + 0.12, p.z + oz);
            tempObj.rotation.set(0, yaw, 0);
            tempObj.scale.set(1, 1, 1);
            tempObj.updateMatrix();
            fastenerMatrices.push(tempObj.matrix.clone());
          }
        }
      }

      // thick chamfered arched concrete tunnel portals at track ends
      if (tr.hasStartPortal) {
        const p0 = curve.getPointAt(0);
        const t0 = curve.getTangentAt(0).normalize().negate();
        trackGroup.add(
          buildTunnelPortalGroup(p0, t0, concreteMat, darkConcreteMat, tunnelInnerMat, accentMat)
        );
      }
      if (tr.hasEndPortal) {
        const p1 = curve.getPointAt(1);
        const t1 = curve.getTangentAt(1).normalize();
        trackGroup.add(
          buildTunnelPortalGroup(p1, t1, concreteMat, darkConcreteMat, tunnelInnerMat, accentMat)
        );
      }

      tagEntity(trackGroup, tr.id, 'track', fid);
      floorGroup.add(trackGroup);
    }

    // 3) Real Smooth S-curve Crossovers / Scissors / Turnouts
    const floorSwitches = layout.switches.filter((sw) => sw.floor === fid);
    for (const sw of floorSwitches) {
      const curves = buildSwitchCurves(sw, layout.tracks);
      if (curves.length === 0) continue;
      const isSelected = selectedId === sw.id;
      const swGroup = new THREE.Group();

      for (const curve of curves) {
        const len = curve.getLength();
        const segs = Math.max(16, Math.round(len * 2));

        // connecting concrete roadbed apron
        const apronGeo = buildCurveStripGeometry(
          curve,
          TRACK_BED_WIDTH_M * 0.78,
          0.22,
          0,
          -TRACK_DROP_M - 0.01,
          segs
        );
        swGroup.add(new THREE.Mesh(apronGeo, isSelected ? selectedMat : ballastMat));

        // dual continuous steel rails merging smoothly
        for (const side of [-1, 1]) {
          const rGeo = buildCurveStripGeometry(
            curve,
            0.105,
            0.155,
            side * (RAIL_GAUGE_M * 0.5),
            -TRACK_DROP_M + 0.225,
            segs
          );
          swGroup.add(new THREE.Mesh(rGeo, railSteelMat));
        }

        // switch timber/concrete bearers
        if (!isGhost) {
          const cnt = Math.max(4, Math.floor(len / 1.0));
          for (let i = 1; i < cnt; i += 1) {
            const t = i / cnt;
            const p = curve.getPointAt(t);
            const tan = curve.getTangentAt(t).normalize();
            const yaw = Math.atan2(tan.x, tan.z);
            tempObj.position.set(p.x, floorY - TRACK_DROP_M + 0.055, p.z);
            tempObj.rotation.set(0, yaw, 0);
            tempObj.scale.set(1.08, 1, 1);
            tempObj.updateMatrix();
            sleeperMatrices.push(tempObj.matrix.clone());
          }
        }
      }

      // crisp frog diamond plate on scissors crossover intersection
      if (sw.kind === 'scissors' && curves.length === 2) {
        const c0 = curves[0].getPointAt(0.5);
        const c1 = curves[1].getPointAt(0.5);
        const frog = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 0.08, 1.15),
          fastenerMat
        );
        frog.position.set((c0.x + c1.x) * 0.5, -TRACK_DROP_M + 0.14, (c0.z + c1.z) * 0.5);
        frog.rotation.y = Math.PI / 4;
        swGroup.add(frog);
      }

      tagEntity(swGroup, sw.id, 'switch', fid);
      floorGroup.add(swGroup);
    }

    // 4) Continuous Free-form Fixtures (rotated cleanly 0°–360° & flush with floorY)
    const floorFixtures = layout.fixtures.filter((f) => f.floor === fid);
    for (const fx of floorFixtures) {
      const fxGroup = buildFixtureGroup(fx, layout, fid, activeFloor, visibleFloors, isGhost, lineColorMap, selectedId === fx.id, {
        concreteMat,
        darkConcreteMat,
        stainlessMat,
        darkMetalMat,
        rubberMat,
        glassMat,
        liftGlassMat,
        yellowCombMat,
        ledGreenMat,
        ledRedMat,
        selectedMat,
        extraDisposables,
        maxAniso,
      });
      tagEntity(fxGroup, fx.id, 'fixture', fid);
      floorGroup.add(fxGroup);
    }

    root.add(floorGroup);
  }

  // 5) Slender Fair-Faced Concrete Structural Columns connecting overlapping slabs
  if (cutawayMode !== 'single') {
    const colPairs: Array<[StationFloorId, StationFloorId]> = layout.hasB3
      ? [['B1', 'B2'], ['B2', 'B3']]
      : [['B1', 'B2']];
    const colGeo = new THREE.CylinderGeometry(0.32, 0.36, FLOOR_HEIGHT_M - SLAB_THICK_M * 0.8, 12);
    const capGeo = new THREE.CylinderGeometry(0.58, 0.34, 0.42, 12);
    extraDisposables.push(colGeo, capGeo);

    for (const [upperF, lowerF] of colPairs) {
      if (!visibleFloors.includes(upperF) || !visibleFloors.includes(lowerF)) continue;
      const upperSlabs = layout.slabs.filter((s) => s.floor === upperF);
      const lowerSlabs = layout.slabs.filter((s) => s.floor === lowerF);
      const upperY = getFloorY(upperF);
      const lowerTracks = trackSamplesByFloor.get(lowerF) ?? [];

      // structural bay rhythm: 10m grid inside overlap regions away from tracks/fixtures
      for (let gx = -24; gx <= 24; gx += 12) {
        for (let gz = -16; gz <= 16; gz += 8) {
          const inUpper = upperSlabs.some((s) => pointInPolygon(gx, gz, s.points));
          const inLower = lowerSlabs.some((s) => pointInPolygon(gx, gz, s.points));
          if (!inUpper || !inLower) continue;

          // keep clear of tracks
          const nearTrack = lowerTracks.some((p) => Math.hypot(p.x - gx, p.z - gz) < 2.2);
          if (nearTrack) continue;

          // keep clear of escalators/elevators/stairs
          const nearVert = layout.fixtures.some(
            (f) =>
              (f.floor === upperF || f.floor === lowerF) &&
              (f.kind === 'escalator' || f.kind === 'stairs' || f.kind === 'elevator') &&
              Math.hypot(f.x - gx, f.z - gz) < 3.4
          );
          if (nearVert) continue;

          const col = new THREE.Mesh(colGeo, columnMat);
          col.position.set(gx, upperY - FLOOR_HEIGHT_M * 0.5, gz);
          col.castShadow = true;
          col.receiveShadow = true;
          root.add(col);

          const capital = new THREE.Mesh(capGeo, columnMat);
          capital.position.set(gx, upperY - SLAB_THICK_M - 0.18, gz);
          root.add(capital);
        }
      }
    }
  }

  // 6) Batched InstancedMesh concrete sleepers & rail fasteners
  if (sleeperMatrices.length > 0) {
    const sleeperGeo = new THREE.BoxGeometry(2.38, 0.12, 0.24);
    const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
    for (let i = 0; i < sleeperMatrices.length; i += 1) {
      sleeperInst.setMatrixAt(i, sleeperMatrices[i]);
    }
    sleeperInst.instanceMatrix.needsUpdate = true;
    sleeperInst.computeBoundingSphere();
    sleeperInst.receiveShadow = true;
    root.add(sleeperInst);
    extraDisposables.push(sleeperGeo);
  }

  if (fastenerMatrices.length > 0) {
    const fGeo = new THREE.BoxGeometry(0.24, 0.05, 0.14);
    const fInst = new THREE.InstancedMesh(fGeo, fastenerMat, fastenerMatrices.length);
    for (let i = 0; i < fastenerMatrices.length; i += 1) {
      fInst.setMatrixAt(i, fastenerMatrices[i]);
    }
    fInst.instanceMatrix.needsUpdate = true;
    fInst.computeBoundingSphere();
    root.add(fInst);
    extraDisposables.push(fGeo);
  }

  root.userData.extraDisposables = extraDisposables;
  return root;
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
  ledRedMat: THREE.Material;
  selectedMat: THREE.Material;
  extraDisposables: Array<{ dispose: () => void }>;
  maxAniso: number;
}

function buildFixtureGroup(
  fx: FreeformFixture,
  layout: FreeformStationLayout,
  fid: StationFloorId,
  _activeFloor: StationFloorId,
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
        new THREE.BoxGeometry(0.26, 1.02, 1.48),
        isSelected ? mats.selectedMat : mats.stainlessMat
      );
      cab.position.set(lx, 0.51, 0);
      cab.castShadow = !isGhost;
      g.add(cab);

      const top = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 1.5), mats.darkMetalMat);
      top.position.set(lx, 1.04, 0);
      g.add(top);

      // crisp green/red directional LED dots
      const ledG = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.04), mats.ledGreenMat);
      ledG.position.set(lx, 0.78, 0.75);
      g.add(ledG);

      const ledR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.04), mats.ledRedMat);
      ledR.position.set(lx, 0.78, -0.75);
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
    const doorH = 2.38;
    const lineHex = (fx.lineId ? lineColorMap.get(fx.lineId) : undefined) ?? '#0ea5e9';
    const ledBandMat = new THREE.MeshStandardMaterial({
      color: lineHex,
      emissive: lineHex,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    mats.extraDisposables.push(ledBandMat);

    const sill = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 0.28), mats.darkMetalMat);
    sill.position.y = 0.07;
    g.add(sill);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(len - 0.1, doorH - 0.3, 0.07), mats.glassMat);
    glass.position.y = doorH * 0.5;
    glass.renderOrder = 3;
    g.add(glass);

    const mullionStep = 3.2;
    const mCount = Math.max(2, Math.round(len / mullionStep));
    for (let i = 0; i <= mCount; i += 1) {
      const mx = -len * 0.5 + (i / mCount) * len;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, doorH, 0.22),
        isSelected ? mats.selectedMat : mats.stainlessMat
      );
      m.position.set(mx, doorH * 0.5, 0);
      g.add(m);
    }

    const header = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.28, 0.34), mats.darkMetalMat);
    header.position.y = doorH + 0.08;
    g.add(header);

    const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, 0.38), ledBandMat);
    strip.position.y = doorH + 0.08;
    g.add(strip);
    return g;
  }

  if (fx.kind === 'exit') {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 2.75, 4.6),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    box.position.y = 1.375;
    box.castShadow = !isGhost;
    g.add(box);

    // dark stairwell throat opening
    const throat = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 2.35, 3.2),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 })
    );
    throat.position.set(0, 1.18, 0.8);
    g.add(throat);

    // sleek overhang architectural canopy
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(5.1, 0.3, 5.8),
      mats.darkConcreteMat
    );
    canopy.position.set(0, 2.95, 0.45);
    canopy.castShadow = !isGhost;
    g.add(canopy);

    // emerald metro exit badge plaque
    const tex = createExitSignTexture(fx.label ?? 'A', mats.maxAniso);
    mats.extraDisposables.push(tex);
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(1.45, 1.45, 0.12),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 })
    );
    plaque.position.set(0, 3.9, 2.85);
    g.add(plaque);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 10), mats.darkMetalMat);
    pole.position.set(0, 3.3, 2.85);
    g.add(pole);
    return g;
  }

  if (fx.kind === 'escalator') {
    const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 2.2;
    const run = hasLowerVisible ? 10.6 : 4.6;
    const slopeLen = Math.hypot(run, drop);
    const slopeAngle = Math.atan2(drop, run);

    // top & bottom yellow comb landing plates
    const combTop = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 1.7), mats.yellowCombMat);
    combTop.position.set(-run * 0.5, 0.02, 0);
    g.add(combTop);

    const flight = new THREE.Group();
    flight.position.set(0, -drop * 0.5, 0);
    flight.rotation.z = -slopeAngle;

    const truss = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.58, 1.9),
      isSelected ? mats.selectedMat : mats.darkMetalMat
    );
    truss.castShadow = !isGhost;
    flight.add(truss);

    // individual level metallic treads
    const stepCount = hasLowerVisible ? 16 : 7;
    const stepGeo = new THREE.BoxGeometry((slopeLen * 0.9) / stepCount, 0.16, 1.38);
    for (let i = 0; i < stepCount; i += 1) {
      const t = (i / Math.max(1, stepCount - 1) - 0.5) * slopeLen * 0.86;
      const st = new THREE.Mesh(stepGeo, mats.stainlessMat);
      st.position.set(t, 0.34, 0);
      st.rotation.z = slopeAngle;
      flight.add(st);
    }

    // glass balustrades + black rubber handrails
    for (const sz of [-0.84, 0.84]) {
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen, 0.96, 0.07),
        mats.glassMat
      );
      glass.position.set(0, 0.8, sz);
      glass.renderOrder = 4;
      flight.add(glass);

      const handrail = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen + 0.3, 0.14, 0.16),
        mats.rubberMat
      );
      handrail.position.set(0, 1.3, sz);
      flight.add(handrail);
    }
    g.add(flight);

    if (hasLowerVisible) {
      const combBot = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 1.7), mats.yellowCombMat);
      combBot.position.set(run * 0.5, -drop + 0.02, 0);
      g.add(combBot);
    }
    return g;
  }

  if (fx.kind === 'stairs') {
    const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 2.0;
    const run = hasLowerVisible ? 9.6 : 4.2;
    const slopeLen = Math.hypot(run, drop);
    const slopeAngle = Math.atan2(drop, run);

    const flight = new THREE.Group();
    flight.position.set(0, -drop * 0.5, 0);
    flight.rotation.z = -slopeAngle;

    const waist = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.42, 2.2),
      isSelected ? mats.selectedMat : mats.concreteMat
    );
    waist.castShadow = !isGhost;
    flight.add(waist);

    const stepCount = hasLowerVisible ? 15 : 6;
    const treadGeo = new THREE.BoxGeometry((slopeLen * 0.92) / stepCount, 0.18, 2.08);
    for (let i = 0; i < stepCount; i += 1) {
      const t = (i / Math.max(1, stepCount - 1) - 0.5) * slopeLen * 0.88;
      const tread = new THREE.Mesh(treadGeo, mats.stainlessMat);
      tread.position.set(t, 0.28, 0);
      tread.rotation.z = slopeAngle;
      flight.add(tread);
    }

    for (const sz of [-1.02, 1.02]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.09, 0.09), mats.darkMetalMat);
      rail.position.set(0, 1.15, sz);
      flight.add(rail);
      for (const px of [-slopeLen * 0.42, 0, slopeLen * 0.42]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.95, 0.08), mats.darkMetalMat);
        post.position.set(px, 0.65, sz);
        post.rotation.z = slopeAngle;
        flight.add(post);
      }
    }
    g.add(flight);
    return g;
  }

  // elevator glass shaft spanning floor-to-floor
  const drop = hasLowerVisible ? FLOOR_HEIGHT_M : 0;
  const shaftH = drop + 3.1;
  const w = 2.6;
  const d = 2.6;

  const liftG = new THREE.Group();
  liftG.position.y = -drop;

  const glassShaft = new THREE.Mesh(
    new THREE.BoxGeometry(w, shaftH, d),
    mats.liftGlassMat
  );
  glassShaft.position.y = shaftH * 0.5;
  glassShaft.renderOrder = 4;
  liftG.add(glassShaft);

  for (const mx of [-w * 0.5, w * 0.5]) {
    for (const mz of [-d * 0.5, d * 0.5]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, shaftH + 0.1, 0.16),
        isSelected ? mats.selectedMat : mats.darkMetalMat
      );
      post.position.set(mx, shaftH * 0.5, mz);
      liftG.add(post);
    }
  }

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(w * 0.78, 2.25, d * 0.78),
    mats.stainlessMat
  );
  cabin.position.y = drop > 0 ? drop * 0.52 + 1.125 : 1.125;
  liftG.add(cabin);

  const roofCap = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.25, 0.24, d + 0.25),
    mats.darkMetalMat
  );
  roofCap.position.y = shaftH + 0.12;
  liftG.add(roofCap);

  g.add(liftG);
  return g;
}
