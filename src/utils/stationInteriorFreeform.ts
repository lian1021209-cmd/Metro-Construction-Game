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
  StationFloorId,
  StationInteriorMetrics,
  StationVec2,
} from '../types/metro';
import { canonicalLinePairKey } from './stationInterior';

export const FLOOR_HEIGHT_M = 6.0;
export const SLAB_THICK_M = 0.48;
export const TRACK_DROP_M = 0.85;
export const RAIL_GAUGE_M = 1.435;
export const TRACK_BED_WIDTH_M = 3.2;

export type FreeformTemplateId =
  | 'island'
  | 'side'
  | 'double-island'
  | 'y-hub'
  | 'cross-transfer';

export function getFloorY(floor: StationFloorId): number {
  if (floor === 'B1') return 0;
  if (floor === 'B2') return -FLOOR_HEIGHT_M;
  return -FLOOR_HEIGHT_M * 2;
}

export function getFloorIndex(floor: StationFloorId): number {
  if (floor === 'B1') return 0;
  if (floor === 'B2') return 1;
  return 2;
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneFreeformLayout(layout: FreeformStationLayout): FreeformStationLayout {
  return {
    version: 2,
    hasB3: layout.hasB3,
    slabs: layout.slabs.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ x: p.x, z: p.z })),
    })),
    tracks: layout.tracks.map((t) => ({
      ...t,
      points: t.points.map((p) => ({ x: p.x, z: p.z })),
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
 * 自動偵測滑鼠附近最合適的一對軌道，用於 3D 空間中即時預覽與放置渡線／道岔。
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
  if (!a || !b) return null;
  if (a.dist > 14 || b.dist > 14) return null;

  const lenA = getTrackLength(a.track);
  const lenB = getTrackLength(b.track);
  const halfSpanM = kind === 'scissors' ? 9.0 : kind === 'turnout' ? 7.5 : 8.0;
  const dtA = Math.min(0.45, halfSpanM / Math.max(lenA, 1));
  const dtB = Math.min(0.45, halfSpanM / Math.max(lenB, 1));

  // Align tB slightly forward/backward from tA along tangent direction
  const tA = THREE.MathUtils.clamp(a.t, 0.08, 0.92);
  const tB = THREE.MathUtils.clamp(b.t, 0.08, 0.92);

  // Keep valid margin for scissors/single crossover span
  const clampedA = THREE.MathUtils.clamp(tA, dtA * 0.4, 1 - dtA * 0.4);
  const clampedB = THREE.MathUtils.clamp(tB, dtB * 0.4, 1 - dtB * 0.4);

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
 * 計算渡線或道岔的平滑 S 型三次貝茲樣條路徑（支援單渡線、剪刀交叉渡線、單開道岔）。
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
  const lenA = curveA.getLength();
  const lenB = curveB.getLength();

  const spanM = sw.kind === 'scissors' ? 16.5 : 14.0;
  const halfA = Math.min(0.42, (spanM * 0.5) / Math.max(lenA, 1));
  const halfB = Math.min(0.42, (spanM * 0.5) / Math.max(lenB, 1));

  const makeBranch = (
    cStart: THREE.Curve<THREE.Vector3>,
    tStart: number,
    cEnd: THREE.Curve<THREE.Vector3>,
    tEnd: number
  ): THREE.CubicBezierCurve3 => {
    const p0 = cStart.getPointAt(THREE.MathUtils.clamp(tStart, 0.01, 0.99));
    const tan0 = cStart.getTangentAt(THREE.MathUtils.clamp(tStart, 0.01, 0.99)).normalize();
    const p3 = cEnd.getPointAt(THREE.MathUtils.clamp(tEnd, 0.01, 0.99));
    const tan3 = cEnd.getTangentAt(THREE.MathUtils.clamp(tEnd, 0.01, 0.99)).normalize();

    const dir = p3.clone().sub(p0);
    const dist = dir.length();
    const s0 = tan0.dot(dir) >= 0 ? 1 : -1;
    const s3 = tan3.dot(dir) >= 0 ? 1 : -1;
    const handle = Math.max(2.2, dist * 0.46);

    const p1 = p0.clone().addScaledVector(tan0, s0 * handle);
    const p2 = p3.clone().addScaledVector(tan3, -s3 * handle);
    return new THREE.CubicBezierCurve3(p0, p1, p2, p3);
  };

  if (sw.kind === 'scissors') {
    return [
      makeBranch(curveA, sw.tA - halfA, curveB, sw.tB + halfB),
      makeBranch(curveA, sw.tA + halfA, curveB, sw.tB - halfB),
    ];
  }
  if (sw.kind === 'turnout') {
    return [makeBranch(curveA, sw.tA - halfA * 0.7, curveB, sw.tB + halfB * 0.85)];
  }
  return [makeBranch(curveA, sw.tA - halfA, curveB, sw.tB + halfB)];
}

/**
 * 依據模板與線路顏色建立真實比例的自由 3D 車站設計（1 unit = 1m）。
 */
export function buildFreeformTemplate(
  templateId: FreeformTemplateId,
  servingLineIds: string[],
  withPsd = true
): FreeformStationLayout {
  const lineA = servingLineIds[0] ?? 'line-a';
  const lineB = servingLineIds[1] ?? servingLineIds[0] ?? 'line-b';

  const slabs: FreeformSlab[] = [];
  const tracks: FreeformTrack[] = [];
  const switches: FreeformSwitch[] = [];
  const fixtures: FreeformFixture[] = [];

  if (templateId === 'island') {
    // B1 切角建築感站廳
    slabs.push({
      id: 'sl-b1-main',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 48, 22, 3.2),
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 26, 15),
    });

    // B2 標準島式站台
    slabs.push({
      id: 'sl-b2-plat',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 0, 42, 10.6, 1.0),
    });

    // 雙向平行主軌道 + 盡頭拱形隧道洞門 + 單渡線
    tracks.push({
      id: 'tr-a-up',
      floor: 'B2',
      lineId: lineA,
      points: [
        { x: -46, z: -7.1 },
        { x: 0, z: -7.1 },
        { x: 46, z: -7.1 },
      ],
      direction: 'reverse',
      hasStartPortal: true,
      hasEndPortal: true,
    });
    tracks.push({
      id: 'tr-a-dn',
      floor: 'B2',
      lineId: lineA,
      points: [
        { x: -46, z: 7.1 },
        { x: 0, z: 7.1 },
        { x: 46, z: 7.1 },
      ],
      direction: 'forward',
      hasStartPortal: true,
      hasEndPortal: true,
    });

    switches.push({
      id: 'sw-1',
      floor: 'B2',
      kind: 'single-crossover',
      trackAId: 'tr-a-up',
      tA: 0.16,
      trackBId: 'tr-a-dn',
      tB: 0.16,
      lineId: lineA,
    });

    // B1 進出站閘機組（左右對稱）
    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -13.0, z: 0, rotation: 90, length: 9.5 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 13.0, z: 0, rotation: 270, length: 9.5 }
    );

    // 地面出入口 A/B/C/D（帶微斜角建築動線）
    fixtures.push(
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -20.5, z: -7.5, rotation: 18, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 20.5, z: -7.5, rotation: -18, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -20.5, z: 7.5, rotation: 162, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 20.5, z: 7.5, rotation: -162, label: 'D' }
    );

    // 站廳外圍低矮剖面隔牆
    fixtures.push(
      { id: 'fx-w1', floor: 'B1', kind: 'wall', x: 0, z: -10.8, rotation: 0, length: 34 },
      { id: 'fx-w2', floor: 'B1', kind: 'wall', x: 0, z: 10.8, rotation: 0, length: 34 }
    );

    // 垂直連通：B1 -> B2 電扶梯、樓梯、玻璃垂梯
    fixtures.push(
      { id: 'fx-es1', floor: 'B1', kind: 'escalator', x: -9.5, z: -1.6, rotation: 0, connectsDown: true },
      { id: 'fx-st1', floor: 'B1', kind: 'stairs', x: -9.5, z: 2.0, rotation: 0, connectsDown: true },
      { id: 'fx-el1', floor: 'B1', kind: 'elevator', x: 0, z: -0.2, rotation: 0, connectsDown: true },
      { id: 'fx-es2', floor: 'B1', kind: 'escalator', x: 9.5, z: -1.6, rotation: 180, connectsDown: true },
      { id: 'fx-st2', floor: 'B1', kind: 'stairs', x: 9.5, z: 2.0, rotation: 180, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-psd-n', floor: 'B2', kind: 'psd', x: 0, z: -5.1, rotation: 0, length: 38, lineId: lineA },
        { id: 'fx-psd-s', floor: 'B2', kind: 'psd', x: 0, z: 5.1, rotation: 180, length: 38, lineId: lineA }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'side') {
    slabs.push({
      id: 'sl-b1-bridge',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 44, 24, 2.5),
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 24, 20),
    });
    // 側式雙站台
    slabs.push({
      id: 'sl-b2-n',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, -7.8, 42, 6.2, 0.8),
    });
    slabs.push({
      id: 'sl-b2-s',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 7.8, 42, 6.2, 0.8),
    });

    tracks.push(
      {
        id: 'tr-s-1',
        floor: 'B2',
        lineId: lineA,
        points: [
          { x: -48, z: -2.1 },
          { x: 0, z: -2.1 },
          { x: 48, z: -2.1 },
        ],
        direction: 'reverse',
        hasStartPortal: true,
        hasEndPortal: true,
      },
      {
        id: 'tr-s-2',
        floor: 'B2',
        lineId: lineA,
        points: [
          { x: -48, z: 2.1 },
          { x: 0, z: 2.1 },
          { x: 48, z: 2.1 },
        ],
        direction: 'forward',
        hasStartPortal: true,
        hasEndPortal: true,
      }
    );

    // 站外剪刀交叉渡線！
    switches.push({
      id: 'sw-sc-1',
      floor: 'B2',
      kind: 'scissors',
      trackAId: 'tr-s-1',
      tA: 0.84,
      trackBId: 'tr-s-2',
      tB: 0.84,
      lineId: lineA,
    });

    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -12, z: 0, rotation: 90, length: 12 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 12, z: 0, rotation: 270, length: 12 },
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -18, z: -8.5, rotation: 0, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 18, z: -8.5, rotation: 0, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -18, z: 8.5, rotation: 180, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 18, z: 8.5, rotation: 180, label: 'D' },
      { id: 'fx-es1', floor: 'B1', kind: 'escalator', x: -8.5, z: -7.6, rotation: 0, connectsDown: true },
      { id: 'fx-st1', floor: 'B1', kind: 'stairs', x: 8.5, z: -7.6, rotation: 180, connectsDown: true },
      { id: 'fx-el1', floor: 'B1', kind: 'elevator', x: 0, z: -7.8, rotation: 0, connectsDown: true },
      { id: 'fx-es2', floor: 'B1', kind: 'escalator', x: -8.5, z: 7.6, rotation: 0, connectsDown: true },
      { id: 'fx-st2', floor: 'B1', kind: 'stairs', x: 8.5, z: 7.6, rotation: 180, connectsDown: true },
      { id: 'fx-el2', floor: 'B1', kind: 'elevator', x: 0, z: 7.8, rotation: 0, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-psd-n', floor: 'B2', kind: 'psd', x: 0, z: -4.9, rotation: 180, length: 38, lineId: lineA },
        { id: 'fx-psd-s', floor: 'B2', kind: 'psd', x: 0, z: 4.9, rotation: 0, length: 38, lineId: lineA }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'double-island') {
    slabs.push({
      id: 'sl-b1-hub',
      floor: 'B1',
      kind: 'concourse',
      points: chamferRectPoints(0, 0, 56, 32, 4.0),
    });
    slabs.push({
      id: 'sl-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: rectPoints(0, 0, 32, 24),
    });
    slabs.push({
      id: 'sl-b2-n',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, -8.8, 46, 8.6, 1.0),
    });
    slabs.push({
      id: 'sl-b2-s',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 8.8, 46, 8.6, 1.0),
    });

    const ys = [-15.1, -2.3, 2.3, 15.1];
    ys.forEach((zPos, idx) => {
      tracks.push({
        id: `tr-di-${idx}`,
        floor: 'B2',
        lineId: idx === 1 || idx === 2 ? lineA : lineB,
        points: [
          { x: -52, z: zPos },
          { x: 0, z: zPos },
          { x: 52, z: zPos },
        ],
        direction: idx < 2 ? 'reverse' : 'forward',
        hasStartPortal: true,
        hasEndPortal: true,
      });
    });

    switches.push(
      { id: 'sw-di-1', floor: 'B2', kind: 'scissors', trackAId: 'tr-di-1', tA: 0.14, trackBId: 'tr-di-2', tB: 0.14, lineId: lineA },
      { id: 'sw-di-2', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-di-0', tA: 0.85, trackBId: 'tr-di-1', tB: 0.85, lineId: lineB },
      { id: 'sw-di-3', floor: 'B2', kind: 'single-crossover', trackAId: 'tr-di-2', tA: 0.85, trackBId: 'tr-di-3', tB: 0.85, lineId: lineB }
    );

    fixtures.push(
      { id: 'fx-g1', floor: 'B1', kind: 'gate', x: -16, z: 0, rotation: 90, length: 16 },
      { id: 'fx-g2', floor: 'B1', kind: 'gate', x: 16, z: 0, rotation: 270, length: 16 },
      { id: 'fx-ex-a', floor: 'B1', kind: 'exit', x: -24, z: -12, rotation: 0, label: 'A' },
      { id: 'fx-ex-b', floor: 'B1', kind: 'exit', x: 24, z: -12, rotation: 0, label: 'B' },
      { id: 'fx-ex-c', floor: 'B1', kind: 'exit', x: -24, z: 12, rotation: 180, label: 'C' },
      { id: 'fx-ex-d', floor: 'B1', kind: 'exit', x: 24, z: 12, rotation: 180, label: 'D' },
      { id: 'fx-ex-e', floor: 'B1', kind: 'exit', x: 0, z: -14.5, rotation: 0, label: 'E' },
      { id: 'fx-es1', floor: 'B1', kind: 'escalator', x: -10, z: -8.8, rotation: 0, connectsDown: true },
      { id: 'fx-el1', floor: 'B1', kind: 'elevator', x: 0, z: -8.8, rotation: 0, connectsDown: true },
      { id: 'fx-es2', floor: 'B1', kind: 'escalator', x: 10, z: -8.8, rotation: 180, connectsDown: true },
      { id: 'fx-es3', floor: 'B1', kind: 'escalator', x: -10, z: 8.8, rotation: 0, connectsDown: true },
      { id: 'fx-el2', floor: 'B1', kind: 'elevator', x: 0, z: 8.8, rotation: 0, connectsDown: true },
      { id: 'fx-es4', floor: 'B1', kind: 'escalator', x: 10, z: 8.8, rotation: 180, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-psd-1', floor: 'B2', kind: 'psd', x: 0, z: -13.0, rotation: 0, length: 42, lineId: lineB },
        { id: 'fx-psd-2', floor: 'B2', kind: 'psd', x: 0, z: -4.6, rotation: 180, length: 42, lineId: lineA },
        { id: 'fx-psd-3', floor: 'B2', kind: 'psd', x: 0, z: 4.6, rotation: 0, length: 42, lineId: lineA },
        { id: 'fx-psd-4', floor: 'B2', kind: 'psd', x: 0, z: 13.0, rotation: 180, length: 42, lineId: lineB }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: false,
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  if (templateId === 'y-hub') {
    // 非正交 Y 型斜角自由建築樞紐（展現多邊形站廳 + 弧形／斜向穿插軌道！）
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
    });
    slabs.push({
      id: 'sl-y-b1-paid',
      floor: 'B1',
      kind: 'paid',
      points: chamferRectPoints(-2, 0, 22, 14, 3.0),
    });

    // B2 水平弧線主線島台
    slabs.push({
      id: 'sl-y-b2',
      floor: 'B2',
      kind: 'platform',
      points: chamferRectPoints(0, 0, 42, 10.6, 1.4),
    });
    tracks.push(
      {
        id: 'tr-y-a1',
        floor: 'B2',
        lineId: lineA,
        points: [
          { x: -46, z: -7.1 },
          { x: -10, z: -7.1 },
          { x: 18, z: -7.1 },
          { x: 46, z: -11.5 },
        ],
        direction: 'reverse',
        hasStartPortal: true,
        hasEndPortal: true,
      },
      {
        id: 'tr-y-a2',
        floor: 'B2',
        lineId: lineA,
        points: [
          { x: -46, z: 7.1 },
          { x: -10, z: 7.1 },
          { x: 18, z: 7.1 },
          { x: 46, z: 2.7 },
        ],
        direction: 'forward',
        hasStartPortal: true,
        hasEndPortal: true,
      }
    );

    // B3 32° 斜向穿插換乘線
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
      points: [
        rotPt(-20, -5.2),
        rotPt(20, -5.2),
        rotPt(20, 5.2),
        rotPt(-20, 5.2),
      ],
    });
    tracks.push(
      {
        id: 'tr-y-b1',
        floor: 'B3',
        lineId: lineB,
        points: [rotPt(-44, -7.1), rotPt(0, -7.1), rotPt(44, -7.1)],
        direction: 'reverse',
        hasStartPortal: true,
        hasEndPortal: true,
      },
      {
        id: 'tr-y-b2',
        floor: 'B3',
        lineId: lineB,
        points: [rotPt(-44, 7.1), rotPt(0, 7.1), rotPt(44, 7.1)],
        direction: 'forward',
        hasStartPortal: true,
        hasEndPortal: true,
      }
    );

    switches.push({
      id: 'sw-y-1',
      floor: 'B2',
      kind: 'single-crossover',
      trackAId: 'tr-y-a1',
      tA: 0.16,
      trackBId: 'tr-y-a2',
      tB: 0.16,
      lineId: lineA,
    });

    fixtures.push(
      { id: 'fx-y-g1', floor: 'B1', kind: 'gate', x: -13, z: 0, rotation: 90, length: 9 },
      { id: 'fx-y-g2', floor: 'B1', kind: 'gate', x: 9, z: 0, rotation: 270, length: 9 },
      { id: 'fx-y-ex1', floor: 'B1', kind: 'exit', x: -20, z: -7, rotation: -12, label: 'A' },
      { id: 'fx-y-ex2', floor: 'B1', kind: 'exit', x: 18, z: -15, rotation: -28, label: 'B' },
      { id: 'fx-y-ex3', floor: 'B1', kind: 'exit', x: 18, z: 16, rotation: 145, label: 'C' },
      { id: 'fx-y-el', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-y-el2', floor: 'B2', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
      { id: 'fx-y-es1', floor: 'B1', kind: 'escalator', x: -8.5, z: -1.4, rotation: 0, connectsDown: true },
      { id: 'fx-y-es2', floor: 'B2', kind: 'escalator', x: -4.5, z: 1.5, rotation: 32, connectsDown: true }
    );

    if (withPsd) {
      fixtures.push(
        { id: 'fx-y-psd1', floor: 'B2', kind: 'psd', x: -1, z: -5.1, rotation: 0, length: 34, lineId: lineA },
        { id: 'fx-y-psd2', floor: 'B2', kind: 'psd', x: -1, z: 5.1, rotation: 180, length: 34, lineId: lineA },
        { id: 'fx-y-psd3', floor: 'B3', kind: 'psd', ...rotPt(0, -5.1), rotation: 32, length: 36, lineId: lineB },
        { id: 'fx-y-psd4', floor: 'B3', kind: 'psd', ...rotPt(0, 5.1), rotation: 212, length: 36, lineId: lineB }
      );
    }

    return normalizeFreeformExitLabels({
      version: 2,
      hasB3: true,
      slabs,
      tracks,
      switches,
      fixtures,
    });
  }

  // cross-transfer（十字立體換乘樞紐）
  slabs.push({
    id: 'sl-c-b1',
    floor: 'B1',
    kind: 'concourse',
    points: chamferRectPoints(0, 0, 44, 30, 3.5),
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
    points: chamferRectPoints(0, 0, 42, 10.6, 1.0),
  });
  slabs.push({
    id: 'sl-c-b3',
    floor: 'B3',
    kind: 'platform',
    points: chamferRectPoints(0, 0, 10.6, 40, 1.0),
  });

  tracks.push(
    {
      id: 'tr-c-a1',
      floor: 'B2',
      lineId: lineA,
      points: [{ x: -46, z: -7.1 }, { x: 0, z: -7.1 }, { x: 46, z: -7.1 }],
      direction: 'reverse',
      hasStartPortal: true,
      hasEndPortal: true,
    },
    {
      id: 'tr-c-a2',
      floor: 'B2',
      lineId: lineA,
      points: [{ x: -46, z: 7.1 }, { x: 0, z: 7.1 }, { x: 46, z: 7.1 }],
      direction: 'forward',
      hasStartPortal: true,
      hasEndPortal: true,
    },
    {
      id: 'tr-c-b1',
      floor: 'B3',
      lineId: lineB,
      points: [{ x: -7.1, z: -42 }, { x: -7.1, z: 0 }, { x: -7.1, z: 42 }],
      direction: 'forward',
      hasStartPortal: true,
      hasEndPortal: true,
    },
    {
      id: 'tr-c-b2',
      floor: 'B3',
      lineId: lineB,
      points: [{ x: 7.1, z: -42 }, { x: 7.1, z: 0 }, { x: 7.1, z: 42 }],
      direction: 'reverse',
      hasStartPortal: true,
      hasEndPortal: true,
    }
  );

  switches.push(
    { id: 'sw-c-1', floor: 'B2', kind: 'scissors', trackAId: 'tr-c-a1', tA: 0.16, trackBId: 'tr-c-a2', tB: 0.16, lineId: lineA },
    { id: 'sw-c-2', floor: 'B3', kind: 'single-crossover', trackAId: 'tr-c-b1', tA: 0.82, trackBId: 'tr-c-b2', tB: 0.82, lineId: lineB }
  );

  fixtures.push(
    { id: 'fx-c-g1', floor: 'B1', kind: 'gate', x: -13, z: 0, rotation: 90, length: 11 },
    { id: 'fx-c-g2', floor: 'B1', kind: 'gate', x: 13, z: 0, rotation: 270, length: 11 },
    { id: 'fx-c-ex1', floor: 'B1', kind: 'exit', x: -18, z: -11, rotation: 0, label: 'A' },
    { id: 'fx-c-ex2', floor: 'B1', kind: 'exit', x: 18, z: -11, rotation: 0, label: 'B' },
    { id: 'fx-c-ex3', floor: 'B1', kind: 'exit', x: -18, z: 11, rotation: 180, label: 'C' },
    { id: 'fx-c-ex4', floor: 'B1', kind: 'exit', x: 18, z: 11, rotation: 180, label: 'D' },
    { id: 'fx-c-el1', floor: 'B1', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
    { id: 'fx-c-el2', floor: 'B2', kind: 'elevator', x: 0, z: 0, rotation: 0, connectsDown: true },
    { id: 'fx-c-es1', floor: 'B1', kind: 'escalator', x: -9.5, z: -1.6, rotation: 0, connectsDown: true },
    { id: 'fx-c-es2', floor: 'B1', kind: 'escalator', x: 9.5, z: 1.6, rotation: 180, connectsDown: true },
    { id: 'fx-c-es3', floor: 'B2', kind: 'escalator', x: -1.6, z: -1.5, rotation: 90, connectsDown: true },
    { id: 'fx-c-es4', floor: 'B2', kind: 'escalator', x: 1.6, z: 1.5, rotation: 270, connectsDown: true }
  );

  if (withPsd) {
    fixtures.push(
      { id: 'fx-c-psd1', floor: 'B2', kind: 'psd', x: 0, z: -5.1, rotation: 0, length: 38, lineId: lineA },
      { id: 'fx-c-psd2', floor: 'B2', kind: 'psd', x: 0, z: 5.1, rotation: 180, length: 38, lineId: lineA },
      { id: 'fx-c-psd3', floor: 'B3', kind: 'psd', x: -5.1, z: 0, rotation: 90, length: 36, lineId: lineB },
      { id: 'fx-c-psd4', floor: 'B3', kind: 'psd', x: 5.1, z: 0, rotation: 270, length: 36, lineId: lineB }
    );
  }

  return normalizeFreeformExitLabels({
    version: 2,
    hasB3: true,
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
 * 依據實際 3D 幾何面積（m²）、軌道長度（m）、道岔數量與設施數量即時評估營運與造價。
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

  let escalatorCount = 0;
  let stairsCount = 0;
  let elevatorCount = 0;
  let gateCount = 0;
  let exitCount = 0;
  let psdMeters = 0;
  let wallMeters = 0;

  for (const f of layout.fixtures) {
    if (f.kind === 'escalator') escalatorCount += 1;
    else if (f.kind === 'stairs') stairsCount += 1;
    else if (f.kind === 'elevator') elevatorCount += 1;
    else if (f.kind === 'gate') gateCount += Math.max(1, Math.round((f.length ?? 6) / 2.2));
    else if (f.kind === 'exit') exitCount += 1;
    else if (f.kind === 'psd') psdMeters += f.length ?? 12;
    else if (f.kind === 'wall') wallMeters += f.length ?? 8;
  }

  const switchCount = layout.switches.length;
  const totalAreaSqm = Math.round(concourseSqm + platformSqm);
  const concourseAreaCells = Math.round(concourseSqm / 16);
  const platformAreaCells = Math.round(platformSqm / 16);
  const totalAreaCells = concourseAreaCells + platformAreaCells;
  const psdCount = Math.round(psdMeters / 2.5);
  const wallCount = Math.round(wallMeters / 4);
  const trackCellCount = Math.round(trackLengthMeters / 4);

  // 1) 容量倍率
  const verticalScore =
    escalatorCount * 3.4 + stairsCount * 1.6 + elevatorCount * 1.5;
  const verticalFactor = Math.min(1.55, 0.8 + verticalScore / 22);
  const gateFactor = Math.min(1.25, 0.86 + Math.min(gateCount, 18) * 0.025);
  const areaFactor = Math.min(1.3, 0.82 + platformSqm / 900);
  const exitFactor = Math.min(1.15, 0.9 + Math.min(exitCount, 6) * 0.042);
  const capacityBonusFactor = Number(
    Math.max(
      0.78,
      Math.min(
        1.98,
        verticalFactor * (0.42 + gateFactor * 0.25 + areaFactor * 0.22 + exitFactor * 0.11)
      )
    ).toFixed(2)
  );

  // 2) 各線路間實際 3D 步行換乘時間
  const verticalSpeedBonus = Math.min(
    1.2,
    escalatorCount * 0.12 + elevatorCount * 0.08
  );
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
      const rounded = Number(bestMin.toFixed(1));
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
              4.0,
              minutesPerFloor + Math.max(0, 4 - escalatorCount) * 0.1 + Math.max(0, 4 - exitCount) * 0.08
            )
          ).toFixed(1)
        );

  // 3) 依真實幾何規模估算土建與機電造價（億元）
  const alignFactor =
    station.alignment === 'underground'
      ? 1.0
      : station.alignment === 'elevated'
      ? 0.56
      : 0.42;

  const rawBuildYi =
    (totalAreaSqm * 0.00052 +
      trackLengthMeters * 0.0038 +
      switchCount * 0.14 +
      escalatorCount * 0.05 +
      stairsCount * 0.02 +
      elevatorCount * 0.08 +
      gateCount * 0.015 +
      exitCount * 0.18 +
      psdMeters * 0.0035 +
      wallMeters * 0.0018 +
      (layout.hasB3 ? 1.25 : 0)) *
    alignFactor;

  const estimatedBuildCostYi = Number(Math.max(0.4, rawBuildYi).toFixed(2));

  const estimatedDailyMaintWan = Number(
    (
      (totalAreaSqm * 0.002 +
        trackLengthMeters * 0.01 +
        switchCount * 0.25 +
        escalatorCount * 0.48 +
        elevatorCount * 0.55 +
        gateCount * 0.09 +
        exitCount * 0.65 +
        psdMeters * 0.025) *
      (0.75 + alignFactor * 0.25)
    ).toFixed(1)
  );

  // 4) 自動識別站型
  const b2Tracks = layout.tracks.filter((t) => t.floor === 'B2').length;
  let detectedLayoutLabel = '自由 3D 設計';
  if (trackFloors.size >= 2 && lineIds.length >= 2) {
    detectedLayoutLabel = '立體換乘樞紐';
  } else if (b2Tracks >= 4) {
    detectedLayoutLabel = '雙島四線越行';
  } else if (b2Tracks === 2) {
    const b2Plats = layout.slabs.filter((s) => s.floor === 'B2').length;
    detectedLayoutLabel = b2Plats >= 2 ? '側式雙台' : '標準島式';
  } else if (b2Tracks === 1) {
    detectedLayoutLabel = '單線折返站';
  }

  return {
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
    capacityBonusFactor,
    estimatedTransferMinutes,
    linePairTransferMinutes,
    hasFullPsdCoverage: psdMeters >= 45,
    estimatedBuildCostYi,
    estimatedDailyMaintWan,
    detectedLayoutLabel,
  };
}

export function inferPlatformTypeFromFreeform(
  metrics: StationInteriorMetrics
): PlatformLayoutType | undefined {
  if (metrics.detectedLayoutLabel.includes('雙島')) return 'double-island';
  if (metrics.detectedLayoutLabel === '側式雙台') return 'side';
  if (metrics.detectedLayoutLabel === '標準島式') return 'island';
  if (metrics.detectedLayoutLabel === '立體換乘樞紐') return 'stacked';
  return undefined;
}
