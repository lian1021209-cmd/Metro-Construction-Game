import type { GeoPoint, TrackAlignmentType } from '../types/metro';

const EARTH_RADIUS_M = 6371000;

/**
 * 中国大陆城市轨道交通区间估算造价基准（亿元 / 公里）
 */
const COST_PER_KM_YI: Record<TrackAlignmentType, number> = {
  underground: 6.5,
  elevated: 2.8,
  'at-grade': 1.4,
};

/**
 * 基于 Haversine 公式计算两个 WGS-84 经纬度坐标间的真实地面距离（米）
 */
export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatTrackLengthMeters(meters: number): string {
  const rounded = Math.round(meters);
  if (rounded >= 1000) {
    return `${(rounded / 1000).toFixed(2)} km`;
  }
  return `${rounded} m`;
}

export function estimateSegmentCostYi(
  meters: number,
  alignment: TrackAlignmentType
): { totalYi: number; unitRateYi: number } {
  const km = meters / 1000;
  const unitRateYi = COST_PER_KM_YI[alignment];
  return {
    totalYi: km * unitRateYi,
    unitRateYi,
  };
}

export function snapGeoPoint(pt: GeoPoint, stepDeg = 0.0005): GeoPoint {
  return {
    lat: Math.round(pt.lat / stepDeg) * stepDeg,
    lng: Math.round(pt.lng / stepDeg) * stepDeg,
  };
}

export function roundGeoPoint(pt: GeoPoint): GeoPoint {
  return {
    lat: Math.round(pt.lat * 1e6) / 1e6,
    lng: Math.round(pt.lng * 1e6) / 1e6,
  };
}

export function isPointInGeoPolygon(point: GeoPoint, polygon: GeoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;

    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------------------
// 平滑曲线轨迹采样（向心 Catmull-Rom 样条，永不自交回环）
// ---------------------------------------------------------------------------

function centripetalDt(a: GeoPoint, b: GeoPoint, cosLat: number): number {
  const dx = (b.lng - a.lng) * cosLat;
  const dy = b.lat - a.lat;
  const distSq = dx * dx + dy * dy;
  return Math.max(1e-6, Math.pow(distSq, 0.25));
}

function evalCatmullSpan(
  p0: GeoPoint,
  p1: GeoPoint,
  p2: GeoPoint,
  p3: GeoPoint,
  u: number,
  cosLat: number
): GeoPoint {
  const t0 = 0;
  const t1 = t0 + centripetalDt(p0, p1, cosLat);
  const t2 = t1 + centripetalDt(p1, p2, cosLat);
  const t3 = t2 + centripetalDt(p2, p3, cosLat);
  const t = t1 + u * (t2 - t1);

  const lerpPt = (a: GeoPoint, b: GeoPoint, ta: number, tb: number): GeoPoint => {
    const denom = tb - ta;
    if (Math.abs(denom) < 1e-9) return a;
    const w1 = (tb - t) / denom;
    const w2 = (t - ta) / denom;
    return {
      lat: w1 * a.lat + w2 * b.lat,
      lng: w1 * a.lng + w2 * b.lng,
    };
  };

  const a1 = lerpPt(p0, p1, t0, t1);
  const a2 = lerpPt(p1, p2, t1, t2);
  const a3 = lerpPt(p2, p3, t2, t3);
  const b1 = lerpPt(a1, a2, t0, t2);
  const b2 = lerpPt(a2, a3, t1, t3);
  return lerpPt(b1, b2, t1, t2);
}

/**
 * 根据区间起讫点与可选弯曲控制点采样平滑轨迹折线
 */
export function sampleSegmentCurve(
  from: GeoPoint,
  to: GeoPoint,
  waypoints?: GeoPoint[],
  stepsPerSpan = 14
): GeoPoint[] {
  if (!waypoints || waypoints.length === 0) {
    return [from, to];
  }

  const ctrl = [from, ...waypoints, to];
  const n = ctrl.length;
  const avgLatRad = (((from.lat + to.lat) * 0.5) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(avgLatRad));

  const phantomStart: GeoPoint = {
    lat: 2 * ctrl[0].lat - ctrl[1].lat,
    lng: 2 * ctrl[0].lng - ctrl[1].lng,
  };
  const phantomEnd: GeoPoint = {
    lat: 2 * ctrl[n - 1].lat - ctrl[n - 2].lat,
    lng: 2 * ctrl[n - 1].lng - ctrl[n - 2].lng,
  };

  const padded = [phantomStart, ...ctrl, phantomEnd];
  const out: GeoPoint[] = [from];

  for (let i = 1; i < padded.length - 2; i += 1) {
    const p0 = padded[i - 1];
    const p1 = padded[i];
    const p2 = padded[i + 1];
    const p3 = padded[i + 2];
    for (let s = 1; s <= stepsPerSpan; s += 1) {
      out.push(evalCatmullSpan(p0, p1, p2, p3, s / stepsPerSpan, cosLat));
    }
  }

  return out;
}

/**
 * 计算平滑曲线在第 spanIndex 段跨度（0..waypoints.length）上的中点坐标
 */
export function computeCurveSpanMidpoint(
  from: GeoPoint,
  to: GeoPoint,
  waypoints: GeoPoint[] | undefined,
  spanIndex: number
): GeoPoint {
  const pts = waypoints ?? [];
  const ctrl = [from, ...pts, to];
  const idx = Math.max(0, Math.min(ctrl.length - 2, spanIndex));
  if (pts.length === 0) {
    return {
      lat: (from.lat + to.lat) * 0.5,
      lng: (from.lng + to.lng) * 0.5,
    };
  }
  const avgLatRad = (((from.lat + to.lat) * 0.5) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(avgLatRad));
  const phantomStart: GeoPoint = {
    lat: 2 * ctrl[0].lat - ctrl[1].lat,
    lng: 2 * ctrl[0].lng - ctrl[1].lng,
  };
  const phantomEnd: GeoPoint = {
    lat: 2 * ctrl[ctrl.length - 1].lat - ctrl[ctrl.length - 2].lat,
    lng: 2 * ctrl[ctrl.length - 1].lng - ctrl[ctrl.length - 2].lng,
  };
  const padded = [phantomStart, ...ctrl, phantomEnd];
  return evalCatmullSpan(
    padded[idx],
    padded[idx + 1],
    padded[idx + 2],
    padded[idx + 3],
    0.5,
    cosLat
  );
}

/**
 * 基于起讫点生成垂直偏移的快捷弯道控制点（用于一键左弯/右弯）
 */
export function createOffsetBendPoint(
  from: GeoPoint,
  to: GeoPoint,
  side: 'left' | 'right',
  ratio = 0.18
): GeoPoint {
  const avgLatRad = (((from.lat + to.lat) * 0.5) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(avgLatRad));
  const dx = (to.lng - from.lng) * cosLat;
  const dy = to.lat - from.lat;
  const sign = side === 'left' ? 1 : -1;
  const perpX = -dy * sign;
  const perpY = dx * sign;
  return roundGeoPoint({
    lat: (from.lat + to.lat) * 0.5 + perpY * ratio,
    lng: (from.lng + to.lng) * 0.5 + (perpX / cosLat) * ratio,
  });
}

export function polylineLengthMeters(points: GeoPoint[]): number {
  if (points.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    sum += haversineDistanceMeters(points[i], points[i + 1]);
  }
  return sum;
}

export interface CurveGeometryAnalysis {
  minRadiusMeters: number;
  requiredRadiusMeters: number;
  hasSharpBend: boolean;
  effectiveSpeedKmh: number;
  sharpBendSurchargeRate: number;
}

function getRequiredRadiusForSpeed(speedKmh: number): number {
  if (speedKmh >= 145) return 1300;
  if (speedKmh >= 110) return 750;
  if (speedKmh >= 90) return 500;
  return 300;
}

/**
 * 分析区间曲线的最小平面曲率半径（米），并判断在指定设计时速下是否触发急弯限速与额外工程造价
 */
export function analyzeSegmentCurveGeometry(
  from: GeoPoint,
  to: GeoPoint,
  waypoints: GeoPoint[] | undefined,
  designSpeedKmh: number
): CurveGeometryAnalysis {
  const requiredRadiusMeters = getRequiredRadiusForSpeed(designSpeedKmh);
  if (!waypoints || waypoints.length === 0) {
    return {
      minRadiusMeters: Infinity,
      requiredRadiusMeters,
      hasSharpBend: false,
      effectiveSpeedKmh: designSpeedKmh,
      sharpBendSurchargeRate: 0,
    };
  }

  const pts = sampleSegmentCurve(from, to, waypoints, 14);
  if (pts.length < 3) {
    return {
      minRadiusMeters: Infinity,
      requiredRadiusMeters,
      hasSharpBend: false,
      effectiveSpeedKmh: designSpeedKmh,
      sharpBendSurchargeRate: 0,
    };
  }

  const avgLatRad = (((from.lat + to.lat) * 0.5) * Math.PI) / 180;
  const metersPerLat = 111320;
  const metersPerLng = Math.max(20000, 111320 * Math.cos(avgLatRad));

  let minRadiusMeters = Infinity;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const p1 = pts[i - 1];
    const p2 = pts[i];
    const p3 = pts[i + 1];

    const ax = (p2.lng - p1.lng) * metersPerLng;
    const ay = (p2.lat - p1.lat) * metersPerLat;
    const bx = (p3.lng - p2.lng) * metersPerLng;
    const by = (p3.lat - p2.lat) * metersPerLat;
    const cx = (p3.lng - p1.lng) * metersPerLng;
    const cy = (p3.lat - p1.lat) * metersPerLat;

    const a = Math.hypot(ax, ay);
    const b = Math.hypot(bx, by);
    const c = Math.hypot(cx, cy);
    const cross = Math.abs(ax * by - ay * bx);

    if (a < 15 || b < 15 || c < 15 || cross < 1e-3) continue;
    const radius = (a * b * c) / (2 * cross);
    if (Number.isFinite(radius) && radius < minRadiusMeters) {
      minRadiusMeters = radius;
    }
  }

  if (!Number.isFinite(minRadiusMeters) || minRadiusMeters >= requiredRadiusMeters) {
    return {
      minRadiusMeters: Math.round(minRadiusMeters),
      requiredRadiusMeters,
      hasSharpBend: false,
      effectiveSpeedKmh: designSpeedKmh,
      sharpBendSurchargeRate: 0,
    };
  }

  const ratio = Math.max(0.2, minRadiusMeters / requiredRadiusMeters);
  const effectiveSpeedKmh = Math.max(
    45,
    Math.round(designSpeedKmh * Math.sqrt(ratio))
  );
  // 急弯导致特制减振扣件、小半径盾构/特殊轨道结构加价（10%~35%）
  const sharpBendSurchargeRate = Math.min(
    0.35,
    Math.round((1 - ratio) * 0.42 * 100) / 100
  );

  return {
    minRadiusMeters: Math.round(minRadiusMeters),
    requiredRadiusMeters,
    hasSharpBend: true,
    effectiveSpeedKmh,
    sharpBendSurchargeRate,
  };
}

export function getOrientedWaypoints(
  waypoints: GeoPoint[] | undefined,
  storedForward: boolean
): GeoPoint[] | undefined {
  if (!waypoints || waypoints.length === 0) return undefined;
  return storedForward ? waypoints : [...waypoints].reverse();
}

export function samplePolylinePointAndBearing(
  points: GeoPoint[],
  tRaw: number
): { position: GeoPoint; bearingDeg: number } {
  if (points.length === 0) {
    return { position: { lat: 0, lng: 0 }, bearingDeg: 0 };
  }
  if (points.length === 1) {
    return { position: points[0], bearingDeg: 0 };
  }

  const t = Math.max(0, Math.min(1, tRaw));
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = haversineDistanceMeters(points[i], points[i + 1]);
    segLens.push(len);
    total += len;
  }

  const calcBearing = (a: GeoPoint, b: GeoPoint): number => {
    const avgLatRad = (((a.lat + b.lat) * 0.5) * Math.PI) / 180;
    const dx = (b.lng - a.lng) * Math.cos(avgLatRad);
    const dy = -(b.lat - a.lat);
    return (Math.atan2(dy, dx) * 180) / Math.PI;
  };

  if (total <= 1e-6) {
    return {
      position: points[0],
      bearingDeg: calcBearing(points[0], points[points.length - 1]),
    };
  }

  let targetDist = t * total;
  for (let i = 0; i < segLens.length; i += 1) {
    const len = segLens[i];
    if (targetDist <= len || i === segLens.length - 1) {
      const localT = len > 1e-6 ? Math.max(0, Math.min(1, targetDist / len)) : 0;
      const a = points[i];
      const b = points[i + 1];
      return {
        position: {
          lat: a.lat + (b.lat - a.lat) * localT,
          lng: a.lng + (b.lng - a.lng) * localT,
        },
        bearingDeg: calcBearing(a, b),
      };
    }
    targetDist -= len;
  }

  return {
    position: points[points.length - 1],
    bearingDeg: calcBearing(points[points.length - 2], points[points.length - 1]),
  };
}

// ---------------------------------------------------------------------------
// WGS-84 <-> GCJ-02（用于切换高德大陆路网时与标准 WGS-84 坐标无偏对齐）
// ---------------------------------------------------------------------------

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.006693421622965943;

function outOfChina(lat: number, lng: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x));
  ret +=
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) /
    3.0;
  ret +=
    ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret +=
    ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) *
      2.0) /
    3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x));
  ret +=
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) /
    3.0;
  ret +=
    ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret +=
    ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) *
      2.0) /
    3.0;
  return ret;
}

export function wgs84ToGcj02(pt: GeoPoint): GeoPoint {
  if (outOfChina(pt.lat, pt.lng)) return pt;
  let dLat = transformLat(pt.lng - 105.0, pt.lat - 35.0);
  let dLng = transformLng(pt.lng - 105.0, pt.lat - 35.0);
  const radLat = (pt.lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return { lat: pt.lat + dLat, lng: pt.lng + dLng };
}

export function gcj02ToWgs84(pt: GeoPoint): GeoPoint {
  if (outOfChina(pt.lat, pt.lng)) return pt;
  const gcj = wgs84ToGcj02(pt);
  return {
    lat: pt.lat * 2 - gcj.lat,
    lng: pt.lng * 2 - gcj.lng,
  };
}
