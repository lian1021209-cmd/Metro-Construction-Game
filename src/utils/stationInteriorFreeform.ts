import * as THREE from 'three';
import type {
  FreeformFixture,
  FreeformSlab,
  FreeformStationLayout,
  FreeformSwitch,
  FreeformSwitchKind,
  FreeformTrack,
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  PsdMode,
  StationCommitPayload,
  StationFloorId,
  StationInteriorMetrics,
  StationOrigin,
  StationVec2,
} from '../types/metro';
import {
  STATION_CONSTANTS,
  TURNOUT_SPEED_KMH,
  type TrackTopologyMode,
} from './stationConstants';
import { canonicalLinePairKey } from './stationInterior';
import {
  buildSlopedTrackVerticalProfile,
  evaluateTerrainEngineering,
  getTerrainConfig,
} from './stationTerrain';

// ============================================================
// 單一權威建築與軌道幾何常數（一律由 STATION_CONSTANTS 派生，禁止各模組寫死魔術數字）
// ============================================================
export const B1_Y = STATION_CONSTANTS.B1_FLOOR_Y;
export const B2_Y = STATION_CONSTANTS.B2_FLOOR_Y;
export const B3_Y = STATION_CONSTANTS.B3_FLOOR_Y;
export const FLOOR_HEIGHT_M = STATION_CONSTANTS.FLOOR_HEIGHT;
export const SLAB_H = STATION_CONSTANTS.SLAB_THICKNESS;
export const SLAB_THICK_M = SLAB_H;

// 鐵道限界與月台間隙常數（由車體寬度反推股道間距）
export const CAR_BODY_WIDTH_M = STATION_CONSTANTS.TRAIN_WIDTH_A;
export const PLATFORM_GAP_M = STATION_CONSTANTS.MIN_PLATFORM_GAP;
export const PSD_HALF_THICK_M = STATION_CONSTANTS.PSD_HALF_THICK;
export const RAIL_GAUGE_M = STATION_CONSTANTS.STANDARD_GAUGE;
export const TRACK_BED_WIDTH_M = STATION_CONSTANTS.TRACK_BED_WIDTH;
export const TRACK_DROP_M = STATION_CONSTANTS.TRACK_BED_DEPTH;
export const SLEEPER_HEIGHT_M = STATION_CONSTANTS.SLEEPER_HEIGHT;
export const FASTENER_HEIGHT_M = 0.05;
export const RAIL_HEIGHT_M = STATION_CONSTANTS.RAIL_HEAD_HEIGHT;

/** 由車體寬度 + 月台安全間隙 + 屏蔽門半厚反推「月台邊緣 → 軌道中心線」精準距離 */
export const TRACK_CENTER_FROM_PLATFORM_EDGE_M = Number(
  (CAR_BODY_WIDTH_M * 0.5 + PLATFORM_GAP_M + PSD_HALF_THICK_M).toFixed(2)
); // 1.76m

/** 雙軌並行中心距（確保對向列車交會安全間隙 ≥ 4.0m） */
export const DOUBLE_TRACK_SPACING_M = Number(
  Math.max(4.2, CAR_BODY_WIDTH_M + 1.4).toFixed(2)
); // 4.40m

export const DEFAULT_STATION_ORIGIN: StationOrigin = { x: 0, y: 0, z: 0, yaw: 0 };

export type FreeformTemplateId =
  | 'island'
  | 'side'
  | 'double-island'
  | 'spanish'
  | 'triple-island'
  | 'y-hub'
  | 'cross-transfer';

export function getFloorY(floor: StationFloorId): number {
  if (floor === 'B1') return B1_Y;
  if (floor === 'B2') return B2_Y;
  return B3_Y;
}

export function getFloorIndex(floor: StationFloorId): number {
  if (floor === 'B1') return 0;
  if (floor === 'B2') return 1;
  return 2;
}

export function getStationOrigin(layout: FreeformStationLayout): StationOrigin {
  return layout.stationOrigin ?? DEFAULT_STATION_ORIGIN;
}

/** 將世界座標 (wx, wz) 轉換為單一 stationGroup 局部座標 */
export function worldToStationLocal(
  wx: number,
  wz: number,
  origin: StationOrigin
): StationVec2 {
  const dx = wx - origin.x;
  const dz = wz - origin.z;
  const rad = (origin.yaw * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: dx * c + dz * s,
    z: -dx * s + dz * c,
  };
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneFreeformLayout(layout: FreeformStationLayout): FreeformStationLayout {
  const o = getStationOrigin(layout);
  const t = getTerrainConfig(layout);
  return {
    version: 2,
    hasB3: layout.hasB3,
    stationOrigin: { x: o.x, y: o.y, z: o.z, yaw: o.yaw },
    terrain: { ...t },
    slabs: layout.slabs.map((s) => ({
      ...s,
      points: s.points.map((p) =>
        p.filletRadius !== undefined
          ? { x: p.x, z: p.z, filletRadius: p.filletRadius }
          : { x: p.x, z: p.z }
      ),
    })),
    tracks: layout.tracks.map((tr) => ({
      ...tr,
      points: tr.points.map((p) => ({ x: p.x, z: p.z })),
    })),
    switches: layout.switches.map((sw) => ({ ...sw })),
    fixtures: layout.fixtures.map((f) => ({ ...f })),
  };
}

export function polygonAreaSqm(points: StationVec2[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) * 0.5;
}

export function pointInPolygon(x: number, z: number, pts: StationVec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const zi = pts[i].z;
    const xj = pts[j].x;
    const zj = pts[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function rectPoints(cx: number, cz: number, w: number, d: number): StationVec2[] {
  const hw = w / 2;
  const hd = d / 2;
  return [
    { x: cx - hw, z: cz - hd },
    { x: cx + hw, z: cz - hd },
    { x: cx + hw, z: cz + hd },
    { x: cx - hw, z: cz + hd },
  ];
}

export function chamferRectPoints(
  cx: number,
  cz: number,
  w: number,
  d: number,
  c: number
): StationVec2[] {
  const hw = w / 2;
  const hd = d / 2;
  const ch = Math.min(c, hw * 0.45, hd * 0.45);
  return [
    { x: cx - hw + ch, z: cz - hd },
    { x: cx + hw - ch, z: cz - hd },
    { x: cx + hw, z: cz - hd + ch },
    { x: cx + hw, z: cz + hd - ch },
    { x: cx + hw - ch, z: cz + hd },
    { x: cx - hw + ch, z: cz + hd },
    { x: cx - hw, z: cz + hd - ch },
    { x: cx - hw, z: cz - hd + ch },
  ];
}

/** 尋找距離出入口 (x, z) 最近的 B1 站廳邊界點，用於強制生成密封連通通道 */
export function findNearestConcourseEdgePoint(
  layout: FreeformStationLayout,
  x: number,
  z: number
): { point: StationVec2; dist: number; inside: boolean } | null {
  const b1Slabs = layout.slabs.filter((s) => s.floor === 'B1' && s.points.length >= 3);
  if (b1Slabs.length === 0) return null;

  let inside = false;
  let bestDist = Infinity;
  let bestPt: StationVec2 = { x, z };

  for (const slab of b1Slabs) {
    if (pointInPolygon(x, z, slab.points)) inside = true;
    for (let i = 0; i < slab.points.length; i += 1) {
      const a = slab.points[i];
      const b = slab.points[(i + 1) % slab.points.length];
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const lenSq = vx * vx + vz * vz;
      const t =
        lenSq > 1e-6
          ? Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / lenSq))
          : 0;
      const cx = a.x + t * vx;
      const cz = a.z + t * vz;
      const d = Math.hypot(x - cx, z - cz);
      if (d < bestDist) {
        bestDist = d;
        bestPt = { x: cx, z: cz };
      }
    }
  }

  return { point: bestPt, dist: bestDist, inside };
}

export const GATE_CLEARANCE_BUFFER_M = 2.5;

/**
 * 檢查閘機組是否與同樓層電扶梯／步梯／垂梯投影（含外擴 2.5m 緩衝區）重疊；
 * 若重疊，優先沿站廳長軸（±X）自動平移至最近淨空位置，禁止穿模。
 */
export function resolveGateClearance(
  layout: FreeformStationLayout,
  gate: FreeformFixture,
  bufferM = GATE_CLEARANCE_BUFFER_M
): { fixture: FreeformFixture; shifted: boolean } {
  if (gate.kind !== 'gate') return { fixture: gate, shifted: false };
  const cores = layout.fixtures.filter(
    (f) =>
      f.floor === gate.floor &&
      (f.kind === 'escalator' || f.kind === 'stairs' || f.kind === 'elevator')
  );
  if (cores.length === 0) return { fixture: gate, shifted: false };

  const gl = gate.length ?? 8;
  const gr = (gate.rotation * Math.PI) / 180;
  const gHalfX = Math.abs(Math.cos(gr)) * gl * 0.5 + Math.abs(Math.sin(gr)) * 0.8;
  const gHalfZ = Math.abs(Math.sin(gr)) * gl * 0.5 + Math.abs(Math.cos(gr)) * 0.8;

  const coreBoxes = cores.map((c) => {
    const hl = (c.kind === 'escalator' ? 5.4 : c.kind === 'stairs' ? 4.9 : 1.38) + bufferM;
    const hw = (c.kind === 'escalator' ? 1.05 : c.kind === 'stairs' ? 1.2 : 1.38) + bufferM;
    const cr = (c.rotation * Math.PI) / 180;
    const hx = Math.abs(Math.cos(cr)) * hl + Math.abs(Math.sin(cr)) * hw;
    const hz = Math.abs(Math.sin(cr)) * hl + Math.abs(Math.cos(cr)) * hw;
    return { minX: c.x - hx, maxX: c.x + hx, minZ: c.z - hz, maxZ: c.z + hz };
  });

  const collidesAt = (cx: number, cz: number) =>
    coreBoxes.some(
      (b) =>
        cx - gHalfX < b.maxX &&
        cx + gHalfX > b.minX &&
        cz - gHalfZ < b.maxZ &&
        cz + gHalfZ > b.minZ
    );

  if (!collidesAt(gate.x, gate.z)) return { fixture: gate, shifted: false };

  const concourseSlabs = layout.slabs.filter(
    (s) => s.floor === gate.floor && s.kind !== 'paid'
  );
  const insideConcourse = (cx: number, cz: number) =>
    concourseSlabs.length === 0 || concourseSlabs.some((s) => pointInPolygon(cx, cz, s.points));

  const dirSign = gate.x < 0 ? -1 : 1;
  for (let step = 0.5; step <= 26; step += 0.5) {
    for (const s of [dirSign, -dirSign]) {
      const tx = Number((gate.x + s * step).toFixed(2));
      if (insideConcourse(tx, gate.z) && !collidesAt(tx, gate.z)) {
        return { fixture: { ...gate, x: tx }, shifted: true };
      }
    }
  }
  for (let step = 0.5; step <= 18; step += 0.5) {
    for (const s of [-1, 1]) {
      const tz = Number((gate.z + s * step).toFixed(2));
      if (insideConcourse(gate.x, tz) && !collidesAt(gate.x, tz)) {
        return { fixture: { ...gate, z: tz }, shifted: true };
      }
    }
  }
  return { fixture: gate, shifted: false };
}

/**
 * 以 B1 站廳多邊形邊界為基準夾制出入口錨點：超出允許接駁半徑時拉回邊界內側。
 */
export function clampExitToConcourse(
  layout: FreeformStationLayout,
  x: number,
  z: number,
  maxDistM = STATION_CONSTANTS.MAX_ENTRANCE_LINK_M
): { point: StationVec2; clamped: boolean; edgePoint: StationVec2 | null; dist: number } {
  const edge = findNearestConcourseEdgePoint(layout, x, z);
  if (!edge) return { point: { x, z }, clamped: false, edgePoint: null, dist: 0 };
  if (edge.inside || edge.dist <= maxDistM) {
    return { point: { x, z }, clamped: false, edgePoint: edge.point, dist: edge.dist };
  }
  const dx = x - edge.point.x;
  const dz = z - edge.point.z;
  const len = Math.max(Math.hypot(dx, dz), 1e-6);
  const ratio = maxDistM / len;
  return {
    point: {
      x: Number((edge.point.x + dx * ratio).toFixed(2)),
      z: Number((edge.point.z + dz * ratio).toFixed(2)),
    },
    clamped: true,
    edgePoint: edge.point,
    dist: maxDistM,
  };
}

export function buildTrackCurve(points: StationVec2[]): THREE.Curve<THREE.Vector3> {
  if (points.length <= 2) {
    const a = points[0] ?? { x: -20, z: 0 };
    const b = points[1] ?? { x: 20, z: 0 };
    return new THREE.LineCurve3(
      new THREE.Vector3(a.x, 0, a.z),
      new THREE.Vector3(b.x, 0, b.z)
    );
  }
  return new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
    false,
    'centripetal',
    0.5
  );
}

export function getTrackLength(track: FreeformTrack): number {
  if (track.points.length < 2) return 0;
  return buildTrackCurve(track.points).getLength();
}

export function normalizeFreeformExitLabels(
  layout: FreeformStationLayout
): FreeformStationLayout {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let idx = 0;
  const fixtures = layout.fixtures.map((f) => {
    if (f.kind !== 'exit') return f;
    const label = idx < letters.length ? letters[idx] : `E${idx - letters.length + 1}`;
    idx += 1;
    return { ...f, label };
  });
  return { ...layout, fixtures };
}

export function findClosestPointOnTrack(
  track: FreeformTrack,
  x: number,
  z: number,
  samples = 48
): { t: number; point: THREE.Vector3; tangent: THREE.Vector3; dist: number } {
  const curve = buildTrackCurve(track.points);
  let bestT = 0.5;
  let bestDist = Infinity;
  let bestPt = curve.getPointAt(0.5);

  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const pt = curve.getPointAt(t);
    const d = Math.hypot(pt.x - x, pt.z - z);
    if (d < bestDist) {
      bestDist = d;
      bestT = t;
      bestPt = pt;
    }
  }
  const tangent = curve.getTangentAt(bestT).normalize();
  return { t: bestT, point: bestPt, tangent, dist: bestDist };
}

/**
 * 自動偵測滑鼠附近最適合的一對軌道並確保不穿入月台邊緣。
 */
export function findBestSwitchCandidate(
  layout: FreeformStationLayout,
  floor: StationFloorId,
  wx: number,
  wz: number,
  kind: FreeformSwitchKind
): Omit<FreeformSwitch, 'id'> | null {
  const floorTracks = layout.tracks.filter((t) => t.floor === floor && t.points.length >= 2);
  if (floorTracks.length < 2) return null;

  const hits = floorTracks
    .map((track) => ({
      track,
      ...findClosestPointOnTrack(track, wx, wz),
    }))
    .sort((a, b) => a.dist - b.dist);

  const a = hits[0];
  const b = hits.find((h) => h.track.id !== a.track.id);
  if (!a || !b || a.dist > 15 || b.dist > 15) return null;

  const lenA = Math.max(getTrackLength(a.track), 1);
  const lenB = Math.max(getTrackLength(b.track), 1);
  const halfSpanM = kind === 'scissors' ? 9.5 : kind === 'turnout' ? 7.5 : 8.5;
  const dtA = Math.min(0.42, halfSpanM / lenA);
  const dtB = Math.min(0.42, halfSpanM / lenB);

  const clampedA = THREE.MathUtils.clamp(a.t, dtA + 0.02, 1 - dtA - 0.02);
  const clampedB = THREE.MathUtils.clamp(b.t, dtB + 0.02, 1 - dtB - 0.02);

  return {
    floor,
    kind,
    trackAId: a.track.id,
    tA: Number(clampedA.toFixed(3)),
    trackBId: b.track.id,
    tB: Number(clampedB.toFixed(3)),
    lineId: a.track.lineId,
  };
}

/**
 * 嚴格切線銜接的平滑 S 型三次貝茲渡線／剪刀渡線／分叉道岔（安全夾限控制桿避免折角與打結）。
 */
export function buildSwitchCurves(
  sw: Omit<FreeformSwitch, 'id'>,
  tracks: FreeformTrack[]
): THREE.Curve<THREE.Vector3>[] {
  const trA = tracks.find((t) => t.id === sw.trackAId);
  const trB = tracks.find((t) => t.id === sw.trackBId);
  if (!trA || !trB) return [];

  const curveA = buildTrackCurve(trA.points);
  const curveB = buildTrackCurve(trB.points);
  const lenA = Math.max(curveA.getLength(), 1);
  const lenB = Math.max(curveB.getLength(), 1);

  const spanM = sw.kind === 'scissors' ? 18.0 : 15.0;
  const halfA = Math.min(0.4, (spanM * 0.5) / lenA);
  const halfB = Math.min(0.4, (spanM * 0.5) / lenB);

  const makeBranch = (
    cStart: THREE.Curve<THREE.Vector3>,
    tStartRaw: number,
    cEnd: THREE.Curve<THREE.Vector3>,
    tEndRaw: number
  ): THREE.CubicBezierCurve3 => {
    const tStart = THREE.MathUtils.clamp(tStartRaw, 0.02, 0.98);
    const tEnd = THREE.MathUtils.clamp(tEndRaw, 0.02, 0.98);
    const p0 = cStart.getPointAt(tStart);
    const tan0 = cStart.getTangentAt(tStart).normalize();
    const p3 = cEnd.getPointAt(tEnd);
    const tan3 = cEnd.getTangentAt(tEnd).normalize();

    const chord = p3.clone().sub(p0);
    const dist = chord.length();
    const s0 = tan0.dot(chord) >= 0 ? 1 : -1;
    const s3 = tan3.dot(chord) >= 0 ? 1 : -1;

    // 依據切線方向投影安全夾限手柄長度，保證曲線單調平滑、絕不打結回折
    const proj0 = Math.abs(chord.dot(tan0));
    const proj3 = Math.abs(chord.dot(tan3));
    const handle0 = Math.max(dist * 0.34, Math.min(dist * 0.56, Math.max(proj0 * 0.54, dist * 0.38)));
    const handle3 = Math.max(dist * 0.34, Math.min(dist * 0.56, Math.max(proj3 * 0.54, dist * 0.38)));

    const p1 = p0.clone().addScaledVector(tan0, s0 * handle0);
    const p2 = p3.clone().addScaledVector(tan3, -s3 * handle3);
    return new THREE.CubicBezierCurve3(p0, p1, p2, p3);
  };

  if (sw.kind === 'scissors') {
    return [
      makeBranch(curveA, sw.tA - halfA, curveB, sw.tB + halfB),
      makeBranch(curveA, sw.tA + halfA, curveB, sw.tB - halfB),
    ];
  }
  if (sw.kind === 'turnout') {
    return [makeBranch(curveA, sw.tA - halfA * 0.72, curveB, sw.tB + halfB * 0.85)];
  }
  return [makeBranch(curveA, sw.tA - halfA, curveB, sw.tB + halfB)];
}

export interface TrackSnapNodeResult {
  point: StationVec2;
  tangent: StationVec2;
  trackId: string;
  nodeKind: 'start' | 'end' | 'tangent';
  dist: number;
}

/**
 * §3.2 節點與切線智慧吸附：搜尋半徑內最近的軌道端點或曲線分岔點。
 */
export function findNearestTrackSnapNode(
  layout: FreeformStationLayout,
  floor: StationFloorId,
  x: number,
  z: number,
  radius: number = STATION_CONSTANTS.SNAP_RADIUS_M,
  enableNodeSnap = true,
  enableTangentSnap = true,
  opts?: {
    ignoreTrackId?: string;
    ignorePoint?: StationVec2;
    ignoreTangentRadius?: number;
  }
): TrackSnapNodeResult | null {
  if (!enableNodeSnap && !enableTangentSnap) return null;
  const floorTracks = layout.tracks.filter((t) => t.floor === floor && t.points.length >= 2);
  let best: TrackSnapNodeResult | null = null;
  const ignoreTanR = opts?.ignoreTangentRadius ?? 4.0;

  for (const tr of floorTracks) {
    const curve = buildTrackCurve(tr.points);
    if (enableNodeSnap) {
      const startPt = curve.getPointAt(0);
      const startTan = curve.getTangentAt(0).normalize();
      const d0 = Math.hypot(startPt.x - x, startPt.z - z);
      const skipStart =
        opts?.ignorePoint && Math.hypot(startPt.x - opts.ignorePoint.x, startPt.z - opts.ignorePoint.z) < 0.6;
      if (!skipStart && d0 <= radius && (!best || d0 < best.dist)) {
        best = {
          point: { x: Number(startPt.x.toFixed(2)), z: Number(startPt.z.toFixed(2)) },
          tangent: { x: startTan.x, z: startTan.z },
          trackId: tr.id,
          nodeKind: 'start',
          dist: d0,
        };
      }
      const endPt = curve.getPointAt(1);
      const endTan = curve.getTangentAt(1).normalize();
      const d1 = Math.hypot(endPt.x - x, endPt.z - z);
      const skipEnd =
        opts?.ignorePoint && Math.hypot(endPt.x - opts.ignorePoint.x, endPt.z - opts.ignorePoint.z) < 0.6;
      if (!skipEnd && d1 <= radius && (!best || d1 < best.dist)) {
        best = {
          point: { x: Number(endPt.x.toFixed(2)), z: Number(endPt.z.toFixed(2)) },
          tangent: { x: endTan.x, z: endTan.z },
          trackId: tr.id,
          nodeKind: 'end',
          dist: d1,
        };
      }
    }
    if (enableTangentSnap) {
      // 剛從某條軌道起筆往外拉時，避免在起點附近反覆黏回同一條軌道的切線
      if (
        opts?.ignoreTrackId === tr.id &&
        opts?.ignorePoint &&
        Math.hypot(x - opts.ignorePoint.x, z - opts.ignorePoint.z) < ignoreTanR
      ) {
        continue;
      }
      const hit = findClosestPointOnTrack(tr, x, z, 48);
      // 略微讓位給端點吸附，避免干擾正常端頭接軌
      const effectiveDist = hit.dist * 1.18;
      if (hit.dist <= radius * 0.9 && (!best || effectiveDist < best.dist)) {
        best = {
          point: { x: Number(hit.point.x.toFixed(2)), z: Number(hit.point.z.toFixed(2)) },
          tangent: { x: hit.tangent.x, z: hit.tangent.z },
          trackId: tr.id,
          nodeKind: 'tangent',
          dist: effectiveDist,
        };
      }
    }
  }
  return best;
}

export type TrackConnectMode = 'auto' | 'left90' | 'right90' | 's-curve';

function normalizeVec2(v: StationVec2, fallback: StationVec2 = { x: 1, z: 0 }): StationVec2 {
  const len = Math.hypot(v.x, v.z);
  if (len < 1e-6) return fallback;
  return { x: v.x / len, z: v.z / len };
}

function roundVec2(x: number, z: number): StationVec2 {
  return { x: Number(x.toFixed(2)), z: Number(z.toFixed(2)) };
}

function dedupeClosePoints(pts: StationVec2[], minDist = 0.2): StationVec2[] {
  const out: StationVec2[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) >= minDist) {
      out.push(p);
    }
  }
  if (pts.length >= 2) {
    const last = pts[pts.length - 1];
    const tail = out[out.length - 1];
    if (!tail || Math.hypot(last.x - tail.x, last.z - tail.z) >= 0.01) {
      if (tail && out.length >= 2 && Math.hypot(last.x - tail.x, last.z - tail.z) < minDist * 0.65) {
        out[out.length - 1] = last;
      } else {
        out.push(last);
      }
    }
  }
  return out;
}

/** 依弧長高密度等距重取樣曲線，並維持端點與內點間距比例接近 1:1，徹底消除接點微捏合與折角 */
function resampleCurveUniform(
  curve: THREE.Curve<THREE.Vector3>,
  targetStep = 0.65,
  minPts = 24,
  maxPts = 72
): StationVec2[] {
  const totalLen = curve.getLength();
  if (!Number.isFinite(totalLen) || totalLen < 0.2) {
    const a = curve.getPointAt(0);
    const b = curve.getPointAt(1);
    return [roundVec2(a.x, a.z), roundVec2(b.x, b.z)];
  }
  const segs = Math.max(minPts, Math.min(maxPts, Math.round(totalLen / targetStep)));
  const avgStep = totalLen / segs;
  const out: StationVec2[] = [];
  const startP = curve.getPointAt(0);
  const startT = curve.getTangentAt(0);
  const sLen = Math.hypot(startT.x, startT.z);
  out.push(roundVec2(startP.x, startP.z));
  // 端點切線引導錨點：距離與內點一致，鎖定 G1 出發切線同時避免 CatmullRom 張力過衝
  const lead = Math.min(avgStep * 0.85, totalLen * 0.08);
  const hasStartLead = sLen > 1e-4 && totalLen > 2.2;
  if (hasStartLead) {
    out.push(roundVec2(startP.x + (startT.x / sLen) * lead, startP.z + (startT.z / sLen) * lead));
  }
  const endP = curve.getPointAt(1);
  const endT = curve.getTangentAt(1);
  const eLen = Math.hypot(endT.x, endT.z);
  const hasEndLead = eLen > 1e-4 && totalLen > 2.2;
  const minDistFromEnds = hasStartLead || hasEndLead ? avgStep * 0.55 : 0;
  for (let i = 1; i < segs; i += 1) {
    const u = i / segs;
    if (minDistFromEnds > 0 && (u * totalLen < lead + minDistFromEnds * 0.5 || (1 - u) * totalLen < lead + minDistFromEnds * 0.5)) {
      continue;
    }
    const p = curve.getPointAt(u);
    out.push(roundVec2(p.x, p.z));
  }
  if (hasEndLead) {
    out.push(roundVec2(endP.x - (endT.x / eLen) * lead, endP.z - (endT.z / eLen) * lead));
  }
  out.push(roundVec2(endP.x, endP.z));
  return dedupeClosePoints(out, 0.12);
}

/** 建構 G2 連續五次 Hermite S 型緩和曲線（兩端曲率精準歸零，鐵路級順滑過渡） */
function buildG2SmoothSCurvePoints(
  p0: StationVec2,
  p1: StationVec2,
  axis: StationVec2,
  samples = 36
): StationVec2[] {
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const along = dx * axis.x + dz * axis.z;
  const right = { x: -axis.z, z: axis.x };
  const lat = dx * right.x + dz * right.z;
  const absAlong = Math.abs(along);
  const absLat = Math.abs(lat);

  // 若縱向間距充足（≥ 0.85 * 橫向偏移），採用零端點曲率的五次多項式平滑過渡曲線
  if (absAlong >= Math.max(4.0, absLat * 0.85)) {
    const approxLen = Math.hypot(along, lat * 1.15);
    const steps = Math.max(24, Math.min(72, Math.max(samples, Math.round(approxLen / 0.68))));
    const out: StationVec2[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const s = u * u * u * (u * (u * 6 - 15) + 10);
      const px = p0.x + axis.x * (along * u) + right.x * (lat * s);
      const pz = p0.z + axis.z * (along * u) + right.z * (lat * s);
      out.push(roundVec2(px, pz));
    }
    return dedupeClosePoints(out, 0.12);
  }

  // 縱向距離偏緊時，改用寬肩三次貝茲曲線，確保最大最小曲線半徑、絕不急折
  const dist = Math.hypot(dx, dz);
  const dir = along >= 0 ? axis : { x: -axis.x, z: -axis.z };
  const h = Math.min(dist * 0.62, Math.max(absAlong * 0.62, absLat * 0.56));
  const bez = new THREE.CubicBezierCurve3(
    new THREE.Vector3(p0.x, 0, p0.z),
    new THREE.Vector3(p0.x + dir.x * h, 0, p0.z + dir.z * h),
    new THREE.Vector3(p1.x - dir.x * h, 0, p1.z - dir.z * h),
    new THREE.Vector3(p1.x, 0, p1.z)
  );
  return resampleCurveUniform(bez, Math.max(0.6, bez.getLength() / Math.max(24, samples)), 24, 72);
}

/**
 * 將軌道吸附點切線轉換為「從該端點向外延伸」的單位切線向量。
 * - 'end'：沿原切線正向延伸
 * - 'start'：沿原切線反向延伸
 * - 'tangent'：依目標方向自動取較順向的一側
 */
export function getSnapOutwardTangent(
  snap: TrackSnapNodeResult | null | undefined,
  toward?: StationVec2
): StationVec2 | null {
  if (!snap) return null;
  const base = normalizeVec2(snap.tangent);
  if (snap.nodeKind === 'end') return base;
  if (snap.nodeKind === 'start') return { x: -base.x, z: -base.z };
  if (toward) {
    const dx = toward.x - snap.point.x;
    const dz = toward.z - snap.point.z;
    return dx * base.x + dz * base.z >= 0 ? base : { x: -base.x, z: -base.z };
  }
  return base;
}

/**
 * 依據起始點、終點、上下游切線與連接模式生成平滑無折角的軌道控制點序列。
 * 右手 Y 向上平面（俯視 +X 右、+Z 下）：
 * - left90（往左 90°）：(tx, tz) → (tz, -tx)
 * - right90（往右 90°）：(tx, tz) → (-tz, tx)
 * - s-curve（S 型曲線）：G2 五次平滑曲線／寬肩三次貝茲，嚴格對齊上下游切線
 */
function buildSingleSmoothSpan(
  p0: StationVec2,
  p1: StationVec2,
  mode: TrackConnectMode,
  startTangent?: StationVec2 | null,
  endTangent?: StationVec2 | null,
  samples = 28,
  startStrict = false,
  endStrict = false
): StationVec2[] {
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.4) return [p0, p1];
  const chordDir = { x: dx / dist, z: dz / dist };

  const hasStart = Boolean(startTangent && Math.hypot(startTangent.x, startTangent.z) > 1e-4);
  const hasEnd = Boolean(endTangent && Math.hypot(endTangent.x, endTangent.z) > 1e-4);

  // 決定起點出發單位切線 t0
  let t0: StationVec2;
  if (hasStart) {
    t0 = normalizeVec2(startTangent!);
  } else if (mode === 'left90' || mode === 'right90') {
    const cardinals: StationVec2[] = [
      { x: 1, z: 0 },
      { x: 0, z: 1 },
      { x: -1, z: 0 },
      { x: 0, z: -1 },
    ];
    const sideOf = (t: StationVec2): StationVec2 =>
      mode === 'left90' ? { x: t.z, z: -t.x } : { x: -t.z, z: t.x };
    const matched = cardinals.find((c) => {
      const s = sideOf(c);
      return dx * c.x + dz * c.z > 0.01 && dx * s.x + dz * s.z > 0.01;
    });
    if (matched) {
      t0 = matched;
    } else {
      t0 = Math.abs(dx) >= Math.abs(dz)
        ? { x: dx >= 0 ? 1 : -1, z: 0 }
        : { x: 0, z: dz >= 0 ? 1 : -1 };
    }
  } else if (mode === 's-curve') {
    if (hasEnd) {
      const en = normalizeVec2(endTangent!);
      t0 = endStrict ? en : en.x * dx + en.z * dz >= 0 ? en : { x: -en.x, z: -en.z };
    } else {
      t0 = Math.abs(dx) >= Math.abs(dz)
        ? { x: dx >= 0 ? 1 : -1, z: 0 }
        : { x: 0, z: dz >= 0 ? 1 : -1 };
    }
  } else {
    t0 = chordDir;
  }

  // 安全計算「抵達終點」的方向切線 tEnd
  const resolveEndTangent = (fallback: StationVec2): StationVec2 => {
    if (!hasEnd) return fallback;
    const en = normalizeVec2(endTangent!);
    if (endStrict) return en;
    return en.x * dx + en.z * dz >= 0 ? en : { x: -en.x, z: -en.z };
  };

  // 決定 90° 左轉 / 右轉（圓弧切線過渡，嚴格保持 G1 連續、絕不自交打結）
  if (mode === 'left90' || mode === 'right90') {
    const tEnd: StationVec2 =
      mode === 'left90' ? { x: t0.z, z: -t0.x } : { x: -t0.z, z: t0.x };
    const along = dx * t0.x + dz * t0.z;
    const lat = dx * tEnd.x + dz * tEnd.z;
    const kappa = 0.55228475;

    if (along > 0.6 && lat > 0.6) {
      const r = Math.min(along, lat);
      const straightA = along - r;
      const straightB = lat - r;
      const arcStart: StationVec2 = {
        x: p0.x + t0.x * straightA,
        z: p0.z + t0.z * straightA,
      };
      const arcEnd: StationVec2 = {
        x: p1.x - tEnd.x * straightB,
        z: p1.z - tEnd.z * straightB,
      };
      const path = new THREE.CurvePath<THREE.Vector3>();
      if (straightA > 0.35) {
        path.add(
          new THREE.LineCurve3(
            new THREE.Vector3(p0.x, 0, p0.z),
            new THREE.Vector3(arcStart.x, 0, arcStart.z)
          )
        );
      }
      path.add(
        new THREE.CubicBezierCurve3(
          new THREE.Vector3(arcStart.x, 0, arcStart.z),
          new THREE.Vector3(arcStart.x + t0.x * r * kappa, 0, arcStart.z + t0.z * r * kappa),
          new THREE.Vector3(arcEnd.x - tEnd.x * r * kappa, 0, arcEnd.z - tEnd.z * r * kappa),
          new THREE.Vector3(arcEnd.x, 0, arcEnd.z)
        )
      );
      if (straightB > 0.35) {
        path.add(
          new THREE.LineCurve3(
            new THREE.Vector3(arcEnd.x, 0, arcEnd.z),
            new THREE.Vector3(p1.x, 0, p1.z)
          )
        );
      }
      return resampleCurveUniform(path, Math.max(0.75, path.getLength() / Math.max(20, samples)), 20, 64);
    }

    // 游標位於起點後方或側向不足時：以安全比例句柄生成平滑無折角過渡
    const safeAlong = Math.max(0.4, Math.abs(along));
    const safeLat = Math.max(0.4, Math.abs(lat));
    const maxHandle = dist * 0.52;
    const h0 = Math.min(maxHandle, Math.max(dist * 0.28, safeAlong * 0.5));
    const h1 = Math.min(maxHandle, Math.max(dist * 0.28, safeLat * 0.5));
    const targetEnd = hasEnd ? resolveEndTangent(tEnd) : lat >= 0 ? tEnd : { x: -tEnd.x, z: -tEnd.z };
    const startDir = along < -0.5 && !startStrict ? { x: -t0.x, z: -t0.z } : t0;
    const bez = new THREE.CubicBezierCurve3(
      new THREE.Vector3(p0.x, 0, p0.z),
      new THREE.Vector3(p0.x + startDir.x * h0, 0, p0.z + startDir.z * h0),
      new THREE.Vector3(p1.x - targetEnd.x * h1, 0, p1.z - targetEnd.z * h1),
      new THREE.Vector3(p1.x, 0, p1.z)
    );
    return resampleCurveUniform(bez, Math.max(0.75, bez.getLength() / Math.max(20, samples)), 20, 60);
  }

  // S 型曲線（優先使用 G2 五次平滑曲線消除接點曲率突變，短距自動退回寬肩貝茲）
  if (mode === 's-curve') {
    const tEnd = resolveEndTangent(t0);
    const startDot = t0.x * chordDir.x + t0.z * chordDir.z;
    const endDot = tEnd.x * chordDir.x + tEnd.z * chordDir.z;
    const startDir = startDot < -0.25 && !startStrict ? { x: -t0.x, z: -t0.z } : t0;
    const safeEnd = endDot < -0.25 && !endStrict ? { x: -tEnd.x, z: -tEnd.z } : tEnd;

    // 平行雙軌 S 型過渡：採用零端點曲率 G2 五次 Hermite（平行夾角 < 12°）
    if (startDir.x * safeEnd.x + startDir.z * safeEnd.z > 0.96) {
      return buildG2SmoothSCurvePoints(p0, p1, startDir, Math.max(24, samples));
    }

    // 若起終點嚴格反向且橫向相隔足夠（例如同 X 軸兩端頭並排連接），使用平順 U 型半圓弧
    if (startStrict && endStrict && startDir.x * safeEnd.x + startDir.z * safeEnd.z < -0.5 && Math.abs(startDir.x * dx + startDir.z * dz) < dist * 0.45) {
      const r = Math.max(dist * 0.5, 4.0);
      const h = r * 1.24;
      const bez = new THREE.CubicBezierCurve3(
        new THREE.Vector3(p0.x, 0, p0.z),
        new THREE.Vector3(p0.x + startDir.x * h, 0, p0.z + startDir.z * h),
        new THREE.Vector3(p1.x - safeEnd.x * h, 0, p1.z - safeEnd.z * h),
        new THREE.Vector3(p1.x, 0, p1.z)
      );
      return resampleCurveUniform(bez, Math.max(0.75, bez.getLength() / Math.max(22, samples)), 22, 64);
    }

    const proj0 = Math.abs(dx * startDir.x + dz * startDir.z);
    const proj1 = Math.abs(dx * safeEnd.x + dz * safeEnd.z);
    const h0 = Math.min(dist * 0.58, Math.max(dist * 0.4, proj0 * 0.58));
    const h1 = Math.min(dist * 0.58, Math.max(dist * 0.4, proj1 * 0.58));
    const bez = new THREE.CubicBezierCurve3(
      new THREE.Vector3(p0.x, 0, p0.z),
      new THREE.Vector3(p0.x + startDir.x * h0, 0, p0.z + startDir.z * h0),
      new THREE.Vector3(p1.x - safeEnd.x * h1, 0, p1.z - safeEnd.z * h1),
      new THREE.Vector3(p1.x, 0, p1.z)
    );
    return resampleCurveUniform(bez, Math.max(0.75, bez.getLength() / Math.max(20, samples)), 20, 60);
  }

  // 自動模式：有任一端切線吸附時，平行雙軌直接升級為 G2 五次平滑曲線，否則使用寬肩三次貝茲銜接
  if (hasStart || hasEnd) {
    const startDot = t0.x * chordDir.x + t0.z * chordDir.z;
    // 若使用者從端頭直接往自身反方向拉回，直接產生直線避免 180° 尖刺折返
    if (Math.abs(t0.x * chordDir.z - t0.z * chordDir.x) < 0.03) {
      const tEndCheck = resolveEndTangent(chordDir);
      if (Math.abs(tEndCheck.x * chordDir.z - tEndCheck.z * chordDir.x) < 0.03) {
        return [p0, p1];
      }
    }
    const startDir = startDot < -0.25 && !startStrict ? { x: -t0.x, z: -t0.z } : t0;
    const tEnd = resolveEndTangent(chordDir);
    const endDot = tEnd.x * chordDir.x + tEnd.z * chordDir.z;
    const safeEnd = endDot < -0.25 && !endStrict ? { x: -tEnd.x, z: -tEnd.z } : tEnd;

    // 平行雙軌橫向連接：若起終點切線同向且幾乎平行，直接使用鐵路級 G2 五次平滑 S 彎
    const sameTrackDir = hasStart && hasEnd && startDir.x * safeEnd.x + startDir.z * safeEnd.z > 0.94;
    if (sameTrackDir) {
      return buildG2SmoothSCurvePoints(p0, p1, startDir, Math.max(24, samples));
    }

    const proj0 = Math.abs(dx * startDir.x + dz * startDir.z);
    const proj1 = Math.abs(dx * safeEnd.x + dz * safeEnd.z);

    // 若嚴格反向且並排於同一端線（U 型回轉連接），直接產生平順大圓角 U 彎
    if (startStrict && endStrict && startDir.x * safeEnd.x + startDir.z * safeEnd.z < -0.5 && proj0 < dist * 0.45) {
      const h = Math.max(dist * 0.58, 4.4);
      const bez = new THREE.CubicBezierCurve3(
        new THREE.Vector3(p0.x, 0, p0.z),
        new THREE.Vector3(p0.x + startDir.x * h, 0, p0.z + startDir.z * h),
        new THREE.Vector3(p1.x - safeEnd.x * h, 0, p1.z - safeEnd.z * h),
        new THREE.Vector3(p1.x, 0, p1.z)
      );
      return resampleCurveUniform(bez, Math.max(0.75, bez.getLength() / Math.max(22, samples)), 22, 64);
    }

    const parallelLike = hasStart && hasEnd && startDir.x * safeEnd.x + startDir.z * safeEnd.z > 0.6;
    const h0 = parallelLike
      ? Math.min(dist * 0.56, Math.max(dist * 0.42, proj0 * 0.58))
      : Math.min(dist * 0.48, Math.max(dist * 0.28, proj0 * 0.52 + dist * 0.14));
    const h1 = parallelLike
      ? Math.min(dist * 0.56, Math.max(dist * 0.42, proj1 * 0.58))
      : Math.min(dist * 0.48, Math.max(dist * 0.28, proj1 * 0.52 + dist * 0.14));

    // 若完全共線則維持直線避免多餘碎點
    const startCross = Math.abs(startDir.x * chordDir.z - startDir.z * chordDir.x);
    const endCross = Math.abs(safeEnd.x * chordDir.z - safeEnd.z * chordDir.x);
    if (startCross < 0.025 && endCross < 0.025) {
      return [p0, p1];
    }

    const bez = new THREE.CubicBezierCurve3(
      new THREE.Vector3(p0.x, 0, p0.z),
      new THREE.Vector3(p0.x + startDir.x * h0, 0, p0.z + startDir.z * h0),
      new THREE.Vector3(p1.x - safeEnd.x * h1, 0, p1.z - safeEnd.z * h1),
      new THREE.Vector3(p1.x, 0, p1.z)
    );
    return resampleCurveUniform(bez, Math.max(0.75, bez.getLength() / Math.max(20, samples)), 20, 60);
  }

  return [p0, p1];
}

/**
 * 統一生成 3D 預覽與提交存檔共用的平滑軌道控制點序列（保證所見即所得、切線連續）。
 */
export function buildSmoothTrackDraftPoints(
  rawPoints: StationVec2[],
  opts?: {
    connectMode?: TrackConnectMode;
    startTangent?: StationVec2 | null;
    endTangent?: StationVec2 | null;
    startStrict?: boolean;
    endStrict?: boolean;
    samplesPerSpan?: number;
  }
): StationVec2[] {
  if (rawPoints.length < 2) return rawPoints;
  const mode = opts?.connectMode ?? 'auto';
  const samples = opts?.samplesPerSpan ?? 36;
  const startStrict = Boolean(opts?.startStrict);
  const endStrict = Boolean(opts?.endStrict);

  if (rawPoints.length === 2) {
    return buildSingleSmoothSpan(
      rawPoints[0],
      rawPoints[1],
      mode,
      opts?.startTangent,
      opts?.endTangent,
      samples,
      startStrict,
      endStrict
    );
  }

  // 多控制點樣條：在首尾段自動執行切線過渡，中間維持平滑 centripetal Catmull-Rom
  const lastIdx = rawPoints.length - 1;
  if (mode !== 'auto') {
    const prefix = rawPoints.slice(0, lastIdx);
    const prevTan =
      rawPoints.length >= 2
        ? normalizeVec2({
            x: rawPoints[lastIdx - 1].x - rawPoints[lastIdx - 2].x,
            z: rawPoints[lastIdx - 1].z - rawPoints[lastIdx - 2].z,
          })
        : opts?.startTangent;
    const span = buildSingleSmoothSpan(
      rawPoints[lastIdx - 1],
      rawPoints[lastIdx],
      mode,
      prevTan,
      opts?.endTangent,
      samples,
      false,
      endStrict
    );
    return dedupeClosePoints([...prefix, ...span.slice(1)], 0.14);
  }

  if (opts?.startTangent || opts?.endTangent) {
    const merged: StationVec2[] = [rawPoints[0]];
    for (let i = 0; i < lastIdx; i += 1) {
      const a = rawPoints[i];
      const b = rawPoints[i + 1];
      const span = buildSingleSmoothSpan(
        a,
        b,
        'auto',
        i === 0 ? opts?.startTangent : null,
        i === lastIdx - 1 ? opts?.endTangent : null,
        Math.max(16, Math.round(samples * 0.75)),
        i === 0 ? startStrict : false,
        i === lastIdx - 1 ? endStrict : false
      );
      merged.push(...span.slice(1));
    }
    return dedupeClosePoints(merged, 0.14);
  }

  return rawPoints;
}

/**
 * §3.2 若新舊軌道方向存在夾角，自動使用 CubicBezierCurve3 生成 G1 平滑過渡控制點。
 */
export function buildTangentTransitionPoints(
  p0: StationVec2,
  tan0: StationVec2,
  p1: StationVec2,
  samples = 16
): StationVec2[] {
  return buildSingleSmoothSpan(p0, p1, 'auto', tan0, null, samples);
}

export interface TrackCurveMetrics {
  lengthM: number;
  minRadiusM: number | null;
  maxGradePermille: number;
  level: 'ok' | 'warn' | 'error';
}

/**
 * §3.2 即時計算樣條軌道的最小平面曲線半徑 R(m) 與最大縱坡 g(‰)。
 */
export function estimateTrackCurveMetrics(
  points: StationVec2[],
  layout?: FreeformStationLayout,
  floor: StationFloorId = 'B2'
): TrackCurveMetrics {
  if (points.length < 2) {
    return { lengthM: 0, minRadiusM: null, maxGradePermille: 0, level: 'ok' };
  }
  const curve = buildTrackCurve(points);
  const lengthM = curve.getLength();
  let minR = Infinity;

  if (points.length >= 3 && lengthM >= 4) {
    const n = Math.max(18, Math.min(60, Math.round(lengthM / 2)));
    const sampled = curve.getPoints(n);
    for (let i = 1; i < sampled.length - 1; i += 1) {
      const a = sampled[i - 1];
      const b = sampled[i];
      const c = sampled[i + 1];
      const ab = Math.hypot(b.x - a.x, b.z - a.z);
      const bc = Math.hypot(c.x - b.x, c.z - b.z);
      const ca = Math.hypot(c.x - a.x, c.z - a.z);
      const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
      if (cross > 1e-4) {
        const r = (ab * bc * ca) / (2 * cross);
        if (r < minR) minR = r;
      }
    }
  }

  let maxGradePermille = 0;
  if (layout) {
    const prof = buildSlopedTrackVerticalProfile(
      curve,
      getFloorY(floor),
      getStationOrigin(layout),
      layout
    );
    maxGradePermille = prof.maxGradePermille;
  }

  const minRadiusM = Number.isFinite(minR) && minR < 5000 ? Math.round(minR) : null;
  let level: 'ok' | 'warn' | 'error' = 'ok';
  if (
    (minRadiusM !== null && minRadiusM < STATION_CONSTANTS.MIN_CURVE_RADIUS_ERR) ||
    maxGradePermille > STATION_CONSTANTS.MAX_GRADE_PERMILLE
  ) {
    level = 'error';
  } else if (
    (minRadiusM !== null && minRadiusM < STATION_CONSTANTS.MIN_CURVE_RADIUS_WARN) ||
    maxGradePermille > STATION_CONSTANTS.WARN_GRADE_PERMILLE
  ) {
    level = 'warn';
  }

  return {
    lengthM: Number(lengthM.toFixed(1)),
    minRadiusM,
    maxGradePermille,
    level,
  };
}

/**
 * §3.2 雙端對稱拓撲一鍵切換：雙端貫通、左進右出、右進左出、終點站折返、端頭存車線。
 */
export function applyTrackTopologyMode(
  layout: FreeformStationLayout,
  floor: StationFloorId,
  mode: TrackTopologyMode,
  lineId?: string
): FreeformStationLayout {
  const tracks = layout.tracks.filter((t) => !t.id.startsWith('tr-pocket-'));
  const floorTracks = tracks.filter((t) => t.floor === floor);
  if (floorTracks.length === 0) return layout;

  const updatedTracks = tracks.map((t) => {
    if (t.floor !== floor) return t;
    if (mode === 'both') {
      return {
        ...t,
        hasStartPortal: false,
        hasEndPortal: false,
        hasStartBuffer: false,
        hasEndBuffer: false,
        isTurnback: false,
      };
    }
    if (mode === 'left-in-right-out') {
      return {
        ...t,
        hasStartPortal: false,
        hasEndPortal: false,
        hasStartBuffer: false,
        hasEndBuffer: false,
        direction: 'forward' as const,
        isTurnback: false,
      };
    }
    if (mode === 'right-in-left-out') {
      return {
        ...t,
        hasStartPortal: false,
        hasEndPortal: false,
        hasStartBuffer: false,
        hasEndBuffer: false,
        direction: 'reverse' as const,
        isTurnback: false,
      };
    }
    if (mode === 'turnback') {
      return {
        ...t,
        hasStartPortal: false,
        hasEndPortal: false,
        hasStartBuffer: false,
        hasEndBuffer: true,
        direction: 'both' as const,
        isTurnback: true,
      };
    }
    // pocket-track
    return {
      ...t,
      hasStartPortal: false,
      hasEndPortal: false,
      hasStartBuffer: false,
      hasEndBuffer: false,
      isTurnback: false,
    };
  });

  if (mode === 'pocket-track' && floorTracks.length >= 2) {
    const a = floorTracks[0];
    const b = floorTracks[1];
    const pA0 = a.points[a.points.length - 1];
    const pB0 = b.points[b.points.length - 1];
    const midZ = (pA0.z + pB0.z) * 0.5;
    const maxX = Math.max(pA0.x, pB0.x);
    updatedTracks.push({
      id: `tr-pocket-${floor.toLowerCase()}`,
      floor,
      lineId: lineId ?? a.lineId,
      points: [
        { x: maxX - 28, z: midZ },
        { x: maxX - 6, z: midZ },
        { x: maxX + 16, z: midZ },
      ],
      direction: 'both',
      hasStartPortal: false,
      hasEndPortal: false,
      hasStartBuffer: true,
      hasEndBuffer: true,
      isTurnback: true,
      speedLimitKmh: 35,
    });
  }

  return { ...layout, tracks: updatedTracks };
}

/** §4.3 鏡像複製（沿站台中軸線 Z=0 一鍵鏡像複製構件） */
export function mirrorFixtureAcrossCenterline(
  layout: FreeformStationLayout,
  fixtureId: string
): { layout: FreeformStationLayout; newId: string | null } {
  const src = layout.fixtures.find((f) => f.id === fixtureId);
  if (!src) return { layout, newId: null };
  const newId = uid('fx');
  const mirrored: FreeformFixture = {
    ...src,
    id: newId,
    z: Number((-src.z).toFixed(2)),
    rotation: (360 - Math.round(src.rotation)) % 360,
  };
  return {
    layout: normalizeFreeformExitLabels({
      ...layout,
      fixtures: [...layout.fixtures, mirrored],
    }),
    newId,
  };
}

/** §4.3 線性陣列複製（依指定數量與間距排列閘機/立柱/TVM/燈箱） */
export function arrayDuplicateFixture(
  layout: FreeformStationLayout,
  fixtureId: string,
  count: number,
  stepX: number,
  stepZ: number
): FreeformStationLayout {
  const src = layout.fixtures.find((f) => f.id === fixtureId);
  if (!src || count < 1) return layout;
  const clampedCount = Math.min(12, Math.max(1, Math.round(count)));
  const extras: FreeformFixture[] = [];
  for (let i = 1; i <= clampedCount; i += 1) {
    extras.push({
      ...src,
      id: uid('fx'),
      x: Number((src.x + stepX * i).toFixed(2)),
      z: Number((src.z + stepZ * i).toFixed(2)),
    });
  }
  return normalizeFreeformExitLabels({
    ...layout,
    fixtures: [...layout.fixtures, ...extras],
  });
}

/** §5 沿目標月台邊緣自動補齊屏蔽門 */
export function autoFillPsdForFloor(
  layout: FreeformStationLayout,
  floor: StationFloorId,
  lineId: string,
  psdMode: PsdMode = 'full'
): FreeformStationLayout {
  const plats = layout.slabs.filter((s) => s.floor === floor && s.kind === 'platform');
  const tracks = layout.tracks.filter((t) => t.floor === floor && t.points.length >= 2);
  if (plats.length === 0 || tracks.length === 0) return layout;

  const trackPts: StationVec2[] = [];
  for (const tr of tracks) {
    const c = buildTrackCurve(tr.points);
    c.getPoints(24).forEach((p) => trackPts.push({ x: p.x, z: p.z }));
  }

  const nextFixtures = [...layout.fixtures];
  for (const slab of plats) {
    for (let i = 0; i < slab.points.length; i += 1) {
      const a = slab.points[i];
      const b = slab.points[(i + 1) % slab.points.length];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 8) continue;
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const minD = trackPts.reduce(
        (acc, p) => Math.min(acc, Math.hypot(p.x - midX, p.z - midZ)),
        Infinity
      );
      if (minD > 3.6) continue;
      const tx = (b.x - a.x) / segLen;
      const tz = (b.z - a.z) / segLen;
      let nx = -tz;
      let nz = tx;
      if (!pointInPolygon(midX + nx * 0.5, midZ + nz * 0.5, slab.points)) {
        nx = -nx;
        nz = -nz;
      }
      const px = Number((midX + nx * PSD_HALF_THICK_M).toFixed(2));
      const pz = Number((midZ + nz * PSD_HALF_THICK_M).toFixed(2));
      const exists = nextFixtures.some(
        (f) => f.floor === floor && f.kind === 'psd' && Math.hypot(f.x - px, f.z - pz) < 4
      );
      if (!exists) {
        nextFixtures.push({
          id: uid('fx'),
          floor,
          kind: 'psd',
          x: px,
          z: pz,
          rotation: Number(((Math.atan2(tz, tx) * 180) / Math.PI).toFixed(1)),
          length: Number(Math.max(6, segLen - 2).toFixed(1)),
          lineId,
          psdMode,
          ledStripEnabled: true,
        });
      }
    }
  }
  return { ...layout, fixtures: nextFixtures };
}

/**
 * 依據站台型態與車體寬度常數反推股道中心位置，確保列車與車門絕不吃進月台或屏蔽門。
 */
export function buildFreeformTemplate(
  templateId: FreeformTemplateId,
  servingLineIds: string[],
  withPsd = true
): FreeformStationLayout {
  const lineA = servingLineIds[0] ?? 'line-a';
  const lineB = servingLineIds[1] ?? servingLineIds[0] ?? 'line-b';
  const lineC = servingLineIds[2] ?? lineA;

  const slabs: FreeformSlab[] = [];
  const tracks: FreeformTrack[] = [];
  const switches: FreeformSwitch[] = [];
  const fixtures: FreeformFixture[] = [];

  const gap = TRACK_CENTER_FROM_PLATFORM_EDGE_M; // 1.80m
  const dTrack = DOUBLE_TRACK_SPACING_M; // 4.40m

  if (templateId === 'island') {
    const platHalfW = 5.4;
    const trZ = platHalfW + gap; // 7.20m -> zero clipping!

    slabs.push({
      id: 'sl-b1-main',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 50, 22, 3.0),
      cornerRadius: 1.8,
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 26, 15),
      cornerRadius: 1.0,
    });
    slabs.push({
      id: 'sl-b2-plat',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 0, 44, platHalfW * 2, 1.2),
      cornerRadius: 0.8,
    });

    tracks.push(
      {
        id: 'tr-a-up',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -50, z: -trZ }, { x: 0, z: -trZ }, { x: 50, z: -trZ }],
        direction: 'reverse',
        hasStartPortal: false,
        hasEndPortal: false,
      },
      {
        id: 'tr-a-dn',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -50, z: trZ }, { x: 0, z: trZ }, { x: 50, z: trZ }],
        direction: 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      }
    );

    switches.push({
      id: 'sw-1',
      floor: 'B2',
      kind: 'single-crossover',
      trackAId: 'tr-a-up',
      tA: 0.14,
      trackBId: 'tr-a-dn',
      tB: 0.14,
      lineId: lineA,
    });

    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -18.5, z: 0, rotation: 90, length: 9.5 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 18.5, z: 0, rotation: 270, length: 9.5 },
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -20.5, z: -8.2, rotation: 22, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 20.5, z: -8.2, rotation: -22, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -20.5, z: 8.2, rotation: 162, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 20.5, z: 8.2, rotation: -162, label: 'D' },
      { id: 'fx-w1', floor: 'B1', kind: 'wall', x: 0, z: -10.8, rotation: 0, length: 34 },
      { id: 'fx-w2', floor: 'B1', kind: 'wall', x: 0, z: 10.8, rotation: 0, length: 34 },
      { id: 'fx-es1', floor: 'B1', kind: 'escalator', x: -9.5, z: -1.8, rotation: 0, connectsDown: true },
      { id: 'fx-st1', floor: 'B1', kind: 'stairs', x: -9.5, z: 2.0, rotation: 0, connectsDown: true },
      { id: 'fx-el1', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-es2', floor: 'B1', kind: 'escalator', x: 9.5, z: -1.8, rotation: 180, connectsDown: true, escalatorDirection: 'up' },
      { id: 'fx-st2', floor: 'B1', kind: 'stairs', x: 9.5, z: 2.0, rotation: 180, connectsDown: true },
      { id: 'fx-tvm-1', floor: 'B1', kind: 'tvm', x: -21.2, z: -3.2, rotation: 90, length: 4.0 },
      { id: 'fx-tvm-2', floor: 'B1', kind: 'tvm', x: 21.2, z: -3.2, rotation: 270, length: 4.0 },
      { id: 'fx-svc-1', floor: 'B1', kind: 'service-desk', x: 0, z: 8.6, rotation: 0 },
      { id: 'fx-sig-1', floor: 'B2', kind: 'signage', x: -12, z: 0, rotation: 90, length: 4.2, lineId: lineA, label: '往北 / 南' },
      { id: 'fx-sig-2', floor: 'B2', kind: 'signage', x: 12, z: 0, rotation: 90, length: 4.2, lineId: lineA, label: '出口 A–D' }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-psd-n', floor: 'B2', kind: 'psd', x: 0, z: -platHalfW + PSD_HALF_THICK_M, rotation: 0, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true },
        { id: 'fx-psd-s', floor: 'B2', kind: 'psd', x: 0, z: platHalfW - PSD_HALF_THICK_M, rotation: 180, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      stationOrigin: { ...DEFAULT_STATION_ORIGIN },
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'side') {
    const trZ = dTrack * 0.5; // 2.20m
    const platEdgeZ = trZ + gap; // 4.00m
    const platDepth = 6.2;
    const platCenterZ = platEdgeZ + platDepth * 0.5; // 7.10m

    slabs.push({
      id: 'sl-b1-bridge',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 46, 24, 2.5),
      cornerRadius: 1.5,
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 24, 20),
    });
    slabs.push({
      id: 'sl-b2-n',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, -platCenterZ, 42, platDepth, 0.9),
      cornerRadius: 0.6,
    });
    slabs.push({
      id: 'sl-b2-s',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, platCenterZ, 42, platDepth, 0.9),
      cornerRadius: 0.6,
    });

    tracks.push(
      {
        id: 'tr-s-1',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -50, z: -trZ }, { x: 0, z: -trZ }, { x: 50, z: -trZ }],
        direction: 'reverse',
        hasStartPortal: false,
        hasEndPortal: false,
      },
      {
        id: 'tr-s-2',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -50, z: trZ }, { x: 0, z: trZ }, { x: 50, z: trZ }],
        direction: 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      }
    );

    switches.push({
      id: 'sw-sc-1',
      floor: 'B2',
      kind: 'scissors',
      trackAId: 'tr-s-1',
      tA: 0.85,
      trackBId: 'tr-s-2',
      tB: 0.85,
      lineId: lineA,
    });

    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -17.6, z: 0, rotation: 90, length: 12 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 17.6, z: 0, rotation: 270, length: 12 },
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -19, z: -9, rotation: 0, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 19, z: -9, rotation: 0, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -19, z: 9, rotation: 180, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 19, z: 9, rotation: 180, label: 'D' },
      { id: 'fx-es1', floor: 'B1', kind: 'escalator', x: -8.5, z: -platCenterZ, rotation: 0, connectsDown: true },
      { id: 'fx-st1', floor: 'B1', kind: 'stairs', x: 8.5, z: -platCenterZ, rotation: 180, connectsDown: true },
      { id: 'fx-el1', floor: 'B1', kind: 'elevator', x: 0, z: -platCenterZ, rotation: 0, connectsDown: true },
      { id: 'fx-es2', floor: 'B1', kind: 'escalator', x: -8.5, z: platCenterZ, rotation: 0, connectsDown: true },
      { id: 'fx-st2', floor: 'B1', kind: 'stairs', x: 8.5, z: platCenterZ, rotation: 180, connectsDown: true },
      { id: 'fx-el2', floor: 'B1', kind: 'elevator', x: 0, z: platCenterZ, rotation: 0, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-psd-n', floor: 'B2', kind: 'psd', x: 0, z: -platEdgeZ - PSD_HALF_THICK_M, rotation: 180, length: 38, lineId: lineA },
        { id: 'fx-psd-s', floor: 'B2', kind: 'psd', x: 0, z: platEdgeZ + PSD_HALF_THICK_M, rotation: 0, length: 38, lineId: lineA }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      stationOrigin: { ...DEFAULT_STATION_ORIGIN },
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'double-island' || templateId === 'triple-island') {
    const isTriple = templateId === 'triple-island';
    const platW = 8.4;
    const innerTrackGap = dTrack; // 4.4m between middle pair
    const centersZ = isTriple
      ? [-16.4, 0, 16.4] // 三座島台（保持軌道間距 4.40m，避免重疊與洞門碰撞）
      : [-6.6, 6.6];     // 兩座島台

    const trackZs = isTriple
      ? [
          centersZ[0] - platW * 0.5 - gap,
          centersZ[0] + platW * 0.5 + gap,
          centersZ[1] - platW * 0.5 - gap,
          centersZ[1] + platW * 0.5 + gap,
          centersZ[2] - platW * 0.5 - gap,
          centersZ[2] + platW * 0.5 + gap,
        ]
      : [
          centersZ[0] - platW * 0.5 - gap,
          -innerTrackGap * 0.5,
          innerTrackGap * 0.5,
          centersZ[1] + platW * 0.5 + gap,
        ];

    const concourseDepth = isTriple ? 48 : 32;
    slabs.push({
      id: 'sl-b1-hub',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 56, concourseDepth, 4.0),
      cornerRadius: 2.0,
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 32, concourseDepth - 8),
    });

    centersZ.forEach((cz, idx) => {
      slabs.push({
        id: `sl-b2-p${idx}`,
        floor: 'B2',
        kind: 'platform',
        points: chamferRectPoints(0, cz, 46, platW, 1.0),
        cornerRadius: 0.7,
      });
      fixtures.push(
        { id: `fx-es-${idx}a`, floor: 'B1', kind: 'escalator', x: -10, z: cz, rotation: 0, connectsDown: true },
        { id: `fx-el-${idx}`, floor: 'B1', kind: 'elevator', x: 0, z: cz, rotation: 0, connectsDown: true },
        { id: `fx-es-${idx}b`, floor: 'B1', kind: 'escalator', x: 10, z: cz, rotation: 180, connectsDown: true }
      );
      if (withPsd) {
        const lid = idx === 1 && isTriple ? lineB : idx === 2 ? lineC : lineA;
        fixtures.push(
          { id: `fx-psd-${idx}n`, floor: 'B2', kind: 'psd', x: 0, z: cz - platW * 0.5 + PSD_HALF_THICK_M, rotation: 0, length: 42, lineId: lid },
          { id: `fx-psd-${idx}s`, floor: 'B2', kind: 'psd', x: 0, z: cz + platW * 0.5 - PSD_HALF_THICK_M, rotation: 180, length: 42, lineId: lid }
        );
      }
    });

    trackZs.forEach((zPos, idx) => {
      const lid =
        isTriple
          ? idx < 2
            ? lineA
            : idx < 4
            ? lineB
            : lineC
          : idx === 1 || idx === 2
          ? lineA
          : lineB;
      tracks.push({
        id: `tr-mi-${idx}`,
        floor: 'B2',
        lineId: lid,
        points: [{ x: -54, z: zPos }, { x: 0, z: zPos }, { x: 54, z: zPos }],
        direction: idx % 2 === 0 ? 'reverse' : 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      });
    });

    if (isTriple) {
      switches.push(
        { id: 'sw-ti-1', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-mi-1', tA: 0.14, trackBId: 'tr-mi-2', tB: 0.14, lineId: lineA },
        { id: 'sw-ti-2', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-mi-3', tA: 0.86, trackBId: 'tr-mi-4', tB: 0.86, lineId: lineB }
      );
    } else {
      switches.push(
        { id: 'sw-di-1', floor: 'B2', kind: 'scissors', trackAId: 'tr-mi-1', tA: 0.14, trackBId: 'tr-mi-2', tB: 0.14, lineId: lineA },
        { id: 'sw-di-2', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-mi-0', tA: 0.86, trackBId: 'tr-mi-1', tB: 0.86, lineId: lineB },
        { id: 'sw-di-3', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-mi-2', tA: 0.86, trackBId: 'tr-mi-3', tB: 0.86, lineId: lineB }
      );
    }

    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -18.8, z: 0, rotation: 90, length: concourseDepth - 16 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 18.8, z: 0, rotation: 270, length: concourseDepth - 16 },
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -24, z: -concourseDepth * 0.38, rotation: 0, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 24, z: -concourseDepth * 0.38, rotation: 0, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -24, z: concourseDepth * 0.38, rotation: 180, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 24, z: concourseDepth * 0.38, rotation: 180, label: 'D' }
    );

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      stationOrigin: { ...DEFAULT_STATION_ORIGIN },
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  // §4.1 西班牙式站台（雙線三台：中央島式上車 + 兩側側式下車）
  if (templateId === 'spanish') {
    const midHalfW = 4.2;
    const trZ = midHalfW + gap; // 5.96m
    const sideEdgeZ = trZ + gap; // 7.72m
    const sideDepth = 4.8;
    const sideCenterZ = sideEdgeZ + sideDepth * 0.5; // 10.12m

    slabs.push({
      id: 'sl-sp-b1',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 52, 32, 3.0),
      cornerRadius: 1.8,
    });
    slabs.push({
      id: 'sl-sp-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 28, 22),
      cornerRadius: 1.0,
    });
    // 中央島式站台（上車）
    slabs.push({
      id: 'sl-sp-mid',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 0, 44, midHalfW * 2, 1.0),
      cornerRadius: 0.7,
    });
    // 北側 / 南側側式站台（下車）
    slabs.push({
      id: 'sl-sp-n',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, -sideCenterZ, 44, sideDepth, 0.9),
      cornerRadius: 0.6,
    });
    slabs.push({
      id: 'sl-sp-s',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, sideCenterZ, 44, sideDepth, 0.9),
      cornerRadius: 0.6,
    });

    tracks.push(
      {
        id: 'tr-sp-n',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -52, z: -trZ }, { x: 0, z: -trZ }, { x: 52, z: -trZ }],
        direction: 'reverse',
        hasStartPortal: false,
        hasEndPortal: false,
      },
      {
        id: 'tr-sp-s',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -52, z: trZ }, { x: 0, z: trZ }, { x: 52, z: trZ }],
        direction: 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      }
    );

    switches.push({
      id: 'sw-sp-1',
      floor: 'B2',
      kind: 'scissors',
      trackAId: 'tr-sp-n',
      tA: 0.14,
      trackBId: 'tr-sp-s',
      tB: 0.14,
      lineId: lineA,
      turnoutNumber: 12,
    });

    fixtures.push(
      { id: 'fx-sp-g1', floor: 'B1', kind: 'gate', x: -17.2, z: 0, rotation: 90, length: 13 },
      { id: 'fx-sp-g2', floor: 'B1', kind: 'gate', x: 17.2, z: 0, rotation: 270, length: 13 },
      { id: 'fx-sp-exa', floor: 'B1', kind: 'exit', x: -24, z: -13.5, rotation: 15, label: 'A' },
      { id: 'fx-sp-exb', floor: 'B1', kind: 'exit', x: 24, z: -13.5, rotation: -15, label: 'B' },
      { id: 'fx-sp-exc', floor: 'B1', kind: 'exit', x: -24, z: 13.5, rotation: 165, label: 'C' },
      { id: 'fx-sp-exd', floor: 'B1', kind: 'exit', x: 24, z: 13.5, rotation: -165, label: 'D' },
      { id: 'fx-sp-es1', floor: 'B1', kind: 'escalator', x: -8.5, z: 0, rotation: 0, connectsDown: true, escalatorDirection: 'down' },
      { id: 'fx-sp-es2', floor: 'B1', kind: 'escalator', x: 8.5, z: 0, rotation: 180, connectsDown: true, escalatorDirection: 'down' },
      { id: 'fx-sp-el1', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-sp-esn', floor: 'B1', kind: 'escalator', x: 0, z: -sideCenterZ, rotation: 0, connectsDown: true, escalatorDirection: 'up' },
      { id: 'fx-sp-ess', floor: 'B1', kind: 'escalator', x: 0, z: sideCenterZ, rotation: 180, connectsDown: true, escalatorDirection: 'up' },
      { id: 'fx-sp-tvm', floor: 'B1', kind: 'tvm', x: -19, z: -6, rotation: 90, length: 4.4 },
      { id: 'fx-sp-svc', floor: 'B1', kind: 'service-desk', x: 0, z: -6.2, rotation: 0 },
      { id: 'fx-sp-sig', floor: 'B2', kind: 'signage', x: 0, z: 0, rotation: 90, length: 4.2, lineId: lineA, label: '雙側開門' }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-sp-p1', floor: 'B2', kind: 'psd', x: 0, z: -midHalfW + PSD_HALF_THICK_M, rotation: 0, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true },
        { id: 'fx-sp-p2', floor: 'B2', kind: 'psd', x: 0, z: midHalfW - PSD_HALF_THICK_M, rotation: 180, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true },
        { id: 'fx-sp-p3', floor: 'B2', kind: 'psd', x: 0, z: -sideEdgeZ - PSD_HALF_THICK_M, rotation: 180, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true },
        { id: 'fx-sp-p4', floor: 'B2', kind: 'psd', x: 0, z: sideEdgeZ + PSD_HALF_THICK_M, rotation: 0, length: 40, lineId: lineA, psdMode: 'full', ledStripEnabled: true }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      stationOrigin: { ...DEFAULT_STATION_ORIGIN },
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'y-hub') {
    const platHalfW = 5.3;
    const trZ = platHalfW + gap;

    slabs.push({
      id: 'sl-y-b1',
      floor: 'B1',
      kind: 'concourse',
      points: [
        { x: -24, z: -10 },
        { x: -6, z: -14 },
        { x: 18, z: -20 },
        { x: 26, z: -6 },
        { x: 14, z: 2 },
        { x: 26, z: 14 },
        { x: 14, z: 22 },
        { x: -10, z: 14 },
        { x: -24, z: 10 },
      ],
      curvedEdges: true,
    });
    slabs.push({
      id: 'sl-y-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: chamferRectPoints(-2, 0, 22, 14, 3.0),
      cornerRadius: 2.0,
    });
    slabs.push({
      id: 'sl-y-b2',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 0, 42, platHalfW * 2, 1.4),
      cornerRadius: 1.0,
    });

    tracks.push(
      {
        id: 'tr-y-a1',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -48, z: -trZ }, { x: -10, z: -trZ }, { x: 18, z: -trZ }, { x: 48, z: -trZ - 4.2 }],
        direction: 'reverse',
        hasStartPortal: false,
        hasEndPortal: false,
      },
      {
        id: 'tr-y-a2',
        floor: 'B2',
        lineId: lineA,
        points: [{ x: -48, z: trZ }, { x: -10, z: trZ }, { x: 18, z: trZ }, { x: 48, z: trZ - 4.2 }],
        direction: 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      }
    );

    const ang = (32 * Math.PI) / 180;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rotPt = (x: number, z: number) => ({
      x: Number((x * ca - z * sa).toFixed(2)),
      z: Number((x * sa + z * ca).toFixed(2)),
    });
    slabs.push({
      id: 'sl-y-b3',
      floor: 'B3',
      kind: 'platform',
      points: [rotPt(-20, -platHalfW), rotPt(20, -platHalfW), rotPt(20, platHalfW), rotPt(-20, platHalfW)],
      cornerRadius: 1.0,
    });
    tracks.push(
      {
        id: 'tr-y-b1',
        floor: 'B3',
        lineId: lineB,
        points: [rotPt(-46, -trZ), rotPt(0, -trZ), rotPt(46, -trZ)],
        direction: 'reverse',
        hasStartPortal: false,
        hasEndPortal: false,
      },
      {
        id: 'tr-y-b2',
        floor: 'B3',
        lineId: lineB,
        points: [rotPt(-46, trZ), rotPt(0, trZ), rotPt(46, trZ)],
        direction: 'forward',
        hasStartPortal: false,
        hasEndPortal: false,
      }
    );

    switches.push({
      id: 'sw-y-1',
      floor: 'B2',
      kind: 'single-crossover',
      trackAId: 'tr-y-a1',
      tA: 0.14,
      trackBId: 'tr-y-a2',
      tB: 0.14,
      lineId: lineA,
    });

    fixtures.push(
      { id: 'fx-y-g1', floor: 'B1', kind: 'gate', x: -17.2, z: 0, rotation: 90, length: 9 },
      { id: 'fx-y-g2', floor: 'B1', kind: 'gate', x: 11.5, z: 0, rotation: 270, length: 9 },
      { id: 'fx-y-ex1', floor: 'B1', kind: 'exit', x: -20.5, z: -7.5, rotation: -12, label: 'A' },
      { id: 'fx-y-ex2', floor: 'B1', kind: 'exit', x: 18.5, z: -13.5, rotation: -28, label: 'B' },
      { id: 'fx-y-ex3', floor: 'B1', kind: 'exit', x: 17.5, z: 14.0, rotation: 145, label: 'C' },
      { id: 'fx-y-el', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-y-el2', floor: 'B2', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-y-es1', floor: 'B1', kind: 'escalator', x: -8.5, z: -1.4, rotation: 0, connectsDown: true },
      { id: 'fx-y-es2', floor: 'B2', kind: 'escalator', x: -4.5, z: 1.5, rotation: 32, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-y-psd1', floor: 'B2', kind: 'psd', x: -1, z: -platHalfW + PSD_HALF_THICK_M, rotation: 0, length: 34, lineId: lineA },
        { id: 'fx-y-psd2', floor: 'B2', kind: 'psd', x: -1, z: platHalfW - PSD_HALF_THICK_M, rotation: 180, length: 34, lineId: lineA },
        { id: 'fx-y-psd3', floor: 'B3', kind: 'psd', ...rotPt(0, -platHalfW + PSD_HALF_THICK_M), rotation: 32, length: 36, lineId: lineB },
        { id: 'fx-y-psd4', floor: 'B3', kind: 'psd', ...rotPt(0, platHalfW - PSD_HALF_THICK_M), rotation: 212, length: 36, lineId: lineB }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: true,
      stationOrigin: { ...DEFAULT_STATION_ORIGIN },
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  // cross-transfer
  const platHalfW = 5.4;
  const trZ = platHalfW + gap;
  slabs.push({
    id: 'sl-c-b1',
    floor: 'B1',
    kind: 'concourse',
    points: chamferRectPoints(0, 0, 44, 30, 3.5),
    cornerRadius: 2.0,
  });
  slabs.push({
    id: 'sl-c-b1-paid',
    floor: 'B1',
    kind: 'paid',
    points: rectPoints(0, 0, 26, 18),
  });
  slabs.push({
    id: 'sl-c-b2',
    floor: 'B2',
    kind: 'platform',
    points: chamferRectPoints(0, 0, 42, platHalfW * 2, 1.0),
    cornerRadius: 0.8,
  });
  slabs.push({
    id: 'sl-c-b3',
    floor: 'B3',
    kind: 'platform',
    points: chamferRectPoints(0, 0, platHalfW * 2, 40, 1.0),
    cornerRadius: 0.8,
  });

  tracks.push(
    { id: 'tr-c-a1', floor: 'B2', lineId: lineA, points: [{ x: -48, z: -trZ }, { x: 0, z: -trZ }, { x: 48, z: -trZ }], direction: 'reverse', hasStartPortal: false, hasEndPortal: false },
    { id: 'tr-c-a2', floor: 'B2', lineId: lineA, points: [{ x: -48, z: trZ }, { x: 0, z: trZ }, { x: 48, z: trZ }], direction: 'forward', hasStartPortal: false, hasEndPortal: false },
    { id: 'tr-c-b1', floor: 'B3', lineId: lineB, points: [{ x: -trZ, z: -44 }, { x: -trZ, z: 0 }, { x: -trZ, z: 44 }], direction: 'forward', hasStartPortal: false, hasEndPortal: false },
    { id: 'tr-c-b2', floor: 'B3', lineId: lineB, points: [{ x: trZ, z: -44 }, { x: trZ, z: 0 }, { x: trZ, z: 44 }], direction: 'reverse', hasStartPortal: false, hasEndPortal: false }
  );

  switches.push(
    { id: 'sw-c-1', floor: 'B2', kind: 'scissors', trackAId: 'tr-c-a1', tA: 0.14, trackBId: 'tr-c-a2', tB: 0.14, lineId: lineA },
    { id: 'sw-c-2', floor: 'B3', kind: 'single-crossover', trackAId: 'tr-c-b1', tA: 0.84, trackBId: 'tr-c-b2', tB: 0.84, lineId: lineB }
  );

  fixtures.push(
    { id: 'fx-c-g1', floor: 'B1', kind: 'gate', x: -18.2, z: 0, rotation: 90, length: 11 },
    { id: 'fx-c-g2', floor: 'B1', kind: 'gate', x: 18.2, z: 0, rotation: 270, length: 11 },
    { id: 'fx-c-ex1', floor: 'B1', kind: 'exit', x: -19, z: -11, rotation: 0, label: 'A' },
    { id: 'fx-c-ex2', floor: 'B1', kind: 'exit', x: 19, z: -11, rotation: 0, label: 'B' },
    { id: 'fx-c-ex3', floor: 'B1', kind: 'exit', x: -19, z: 11, rotation: 180, label: 'C' },
    { id: 'fx-c-ex4', floor: 'B1', kind: 'exit', x: 19, z: 11, rotation: 180, label: 'D' },
    { id: 'fx-c-el1', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
    { id: 'fx-c-el2', floor: 'B2', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
    { id: 'fx-c-es1', floor: 'B1', kind: 'escalator', x: -9.5, z: -1.6, rotation: 0, connectsDown: true },
    { id: 'fx-c-es2', floor: 'B1', kind: 'escalator', x: 9.5, z: 1.6, rotation: 180, connectsDown: true },
    { id: 'fx-c-es3', floor: 'B2', kind: 'escalator', x: -1.6, z: -1.5, rotation: 90, connectsDown: true },
    { id: 'fx-c-es4', floor: 'B2', kind: 'escalator', x: 1.6, z: 1.5, rotation: 270, connectsDown: true }
  );

  if (withPsd) {
    fixtures.push(
      { id: 'fx-c-psd1', floor: 'B2', kind: 'psd', x: 0, z: -platHalfW + PSD_HALF_THICK_M, rotation: 0, length: 38, lineId: lineA },
      { id: 'fx-c-psd2', floor: 'B2', kind: 'psd', x: 0, z: platHalfW - PSD_HALF_THICK_M, rotation: 180, length: 38, lineId: lineA },
      { id: 'fx-c-psd3', floor: 'B3', kind: 'psd', x: -platHalfW + PSD_HALF_THICK_M, z: 0, rotation: 90, length: 36, lineId: lineB },
      { id: 'fx-c-psd4', floor: 'B3', kind: 'psd', x: platHalfW - PSD_HALF_THICK_M, z: 0, rotation: 270, length: 36, lineId: lineB }
    );
  }

  return normalizeFreeformExitLabels({
    version: 2,
    hasB3: true,
    stationOrigin: { ...DEFAULT_STATION_ORIGIN },
    slabs,
    tracks,
    switches,
    fixtures,
  });
}

export function getInitialFreeformLayout(
  station: MetroStation,
  servingLines: MetroLine[]
): FreeformStationLayout {
  if (station.interiorLayout?.freeform?.version === 2) {
    return cloneFreeformLayout(station.interiorLayout.freeform);
  }
  const lineIds = servingLines.map((l) => l.id);
  const template: FreeformTemplateId =
    servingLines.length >= 2
      ? 'cross-transfer'
      : station.platformType === 'double-island'
      ? 'double-island'
      : station.platformType === 'side'
      ? 'side'
      : 'island';
  return buildFreeformTemplate(
    template,
    lineIds,
    Boolean(station.hasPlatformScreenDoors)
  );
}

/**
 * 依據實際 3D 幾何面積、軌道長度、渡線長度與組數及設施數量精算營運指標與造價。
 */
export function evaluateFreeformStation(
  layout: FreeformStationLayout,
  station: MetroStation
): StationInteriorMetrics {
  let concourseSqm = 0;
  let platformSqm = 0;

  for (const s of layout.slabs) {
    const a = polygonAreaSqm(s.points);
    if (s.floor === 'B1') concourseSqm += a;
    else platformSqm += a;
  }

  let trackLengthMeters = 0;
  const trackByLine = new Map<string, FreeformTrack[]>();
  const trackFloors = new Set<StationFloorId>();

  for (const t of layout.tracks) {
    trackLengthMeters += getTrackLength(t);
    trackFloors.add(t.floor);
    const arr = trackByLine.get(t.lineId);
    if (arr) arr.push(t);
    else trackByLine.set(t.lineId, [t]);
  }

  let switchLengthMeters = 0;
  for (const sw of layout.switches) {
    const curves = buildSwitchCurves(sw, layout.tracks);
    for (const c of curves) switchLengthMeters += c.getLength();
  }

  let escalatorCount = 0;
  let stairsCount = 0;
  let elevatorCount = 0;
  let gateCount = 0;
  let exitCount = 0;
  let psdMeters = 0;
  let fullPsdMeters = 0;
  let wallMeters = 0;
  let tvmCount = 0;
  let serviceDeskCount = 0;
  let signageCount = 0;
  let adBoxCount = 0;
  let equipRoomCount = 0;
  let hydrantCount = 0;
  let entranceCorridorMeters = 0;
  let overLimitCorridorPenaltyYi = 0;

  for (const f of layout.fixtures) {
    if (f.kind === 'escalator') escalatorCount += 1;
    else if (f.kind === 'stairs') stairsCount += 1;
    else if (f.kind === 'elevator') elevatorCount += 1;
    else if (f.kind === 'gate') gateCount += Math.max(1, Math.round((f.length ?? 6) / 2.2));
    else if (f.kind === 'exit') {
      exitCount += 1;
      if (f.floor === 'B1') {
        const edge = findNearestConcourseEdgePoint(layout, f.x, f.z);
        if (edge && !edge.inside && edge.dist > STATION_CONSTANTS.MIN_ENTRANCE_DIRECT_M) {
          entranceCorridorMeters += edge.dist;
          if (edge.dist > STATION_CONSTANTS.MAX_ENTRANCE_LINK_M) {
            overLimitCorridorPenaltyYi += (edge.dist - STATION_CONSTANTS.MAX_ENTRANCE_LINK_M) * 0.015;
          }
        }
      }
    } else if (f.kind === 'psd') {
      if ((f.psdMode ?? 'full') !== 'none') {
        const len = f.length ?? 12;
        psdMeters += (f.psdMode ?? 'full') === 'full' ? len : len * 0.6;
        if ((f.psdMode ?? 'full') === 'full') fullPsdMeters += len;
      }
    } else if (f.kind === 'wall') wallMeters += f.length ?? 8;
    else if (f.kind === 'tvm') tvmCount += Math.max(1, Math.round((f.length ?? 4) / 1.4));
    else if (f.kind === 'service-desk') serviceDeskCount += 1;
    else if (f.kind === 'signage') signageCount += 1;
    else if (f.kind === 'ad-box') adBoxCount += 1;
    else if (f.kind === 'equipment-room') equipRoomCount += 1;
    else if (f.kind === 'hydrant') hydrantCount += 1;
  }

  const switchCount = layout.switches.length;
  const totalAreaSqm = Math.round(concourseSqm + platformSqm);
  const concourseAreaCells = Math.round(concourseSqm / 16);
  const platformAreaCells = Math.round(platformSqm / 16);
  const totalAreaCells = concourseAreaCells + platformAreaCells;
  const psdCount = Math.round(psdMeters / 2.5);
  const wallCount = Math.round(wallMeters / 4);
  const trackCellCount = Math.round((trackLengthMeters + switchLengthMeters) / 4);

  // 真實人流瓶頸模型：出入口 / 閘機 / 垂向設施 / 售票機 各自形成每分鐘上限，取最窄瓶頸
  const exitThroughput = exitCount > 0 ? exitCount * 78 : 8;
  const gateThroughput = gateCount > 0 ? gateCount * 28 : 10;
  const verticalThroughput =
    escalatorCount * 55 + stairsCount * 24 + elevatorCount * 14 + (escalatorCount + stairsCount + elevatorCount === 0 ? 12 : 0);
  const ticketingThroughput = Math.max(
    45,
    tvmCount * 26 + serviceDeskCount * 38 + gateCount * 10
  );
  const entryThroughputPerMin = Math.round(
    Math.min(exitThroughput, gateThroughput, verticalThroughput, ticketingThroughput)
  );

  const verticalScore =
    escalatorCount * 3.4 + stairsCount * 1.6 + elevatorCount * 1.5;
  const verticalFlowFactor = Number(Math.min(1.55, 0.55 + verticalScore / 22).toFixed(2));
  const gateFactor = Math.min(1.25, 0.62 + Math.min(gateCount, 18) * 0.036);
  const areaFactor = Math.min(1.3, 0.72 + platformSqm / 900);
  const exitFactor = Math.min(1.15, 0.6 + Math.min(exitCount, 6) * 0.09);
  const capacityBonusFactor = Number(
    Math.max(
      0.55,
      Math.min(
        1.98,
        verticalFlowFactor * (0.42 + gateFactor * 0.25 + areaFactor * 0.22 + exitFactor * 0.11)
      )
    ).toFixed(2)
  );

  const wayfindingScore = Math.round(
    Math.min(100, 32 + signageCount * 12 + serviceDeskCount * 14 + Math.min(exitCount, 4) * 5)
  );
  const facilityQualityScore = Math.round(
    Math.min(
      100,
      Math.max(
        18,
        24 +
          (fullPsdMeters >= 45 ? 16 : Math.min(12, psdMeters * 0.25)) +
          Math.min(14, escalatorCount * 3.5) +
          Math.min(10, elevatorCount * 5) +
          Math.min(10, tvmCount * 2.5) +
          Math.min(8, serviceDeskCount * 4) +
          Math.min(8, signageCount * 2.5) +
          Math.min(6, equipRoomCount * 3) +
          Math.min(6, hydrantCount * 2) -
          (exitCount === 0 ? 18 : 0) -
          (gateCount === 0 ? 16 : 0)
      )
    )
  );

  // 漏票率：缺少閘機/客服/設備室(票務監控) 會顯著增加逃票與漏票損失
  const rawLeakage =
    (gateCount === 0 ? 0.18 : gateCount < 4 ? (4 - gateCount) * 0.028 : 0.008) +
    (serviceDeskCount === 0 ? 0.024 : 0) +
    (equipRoomCount === 0 ? 0.012 : 0) +
    (tvmCount === 0 ? 0.016 : 0) -
    Math.min(0.012, serviceDeskCount * 0.006 + equipRoomCount * 0.004);
  const estimatedFareLeakageRate = Number(
    Math.max(0.005, Math.min(0.26, rawLeakage)).toFixed(3)
  );

  // 留存率：設施品質、導視、電梯/扶梯、消防安全共同決定乘客回流意願
  const estimatedRetentionRate = Number(
    Math.max(
      0.72,
      Math.min(1.06, 0.78 + facilityQualityScore * 0.0024 + (wayfindingScore - 50) * 0.0008)
    ).toFixed(3)
  );

  // 站務輔助用電 (MW)：依實際設備與面積估算
  const estimatedDailyPowerMw = Number(
    Math.max(
      0.08,
      0.08 +
        totalAreaSqm * 0.000085 +
        escalatorCount * 0.028 +
        elevatorCount * 0.032 +
        gateCount * 0.004 +
        psdMeters * 0.0012 +
        tvmCount * 0.005 +
        adBoxCount * 0.0045 +
        serviceDeskCount * 0.008 +
        equipRoomCount * 0.035 +
        signageCount * 0.0015 +
        exitCount * 0.016
    ).toFixed(3)
  );

  // 站內基礎非票務收入潛力 (萬元/日，實際會再乘上客流與 TOD)
  const estimatedDailyNonFareWan = Number(
    Math.max(
      0,
      adBoxCount * 1.45 +
        Math.min(18, concourseSqm * 0.0055) +
        tvmCount * 0.28 +
        serviceDeskCount * 0.42
    ).toFixed(2)
  );

  // 站務與維保人力成本 (萬元/日)
  const estimatedDailyStaffWan = Number(
    Math.max(
      0.4,
      0.85 +
        exitCount * 0.45 +
        serviceDeskCount * 0.55 +
        equipRoomCount * 0.35 +
        hydrantCount * 0.04 +
        (gateCount > 0 ? Math.min(1.2, gateCount * 0.04) : 0)
    ).toFixed(2)
  );

  const verticalSpeedBonus = Math.min(1.2, escalatorCount * 0.12 + elevatorCount * 0.08);
  const minutesPerFloor = Math.max(0.55, 1.65 - verticalSpeedBonus);
  const lineIds = Array.from(trackByLine.keys());
  const linePairTransferMinutes: Record<string, number> = {};
  let sumTransfer = 0;
  let pairCount = 0;

  for (let i = 0; i < lineIds.length; i += 1) {
    for (let j = i + 1; j < lineIds.length; j += 1) {
      const aId = lineIds[i];
      const bId = lineIds[j];
      const tAs = trackByLine.get(aId) ?? [];
      const tBs = trackByLine.get(bId) ?? [];
      let bestScore = Infinity;
      let bestMin = 2.0;
      for (const ta of tAs) {
        const ca = buildTrackCurve(ta.points);
        const pa = ca.getPointAt(0.5);
        for (const tb of tBs) {
          const cb = buildTrackCurve(tb.points);
          const pb = cb.getPointAt(0.5);
          const d = Math.hypot(pa.x - pb.x, pa.z - pb.z);
          const fg = Math.abs(getFloorIndex(ta.floor) - getFloorIndex(tb.floor));
          const score = d + fg * 32;
          if (score < bestScore) {
            bestScore = score;
            bestMin = Math.max(0.9, Math.min(9.5, d / 65 + fg * minutesPerFloor + 0.35));
          }
        }
      }
      const wayfindingPenalty = Math.max(0, (70 - wayfindingScore) * 0.012);
      const rounded = Number(Math.min(10.5, bestMin + wayfindingPenalty).toFixed(1));
      linePairTransferMinutes[canonicalLinePairKey(aId, bId)] = rounded;
      sumTransfer += rounded;
      pairCount += 1;
    }
  }

  const estimatedTransferMinutes =
    pairCount > 0
      ? Number((sumTransfer / pairCount).toFixed(1))
      : Number(
          Math.max(
            0.8,
            Math.min(
              4.6,
              minutesPerFloor +
                Math.max(0, 4 - escalatorCount) * 0.12 +
                Math.max(0, 4 - exitCount) * 0.1 +
                Math.max(0, (70 - wayfindingScore) * 0.012)
            )
          ).toFixed(1)
        );

  const alignFactor =
    station.alignment === 'underground'
      ? 1.0
      : station.alignment === 'elevated'
      ? 0.56
      : 0.42;

  const origin = getStationOrigin(layout);
  let maxGradePermille = 0;
  for (const t of layout.tracks) {
    if (t.points.length < 2) continue;
    const prof = buildSlopedTrackVerticalProfile(
      buildTrackCurve(t.points),
      getFloorY(t.floor),
      origin,
      layout
    );
    if (prof.maxGradePermille > maxGradePermille) {
      maxGradePermille = prof.maxGradePermille;
    }
  }
  const terrainReport = evaluateTerrainEngineering(layout, origin, maxGradePermille);

  const rawBuildYi =
    (totalAreaSqm * 0.00052 +
      (trackLengthMeters + switchLengthMeters) * 0.0038 +
      switchCount * 0.14 +
      escalatorCount * 0.05 +
      stairsCount * 0.02 +
      elevatorCount * 0.08 +
      gateCount * 0.015 +
      exitCount * 0.18 +
      entranceCorridorMeters * 0.0065 +
      psdMeters * 0.0035 +
      wallMeters * 0.0018 +
      tvmCount * 0.008 +
      serviceDeskCount * 0.025 +
      signageCount * 0.004 +
      adBoxCount * 0.008 +
      equipRoomCount * 0.045 +
      hydrantCount * 0.004 +
      (layout.hasB3 ? 1.25 : 0)) *
      alignFactor +
    overLimitCorridorPenaltyYi +
    terrainReport.extraBuildCostYi;

  const estimatedBuildCostYi = Number(Math.max(0.4, rawBuildYi).toFixed(2));

  const estimatedDailyMaintWan = Number(
    (
      (totalAreaSqm * 0.002 +
        (trackLengthMeters + switchLengthMeters) * 0.01 +
        switchCount * 0.25 +
        escalatorCount * 0.48 +
        elevatorCount * 0.55 +
        gateCount * 0.09 +
        exitCount * 0.65 +
        entranceCorridorMeters * 0.018 +
        psdMeters * 0.025 +
        tvmCount * 0.03 +
        serviceDeskCount * 0.12 +
        signageCount * 0.015 +
        adBoxCount * 0.03 +
        equipRoomCount * 0.18 +
        hydrantCount * 0.015) *
        (0.75 + alignFactor * 0.25) +
      terrainReport.extraDailyMaintWan
    ).toFixed(1)
  );

  const b2Tracks = layout.tracks.filter((t) => t.floor === 'B2').length;
  const b2Plats = layout.slabs.filter((s) => s.floor === 'B2' && s.kind === 'platform').length;
  let detectedLayoutLabel = '自由 3D 設計';
  if (trackFloors.size >= 2 && lineIds.length >= 2) {
    detectedLayoutLabel = '立體換乘樞紐';
  } else if (b2Tracks >= 6) {
    detectedLayoutLabel = '三島六線樞紐';
  } else if (b2Tracks >= 4) {
    detectedLayoutLabel = '雙島四線越行';
  } else if (b2Tracks === 2) {
    if (b2Plats >= 3) detectedLayoutLabel = '西班牙式雙線三台';
    else detectedLayoutLabel = b2Plats >= 2 ? '側式雙台' : '標準島式';
  } else if (b2Tracks === 1) {
    detectedLayoutLabel = '單線折返站';
  }

  const metrics: StationInteriorMetrics = {
    totalAreaCells,
    concourseAreaCells,
    platformAreaCells,
    trackCellCount,
    escalatorCount,
    stairsCount,
    elevatorCount,
    gateCount,
    exitCount,
    psdCount,
    wallCount,
    totalAreaSqm,
    trackLengthMeters: Math.round(trackLengthMeters),
    switchCount,
    switchLengthMeters: Math.round(switchLengthMeters),
    entranceCorridorMeters: Math.round(entranceCorridorMeters),
    tvmCount,
    serviceDeskCount,
    signageCount,
    adBoxCount,
    equipRoomCount,
    hydrantCount,
    entryThroughputPerMin,
    verticalFlowFactor,
    wayfindingScore,
    facilityQualityScore,
    estimatedDailyPowerMw,
    estimatedDailyNonFareWan,
    estimatedDailyStaffWan,
    estimatedFareLeakageRate,
    estimatedRetentionRate,
    cutVolumeM3: terrainReport.cutVolumeM3,
    fillVolumeM3: terrainReport.fillVolumeM3,
    retainingWallMeters: terrainReport.retainingWallMeters,
    viaductPierCount: terrainReport.viaductPierCount,
    deepExitCount: terrainReport.deepExitCount,
    maxGradePermille: terrainReport.maxGradePermille,
    terrainExtraCostYi: terrainReport.extraBuildCostYi,
    terrainExtraMaintWan: terrainReport.extraDailyMaintWan,
    capacityBonusFactor,
    estimatedTransferMinutes,
    linePairTransferMinutes,
    hasFullPsdCoverage: fullPsdMeters >= 45,
    estimatedBuildCostYi,
    estimatedDailyMaintWan,
    detectedLayoutLabel,
  };

  metrics.commitPayload = buildStationCommitPayload(layout, metrics, station);
  return metrics;
}

/** §7.2 「套用並儲存」回寫欄位契約產生器 */
export function buildStationCommitPayload(
  layout: FreeformStationLayout,
  metrics: StationInteriorMetrics,
  _station: MetroStation
): StationCommitPayload {
  const b2Tracks = layout.tracks.filter((t) => t.floor === 'B2').length;
  const b2Plats = layout.slabs.filter((s) => s.floor === 'B2' && s.kind === 'platform');
  let platformType: StationCommitPayload['platformType'] = 'island';
  if (metrics.detectedLayoutLabel === '立體換乘樞紐') platformType = 'interchange_stack';
  else if (metrics.detectedLayoutLabel.includes('西班牙')) platformType = 'spanish';
  else if (b2Tracks >= 4) platformType = 'double_island';
  else if (b2Plats.length >= 2) platformType = 'side';

  // 依據最長站台長度推算可容納最大列車節數（4 / 6 / 8 節）
  let maxPlatLen = 0;
  for (const s of b2Plats) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    maxPlatLen = Math.max(maxPlatLen, maxX - minX, maxZ - minZ);
  }
  const maxTrainCars = maxPlatLen >= 145 ? 8 : maxPlatLen > 0 && maxPlatLen < 95 ? 4 : 6;
  const targetPsdM = Math.max(40, b2Plats.length * 40);
  const actualPsdM = layout.fixtures
    .filter((f) => f.kind === 'psd' && (f.psdMode ?? 'full') !== 'none')
    .reduce((acc, f) => acc + (f.length ?? 12), 0);
  const psdCoverage = Number(Math.min(1, actualPsdM / targetPsdM).toFixed(2));

  const passengerCapacity = Math.round(
    (metrics.gateCount * 180 + metrics.exitCount * 240 + (metrics.totalAreaSqm ?? 0) * 1.15) *
      metrics.capacityBonusFactor
  );

  return {
    stationAreaM2: metrics.totalAreaSqm ?? 0,
    platformType,
    maxTrainCars,
    passengerCapacity: Math.max(400, passengerCapacity),
    avgTransferWalkTimeSec: Math.round(metrics.estimatedTransferMinutes * 60),
    hasFullPSD: metrics.hasFullPsdCoverage || psdCoverage >= 0.85,
    psdCoverage,
    hasTurnbackTrack: layout.tracks.some((t) => Boolean(t.isTurnback || t.hasStartBuffer || t.hasEndBuffer)),
    hasScissorsCrossover: layout.switches.some((sw) => sw.kind === 'scissors'),
    totalCapex: metrics.estimatedBuildCostYi,
    dailyOpex: metrics.estimatedDailyMaintWan,
  };
}

export function getTurnoutRecommendedSpeed(num?: 9 | 12 | 18): number {
  return TURNOUT_SPEED_KMH[num ?? 12];
}

export function inferPlatformTypeFromFreeform(
  metrics: StationInteriorMetrics
): PlatformLayoutType | undefined {
  if (metrics.detectedLayoutLabel.includes('三島') || metrics.detectedLayoutLabel.includes('雙島')) {
    return 'double-island';
  }
  if (metrics.detectedLayoutLabel === '側式雙台') return 'side';
  if (metrics.detectedLayoutLabel === '標準島式' || metrics.detectedLayoutLabel.includes('西班牙')) {
    return 'island';
  }
  if (metrics.detectedLayoutLabel === '立體換乘樞紐') return 'stacked';
  return undefined;
}
