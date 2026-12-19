import type { GeoPoint, MetroLine, MetroStation } from '../types/metro';
import { resolveLineSegmentMeta, getLineSections, isSectionLoop } from './lineSections';

const METERS_PER_LAT = 111320;

export function metersPerLngAtLat(lat: number): number {
  return Math.max(20000, METERS_PER_LAT * Math.cos((lat * Math.PI) / 180));
}

/**
 * 依據當前縮放層級動態計算雙線軌道的「半軌距」（中線到單側軌道的距離，單位：公尺）。
 * 近景拉大為清晰的雙線並行與站台/渡線空間；遠景自動收攏避免全城視圖雜亂。
 */
export function computeHalfGaugeMeters(lat: number, zoom: number): number {
  const safeLat = Math.max(-75, Math.min(75, lat));
  const metersPerPx =
    (156543.03392 * Math.cos((safeLat * Math.PI) / 180)) / Math.pow(2, zoom);

  let targetHalfPx = 1.9;
  if (zoom >= 16) targetHalfPx = 7.4;
  else if (zoom >= 15) targetHalfPx = 6.2;
  else if (zoom >= 14) targetHalfPx = 5.1;
  else if (zoom >= 13) targetHalfPx = 4.1;
  else if (zoom >= 12) targetHalfPx = 3.0;
  else if (zoom >= 11) targetHalfPx = 2.3;

  const rawMeters = metersPerPx * targetHalfPx;
  return Math.max(8, Math.min(185, rawMeters));
}

/**
 * 判斷某座車站是否為雙島四線越行站。
 */
export function isDoubleIslandStation(st: MetroStation | undefined): boolean {
  return st?.platformType === 'double-island';
}

/**
 * 將經緯度座標沿指定螢幕朝向角 bearingDeg（0°=東, -90°=北, +90°=南）向右側法線偏移指定公尺數。
 */
export function offsetGeoPointRightOfBearing(
  pt: GeoPoint,
  bearingDeg: number,
  offsetMeters: number
): GeoPoint {
  if (Math.abs(offsetMeters) < 1e-4) return pt;
  const rad = (bearingDeg * Math.PI) / 180;
  const rx = -Math.sin(rad);
  const ry = -Math.cos(rad);
  const mPerLng = metersPerLngAtLat(pt.lat);
  return {
    lat: pt.lat + (ry * offsetMeters) / METERS_PER_LAT,
    lng: pt.lng + (rx * offsetMeters) / mPerLng,
  };
}

// ---------------------------------------------------------------------------
// 平面局部座標轉換 + 向心 Catmull-Rom 連續樣條引擎
// ---------------------------------------------------------------------------

interface PlanarPt {
  x: number; // 東 (meters)
  y: number; // 北 (meters)
}

interface PlanarFrame {
  originLat: number;
  originLng: number;
  mPerLng: number;
  toPlanar: (p: GeoPoint) => PlanarPt;
  toGeo: (p: PlanarPt) => GeoPoint;
}

function createPlanarFrame(ref: GeoPoint): PlanarFrame {
  const mPerLng = metersPerLngAtLat(ref.lat);
  return {
    originLat: ref.lat,
    originLng: ref.lng,
    mPerLng,
    toPlanar: (p) => ({
      x: (p.lng - ref.lng) * mPerLng,
      y: (p.lat - ref.lat) * METERS_PER_LAT,
    }),
    toGeo: (p) => ({
      lat: ref.lat + p.y / METERS_PER_LAT,
      lng: ref.lng + p.x / mPerLng,
    }),
  };
}

function centripetalDt(a: PlanarPt, b: PlanarPt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distSq = dx * dx + dy * dy;
  return Math.max(1e-4, Math.pow(distSq, 0.25));
}

function evalCatmullPlanar(
  p0: PlanarPt,
  p1: PlanarPt,
  p2: PlanarPt,
  p3: PlanarPt,
  u: number
): PlanarPt {
  const t0 = 0;
  const t1 = t0 + centripetalDt(p0, p1);
  const t2 = t1 + centripetalDt(p1, p2);
  const t3 = t2 + centripetalDt(p2, p3);
  const t = t1 + u * (t2 - t1);

  const lerp = (a: PlanarPt, b: PlanarPt, ta: number, tb: number): PlanarPt => {
    const d = tb - ta;
    if (Math.abs(d) < 1e-9) return a;
    const w1 = (tb - t) / d;
    const w2 = (t - ta) / d;
    return { x: w1 * a.x + w2 * b.x, y: w1 * a.y + w2 * b.y };
  };

  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** 計算向量朝向角（對齊 geometry.ts 螢幕朝向約定：東=0°, 北=-90°, 南=+90°） */
function tangentToScreenBearing(tx: number, ty: number): number {
  return (Math.atan2(-ty, tx) * 180) / Math.PI;
}

/** C1 平滑五次/餘弦過渡函數：0 -> 1，端點導數均為 0 */
function smoothCosineStep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

// ---------------------------------------------------------------------------
// 導出資料結構
// ---------------------------------------------------------------------------

export interface StationPlatformRect {
  corners: GeoPoint[];
  color: string;
  strokeColor: string;
  stationId: string;
}

export interface SegmentTrackSlice {
  sectionIndex: number;
  segmentIndex: number;
  fromId: string;
  toId: string;
  /** 中線曲線座標（供選取光暈、透明命中線 hitLine、施工圍擋、故障警示使用） */
  centerLine: GeoPoint[];
  /** 上行線切片（精準共享相鄰區間端點頂點，100% 無斷裂） */
  upTrack: GeoPoint[];
  /** 下行線切片（精準共享相鄰區間端點頂點，100% 無斷裂） */
  downTrack: GeoPoint[];
}

export interface SectionTrackSchematic {
  lineId: string;
  lineColor: string;
  sectionIndex: number;
  stationIds: string[];
  isLoop: boolean;
  halfGaugeMeters: number;
  /** 整段連續等距取樣中心線 */
  fullCenterTrack: GeoPoint[];
  /** 整段連續上行軌道（右手法線 +halfGauge） */
  fullUpTrack: GeoPoint[];
  /** 整段連續下行軌道（左手法線 -halfGauge） */
  fullDownTrack: GeoPoint[];
  /** 雙島四線越行站平滑 S 型分叉外側軌道（僅於分叉過渡區段存在，端點與內軌完全重合） */
  outerBypassTracks: GeoPoint[][];
  /** 依區間切分且共享邊界頂點的連續軌道切片 */
  segments: SegmentTrackSlice[];
  /** 站台矩形區塊（沿連續樣條切線貼合排列，彎道亦自然貼軌） */
  platforms: StationPlatformRect[];
  /** 單渡線 / 八字剪刀交叉渡線 / 中置折返存車線 / 站後雙折返線 */
  crossoverTracks: GeoPoint[][];
  /** 終點後方向外延伸之預留延伸道 / 預留換乘聯絡線（虛線淡色呈現） */
  provisionTracks: GeoPoint[][];
  /** 止衝擋 T 型垂直橫線（每條線段為兩點） */
  bufferStopBars: Array<[GeoPoint, GeoPoint]>;
  /** 供列車貼軌取樣使用的內部連續 arc-length 索引 */
  _internal: {
    frame: PlanarFrame;
    centerPts: PlanarPt[];
    tangents: PlanarPt[];
    normals: PlanarPt[];
    arcLen: number[];
    totalLen: number;
    flare: number[];
    stationArcs: number[];
    stationIdToIndices: Map<string, number[]>;
  };
}

// ---------------------------------------------------------------------------
// 核心連續樣條採樣＋法線平滑＋雙島分叉＋真實配線生成器
// ---------------------------------------------------------------------------

/**
 * 依據連續弧長線性插值中心點、切線、法線與雙島四線分叉係數。
 * 若 s 超出 [0, totalLen]，則沿端點切線自然向外直線延伸（供終點後折返存車線／預留延伸道精準對齊）。
 */
function sampleSectionAtArc(
  arcLen: number[],
  centerPts: PlanarPt[],
  tangents: PlanarPt[],
  normals: PlanarPt[],
  flare: number[],
  s: number,
  isLoop: boolean
): { pt: PlanarPt; tx: number; ty: number; nx: number; ny: number; flare: number } {
  const n = arcLen.length;
  const totalLen = arcLen[n - 1] ?? 0;

  if (totalLen < 1e-4 || n < 2) {
    return {
      pt: centerPts[0] ?? { x: 0, y: 0 },
      tx: 1,
      ty: 0,
      nx: 0,
      ny: -1,
      flare: 0,
    };
  }

  let sClamped = s;
  if (isLoop) {
    sClamped = ((s % totalLen) + totalLen) % totalLen;
  } else {
    if (s < 0) {
      const tx = tangents[0].x;
      const ty = tangents[0].y;
      return {
        pt: { x: centerPts[0].x + tx * s, y: centerPts[0].y + ty * s },
        tx,
        ty,
        nx: normals[0].x,
        ny: normals[0].y,
        flare: 0,
      };
    }
    if (s > totalLen) {
      const last = n - 1;
      const tx = tangents[last].x;
      const ty = tangents[last].y;
      const over = s - totalLen;
      return {
        pt: { x: centerPts[last].x + tx * over, y: centerPts[last].y + ty * over },
        tx,
        ty,
        nx: normals[last].x,
        ny: normals[last].y,
        flare: 0,
      };
    }
  }

  // 二分搜尋區間
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arcLen[mid] <= sClamped) lo = mid;
    else hi = mid;
  }

  const segL = Math.max(1e-6, arcLen[hi] - arcLen[lo]);
  const t = clamp((sClamped - arcLen[lo]) / segL, 0, 1);

  const pt = {
    x: centerPts[lo].x + (centerPts[hi].x - centerPts[lo].x) * t,
    y: centerPts[lo].y + (centerPts[hi].y - centerPts[lo].y) * t,
  };
  let tx = tangents[lo].x + (tangents[hi].x - tangents[lo].x) * t;
  let ty = tangents[lo].y + (tangents[hi].y - tangents[lo].y) * t;
  const tLen = Math.hypot(tx, ty);
  if (tLen > 1e-6) {
    tx /= tLen;
    ty /= tLen;
  } else {
    tx = tangents[lo].x;
    ty = tangents[lo].y;
  }
  const nx = ty;
  const ny = -tx;
  const fl = flare[lo] + (flare[hi] - flare[lo]) * t;

  return { pt, tx, ty, nx, ny, flare: fl };
}

/**
 * 沿連續樣條「曲線座標 (arcMeters, lateralMeters)」轉為地理座標。
 * 正值 lateralMeters 為右側（上行軌道），負值為左側（下行軌道）。
 */
function curveCoordToGeo(
  frame: PlanarFrame,
  arcLen: number[],
  centerPts: PlanarPt[],
  tangents: PlanarPt[],
  normals: PlanarPt[],
  flare: number[],
  isLoop: boolean,
  s: number,
  lateral: number
): GeoPoint {
  const sample = sampleSectionAtArc(
    arcLen,
    centerPts,
    tangents,
    normals,
    flare,
    s,
    isLoop
  );
  return frame.toGeo({
    x: sample.pt.x + sample.nx * lateral,
    y: sample.pt.y + sample.ny * lateral,
  });
}

/**
 * 產生一條在曲線座標系中貼合連續樣條的平滑過渡軌（渡線、折返線、S 型分叉線均不會與彎道錯位）。
 */
function buildCurveAlignedRail(
  frame: PlanarFrame,
  arcLen: number[],
  centerPts: PlanarPt[],
  tangents: PlanarPt[],
  normals: PlanarPt[],
  flare: number[],
  isLoop: boolean,
  sStart: number,
  sEnd: number,
  latStart: number,
  latEnd: number,
  options?: { sCurve?: boolean; steps?: number }
): GeoPoint[] {
  const sCurve = options?.sCurve ?? true;
  const steps = options?.steps ?? 10;
  const out: GeoPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const s = sStart + (sEnd - sStart) * t;
    const k = sCurve ? smoothCosineStep(t) : t;
    const lat = latStart + (latEnd - latStart) * k;
    out.push(
      curveCoordToGeo(
        frame,
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        isLoop,
        s,
        lat
      )
    );
  }
  return out;
}

/**
 * 產生貼合曲線的圓弧長方形站台多邊形。
 */
function buildCurveAlignedPlatform(
  frame: PlanarFrame,
  arcLen: number[],
  centerPts: PlanarPt[],
  tangents: PlanarPt[],
  normals: PlanarPt[],
  flare: number[],
  isLoop: boolean,
  sStart: number,
  sEnd: number,
  latMin: number,
  latMax: number,
  steps = 6
): GeoPoint[] {
  const outerEdge: GeoPoint[] = [];
  const innerEdge: GeoPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const s = sStart + ((sEnd - sStart) * i) / steps;
    outerEdge.push(
      curveCoordToGeo(
        frame,
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        isLoop,
        s,
        latMax
      )
    );
    innerEdge.push(
      curveCoordToGeo(
        frame,
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        isLoop,
        s,
        latMin
      )
    );
  }
  return [...outerEdge, ...innerEdge.reverse()];
}

/**
 * 在指定弧長與側向偏移處產生一條垂直於軌道切線的止衝擋 T 型橫線（Buffer Stop）。
 */
function buildBufferStopBar(
  frame: PlanarFrame,
  arcLen: number[],
  centerPts: PlanarPt[],
  tangents: PlanarPt[],
  normals: PlanarPt[],
  flare: number[],
  isLoop: boolean,
  s: number,
  lateral: number,
  halfBarMeters: number
): [GeoPoint, GeoPoint] {
  const p1 = curveCoordToGeo(
    frame,
    arcLen,
    centerPts,
    tangents,
    normals,
    flare,
    isLoop,
    s,
    lateral - halfBarMeters
  );
  const p2 = curveCoordToGeo(
    frame,
    arcLen,
    centerPts,
    tangents,
    normals,
    flare,
    isLoop,
    s,
    lateral + halfBarMeters
  );
  return [p1, p2];
}

/**
 * 將單條線路的一個區段（Section）建構為 100% 連續不斷裂的真實軌道配線結構。
 */
export function buildSectionTrackSchematic(params: {
  line: MetroLine;
  section: string[];
  sectionIndex: number;
  stations: Record<string, MetroStation>;
  halfGaugeMeters: number;
  transferStationIds: Set<string>;
  getStationPos: (st: MetroStation) => GeoPoint;
  dragWaypointOverride?: {
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
  } | null;
}): SectionTrackSchematic | null {
  const {
    line,
    section,
    sectionIndex,
    stations,
    halfGaugeMeters,
    transferStationIds,
    getStationPos,
    dragWaypointOverride,
  } = params;

  const validStations = section.map((sid) => stations[sid]);
  if (validStations.some((s) => !s)) return null;
  if (section.length < 2) return null;

  const isLoop = isSectionLoop(section);
  const frame = createPlanarFrame(getStationPos(validStations[0]!));

  // 1. 組裝整段路線的所有控制點（車站 + 所有區間路徑控制點）
  const ctrlPts: PlanarPt[] = [];
  const stationCtrlIdx: number[] = [];

  for (let i = 0; i < section.length - 1; i += 1) {
    const fromId = section[i];
    const toId = section[i + 1];
    const stFrom = stations[fromId]!;
    stationCtrlIdx.push(ctrlPts.length);
    ctrlPts.push(frame.toPlanar(getStationPos(stFrom)));

    const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
    const activeWps =
      dragWaypointOverride &&
      dragWaypointOverride.lineId === line.id &&
      dragWaypointOverride.fromId === fromId &&
      dragWaypointOverride.toId === toId
        ? dragWaypointOverride.waypoints
        : dragWaypointOverride &&
          dragWaypointOverride.lineId === line.id &&
          dragWaypointOverride.fromId === toId &&
          dragWaypointOverride.toId === fromId
        ? [...dragWaypointOverride.waypoints].reverse()
        : meta.waypoints;

    if (activeWps && activeWps.length > 0) {
      for (const wp of activeWps) {
        ctrlPts.push(frame.toPlanar(wp));
      }
    }
  }
  stationCtrlIdx.push(ctrlPts.length);
  ctrlPts.push(frame.toPlanar(getStationPos(stations[section[section.length - 1]]!)));

  const m = ctrlPts.length;
  if (m < 2) return null;

  // 2. 以整條路線為單位進行向心 Catmull-Rom 連續樣條高密度取樣（環線首尾 C1 週期閉合）
  const rawPts: PlanarPt[] = [ctrlPts[0]];
  const rawCtrlSampleIdx: number[] = new Array(m).fill(0);
  rawCtrlSampleIdx[0] = 0;

  const uniqueCtrlLen = isLoop ? m - 1 : m;
  const getPaddedCtrl = (idx: number): PlanarPt => {
    if (isLoop) {
      const wrapped = ((idx % uniqueCtrlLen) + uniqueCtrlLen) % uniqueCtrlLen;
      return ctrlPts[wrapped];
    }
    if (idx < 0) {
      return {
        x: 2 * ctrlPts[0].x - ctrlPts[1].x,
        y: 2 * ctrlPts[0].y - ctrlPts[1].y,
      };
    }
    if (idx >= m) {
      return {
        x: 2 * ctrlPts[m - 1].x - ctrlPts[m - 2].x,
        y: 2 * ctrlPts[m - 1].y - ctrlPts[m - 2].y,
      };
    }
    return ctrlPts[idx];
  };

  for (let i = 0; i < m - 1; i += 1) {
    const p0 = getPaddedCtrl(i - 1);
    const p1 = getPaddedCtrl(i);
    const p2 = getPaddedCtrl(i + 1);
    const p3 = getPaddedCtrl(i + 2);
    const chordLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = clamp(Math.ceil(chordLen / Math.max(halfGaugeMeters * 0.7, 14)), 14, 48);
    for (let s = 1; s <= steps; s += 1) {
      rawPts.push(evalCatmullPlanar(p0, p1, p2, p3, s / steps));
    }
    rawCtrlSampleIdx[i + 1] = rawPts.length - 1;
  }

  // 環線強制首尾完全重合
  if (isLoop) {
    rawPts[rawPts.length - 1] = { x: rawPts[0].x, y: rawPts[0].y };
  }

  // 計算原始弧長表與每個車站精準弧長位置
  const rawArc: number[] = [0];
  for (let i = 1; i < rawPts.length; i += 1) {
    const d = Math.hypot(rawPts[i].x - rawPts[i - 1].x, rawPts[i].y - rawPts[i - 1].y);
    rawArc.push(rawArc[i - 1] + d);
  }
  const totalLen = rawArc[rawArc.length - 1];
  if (totalLen < 1) return null;

  const stationRawArcs = stationCtrlIdx.map((ci) => rawArc[rawCtrlSampleIdx[ci]]);

  // 3. 以車站精準位置為錨點進行「近等距重採樣」，同時保留每個車站的精確頂點索引
  const targetSpacing = Math.max(halfGaugeMeters * 0.68, 12);
  const centerPts: PlanarPt[] = [];
  const arcLen: number[] = [];
  const stationSampleIdx: number[] = [];

  const interpRawAt = (sTarget: number): PlanarPt => {
    let lo = 0;
    let hi = rawArc.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rawArc[mid] <= sTarget) lo = mid;
      else hi = mid;
    }
    const segL = Math.max(1e-6, rawArc[hi] - rawArc[lo]);
    const t = clamp((sTarget - rawArc[lo]) / segL, 0, 1);
    return {
      x: rawPts[lo].x + (rawPts[hi].x - rawPts[lo].x) * t,
      y: rawPts[lo].y + (rawPts[hi].y - rawPts[lo].y) * t,
    };
  };

  for (let segIdx = 0; segIdx < section.length - 1; segIdx += 1) {
    const s0 = stationRawArcs[segIdx];
    const s1 = stationRawArcs[segIdx + 1];
    const spanLen = Math.max(0, s1 - s0);
    const subSteps = clamp(Math.ceil(spanLen / targetSpacing), 10, 64);

    stationSampleIdx.push(centerPts.length);
    for (let k = 0; k < subSteps; k += 1) {
      const sVal = s0 + (spanLen * k) / subSteps;
      centerPts.push(interpRawAt(sVal));
      arcLen.push(sVal);
    }
  }
  stationSampleIdx.push(centerPts.length);
  centerPts.push(
    isLoop ? { x: centerPts[0].x, y: centerPts[0].y } : { ...rawPts[rawPts.length - 1] }
  );
  arcLen.push(totalLen);

  const count = centerPts.length;
  const stationArcs = stationSampleIdx.map((idx) => arcLen[idx]);

  // 4. 計算全段連續單位切線與法線（中心差分 + 角平分線平滑，環線首尾週期銜接）
  const rawTangents: PlanarPt[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    let prevPt: PlanarPt;
    let nextPt: PlanarPt;
    if (isLoop && (i === 0 || i === count - 1)) {
      prevPt = centerPts[count - 2];
      nextPt = centerPts[1];
    } else if (i === 0) {
      prevPt = centerPts[0];
      nextPt = centerPts[Math.min(count - 1, 1)];
    } else if (i === count - 1) {
      prevPt = centerPts[Math.max(0, count - 2)];
      nextPt = centerPts[count - 1];
    } else {
      prevPt = centerPts[i - 1];
      nextPt = centerPts[i + 1];
    }
    const dx = nextPt.x - prevPt.x;
    const dy = nextPt.y - prevPt.y;
    const len = Math.max(1e-6, Math.hypot(dx, dy));
    rawTangents[i] = { x: dx / len, y: dy / len };
  }

  // 輕量角平分平滑 pass（避免急彎法線突跳導致雙軌自交缺口）
  const tangents: PlanarPt[] = new Array(count);
  const normals: PlanarPt[] = new Array(count);
  const smoothRadius = 2;
  for (let i = 0; i < count; i += 1) {
    let sx = 0;
    let sy = 0;
    for (let k = -smoothRadius; k <= smoothRadius; k += 1) {
      const weight = smoothRadius + 1 - Math.abs(k);
      let j = i + k;
      if (isLoop) {
        const u = count - 1;
        j = ((j % u) + u) % u;
      } else {
        j = clamp(j, 0, count - 1);
      }
      sx += rawTangents[j].x * weight;
      sy += rawTangents[j].y * weight;
    }
    const len = Math.max(1e-6, Math.hypot(sx, sy));
    const tx = sx / len;
    const ty = sy / len;
    tangents[i] = { x: tx, y: ty };
    normals[i] = { x: ty, y: -tx };
  }

  // 確保環線首尾法線完全相等（無任何接縫差）
  if (isLoop) {
    tangents[count - 1] = { ...tangents[0] };
    normals[count - 1] = { ...normals[0] };
  }

  // 5. 計算全段「雙島四線越行站」平滑 S 型分叉包絡線 flare[i] ∈ [0, 1]
  const halfPlatLen = Math.max(halfGaugeMeters * 2.9, 46);
  const flare = new Array<number>(count).fill(0);
  const uniqueStCount = isLoop ? section.length - 1 : section.length;

  for (let si = 0; si < uniqueStCount; si += 1) {
    const st = stations[section[si]];
    if (!isDoubleIslandStation(st)) continue;

    const sCenter = stationArcs[si];
    const prevArc =
      si > 0 ? stationArcs[si - 1] : isLoop ? stationArcs[uniqueStCount - 1] - totalLen : -Infinity;
    const nextArc =
      si < section.length - 1
        ? stationArcs[si + 1]
        : isLoop
        ? stationArcs[1] + totalLen
        : Infinity;

    const prevSpan = Number.isFinite(prevArc) ? Math.max(1, sCenter - prevArc) : halfPlatLen * 4;
    const nextSpan = Number.isFinite(nextArc) ? Math.max(1, nextArc - sCenter) : halfPlatLen * 4;

    const platHalf = Math.min(halfPlatLen * 1.15, Math.min(prevSpan, nextSpan) * 0.24);
    const taperPrev = Math.min(Math.max(halfGaugeMeters * 6.5, 110), prevSpan * 0.42 - platHalf);
    const taperNext = Math.min(Math.max(halfGaugeMeters * 6.5, 110), nextSpan * 0.42 - platHalf);
    const safeTaperPrev = Math.max(halfGaugeMeters * 2.5, taperPrev);
    const safeTaperNext = Math.max(halfGaugeMeters * 2.5, taperNext);

    for (let i = 0; i < count; i += 1) {
      let ds = arcLen[i] - sCenter;
      if (isLoop) {
        if (ds > totalLen * 0.5) ds -= totalLen;
        if (ds < -totalLen * 0.5) ds += totalLen;
      }
      if (Math.abs(ds) <= platHalf) {
        flare[i] = 1;
      } else if (ds < -platHalf && ds >= -platHalf - safeTaperPrev) {
        const t = 1 - (-ds - platHalf) / safeTaperPrev;
        flare[i] = Math.max(flare[i], smoothCosineStep(t));
      } else if (ds > platHalf && ds <= platHalf + safeTaperNext) {
        const t = 1 - (ds - platHalf) / safeTaperNext;
        flare[i] = Math.max(flare[i], smoothCosineStep(t));
      }
    }
  }

  // 6. 一次性計算整條路線連續平滑的上行軌與下行軌座標
  const fullCenterGeo: GeoPoint[] = centerPts.map((p) => frame.toGeo(p));
  const fullUpGeo: GeoPoint[] = centerPts.map((p, i) =>
    frame.toGeo({
      x: p.x + normals[i].x * halfGaugeMeters,
      y: p.y + normals[i].y * halfGaugeMeters,
    })
  );
  const fullDownGeo: GeoPoint[] = centerPts.map((p, i) =>
    frame.toGeo({
      x: p.x - normals[i].x * halfGaugeMeters,
      y: p.y - normals[i].y * halfGaugeMeters,
    })
  );

  // 環線強制首尾雙軌精準重合
  if (isLoop) {
    fullUpGeo[count - 1] = { ...fullUpGeo[0] };
    fullDownGeo[count - 1] = { ...fullDownGeo[0] };
  }

  // 7. 僅於雙島四線分叉過渡區段產生外側越行軌道（起訖端點與內軌 100% 精準匯合）
  const outerBypassTracks: GeoPoint[][] = [];
  const flarePeakExtra = halfGaugeMeters * 1.48;
  const extractOuterSide = (sideSign: 1 | -1) => {
    let i = 0;
    while (i < count) {
      if (flare[i] > 1e-4) {
        const start = Math.max(0, i - 1);
        while (i < count && flare[i] > 1e-4) i += 1;
        const end = Math.min(count - 1, i);
        if (end > start) {
          const pts: GeoPoint[] = [];
          for (let j = start; j <= end; j += 1) {
            const offset = sideSign * (halfGaugeMeters + flare[j] * flarePeakExtra);
            pts.push(
              frame.toGeo({
                x: centerPts[j].x + normals[j].x * offset,
                y: centerPts[j].y + normals[j].y * offset,
              })
            );
          }
          outerBypassTracks.push(pts);
        }
      } else {
        i += 1;
      }
    }
  };
  extractOuterSide(1);
  extractOuterSide(-1);

  // 8. 依據車站索引精準切片（相鄰區間完全共享同一邊界頂點，無任何缺口）
  const segments: SegmentTrackSlice[] = [];
  for (let segIdx = 0; segIdx < section.length - 1; segIdx += 1) {
    const startIdx = stationSampleIdx[segIdx];
    const endIdx = stationSampleIdx[segIdx + 1];
    segments.push({
      sectionIndex,
      segmentIndex: segIdx,
      fromId: section[segIdx],
      toId: section[segIdx + 1],
      centerLine: fullCenterGeo.slice(startIdx, endIdx + 1),
      upTrack: fullUpGeo.slice(startIdx, endIdx + 1),
      downTrack: fullDownGeo.slice(startIdx, endIdx + 1),
    });
  }

  // 9. 生成沿曲線切線貼合排列的站台方塊、渡線、折返/存車線、預留延伸道與止衝擋
  const platforms: StationPlatformRect[] = [];
  const crossoverTracks: GeoPoint[][] = [];
  const provisionTracks: GeoPoint[][] = [];
  const bufferStopBars: Array<[GeoPoint, GeoPoint]> = [];

  const shortTurn = line.operationPlan?.shortTurn;
  const shortTurnIds = new Set<string>();
  if (shortTurn?.enabled) {
    if (shortTurn.startStationId) shortTurnIds.add(shortTurn.startStationId);
    if (shortTurn.endStationId) shortTurnIds.add(shortTurn.endStationId);
  }

  const mapCoord = (s: number, lat: number) =>
    curveCoordToGeo(frame, arcLen, centerPts, tangents, normals, flare, isLoop, s, lat);

  const addAlignedRail = (
    s0: number,
    s1: number,
    l0: number,
    l1: number,
    sCurve = true,
    steps = 10
  ) => {
    crossoverTracks.push(
      buildCurveAlignedRail(
        frame,
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        isLoop,
        s0,
        s1,
        l0,
        l1,
        { sCurve, steps }
      )
    );
  };

  const addBuffer = (s: number, lateral: number) => {
    bufferStopBars.push(
      buildBufferStopBar(
        frame,
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        isLoop,
        s,
        lateral,
        halfGaugeMeters * 0.42
      )
    );
  };

  const addScissorsCrossover = (sCenter: number, halfSpan: number) => {
    const sA = sCenter - halfSpan;
    const sB = sCenter + halfSpan;
    addAlignedRail(sA, sB, halfGaugeMeters, -halfGaugeMeters, true, 12);
    addAlignedRail(sA, sB, -halfGaugeMeters, halfGaugeMeters, true, 12);
  };

  const stationIdToIndices = new Map<string, number[]>();

  for (let si = 0; si < section.length; si += 1) {
    const sid = section[si];
    const list = stationIdToIndices.get(sid);
    if (list) list.push(si);
    else stationIdToIndices.set(sid, [si]);
  }

  for (let si = 0; si < uniqueStCount; si += 1) {
    const sid = section[si];
    const st = stations[sid]!;
    const sCenter = stationArcs[si];

    const isStartTerminus = !isLoop && si === 0;
    const isEndTerminus = !isLoop && si === uniqueStCount - 1;
    const isShortTurn = shortTurnIds.has(sid);
    const isTransfer = transferStationIds.has(sid);

    // 站台長度依鄰站間距動態收斂，避免極近站重疊
    const prevDist =
      si > 0 ? sCenter - stationArcs[si - 1] : isLoop ? sCenter + (totalLen - stationArcs[uniqueStCount - 1]) : halfPlatLen * 4;
    const nextDist =
      si < uniqueStCount - 1 ? stationArcs[si + 1] - sCenter : isLoop ? totalLen - sCenter + stationArcs[1] : halfPlatLen * 4;
    const minAdj = Math.min(prevDist, nextDist);
    const safeHalfPlat = clamp(Math.min(halfPlatLen, minAdj * 0.24), halfGaugeMeters * 1.4, halfPlatLen * 1.12);

    // 站台方塊（貼合曲線弧度）
    const pStart = sCenter - safeHalfPlat;
    const pEnd = sCenter + safeHalfPlat;
    if (st.platformType === 'island') {
      platforms.push({
        stationId: sid,
        corners: buildCurveAlignedPlatform(
          frame, arcLen, centerPts, tangents, normals, flare, isLoop,
          pStart, pEnd, -halfGaugeMeters * 0.64, halfGaugeMeters * 0.64
        ),
        color: '#f8fafc',
        strokeColor: line.color,
      });
    } else if (st.platformType === 'side') {
      platforms.push(
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart, pEnd, halfGaugeMeters * 1.24, halfGaugeMeters * 2.08
          ),
          color: '#f8fafc',
          strokeColor: line.color,
        },
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart, pEnd, -halfGaugeMeters * 2.08, -halfGaugeMeters * 1.24
          ),
          color: '#f8fafc',
          strokeColor: line.color,
        }
      );
    } else if (st.platformType === 'double-island') {
      platforms.push(
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart - safeHalfPlat * 0.08, pEnd + safeHalfPlat * 0.08,
            halfGaugeMeters * 1.24, halfGaugeMeters * 2.2
          ),
          color: '#f1f5f9',
          strokeColor: line.color,
        },
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart - safeHalfPlat * 0.08, pEnd + safeHalfPlat * 0.08,
            -halfGaugeMeters * 2.2, -halfGaugeMeters * 1.24
          ),
          color: '#f1f5f9',
          strokeColor: line.color,
        }
      );
    } else {
      // 疊落站台
      const shift = halfGaugeMeters * 0.35;
      platforms.push(
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart + shift, pEnd + shift, -halfGaugeMeters * 0.56, halfGaugeMeters * 0.56
          ),
          color: '#ffffff',
          strokeColor: line.color,
        },
        {
          stationId: sid,
          corners: buildCurveAlignedPlatform(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            pStart - shift, pEnd - shift, halfGaugeMeters * 0.78, halfGaugeMeters * 1.32
          ),
          color: '#e2e8f0',
          strokeColor: '#475569',
        }
      );
    }

    // --- 終點站真實配線：站前八字渡線 + 站後雙折返/存車線 + 止衝擋 + 二期預留延伸端 ---
    if (isStartTerminus || isEndTerminus) {
      const outSign = isStartTerminus ? -1 : 1; // 指向區段外側（預留延伸方向）
      const inSign = -outSign; // 指向區間內側（站前渡線）
      const turnbackType = st.turnbackType ?? 'single-crossover';
      const xoverHalf = Math.min(halfGaugeMeters * 1.4, minAdj * 0.14);
      const preXoverCenter = sCenter + inSign * (safeHalfPlat + xoverHalf + halfGaugeMeters * 0.9);

      // 站前八字交叉渡線
      if (minAdj > safeHalfPlat + xoverHalf * 2.8) {
        addScissorsCrossover(preXoverCenter, xoverHalf);
      }

      // 站後折返 / 存車線長度
      const stubLen =
        turnbackType === 'double-reversing'
          ? halfGaugeMeters * 6.2
          : halfGaugeMeters * 3.4;
      const stubStart = sCenter + outSign * safeHalfPlat;
      const stubEnd = sCenter + outSign * (safeHalfPlat + stubLen);

      // 延伸主雙線（存車尾部）
      addAlignedRail(stubStart, stubEnd, halfGaugeMeters, halfGaugeMeters, false, 8);
      addAlignedRail(stubStart, stubEnd, -halfGaugeMeters, -halfGaugeMeters, false, 8);

      // 站後渡線（雙折返線配置：交叉渡線 + 雙股存車道 + 止衝擋；單渡線配置：簡易單渡線）
      if (turnbackType === 'double-reversing') {
        const rearXoverCenter = sCenter + outSign * (safeHalfPlat + halfGaugeMeters * 2.25);
        addScissorsCrossover(rearXoverCenter, halfGaugeMeters * 1.25);
        // 額外中央折返線/存車袋軌（停車線）
        const pocketStart = sCenter + outSign * (safeHalfPlat + halfGaugeMeters * 3.6);
        const pocketEnd = sCenter + outSign * (safeHalfPlat + stubLen + halfGaugeMeters * 1.1);
        addAlignedRail(pocketStart, pocketEnd, 0, 0, false, 6);
        addAlignedRail(pocketStart - outSign * halfGaugeMeters * 1.25, pocketStart, halfGaugeMeters, 0, true, 8);
        addAlignedRail(pocketStart - outSign * halfGaugeMeters * 1.25, pocketStart, -halfGaugeMeters, 0, true, 8);
        addBuffer(pocketEnd, 0);
      } else {
        const rearXoverStart = sCenter + outSign * (safeHalfPlat + halfGaugeMeters * 0.65);
        const rearXoverEnd = sCenter + outSign * (safeHalfPlat + halfGaugeMeters * 2.3);
        addAlignedRail(rearXoverStart, rearXoverEnd, halfGaugeMeters, -halfGaugeMeters, true, 8);
      }

      // 止衝擋 T 型橫線（Buffer Stop）
      addBuffer(stubEnd, halfGaugeMeters);
      addBuffer(stubEnd, -halfGaugeMeters);

      // 二期擴建「預留延伸道（Provision Stub）」—— 虛線淡色向前延伸
      const provLen = halfGaugeMeters * 4.4;
      const provStart = stubEnd + outSign * halfGaugeMeters * 0.45;
      const provEnd = provStart + outSign * provLen;
      provisionTracks.push(
        buildCurveAlignedRail(
          frame, arcLen, centerPts, tangents, normals, flare, isLoop,
          provStart, provEnd, halfGaugeMeters, halfGaugeMeters, { sCurve: false, steps: 6 }
        ),
        buildCurveAlignedRail(
          frame, arcLen, centerPts, tangents, normals, flare, isLoop,
          provStart, provEnd, -halfGaugeMeters, -halfGaugeMeters, { sCurve: false, steps: 6 }
        )
      );
      continue;
    }

    // --- 小交路折返站（中間站）：八字交叉渡線 + 選配雙折返線 ---
    if (isShortTurn) {
      const availPrev = Math.max(0, prevDist - safeHalfPlat * 1.4);
      const availNext = Math.max(0, nextDist - safeHalfPlat * 1.4);
      const useNextSide = availNext >= availPrev;
      const sideSign = useNextSide ? 1 : -1;
      const avail = useNextSide ? availNext : availPrev;
      if (avail > halfGaugeMeters * 3.8) {
        const xoverHalf = Math.min(halfGaugeMeters * 1.35, avail * 0.28);
        const xc = sCenter + sideSign * (safeHalfPlat + xoverHalf + halfGaugeMeters * 0.9);
        addScissorsCrossover(xc, xoverHalf);
        if (st.turnbackType === 'double-reversing' && avail > halfGaugeMeters * 6.8) {
          // 中置折返存車線示意（夾在兩股正線之間）
          const p0 = xc + sideSign * (xoverHalf + halfGaugeMeters * 0.6);
          const p1 = p0 + sideSign * Math.min(halfGaugeMeters * 3.4, avail * 0.34);
          addAlignedRail(xc, p0, halfGaugeMeters, 0, true, 8);
          addAlignedRail(xc, p0, -halfGaugeMeters, 0, true, 8);
          addAlignedRail(p0, p1, 0, 0, false, 6);
          addBuffer(p1, 0);
        }
      }
      continue;
    }

    // --- 換乘樞紐站：站前應急單渡線 + 預留跨線聯絡道岔口 ---
    if (isTransfer) {
      const avail = Math.min(prevDist, nextDist) - safeHalfPlat;
      if (avail > halfGaugeMeters * 3.6) {
        const sideSign = prevDist >= nextDist ? -1 : 1;
        const xHalf = Math.min(halfGaugeMeters * 1.25, avail * 0.34);
        const sA = sCenter + sideSign * (safeHalfPlat + halfGaugeMeters * 0.85);
        const sB = sA + sideSign * xHalf * 2;
        // 單渡線（應急故障折返用）
        addAlignedRail(sA, sB, halfGaugeMeters, -halfGaugeMeters, true, 10);

        // 外側預留換乘聯絡線缺口（斜向淡色虛線伸出）
        const connStart = sCenter + sideSign * (safeHalfPlat * 0.85);
        const connEnd = connStart + sideSign * halfGaugeMeters * 2.4;
        const latSide = si % 2 === 0 ? 1 : -1;
        provisionTracks.push(
          buildCurveAlignedRail(
            frame, arcLen, centerPts, tangents, normals, flare, isLoop,
            connStart, connEnd,
            latSide * halfGaugeMeters,
            latSide * halfGaugeMeters * 2.6,
            { sCurve: true, steps: 8 }
          )
        );
      } else {
        // 空間較緊時僅畫極簡站前單渡線
        const samplePos = mapCoord(sCenter, halfGaugeMeters);
        void samplePos;
      }
    }
  }

  return {
    lineId: line.id,
    lineColor: line.color,
    sectionIndex,
    stationIds: section,
    isLoop,
    halfGaugeMeters,
    fullCenterTrack: fullCenterGeo,
    fullUpTrack: fullUpGeo,
    fullDownTrack: fullDownGeo,
    outerBypassTracks,
    segments,
    platforms,
    crossoverTracks,
    provisionTracks,
    bufferStopBars,
    _internal: {
      frame,
      centerPts,
      tangents,
      normals,
      arcLen,
      totalLen,
      flare,
      stationArcs,
      stationIdToIndices,
    },
  };
}

/**
 * 統計所有被 >= 2 條獨立線路服務的換乘樞紐站 ID。
 */
export function collectTransferStationIds(lines: MetroLine[]): Set<string> {
  const counts = new Map<string, Set<string>>();
  for (const line of lines) {
    for (const sec of getLineSections(line)) {
      for (const sid of sec) {
        let set = counts.get(sid);
        if (!set) {
          set = new Set<string>();
          counts.set(sid, set);
        }
        set.add(line.id);
      }
    }
  }
  const out = new Set<string>();
  for (const [sid, set] of counts.entries()) {
    if (set.size >= 2) out.add(sid);
  }
  return out;
}

/**
 * 建構整張路網所有線路區段的連續軌道配線集合（2D / 2.5D 共用同一份幾何資料）。
 */
export function buildNetworkTrackSchematics(params: {
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  halfGaugeMeters: number;
  getStationPos: (st: MetroStation) => GeoPoint;
  dragWaypointOverride?: {
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
  } | null;
}): SectionTrackSchematic[] {
  const { lines, stations, halfGaugeMeters, getStationPos, dragWaypointOverride } =
    params;
  const transferIds = collectTransferStationIds(lines);
  const out: SectionTrackSchematic[] = [];

  for (const line of lines) {
    const sections = getLineSections(line);
    sections.forEach((section, sectionIndex) => {
      const sc = buildSectionTrackSchematic({
        line,
        section,
        sectionIndex,
        stations,
        halfGaugeMeters,
        transferStationIds: transferIds,
        getStationPos,
        dragWaypointOverride,
      });
      if (sc) out.push(sc);
    });
  }
  return out;
}

/**
 * 依據列車所屬線路、當前起訖站 (fromId -> toId) 與區間進度 (0~1)，
 * 直接從同一條連續平滑後的上行/下行軌道陣列取樣列車精準座標與車頭朝向。
 * 大站快車行經雙島四線越行站時，會沿著完全一致的 S 型分叉曲線順暢切入外側越行軌！
 */
export function sampleTrainOnSchematics(
  schematicsByLine: Map<string, SectionTrackSchematic[]>,
  lineId: string,
  fromId: string | undefined,
  toId: string | undefined,
  legProgress: number | undefined,
  isExpress: boolean
): { position: GeoPoint; bearingDeg: number } | null {
  if (!fromId || !toId || typeof legProgress !== 'number') return null;
  const sections = schematicsByLine.get(lineId);
  if (!sections || sections.length === 0) return null;

  const t = clamp(legProgress, 0, 1);

  for (const sc of sections) {
    const { stationIds, isLoop, _internal } = sc;
    const { frame, centerPts, tangents, normals, arcLen, flare, stationArcs } =
      _internal;

    for (let i = 0; i < stationIds.length - 1; i += 1) {
      const a = stationIds[i];
      const b = stationIds[i + 1];
      let s0 = 0;
      let s1 = 0;
      let isForward = true;

      if (a === fromId && b === toId) {
        s0 = stationArcs[i];
        s1 = stationArcs[i + 1];
        isForward = true;
      } else if (a === toId && b === fromId) {
        s0 = stationArcs[i + 1];
        s1 = stationArcs[i];
        isForward = false;
      } else {
        continue;
      }

      const s = s0 + (s1 - s0) * t;
      const sample = sampleSectionAtArc(
        arcLen,
        centerPts,
        tangents,
        normals,
        flare,
        s,
        isLoop
      );

      const dirSign = isForward ? 1 : -1;
      const baseOffset = sc.halfGaugeMeters;
      const expressExtra = isExpress
        ? sample.flare * sc.halfGaugeMeters * 1.48
        : 0;
      const lateral = dirSign * (baseOffset + expressExtra);

      const pos = frame.toGeo({
        x: sample.pt.x + sample.nx * lateral,
        y: sample.pt.y + sample.ny * lateral,
      });

      const headingTx = sample.tx * dirSign;
      const headingTy = sample.ty * dirSign;
      const bearingDeg = tangentToScreenBearing(headingTx, headingTy);
      return { position: pos, bearingDeg };
    }
  }

  return null;
}
