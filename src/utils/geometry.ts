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
