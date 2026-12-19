import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  MetroLine,
  StationFloorId,
  StationInteriorCell,
  StationInteriorFloorLayout,
  StationInteriorLayout,
} from '../types/metro';
import {
  cellKey,
  INTERIOR_GRID_COLS,
  INTERIOR_GRID_ROWS,
  parseCellKey,
} from '../utils/stationInterior';

export type StationCutawayMode = 'all' | 'ghost-upper' | 'single';

interface StationInterior3DViewProps {
  layout: StationInteriorLayout;
  activeFloor: StationFloorId;
  servingLines: MetroLine[];
  cutawayMode: StationCutawayMode;
  resetCameraSignal?: number;
}

const CELL = 1.65;
const SLAB_THICK = 0.28;
const FLOOR_HEIGHT = 2.65;
const TRACK_DROP = 0.52;
const FLOOR_ORDER: StationFloorId[] = ['B1', 'B2', 'B3'];

function getFloorY(fid: StationFloorId): number {
  if (fid === 'B1') return 0;
  if (fid === 'B2') return -FLOOR_HEIGHT;
  return -FLOOR_HEIGHT * 2;
}

function getFloorIndex(fid: StationFloorId): number {
  return fid === 'B1' ? 0 : fid === 'B2' ? 1 : 2;
}

function cellToWorld(x: number, y: number, cols: number, rows: number): [number, number] {
  const wx = (x - (cols - 1) / 2) * CELL;
  const wz = (y - (rows - 1) / 2) * CELL;
  return [wx, wz];
}

function isWalkableSlab(cell?: StationInteriorCell): boolean {
  if (!cell) return false;
  return (
    cell.kind === 'floor' ||
    cell.kind === 'paid-floor' ||
    cell.kind === 'gate' ||
    cell.kind === 'psd' ||
    cell.kind === 'exit'
  );
}

function isCutoutCell(cell?: StationInteriorCell): boolean {
  if (!cell) return false;
  return cell.kind === 'escalator' || cell.kind === 'stairs' || cell.kind === 'elevator';
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const str = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(str);
    }
  } catch {
    // ignore
  }
  return false;
}

function createTileTexture(
  baseHex: string,
  groutHex: string,
  speckHex: string,
  divisions: number,
  maxAniso: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // subtle architectural stone variation
  ctx.fillStyle = speckHex;
  for (let i = 0; i < 420; i += 1) {
    const px = ((i * 73) % size);
    const py = ((i * 137) % size);
    const s = 1 + (i % 3);
    ctx.fillRect(px, py, s, s);
  }

  // tile grout grid
  ctx.strokeStyle = groutHex;
  ctx.lineWidth = 2;
  const step = size / divisions;
  for (let i = 0; i <= divisions; i += 1) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTactileTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e7c95c';
  ctx.fillRect(0, 0, 128, 32);

  // raised tactile dots pattern
  ctx.fillStyle = '#d1ae38';
  for (let y = 7; y <= 25; y += 9) {
    for (let x = 8; x < 128; x += 12) {
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#f2dc83';
  for (let y = 6; y <= 24; y += 9) {
    for (let x = 7; x < 128; x += 12) {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTrackBedTexture(lineHex: string, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const base = new THREE.Color(lineHex);
  const darkBed = base.clone().lerp(new THREE.Color('#13222e'), 0.36);
  const edgeTint = base.clone().lerp(new THREE.Color('#0f172a'), 0.58);

  ctx.fillStyle = `#${darkBed.getHexString()}`;
  ctx.fillRect(0, 0, 256, 256);

  // outer shoulder shading
  ctx.fillStyle = `#${edgeTint.getHexString()}`;
  ctx.fillRect(0, 0, 256, 26);
  ctx.fillRect(0, 230, 256, 26);

  // concrete sleepers/ballast stripes subtle backdrop
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let x = 14; x < 256; x += 48) {
    ctx.fillRect(x, 34, 16, 188);
  }

  // crisp directional chevron arrow pointing +X
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(80, 128);
  ctx.lineTo(174, 128);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(138, 86);
  ctx.lineTo(182, 128);
  ctx.lineTo(138, 170);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createExitSignTexture(label: string, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#047857';
  ctx.fillRect(0, 0, 192, 192);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 164, 164);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 116px "Inter", "SF Pro Display", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 2), 96, 102);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function findNearestTrackColor(
  floor: StationInteriorFloorLayout,
  x: number,
  y: number,
  lineColorMap: Map<string, string>
): string {
  let bestDist = Infinity;
  let bestColor = '#0ea5e9';
  for (const [k, cell] of Object.entries(floor.cells)) {
    if (cell.kind !== 'track') continue;
    const p = parseCellKey(k);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestDist) {
      bestDist = d;
      bestColor = (cell.lineId ? lineColorMap.get(cell.lineId) : undefined) ?? '#0d9488';
    }
  }
  return bestColor;
}

function disposeGroup(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        materials.add(m);
        const std = m as THREE.MeshStandardMaterial;
        if (std.map) textures.add(std.map);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());

  const extras = group.userData.extraDisposables as
    | Array<{ dispose: () => void }>
    | undefined;
  if (extras) {
    extras.forEach((item) => item.dispose());
  }
}

function buildStationGroup(
  layout: StationInteriorLayout,
  activeFloor: StationFloorId,
  servingLines: MetroLine[],
  cutawayMode: StationCutawayMode,
  maxAniso: number
): THREE.Group {
  const root = new THREE.Group();
  const lineColorMap = new Map<string, string>();
  for (const ln of servingLines) lineColorMap.set(ln.id, ln.color);

  const visibleFloors = FLOOR_ORDER.filter((fid) => {
    if (fid === 'B3' && !layout.hasB3) return false;
    if (!layout.floors[fid]) return false;
    if (cutawayMode === 'single') return fid === activeFloor;
    return true;
  });

  // shared procedural textures
  const b1TileTex = createTileTexture('#efe6d6', '#ddd0b9', 'rgba(120,100,72,0.05)', 2, maxAniso);
  const b1PaidTex = createTileTexture('#e3ebf2', '#cad6e2', 'rgba(71,85,105,0.04)', 2, maxAniso);
  const platTileTex = createTileTexture('#dfe3e8', '#c8ced6', 'rgba(71,85,105,0.05)', 2, maxAniso);
  const tactileTex = createTactileTexture(maxAniso);

  // cache track bed textures per line color
  const trackTexCache = new Map<string, THREE.CanvasTexture>();
  const getTrackTex = (hex: string) => {
    let tex = trackTexCache.get(hex);
    if (!tex) {
      tex = createTrackBedTexture(hex, maxAniso);
      trackTexCache.set(hex, tex);
    }
    return tex;
  };

  // shared architectural materials factory with ghost-upper support
  const makeMat = (
    params: THREE.MeshStandardMaterialParameters,
    isGhost: boolean,
    ghostOpacity = 0.2
  ) => {
    if (!isGhost) return new THREE.MeshStandardMaterial(params);
    return new THREE.MeshStandardMaterial({
      ...params,
      transparent: true,
      opacity: ghostOpacity,
      depthWrite: false,
      roughness: 0.78,
    });
  };

  const trackRimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85, metalness: 0.08 });
  const fasciaMat = new THREE.MeshStandardMaterial({ color: 0x2f3947, roughness: 0.84, metalness: 0.12 });
  const darkVoidMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.96,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const railSteelMat = new THREE.MeshStandardMaterial({ color: 0xd1d9e2, roughness: 0.24, metalness: 0.88 });
  const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9, metalness: 0.04 });
  const stainlessMat = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.28, metalness: 0.78 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.55 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85, metalness: 0.05 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xdde2e8, roughness: 0.78, metalness: 0.04 });
  const wallCapMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75, metalness: 0.1 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const elevatorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc7d2fe,
    roughness: 0.14,
    metalness: 0.06,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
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
  const yellowCombMat = new THREE.MeshStandardMaterial({
    color: 0xe6c85c,
    roughness: 0.55,
    metalness: 0.08,
  });

  // shared geometries
  const slabBoxGeo = new THREE.BoxGeometry(CELL, SLAB_THICK, CELL);
  const rimNSGeo = new THREE.BoxGeometry(CELL + 0.04, SLAB_THICK + 0.08, 0.08);
  const rimEWGeo = new THREE.BoxGeometry(0.08, SLAB_THICK + 0.08, CELL + 0.04);
  const tactileStripGeo = new THREE.BoxGeometry(CELL * 0.98, 0.032, 0.24);
  const trackBedGeo = new THREE.BoxGeometry(CELL, 0.14, CELL);
  const railGeo = new THREE.BoxGeometry(CELL, 0.08, 0.075);
  const sleeperGeo = new THREE.BoxGeometry(0.16, 0.055, CELL * 0.72);
  const trenchWallNSGeo = new THREE.BoxGeometry(CELL, TRACK_DROP + 0.08, 0.09);
  const trenchWallEWGeo = new THREE.BoxGeometry(0.09, TRACK_DROP + 0.08, CELL);

  // semicircular tunnel arch portal geometry
  const archShape = new THREE.Shape();
  archShape.moveTo(-CELL * 0.58, 0);
  archShape.lineTo(-CELL * 0.58, 1.35);
  archShape.lineTo(CELL * 0.58, 1.35);
  archShape.lineTo(CELL * 0.58, 0);
  archShape.lineTo(CELL * 0.44, 0);
  archShape.absarc(0, 0.55, CELL * 0.44, 0, Math.PI, false);
  archShape.lineTo(-CELL * 0.44, 0);
  archShape.closePath();
  const portalArchGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: 0.22,
    bevelEnabled: false,
    curveSegments: 16,
  });
  portalArchGeo.translate(0, 0, -0.11);

  const portalVoidShape = new THREE.Shape();
  portalVoidShape.moveTo(-CELL * 0.43, 0);
  portalVoidShape.absarc(0, 0.55, CELL * 0.43, Math.PI, 0, true);
  portalVoidShape.lineTo(CELL * 0.43, 0);
  portalVoidShape.closePath();
  const portalVoidGeo = new THREE.ShapeGeometry(portalVoidShape, 16);

  // accumulate sleepers across all visible track cells into one InstancedMesh
  const sleeperMatrices: THREE.Matrix4[] = [];
  const tempObj = new THREE.Object3D();

  // ground tray metrics
  let lowestVisibleY = 0;
  for (const fid of visibleFloors) {
    lowestVisibleY = Math.min(lowestVisibleY, getFloorY(fid));
  }

  // render each visible floor
  const activeIdx = getFloorIndex(activeFloor);
  for (const fid of visibleFloors) {
    const fl = layout.floors[fid]!;
    const cols = fl.cols || INTERIOR_GRID_COLS;
    const rows = fl.rows || INTERIOR_GRID_ROWS;
    const floorY = getFloorY(fid);
    const fidIdx = getFloorIndex(fid);
    const isGhost = cutawayMode === 'ghost-upper' && fidIdx < activeIdx;
    const nextFloorId: StationFloorId | null =
      fid === 'B1' ? 'B2' : fid === 'B2' && layout.hasB3 ? 'B3' : null;
    const prevFloorId: StationFloorId | null =
      fid === 'B3' ? 'B2' : fid === 'B2' ? 'B1' : null;
    const hasLowerVisible =
      nextFloorId !== null && visibleFloors.includes(nextFloorId);
    const hasUpperVisible =
      prevFloorId !== null && visibleFloors.includes(prevFloorId);

    const floorGroup = new THREE.Group();
    floorGroup.position.y = floorY;

    const concourseFloorMat = makeMat(
      { map: b1TileTex, roughness: 0.76, metalness: 0.02 },
      isGhost,
      0.16
    );
    const paidConcourseMat = makeMat(
      { map: b1PaidTex, roughness: 0.74, metalness: 0.02 },
      isGhost,
      0.16
    );
    const platformMat = makeMat(
      { map: platTileTex, roughness: 0.78, metalness: 0.03 },
      isGhost,
      0.18
    );
    const floorFasciaMat = makeMat(
      { color: 0x2f3947, roughness: 0.84, metalness: 0.12 },
      isGhost,
      0.22
    );
    const tactileMat = makeMat(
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

    const entries = Object.entries(fl.cells);

    for (const [key, cell] of entries) {
      const { x, y } = parseCellKey(key);
      const [wx, wz] = cellToWorld(x, y, cols, rows);
      const rotRad = -((cell.rotation ?? 0) * Math.PI) / 180;

      const cellN = fl.cells[cellKey(x, y - 1)];
      const cellS = fl.cells[cellKey(x, y + 1)];
      const cellW = fl.cells[cellKey(x - 1, y)];
      const cellE = fl.cells[cellKey(x + 1, y)];

      // 1) Floor & platform structural slabs
      const needsSlab =
        isWalkableSlab(cell) ||
        (isCutoutCell(cell) && !hasLowerVisible && cell.kind !== 'elevator');

      if (needsSlab) {
        let topMat = platformMat;
        if (fid === 'B1') {
          topMat =
            cell.kind === 'paid-floor' || cell.kind === 'gate'
              ? paidConcourseMat
              : concourseFloorMat;
        }
        const slab = new THREE.Mesh(slabBoxGeo, [
          floorFasciaMat,
          floorFasciaMat,
          topMat,
          floorFasciaMat,
          floorFasciaMat,
          floorFasciaMat,
        ]);
        slab.position.set(wx, -SLAB_THICK / 2, wz);
        slab.receiveShadow = !isGhost;
        slab.castShadow = !isGhost;
        floorGroup.add(slab);

        // exposed dark cutaway rim fascia on open perimeter sides
        const hasN = isWalkableSlab(cellN) || isCutoutCell(cellN) || cellN?.kind === 'wall';
        const hasS = isWalkableSlab(cellS) || isCutoutCell(cellS) || cellS?.kind === 'wall';
        const hasW = isWalkableSlab(cellW) || isCutoutCell(cellW) || cellW?.kind === 'wall';
        const hasE = isWalkableSlab(cellE) || isCutoutCell(cellE) || cellE?.kind === 'wall';

        if (!hasN) {
          const rim = new THREE.Mesh(rimNSGeo, floorFasciaMat);
          rim.position.set(wx, -SLAB_THICK / 2 + 0.02, wz - CELL / 2 - 0.01);
          floorGroup.add(rim);
        }
        if (!hasS) {
          const rim = new THREE.Mesh(rimNSGeo, floorFasciaMat);
          rim.position.set(wx, -SLAB_THICK / 2 + 0.02, wz + CELL / 2 + 0.01);
          floorGroup.add(rim);
        }
        if (!hasW) {
          const rim = new THREE.Mesh(rimEWGeo, floorFasciaMat);
          rim.position.set(wx - CELL / 2 - 0.01, -SLAB_THICK / 2 + 0.02, wz);
          floorGroup.add(rim);
        }
        if (!hasE) {
          const rim = new THREE.Mesh(rimEWGeo, floorFasciaMat);
          rim.position.set(wx + CELL / 2 + 0.01, -SLAB_THICK / 2 + 0.02, wz);
          floorGroup.add(rim);
        }

        // pale yellow tactile safety paving edge next to tracks or PSDs
        if (cell.kind === 'floor' || cell.kind === 'paid-floor') {
          const isEdgeN = cellN?.kind === 'track' || cellN?.kind === 'psd';
          const isEdgeS = cellS?.kind === 'track' || cellS?.kind === 'psd';
          const isEdgeW = cellW?.kind === 'track' || cellW?.kind === 'psd';
          const isEdgeE = cellE?.kind === 'track' || cellE?.kind === 'psd';

          if (isEdgeN) {
            const st = new THREE.Mesh(tactileStripGeo, tactileMat);
            st.position.set(wx, 0.018, wz - CELL / 2 + 0.16);
            floorGroup.add(st);
          }
          if (isEdgeS) {
            const st = new THREE.Mesh(tactileStripGeo, tactileMat);
            st.position.set(wx, 0.018, wz + CELL / 2 - 0.16);
            floorGroup.add(st);
          }
          if (isEdgeW) {
            const st = new THREE.Mesh(tactileStripGeo, tactileMat);
            st.rotation.y = Math.PI / 2;
            st.position.set(wx - CELL / 2 + 0.16, 0.018, wz);
            floorGroup.add(st);
          }
          if (isEdgeE) {
            const st = new THREE.Mesh(tactileStripGeo, tactileMat);
            st.rotation.y = Math.PI / 2;
            st.position.set(wx + CELL / 2 - 0.16, 0.018, wz);
            floorGroup.add(st);
          }
        }
      }

      // 2) Recessed Track Trench + Color-Coded Track Bed + Dual Metallic Rails + Portals
      if (cell.kind === 'track') {
        const lineHex =
          (cell.lineId ? lineColorMap.get(cell.lineId) : undefined) ?? '#0d9488';
        const bedMat = makeMat(
          { map: getTrackTex(lineHex), roughness: 0.78, metalness: 0.08 },
          isGhost,
          0.25
        );

        const trackHolder = new THREE.Group();
        trackHolder.position.set(wx, -TRACK_DROP, wz);
        trackHolder.rotation.y = rotRad;

        const bed = new THREE.Mesh(trackBedGeo, bedMat);
        bed.position.y = -0.07;
        bed.receiveShadow = !isGhost;
        trackHolder.add(bed);

        const railL = new THREE.Mesh(railGeo, railSteelMat);
        railL.position.set(0, 0.06, -0.34);
        trackHolder.add(railL);

        const railR = new THREE.Mesh(railGeo, railSteelMat);
        railR.position.set(0, 0.06, 0.34);
        trackHolder.add(railR);

        floorGroup.add(trackHolder);

        // instanced sleepers aligned with track orientation
        if (!isGhost) {
          for (const offset of [-0.52, 0, 0.52]) {
            tempObj.position.set(
              wx + Math.cos(rotRad) * offset,
              floorY - TRACK_DROP + 0.028,
              wz - Math.sin(rotRad) * offset
            );
            tempObj.rotation.set(0, rotRad, 0);
            tempObj.scale.set(1, 1, 1);
            tempObj.updateMatrix();
            sleeperMatrices.push(tempObj.matrix.clone());
          }
        }

        // concrete trough retaining walls adjacent to non-track sides
        if (cellN && cellN.kind !== 'track') {
          const wMesh = new THREE.Mesh(trenchWallNSGeo, trackRimMat);
          wMesh.position.set(wx, -TRACK_DROP / 2, wz - CELL / 2 + 0.02);
          floorGroup.add(wMesh);
        }
        if (cellS && cellS.kind !== 'track') {
          const wMesh = new THREE.Mesh(trenchWallNSGeo, trackRimMat);
          wMesh.position.set(wx, -TRACK_DROP / 2, wz + CELL / 2 - 0.02);
          floorGroup.add(wMesh);
        }
        if (cellW && cellW.kind !== 'track') {
          const wMesh = new THREE.Mesh(trenchWallEWGeo, trackRimMat);
          wMesh.position.set(wx - CELL / 2 + 0.02, -TRACK_DROP / 2, wz);
          floorGroup.add(wMesh);
        }
        if (cellE && cellE.kind !== 'track') {
          const wMesh = new THREE.Mesh(trenchWallEWGeo, trackRimMat);
          wMesh.position.set(wx + CELL / 2 - 0.02, -TRACK_DROP / 2, wz);
          floorGroup.add(wMesh);
        }

        // semicircular arched tunnel portals at outer track ends
        const isRotVert = (cell.rotation ?? 0) === 90 || (cell.rotation ?? 0) === 270;
        if (!isRotVert && (x === 0 || x === cols - 1)) {
          const portal = new THREE.Group();
          portal.position.set(
            x === 0 ? wx - CELL / 2 + 0.08 : wx + CELL / 2 - 0.08,
            -TRACK_DROP,
            wz
          );
          portal.rotation.y = x === 0 ? Math.PI / 2 : -Math.PI / 2;
          const arch = new THREE.Mesh(portalArchGeo, concreteMat);
          arch.castShadow = !isGhost;
          portal.add(arch);
          const voidPlane = new THREE.Mesh(portalVoidGeo, darkVoidMat);
          voidPlane.position.z = -0.06;
          portal.add(voidPlane);
          floorGroup.add(portal);
        } else if (isRotVert && (y === 0 || y === rows - 1)) {
          const portal = new THREE.Group();
          portal.position.set(
            wx,
            -TRACK_DROP,
            y === 0 ? wz - CELL / 2 + 0.08 : wz + CELL / 2 - 0.08
          );
          portal.rotation.y = y === 0 ? 0 : Math.PI;
          const arch = new THREE.Mesh(portalArchGeo, concreteMat);
          arch.castShadow = !isGhost;
          portal.add(arch);
          const voidPlane = new THREE.Mesh(portalVoidGeo, darkVoidMat);
          voidPlane.position.z = -0.06;
          portal.add(voidPlane);
          floorGroup.add(portal);
        }
      }

      // 3) Walls with dark cutaway cap coping
      if (cell.kind === 'wall') {
        const wallH = fid === 'B1' ? 1.18 : 1.05;
        const wallBody = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 0.94, wallH, CELL * 0.94),
          makeMat({ color: 0xe3e7ed, roughness: 0.78, metalness: 0.03 }, isGhost, 0.16)
        );
        wallBody.position.set(wx, wallH / 2 - 0.02, wz);
        wallBody.castShadow = !isGhost;
        wallBody.receiveShadow = !isGhost;
        floorGroup.add(wallBody);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 0.96, 0.08, CELL * 0.96),
          makeMat({ color: 0x334155, roughness: 0.75, metalness: 0.1 }, isGhost, 0.2)
        );
        cap.position.set(wx, wallH, wz);
        floorGroup.add(cap);
      }

      // 4) Ground Exit Portals (A/B/C/D...)
      if (cell.kind === 'exit') {
        const exitG = new THREE.Group();
        exitG.position.set(wx, 0, wz);
        exitG.rotation.y = rotRad;

        const baseBox = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 0.96, 0.92, CELL * 0.96),
          makeMat({ color: 0xe5e9ee, roughness: 0.75 }, isGhost, 0.22)
        );
        baseBox.position.y = 0.46;
        baseBox.castShadow = !isGhost;
        exitG.add(baseBox);

        // recessed stair throat opening
        const throat = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 0.62, 0.86, CELL * 0.66),
          darkVoidMat
        );
        throat.position.set(0, 0.44, 0.18);
        exitG.add(throat);

        // canopy overhang roof
        const canopy = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 1.12, 0.16, CELL * 1.16),
          makeMat({ color: 0x334155, roughness: 0.52, metalness: 0.25 }, isGhost, 0.22)
        );
        canopy.position.set(0, 1.06, 0.06);
        canopy.castShadow = !isGhost;
        exitG.add(canopy);

        // high-contrast exit letter sign plaque
        const signTex = createExitSignTexture(cell.exitLabel ?? 'A', maxAniso);
        const plaque = new THREE.Mesh(
          new THREE.BoxGeometry(0.68, 0.68, 0.08),
          new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 })
        );
        plaque.position.set(0, 1.48, 0.52);
        exitG.add(plaque);

        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, 0.45, 8),
          darkMetalMat
        );
        pole.position.set(0, 1.24, 0.52);
        exitG.add(pole);

        floorGroup.add(exitG);
      }

      // 5) Fare Gate Array (brushed stainless cabinets + red/green LEDs)
      if (cell.kind === 'gate') {
        const gateG = new THREE.Group();
        gateG.position.set(wx, 0, wz);
        gateG.rotation.y = rotRad;

        const offsets = [-0.46, 0, 0.46];
        for (const ox of offsets) {
          const cabinet = new THREE.Mesh(
            new THREE.BoxGeometry(0.18, 0.66, 0.94),
            stainlessMat
          );
          cabinet.position.set(ox, 0.33, 0);
          cabinet.castShadow = !isGhost;
          gateG.add(cabinet);

          const topCap = new THREE.Mesh(
            new THREE.BoxGeometry(0.19, 0.05, 0.95),
            darkMetalMat
          );
          topCap.position.set(ox, 0.67, 0);
          gateG.add(topCap);

          // tiny green/red directional LED dots
          const ledG = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.04), ledGreenMat);
          ledG.position.set(ox, 0.52, 0.47);
          gateG.add(ledG);

          const ledR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.04), ledRedMat);
          ledR.position.set(ox, 0.52, -0.47);
          gateG.add(ledR);
        }

        // glass flap barriers between cabinets
        for (const gx of [-0.23, 0.23]) {
          const flap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.46, 0.03), glassMat);
          flap.position.set(gx, 0.34, 0);
          flap.renderOrder = 3;
          gateG.add(flap);
        }

        floorGroup.add(gateG);
      }

      // 6) Platform Screen Doors (PSD) with line-color header LED band
      if (cell.kind === 'psd') {
        const psdColor = findNearestTrackColor(fl, x, y, lineColorMap);
        const psdLedMat = new THREE.MeshStandardMaterial({
          color: psdColor,
          emissive: psdColor,
          emissiveIntensity: 0.45,
          roughness: 0.32,
        });

        const psdG = new THREE.Group();
        psdG.position.set(wx, 0, wz);
        psdG.rotation.y = rotRad;

        const doorH = 1.32;
        const sill = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.98, 0.08, 0.16), darkMetalMat);
        sill.position.y = 0.04;
        psdG.add(sill);

        const pane = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.94, doorH - 0.18, 0.05), glassMat);
        pane.position.y = doorH / 2;
        pane.renderOrder = 3;
        psdG.add(pane);

        for (const px of [-CELL * 0.45, 0, CELL * 0.45]) {
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.08, doorH, 0.12), stainlessMat);
          mullion.position.set(px, doorH / 2, 0);
          psdG.add(mullion);
        }

        const header = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.98, 0.16, 0.18), darkMetalMat);
        header.position.y = doorH + 0.04;
        psdG.add(header);

        const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.94, 0.06, 0.21), psdLedMat);
        ledStrip.position.y = doorH + 0.04;
        psdG.add(ledStrip);

        floorGroup.add(psdG);
      }

      // 7) Inclined Escalators connecting floor-to-floor
      if (cell.kind === 'escalator') {
        const escG = new THREE.Group();
        escG.position.set(wx, 0, wz);
        escG.rotation.y = rotRad;

        const spanDrop = hasLowerVisible ? FLOOR_HEIGHT : 0.85;
        const runLen = hasLowerVisible ? CELL * 1.92 : CELL * 0.9;
        const slopeLen = Math.hypot(runLen, spanDrop);
        const slopeAngle = Math.atan2(spanDrop, runLen);

        // recessed floor opening rim frame on upper floor
        const frameRim = new THREE.Mesh(
          new THREE.BoxGeometry(CELL * 0.96, 0.09, CELL * 0.88),
          fasciaMat
        );
        frameRim.position.set(0, -0.04, 0);
        if (hasLowerVisible) {
          // frame edges instead of solid slab
          const e1 = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.98, 0.1, 0.1), fasciaMat);
          e1.position.set(0, 0.02, -0.44);
          escG.add(e1);
          const e2 = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.98, 0.1, 0.1), fasciaMat);
          e2.position.set(0, 0.02, 0.44);
          escG.add(e2);
          const combTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.78), yellowCombMat);
          combTop.position.set(-runLen * 0.28, 0.02, 0);
          escG.add(combTop);
        } else {
          escG.add(frameRim);
        }

        const flight = new THREE.Group();
        const centerOffsetX = hasLowerVisible ? runLen * 0.24 : 0;
        flight.position.set(centerOffsetX, -spanDrop / 2, 0);
        flight.rotation.z = -slopeAngle;

        // structural metallic truss box
        const truss = new THREE.Mesh(
          new THREE.BoxGeometry(slopeLen, 0.28, 0.84),
          darkMetalMat
        );
        truss.castShadow = !isGhost;
        flight.add(truss);

        // individual stepped metallic treads
        const stepCount = hasLowerVisible ? 12 : 6;
        const stepGeo = new THREE.BoxGeometry((slopeLen * 0.92) / stepCount, 0.08, 0.62);
        for (let i = 0; i < stepCount; i += 1) {
          const t = (i / (stepCount - 1) - 0.5) * slopeLen * 0.86;
          const st = new THREE.Mesh(stepGeo, sleeperMat);
          st.position.set(t, 0.16, 0);
          st.rotation.z = slopeAngle; // keep treads horizontal!
          flight.add(st);
        }

        // side glass balustrades + dark rubber handrails
        for (const sz of [-0.38, 0.38]) {
          const glassBal = new THREE.Mesh(
            new THREE.BoxGeometry(slopeLen, 0.46, 0.04),
            glassMat
          );
          glassBal.position.set(0, 0.38, sz);
          glassBal.renderOrder = 4;
          flight.add(glassBal);

          const handrail = new THREE.Mesh(
            new THREE.BoxGeometry(slopeLen + 0.06, 0.075, 0.08),
            rubberMat
          );
          handrail.position.set(0, 0.62, sz);
          flight.add(handrail);
        }

        escG.add(flight);

        if (hasLowerVisible) {
          const combBot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.78), yellowCombMat);
          combBot.position.set(centerOffsetX + runLen * 0.5, -spanDrop + 0.02, 0);
          escG.add(combBot);
        }

        floorGroup.add(escG);
      }

      // 8) Inclined Architectural Concrete Staircase
      if (cell.kind === 'stairs') {
        const stairG = new THREE.Group();
        stairG.position.set(wx, 0, wz);
        stairG.rotation.y = rotRad;

        const spanDrop = hasLowerVisible ? FLOOR_HEIGHT : 0.72;
        const runLen = hasLowerVisible ? CELL * 1.8 : CELL * 0.88;
        const slopeLen = Math.hypot(runLen, spanDrop);
        const slopeAngle = Math.atan2(spanDrop, runLen);
        const centerOffsetX = hasLowerVisible ? runLen * 0.22 : 0;

        if (hasLowerVisible) {
          const e1 = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.96, 0.09, 0.09), fasciaMat);
          e1.position.set(0, 0.02, -0.44);
          stairG.add(e1);
          const e2 = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.96, 0.09, 0.09), fasciaMat);
          e2.position.set(0, 0.02, 0.44);
          stairG.add(e2);
        }

        const flight = new THREE.Group();
        flight.position.set(centerOffsetX, -spanDrop / 2, 0);
        flight.rotation.z = -slopeAngle;

        // concrete waist slab
        const waist = new THREE.Mesh(
          new THREE.BoxGeometry(slopeLen, 0.2, 0.82),
          concreteMat
        );
        waist.castShadow = !isGhost;
        flight.add(waist);

        // crisp concrete treads
        const stepCount = hasLowerVisible ? 11 : 5;
        const treadGeo = new THREE.BoxGeometry((slopeLen * 0.9) / stepCount, 0.09, 0.76);
        for (let i = 0; i < stepCount; i += 1) {
          const t = (i / (stepCount - 1) - 0.5) * slopeLen * 0.84;
          const tread = new THREE.Mesh(treadGeo, stainlessMat);
          tread.position.set(t, 0.14, 0);
          tread.rotation.z = slopeAngle;
          flight.add(tread);
        }

        // slender side metal handrails
        for (const sz of [-0.39, 0.39]) {
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(slopeLen, 0.055, 0.055),
            darkMetalMat
          );
          rail.position.set(0, 0.55, sz);
          flight.add(rail);
          for (const px of [-slopeLen * 0.42, 0, slopeLen * 0.42]) {
            const post = new THREE.Mesh(
              new THREE.BoxGeometry(0.04, 0.45, 0.04),
              darkMetalMat
            );
            post.position.set(px, 0.32, sz);
            post.rotation.z = slopeAngle;
            flight.add(post);
          }
        }

        stairG.add(flight);
        floorGroup.add(stairG);
      }

      // 9) Vertical Glass Elevator Shaft spanning floors
      if (cell.kind === 'elevator') {
        const upperHasLift =
          hasUpperVisible &&
          prevFloorId !== null &&
          layout.floors[prevFloorId]?.cells[key]?.kind === 'elevator';

        if (!upperHasLift) {
          // determine total shaft depth spanning consecutive elevator cells
          let totalHeight = 1.65;
          let lowestDrop = 0;
          if (hasLowerVisible && nextFloorId) {
            lowestDrop = FLOOR_HEIGHT;
            totalHeight = FLOOR_HEIGHT + 1.55;
            if (
              nextFloorId === 'B2' &&
              layout.hasB3 &&
              visibleFloors.includes('B3') &&
              layout.floors.B3?.cells[key]?.kind === 'elevator'
            ) {
              lowestDrop = FLOOR_HEIGHT * 2;
              totalHeight = FLOOR_HEIGHT * 2 + 1.55;
            }
          }

          const liftG = new THREE.Group();
          liftG.position.set(wx, -lowestDrop, wz);

          // glass shaft enclosure
          const shaft = new THREE.Mesh(
            new THREE.BoxGeometry(CELL * 0.78, totalHeight, CELL * 0.78),
            elevatorGlassMat
          );
          shaft.position.y = totalHeight / 2;
          shaft.renderOrder = 4;
          liftG.add(shaft);

          // four brushed steel corner mullions
          const mullionGeo = new THREE.BoxGeometry(0.08, totalHeight + 0.06, 0.08);
          for (const mx of [-CELL * 0.39, CELL * 0.39]) {
            for (const mz of [-CELL * 0.39, CELL * 0.39]) {
              const post = new THREE.Mesh(mullionGeo, darkMetalMat);
              post.position.set(mx, totalHeight / 2, mz);
              liftG.add(post);
            }
          }

          // interior elevator cabin
          const cabin = new THREE.Mesh(
            new THREE.BoxGeometry(CELL * 0.62, 0.96, CELL * 0.62),
            stainlessMat
          );
          cabin.position.y = Math.min(totalHeight * 0.42, 1.35);
          liftG.add(cabin);

          // shaft roof machine cap
          const cap = new THREE.Mesh(
            new THREE.BoxGeometry(CELL * 0.88, 0.14, CELL * 0.88),
            darkMetalMat
          );
          cap.position.y = totalHeight + 0.05;
          liftG.add(cap);

          floorGroup.add(liftG);
        }
      }
    }

    root.add(floorGroup);
  }

  // instanced concrete sleepers for all track cells (crisp & fast draw call)
  if (sleeperMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
    for (let i = 0; i < sleeperMatrices.length; i += 1) {
      inst.setMatrixAt(i, sleeperMatrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    root.add(inst);
  }

  // grounded subterranean architectural cutaway base plinth (matches reference image)
  const plinthW = INTERIOR_GRID_COLS * CELL + 2.4;
  const plinthD = INTERIOR_GRID_ROWS * CELL + 2.4;
  const plinthY = lowestVisibleY - TRACK_DROP - 0.55;
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(plinthW, 0.72, plinthD),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9, metalness: 0.06 })
  );
  plinth.position.y = plinthY;
  plinth.receiveShadow = true;
  root.add(plinth);

  // subtle light architectural plinth trim border
  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(plinthW + 0.24, 0.1, plinthD + 0.24),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8, metalness: 0.12 })
  );
  trim.position.y = plinthY + 0.34;
  root.add(trim);

  root.userData.extraDisposables = [
    b1TileTex,
    b1PaidTex,
    platTileTex,
    tactileTex,
    ...trackTexCache.values(),
    trackRimMat,
    fasciaMat,
    darkVoidMat,
    railSteelMat,
    sleeperMat,
    stainlessMat,
    darkMetalMat,
    rubberMat,
    concreteMat,
    wallCapMat,
    glassMat,
    elevatorGlassMat,
    ledGreenMat,
    ledRedMat,
    yellowCombMat,
    slabBoxGeo,
    rimNSGeo,
    rimEWGeo,
    tactileStripGeo,
    trackBedGeo,
    railGeo,
    sleeperGeo,
    trenchWallNSGeo,
    trenchWallEWGeo,
    portalArchGeo,
    portalVoidGeo,
  ];

  return root;
}

export const StationInterior3DView: React.FC<StationInterior3DViewProps> = ({
  layout,
  activeFloor,
  servingLines,
  cutawayMode,
  resetCameraSignal = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const maxAnisoRef = useRef<number>(4);

  // Initialize Three.js WebGL scene once on mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    const isSoftwareGl = detectSoftwareWebGL(renderer);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAnisoRef.current = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#e8edf3');
    scene.fog = new THREE.Fog('#e8edf3', 62, 145);
    sceneRef.current = scene;

    // Bright studio environment map for realistic glass & stainless reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;
    pmrem.dispose();

    // Camera framed at an elevated architectural cutaway angle
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 240);
    camera.position.set(22, 26, 31);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, -1.6, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 8;
    controls.maxDistance = 82;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.update();
    controlsRef.current = controls;

    // Bright minimalist architectural daylight rig
    const hemi = new THREE.HemisphereLight('#f8fafc', '#94a3b8', 0.95);
    hemi.position.set(0, 40, 0);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fffaf0', 1.45);
    keyLight.position.set(24, 38, 22);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 5;
      keyLight.shadow.camera.far = 110;
      const d = 30;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.03;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#dbeafe', 0.65);
    fillLight.position.set(-22, 18, -16);
    scene.add(fillLight);

    // Coalesced on-demand rendering loop with software-WebGL guard
    let rafId = 0;
    let disposed = false;

    const afterDraw = () => {
      if (!isSoftwareGl) return;
      const gl = renderer.getContext();
      if (gl && 'fenceSync' in gl && typeof gl.fenceSync === 'function') {
        const sync = (gl as WebGL2RenderingContext).fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          (gl as WebGL2RenderingContext).flush();
          (gl as WebGL2RenderingContext).deleteSync(sync);
        }
      }
    };

    const renderFrame = () => {
      rafId = 0;
      if (disposed) return;
      if (controls.enableDamping) {
        const moving = controls.update();
        if (moving) requestRender();
      }
      renderer.render(scene, camera);
      afterDraw();
    };

    const requestRender = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(renderFrame);
    };
    requestRenderRef.current = requestRender;

    controls.addEventListener('change', requestRender);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    // Initial render
    requestRender();

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      if (modelRef.current) {
        scene.remove(modelRef.current);
        disposeGroup(modelRef.current);
        modelRef.current = null;
      }
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild only the procedural station group when layout/floor/cutaway changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (modelRef.current) {
      scene.remove(modelRef.current);
      disposeGroup(modelRef.current);
      modelRef.current = null;
    }

    const nextGroup = buildStationGroup(
      layout,
      activeFloor,
      servingLines,
      cutawayMode,
      maxAnisoRef.current
    );
    scene.add(nextGroup);
    modelRef.current = nextGroup;
    requestRenderRef.current?.();
  }, [layout, activeFloor, servingLines, cutawayMode]);

  // Reset camera framing on demand
  useEffect(() => {
    if (resetCameraSignal === 0) return;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.position.set(22, 26, 31);
    controls.target.set(0, -1.6, 0);
    controls.update();
    requestRenderRef.current?.();
  }, [resetCameraSignal]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden bg-[#e8edf3]"
      onContextMenu={(e) => e.preventDefault()}
    />
  );
};
