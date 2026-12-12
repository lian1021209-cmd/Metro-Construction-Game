import {
  CityMap,
  CityPoi,
  CityRegionInfo,
  DEPTH_LEVELS,
  DifficultyConfig,
  DistrictInfo,
  FarePolicy,
  LINE_SPEED_CONFIGS,
  LineSpeedKmh,
  ProvinceRegionInfo,
  Station,
  StationSize,
  STATION_CONFIGS,
  TrackDepth,
  TrackSegment,
  Train,
  TransitLine,
  UrbanEvolutionEvent,
} from '../types/game';
import { getShortTurnRange, isStationExpressStop, TransitRouter } from './pathfinding';
import { getLoadedUrbanCores } from './chinaGeoLoader';
import { haversineKm, worldToLatLon } from './geo';
import { suggestStationNameCandidates } from './noise';

export const DEFAULT_FARE_POLICY: FarePolicy = {
  baseFare: 3,
  baseKm: 5,
  stepFare: 1,
  stepKm: 6,
  maxFare: 14,
};

export const COMMERCIAL_AND_TRANSIT_YIELD = 7.2;

export function computeDailyMaintenanceWan(
  stations: Station[],
  segments: TrackSegment[],
  lines: TransitLine[],
  difficulty: DifficultyConfig
): number {
  const liveStations = stations.filter((s) => !s.isDraft);
  const liveSegments = segments.filter((seg) => !seg.isDraft);
  const liveLines = lines.filter((l) => !l.isDraft);
  const raw =
    liveStations.reduce((sum, s) => sum + STATION_CONFIGS[s.size].maintenance, 0) +
    liveSegments.length * 1.1 +
    liveLines.reduce(
      (sum, l) =>
        sum + l.trains.length * 1.0 * (LINE_SPEED_CONFIGS[l.speedKmh ?? 60]?.costMult ?? 0.92),
      0
    );
  return Math.round(raw * difficulty.maintenanceMultiplier);
}

export function estimateDailyRevenueFromOdWan(
  od: OdMatrixSummary,
  farePolicy: FarePolicy
): number {
  if (od.projectedDailyRidership <= 0) return 0;
  let weightedFare = 0;
  let totalTrips = 0;
  for (const pairs of od.stationOutboundPairs.values()) {
    for (const p of pairs) {
      weightedFare += p.dailyMetroTrips * p.estFare;
      totalTrips += p.dailyMetroTrips;
    }
  }
  const avgFare = totalTrips > 0 ? weightedFare / totalTrips : farePolicy.baseFare + 0.8;
  return Number(
    ((od.projectedDailyRidership * avgFare * COMMERCIAL_AND_TRANSIT_YIELD) / 10000).toFixed(1)
  );
}

export function getDistrictUnlockCost(district: DistrictInfo, difficulty: DifficultyConfig): number {
  if (district.unlocked || district.isStarter) return 0;
  return Math.max(2500, Math.round(district.unlockCostWan * 0.65 * difficulty.costMultiplier));
}

export function getProvinceUnlockCost(province: ProvinceRegionInfo, difficulty: DifficultyConfig): number {
  if (province.unlocked) return 0;
  return Math.max(6000, Math.round(province.unlockCostWan * 0.65 * difficulty.costMultiplier));
}

export function getCityUnlockCost(city: CityRegionInfo, difficulty: DifficultyConfig): number {
  if (city.unlocked) return 0;
  return Math.max(4500, Math.round(city.unlockCostWan * 0.65 * difficulty.costMultiplier));
}

export function getCityUnlockPrereq(
  map: CityMap,
  city: CityRegionInfo
): { canUnlock: boolean; blockedByName?: string; blockedKind?: 'province' | 'city' } {
  const prov = map.provinces?.find((p) => p.id === city.provinceId);
  if (prov && !prov.unlocked) {
    return { canUnlock: false, blockedByName: prov.name, blockedKind: 'province' };
  }
  const provHasUnlockedCity = Boolean(
    map.cities?.some((c) => c.provinceId === city.provinceId && c.unlocked)
  );
  if (!provHasUnlockedCity && city.isClosestToShanghai) {
    return { canUnlock: true };
  }
  if (city.adjacentCityIds && city.adjacentCityIds.length > 0) {
    const anyAdjUnlocked = city.adjacentCityIds.some(
      (adjId) => map.cities?.find((c) => c.id === adjId)?.unlocked
    );
    if (anyAdjUnlocked) return { canUnlock: true };

    const adjCities = city.adjacentCityIds
      .map((adjId) => map.cities?.find((c) => c.id === adjId))
      .filter((c): c is CityRegionInfo => Boolean(c));
    const unlockedCities = (map.cities ?? []).filter(
      (c) => c.provinceId === city.provinceId && c.unlocked
    );
    if (unlockedCities.length > 0) {
      adjCities.sort((a, b) => {
        const da = Math.min(...unlockedCities.map((u) => Math.hypot(a.x - u.x, a.y - u.y)));
        const db = Math.min(...unlockedCities.map((u) => Math.hypot(b.x - u.x, b.y - u.y)));
        return da - db;
      });
    } else {
      adjCities.sort((a, b) => a.distanceKmFromShanghai - b.distanceKmFromShanghai);
    }
    const hintName = adjCities[0]?.name ?? prov?.name;
    return { canUnlock: false, blockedByName: hintName, blockedKind: 'city' };
  }
  if (city.prereqCityId) {
    const prereqCity = map.cities?.find((c) => c.id === city.prereqCityId);
    if (prereqCity && !prereqCity.unlocked) {
      return { canUnlock: false, blockedByName: prereqCity.name, blockedKind: 'city' };
    }
  }
  return { canUnlock: true };
}

export function getDistrictUnlockPrereq(
  map: CityMap,
  district: DistrictInfo
): { canUnlock: boolean; blockedByName?: string; blockedKind?: 'province' | 'city' | 'district' } {
  if (district.provinceId) {
    const prov = map.provinces?.find((p) => p.id === district.provinceId);
    if (prov && !prov.unlocked) {
      return { canUnlock: false, blockedByName: prov.name, blockedKind: 'province' };
    }
  }
  if (district.cityId) {
    const city = map.cities?.find((c) => c.id === district.cityId);
    if (city && !city.unlocked) {
      return { canUnlock: false, blockedByName: city.name, blockedKind: 'city' };
    }
  }
  const cityHasUnlockedDist = district.cityId
    ? map.districts.some((d) => d.cityId === district.cityId && d.unlocked)
    : false;
  if (!cityHasUnlockedDist && district.isCityClosestToShanghai) {
    return { canUnlock: true };
  }
  const prereqUnlocked = district.prereqDistrictId
    ? Boolean(map.districts.find((d) => d.id === district.prereqDistrictId)?.unlocked)
    : false;
  if (prereqUnlocked) return { canUnlock: true };

  if (district.adjacentDistrictIds && district.adjacentDistrictIds.length > 0) {
    const anyAdjUnlocked = district.adjacentDistrictIds.some(
      (adjId) => map.districts.find((d) => d.id === adjId)?.unlocked
    );
    if (anyAdjUnlocked) return { canUnlock: true };
  }

  if (district.adjacentDistrictIds && district.adjacentDistrictIds.length > 0) {
    const unlockedInCity = map.districts.filter((d) => d.cityId === district.cityId && d.unlocked);
    const adjDists = district.adjacentDistrictIds
      .map((adjId) => map.districts.find((d) => d.id === adjId))
      .filter((d): d is DistrictInfo => Boolean(d))
      .filter((d) => !d.unlocked);
    if (adjDists.length > 0) {
      if (unlockedInCity.length > 0) {
        adjDists.sort((a, b) => {
          const da = Math.min(...unlockedInCity.map((u) => Math.hypot(a.x - u.x, a.y - u.y)));
          const db = Math.min(...unlockedInCity.map((u) => Math.hypot(b.x - u.x, b.y - u.y)));
          return da - db;
        });
      }
      return { canUnlock: false, blockedByName: adjDists[0].name, blockedKind: 'district' };
    }
  }
  if (district.prereqDistrictId) {
    const prereqDist = map.districts.find((d) => d.id === district.prereqDistrictId);
    if (prereqDist && !prereqDist.unlocked) {
      return { canUnlock: false, blockedByName: prereqDist.name, blockedKind: 'district' };
    }
  }
  return { canUnlock: true };
}

export function unlockRegionCascade(
  map: CityMap,
  kind: 'province' | 'city' | 'district',
  id: string
): {
  unlockedProvinces: ProvinceRegionInfo[];
  unlockedCities: CityRegionInfo[];
  unlockedDistricts: DistrictInfo[];
} {
  const unlockedProvinces: ProvinceRegionInfo[] = [];
  const unlockedCities: CityRegionInfo[] = [];
  const unlockedDistricts: DistrictInfo[] = [];

  if (kind === 'province') {
    const prov = map.provinces?.find((p) => p.id === id);
    if (prov && !prov.unlocked) {
      prov.unlocked = true;
      unlockedProvinces.push(prov);
      const closestCity = map.cities?.find((c) => c.id === prov.closestCityId);
      if (closestCity && !closestCity.unlocked) {
        closestCity.unlocked = true;
        unlockedCities.push(closestCity);
        const closestDist = map.districts.find((d) => d.id === closestCity.closestDistrictId);
        if (closestDist && !closestDist.unlocked) {
          closestDist.unlocked = true;
          unlockedDistricts.push(closestDist);
        }
      }
    }
  } else if (kind === 'city') {
    const city = map.cities?.find((c) => c.id === id);
    if (city && !city.unlocked) {
      city.unlocked = true;
      unlockedCities.push(city);
      const closestDist = map.districts.find((d) => d.id === city.closestDistrictId);
      if (closestDist && !closestDist.unlocked) {
        closestDist.unlocked = true;
        unlockedDistricts.push(closestDist);
      }
    }
  } else {
    const dist = map.districts.find((d) => d.id === id);
    if (dist && !dist.unlocked) {
      dist.unlocked = true;
      unlockedDistricts.push(dist);
    }
  }

  return { unlockedProvinces, unlockedCities, unlockedDistricts };
}

function pointInPolygon(px: number, py: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface RingBox {
  ring: { x: number; y: number }[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const districtBboxCache = new WeakMap<
  DistrictInfo,
  { minX: number; maxX: number; minY: number; maxY: number; rings: RingBox[] }
>();

function getDistrictBbox(d: DistrictInfo) {
  let cached = districtBboxCache.get(d);
  if (cached) return cached;
  const rawRings = d.polygons ?? (d.polygon ? [d.polygon] : []);
  const rings: RingBox[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rawRings) {
    if (ring.length < 3) continue;
    let rMinX = Infinity;
    let rMaxX = -Infinity;
    let rMinY = Infinity;
    let rMaxY = -Infinity;
    for (const p of ring) {
      if (p.x < rMinX) rMinX = p.x;
      if (p.x > rMaxX) rMaxX = p.x;
      if (p.y < rMinY) rMinY = p.y;
      if (p.y > rMaxY) rMaxY = p.y;
    }
    if (rMinX < minX) minX = rMinX;
    if (rMaxX > maxX) maxX = rMaxX;
    if (rMinY < minY) minY = rMinY;
    if (rMaxY > maxY) maxY = rMaxY;
    rings.push({ ring, minX: rMinX, maxX: rMaxX, minY: rMinY, maxY: rMaxY });
  }
  cached = { minX, maxX, minY, maxY, rings };
  districtBboxCache.set(d, cached);
  return cached;
}

export function pointInDistrict(d: DistrictInfo, wx: number, wy: number): boolean {
  const bb = getDistrictBbox(d);
  if (bb.rings.length > 0) {
    if (wx < bb.minX || wx > bb.maxX || wy < bb.minY || wy > bb.maxY) return false;
    for (const rb of bb.rings) {
      if (wx >= rb.minX && wx <= rb.maxX && wy >= rb.minY && wy <= rb.maxY && pointInPolygon(wx, wy, rb.ring)) {
        return true;
      }
    }
    return false;
  }
  return Math.hypot(wx - d.x, wy - d.y) <= d.radius;
}

export function findLockedDistrictAt(map: CityMap, wx: number, wy: number): DistrictInfo | null {
  for (const d of map.districts) {
    if (d.unlocked && pointInDistrict(d, wx, wy)) {
      return null;
    }
  }
  for (const d of map.districts) {
    if (!d.unlocked && pointInDistrict(d, wx, wy)) {
      return d;
    }
  }
  return null;
}

export function pointInPolygons(
  rings: { x: number; y: number }[][] | undefined,
  wx: number,
  wy: number
): boolean {
  if (!rings || rings.length === 0) return false;
  for (const ring of rings) {
    if (ring.length >= 3 && pointInPolygon(wx, wy, ring)) return true;
  }
  return false;
}

export function findRegionAtWorld(
  map: CityMap,
  wx: number,
  wy: number
): {
  province?: ProvinceRegionInfo;
  city?: CityRegionInfo;
  district?: DistrictInfo;
} {
  let district: DistrictInfo | undefined;
  for (const d of map.districts) {
    if (pointInDistrict(d, wx, wy)) {
      district = d;
      break;
    }
  }

  let city: CityRegionInfo | undefined;
  if (district?.cityId) {
    city = map.cities?.find((c) => c.id === district!.cityId);
  }
  if (!city) {
    for (const c of map.cities ?? []) {
      if (pointInPolygons(c.polygons, wx, wy)) {
        city = c;
        break;
      }
    }
  }

  let province: ProvinceRegionInfo | undefined;
  if (district?.provinceId) {
    province = map.provinces?.find((p) => p.id === district!.provinceId);
  } else if (city?.provinceId) {
    province = map.provinces?.find((p) => p.id === city!.provinceId);
  }
  if (!province) {
    for (const p of map.provinces ?? []) {
      if (pointInPolygons(p.polygons, wx, wy)) {
        province = p;
        break;
      }
    }
  }

  return { province, city, district };
}

function isPointInRiverChannel(
  px: number,
  py: number,
  pts: { x: number; y: number }[],
  defaultWidth: number,
  widths?: number[]
): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const x1 = pts[i].x;
    const y1 = pts[i].y;
    const x2 = pts[i + 1].x;
    const y2 = pts[i + 1].y;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const w1 = widths?.[i] ?? defaultWidth;
    const w2 = widths?.[i + 1] ?? defaultWidth;
    const halfW = (w1 + (w2 - w1) * t) * 0.5;
    if (Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) <= halfW) {
      return true;
    }
  }
  return false;
}

export function isWaterAt(
  map: CityMap,
  wx: number,
  wy: number
): { isWater: boolean; reason: 'sea' | 'river' | 'land' } {
  // 1. Outside all official municipal/provincial land/island boundaries => Sea / Estuary / Bay
  if (map.districts.length > 0) {
    let onLand = map.districts.some((d) => pointInDistrict(d, wx, wy));
    if (!onLand && map.provinces && map.provinces.length > 0) {
      onLand = map.provinces.some((p) => !p.loaded && pointInPolygons(p.polygons, wx, wy));
    }
    if (!onLand) {
      return { isWater: true, reason: 'sea' };
    }
  }

  // 2. Inland lake & exact river bank polygons (excluding inner island holes like Fuxing/Xishan Island)
  if (map.waterPolygons) {
    for (const lake of map.waterPolygons) {
      if (
        lake.points.length >= 3 &&
        pointInPolygon(wx, wy, lake.points) &&
        !(lake.holes && lake.holes.some((h) => h.length >= 3 && pointInPolygon(wx, wy, h)))
      ) {
        return { isWater: true, reason: 'river' };
      }
    }
  }

  // 3. Major rivers & channels (Suzhou Creek, Qiantang River, Yangtze South & North Branches)
  for (const rv of map.rivers) {
    if (rv.skipPolylineWaterCheck) continue;
    if (rv.points.length >= 2 && isPointInRiverChannel(wx, wy, rv.points, rv.width, rv.widths)) {
      return { isWater: true, reason: 'river' };
    }
  }

  return { isWater: false, reason: 'land' };
}

export function pixelsToKmAt(px: number, map?: CityMap, worldY?: number): number {
  if (map?.geoBounds) {
    const lat =
      worldY !== undefined && Number.isFinite(worldY)
        ? worldToLatLon(map.width * 0.5, worldY, map.geoBounds, map.width, map.height).lat
        : map.geoBounds.centerLat;
    const latCos = Math.cos((lat * Math.PI) / 180);
    const metersPerWorldPx =
      (156543.033928 * latCos) / Math.pow(2, map.geoBounds.defaultZoom);
    return (px * metersPerWorldPx) / 1000;
  }
  return px * 0.011;
}

export function pixelsToKm(px: number, map?: CityMap): number {
  return pixelsToKmAt(px, map);
}

export function measureWorldSegmentKm(
  map: CityMap | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  if (map?.geoBounds) {
    const a = worldToLatLon(x0, y0, map.geoBounds, map.width, map.height);
    const b = worldToLatLon(x1, y1, map.geoBounds, map.width, map.height);
    return haversineKm(a.lat, a.lon, b.lat, b.lon);
  }
  return pixelsToKm(Math.hypot(x1 - x0, y1 - y0), map);
}

export function computeProgressiveFare(distanceKm: number, policy: FarePolicy): number {
  if (distanceKm <= policy.baseKm) return policy.baseFare;
  const extraSteps = Math.ceil((distanceKm - policy.baseKm) / Math.max(1, policy.stepKm));
  return Math.min(policy.maxFare, policy.baseFare + extraSteps * policy.stepFare);
}

export function evalQuadraticBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number; angle: number } {
  const mt = 1 - t;
  const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
  const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;

  const dx = 2 * mt * (cx - x0) + 2 * t * (x1 - cx);
  const dy = 2 * mt * (cy - y0) + 2 * t * (y1 - cy);
  const angle = Math.atan2(dy, dx);
  return { x, y, angle };
}

export function evalCatmullRomPath(
  pts: { x: number; y: number }[],
  t: number
): { x: number; y: number; angle: number } {
  const n = pts.length;
  if (n === 0) return { x: 0, y: 0, angle: 0 };
  if (n === 1) return { x: pts[0].x, y: pts[0].y, angle: 0 };
  if (n === 2) {
    const clamped = Math.max(0, Math.min(1, t));
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      x: pts[0].x + dx * clamped,
      y: pts[0].y + dy * clamped,
      angle: Math.atan2(dy, dx),
    };
  }
  const clamped = Math.max(0, Math.min(1, t));
  const numSpans = n - 1;
  const u = clamped * numSpans;
  const k = Math.min(numSpans - 1, Math.floor(u));
  const s = u - k;
  const s2 = s * s;
  const s3 = s2 * s;

  const p1 = pts[k];
  const p2 = pts[k + 1];
  const p0 = k > 0 ? pts[k - 1] : { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y };
  const p3 =
    k + 2 < n ? pts[k + 2] : { x: 2 * pts[n - 1].x - pts[n - 2].x, y: 2 * pts[n - 1].y - pts[n - 2].y };

  const x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * s +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * s2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * s3);
  const y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * s +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * s2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * s3);

  const dx =
    0.5 *
    ((-p0.x + p2.x) +
      2 * (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * s +
      3 * (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * s2);
  const dy =
    0.5 *
    ((-p0.y + p2.y) +
      2 * (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * s +
      3 * (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * s2);

  return { x, y, angle: Math.atan2(dy, dx) };
}

export function evalSegmentPath(
  x0: number,
  y0: number,
  seg: TrackSegment | undefined,
  x1: number,
  y1: number,
  t: number,
  reverseNodes = false,
  offsetX = 0,
  offsetY = 0
): { x: number; y: number; angle: number } {
  if (seg?.nodes && seg.nodes.length > 0) {
    const ordered = reverseNodes ? [...seg.nodes].reverse() : seg.nodes;
    const pts = [
      { x: x0 + offsetX, y: y0 + offsetY },
      ...ordered.map((n) => ({ x: n.x + offsetX, y: n.y + offsetY })),
      { x: x1 + offsetX, y: y1 + offsetY },
    ];
    return evalCatmullRomPath(pts, t);
  }
  const cx = (seg ? seg.controlX : (x0 + x1) / 2) + offsetX;
  const cy = (seg ? seg.controlY : (y0 + y1) / 2) + offsetY;
  return evalQuadraticBezier(x0 + offsetX, y0 + offsetY, cx, cy, x1 + offsetX, y1 + offsetY, t);
}

export function splitQuadraticBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
) {
  const mt = 1 - t;
  const c1x = mt * x0 + t * cx;
  const c1y = mt * y0 + t * cy;
  const c2x = mt * cx + t * x1;
  const c2y = mt * cy + t * y1;
  const mx = mt * c1x + t * c2x;
  const my = mt * c1y + t * c2y;
  return {
    mx,
    my,
    leftCtrl: { x: c1x, y: c1y },
    rightCtrl: { x: c2x, y: c2y },
  };
}

export function findNearestTrackSegment(
  px: number,
  py: number,
  stations: Station[],
  segments: TrackSegment[],
  maxDist = 18
): { segment: TrackSegment; t: number; point: { x: number; y: number }; dist: number } | null {
  const stationMap = new Map(stations.map((s) => [s.id, s]));
  let best: { segment: TrackSegment; t: number; point: { x: number; y: number }; dist: number } | null = null;

  for (const seg of segments) {
    const a = stationMap.get(seg.fromStationId);
    const b = stationMap.get(seg.toStationId);
    if (!a || !b) continue;
    const steps = seg.nodes && seg.nodes.length > 0 ? Math.max(48, (seg.nodes.length + 1) * 18) : 48;
    let segBestT = -1;
    let segBestD = Infinity;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const p = evalSegmentPath(a.x, a.y, seg, b.x, b.y, t);
      const d = Math.hypot(px - p.x, py - p.y);
      if (d < segBestD) {
        segBestD = d;
        segBestT = t;
      }
    }
    if (segBestT > 0 && segBestD < maxDist * 1.45) {
      let lo = Math.max(0.01, segBestT - 1 / steps);
      let hi = Math.min(0.99, segBestT + 1 / steps);
      for (let iter = 0; iter < 8; iter++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        const p1 = evalSegmentPath(a.x, a.y, seg, b.x, b.y, m1);
        const p2 = evalSegmentPath(a.x, a.y, seg, b.x, b.y, m2);
        const d1 = Math.hypot(px - p1.x, py - p1.y);
        const d2 = Math.hypot(px - p2.x, py - p2.y);
        if (d1 < d2) hi = m2;
        else lo = m1;
      }
      const refinedT = (lo + hi) * 0.5;
      const rp = evalSegmentPath(a.x, a.y, seg, b.x, b.y, refinedT);
      const rd = Math.hypot(px - rp.x, py - rp.y);
      if (rd < maxDist && (!best || rd < best.dist)) {
        best = { segment: seg, t: refinedT, point: { x: rp.x, y: rp.y }, dist: rd };
      }
    }
  }
  return best;
}

export function estimateQuadraticLength(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  nodes?: { x: number; y: number }[]
): number {
  let len = 0;
  let px = x0;
  let py = y0;
  const steps = nodes && nodes.length > 0 ? Math.max(24, (nodes.length + 1) * 14) : 24;
  const pts = nodes && nodes.length > 0 ? [{ x: x0, y: y0 }, ...nodes, { x: x1, y: y1 }] : null;
  for (let i = 1; i <= steps; i++) {
    const p = pts
      ? evalCatmullRomPath(pts, i / steps)
      : evalQuadraticBezier(x0, y0, cx, cy, x1, y1, i / steps);
    len += Math.hypot(p.x - px, p.y - py);
    px = p.x;
    py = p.y;
  }
  return len;
}

export function estimateQuadraticLengthKm(
  map: CityMap | undefined,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  nodes?: { x: number; y: number }[]
): number {
  if (!map?.geoBounds) {
    return pixelsToKm(estimateQuadraticLength(x0, y0, cx, cy, x1, y1, nodes), map);
  }
  let km = 0;
  let prevLL = worldToLatLon(x0, y0, map.geoBounds, map.width, map.height);
  const steps = nodes && nodes.length > 0 ? Math.max(24, (nodes.length + 1) * 14) : 24;
  const pts = nodes && nodes.length > 0 ? [{ x: x0, y: y0 }, ...nodes, { x: x1, y: y1 }] : null;
  for (let i = 1; i <= steps; i++) {
    const p = pts
      ? evalCatmullRomPath(pts, i / steps)
      : evalQuadraticBezier(x0, y0, cx, cy, x1, y1, i / steps);
    const curLL = worldToLatLon(p.x, p.y, map.geoBounds, map.width, map.height);
    km += haversineKm(prevLL.lat, prevLL.lon, curLL.lat, curLL.lon);
    prevLL = curLL;
  }
  return km;
}

/**
 * Exact minimum radius of curvature (in meters) along a quadratic Bezier or multi-node spline segment.
 * Uses local latitude Web Mercator scale so curvature checks stay accurate (<0.1%) nationwide.
 */
export function computeBezierMinRadiusMeters(
  map: CityMap | undefined,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  nodes?: { x: number; y: number }[]
): number {
  if (nodes && nodes.length > 0) {
    const pts = [{ x: x0, y: y0 }, ...nodes, { x: x1, y: y1 }];
    const steps = Math.max(28, (nodes.length + 1) * 12);
    const samples: { x: number; y: number }[] = [];
    for (let i = 0; i <= steps; i++) {
      const p = evalCatmullRomPath(pts, i / steps);
      samples.push({ x: p.x, y: p.y });
    }
    let minR = Infinity;
    for (let i = 1; i < samples.length - 1; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const c = samples[i + 1];
      const ab = Math.hypot(b.x - a.x, b.y - a.y);
      const bc = Math.hypot(c.x - b.x, c.y - b.y);
      const ac = Math.hypot(c.x - a.x, c.y - a.y);
      const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      if (area2 < 1e-6 || ab < 1e-4 || bc < 1e-4 || ac < 1e-4) continue;
      const rPx = (ab * bc * ac) / area2;
      const mPerPx = pixelsToKmAt(1, map, b.y) * 1000;
      const rM = rPx * mPerPx;
      if (rM < minR) minR = rM;
    }
    return minR;
  }
  const midY = (y0 + 2 * cy + y1) * 0.25;
  const mPerPx = pixelsToKmAt(1, map, midY) * 1000;
  const v0x = cx - x0;
  const v0y = cy - y0;
  const ax = x1 - 2 * cx + x0;
  const ay = y1 - 2 * cy + y0;
  const aSq = ax * ax + ay * ay;
  const cross = Math.abs(v0x * ay - v0y * ax);
  if (aSq < 1e-8 || cross < 1e-8) return Infinity;
  const tStar = Math.max(0, Math.min(1, -(v0x * ax + v0y * ay) / aSq));
  const vx = v0x + ax * tStar;
  const vy = v0y + ay * tStar;
  const minSpeed = Math.hypot(vx, vy);
  if (minSpeed < 1e-6) return 0;
  const rPx = (2 * minSpeed * minSpeed * minSpeed) / cross;
  return rPx * mPerPx;
}

/**
 * Evaluates effective turning radius (in meters) at an intermediate station junction `prev -> cur -> next`
 * using the arriving & departing Bezier end tangents and local-latitude-calibrated span lengths.
 */
export function computeJunctionTurnRadiusMeters(
  map: CityMap | undefined,
  prevX: number,
  prevY: number,
  inCtrlX: number,
  inCtrlY: number,
  curX: number,
  curY: number,
  outCtrlX: number,
  outCtrlY: number,
  nextX: number,
  nextY: number
): number {
  const mPerPx = pixelsToKmAt(1, map, curY) * 1000;
  // Incoming tangent into cur: (cur - inCtrl), fallback (cur - prev)
  let inDx = curX - inCtrlX;
  let inDy = curY - inCtrlY;
  if (Math.hypot(inDx, inDy) < 1e-4) {
    inDx = curX - prevX;
    inDy = curY - prevY;
  }
  // Outgoing tangent out of cur: (outCtrl - cur), fallback (next - cur)
  let outDx = outCtrlX - curX;
  let outDy = outCtrlY - curY;
  if (Math.hypot(outDx, outDy) < 1e-4) {
    outDx = nextX - curX;
    outDy = nextY - curY;
  }
  const inLen = Math.hypot(inDx, inDy);
  const outLen = Math.hypot(outDx, outDy);
  if (inLen < 1e-4 || outLen < 1e-4) return Infinity;

  const dot = Math.max(-1, Math.min(1, (inDx * outDx + inDy * outDy) / (inLen * outLen)));
  const deflectionRad = Math.acos(dot);
  if (deflectionRad < 0.015) return Infinity;
  if (deflectionRad > Math.PI - 0.015) return 0;

  const spanInM = Math.hypot(curX - prevX, curY - prevY) * mPerPx;
  const spanOutM = Math.hypot(nextX - curX, nextY - curY) * mPerPx;
  const armM = Math.min(spanInM, spanOutM, 2000) * 0.45;
  return armM / Math.tan(deflectionRad / 2);
}

export function computeNetworkMileageKm(
  map: CityMap,
  lines: TransitLine[],
  segments: TrackSegment[]
): number {
  const segMap = new Map<string, TrackSegment>();
  for (const seg of segments) {
    segMap.set(`${seg.fromStationId}_${seg.toStationId}`, seg);
    segMap.set(`${seg.toStationId}_${seg.fromStationId}`, seg);
  }
  let totalKm = 0;
  for (const l of lines) {
    for (let i = 0; i < l.stationIds.length - 1; i++) {
      const s = segMap.get(`${l.stationIds[i]}_${l.stationIds[i + 1]}`);
      if (s) {
        totalKm += pixelsToKmAt(s.length, map, s.controlY);
      }
    }
  }
  return totalKm;
}

export function getLineCurveAnalysis(
  map: CityMap,
  line: TransitLine,
  stations: Station[],
  segments: TrackSegment[]
): {
  minRadiusM: number;
  worstLocation: string | null;
  speedKmh: LineSpeedKmh;
  requiredMinRadiusM: number;
  isCompliant: boolean;
} {
  const speedKmh: LineSpeedKmh = line.speedKmh ?? 60;
  const requiredMinRadiusM = LINE_SPEED_CONFIGS[speedKmh].minRadiusM;
  const stMap = new Map(stations.map((s) => [s.id, s]));
  const segMap = new Map<string, TrackSegment>();
  for (const seg of segments) {
    segMap.set(`${seg.fromStationId}_${seg.toStationId}`, seg);
    segMap.set(`${seg.toStationId}_${seg.fromStationId}`, seg);
  }

  let minRadiusM = Infinity;
  let worstLocation: string | null = null;

  for (let i = 0; i < line.stationIds.length - 1; i++) {
    const a = stMap.get(line.stationIds[i]);
    const b = stMap.get(line.stationIds[i + 1]);
    if (!a || !b) continue;
    const seg = segMap.get(`${a.id}_${b.id}`);
    const cx = seg ? seg.controlX : (a.x + b.x) / 2;
    const cy = seg ? seg.controlY : (a.y + b.y) / 2;
    const segR = computeBezierMinRadiusMeters(map, a.x, a.y, cx, cy, b.x, b.y, seg?.nodes);
    if (segR < minRadiusM) {
      minRadiusM = segR;
      worstLocation = `${a.name} ↔ ${b.name}`;
    }

    if (i > 0) {
      const prev = stMap.get(line.stationIds[i - 1]);
      if (prev && prev.id !== b.id) {
        const segIn = segMap.get(`${prev.id}_${a.id}`);
        const inCx = segIn ? segIn.controlX : (prev.x + a.x) / 2;
        const inCy = segIn ? segIn.controlY : (prev.y + a.y) / 2;
        const turnR = computeJunctionTurnRadiusMeters(
          map,
          prev.x,
          prev.y,
          inCx,
          inCy,
          a.x,
          a.y,
          cx,
          cy,
          b.x,
          b.y
        );
        if (turnR < minRadiusM) {
          minRadiusM = turnR;
          worstLocation = `${a.name} 轉角`;
        }
      }
    }
  }

  return {
    minRadiusM,
    worstLocation,
    speedKmh,
    requiredMinRadiusM,
    isCompliant: minRadiusM >= requiredMinRadiusM,
  };
}

export function validateProposedTrackSegment(
  map: CityMap,
  line: TransitLine | undefined,
  stations: Station[],
  segments: TrackSegment[],
  fromSt: Station,
  toSt: Station,
  cx: number,
  cy: number,
  speedOverride?: LineSpeedKmh
): {
  ok: boolean;
  minRadiusM: number;
  requiredMinRadiusM: number;
  speedKmh: LineSpeedKmh;
  violationReason: 'segment_curve' | 'junction_angle' | null;
} {
  const speedKmh: LineSpeedKmh = speedOverride ?? line?.speedKmh ?? 60;
  const requiredMinRadiusM = LINE_SPEED_CONFIGS[speedKmh].minRadiusM;

  let minRadiusM = computeBezierMinRadiusMeters(map, fromSt.x, fromSt.y, cx, cy, toSt.x, toSt.y);
  let violationReason: 'segment_curve' | 'junction_angle' | null =
    minRadiusM < requiredMinRadiusM ? 'segment_curve' : null;

  if (line && line.stationIds.length >= 2) {
    const stMap = new Map(stations.map((s) => [s.id, s]));
    const segMap = new Map<string, TrackSegment>();
    for (const seg of segments) {
      segMap.set(`${seg.fromStationId}_${seg.toStationId}`, seg);
      segMap.set(`${seg.toStationId}_${seg.fromStationId}`, seg);
    }

    let neighborSt: Station | undefined;
    if (line.stationIds[line.stationIds.length - 1] === fromSt.id) {
      neighborSt = stMap.get(line.stationIds[line.stationIds.length - 2]);
    } else if (line.stationIds[0] === fromSt.id) {
      neighborSt = stMap.get(line.stationIds[1]);
    }

    if (neighborSt && neighborSt.id !== toSt.id) {
      const segIn = segMap.get(`${neighborSt.id}_${fromSt.id}`);
      const inCx = segIn ? segIn.controlX : (neighborSt.x + fromSt.x) / 2;
      const inCy = segIn ? segIn.controlY : (neighborSt.y + fromSt.y) / 2;
      const turnR = computeJunctionTurnRadiusMeters(
        map,
        neighborSt.x,
        neighborSt.y,
        inCx,
        inCy,
        fromSt.x,
        fromSt.y,
        cx,
        cy,
        toSt.x,
        toSt.y
      );
      if (turnR < minRadiusM) {
        minRadiusM = turnR;
        if (turnR < requiredMinRadiusM) {
          violationReason = 'junction_angle';
        }
      }
    }
  }

  return {
    ok: minRadiusM >= requiredMinRadiusM,
    minRadiusM,
    requiredMinRadiusM,
    speedKmh,
    violationReason,
  };
}

/**
 * Continuous terrain elevation (meters above sea level / local river datum) combining
 * base grid elevation, Gaussian hills, and water channel depression.
 */
export function getGroundElevationMeters(map: CityMap, wx: number, wy: number): number {
  const gx = Math.min(map.cols - 1, Math.max(0, Math.floor(wx / map.cellSize)));
  const gy = Math.min(map.rows - 1, Math.max(0, Math.floor(wy / map.cellSize)));
  const cell = map.cells[gy * map.cols + gx];
  let groundM = cell ? Math.max(0, (cell.elevation - 0.3) * 20) : 2;

  // Smooth regional hills / ridges
  for (const hill of map.hills) {
    const dx = wx - hill.cx;
    const dy = wy - hill.cy;
    const maxR = Math.max(hill.rx, hill.ry) * 1.4;
    if (Math.abs(dx) > maxR || Math.abs(dy) > maxR) continue;
    const cos = Math.cos(-hill.rotation);
    const sin = Math.sin(-hill.rotation);
    const lx = (dx * cos - dy * sin) / Math.max(1, hill.rx);
    const ly = (dx * sin + dy * cos) / Math.max(1, hill.ry);
    const dSq = lx * lx + ly * ly;
    if (dSq < 2.2) {
      groundM += 28 * Math.exp(-dSq * 1.55);
    }
  }

  // Deterministic subtle urban micro-undulation when hills list is sparse
  const seedHash =
    typeof map.seed === 'number' && Number.isFinite(map.seed)
      ? map.seed
      : String(map.seed ?? '')
          .split('')
          .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const micro = Math.sin(wx * 0.0085 + seedHash * 0.13) * Math.cos(wy * 0.0085 - seedHash * 0.07);
  groundM = Math.max(0.5, groundM + micro * 2.2);

  if (isWaterAt(map, wx, wy).isWater) {
    return -3.5;
  }
  return Number((Number.isFinite(groundM) ? groundM : 2).toFixed(1));
}

export function computeSegmentElevationProfile(
  map: CityMap,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  depth: TrackDepth,
  fromRelElevM?: number,
  toRelElevM?: number,
  existingSegments: TrackSegment[] = [],
  existingStations: Station[] = [],
  nodes?: { x: number; y: number }[]
): {
  fromElevM: number;
  toElevM: number;
  midElevM: number;
  maxGradePercent: number;
  elevationPoints: number[];
  groundElevationPoints: number[];
  isUnderwater: boolean;
  isBridge: boolean;
  hasHillTunnel: boolean;
  hasCrossUnderpass: boolean;
  crossingLabel?: string;
} {
  const N = 8;
  const depthCfg = DEPTH_LEVELS.find((d) => d.id === depth) ?? DEPTH_LEVELS[1];
  const defaultRelM = depthCfg.defaultMeters;
  const groundElevationPoints: number[] = [];
  const waterFlags: boolean[] = [];
  const samplePts: { x: number; y: number }[] = [];
  const splinePts = nodes && nodes.length > 0 ? [{ x: x0, y: y0 }, ...nodes, { x: x1, y: y1 }] : null;

  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const pt = splinePts
      ? evalCatmullRomPath(splinePts, t)
      : evalQuadraticBezier(x0, y0, cx, cy, x1, y1, t);
    samplePts.push({ x: pt.x, y: pt.y });
    groundElevationPoints.push(getGroundElevationMeters(map, pt.x, pt.y));
    waterFlags.push(isWaterAt(map, pt.x, pt.y).isWater);
  }

  const startRel = fromRelElevM ?? defaultRelM;
  const endRel = toRelElevM ?? defaultRelM;
  const startAbs = groundElevationPoints[0] + startRel;
  const endAbs = groundElevationPoints[N] + endRel;

  const stMap = new Map(existingStations.map((s) => [s.id, s]));
  const elevationPoints: number[] = new Array(N + 1).fill(0);
  elevationPoints[0] = startAbs;
  elevationPoints[N] = endAbs;

  let waterHits = 0;
  let hasHillTunnel = false;
  let hasCrossUnderpass = false;

  for (let i = 1; i < N; i++) {
    const t = i / N;
    const gM = groundElevationPoints[i];
    const baseLinear = startAbs * (1 - t) + endAbs * t;
    const archWeight = Math.sin(t * Math.PI);
    const targetGroundRel = gM + defaultRelM;

    // Blend straight grade between endpoints with selected track depth profile
    let z = baseLinear * (1 - 0.55 * archWeight) + targetGroundRel * (0.55 * archWeight);

    if (waterFlags[i]) {
      waterHits++;
      if (depth === 'EL') {
        // Cross-river elevated viaduct climbs to clear shipping navigation clearance (+14m)
        z = Math.max(z, 14.5, gM + 17.5);
      } else {
        // Shield tunnel dives beneath riverbed (-28m to -36m below datum)
        const shieldFloor = Math.min(defaultRelM - 10, -29);
        z = Math.min(z, shieldFloor);
      }
    } else if (depth === 'EL') {
      z = Math.max(z, gM + 9.5);
    } else {
      // Hill boring: if ground rises high above tunnel chord, bore through hill rather than climbing steeply
      const overburden = gM - z;
      if (gM > 14 && overburden > 22) {
        hasHillTunnel = true;
      }
      // Guarantee at least -8m cover for underground segments (unless smoothly ramping to a surface/elevated portal)
      if (startRel < -2 && endRel < -2) {
        z = Math.min(z, gM - 10);
      }
    }

    // Check vertical separation against existing track segments to avoid clipping at grade
    if (existingSegments.length > 0 && existingStations.length > 0 && depth !== 'EL') {
      const pt = samplePts[i];
      for (const other of existingSegments) {
        if (
          (Math.abs(other.controlX - pt.x) > 120 && Math.abs(other.controlY - pt.y) > 120) ||
          other.isDraft
        ) {
          continue;
        }
        const oa = stMap.get(other.fromStationId);
        const ob = stMap.get(other.toStationId);
        if (!oa || !ob) continue;
        // Ignore segments sharing endpoint stations
        if (
          (Math.hypot(oa.x - x0, oa.y - y0) < 2 && Math.hypot(ob.x - x1, ob.y - y1) < 2) ||
          Math.hypot(oa.x - pt.x, oa.y - pt.y) < 3 ||
          Math.hypot(ob.x - pt.x, ob.y - pt.y) < 3
        ) {
          continue;
        }
        const oMid = evalQuadraticBezier(oa.x, oa.y, other.controlX, other.controlY, ob.x, ob.y, 0.5);
        if (Math.hypot(oMid.x - pt.x, oMid.y - pt.y) < 16) {
          const otherElev = other.midElevM ?? (getGroundElevationMeters(map, oMid.x, oMid.y) + (DEPTH_LEVELS.find((d) => d.id === other.depth)?.defaultMeters ?? -15));
          if (Math.abs(otherElev - z) < 6.5) {
            z = Math.min(z, otherElev - 8.5);
            hasCrossUnderpass = true;
            break;
          }
        }
      }
    }

    elevationPoints[i] = z;
  }

  // Smooth parabolic vertical curve passes (real civil engineering transition curves)
  for (let pass = 0; pass < 3; pass++) {
    const next = [...elevationPoints];
    for (let i = 1; i < N; i++) {
      next[i] = Number((elevationPoints[i - 1] * 0.25 + elevationPoints[i] * 0.5 + elevationPoints[i + 1] * 0.25).toFixed(1));
    }
    for (let i = 1; i < N; i++) elevationPoints[i] = next[i];
  }
  elevationPoints[0] = Number(elevationPoints[0].toFixed(1));
  elevationPoints[N] = Number(elevationPoints[N].toFixed(1));

  const spanMeters = Math.max(200, estimateQuadraticLengthKm(map, x0, y0, cx, cy, x1, y1, nodes) * 1000);
  const stepMeters = spanMeters / N;
  let maxGradePercent = 0;
  for (let i = 0; i < N; i++) {
    const grade = (Math.abs(elevationPoints[i + 1] - elevationPoints[i]) / Math.max(60, stepMeters)) * 100;
    if (grade > maxGradePercent) maxGradePercent = grade;
  }

  const crossesWater = waterHits > 0;
  const isBridge = crossesWater && depth === 'EL';
  const isUnderwater = crossesWater && depth !== 'EL';
  const hasPortalTransition =
    (startRel > 2 && endRel < -2) ||
    (startRel < -2 && endRel > 2) ||
    (depth === 'EL' && (startRel < -2 || endRel < -2)) ||
    (depth !== 'EL' && (startRel > 2 || endRel > 2));

  let crossingLabel: string | undefined;
  if (isBridge) crossingLabel = '跨河高架橋';
  else if (isUnderwater) crossingLabel = '潛盾下穿水系';
  else if (hasHillTunnel) crossingLabel = '穿山深埋隧道';
  else if (hasPortalTransition) crossingLabel = '高架-地下過渡坡道';
  else if (hasCrossUnderpass) crossingLabel = '穿層下鑽立交';

  return {
    fromElevM: elevationPoints[0],
    toElevM: elevationPoints[N],
    midElevM: elevationPoints[Math.floor(N / 2)],
    maxGradePercent: Number(maxGradePercent.toFixed(1)),
    elevationPoints,
    groundElevationPoints,
    isUnderwater,
    isBridge,
    hasHillTunnel,
    hasCrossUnderpass,
    crossingLabel,
  };
}

/**
 * Evaluates absolute rail elevation (m), terrain ground elevation (m), relative clearance (m),
 * and longitudinal slope (rise/run) at normalized position t in [0, 1].
 */
export function evalSegmentElevationAt(
  map: CityMap,
  stA: Station,
  stB: Station,
  seg: TrackSegment | undefined,
  t: number
): { absElevM: number; groundElevM: number; clearanceM: number; slope: number } {
  const clampedT = Math.max(0, Math.min(1, t));
  const cx = seg ? seg.controlX : (stA.x + stB.x) / 2;
  const cy = seg ? seg.controlY : (stA.y + stB.y) / 2;

  let pts = seg?.elevationPoints;
  let gPts = seg?.groundElevationPoints;
  if (!pts || pts.length < 2) {
    const prof = computeSegmentElevationProfile(
      map,
      stA.x,
      stA.y,
      cx,
      cy,
      stB.x,
      stB.y,
      seg?.depth ?? stA.depth,
      stA.elevationMeters,
      stB.elevationMeters,
      [],
      [],
      seg?.nodes
    );
    pts = prof.elevationPoints;
    gPts = prof.groundElevationPoints;
    if (seg) {
      seg.elevationPoints = pts;
      seg.groundElevationPoints = gPts;
      seg.fromElevM = prof.fromElevM;
      seg.toElevM = prof.toElevM;
      seg.midElevM = prof.midElevM;
      seg.maxGradePercent = prof.maxGradePercent;
      if (!seg.crossingLabel && prof.crossingLabel) seg.crossingLabel = prof.crossingLabel;
    }
  }

  const n = pts.length - 1;
  const fIdx = clampedT * n;
  const i0 = Math.min(n - 1, Math.floor(fIdx));
  const frac = fIdx - i0;
  const absElevM = pts[i0] * (1 - frac) + pts[i0 + 1] * frac;
  const groundElevM =
    gPts && gPts.length === pts.length
      ? gPts[i0] * (1 - frac) + gPts[i0 + 1] * frac
      : 2;
  const segMeters = Math.max(200, pixelsToKmAt(seg?.length ?? Math.hypot(stB.x - stA.x, stB.y - stA.y), map, cy) * 1000);
  const stepMeters = segMeters / n;
  const slope = (pts[i0 + 1] - pts[i0]) / Math.max(60, stepMeters);

  return {
    absElevM,
    groundElevM,
    clearanceM: absElevM - groundElevM,
    slope,
  };
}

/**
 * Computes realistic track capex in 萬元 (e.g. ~8,000–35,000 萬 = 0.8–3.5 億元 per segment),
 * incorporating terrain hills, water crossings, vertical elevation transitions, and grade steepness.
 */
export function analyzeTrackCrossing(
  map: CityMap,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  depth: TrackDepth,
  difficulty: DifficultyConfig,
  _forDisplayEstimate = false,
  speedKmh: LineSpeedKmh = 60,
  fromRelElevM?: number,
  toRelElevM?: number,
  existingSegments: TrackSegment[] = [],
  existingStations: Station[] = [],
  nodes?: { x: number; y: number }[]
): {
  isUnderwater: boolean;
  isBridge: boolean;
  length: number;
  cost: number;
  minRadiusM: number;
  fromElevM: number;
  toElevM: number;
  midElevM: number;
  maxGradePercent: number;
  elevationPoints: number[];
  groundElevationPoints: number[];
  crossingLabel?: string;
} {
  const length = estimateQuadraticLength(x0, y0, cx, cy, x1, y1, nodes);
  const km = estimateQuadraticLengthKm(map, x0, y0, cx, cy, x1, y1, nodes);
  const depthCfg = DEPTH_LEVELS.find((d) => d.id === depth) ?? DEPTH_LEVELS[1];

  const profile = computeSegmentElevationProfile(
    map,
    x0,
    y0,
    cx,
    cy,
    x1,
    y1,
    depth,
    fromRelElevM,
    toRelElevM,
    existingSegments,
    existingStations,
    nodes
  );

  // ~3,200 萬元 / km base cost for underground B1 (~0.32億/km)
  const baseCostPerKmWan = 3200;
  const speedCapexMult = Math.max(0.92, LINE_SPEED_CONFIGS[speedKmh]?.costMult ?? 1);
  let multiplier = depthCfg.costMult * speedCapexMult;
  if (profile.isUnderwater) multiplier *= 1.55;
  if (profile.isBridge) multiplier *= 1.32;
  if (profile.hasHillTunnel && depth !== 'EL') multiplier *= 1.22;
  if (profile.hasCrossUnderpass) multiplier *= 1.12;
  // Steep longitudinal grade (>2.5%) & vertical portal ramp engineering surcharge
  const gradeSurcharge = 1 + Math.min(0.35, Math.max(0, profile.maxGradePercent - 2.2) * 0.06);
  multiplier *= gradeSurcharge;

  const cost = Math.round(km * baseCostPerKmWan * multiplier * difficulty.costMultiplier);
  const minRadiusM = computeBezierMinRadiusMeters(map, x0, y0, cx, cy, x1, y1, nodes);

  return {
    isUnderwater: profile.isUnderwater,
    isBridge: profile.isBridge,
    length,
    cost,
    minRadiusM,
    fromElevM: profile.fromElevM,
    toElevM: profile.toElevM,
    midElevM: profile.midElevM,
    maxGradePercent: profile.maxGradePercent,
    elevationPoints: profile.elevationPoints,
    groundElevationPoints: profile.groundElevationPoints,
    crossingLabel: profile.crossingLabel,
  };
}

export function getStationBuildCost(
  size: StationSize,
  depth: TrackDepth,
  isOnWater: boolean,
  difficulty: DifficultyConfig,
  _forDisplayEstimate = false
): number {
  const cfg = STATION_CONFIGS[size];
  const depthCfg = DEPTH_LEVELS.find((d) => d.id === depth) ?? DEPTH_LEVELS[1];
  const waterMult = isOnWater ? 1.65 : 1.0;
  return Math.round(cfg.cost * depthCfg.costMult * waterMult * difficulty.costMultiplier);
}

export interface TimeDemandProfile {
  multiplier: number;
  periodLabel: string;
  flowBias: 'to_work' | 'to_home' | 'leisure' | 'balanced';
  isWeekend: boolean;
  dayOfWeek: number; // 1 (Mon) .. 7 (Sun)
}

export function getTimeOfDayDemand(minutesOfDay: number, day = 1): TimeDemandProfile {
  const dayOfWeek = (((Math.max(1, Math.floor(day)) - 1) % 7) + 1);
  const isWeekend = dayOfWeek >= 6;
  const hour = (minutesOfDay / 60) % 24;

  if (hour >= 1 && hour < 4.5) {
    return {
      multiplier: 0.1,
      periodLabel: isWeekend ? '週末深夜維修' : '深夜維修時段',
      flowBias: 'balanced',
      isWeekend,
      dayOfWeek,
    };
  }

  if (isWeekend) {
    if (hour >= 1 && hour < 4.5) {
      return { multiplier: 0.06, periodLabel: '深夜停運檢修', flowBias: 'balanced', isWeekend, dayOfWeek };
    }
    if (hour >= 4.5 && hour < 8.5) {
      return { multiplier: 0.38, periodLabel: '週末清晨', flowBias: 'balanced', isWeekend, dayOfWeek };
    }
    if (hour >= 8.5 && hour < 12.5) {
      return { multiplier: 1.12, periodLabel: '週末上午出遊', flowBias: 'leisure', isWeekend, dayOfWeek };
    }
    if (hour >= 12.5 && hour < 20.5) {
      return { multiplier: 1.38, periodLabel: '週末商圈人潮', flowBias: 'leisure', isWeekend, dayOfWeek };
    }
    return { multiplier: 0.62, periodLabel: '週末夜間返程', flowBias: 'to_home', isWeekend, dayOfWeek };
  }

  if (hour >= 1 && hour < 4.5) {
    return { multiplier: 0.06, periodLabel: '深夜停運檢修', flowBias: 'balanced', isWeekend, dayOfWeek };
  }
  if (hour >= 4.5 && hour < 7) {
    return { multiplier: 0.44, periodLabel: '清晨首班通勤', flowBias: 'to_work', isWeekend, dayOfWeek };
  }
  if (hour >= 7 && hour < 9.5) {
    return { multiplier: 2.15, periodLabel: '早高峰通勤', flowBias: 'to_work', isWeekend, dayOfWeek };
  }
  if (hour >= 9.5 && hour < 17) {
    return { multiplier: 0.9, periodLabel: '日間平峰', flowBias: 'balanced', isWeekend, dayOfWeek };
  }
  if (hour >= 17 && hour < 19.8) {
    return { multiplier: 2.25, periodLabel: '晚高峰返家', flowBias: 'to_home', isWeekend, dayOfWeek };
  }
  return { multiplier: 0.56, periodLabel: '夜間離峰', flowBias: 'to_home', isWeekend, dayOfWeek };
}

export interface StationCatchmentMass {
  stationId: string;
  popCovered: number;
  jobsCovered: number;
  originDailyTrips: number; // total outbound daily motorized trips generated (all modes)
  destMass: number; // destination attractiveness across city
  localCongestion: number; // 0..1 surface congestion around station
  zoneBias: 'residential' | 'commercial' | 'industrial' | 'civic' | 'hub' | 'park';
}

export interface OdPairDemand {
  fromId: string;
  toId: string;
  dailyMetroTrips: number;
  currentTripsPerMin: number;
  metroShare: number;
  distKm: number;
  estFare: number;
}

export interface OdMatrixSummary {
  projectedDailyRidership: number;
  weekdayProjectedRidership: number;
  weekendProjectedRidership: number;
  dailyTotalCityTrips: number;
  modeSharePercent: number;
  weekdayModeSharePercent: number;
  weekendModeSharePercent: number;
  odCaptureRatePercent: number; // mode share among OD pairs that actually have metro access on both ends
  avgServedModeShare: number; // 0..1
  stationMassMap: Map<string, StationCatchmentMass>;
  stationOutboundPairs: Map<string, OdPairDemand[]>;
  stationInboundRatio: Map<string, number>; // local congestion relief proxy per station
  totalRatePerMin: number;
}

function sampleCellBilinear(
  map: CityMap,
  wx: number,
  wy: number
): {
  pop: number;
  jobs: number;
  densityKm2: number;
  landValue: number;
  congestion: number;
  zone: CityMap['cells'][number]['zone'];
} {
  const cs = map.cellSize;
  const fxGrid = Math.max(0, Math.min(map.cols - 1.001, wx / cs - 0.5));
  const fyGrid = Math.max(0, Math.min(map.rows - 1.001, wy / cs - 0.5));
  const x0 = Math.floor(fxGrid);
  const y0 = Math.floor(fyGrid);
  const x1 = Math.min(map.cols - 1, x0 + 1);
  const y1 = Math.min(map.rows - 1, y0 + 1);
  const tx = fxGrid - x0;
  const ty = fyGrid - y0;

  const c00 = map.cells[y0 * map.cols + x0];
  const c10 = map.cells[y0 * map.cols + x1];
  const c01 = map.cells[y1 * map.cols + x0];
  const c11 = map.cells[y1 * map.cols + x1];

  const weights = [
    { c: c00, w: (1 - tx) * (1 - ty) },
    { c: c10, w: tx * (1 - ty) },
    { c: c01, w: (1 - tx) * ty },
    { c: c11, w: tx * ty },
  ];

  let pop = 0;
  let jobs = 0;
  let densityKm2 = 0;
  let landValue = 0;
  let congestion = 0;
  let wSum = 0;
  let bestLandCell = c00;
  let bestLandW = -1;

  for (const item of weights) {
    if (!item.c || item.c.terrain === 'water') continue;
    wSum += item.w;
    pop += item.c.population * item.w;
    jobs += item.c.jobs * item.w;
    const cellDens = item.c.densityPerSqKm ?? (item.c.population + item.c.jobs) * 24;
    densityKm2 += cellDens * item.w;
    landValue += item.c.landValue * item.w;
    congestion += item.c.roadCongestion * item.w;
    if (item.w > bestLandW) {
      bestLandW = item.w;
      bestLandCell = item.c;
    }
  }

  if (wSum <= 0.001) {
    const center = map.cells[y0 * map.cols + x0];
    return {
      pop: center?.population ?? 60,
      jobs: center?.jobs ?? 30,
      densityKm2: center?.densityPerSqKm ?? 1500,
      landValue: center?.landValue ?? 1.0,
      congestion: center?.roadCongestion ?? 0.2,
      zone: center?.zone ?? 'residential',
    };
  }

  return {
    pop: pop / wSum,
    jobs: jobs / wSum,
    densityKm2: densityKm2 / wSum,
    landValue: landValue / wSum,
    congestion: congestion / wSum,
    zone: bestLandCell?.zone ?? 'residential',
  };
}

function computeStationCatchmentMass(
  map: CityMap,
  st: Station,
  extraCores: ReturnType<typeof getLoadedUrbanCores>,
  servingLineCount: number
): StationCatchmentMass {
  const cfg = STATION_CONFIGS[st.size];
  const coreKm = cfg.coreCatchmentPx * 0.0495; // ~0.45–0.63 km
  const maxKm = cfg.catchment * 0.0495; // ~0.75–1.19 km
  // Effective catchment area integrating 500m core (0.90) + 500-800m steep decay (0.34)
  const rawAreaKm2 = Math.PI * (coreKm * coreKm * 0.9 + (maxKm * maxKm - coreKm * coreKm) * 0.34);

  // Sample 5-point land ratio around station so riverfront/coastal stations discount open water
  const probeOffset = cfg.coreCatchmentPx * 0.65;
  const probes = [
    [0, 0],
    [probeOffset, 0],
    [-probeOffset, 0],
    [0, probeOffset],
    [0, -probeOffset],
  ];
  let landHits = 0;
  for (const [ox, oy] of probes) {
    if (!isWaterAt(map, st.x + ox, st.y + oy).isWater) landHits++;
  }
  const landFraction = Math.max(0.25, landHits / probes.length);
  const effAreaKm2 = rawAreaKm2 * landFraction;

  const gx = Math.floor(st.x / map.cellSize);
  const gy = Math.floor(st.y / map.cellSize);
  const inYrdGrid = gx >= 0 && gx < map.cols && gy >= 0 && gy < map.rows;
  const sampled = sampleCellBilinear(map, st.x, st.y);

  let popCovered = 0;
  let jobsCovered = 0;
  let localCongestion = sampled.congestion;
  let zoneBias: StationCatchmentMass['zoneBias'] =
    sampled.zone === 'none' ? 'residential' : sampled.zone;

  if (inYrdGrid && sampled.pop + sampled.jobs > 35) {
    const totalActivity = Math.max(1, sampled.pop + sampled.jobs);
    const popShare = sampled.pop / totalActivity;
    const jobShare = sampled.jobs / totalActivity;
    // Compress hyper-dense single-cell spikes softly above 26k pop/km^2 to avoid unrealistic megastation distortion
    const rawDens = Math.max(sampled.densityKm2, sampled.pop * 24);
    const cappedDens = rawDens > 26000 ? 26000 + (rawDens - 26000) * 0.42 : rawDens;
    const effResDensityKm2 = cappedDens * (0.85 + 0.14 * sampled.landValue);
    popCovered = effResDensityKm2 * effAreaKm2 * (0.42 + popShare * 0.72);
    const jobToResRatio = jobShare / Math.max(0.24, popShare);
    jobsCovered = popCovered * Math.min(2.2, Math.max(0.24, jobToResRatio)) * (0.86 + 0.16 * sampled.landValue);
  } else {
    // National mode outside YRD populated grid: synthesize density from unlocked district & urban cores
    let hostDist: DistrictInfo | undefined;
    for (const d of map.districts) {
      if (pointInDistrict(d, st.x, st.y)) {
        hostDist = d;
        break;
      }
    }
    const baseDistPop = hostDist?.realPopulation ?? 650000;
    const urbanR = Math.max(80, (hostDist?.radius ?? 160) * 0.85);
    const avgUrbanDensity = Math.min(28000, Math.max(4000, baseDistPop / Math.max(20, (urbanR * 0.0495) ** 2 * Math.PI)));

    let coreScore = 0.25;
    let coreType: 'cbd' | 'res' | 'ind' = 'res';
    for (const c of extraCores) {
      const dist = Math.hypot(st.x - c.wx, st.y - c.wy);
      if (dist < c.radiusPx) {
        const s = 1 - dist / c.radiusPx;
        if (s > coreScore) {
          coreScore = s;
          coreType = c.type;
        }
      }
    }
    const localDensKm2 = avgUrbanDensity * (0.52 + coreScore * 1.15);
    if (coreType === 'cbd') {
      zoneBias = 'commercial';
      popCovered = localDensKm2 * effAreaKm2 * 0.58;
      jobsCovered = localDensKm2 * effAreaKm2 * 1.25;
    } else if (coreType === 'ind') {
      zoneBias = 'industrial';
      popCovered = localDensKm2 * effAreaKm2 * 0.5;
      jobsCovered = localDensKm2 * effAreaKm2 * 1.0;
    } else {
      zoneBias = 'residential';
      popCovered = localDensKm2 * effAreaKm2 * 0.95;
      jobsCovered = localDensKm2 * effAreaKm2 * 0.42;
    }
    localCongestion = Math.min(0.95, 0.25 + coreScore * 0.6);
  }

  // Nearby regional POIs within 800m walking/feeder distance shape station O/D profile
  const poiRadiusPx = cfg.catchment * 1.15;
  let poiOriginBoost = 0;
  let poiDestBoost = 0;
  for (const poi of map.pois) {
    const d = Math.hypot(poi.x - st.x, poi.y - st.y);
    if (d <= poiRadiusPx) {
      const prox = 1 - d / (poiRadiusPx * 1.15);
      if (poi.kind === 'rail' || poi.kind === 'airport') {
        zoneBias = 'hub';
        poiOriginBoost += 5200 * prox;
        poiDestBoost += 10500 * prox;
      } else if (poi.kind === 'university' || poi.kind === 'hospital') {
        if (zoneBias !== 'hub') zoneBias = 'civic';
        poiOriginBoost += 2200 * prox;
        poiDestBoost += 6400 * prox;
      } else if (poi.kind === 'park') {
        if (zoneBias !== 'hub' && zoneBias !== 'commercial' && jobsCovered < 24000) {
          zoneBias = 'park';
        }
        poiDestBoost += 3800 * prox;
      }
    }
  }
  if ((st.size === 'hub' || st.size === 'mall' || servingLineCount >= 2) && jobsCovered >= 26000 && zoneBias === 'park') {
    zoneBias = 'commercial';
  }

  // TOD property and multi-line interchange node attractiveness
  if (st.todProperty) {
    const lvScale = 1 + (st.todProperty.level - 1) * 0.5;
    if (st.todProperty.kind === 'apartment') {
      popCovered += 6500 * lvScale;
      jobsCovered += 1200 * lvScale;
    } else if (st.todProperty.kind === 'office') {
      popCovered += 1400 * lvScale;
      jobsCovered += 10500 * lvScale;
    } else {
      popCovered += 1800 * lvScale;
      jobsCovered += 8200 * lvScale;
    }
  }
  const transferNodeFactor = servingLineCount >= 2 ? 1 + Math.min(0.28, (servingLineCount - 1) * 0.11) : 1;

  // Motorized trip generation rate (~0.84 outbound motorized trips/resident/day + non-home-based origin trips)
  const originDailyTrips =
    (popCovered * 0.84 + jobsCovered * 0.21 + poiOriginBoost) * transferNodeFactor;
  const destMass = (jobsCovered * 0.95 + popCovered * 0.28 + poiDestBoost) * transferNodeFactor;

  return {
    stationId: st.id,
    popCovered,
    jobsCovered,
    originDailyTrips,
    destMass,
    localCongestion,
    zoneBias,
  };
}

let cachedOdMatrixKey = '';
let cachedOdMatrixSummary: OdMatrixSummary | null = null;

export function computeNetworkOdMatrix(
  map: CityMap,
  stations: Station[],
  lines: TransitLine[],
  router: TransitRouter,
  difficulty: DifficultyConfig,
  farePolicy: FarePolicy,
  minutesOfDay = 12 * 60,
  day = 1
): OdMatrixSummary {
  const liveStations = stations.filter((s) => !s.isDraft);
  const liveLines = lines.filter((l) => !l.isDraft && l.stationIds.length >= 2);
  const demandInfo = getTimeOfDayDemand(minutesOfDay, day);
  const timeBucket = Math.floor(minutesOfDay / 30);

  // Compute total unlocked metropolitan population & competing destination pool
  let unlockedPop = 0;
  let hasRealDistPop = false;
  for (const d of map.districts) {
    if (typeof d.realPopulation === 'number') {
      hasRealDistPop = true;
      if (d.unlocked) unlockedPop += d.realPopulation;
    }
  }
  if (!hasRealDistPop || unlockedPop <= 0) {
    let cellPop = 0;
    for (const c of map.cells) cellPop += c.population;
    unlockedPop = Math.max(400000, cellPop * 18);
  }
  const dailyTotalCityTrips = Math.max(120000, Math.round(unlockedPop * 1.25));

  // Build coarse cache key so 60fps simulation reuses OD matrix cleanly
  const topoSig = `${liveStations.map((s) => `${s.id}:${s.size}:${s.todProperty?.level ?? 0}:${Math.round(s.congestionLoad * 10)}`).join('|')}__${liveLines.map((l) => `${l.id}:${l.stationIds.length}:${l.headwayMin}:${l.carCount}:${l.speedKmh ?? 60}:${l.serviceMode}:${l.nightMaintenance ? 1 : 0}`).join('|')}`;
  const fullKey = `${map.seed}_${unlockedPop}_${topoSig}_${farePolicy.baseFare}_${farePolicy.stepFare}_${farePolicy.maxFare}_${difficulty.id}_${demandInfo.isWeekend ? 'WE' : 'WD'}_${timeBucket}`;
  if (cachedOdMatrixKey === fullKey && cachedOdMatrixSummary) {
    return cachedOdMatrixSummary;
  }

  const stationMassMap = new Map<string, StationCatchmentMass>();
  const stationOutboundPairs = new Map<string, OdPairDemand[]>();
  const stationInboundRatio = new Map<string, number>();

  if (liveStations.length < 2 || liveLines.length === 0) {
    const empty: OdMatrixSummary = {
      projectedDailyRidership: 0,
      weekdayProjectedRidership: 0,
      weekendProjectedRidership: 0,
      dailyTotalCityTrips,
      modeSharePercent: 0,
      weekdayModeSharePercent: 0,
      weekendModeSharePercent: 0,
      odCaptureRatePercent: 0,
      avgServedModeShare: 0,
      stationMassMap,
      stationOutboundPairs,
      stationInboundRatio,
      totalRatePerMin: 0,
    };
    cachedOdMatrixKey = fullKey;
    cachedOdMatrixSummary = empty;
    return empty;
  }

  const extraCores = getLoadedUrbanCores(map);
  const servingLinesByStation = new Map<string, TransitLine[]>();
  for (const st of liveStations) {
    servingLinesByStation.set(st.id, []);
    stationOutboundPairs.set(st.id, []);
  }
  for (const line of liveLines) {
    for (const stId of line.stationIds) {
      servingLinesByStation.get(stId)?.push(line);
    }
  }

  for (const st of liveStations) {
    const servingCount = servingLinesByStation.get(st.id)?.length ?? 0;
    stationMassMap.set(st.id, computeStationCatchmentMass(map, st, extraCores, servingCount));
  }

  // Competing destination field across the unlocked urban footprint
  const effectiveCompetingPool = Math.max(
    1000000,
    Math.min(unlockedPop * 0.5, 4600000)
  );

  // Network-size & transfer maturity factor per connected component:
  // Isolated 2-station lines carry realistic opening ridership (~300 to ~800 pax/day),
  // scaling steadily via Metcalfe/network effect as lines & interchange hubs expand.
  const compStationCount = new Map<number, number>();
  const compLineSets = new Map<number, Set<string>>();
  for (const st of liveStations) {
    const cid = router.getComponentId(st.id);
    if (cid <= 0) continue;
    compStationCount.set(cid, (compStationCount.get(cid) ?? 0) + 1);
    if (!compLineSets.has(cid)) compLineSets.set(cid, new Set());
    for (const l of servingLinesByStation.get(st.id) ?? []) {
      compLineSets.get(cid)!.add(l.id);
    }
  }
  const getComponentNetworkFactor = (cid: number): number => {
    const nSt = compStationCount.get(cid) ?? 0;
    const nLines = compLineSets.get(cid)?.size ?? 0;
    if (nSt < 2) return 0;
    const baseReach =
      nSt === 2
        ? 0.25
        : nSt === 3
        ? 0.42
        : nSt <= 5
        ? 0.62
        : Math.min(1.24, 0.52 + Math.log2(nSt - 1) * 0.18);
    const transferBonus = nSt >= 3 && nLines >= 2 ? Math.min(0.25, (nLines - 1) * 0.08) : 0;
    return Math.min(1.36, baseReach + transferBonus);
  };

  // Compute each line's headway & capacity stress
  const lineHourlyCap = new Map<string, number>();
  for (const l of liveLines) {
    const headway = Math.max(2, l.headwayMin);
    const freqPerHr = 60 / headway;
    const cars = l.carCount || 6;
    const cap = freqPerHr * 2 * cars * 310;
    lineHourlyCap.set(l.id, cap);
  }

  const hour = (minutesOfDay / 60) % 24;
  const isNightWindow = hour >= 1 && hour < 4.5;

  let projectedDailyRidership = 0;
  let weekdayProjectedRidership = 0;
  let weekendProjectedRidership = 0;
  let totalPotentialServedCorridor = 0;
  let totalRatePerMin = 0;

  // Compute connected OD Matrix for every ordered pair (i -> j) in the same connected network component
  for (let i = 0; i < liveStations.length; i++) {
    const stA = liveStations[i];
    const massA = stationMassMap.get(stA.id)!;
    const linesA = servingLinesByStation.get(stA.id) ?? [];
    if (linesA.length === 0) continue;
    const compFactor = getComponentNetworkFactor(router.getComponentId(stA.id));
    if (compFactor <= 0) continue;

    // Effective wait time at origin station (half of best serving active line headway)
    const activeLinesA = linesA.filter((l) => !(l.nightMaintenance && isNightWindow));
    const bestHeadwayA =
      linesA.length > 0 ? Math.min(...linesA.map((l) => l.headwayMin)) : 10;
    const avgWaitMin = bestHeadwayA * 0.5;

    // Track total destination share captured out of massA.originDailyTrips so sum(share_j) <= 0.90
    const rawPairEntries: Array<{
      stB: Station;
      massB: StationCatchmentMass;
      distKm: number;
      rawGravityShare: number;
      routeCostMin: number;
      transfers: number;
      lineClosed: boolean;
      estFare: number;
      metroShare: number;
    }> = [];

    let sumDestShare = 0;
    for (let j = 0; j < liveStations.length; j++) {
      if (i === j) continue;
      const stB = liveStations[j];
      // Strict Condition 1: Must belong to the exact same connected metro network component
      if (!router.areStationsConnected(stA.id, stB.id)) continue;

      const route = router.findRoute(stA.id, stB.id);
      if (!route.reachable) continue;

      const massB = stationMassMap.get(stB.id)!;
      const distKm = Math.max(0.15, measureWorldSegmentKm(map, stA.x, stA.y, stB.x, stB.y));

      // Strict Condition 2: Short-hop walk-instead deterrence under 600m
      let shortHopFactor = 1.0;
      if (distKm < 0.35) {
        shortHopFactor = 0.04;
      } else if (distKm < 0.6) {
        shortHopFactor = 0.04 + 0.16 * ((distKm - 0.35) / 0.25);
      } else if (distKm < 1.2) {
        shortHopFactor = 0.2 + 0.8 * ((distKm - 0.6) / 0.6);
      }

      // Gravity decay over urban distance: pairs 2-12 km apart interact strongly, 40km+ tapers smoothly
      const gravityKernel = (2.15 / Math.pow(1 + distKm / 6.0, 1.15)) * compFactor;
      const rawGravityShare = (massB.destMass / effectiveCompetingPool) * gravityKernel * shortHopFactor;
      sumDestShare += rawGravityShare;

      // Mode Choice: Generalized Cost comparison (Metro vs Surface Road)
      const estFare = computeProgressiveFare(distKm * 1.15, farePolicy);
      const crowdingPenalty =
        ((stA.congestionLoad + stB.congestionLoad) * 0.5) * 5.2 +
        (route.transfers > 0 ? 1.8 : 0);
      const transferMin = route.transfers * 6.0;
      const accessEgressMin = 7.8; // walk at origin + destination + station entry/exit
      const fareMin = Math.max(0, estFare - 1.5) * 1.45;
      const lineClosed = activeLinesA.length === 0;

      const uMetro =
        accessEgressMin +
        avgWaitMin +
        route.totalCost +
        transferMin +
        fareMin +
        crowdingPenalty +
        (lineClosed ? 180 : 0);

      // Surface car / bus / e-bike generalized time
      const avgSurfCong = 0.5 * (massA.localCongestion + massB.localCongestion);
      const roadDistKm = distKm * 1.22;
      const surfSpeedKmh = (28.5 / (1 + 1.12 * avgSurfCong)) * (0.9 + 0.2 * difficulty.roadCompetition);
      const surfParkingWait = 2.2 + 1.8 * avgSurfCong;
      const surfCostMin = distKm * 0.65;
      const uSurface = (roadDistKm / Math.max(8.5, surfSpeedKmh)) * 60 + surfParkingWait + surfCostMin;

      const logitBeta = 0.12;
      const rawMetroShare = lineClosed
        ? 0
        : 1 / (1 + Math.exp(logitBeta * (uMetro - uSurface)));
      // Clamp walk-instead pairs (<600m) even further on mode share
      const metroShare = distKm < 0.6 ? Math.min(rawMetroShare, 0.2) : rawMetroShare;

      rawPairEntries.push({
        stB,
        massB,
        distKm,
        rawGravityShare,
        routeCostMin: route.totalCost,
        transfers: route.transfers,
        lineClosed,
        estFare,
        metroShare,
      });
    }

    // Conservation cap: outbound trips to all served destinations cannot exceed 90% of station A's trips
    const normFactor = sumDestShare > 0.9 ? 0.9 / sumDestShare : 1.0;

    let stationServedOriginTrips = 0;
    let stationTotalMetroTrips = 0;
    const outboundList: OdPairDemand[] = [];

    for (const entry of rawPairEntries) {
      const destFrac = entry.rawGravityShare * normFactor;
      // Total person trips across all modes wanting to travel A -> B per day
      const potentialCorridorDaily = massA.originDailyTrips * destFrac;
      const dailyMetroTrips = potentialCorridorDaily * entry.metroShare;

      // Weekday vs Weekend multipliers based on land-use zones
      let weekdayBias = 1.0;
      let weekendBias = 0.92;
      if (entry.massB.zoneBias === 'commercial') {
        weekdayBias = 1.08;
        weekendBias = 1.18;
      } else if (entry.massB.zoneBias === 'industrial') {
        weekdayBias = 1.14;
        weekendBias = 0.36;
      } else if (entry.massB.zoneBias === 'park') {
        weekdayBias = 0.65;
        weekendBias = 1.75;
      } else if (entry.massB.zoneBias === 'civic') {
        weekdayBias = 1.05;
        weekendBias = 1.12;
      } else if (entry.massB.zoneBias === 'hub') {
        weekdayBias = 1.05;
        weekendBias = 1.25;
      }

      // Current period directional bias
      let periodDirBias = 1.0;
      if (demandInfo.flowBias === 'to_work') {
        const fromRes = massA.zoneBias === 'residential' ? 1.28 : 0.78;
        const toWork =
          entry.massB.zoneBias === 'commercial' ||
          entry.massB.zoneBias === 'industrial' ||
          entry.massB.zoneBias === 'civic' ||
          entry.massB.zoneBias === 'hub'
            ? 1.35
            : 0.72;
        periodDirBias = fromRes * toWork;
      } else if (demandInfo.flowBias === 'to_home') {
        const fromWork =
          massA.zoneBias === 'commercial' ||
          massA.zoneBias === 'industrial' ||
          massA.zoneBias === 'civic'
            ? 1.32
            : 0.85;
        const toRes = entry.massB.zoneBias === 'residential' ? 1.35 : 0.78;
        periodDirBias = fromWork * toRes;
      } else if (demandInfo.flowBias === 'leisure') {
        const toLeisure =
          entry.massB.zoneBias === 'commercial' ||
          entry.massB.zoneBias === 'park' ||
          entry.massB.zoneBias === 'civic' ||
          entry.massB.zoneBias === 'hub'
            ? 1.42
            : entry.massB.zoneBias === 'industrial'
            ? 0.35
            : 0.88;
        periodDirBias = toLeisure;
      }

      const activeBias = demandInfo.isWeekend ? weekendBias : weekdayBias;
      const activeDaily = dailyMetroTrips * activeBias;
      const currentTripsPerMin = (activeDaily / 1440) * demandInfo.multiplier * periodDirBias;

      projectedDailyRidership += activeDaily;
      weekdayProjectedRidership += dailyMetroTrips * weekdayBias;
      weekendProjectedRidership += dailyMetroTrips * weekendBias;
      totalPotentialServedCorridor += potentialCorridorDaily * activeBias;
      stationServedOriginTrips += potentialCorridorDaily * activeBias;
      stationTotalMetroTrips += activeDaily;
      totalRatePerMin += currentTripsPerMin;

      if (currentTripsPerMin > 0.001 || dailyMetroTrips > 5) {
        outboundList.push({
          fromId: stA.id,
          toId: entry.stB.id,
          dailyMetroTrips,
          currentTripsPerMin,
          metroShare: entry.metroShare,
          distKm: entry.distKm,
          estFare: entry.estFare,
        });
      }
    }

    stationOutboundPairs.set(stA.id, outboundList);
    // Station local congestion relief depends on actual OD mode share & destination coverage
    const reliefFraction =
      massA.originDailyTrips > 0
        ? Math.min(0.68, stationTotalMetroTrips / massA.originDailyTrips)
        : 0;
    stationInboundRatio.set(stA.id, reliefFraction);
    void stationServedOriginTrips;
  }

  const odCaptureRatePercent =
    totalPotentialServedCorridor > 0
      ? Math.min(100, (projectedDailyRidership / totalPotentialServedCorridor) * 100)
      : 0;
  const modeSharePercent = Math.min(85, (projectedDailyRidership / dailyTotalCityTrips) * 100);
  const weekdayModeSharePercent = Math.min(85, (weekdayProjectedRidership / dailyTotalCityTrips) * 100);
  const weekendModeSharePercent = Math.min(85, (weekendProjectedRidership / dailyTotalCityTrips) * 100);

  const summary: OdMatrixSummary = {
    projectedDailyRidership: Math.round(projectedDailyRidership),
    weekdayProjectedRidership: Math.round(weekdayProjectedRidership),
    weekendProjectedRidership: Math.round(weekendProjectedRidership),
    dailyTotalCityTrips,
    modeSharePercent: Number(modeSharePercent.toFixed(2)),
    weekdayModeSharePercent: Number(weekdayModeSharePercent.toFixed(2)),
    weekendModeSharePercent: Number(weekendModeSharePercent.toFixed(2)),
    odCaptureRatePercent: Number(odCaptureRatePercent.toFixed(1)),
    avgServedModeShare: odCaptureRatePercent / 100,
    stationMassMap,
    stationOutboundPairs,
    stationInboundRatio,
    totalRatePerMin,
  };

  cachedOdMatrixKey = fullKey;
  cachedOdMatrixSummary = summary;
  return summary;
}

export interface TickResult {
  ridershipDelta: number; // scaled city-scale passenger trips
  revenueDelta: number; // in 萬元
  satisfaction: number;
  avgFare: number;
  odSummary: OdMatrixSummary;
}

export function stepSimulation(
  dtSimMinutes: number,
  dtRealSeconds: number,
  gameMinutesOfDay: number,
  map: CityMap,
  stations: Station[],
  segments: TrackSegment[],
  lines: TransitLine[],
  router: TransitRouter,
  difficulty: DifficultyConfig,
  farePolicy: FarePolicy,
  day = 1
): TickResult {
  const liveStations = stations.filter((s) => !s.isDraft);
  const liveLines = lines.filter((l) => !l.isDraft);
  const stationMap = new Map(liveStations.map((s) => [s.id, s]));
  const segMap = new Map<string, TrackSegment>();
  for (const seg of segments) {
    if (seg.isDraft) continue;
    segMap.set(`${seg.fromStationId}_${seg.toStationId}`, seg);
    segMap.set(`${seg.toStationId}_${seg.fromStationId}`, seg);
  }

  const demandInfo = getTimeOfDayDemand(gameMinutesOfDay, day);
  const hour = (gameMinutesOfDay / 60) % 24;
  const isNightWindow = hour >= 1 && hour < 4.5;

  const odSummary = computeNetworkOdMatrix(
    map,
    stations,
    lines,
    router,
    difficulty,
    farePolicy,
    gameMinutesOfDay,
    day
  );

  // Dynamic visual scaling: keeps small 2-station lines lively (10 pax/dot)
  // while keeping mega multi-million-pax networks smooth at 60fps (up to 480 pax/dot).
  const agentPaxScale = Math.max(
    10,
    Math.min(480, Math.round(odSummary.projectedDailyRidership / 3400))
  );

  let ridershipDelta = 0;
  let revenueDeltaWan = 0;
  let fareSum = 0;
  let fareCount = 0;

  // 1. Spawn commuters strictly from connected OD Matrix pairs
  if (liveStations.length >= 2 && dtSimMinutes > 0 && odSummary.projectedDailyRidership > 0) {
    for (const st of liveStations) {
      const pairs = odSummary.stationOutboundPairs.get(st.id);
      if (!pairs || pairs.length === 0) continue;

      let totalStationTripsPerMin = 0;
      for (const p of pairs) totalStationTripsPerMin += p.currentTripsPerMin;
      if (totalStationTripsPerMin <= 0) continue;

      const expectedAgents = (totalStationTripsPerMin / agentPaxScale) * dtSimMinutes;
      const count = Math.floor(expectedAgents) + (Math.random() < expectedAgents % 1 ? 1 : 0);

      for (let i = 0; i < Math.min(count, 12); i++) {
        if (st.waiting.length >= st.throughputCapacity * 0.4 + 90) break;

        // Weighted sample destination proportional to OD pair current demand
        let pick = Math.random() * totalStationTripsPerMin;
        let chosenPair = pairs[pairs.length - 1];
        for (const p of pairs) {
          pick -= p.currentTripsPerMin;
          if (pick <= 0) {
            chosenPair = p;
            break;
          }
        }
        const route = router.findRoute(st.id, chosenPair.toId);
        if (!route.reachable) continue;

        st.waiting.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          originId: st.id,
          destinationId: chosenPair.toId,
          nextHopStationId: route.firstHopStationId,
          spawnTime: gameMinutesOfDay,
          patience: 100,
          paxWeight: agentPaxScale,
        });
      }
    }
  }

  // 2. Update passenger patience & congestion load at stations
  let waitPenaltySum = 0;
  let waitingTotal = 0;

  for (const st of liveStations) {
    const kept = [];
    for (const p of st.waiting) {
      p.patience -= dtSimMinutes * (1.15 / difficulty.passengerTolerance);
      if (p.patience > 0) {
        kept.push(p);
      } else {
        waitPenaltySum += 1;
      }
    }
    st.waiting = kept;
    waitingTotal += st.waiting.length;
    st.congestionLoad = Math.min(1.5, st.waiting.length / Math.max(40, st.throughputCapacity * 0.18));
  }

  // 3. Dispatch & Move trains on each line
  for (const line of liveLines) {
    const activeLineStations = line.stationIds.filter((id) => stationMap.has(id));
    if (activeLineStations.length < 2) continue;
    const isClosedForNight = line.nightMaintenance && isNightWindow;
    const [shortStartIdx, shortEndIdx] = getShortTurnRange(line, activeLineStations);
    const shortZoneSet = new Set(activeLineStations.slice(shortStartIdx, shortEndIdx + 1));

    const getRoleForTrainIndex = (idx: number): 'local' | 'express' | 'short_turn' => {
      if (line.serviceMode === 'express') {
        if (line.expressPattern === 'express_only') return 'express';
        return idx % 2 === 0 ? 'express' : 'local';
      }
      if (line.serviceMode === 'short_turn' && shortEndIdx > shortStartIdx) {
        if (line.shortTurnMode === 'short_only') return 'short_turn';
        return idx % 2 === 1 ? 'short_turn' : 'local';
      }
      return 'local';
    };

    const baseDesired = Math.max(
      1,
      Math.min(14, Math.round((activeLineStations.length * 6) / Math.max(2, line.headwayMin)))
    );
    const dualPatternBonus =
      (line.serviceMode === 'express' && line.expressPattern !== 'express_only') ||
      (line.serviceMode === 'short_turn' && line.shortTurnMode !== 'short_only')
        ? 1
        : 0;
    const desiredTrains = isClosedForNight ? 0 : Math.min(16, baseDesired + dualPatternBonus);

    const speedScale = (line.speedKmh ?? 60) / 60;

    line.dispatchTimer += dtSimMinutes;
    if (!isClosedForNight && line.trains.length < desiredTrains && line.dispatchTimer >= line.headwayMin * 0.42) {
      line.dispatchTimer = 0;
      const role = getRoleForTrainIndex(line.trains.length);
      const spawnStIdx = role === 'short_turn' ? shortStartIdx : 0;
      const spawnSegIdx = Math.min(activeLineStations.length - 2, spawnStIdx);
      const startSt = stationMap.get(activeLineStations[spawnStIdx]);
      if (startSt) {
        const baseSpeed = role === 'express' ? 225 : role === 'short_turn' ? 155 : 145;
        const newTrain: Train = {
          id: `tr_${line.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          lineId: line.id,
          segmentIndex: spawnSegIdx,
          direction: 1,
          t: 0,
          speed: Math.round(baseSpeed * speedScale),
          state: 'dwelling',
          dwellTimer: 0.4,
          passengers: [],
          capacity: line.carCount * 42,
          x: startSt.x,
          y: startSt.y,
          angle: 0,
          serviceRole: role,
        };
        line.trains.push(newTrain);
      }
    } else if (line.trains.length > desiredTrains && line.trains.length > 0) {
      line.trains.pop();
    }

    for (let tIdx = 0; tIdx < line.trains.length; tIdx++) {
      const train = line.trains[tIdx];
      const expectedRole = getRoleForTrainIndex(tIdx);
      if (train.serviceRole !== expectedRole) {
        train.serviceRole = expectedRole;
      }
      const role = train.serviceRole ?? 'local';
      const baseSpeed = role === 'express' ? 225 : role === 'short_turn' ? 155 : 145;
      train.speed = Math.round(baseSpeed * speedScale);

      const minSegIdx = role === 'short_turn' && shortEndIdx > shortStartIdx ? shortStartIdx : 0;
      const maxSegIdx =
        role === 'short_turn' && shortEndIdx > shortStartIdx
          ? Math.max(minSegIdx, shortEndIdx - 1)
          : activeLineStations.length - 2;

      const segIdx = Math.max(minSegIdx, Math.min(maxSegIdx, train.segmentIndex));
      if (train.segmentIndex !== segIdx) {
        train.segmentIndex = segIdx;
      }

      const aId = activeLineStations[segIdx];
      const bId = activeLineStations[segIdx + 1];
      const stA = stationMap.get(aId);
      const stB = stationMap.get(bId);
      if (!stA || !stB) continue;

      const seg = segMap.get(`${aId}_${bId}`);
      const segLen = seg ? seg.length : Math.hypot(stB.x - stA.x, stB.y - stA.y);

      // Longitudinal slope traction physics along vertical profile
      const elevNow = evalSegmentElevationAt(map, stA, stB, seg, train.t);
      train.elevationM = elevNow.absElevM;
      const signedSlope = elevNow.slope * train.direction; // + uphill, - downhill
      const gradeSpeedMult =
        signedSlope > 0
          ? Math.max(0.72, 1 - signedSlope * 5.2)
          : Math.min(1.12, 1 - signedSlope * 2.4);

      if (train.state === 'dwelling') {
        train.dwellTimer -= dtRealSeconds;
        if (train.dwellTimer <= 0) {
          train.state = 'moving';
        }
      } else {
        const deltaT =
          (((train.speed * gradeSpeedMult) * dtRealSeconds) / Math.max(40, segLen)) * train.direction;
        train.t += deltaT;

        if (train.t >= 1 || train.t <= 0) {
          const arrivedAtEnd = train.t >= 1;
          train.t = arrivedAtEnd ? 1 : 0;
          const arrivedStationId = arrivedAtEnd ? bId : aId;
          const arrivedStationIdx = arrivedAtEnd ? segIdx + 1 : segIdx;
          const arrivedStation = stationMap.get(arrivedStationId);

          const isTerminal =
            (arrivedAtEnd && segIdx >= maxSegIdx) || (!arrivedAtEnd && segIdx <= minSegIdx);
          const shouldStop =
            role !== 'express' ||
            isTerminal ||
            isStationExpressStop(arrivedStation, arrivedStationIdx, activeLineStations.length);

          if (arrivedStation && shouldStop) {
            train.state = 'dwelling';
            train.dwellTimer = arrivedStation.size === 'hub' || arrivedStation.size === 'mall' ? 0.55 : 0.75;

            const remainingPax = [];
            for (const pax of train.passengers) {
              const paxCount = pax.paxWeight ?? agentPaxScale;
              if (pax.destinationId === arrivedStationId) {
                arrivedStation.alightedTotal += paxCount;
                ridershipDelta += paxCount;
                line.dailyRidership += paxCount;
                const revWan = (paxCount * pax.fareAmount * COMMERCIAL_AND_TRANSIT_YIELD) / 10000;
                revenueDeltaWan += revWan;
                line.dailyRevenue += revWan;
                fareSum += pax.fareAmount * paxCount;
                fareCount += paxCount;
              } else {
                const destIdx = activeLineStations.indexOf(pax.destinationId);
                const reachableOnThisTrain =
                  destIdx !== -1 &&
                  (role !== 'short_turn' || shortZoneSet.has(pax.destinationId)) &&
                  (role !== 'express' ||
                    isStationExpressStop(
                      stationMap.get(pax.destinationId),
                      destIdx,
                      activeLineStations.length
                    ));
                const throughLine = liveLines.find((l) => l.id === line.throughTargetLineId);
                const canStayViaThrough =
                  role !== 'short_turn' && throughLine
                    ? throughLine.stationIds.includes(pax.destinationId)
                    : false;

                if (reachableOnThisTrain || canStayViaThrough) {
                  remainingPax.push(pax);
                } else {
                  const route = router.findRoute(arrivedStationId, pax.destinationId);
                  if (route.reachable && arrivedStation.waiting.length < 320) {
                    arrivedStation.waiting.push({
                      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      originId: arrivedStationId,
                      destinationId: pax.destinationId,
                      nextHopStationId: route.firstHopStationId,
                      spawnTime: gameMinutesOfDay,
                      patience: 90,
                      paxWeight: paxCount,
                    });
                  }
                }
              }
            }
            train.passengers = remainingPax;

            const nextStationInDir = arrivedAtEnd
              ? segIdx < maxSegIdx
                ? activeLineStations[segIdx + 2]
                : undefined
              : segIdx > minSegIdx
              ? activeLineStations[segIdx - 1]
              : undefined;

            const canTrainServeStation = (stationId: string | null): boolean => {
              if (!stationId) return false;
              const idx = activeLineStations.indexOf(stationId);
              if (idx === -1) return false;
              if (role === 'short_turn' && !shortZoneSet.has(stationId)) return false;
              if (
                role === 'express' &&
                !isStationExpressStop(stationMap.get(stationId), idx, activeLineStations.length)
              ) {
                return false;
              }
              return true;
            };

            const stillWaiting = [];
            for (const wp of arrivedStation.waiting) {
              if (train.passengers.length >= train.capacity) {
                stillWaiting.push(wp);
                continue;
              }
              const route = router.findRoute(arrivedStationId, wp.destinationId);
              const wantsThisLine =
                canTrainServeStation(wp.destinationId) ||
                canTrainServeStation(route.firstHopStationId) ||
                (nextStationInDir &&
                  route.firstHopStationId === nextStationInDir &&
                  canTrainServeStation(nextStationInDir));

              if (wantsThisLine) {
                const destSt = stationMap.get(wp.destinationId);
                const distKm = destSt
                  ? measureWorldSegmentKm(map, arrivedStation.x, arrivedStation.y, destSt.x, destSt.y)
                  : 5;
                const fareAmt = computeProgressiveFare(distKm * 1.15, farePolicy);
                const paxCount = wp.paxWeight ?? agentPaxScale;
                train.passengers.push({
                  originId: wp.originId,
                  destinationId: wp.destinationId,
                  boardedAt: gameMinutesOfDay,
                  fareAmount: fareAmt,
                  paxWeight: paxCount,
                });
                arrivedStation.boardedTotal += paxCount;
              } else {
                stillWaiting.push(wp);
              }
            }
            arrivedStation.waiting = stillWaiting;
          }

          if (arrivedAtEnd) {
            if (segIdx < maxSegIdx) {
              train.segmentIndex = segIdx + 1;
              train.t = 0;
            } else {
              train.direction = -1;
              train.t = 1;
            }
          } else {
            if (segIdx > minSegIdx) {
              train.segmentIndex = segIdx - 1;
              train.t = 1;
            } else {
              train.direction = 1;
              train.t = 0;
            }
          }
        }

        const curSegIdx = Math.max(minSegIdx, Math.min(maxSegIdx, train.segmentIndex));
        const ca = stationMap.get(activeLineStations[curSegIdx]);
        const cb = stationMap.get(activeLineStations[curSegIdx + 1]);
        if (ca && cb) {
          const cseg = segMap.get(`${ca.id}_${cb.id}`);
          const rev = Boolean(cseg && cseg.fromStationId === cb.id && cseg.toStationId === ca.id);
          const pos = evalSegmentPath(ca.x, ca.y, cseg, cb.x, cb.y, train.t, rev);
          train.x = pos.x;
          train.y = pos.y;
          train.angle = train.direction === 1 ? pos.angle : pos.angle + Math.PI;
        }
      }
    }
  }

  // 4. Compute satisfaction (incorporating crowding, wait patience, fare reasonableness & headway quality)
  const avgLoad =
    liveStations.length > 0
      ? liveStations.reduce((acc, s) => acc + s.congestionLoad, 0) / liveStations.length
      : 0;
  const avgHeadway =
    liveLines.length > 0
      ? liveLines.reduce((acc, l) => acc + l.headwayMin, 0) / liveLines.length
      : 8;
  const headwayPenalty = Math.max(0, (avgHeadway - 7) * 1.4);
  const fareStress = Math.max(0, (farePolicy.baseFare - 5) * 3.0);
  const rawSatisfaction = Math.max(
    15,
    Math.min(
      100,
      94 - avgLoad * 24 - waitPenaltySum * 1.4 - headwayPenalty - fareStress - (waitingTotal > 420 ? 7 : 0)
    )
  );

  // 5. Dynamic Surface Traffic Congestion & Road Saturation Feedback
  if (dtSimMinutes > 0) {
    const modeReliefFactor = Math.min(0.72, 0.16 + odSummary.avgServedModeShare * 0.68);
    const roadDiffMult = 0.85 + difficulty.roadCompetition * 0.25;
    const weekendAutoMult = demandInfo.isWeekend ? 0.78 : 1.0;

    for (const cell of map.cells) {
      if (cell.terrain === 'water') continue;
      const densityLoad = (cell.population + cell.jobs) / 1100;
      const rawSurfaceTraffic = Math.min(
        1,
        densityLoad * Math.min(1.9, demandInfo.multiplier) * 0.56 * roadDiffMult * weekendAutoMult
      );
      const covFrac = cell.coverageRatio ?? (cell.coveredByMetro ? 0.5 : 0);
      const metroDiversion = covFrac * modeReliefFactor;
      // High-density blind spots (covFrac near 0) retain 100%–112% heavy road load; metro corridors relieve visibly
      const targetCongestion = Math.min(
        1,
        Math.max(0.04, rawSurfaceTraffic * (covFrac > 0.05 ? 1 - metroDiversion : 1.08))
      );
      cell.roadCongestion += (targetCongestion - cell.roadCongestion) * Math.min(1, dtSimMinutes * 0.045);
    }

    for (const road of map.roads) {
      const mx = (road.x1 + road.x2) / 2;
      const my = (road.y1 + road.y2) / 2;
      const gx = Math.min(map.cols - 1, Math.max(0, Math.floor(mx / map.cellSize)));
      const gy = Math.min(map.rows - 1, Math.max(0, Math.floor(my / map.cellSize)));
      const cell = map.cells[gy * map.cols + gx];
      if (cell) {
        const tierMult =
          road.tier === 'highway'
            ? 1.08
            : road.isArterial
            ? 0.94
            : road.tier === 'secondary'
            ? 0.78
            : 0.62;
        const target = Math.min(1.18, cell.roadCongestion * tierMult + 0.03);
        road.saturation += (target - road.saturation) * Math.min(1, dtSimMinutes * 0.05);
      }
    }
  }

  return {
    ridershipDelta,
    revenueDelta: revenueDeltaWan,
    satisfaction: Math.round(rawSatisfaction),
    avgFare: fareCount > 0 ? Number((fareSum / fareCount).toFixed(2)) : farePolicy.baseFare + 0.4,
    odSummary,
  };
}

export function applyDailyUrbanEvolution(
  map: CityMap,
  day: number,
  year: number,
  stations: Station[] = [],
  lines: TransitLine[] = []
): { evolved: boolean; events: UrbanEvolutionEvent[] } {
  const liveStations = stations.filter((s) => !s.isDraft);
  const liveLines = lines.filter((l) => !l.isDraft && l.stationIds.length >= 2);
  const todBoostSpots: Array<{ x: number; y: number; level: number; kind: string }> = [];
  for (const st of liveStations) {
    if (st.todProperty) {
      todBoostSpots.push({
        x: st.x,
        y: st.y,
        level: st.todProperty.level,
        kind: st.todProperty.kind,
      });
    }
  }

  for (const cell of map.cells) {
    if (cell.terrain !== 'land') continue;
    const covFrac = cell.coverageRatio ?? (cell.coveredByMetro ? 0.5 : 0);

    if (covFrac >= 0.06 || cell.coveredByMetro) {
      // TOD & Metro Accessibility: covered corridors rise in land value, density, and commercial activity
      const growthStep = 0.5 + covFrac * 1.6;
      cell.landValue = Math.min(2.8, cell.landValue + 0.012 * growthStep);
      if (cell.zone === 'residential' && cell.population < 960) {
        cell.population = Math.min(960, Math.round(cell.population + (2 + (day % 3)) * growthStep));
        if (cell.densityPerSqKm !== undefined) {
          cell.densityPerSqKm = Math.min(62000, Math.round(cell.densityPerSqKm + 55 * growthStep));
        }
      } else if ((cell.zone === 'commercial' || cell.zone === 'hub' || cell.zone === 'civic') && cell.jobs < 980) {
        cell.jobs = Math.min(980, Math.round(cell.jobs + 3 * growthStep));
      } else if (cell.zone === 'none' && Math.random() < 0.024 * growthStep) {
        cell.zone = Math.random() < 0.62 ? 'residential' : 'commercial';
        cell.population = cell.zone === 'residential' ? 160 : 45;
        cell.jobs = cell.zone === 'commercial' ? 185 : 25;
        if (cell.densityPerSqKm !== undefined) {
          cell.densityPerSqKm = Math.max(cell.densityPerSqKm, 4500);
        }
      }
    } else if (cell.roadCongestion > 0.72 && cell.population > 110) {
      // Gridlocked, metro-starved corridors slowly lose residents to better-connected districts
      cell.population = Math.max(80, cell.population - 1);
      if (cell.densityPerSqKm !== undefined && cell.densityPerSqKm > 3000) {
        cell.densityPerSqKm = Math.max(2500, cell.densityPerSqKm - 20);
      }
    }
  }

  // Extra localized TOD cluster growth right around stations with upper-deck TOD developments
  if (todBoostSpots.length > 0 && day % 5 === 0) {
    for (const spot of todBoostSpots) {
      const gx = Math.floor(spot.x / map.cellSize);
      const gy = Math.floor(spot.y / map.cellSize);
      if (gx >= 0 && gx < map.cols && gy >= 0 && gy < map.rows) {
        const cell = map.cells[gy * map.cols + gx];
        if (cell && cell.terrain === 'land') {
          if (spot.kind === 'apartment') {
            cell.population = Math.min(990, cell.population + 4 * spot.level);
          } else {
            cell.jobs = Math.min(995, cell.jobs + 5 * spot.level);
          }
          cell.landValue = Math.min(3.0, cell.landValue + 0.02 * spot.level);
        }
      }
    }
  }

  // Monthly physical city transformation: skyline growth, industrial redevelopment, emerging POIs, and station/naming evolution
  const newEvents: UrbanEvolutionEvent[] = [];
  let evolved = false;
  if (day % 30 !== 0) {
    return { evolved: false, events: [] };
  }

  if (!map.evolutionLog) map.evolutionLog = [];

  // 1. Physical buildings rise around metro-connected stations (and stagnate in gridlocked blind spots)
  if (liveStations.length > 0) {
    for (const b of map.buildings) {
      let nearStation = false;
      let nearHub = false;
      for (const st of liveStations) {
        const d = Math.hypot(b.x - st.x, b.y - st.y);
        if (d < 16) {
          nearStation = true;
          if (st.size === 'hub' || st.size === 'mall' || st.todProperty) nearHub = true;
          break;
        }
      }
      if (nearStation) {
        const maxH = nearHub ? 92 : 68;
        if (b.h < maxH) {
          b.h = Number(Math.min(maxH, b.h + (nearHub ? 2.4 : 1.1)).toFixed(1));
          evolved = true;
        }
        if (b.kind === 'res' && nearHub && b.h > 44 && Math.random() < 0.08) {
          b.kind = 'cbd';
        }
        b.lit = Math.min(1, b.lit + 0.04);
      }
    }

    // Spawn 1-2 new urban buildings around thriving stations
    if (map.buildings.length < 9800) {
      const sortedByActivity = [...liveStations].sort(
        (a, b) =>
          (b.todProperty?.level ?? 0) * 100 + b.boardedTotal - ((a.todProperty?.level ?? 0) * 100 + a.boardedTotal)
      );
      const candidates = sortedByActivity.slice(0, 3);
      for (const st of candidates) {
        const angle = ((day * 37 + st.x * 0.1) % 360) * (Math.PI / 180);
        const r = 1.6 + ((day + st.y) % 4.5);
        const bx = st.x + Math.cos(angle) * r;
        const by = st.y + Math.sin(angle) * r;
        if (!isWaterAt(map, bx, by).isWater) {
          map.buildings.push({
            id: `bld_evo_${year}_${day}_${Math.random().toString(36).slice(2, 5)}`,
            x: Number(bx.toFixed(2)),
            y: Number(by.toFixed(2)),
            w: Number((1.2 + (day % 5) * 0.22).toFixed(2)),
            d: Number((1.0 + ((day + 2) % 4) * 0.22).toFixed(2)),
            h: st.todProperty || st.size === 'hub' || st.size === 'mall' ? 42 + (day % 34) : 22 + (day % 18),
            angle: Number((angle * 0.35).toFixed(3)),
            kind: st.todProperty?.kind === 'office' || st.size === 'hub' ? 'cbd' : 'res',
            lit: 0.72,
          });
          evolved = true;
        }
      }
    }
  }

  // 2. Old industrial cells near metro redevelop into commercial / civic districts
  let convertedCount = 0;
  for (const cell of map.cells) {
    if (cell.terrain !== 'land' || cell.zone !== 'industrial') continue;
    const covFrac = cell.coverageRatio ?? (cell.coveredByMetro ? 0.5 : 0);
    if (covFrac >= 0.16 && cell.landValue > 1.32 && Math.random() < 0.18) {
      cell.zone = Math.random() < 0.65 ? 'commercial' : 'civic';
      cell.jobs = Math.min(980, cell.jobs + 45);
      convertedCount++;
      evolved = true;
      if (convertedCount >= 2) break;
    }
  }
  if (convertedCount > 0 && liveStations.length > 0) {
    const focusSt = liveStations[day % liveStations.length];
    const evt: UrbanEvolutionEvent = {
      id: `evo_redev_${year}_${day}`,
      year,
      day,
      title: `${year} 舊工業區商辦轉型`,
      description: `軌道可達性提升帶動沿線舊廠房更新為商貿／公服街區，帶動全日客流結構轉型。`,
      x: focusSt.x,
      y: focusSt.y,
      stationId: focusSt.id,
    };
    map.evolutionLog.push(evt);
    newEvents.push(evt);
  }

  // 3. Emerging Urban POIs & Facilities around developing stations (every ~2 months or high TOD growth)
  if (liveStations.length > 0 && (day % 60 === 0 || todBoostSpots.length > 0)) {
    const existingPoiNames = new Set(map.pois.map((p) => p.name));
    const servingCountMap = new Map<string, number>();
    for (const l of liveLines) {
      for (const sid of l.stationIds) {
        servingCountMap.set(sid, (servingCountMap.get(sid) ?? 0) + 1);
      }
    }

    const growthSt =
      liveStations.find((st) => {
        const gx = Math.min(map.cols - 1, Math.max(0, Math.floor(st.x / map.cellSize)));
        const gy = Math.min(map.rows - 1, Math.max(0, Math.floor(st.y / map.cellSize)));
        const cell = map.cells[gy * map.cols + gx];
        const lv = cell?.landValue ?? 1;
        const hasNearbyEvoPoi = map.pois.some(
          (p) => p.id.startsWith('poi_evo_') && Math.hypot(p.x - st.x, p.y - st.y) < 18
        );
        return !hasNearbyEvoPoi && (lv >= 1.38 || Boolean(st.todProperty) || (servingCountMap.get(st.id) ?? 0) >= 2);
      }) ?? liveStations[(Math.floor(day / 30) + year) % liveStations.length];

    if (growthSt && Math.random() < 0.72) {
      let hostDistName = '';
      for (const d of map.districts) {
        if (pointInDistrict(d, growthSt.x, growthSt.y)) {
          hostDistName = d.name.replace(/(區|区|縣|县|市)$/u, '');
          break;
        }
      }
      const prefix = hostDistName.slice(0, 2) || growthSt.name.slice(0, 2);
      const facilityTemplates: Array<{ suffix: string; kind: CityPoi['kind']; label: string }> = [
        { suffix: '科創中心', kind: 'university', label: '科技研發園區' },
        { suffix: '文化廣場', kind: 'park', label: '公共文化公園' },
        { suffix: '中心醫院', kind: 'hospital', label: '大型醫療中心' },
        { suffix: '體育公園', kind: 'park', label: '大型城市公園' },
        { suffix: '大學城', kind: 'university', label: '高等學府校區' },
      ];
      const tpl = facilityTemplates[(year + Math.floor(day / 30)) % facilityTemplates.length];
      const candName = `${prefix}${tpl.suffix}`;
      if (!existingPoiNames.has(candName)) {
        const angle = ((year * 53 + day) % 360) * (Math.PI / 180);
        const px = growthSt.x + Math.cos(angle) * 4.5;
        const py = growthSt.y + Math.sin(angle) * 4.5;
        if (!isWaterAt(map, px, py).isWater) {
          map.pois.push({
            id: `poi_evo_${year}_${day}`,
            name: candName,
            kind: tpl.kind,
            x: px,
            y: py,
          });
          growthSt.nearbyChangeNote = `${year}年周邊新落成「${candName}」（${tpl.label}）`;
          evolved = true;
          const evt: UrbanEvolutionEvent = {
            id: `evo_poi_${year}_${day}`,
            year,
            day,
            title: `${year} 新地標落成：${candName}`,
            description: `隨地鐵「${growthSt.name}」站域開發成熟，周邊新建「${candName}」，帶動區域客流與站名定位演變。`,
            x: growthSt.x,
            y: growthSt.y,
            stationId: growthSt.id,
          };
          map.evolutionLog.push(evt);
          newEvents.push(evt);
        }
      }
    }
  }

  // 4. Re-evaluate stations against evolving neighborhood context & surface candidate rename proposals
  const servingCountById = new Map<string, number>();
  for (const l of liveLines) {
    for (const sid of l.stationIds) {
      servingCountById.set(sid, (servingCountById.get(sid) ?? 0) + 1);
    }
  }

  for (const st of liveStations) {
    const servingCount = servingCountById.get(st.id) ?? 0;
    if (servingCount >= 2 && !st.nearbyChangeNote) {
      st.nearbyChangeNote = `已成為 ${servingCount} 線換乘站，吸引周邊商辦聚集`;
    }

    // Check if an emerging landmark or transformed zone yields a compelling new candidate name
    const gx = Math.min(map.cols - 1, Math.max(0, Math.floor(st.x / map.cellSize)));
    const gy = Math.min(map.rows - 1, Math.max(0, Math.floor(st.y / map.cellSize)));
    const cell = map.cells[gy * map.cols + gx];
    const hasRecentNearbyPoi = map.pois.some(
      (p) => p.id.startsWith('poi_evo_') && Math.hypot(p.x - st.x, p.y - st.y) <= 8
    );

    if (hasRecentNearbyPoi || (cell && cell.landValue > 1.75 && st.lastEvolutionYear !== year)) {
      const otherStations = liveStations.filter((o) => o.id !== st.id);
      const proposals = suggestStationNameCandidates(map, st.x, st.y, otherStations);
      const topLandmark = proposals.find(
        (c) => c.sourceType === 'landmark' && c.name !== st.name
      );
      if (topLandmark && topLandmark.name !== st.suggestedRename) {
        st.suggestedRename = topLandmark.name;
        st.renameReason = hasRecentNearbyPoi
          ? `周邊新落成地標，可檢視是否更名為「${topLandmark.name}」`
          : `站域都市機能升級，候選更名「${topLandmark.name}」`;
        st.lastEvolutionYear = year;
        evolved = true;
      }
    }
  }

  if (map.evolutionLog.length > 30) {
    map.evolutionLog = map.evolutionLog.slice(-30);
  }

  return { evolved, events: newEvents };
}
