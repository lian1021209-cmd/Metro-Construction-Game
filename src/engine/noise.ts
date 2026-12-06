import {
  BuildingModel,
  CityCell,
  CityMap,
  CityPoi,
  CityRegionInfo,
  DistrictInfo,
  HillContour,
  MapMode,
  ProvinceRegionInfo,
  RealCityId,
  RiverPath,
  SpawnConfig,
  Station,
  TerrainType,
  ZoneType,
} from '../types/game';
import {
  createGeoBounds,
  GeoBounds,
  getCachedReverseGeocodePlace,
  getCachedSpatialContext500m,
  getNearbyLocalOsmPlaces,
  haversineKm,
  latLonToWorld,
  registerCityCellsBaseline,
  ReverseGeocodePlace,
  toTraditionalPlaceName,
  worldToLatLon,
} from './geo';
import { getWorldPopCellQ } from './worldpopBaseline';
import {
  SHANGHAI_DIANSHAN_LAKE_WGS84,
  SHANGHAI_DISHUI_LAKE_WGS84,
  SHANGHAI_DISTRICTS_WGS84,
  SHANGHAI_HUANGPU_POLY_WGS84,
  SHANGHAI_HUANGPU_WGS84,
  SHANGHAI_SUZHOU_WGS84,
} from './shanghaiGeoData';
import { SHANGHAI_PLACES_WGS84 } from './shanghaiPlaces';
import { NATIONAL_PLACES_WGS84 } from './nationalPlaces';
import {
  GAOYOU_LAKE_POLY_WGS84,
  HONGZE_LAKE_POLY_WGS84,
  NEIGHBOR_CITIES_WGS84,
  NEIGHBOR_DISTRICTS_WGS84,
  NEIGHBOR_PLACES_WGS84,
  NEIGHBOR_POIS_WGS84,
  NEIGHBOR_PROVINCES_WGS84,
  NEIGHBOR_URBAN_CENTERS_WGS84,
  QIANDAO_LAKE_POLY_WGS84,
  QIANTANG_RIVER_WGS84,
  TAIHU_LAKE_POLY_WGS84,
  YANGCHENG_LAKE_POLY_WGS84,
  YANGTZE_RIVER_WGS84,
} from './neighborGeoData';

function hash2D(ix: number, iy: number, seed: number): number {
  let n = ix * 374761393 + iy * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const v00 = hash2D(ix, iy, seed);
  const v10 = hash2D(ix + 1, iy, seed);
  const v01 = hash2D(ix, iy + 1, seed);
  const v11 = hash2D(ix + 1, iy + 1, seed);

  const i1 = v00 + (v10 - v00) * fx;
  const i2 = v01 + (v11 - v01) * fx;
  return i1 + (i2 - i1) * fy;
}

export function fbm2D(x: number, y: number, seed: number, octaves = 4): number {
  let total = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    total += valueNoise2D(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return total / norm;
}

interface ProjectedShanghaiPlace {
  name: string;
  x: number;
  y: number;
  kind: 'landmark' | 'road' | 'neighborhood';
}

const projectedPlacesCache = new WeakMap<GeoBounds, ProjectedShanghaiPlace[]>();

function getProjectedShanghaiPlaces(map: CityMap): ProjectedShanghaiPlace[] {
  const geo = map.geoBounds;
  if (!geo) return [];
  const cached = projectedPlacesCache.get(geo);
  if (cached) return cached;
  const allPlaces = [...SHANGHAI_PLACES_WGS84, ...NEIGHBOR_PLACES_WGS84, ...NATIONAL_PLACES_WGS84];
  const projected = allPlaces.map((p) => {
    const pt = latLonToWorld(p.lat, p.lon, geo, map.width, map.height);
    return { name: p.name, x: pt.x, y: pt.y, kind: p.kind };
  });
  projectedPlacesCache.set(geo, projected);
  return projected;
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function cardinalDirection(dx: number, dy: number): string {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? '東' : '西';
  return dy >= 0 ? '南' : '北';
}

function isColdCodeName(name: string): boolean {
  const t = name.trim();
  return (
    /^[A-Z]{1,3}[-_]?\d{1,3}$/i.test(t) ||
    /^(?:車站|站點?|Station)\s*0*\d+$/i.test(t) ||
    isHighwayCode(t)
  );
}

function isValidStreetName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2) return false;
  if (
    trimmed === '城市主幹道' ||
    trimmed === '城市主干道' ||
    trimmed === '無名路' ||
    trimmed === 'unnamed' ||
    isColdCodeName(trimmed)
  ) {
    return false;
  }
  return true;
}

function isHighwayCode(name: string): boolean {
  const t = name.trim();
  return (
    /^[GSXYCZ]\d+/i.test(t) ||
    /(縣道|鄉道|村道|省道|國道|專道)/.test(t) ||
    /^[A-Z]?\d+線$/.test(t)
  );
}

function cleanPlaceLabel(raw: string): string {
  let s = toTraditionalPlaceName(raw.trim());
  // Strip redundant county/district/city prefixes on streets (e.g. "某某縣人民路" -> "人民路")
  s = s.replace(/^[\u4e00-\u9fff]{2,4}(?:省|市|縣|區)(?=[\u4e00-\u9fff]{2,}(?:路|街|道|巷|大道)$)/, '');
  if (s.endsWith('街道') && s.length > 3) {
    s = s.slice(0, -2);
  }
  if ((s.endsWith('居委會') || s.endsWith('村委會')) && s.length > 4) {
    s = s.slice(0, -3);
  }
  if (s.endsWith('社區') && s.length >= 4) {
    s = s.slice(0, -2);
  }
  if ((s.endsWith('公交站') || s.endsWith('招呼站')) && s.length > 4) {
    s = s.slice(0, -3);
  }
  return s;
}

function findDistrictAt(map: CityMap, wx: number, wy: number): DistrictInfo | null {
  for (const d of map.districts) {
    const rings = d.polygons ?? (d.polygon ? [d.polygon] : []);
    for (const ring of rings) {
      if (ring.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of ring) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (wx >= minX && wx <= maxX && wy >= minY && wy <= maxY && isPointInRing(wx, wy, ring)) {
        return d;
      }
    }
  }
  return null;
}

function shortDistrictName(name: string): string {
  const firstPart = name.split('·')[0].trim();
  if (firstPart.endsWith('工業園區')) return '蘇州園區';
  if (firstPart.endsWith('經開區')) return firstPart.slice(0, -3);
  if (firstPart.endsWith('新區') && firstPart.length > 2) return firstPart.slice(0, -2);
  if (
    (firstPart.endsWith('區') || firstPart.endsWith('縣') || firstPart.endsWith('市')) &&
    firstPart.length > 2
  ) {
    return firstPart.slice(0, -1);
  }
  return firstPart;
}

function getMetersPerPx(map: CityMap, wy: number): number {
  if (map.geoBounds) {
    const ll1 = worldToLatLon(map.width * 0.5, wy, map.geoBounds, map.width, map.height);
    const ll2 = worldToLatLon(map.width * 0.5 + 10, wy, map.geoBounds, map.width, map.height);
    const m = (haversineKm(ll1.lat, ll1.lon, ll2.lat, ll2.lon) * 1000) / 10;
    if (Number.isFinite(m) && m > 1) return m;
  }
  return 49.5;
}

function getRoadTierWeight(tier?: string): number {
  if (tier === 'arterial' || tier === 'highway') return 1.0;
  if (tier === 'secondary') return 0.92;
  return 0.78;
}

/**
 * Extracts a concise metro-style road keyword for cross-road combinations:
 * e.g. "忠孝東路四段" -> "忠孝", "復興南路" -> "復興", "南京東路" -> "南京", "三民路" -> "三民".
 */
function extractRoadKeyword(rawName: string): string {
  let s = cleanPlaceLabel(rawName);
  // Strip Taiwanese/Mainland section suffixes and lane numbers
  s = s.replace(/(?:[一二三四五六七八九十]+|[0-9]+)段$/, '');
  s = s.replace(/\d+(?:巷|弄|號)$/, '');
  s = s.replace(/(?:高架快速路|快速道路|高架橋|高架路|快速路)$/, (m, off) =>
    off >= 2 ? '' : m
  );

  if (/(?:大道|大街|路|街)$/.test(s)) {
    const stem = s.replace(/(?:大道|大街|路|街)$/, '');
    if (
      stem.length >= 3 &&
      /[東西南北中]$/.test(stem) &&
      !/(?:廣[東西]|河[東西南北]|江[南北]|湖[南北]|城[東西南北]|關[東西南北]|山[東西南北]|小[東西南北])$/.test(
        stem
      )
    ) {
      return stem.slice(0, -1);
    }
    if (stem.length >= 2 && !/^[一二三四五六七八九十東西南北中上下]+$/.test(stem)) {
      return stem;
    }
  }
  return s;
}

function combineIntersectionRoads(roadA: string, roadB: string): string | null {
  const kwA = extractRoadKeyword(roadA);
  const kwB = extractRoadKeyword(roadB);
  if (!kwA || !kwB || kwA.length < 2 || kwB.length < 2) return null;
  if (kwA === kwB || kwA.includes(kwB) || kwB.includes(kwA)) return null;

  const isCjkA = /^[\u4e00-\u9fff]+$/.test(kwA);
  const isCjkB = /^[\u4e00-\u9fff]+$/.test(kwB);
  if (isCjkA && isCjkB) {
    if (kwA.length + kwB.length <= 6) return `${kwA}${kwB}`;
    return `${kwA.slice(0, 3)}${kwB.slice(0, 3)}`;
  }
  return `${kwA}·${kwB}`;
}

interface IntersectionHit {
  name: string;
  roadA: string;
  roadB: string;
  distM: number;
  score: number;
}

interface RawRoadSegItem {
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tierWeight: number;
  isBridge: boolean;
}

function closestPointsBetweenSegments(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): { dist: number; mx: number; my: number; sinAngle: number } {
  const dax = ax2 - ax1;
  const day = ay2 - ay1;
  const dbx = bx2 - bx1;
  const dby = by2 - by1;
  const lenA = Math.hypot(dax, day);
  const lenB = Math.hypot(dbx, dby);
  const sinAngle =
    lenA > 1e-6 && lenB > 1e-6 ? Math.abs(dax * dby - day * dbx) / (lenA * lenB) : 0;

  // Check exact intersection first
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) > 1e-9) {
    const t = ((bx1 - ax1) * dby - (by1 - ay1) * dbx) / denom;
    const u = ((bx1 - ax1) * day - (by1 - ay1) * dax) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return { dist: 0, mx: ax1 + t * dax, my: ay1 + t * day, sinAngle };
    }
  }

  // Otherwise take nearest endpoint-to-segment pair
  const candidates: Array<{ dist: number; mx: number; my: number }> = [];
  const projectPt = (px: number, py: number, x1: number, y1: number, x2: number, y2: number) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lsq = dx * dx + dy * dy;
    const t = lsq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lsq));
    const qx = x1 + t * dx;
    const qy = y1 + t * dy;
    return { dist: Math.hypot(px - qx, py - qy), mx: (px + qx) * 0.5, my: (py + qy) * 0.5 };
  };

  candidates.push(projectPt(ax1, ay1, bx1, by1, bx2, by2));
  candidates.push(projectPt(ax2, ay2, bx1, by1, bx2, by2));
  candidates.push(projectPt(bx1, by1, ax1, ay1, ax2, ay2));
  candidates.push(projectPt(bx2, by2, ax1, ay1, ax2, ay2));

  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].dist < best.dist) best = candidates[i];
  }
  return { ...best, sinAngle };
}

function collectNearbyRoadSegments(
  map: CityMap,
  wx: number,
  wy: number,
  radiusPx: number
): RawRoadSegItem[] {
  const out: RawRoadSegItem[] = [];
  const pad = radiusPx * 1.35;

  for (const r of map.roads) {
    if (!isValidStreetName(r.name)) continue;
    const minX = Math.min(r.x1, r.x2) - pad;
    const maxX = Math.max(r.x1, r.x2) + pad;
    const minY = Math.min(r.y1, r.y2) - pad;
    const maxY = Math.max(r.y1, r.y2) + pad;
    if (wx < minX || wx > maxX || wy < minY || wy > maxY) continue;
    const cleaned = cleanPlaceLabel(r.name);
    if (!isValidStreetName(cleaned) || isHighwayCode(cleaned)) continue;
    out.push({
      name: cleaned,
      x1: r.x1,
      y1: r.y1,
      x2: r.x2,
      y2: r.y2,
      tierWeight: getRoadTierWeight(r.tier ?? (r.isArterial ? 'arterial' : 'local')),
      isBridge: /(?:橋|大橋|立交橋|陸橋)$/.test(cleaned),
    });
  }

  if (map.geoBounds) {
    const ll = worldToLatLon(wx, wy, map.geoBounds, map.width, map.height);
    const spatial = getCachedSpatialContext500m(ll.lat, ll.lon);
    if (spatial) {
      for (const sr of spatial.roads) {
        const cleaned = cleanPlaceLabel(sr.name);
        if (!isValidStreetName(cleaned) || isHighwayCode(cleaned)) continue;
        const minX = Math.min(sr.x1, sr.x2) - pad;
        const maxX = Math.max(sr.x1, sr.x2) + pad;
        const minY = Math.min(sr.y1, sr.y2) - pad;
        const maxY = Math.max(sr.y1, sr.y2) + pad;
        if (wx < minX || wx > maxX || wy < minY || wy > maxY) continue;
        out.push({
          name: cleaned,
          x1: sr.x1,
          y1: sr.y1,
          x2: sr.x2,
          y2: sr.y2,
          tierWeight: getRoadTierWeight(sr.tier),
          isBridge: Boolean(sr.isBridge || /(?:橋|大橋|立交橋|陸橋)$/.test(cleaned)),
        });
      }
    }
  }

  return out;
}

function findNearestRoads(
  map: CityMap,
  wx: number,
  wy: number,
  maxDistPx: number,
  mPerPx = 49.5
): { name: string; dist: number; distM: number; isCode: boolean; tierWeight: number; isBridge: boolean }[] {
  const bestByName = new Map<string, { dist: number; tierWeight: number; isBridge: boolean }>();
  const segs = collectNearbyRoadSegments(map, wx, wy, maxDistPx);

  for (const r of segs) {
    const d = distToSegment(wx, wy, r.x1, r.y1, r.x2, r.y2);
    if (d <= maxDistPx) {
      const prev = bestByName.get(r.name);
      if (!prev || d < prev.dist) {
        bestByName.set(r.name, {
          dist: d,
          tierWeight: Math.max(prev?.tierWeight ?? 0, r.tierWeight),
          isBridge: Boolean(prev?.isBridge || r.isBridge),
        });
      }
    }
  }

  return Array.from(bestByName.entries())
    .map(([name, meta]) => ({
      name,
      dist: meta.dist,
      distM: meta.dist * mPerPx,
      isCode: isHighwayCode(name),
      tierWeight: meta.tierWeight,
      isBridge: meta.isBridge,
    }))
    .sort((a, b) => {
      if (a.isCode !== b.isCode) {
        if (!a.isCode && a.dist <= maxDistPx * 0.9) return -1;
        if (!b.isCode && b.dist <= maxDistPx * 0.9) return 1;
      }
      return a.dist / a.tierWeight - b.dist / b.tierWeight;
    });
}

function detectRoadIntersections600m(
  map: CityMap,
  wx: number,
  wy: number,
  mPerPx: number,
  reverseRoad?: string
): IntersectionHit[] {
  const r600px = 600 / mPerPx;
  const maxGapPx = 165 / mPerPx;
  const segs = collectNearbyRoadSegments(map, wx, wy, r600px);

  const byRoad = new Map<string, { segs: RawRoadSegItem[]; minDist: number; tierWeight: number }>();
  for (const s of segs) {
    if (s.isBridge) continue;
    const d = distToSegment(wx, wy, s.x1, s.y1, s.x2, s.y2);
    if (d > r600px) continue;
    let entry = byRoad.get(s.name);
    if (!entry) {
      entry = { segs: [], minDist: d, tierWeight: s.tierWeight };
      byRoad.set(s.name, entry);
    }
    entry.segs.push(s);
    if (d < entry.minDist) entry.minDist = d;
    if (s.tierWeight > entry.tierWeight) entry.tierWeight = s.tierWeight;
  }

  const roadList = Array.from(byRoad.entries())
    .sort((a, b) => a[1].minDist / a[1].tierWeight - b[1].minDist / b[1].tierWeight)
    .slice(0, 18);

  const hits: IntersectionHit[] = [];
  const seenCombo = new Set<string>();

  for (let i = 0; i < roadList.length; i++) {
    for (let j = i + 1; j < roadList.length; j++) {
      const [nameA, infoA] = roadList[i];
      const [nameB, infoB] = roadList[j];
      const combo = combineIntersectionRoads(nameA, nameB);
      if (!combo || seenCombo.has(combo)) continue;

      let bestJunctionDistPx = Infinity;
      let bestStationToJunctionPx = Infinity;
      let validAngle = false;

      for (const sa of infoA.segs) {
        for (const sb of infoB.segs) {
          const cp = closestPointsBetweenSegments(
            sa.x1,
            sa.y1,
            sa.x2,
            sa.y2,
            sb.x1,
            sb.y1,
            sb.x2,
            sb.y2
          );
          if (cp.sinAngle < 0.25) continue;
          const stDist = Math.hypot(wx - cp.mx, wy - cp.my);
          if (cp.dist <= maxGapPx && stDist <= r600px) {
            validAngle = true;
            if (
              stDist < bestStationToJunctionPx ||
              (stDist === bestStationToJunctionPx && cp.dist < bestJunctionDistPx)
            ) {
              bestJunctionDistPx = cp.dist;
              bestStationToJunctionPx = stDist;
            }
          }
        }
      }

      if (!validAngle) continue;

      const distM = bestStationToJunctionPx * mPerPx;
      // Put higher-tier arterial first, or closer road first on tie
      const aFirst =
        infoA.tierWeight > infoB.tierWeight + 0.05 ||
        (Math.abs(infoA.tierWeight - infoB.tierWeight) <= 0.05 && infoA.minDist <= infoB.minDist);
      const orderedCombo = aFirst ? combo : combineIntersectionRoads(nameB, nameA) ?? combo;
      if (seenCombo.has(orderedCombo)) continue;
      seenCombo.add(orderedCombo);

      hits.push({
        name: orderedCombo,
        roadA: aFirst ? nameA : nameB,
        roadB: aFirst ? nameB : nameA,
        distM,
        score: distM / ((infoA.tierWeight + infoB.tierWeight) * 0.5),
      });
    }
  }

  // If Nominatim returned the exact street under cursor and a distinct cross street is within 380m, add it
  if (reverseRoad && isValidStreetName(reverseRoad) && !isHighwayCode(reverseRoad)) {
    const revClean = cleanPlaceLabel(reverseRoad);
    for (const [otherName, otherInfo] of roadList) {
      const otherM = otherInfo.minDist * mPerPx;
      if (otherM > 380) continue;
      const combo = combineIntersectionRoads(revClean, otherName);
      if (combo && !seenCombo.has(combo)) {
        seenCombo.add(combo);
        hits.push({
          name: combo,
          roadA: revClean,
          roadB: otherName,
          distM: otherM,
          score: otherM + 18,
        });
      }
    }
  }

  return hits.sort((a, b) => a.score - b.score);
}

function findNearestGeographyFeatures(
  map: CityMap,
  wx: number,
  wy: number,
  maxDistPx: number,
  mPerPx = 49.5
): Array<{ name: string; dist: number; distM: number }> {
  const out: Array<{ name: string; dist: number; distM: number }> = [];
  const seen = new Set<string>();

  for (const rv of map.rivers) {
    if (!rv.name || rv.points.length < 2) continue;
    const base = cleanPlaceLabel(rv.name);
    if (!base || base.length < 2 || seen.has(base)) continue;
    const d = distToPolyline(wx, wy, rv.points);
    if (d <= maxDistPx) {
      seen.add(base);
      out.push({ name: base, dist: d, distM: d * mPerPx });
    }
  }

  if (map.waterPolygons) {
    for (const wp of map.waterPolygons) {
      if (!wp.name || wp.points.length < 3) continue;
      const base = cleanPlaceLabel(wp.name);
      if (!base || base.length < 2 || seen.has(base)) continue;
      const d = distToPolyline(wx, wy, wp.points);
      if (d <= maxDistPx) {
        seen.add(base);
        out.push({ name: base, dist: d, distM: d * mPerPx });
      }
    }
  }

  return out.sort((a, b) => a.dist - b.dist);
}

/**
 * Strictly ensures unique station names WITHOUT ever slapping blind compass directions
 * onto administrative districts. Directional exit tags ("北門"/"南廣場"/"東口") are ONLY
 * allowed when anchored to a verified large rail hub, park, or major arterial AND a nearby
 * street/settlement exists in that direction.
 */
function ensureUniqueStationName(
  baseName: string,
  existingStations: Station[],
  wx: number,
  wy: number,
  secondaryHints: string[] = [],
  allowDirectionalExit = false
): string {
  const used = new Set(existingStations.map((s) => s.name.trim()));
  const base = baseName.trim();
  if (!used.has(base)) return base;

  for (const hint of secondaryHints) {
    const cleanHint = hint.trim();
    if (
      !cleanHint ||
      cleanHint === base ||
      base.includes(cleanHint) ||
      cleanHint.includes(base) ||
      isColdCodeName(cleanHint)
    ) {
      continue;
    }
    const combo = `${base}·${cleanHint}`;
    if (!used.has(combo)) return combo;
  }

  if (allowDirectionalExit) {
    const sameNamed = existingStations.filter(
      (s) => s.name.trim() === base || s.name.trim().startsWith(base)
    );
    const dirOrder: string[] = [];
    if (sameNamed.length > 0) {
      let nearest = sameNamed[0];
      let bestD = Infinity;
      for (const s of sameNamed) {
        const d = Math.hypot(wx - s.x, wy - s.y);
        if (d < bestD) {
          bestD = d;
          nearest = s;
        }
      }
      dirOrder.push(cardinalDirection(wx - nearest.x, wy - nearest.y));
    }
    for (const d of ['東', '西', '南', '北']) {
      if (!dirOrder.includes(d)) dirOrder.push(d);
    }
    const isParkOrHub = /(?:火車站|車站|站|機場|公園|廣場|植物園|體育館|大學)$/.test(base);
    const isRoadLike = /[路街巷道]$/.test(base);
    if (isParkOrHub || isRoadLike) {
      for (const dir of dirOrder) {
        const suffix = isParkOrHub ? `${dir}口` : `${dir}段`;
        const candidate = `${base}（${suffix}）`;
        if (!used.has(candidate)) return candidate;
      }
    }
  }

  if (!base.endsWith('站') && !used.has(`${base}站`)) {
    return `${base}站`;
  }

  let n = 2;
  while (used.has(`${base}${n}`)) {
    n++;
  }
  return `${base}${n}`;
}

export type StationNameSourceType = 'road' | 'landmark' | 'settlement' | 'geography' | 'compound';

export interface StationNameProposal {
  name: string;
  sourceType: StationNameSourceType;
  label: string;
}

type DistanceBand = 0 | 1 | 2; // 0: 0–150m near core, 1: 150–350m mid zone, 2: 350–600m far fallback
type CandidateAngle = 'road' | 'landmark' | 'geography';

function getDistanceBand(distM: number): DistanceBand {
  if (distM <= 150) return 0;
  if (distM <= 350) return 1;
  return 2;
}

function stripStationSuffix(name: string): string {
  return name.replace(/（.*?）|\(.*?\)|站$/g, '').trim();
}

function canonicalRoadPairKey(roadA: string, roadB: string): string {
  const kwA = extractRoadKeyword(roadA);
  const kwB = extractRoadKeyword(roadB);
  return [kwA, kwB].sort().join('|');
}

function extractStemTokens(name: string): string[] {
  const stripped = stripStationSuffix(name);
  const parts = stripped.split(/[·\-\s]+/).filter(Boolean);
  const tokens = new Set<string>();
  for (const part of parts) {
    if (part.length >= 2) tokens.add(part);
    const kw = extractRoadKeyword(part);
    if (kw.length >= 2) tokens.add(kw);
  }
  return Array.from(tokens);
}

interface CollisionEval {
  blocked: boolean;
  nearbySimilarPenalty: number;
}

function evaluateStationCollision(
  candidateName: string,
  existingStations: Station[],
  wx: number,
  wy: number,
  mPerPx: number,
  roadA?: string,
  roadB?: string
): CollisionEval {
  const baseClean = stripStationSuffix(candidateName);
  const candPairKey = roadA && roadB ? canonicalRoadPairKey(roadA, roadB) : null;
  const candTokens = extractStemTokens(candidateName);
  const candIsIntersection = Boolean(roadA && roadB);

  let nearbySimilarPenalty = 0;

  for (const st of existingStations) {
    const stRaw = st.name.trim();
    const stBase = stripStationSuffix(stRaw);
    if (!stBase) continue;

    // 1. Exact duplicate anywhere in network -> blocked so we advance to next unique feature
    if (stRaw === candidateName || (baseClean.length >= 2 && stBase === baseClean)) {
      return { blocked: true, nearbySimilarPenalty: 9999 };
    }

    // 2. Canonical reversed-order road pair duplicate (e.g. "復興忠孝" vs "忠孝復興") -> blocked
    if (candPairKey && candTokens.length >= 1) {
      const stKw = extractRoadKeyword(stBase);
      if (stKw.length >= 4 && roadA && roadB) {
        const kwA = extractRoadKeyword(roadA);
        const kwB = extractRoadKeyword(roadB);
        if (
          kwA.length >= 2 &&
          kwB.length >= 2 &&
          ((stBase === `${kwA}${kwB}`) || (stBase === `${kwB}${kwA}`))
        ) {
          return { blocked: true, nearbySimilarPenalty: 9999 };
        }
      }
    }

    const stDistM = Math.hypot(wx - st.x, wy - st.y) * mPerPx;
    // Check similarity only within ~1500m (adjacent corridor / neighboring stops)
    if (stDistM > 1500) continue;

    const stTokens = extractStemTokens(stRaw);
    let sharedToken = false;
    for (const ct of candTokens) {
      for (const stTok of stTokens) {
        if (ct === stTok) {
          sharedToken = true;
          break;
        }
        if (
          ct.length >= 3 &&
          stTok.length >= 3 &&
          (ct.includes(stTok) || stTok.includes(ct))
        ) {
          sharedToken = true;
          break;
        }
      }
      if (sharedToken) break;
    }

    if (sharedToken) {
      if (candIsIntersection) {
        // Two distinct cross-road intersections sharing ONE corridor road (e.g. 忠孝復興 vs 忠孝敦化)
        // are desirable corridor differentiation! Apply only a slight nudge if very close.
        nearbySimilarPenalty = Math.max(nearbySimilarPenalty, stDistM < 450 ? 45 : 15);
      } else if (stDistM <= 950) {
        // Adjacent station within ~950m already uses the exact same single road / landmark / stem
        nearbySimilarPenalty = Math.max(nearbySimilarPenalty, 850);
      } else {
        nearbySimilarPenalty = Math.max(nearbySimilarPenalty, 420);
      }
    }
  }

  return { blocked: false, nearbySimilarPenalty };
}

interface LandmarkItem {
  name: string;
  distM: number;
  band: DistanceBand;
  isBuilding: boolean;
  isBusStop: boolean;
  isMajorExitAnchor: boolean;
}

interface RankedSpatialCandidate {
  name: string;
  sourceType: StationNameSourceType;
  angle: CandidateAngle;
  label: string;
  band: DistanceBand;
  distM: number;
  baseScore: number;
  roots: string[];
  roadA?: string;
  roadB?: string;
  allowDirExit: boolean;
}

interface SpatialSearchResult {
  intersections: IntersectionHit[];
  landmarks: LandmarkItem[];
  bridges: Array<{ name: string; distM: number; band: DistanceBand }>;
  microPlaces: Array<{ name: string; distM: number; band: DistanceBand }>;
  waterways: Array<{ name: string; distM: number; band: DistanceBand }>;
  singleRoads: Array<{ name: string; distM: number; band: DistanceBand; tierWeight: number; isAlley: boolean }>;
  subdistrict?: string;
  hints: string[];
}

function collectSpatialFeatures600m(
  map: CityMap,
  wx: number,
  wy: number,
  placeOverride?: ReverseGeocodePlace
): SpatialSearchResult {
  const mPerPx = getMetersPerPx(map, wy);
  const r600px = 600 / mPerPx;

  const cachedGeo: ReverseGeocodePlace | null =
    placeOverride ??
    (map.geoBounds
      ? (() => {
          const ll = worldToLatLon(wx, wy, map.geoBounds, map.width, map.height);
          return getCachedReverseGeocodePlace(ll.lat, ll.lon);
        })()
      : null);

  const spatialCtx = map.geoBounds
    ? (() => {
        const ll = worldToLatLon(wx, wy, map.geoBounds, map.width, map.height);
        return getCachedSpatialContext500m(ll.lat, ll.lon);
      })()
    : null;

  const nearbyRoads = findNearestRoads(map, wx, wy, Math.max(r600px * 1.4, 14), mPerPx);
  const intersections = detectRoadIntersections600m(map, wx, wy, mPerPx, cachedGeo?.road);

  const landmarksMap = new Map<
    string,
    { distM: number; isBuilding: boolean; isBusStop: boolean; isMajorExitAnchor: boolean }
  >();
  const addLandmark = (
    rawName: string | undefined,
    distM: number,
    opts: { isBuilding?: boolean; isBusStop?: boolean; isMajorExitAnchor?: boolean } = {}
  ) => {
    if (!rawName || distM > 600) return;
    const clean = cleanPlaceLabel(rawName);
    if (!clean || clean.length < 2 || clean.length > 16 || isColdCodeName(clean)) return;
    if (/(?:停車場|收費站|公廁|垃圾站|配電房|變電站)$/.test(clean)) return;
    // Deprioritize generic corporate shells unless they are right at the click (<= 110m)
    if (distM > 110 && /(?:有限公司|寫字樓|辦公樓)$/.test(clean)) return;

    const prev = landmarksMap.get(clean);
    if (!prev || distM < prev.distM) {
      landmarksMap.set(clean, {
        distM,
        isBuilding: Boolean(opts.isBuilding && (!prev || prev.isBuilding)),
        isBusStop: Boolean(opts.isBusStop && (!prev || prev.isBusStop)),
        isMajorExitAnchor: Boolean(
          opts.isMajorExitAnchor ||
            prev?.isMajorExitAnchor ||
            /(?:火車站|車站|機場|公園|大學|廣場|醫院)$/.test(clean)
        ),
      });
    }
  };

  if (cachedGeo?.landmark) {
    addLandmark(cachedGeo.landmark, 32, { isMajorExitAnchor: true });
  }
  if (cachedGeo?.buildingName) {
    addLandmark(cachedGeo.buildingName, 22, { isBuilding: true });
  }

  if (spatialCtx) {
    for (const p of spatialCtx.places) {
      const actualDistM = Math.hypot(wx - p.x, wy - p.y) * mPerPx;
      if (actualDistM > 600) continue;
      if (p.category === 'building') {
        if (actualDistM <= 240) {
          addLandmark(p.name, actualDistM, { isBuilding: true });
        }
      } else if (p.category === 'facility' || p.category === 'landmark') {
        addLandmark(p.name, actualDistM, { isMajorExitAnchor: true });
      } else if (p.category === 'transit' && actualDistM <= 280) {
        addLandmark(p.name, actualDistM + 35, { isBusStop: true });
      }
    }
  }

  for (const op of getNearbyLocalOsmPlaces(map, wx, wy, r600px)) {
    const distM = op.dist * mPerPx;
    if (op.kind === 'facility' || op.kind === 'landmark') {
      addLandmark(op.name, distM, { isMajorExitAnchor: true });
    } else if (op.kind === 'transit' && distM <= 250) {
      addLandmark(op.name, distM + 40, { isBusStop: true });
    }
  }

  for (const poi of map.pois) {
    const dist = Math.hypot(wx - poi.x, wy - poi.y);
    if (dist <= r600px) {
      addLandmark(poi.name, dist * mPerPx, {
        isMajorExitAnchor:
          poi.kind === 'rail' ||
          poi.kind === 'airport' ||
          poi.kind === 'park' ||
          poi.kind === 'university',
      });
    }
  }

  const gazetteer = getProjectedShanghaiPlaces(map);
  for (const gp of gazetteer) {
    const dist = Math.hypot(wx - gp.x, wy - gp.y);
    if (dist <= r600px && gp.kind === 'landmark') {
      addLandmark(gp.name, dist * mPerPx, { isMajorExitAnchor: true });
    }
  }

  // Sort strictly by Band (0–150m > 150–350m > 350–600m), then civic > building > bus_stop, then distance
  const landmarks: LandmarkItem[] = Array.from(landmarksMap.entries())
    .map(([name, meta]) => ({
      name,
      distM: meta.distM,
      band: getDistanceBand(meta.distM),
      isBuilding: meta.isBuilding,
      isBusStop: meta.isBusStop,
      isMajorExitAnchor: meta.isMajorExitAnchor,
    }))
    .sort((a, b) => {
      if (a.band !== b.band) return a.band - b.band;
      const aCost = a.distM + (a.isBusStop ? 48 : a.isBuilding ? 18 : 0);
      const bCost = b.distM + (b.isBusStop ? 48 : b.isBuilding ? 18 : 0);
      return aCost - bCost;
    });

  // 3. Micro-places, Bridges & Waterways within 600m
  const bridgesMap = new Map<string, number>();
  const addBridge = (raw: string | undefined, distM: number) => {
    if (!raw || distM > 600) return;
    const clean = cleanPlaceLabel(raw);
    if (!clean || clean.length < 2 || isColdCodeName(clean)) return;
    const prev = bridgesMap.get(clean);
    if (prev === undefined || distM < prev) bridgesMap.set(clean, distM);
  };
  if (cachedGeo?.bridge) addBridge(cachedGeo.bridge, 40);
  if (spatialCtx) {
    for (const p of spatialCtx.places) {
      if (p.category === 'bridge') {
        addBridge(p.name, Math.hypot(wx - p.x, wy - p.y) * mPerPx);
      }
    }
  }
  for (const r of nearbyRoads) {
    if (r.isBridge && r.distM <= 600) addBridge(r.name, r.distM);
  }

  const microMap = new Map<string, number>();
  const addMicro = (raw: string | undefined, distM: number) => {
    if (!raw || distM > 600) return;
    const clean = cleanPlaceLabel(raw);
    if (!clean || clean.length < 2 || isColdCodeName(clean)) return;
    const prev = microMap.get(clean);
    if (prev === undefined || distM < prev) microMap.set(clean, distM);
  };
  if (cachedGeo?.neighborhood) addMicro(cachedGeo.neighborhood, 48);
  if (spatialCtx) {
    for (const p of spatialCtx.places) {
      if (p.category === 'neighborhood') {
        addMicro(p.name, Math.hypot(wx - p.x, wy - p.y) * mPerPx);
      }
    }
  }
  for (const op of getNearbyLocalOsmPlaces(map, wx, wy, r600px)) {
    if (op.kind === 'neighborhood') addMicro(op.name, op.dist * mPerPx);
  }
  for (const gp of gazetteer) {
    const dist = Math.hypot(wx - gp.x, wy - gp.y);
    if (dist <= Math.max(r600px, 6) && gp.kind === 'neighborhood') {
      addMicro(gp.name, dist * mPerPx);
    }
  }

  const waterwayMap = new Map<string, number>();
  const addWaterway = (raw: string | undefined, distM: number) => {
    if (!raw || distM > 600) return;
    const clean = cleanPlaceLabel(raw);
    if (!clean || clean.length < 2 || isColdCodeName(clean)) return;
    const prev = waterwayMap.get(clean);
    if (prev === undefined || distM < prev) waterwayMap.set(clean, distM);
  };
  if (cachedGeo?.waterway) addWaterway(cachedGeo.waterway, 55);
  if (spatialCtx) {
    for (const p of spatialCtx.places) {
      if (p.category === 'waterway') {
        addWaterway(p.name, Math.hypot(wx - p.x, wy - p.y) * mPerPx);
      }
    }
  }
  for (const gf of findNearestGeographyFeatures(map, wx, wy, r600px, mPerPx)) {
    addWaterway(gf.name, gf.distM);
  }

  // 4. Single roads within 600m (preserving alleys / branch roads right at 0–150m!)
  const singleRoadMap = new Map<string, { distM: number; tierWeight: number; isAlley: boolean }>();
  if (cachedGeo?.road && isValidStreetName(cachedGeo.road) && !isHighwayCode(cachedGeo.road)) {
    const rc = cleanPlaceLabel(cachedGeo.road);
    if (rc.length >= 2) {
      singleRoadMap.set(rc, {
        distM: 20,
        tierWeight: 1.0,
        isAlley: /(?:巷|弄|胡同|里|條)$/.test(rc),
      });
    }
  }
  for (const nr of nearbyRoads) {
    if (nr.isCode || nr.isBridge) continue;
    const prev = singleRoadMap.get(nr.name);
    if (!prev || nr.distM < prev.distM) {
      singleRoadMap.set(nr.name, {
        distM: nr.distM,
        tierWeight: nr.tierWeight,
        isAlley: nr.tierWeight <= 0.8 || /(?:巷|弄|胡同|里|支路)$/.test(nr.name),
      });
    }
  }
  for (const gp of gazetteer) {
    if (gp.kind !== 'road') continue;
    const distM = Math.hypot(wx - gp.x, wy - gp.y) * mPerPx;
    if (distM <= 600 && !singleRoadMap.has(gp.name)) {
      singleRoadMap.set(gp.name, { distM, tierWeight: 0.9, isAlley: false });
    }
  }

  const bridges = Array.from(bridgesMap.entries())
    .map(([name, distM]) => ({ name, distM, band: getDistanceBand(distM) }))
    .sort((a, b) => a.distM - b.distM);
  const microPlaces = Array.from(microMap.entries())
    .map(([name, distM]) => ({ name, distM, band: getDistanceBand(distM) }))
    .sort((a, b) => a.distM - b.distM);
  const waterways = Array.from(waterwayMap.entries())
    .map(([name, distM]) => ({ name, distM, band: getDistanceBand(distM) }))
    .sort((a, b) => a.distM - b.distM);
  const singleRoads = Array.from(singleRoadMap.entries())
    .map(([name, meta]) => ({
      name,
      distM: meta.distM,
      band: getDistanceBand(meta.distM),
      tierWeight: meta.tierWeight,
      isAlley: meta.isAlley,
    }))
    .sort((a, b) => {
      if (a.band !== b.band) return a.band - b.band;
      return a.distM / a.tierWeight - b.distM / b.tierWeight;
    });

  const subdistrict =
    cachedGeo?.subdistrict && !isColdCodeName(cachedGeo.subdistrict)
      ? cleanPlaceLabel(cachedGeo.subdistrict)
      : undefined;

  const hints: string[] = [];
  for (const sr of singleRoads.slice(0, 4)) hints.push(sr.name);
  for (const mp of microPlaces.slice(0, 3)) hints.push(mp.name);
  for (const br of bridges.slice(0, 2)) hints.push(br.name);
  for (const lm of landmarks.slice(0, 3)) hints.push(lm.name);
  if (subdistrict) hints.push(subdistrict);

  return {
    intersections,
    landmarks,
    bridges,
    microPlaces,
    waterways,
    singleRoads,
    subdistrict,
    hints,
  };
}

/**
 * Generates an authentic metro engineering code (e.g. "S01", "S02") strictly for
 * planning/construction phase display — never used as the formal operating station name.
 */
export function generateEngineeringCode(existingStations: Station[]): string {
  const used = new Set(existingStations.map((s) => s.engineeringCode).filter(Boolean));
  let idx = existingStations.length + 1;
  while (used.has(`S${String(idx).padStart(2, '0')}`)) {
    idx++;
  }
  return `S${String(idx).padStart(2, '0')}`;
}

/**
 * Generates 3 spatially sensitive, multi-angle station name proposals around (wx, wy)
 * using a strict tiered radius search:
 *   - Band 0 (0–150m): near-core building/gate, close intersection, alley, bridge, or local landmark
 *   - Band 1 (150–350m): nearest cross-road intersection, market/facility, neighborhood, or corridor combo
 *   - Band 2 (350–600m): far supplementary reference ONLY when 0–350m yields no distinct feature
 * Enforces anti-collision against duplicate/overly-similar adjacent stations and ensures
 * the 3 proposals represent distinct naming angles (road/intersection vs landmark/building vs neighborhood/waterway).
 */
export function suggestStationNameCandidates(
  map: CityMap,
  wx: number,
  wy: number,
  existingStations: Station[] = [],
  placeOverride?: ReverseGeocodePlace
): StationNameProposal[] {
  const mPerPx = getMetersPerPx(map, wy);
  const search = collectSpatialFeatures600m(map, wx, wy, placeOverride);

  const pool: RankedSpatialCandidate[] = [];
  const seenBaseInPool = new Set<string>();

  const pushCandidate = (cand: Omit<RankedSpatialCandidate, 'roots'>) => {
    const clean = cleanPlaceLabel(cand.name);
    if (!clean || clean.length < 2 || isColdCodeName(clean)) return;
    const base = stripStationSuffix(clean);
    const dedupeKey = `${cand.angle}_${base}`;
    if (seenBaseInPool.has(dedupeKey)) return;
    seenBaseInPool.add(dedupeKey);
    pool.push({
      ...cand,
      name: clean,
      roots: extractStemTokens(clean),
    });
  };

  // Angle 1: Intersections, close alleys/side streets, long-road cross-differentiation, single roads
  for (const inter of search.intersections) {
    const band = getDistanceBand(inter.distM);
    pushCandidate({
      name: inter.name,
      sourceType: 'road',
      angle: 'road',
      label: '路口',
      band,
      distM: inter.distM,
      baseScore: band * 1000 + inter.score,
      roadA: inter.roadA,
      roadB: inter.roadB,
      allowDirExit: false,
    });
  }

  // Synthesize long-road + nearby distinct anchor combos (0–280m) so consecutive stations along
  // the same long avenue differentiate naturally even when a pure intersection isn't present
  const anchorRoad = search.singleRoads[0];
  if (anchorRoad && anchorRoad.distM <= 260) {
    const roadKw = extractRoadKeyword(anchorRoad.name);
    const localAnchors: Array<{ name: string; distM: number }> = [
      ...search.landmarks.filter((l) => l.distM <= 260 && !l.isBusStop).map((l) => ({ name: l.name, distM: l.distM })),
      ...search.microPlaces.filter((m) => m.distM <= 280).map((m) => ({ name: m.name, distM: m.distM })),
      ...search.bridges.filter((b) => b.distM <= 280).map((b) => ({ name: b.name, distM: b.distM })),
      ...search.landmarks.filter((l) => l.distM <= 220 && l.isBusStop).map((l) => ({ name: l.name, distM: l.distM })),
    ];
    for (const anch of localAnchors.slice(0, 4)) {
      const anchClean = cleanPlaceLabel(anch.name);
      if (
        !anchClean ||
        anchClean.includes(roadKw) ||
        roadKw.includes(anchClean) ||
        anchClean.length > 8 ||
        roadKw.length < 2
      ) {
        continue;
      }
      const comboName = `${roadKw}·${anchClean}`;
      const comboBand = getDistanceBand(Math.max(anchorRoad.distM, anch.distM));
      pushCandidate({
        name: comboName,
        sourceType: 'compound',
        angle: 'road',
        label: '路段',
        band: comboBand,
        distM: anch.distM,
        baseScore: comboBand * 1000 + anch.distM + 75,
        allowDirExit: false,
      });
    }
  }

  for (const sr of search.singleRoads) {
    // Immediate narrow alley / secondary road within 150m is more location-specific than distant far roads
    const effective = sr.distM / sr.tierWeight + (sr.isAlley && sr.band === 0 ? 55 : 135);
    pushCandidate({
      name: sr.name,
      sourceType: 'road',
      angle: 'road',
      label: sr.isAlley && sr.band === 0 ? '巷弄' : '路名',
      band: sr.band,
      distM: sr.distM,
      baseScore: sr.band * 1000 + effective,
      allowDirExit: sr.tierWeight >= 0.9 && search.microPlaces.length > 0,
    });
  }

  // Angle 2: Near-core buildings, gates, civic landmarks, facilities & local bus stops
  for (const lm of search.landmarks) {
    const typePenalty = lm.isBusStop ? 65 : lm.isBuilding ? 22 : 0;
    const label = lm.isBuilding
      ? '近距建築'
      : lm.band === 0
      ? '近距地標'
      : lm.isBusStop
      ? '站點'
      : '地標';
    pushCandidate({
      name: lm.name,
      sourceType: 'landmark',
      angle: 'landmark',
      label,
      band: lm.band,
      distM: lm.distM,
      baseScore: lm.band * 1000 + lm.distM + typePenalty,
      allowDirExit: lm.isMajorExitAnchor && search.singleRoads.length > 0,
    });
  }

  // Angle 3: Bridges, Micro-places / Traditional Settlements & Waterways
  for (const br of search.bridges) {
    pushCandidate({
      name: br.name,
      sourceType: 'geography',
      angle: 'geography',
      label: '橋梁',
      band: br.band,
      distM: br.distM,
      baseScore: br.band * 1000 + br.distM + 8,
      allowDirExit: false,
    });
  }
  for (const mp of search.microPlaces) {
    pushCandidate({
      name: mp.name,
      sourceType: 'settlement',
      angle: 'geography',
      label: mp.band === 0 ? '街區' : '聚落',
      band: mp.band,
      distM: mp.distM,
      baseScore: mp.band * 1000 + mp.distM + 26,
      allowDirExit: false,
    });
  }
  for (const ww of search.waterways) {
    pushCandidate({
      name: ww.name,
      sourceType: 'geography',
      angle: 'geography',
      label: '水系',
      band: ww.band,
      distM: ww.distM,
      baseScore: ww.band * 1000 + ww.distM + 48,
      allowDirExit: false,
    });
  }

  // Evaluate similarity/distance collision against existing network stations
  const evaluated = pool
    .map((item) => {
      const col = evaluateStationCollision(
        item.name,
        existingStations,
        wx,
        wy,
        mPerPx,
        item.roadA,
        item.roadB
      );
      return {
        ...item,
        blocked: col.blocked,
        finalScore: item.baseScore + col.nearbySimilarPenalty,
      };
    })
    .filter((item) => !item.blocked)
    .sort((a, b) => a.finalScore - b.finalScore);

  const proposals: StationNameProposal[] = [];
  const pickedNames = new Set<string>();
  const usedAngles = new Set<CandidateAngle>();
  const pickedRootTokens = new Set<string>();

  const sharesPickedRoot = (cand: { roots: string[]; roadA?: string; roadB?: string }) => {
    // Allow distinct 2-road intersection even if one road matches another proposal's road name
    if (cand.roadA && cand.roadB) return false;
    return cand.roots.some((r) => pickedRootTokens.has(r));
  };

  const acceptCandidate = (cand: (typeof evaluated)[number]) => {
    if (pickedNames.has(cand.name) || proposals.length >= 3) return;
    pickedNames.add(cand.name);
    usedAngles.add(cand.angle);
    for (const r of cand.roots) pickedRootTokens.add(r);
    proposals.push({
      name: cand.name,
      sourceType: cand.sourceType,
      label: cand.label,
    });
  };

  // Pass 1: Pick Candidate #1 (overall best strictly respecting Band 0 -> Band 1 -> Band 2 & anti-collision)
  if (evaluated[0]) {
    acceptCandidate(evaluated[0]);
  }

  // Pass 2: Enforce angle diversity for Proposals #2 and #3 (remaining unused angles with non-overlapping stems)
  for (const cand of evaluated) {
    if (proposals.length >= 3) break;
    if (usedAngles.has(cand.angle)) continue;
    if (sharesPickedRoot(cand)) continue;
    acceptCandidate(cand);
  }

  // Pass 3: If an angle had only root-sharing matches, still prefer an unused angle before repeating angles
  for (const cand of evaluated) {
    if (proposals.length >= 3) break;
    if (usedAngles.has(cand.angle)) continue;
    acceptCandidate(cand);
  }

  // Pass 4: Backfill remaining slots (when < 2 angles exist locally) using next distinct unpicked hits
  for (const cand of evaluated) {
    if (proposals.length >= 3) break;
    if (pickedNames.has(cand.name)) continue;
    if (sharesPickedRoot(cand)) continue;
    acceptCandidate(cand);
  }
  for (const cand of evaluated) {
    if (proposals.length >= 3) break;
    if (pickedNames.has(cand.name)) continue;
    acceptCandidate(cand);
  }

  // Pass 5: Subdistrict / unique fallback if 600m search was completely empty or every hit collided
  if (proposals.length < 3) {
    const usedNames = new Set(existingStations.map((s) => s.name.trim()));
    if (search.subdistrict && !pickedNames.has(search.subdistrict) && !usedNames.has(search.subdistrict)) {
      proposals.push({ name: search.subdistrict, sourceType: 'settlement', label: '街區' });
      pickedNames.add(search.subdistrict);
    }
  }

  if (proposals.length === 0) {
    const fallbackSeed =
      pool[0]?.name ||
      search.subdistrict ||
      (() => {
        const containingDist = findDistrictAt(map, wx, wy);
        return containingDist
          ? shortDistrictName(containingDist.name)
          : cleanPlaceLabel(map.spawnConfig?.districtName || map.spawnConfig?.cityName || '新站');
      })();
    const uniqueFallback = ensureUniqueStationName(
      fallbackSeed,
      existingStations,
      wx,
      wy,
      search.hints,
      Boolean(pool[0]?.allowDirExit)
    );
    proposals.push({
      name: uniqueFallback,
      sourceType: pool[0]?.sourceType ?? 'settlement',
      label: pool[0]?.label ?? '站名',
    });
  }

  return proposals.slice(0, 3);
}

export interface StationNameAnalysis {
  hasDuplicate: boolean;
  duplicateStationName?: string;
  isGenericCode: boolean;
  spatialWarning?: string;
}

/**
 * Checks if a station name duplicates/confuses another station on the network, uses forbidden cold codes,
 * or borrows a distant landmark/river/road name that does not match the station's real location.
 */
export function analyzeStationNameIssue(
  map: CityMap,
  station: Station,
  candidateName: string,
  otherStations: Station[]
): StationNameAnalysis {
  const clean = candidateName.trim();
  if (!clean) {
    return { hasDuplicate: false, isGenericCode: false };
  }

  const isGenericCode = isColdCodeName(clean);
  const baseClean = stripStationSuffix(clean);

  const dup = otherStations.find((s) => {
    if (s.id === station.id) return false;
    const otherClean = s.name.trim();
    const otherBase = stripStationSuffix(otherClean);
    return otherClean === clean || (baseClean.length >= 2 && baseClean === otherBase);
  });

  // Spatial accuracy check: if candidate references a known map POI/landmark whose nearest site is > 520m away
  let spatialWarning: string | undefined;
  if (baseClean.length >= 2 && !isGenericCode) {
    const places = getProjectedShanghaiPlaces(map);
    const matchingCoords: Array<{ x: number; y: number }> = [];

    for (const p of map.pois) {
      const pClean = cleanPlaceLabel(p.name);
      if (pClean === baseClean || (baseClean.length >= 3 && pClean.includes(baseClean))) {
        matchingCoords.push({ x: p.x, y: p.y });
      }
    }
    for (const gp of places) {
      if (gp.kind === 'landmark' && (gp.name === baseClean || (baseClean.length >= 3 && gp.name.includes(baseClean)))) {
        matchingCoords.push({ x: gp.x, y: gp.y });
      }
    }

    if (matchingCoords.length > 0) {
      const mPerPx = getMetersPerPx(map, station.y);
      let minPx = Infinity;
      for (const c of matchingCoords) {
        const d = Math.hypot(station.x - c.x, station.y - c.y);
        if (d < minPx) minPx = d;
      }
      const distMExact = minPx * mPerPx;
      if (distMExact > 520 && minPx < Infinity) {
        const distM = Math.round(distMExact / 50) * 50;
        spatialWarning = `「${clean}」距離實地地標約 ${distM} 公尺，站名指位可能造成乘客混淆`;
      }
    }
  }

  return {
    hasDuplicate: Boolean(dup),
    duplicateStationName: dup?.name,
    isGenericCode,
    spatialWarning,
  };
}

/**
 * Deterministically picks Priority #1 from the tiered 0–600m spatial search around (wx, wy).
 */
export function suggestStationName(
  map: CityMap,
  wx: number,
  wy: number,
  existingStations: Station[] = []
): string {
  const proposals = suggestStationNameCandidates(map, wx, wy, existingStations);
  if (proposals[0]?.name) return proposals[0].name;

  const containingDist = findDistrictAt(map, wx, wy);
  const base = containingDist ? shortDistrictName(containingDist.name) : '新建站';
  return ensureUniqueStationName(base, existingStations, wx, wy, [], false);
}

/**
 * Refines a station's name using real-time OpenStreetMap Nominatim/Photon + tiered 0–600m SpatialContext,
 * passing the live reverse-geocode object directly into the unified multi-tier candidate ranker.
 */
export function resolveNominatimStationName(
  place: ReverseGeocodePlace,
  map: CityMap,
  wx: number,
  wy: number,
  otherStations: Station[]
): string | null {
  const proposals = suggestStationNameCandidates(map, wx, wy, otherStations, place);
  return proposals[0]?.name ?? null;
}

function distToPolyline(px: number, py: number, pts: { x: number; y: number }[]): number {
  let minD = Infinity;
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
    const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    if (d < minD) minD = d;
  }
  return minD;
}

function isPointInRing(px: number, py: number, ring: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x;
    const yi = ring[i].y;
    const xj = ring[j].x;
    const yj = ring[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}


export function generateBuildingsFromCells(
  _cols: number,
  _rows: number,
  cellSize: number,
  cells: CityCell[],
  seed: number,
  _centers: { x: number; y: number; radius: number; type: 'cbd' | 'res' | 'ind' }[] = []
): BuildingModel[] {
  const buildings: BuildingModel[] = [];
  let bIdx = 0;

  // Pick dense urban cells first so megaregion rendering remains crisp at 60 FPS across all 201 districts
  const denseCells = cells
    .filter((c) => c.terrain === 'land' && c.zone !== 'park' && c.population + c.jobs >= 520)
    .sort((a, b) => b.population + b.jobs - (a.population + a.jobs));

  const MAX_BUILDINGS = 6500;

  for (const cell of denseCells) {
    if (buildings.length >= MAX_BUILDINGS) break;
    const density = cell.population + cell.jobs;
    const count = density > 2100 ? 4 : density > 1400 ? 3 : density > 850 ? 2 : 1;
    const baseX = cell.gx * cellSize;
    const baseY = cell.gy * cellSize;
    const angle = (hash2D(cell.gx >> 2, cell.gy >> 2, seed + 17) - 0.5) * 0.45;

    for (let k = 0; k < count; k++) {
      if (buildings.length >= MAX_BUILDINGS) break;
      const r1 = hash2D(cell.gx * 7 + k * 3, cell.gy * 11 + k, seed + 41);
      const r2 = hash2D(cell.gx * 13 + k, cell.gy * 5 + k * 7, seed + 73);
      const r3 = hash2D(cell.gx + k * 3, cell.gy + k * 5, seed + 109);

      if (count === 1 && density < 720 && r1 < 0.35) continue;

      let kind: BuildingModel['kind'] = 'res';
      let w = 8 + r1 * 6;
      let d = 7 + r2 * 6;
      let h = 10 + (density / 2600) * 24 + r3 * 10;

      if (cell.zone === 'commercial') {
        kind = density > 2100 && r3 > 0.84 ? 'landmark' : 'cbd';
        w = kind === 'landmark' ? 14 : 9 + r1 * 7;
        d = kind === 'landmark' ? 13 : 8 + r2 * 7;
        h = kind === 'landmark' ? 68 + r3 * 36 : 24 + (density / 2600) * 48 + r3 * 16;
      } else if (cell.zone === 'industrial') {
        kind = 'ind';
        w = 14 + r1 * 8;
        d = 11 + r2 * 7;
        h = 7 + r3 * 8;
      }

      // Spread multiple buildings cleanly inside the 64x64px block
      const slotX = k % 2;
      const slotY = Math.floor(k / 2) % 2;
      const cellHalf = cellSize * 0.5;
      const ox = baseX + slotX * (cellHalf - 4) + 4 + r1 * Math.max(2, cellHalf - w - 6);
      const oy = baseY + slotY * (cellHalf - 4) + 4 + r2 * Math.max(2, cellHalf - d - 6);

      buildings.push({
        id: `bld_${bIdx++}`,
        x: Math.round(ox),
        y: Math.round(oy),
        w: Math.round(w),
        d: Math.round(d),
        h: Math.round(h),
        angle,
        kind,
        lit: 0.35 + r3 * 0.65,
      });
    }
  }

  buildings.sort((a, b) => a.y + a.d - (b.y + b.d));
  return buildings;
}

export function generateCityMap(
  mode: MapMode,
  seed: number,
  _realCityId: RealCityId = 'shanghai',
  spawn?: SpawnConfig
): CityMap {
  // 212x312 grid at 64px = 13568x19968 world covering all of Shanghai (16 districts),
  // ALL 13 cities / 95 districts of Jiangsu, and ALL 11 cities / 90 districts of Zhejiang
  // at Shanghai's 1:11.4 zoom scale (~49.5 m/px).
  const cols = 212;
  const rows = 312;
  const cellSize = 64;
  const w = cols * cellSize; // 13568
  const h = rows * cellSize; // 19968
  const cells: CityCell[] = [];
  const hills: HillContour[] = [];
  const pois: CityPoi[] = [];

  const startYear = 1990;
  const spawnCityLabel = spawn?.cityName ?? '上海市';
  const mapName = `${spawnCityLabel.replace(/市$/, '')}啟航 · 全國軌道都市圈`;
  const subtitle = '全國各省市區及港澳實景疆域 · 分級聯動解鎖';
  const geoBounds: GeoBounds = createGeoBounds(31.10, 119.65, 11.4, w, h);

  const toWorld = (lat: number, lon: number) => latLonToWorld(lat, lon, geoBounds, w, h);

  const worldCenters: { wx: number; wy: number; radiusPx: number; type: 'cbd' | 'res' | 'ind' }[] = [];
  const addGeoCenterPx = (lat: number, lon: number, radiusPx: number, type: 'cbd' | 'res' | 'ind') => {
    const p = toWorld(lat, lon);
    worldCenters.push({ wx: p.x, wy: p.y, radiusPx, type });
  };

  const addGeoPoi = (id: string, name: string, kind: CityPoi['kind'], lat: number, lon: number) => {
    const p = toWorld(lat, lon);
    pois.push({ id, name, kind, x: p.x, y: p.y });
  };

  // 1A. Shanghai Province + City entries + Neighboring Provinces & Progressive Cities Metadata
  const shCenterPt = toWorld(31.232, 121.475);
  const shPolygons = SHANGHAI_DISTRICTS_WGS84.flatMap((d) =>
    d.rings.map((ring) => ring.map(([la, lo]) => toWorld(la, lo)))
  );
  const shTotalPop = SHANGHAI_DISTRICTS_WGS84.reduce((s, d) => s + (d.realPopulation ?? 0), 0);
  const shanghaiProvince: ProvinceRegionInfo = {
    id: 'prov_sh',
    adcode: '310000',
    name: '上海市',
    x: shCenterPt.x,
    y: shCenterPt.y,
    lat: 31.232,
    lon: 121.475,
    unlockCostWan: 280000,
    unlocked: !spawn || spawn.provinceId === 'prov_sh',
    closestCityId: 'city_sh',
    closestCityName: '上海市',
    closestDistrictName: '黃浦區',
    provincePopulation: shTotalPop,
    cityCount: 1,
    districtCount: SHANGHAI_DISTRICTS_WGS84.length,
    loaded: true,
    isTaiwan: false,
    description: '國際金融與航運樞紐 · 下轄黃浦、徐匯、浦東新區等十六區',
    polygons: shPolygons,
  };

  const shanghaiCity: CityRegionInfo = {
    id: 'city_sh',
    adcode: '310000',
    name: '上海市',
    provinceId: 'prov_sh',
    x: shCenterPt.x,
    y: shCenterPt.y,
    lat: 31.232,
    lon: 121.475,
    unlockCostWan: 95000,
    unlocked: !spawn || spawn.provinceId === 'prov_sh',
    isClosestToShanghai: true,
    closestDistrictId: 'd_hp',
    distanceKmFromShanghai: 0,
    adjacentCityIds: ['city_320500', 'city_330400'],
    polygons: shPolygons,
  };

  const neighborProvinces: ProvinceRegionInfo[] = NEIGHBOR_PROVINCES_WGS84.map((src) => {
    const pt = toWorld(src.gatewayCenter[0], src.gatewayCenter[1]);
    const polygons = src.rings.map((ring) => ring.map(([la, lo]) => toWorld(la, lo)));
    const provCities = NEIGHBOR_CITIES_WGS84.filter((c) => c.provinceId === src.id);
    const provDistricts = NEIGHBOR_DISTRICTS_WGS84.filter((d) => d.provinceId === src.id);
    const closestCity = provCities.find((c) => c.id === src.closestCityId);
    const closestDist = closestCity
      ? provDistricts.find((d) => d.id === closestCity.closestDistrictId)
      : undefined;
    const provincePopulation = provDistricts.reduce((s, d) => s + (d.realPopulation ?? 0), 0);
    return {
      id: src.id,
      adcode: src.adcode,
      name: src.name,
      x: pt.x,
      y: pt.y,
      lat: src.gatewayCenter[0],
      lon: src.gatewayCenter[1],
      unlockCostWan: src.unlockCostWan,
      unlocked: false,
      closestCityId: src.closestCityId,
      closestCityName: closestCity?.name,
      closestDistrictName: closestDist?.name,
      provincePopulation,
      cityCount: provCities.length,
      districtCount: provDistricts.length,
      loaded: true,
      isTaiwan: false,
      description: src.description,
      polygons,
    };
  });

  const provinces: ProvinceRegionInfo[] = [shanghaiProvince, ...neighborProvinces];

  const neighborCities: CityRegionInfo[] = NEIGHBOR_CITIES_WGS84.map((src) => {
    const pt = toWorld(src.center[0], src.center[1]);
    const polygons = src.rings.map((ring) => ring.map(([la, lo]) => toWorld(la, lo)));
    return {
      id: src.id,
      name: src.name,
      provinceId: src.provinceId,
      x: pt.x,
      y: pt.y,
      lat: src.center[0],
      lon: src.center[1],
      unlockCostWan: src.unlockCostWan,
      unlocked: false,
      isClosestToShanghai: src.isClosestToShanghai,
      closestDistrictId: src.closestDistrictId,
      distanceKmFromShanghai: src.distanceKmFromShanghai,
      adjacentCityIds: src.adjacentCityIds,
      polygons,
    };
  });

  const cities: CityRegionInfo[] = [shanghaiCity, ...neighborCities];

  // 1B. Administrative boundaries for all 16 Shanghai districts + all 185 Jiangsu & Zhejiang districts
  const isDefaultShanghaiSpawn = !spawn || (spawn.provinceId === 'prov_sh' && !spawn.districtId);
  const shanghaiDistricts: DistrictInfo[] = SHANGHAI_DISTRICTS_WGS84.map((src) => {
    const centerWorld = toWorld(src.center[0], src.center[1]);
    const polygons = src.rings.map((ring) => ring.map(([la, lo]) => toWorld(la, lo)));
    const isStarter = isDefaultShanghaiSpawn && startYear >= src.unlockYear;
    const baseCost = src.unlockCostWan > 0 ? src.unlockCostWan : 26000;
    return {
      id: src.id,
      name: src.name,
      x: centerWorld.x,
      y: centerWorld.y,
      radius: src.radius,
      polygon: polygons[0],
      polygons,
      unlockYear: src.unlockYear,
      unlockCostWan: isStarter ? 0 : baseCost,
      isStarter,
      unlocked: isStarter,
      growthMultiplier: src.growthMultiplier,
      realPopulation: src.realPopulation,
      provinceId: 'prov_sh',
      provinceName: '上海市',
      cityId: 'city_sh',
      cityName: '上海市',
    };
  });

  const neighborDistricts: DistrictInfo[] = NEIGHBOR_DISTRICTS_WGS84.map((src) => {
    const centerWorld = toWorld(src.center[0], src.center[1]);
    const polygons = src.rings.map((ring) => ring.map(([la, lo]) => toWorld(la, lo)));
    return {
      id: src.id,
      name: src.name,
      x: centerWorld.x,
      y: centerWorld.y,
      radius: src.radius,
      polygon: polygons[0],
      polygons,
      unlockYear: 1995,
      unlockCostWan: src.unlockCostWan,
      isStarter: false,
      unlocked: false,
      growthMultiplier: src.growthMultiplier,
      realPopulation: src.realPopulation,
      provinceId: src.provinceId,
      provinceName: src.provinceName,
      cityId: src.cityId,
      cityName: src.cityName,
      distanceOrder: src.distanceOrder,
      prereqDistrictId: src.prereqDistrictId,
      adjacentDistrictIds: src.adjacentDistrictIds,
      isCityClosestToShanghai: src.isCityClosestToShanghai,
    };
  });

  const districts: DistrictInfo[] = [...shanghaiDistricts, ...neighborDistricts];

  // 2. High-precision Huangpu River, Suzhou Creek, Qiantang River & Yangtze River centerlines
  const huangpuPoints = SHANGHAI_HUANGPU_WGS84.map(([la, lo]) => toWorld(la, lo));
  const suzhouPoints = SHANGHAI_SUZHOU_WGS84.map(([la, lo]) => toWorld(la, lo));
  const qiantangPoints = QIANTANG_RIVER_WGS84.map(([la, lo]) => toWorld(la, lo));
  const yangtzePoints = YANGTZE_RIVER_WGS84.map(([la, lo]) => toWorld(la, lo));

  const rivers: RiverPath[] = [
    {
      id: 'rv_hp',
      name: '黃浦江',
      width: 7,
      skipPolylineWaterCheck: true,
      points: huangpuPoints,
    },
    {
      id: 'rv_sz',
      name: '蘇州河',
      width: 1.4,
      points: suzhouPoints,
    },
    {
      id: 'rv_qt',
      name: '錢塘江',
      width: 12,
      points: qiantangPoints,
    },
    {
      id: 'rv_cj',
      name: '長江',
      width: 16,
      points: yangtzePoints,
    },
  ];

  // 3. Exact inland water bodies (Huangpu bank polygon, Dianshan, Dishui, Taihu, Hongze, Gaoyou, Qiandao)
  const waterPolygons = [
    {
      id: 'river_huangpu_poly',
      name: '黃浦江',
      points: SHANGHAI_HUANGPU_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_dianshan',
      name: '澱山湖',
      points: SHANGHAI_DIANSHAN_LAKE_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_dishui',
      name: '滴水湖',
      points: SHANGHAI_DISHUI_LAKE_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_taihu',
      name: '太湖',
      points: TAIHU_LAKE_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_hongze',
      name: '洪澤湖',
      points: HONGZE_LAKE_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_gaoyou',
      name: '高郵湖',
      points: GAOYOU_LAKE_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_qiandao',
      name: '千島湖',
      points: QIANDAO_LAKE_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
    {
      id: 'lake_yangcheng',
      name: '陽澄湖',
      points: YANGCHENG_LAKE_POLY_WGS84.map(([la, lo]) => toWorld(la, lo)),
    },
  ];

  // 4. Urban population & employment centers across Shanghai + all 185 neighbor districts
  addGeoCenterPx(31.232, 121.475, 320, 'cbd'); // People's Square / Huangpu
  addGeoCenterPx(31.224, 121.446, 280, 'cbd'); // Jing'an
  addGeoCenterPx(31.195, 121.438, 310, 'res'); // Xuhui
  addGeoCenterPx(31.238, 121.505, 360, 'cbd'); // Lujiazui
  addGeoCenterPx(31.268, 121.482, 280, 'res'); // Hongkou
  addGeoCenterPx(31.218, 121.416, 280, 'res'); // Changning
  addGeoCenterPx(31.256, 121.410, 280, 'res'); // Putuo
  addGeoCenterPx(31.296, 121.525, 310, 'ind'); // Yangpu / Wujiaochang
  addGeoCenterPx(31.112, 121.385, 340, 'res'); // Minhang
  addGeoCenterPx(31.385, 121.465, 340, 'ind'); // Baoshan
  addGeoCenterPx(31.375, 121.255, 340, 'res'); // Jiading
  addGeoCenterPx(31.028, 121.225, 340, 'res'); // Songjiang
  addGeoCenterPx(31.148, 121.125, 310, 'res'); // Qingpu
  addGeoCenterPx(31.192, 121.695, 340, 'ind'); // Pudong Chuansha
  addGeoCenterPx(31.032, 121.755, 310, 'res'); // Huinan / Lingang
  addGeoCenterPx(30.925, 121.465, 310, 'res'); // Fengxian Nanqiao
  addGeoCenterPx(30.745, 121.335, 310, 'ind'); // Jinshan
  addGeoCenterPx(31.622, 121.410, 310, 'res'); // Chongming
  for (const nc of NEIGHBOR_URBAN_CENTERS_WGS84) {
    addGeoCenterPx(nc.lat, nc.lon, nc.radiusNorm * 13120, nc.type);
  }

  // 5. Real Shanghai & Neighboring Intercity Landmarks & Transport Hubs
  addGeoPoi('p_sjtu', '上海交通大學 (徐匯)', 'university', 31.2010, 121.4342);
  addGeoPoi('p_sjtu_mh', '上海交通大學 (閔行)', 'university', 31.0258, 121.4368);
  addGeoPoi('p_fudan', '復旦大學 (邯鄲)', 'university', 31.2975, 121.5035);
  addGeoPoi('p_zs', '中山醫院', 'hospital', 31.1965, 121.4547);
  addGeoPoi('p_rj', '瑞金醫院', 'hospital', 31.2116, 121.4682);
  addGeoPoi('p_sha', '虹橋國際機場', 'airport', 31.1979, 121.3363);
  addGeoPoi('p_pvg', '浦東國際機場', 'airport', 31.1443, 121.8083);
  addGeoPoi('p_shs', '上海火車站', 'rail', 31.2494, 121.4557);
  addGeoPoi('p_shhq', '虹橋火車站', 'rail', 31.1942, 121.3204);
  addGeoPoi('p_shs_south', '上海南站', 'rail', 31.1544, 121.4295);
  addGeoPoi('p_sec', '上海展覽中心', 'park', 31.2255, 121.4525);
  addGeoPoi('p_ds_lake', '朱家角 · 澱山湖', 'park', 31.1112, 121.0535);
  addGeoPoi('p_dishui', '滴水湖 · 臨港新片區', 'park', 30.8965, 121.9380);
  for (const np of NEIGHBOR_POIS_WGS84) {
    addGeoPoi(np.id, np.name, np.kind, np.lat, np.lon);
  }

  // Precompute bounding boxes for O(1) culling across 66k cells x 201 districts / water / centers
  const computeRingBbox = (ring: { x: number; y: number }[]) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { ring, minX, maxX, minY, maxY };
  };

  const districtChecks = districts.map((d) => {
    const rings = (d.polygons ?? []).filter((r) => r.length >= 3).map(computeRingBbox);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const rb of rings) {
      if (rb.minX < minX) minX = rb.minX;
      if (rb.maxX > maxX) maxX = rb.maxX;
      if (rb.minY < minY) minY = rb.minY;
      if (rb.maxY > maxY) maxY = rb.maxY;
    }
    return { rings, minX, maxX, minY, maxY };
  });

  const waterChecks = waterPolygons.map((lake) => ({
    ...computeRingBbox(lake.points),
  }));

  const riverChecks = rivers
    .filter((rv) => !rv.skipPolylineWaterCheck)
    .map((rv) => {
      const bb = computeRingBbox(rv.points);
      const pad = rv.width * 0.6;
      return {
        points: rv.points,
        threshold: rv.width * 0.55,
        minX: bb.minX - pad,
        maxX: bb.maxX + pad,
        minY: bb.minY - pad,
        maxY: bb.maxY + pad,
      };
    });

  const BUCKET_X = 16;
  const BUCKET_Y = 24;
  const bucketW = w / BUCKET_X;
  const bucketH = h / BUCKET_Y;
  const districtBuckets: Array<typeof districtChecks> = Array.from(
    { length: BUCKET_X * BUCKET_Y },
    () => []
  );
  for (const dc of districtChecks) {
    if (!Number.isFinite(dc.minX)) continue;
    const x0 = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(dc.minX / bucketW)));
    const x1 = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(dc.maxX / bucketW)));
    const y0 = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(dc.minY / bucketH)));
    const y1 = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(dc.maxY / bucketH)));
    for (let by = y0; by <= y1; by++) {
      const rowOff = by * BUCKET_X;
      for (let bx = x0; bx <= x1; bx++) {
        districtBuckets[rowOff + bx].push(dc);
      }
    }
  }

  const isInsideAnyDistrict = (sx: number, sy: number): boolean => {
    const bx = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(sx / bucketW)));
    const by = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(sy / bucketH)));
    const list = districtBuckets[by * BUCKET_X + bx];
    for (let i = 0; i < list.length; i++) {
      const dc = list[i];
      if (sx < dc.minX || sx > dc.maxX || sy < dc.minY || sy > dc.maxY) continue;
      for (let j = 0; j < dc.rings.length; j++) {
        const rb = dc.rings[j];
        if (sx >= rb.minX && sx <= rb.maxX && sy >= rb.minY && sy <= rb.maxY && isPointInRing(sx, sy, rb.ring)) {
          return true;
        }
      }
    }
    return false;
  };

  // 6. Grid terrain & urban demographics strictly masked to real land polygons & grounded in WorldPop 2020
  const wpQGrid = getWorldPopCellQ();
  const edgeOffsets = [
    [-0.33, 0], [0.33, 0], [0, -0.33], [0, 0.33],
    [-0.33, -0.33], [0.33, -0.33], [-0.33, 0.33], [0.33, 0.33],
  ];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const wx = (gx + 0.5) * cellSize;
      const wy = (gy + 0.5) * cellSize;
      const nx = gx / cols;
      const ny = gy / rows;

      let insideLandDistrict = isInsideAnyDistrict(wx, wy);
      if (!insideLandDistrict) {
        for (let k = 0; k < edgeOffsets.length; k++) {
          const [ox, oy] = edgeOffsets[k];
          if (isInsideAnyDistrict(wx + ox * cellSize, wy + oy * cellSize)) {
            insideLandDistrict = true;
            break;
          }
        }
      }

      let isWater = !insideLandDistrict;
      if (!isWater) {
        for (const wc of waterChecks) {
          if (wx >= wc.minX && wx <= wc.maxX && wy >= wc.minY && wy <= wc.maxY && isPointInRing(wx, wy, wc.ring)) {
            isWater = true;
            break;
          }
        }
      }
      if (!isWater) {
        for (const rc of riverChecks) {
          if (wx >= rc.minX && wx <= rc.maxX && wy >= rc.minY && wy <= rc.maxY && distToPolyline(wx, wy, rc.points) <= rc.threshold) {
            isWater = true;
            break;
          }
        }
      }

      const n = fbm2D(nx * 4.5, ny * 4.5, seed, 3);
      const terrain: TerrainType = isWater ? 'water' : 'land';
      const elevation = isWater ? 0.12 : 0.36 + n * 0.22;

      let zone: ZoneType = 'none';
      let population = 0;
      let jobs = 0;

      if (terrain === 'land') {
        const wpQ = wpQGrid[gy * cols + gx] ?? 0;
        const wpRatio = wpQ / 255;

        let bestScore = 0;
        let bestType: 'cbd' | 'res' | 'ind' = 'res';
        const localJitter = valueNoise2D(nx * 24, ny * 24, seed + 55);

        for (const c of worldCenters) {
          if (Math.abs(wx - c.wx) > c.radiusPx || Math.abs(wy - c.wy) > c.radiusPx) continue;
          const d = Math.hypot(wx - c.wx, wy - c.wy);
          if (d < c.radiusPx) {
            const score = (1 - d / c.radiusPx) * (0.78 + localJitter * 0.38);
            if (score > bestScore) {
              bestScore = score;
              bestType = c.type;
            }
          }
        }

        const wpScalar = Math.round(Math.max(60, Math.pow(wpRatio, 1.35) * 2450 + bestScore * 180));

        if (bestScore > 0.14 || wpRatio >= 0.26) {
          if (bestType === 'cbd' && bestScore > 0.35) {
            if (wpRatio < 0.32 || localJitter > 0.86) {
              zone = 'park';
              population = Math.max(45, Math.round(wpScalar * 0.65));
              jobs = Math.max(15, Math.round(wpScalar * 0.35));
            } else {
              zone = 'commercial';
              jobs = Math.max(60, Math.round(wpScalar * 0.72));
              population = Math.max(45, Math.round(wpScalar * 0.28));
            }
          } else if (bestType === 'ind' && bestScore > 0.25) {
            zone = 'industrial';
            jobs = Math.max(45, Math.round(wpScalar * 0.76));
            population = Math.max(45, Math.round(wpScalar * 0.24));
          } else {
            zone = localJitter > 0.85 && wpRatio > 0.42 ? 'commercial' : 'residential';
            if (zone === 'residential') {
              population = Math.max(45, Math.round(wpScalar * 0.82));
              jobs = Math.max(15, Math.round(wpScalar * 0.18));
            } else {
              jobs = Math.max(30, Math.round(wpScalar * 0.6));
              population = Math.max(45, Math.round(wpScalar * 0.4));
            }
          }
        } else {
          zone = localJitter > 0.68 || wpRatio > 0.18 ? 'residential' : 'none';
          population = Math.max(45, Math.round(wpScalar * 0.78));
          jobs = Math.max(15, Math.round(wpScalar * 0.22));
        }
      }

      cells.push({
        gx,
        gy,
        elevation,
        terrain,
        zone,
        population,
        jobs,
        landValue: zone === 'commercial' ? 1.5 : 1.0,
        roadCongestion: Math.min(1, (population + jobs) / 2800),
        coveredByMetro: false,
        lightSeed: hash2D(gx, gy, seed + 303),
      });
    }
  }

  registerCityCellsBaseline(cells);
  const roads: CityMap['roads'] = []; // Loaded asynchronously via OpenStreetMap Overpass
  const buildings = generateBuildingsFromCells(cols, rows, cellSize, cells, seed);

  const spawnConfig: SpawnConfig = spawn ?? {
    provinceId: 'prov_sh',
    provinceAdcode: '310000',
    provinceName: '上海市',
    cityId: 'city_sh',
    cityName: '上海市',
    districtId: 'd_hp',
    districtName: '黃浦區',
    lat: 31.232,
    lon: 121.475,
    wx: shCenterPt.x,
    wy: shCenterPt.y,
  };

  return {
    cols,
    rows,
    cellSize,
    width: w,
    height: h,
    seed,
    name: mapName,
    subtitle,
    startYear,
    mode,
    cells,
    districts,
    provinces,
    cities,
    roads,
    rivers,
    waterPolygons,
    hills,
    buildings,
    pois,
    geoBounds,
    spawnConfig,
  };
}

const SHANGHAI_BASE_COST_BY_ID = new Map<string, number>(
  SHANGHAI_DISTRICTS_WGS84.map((d) => [d.id, d.unlockCostWan > 0 ? d.unlockCostWan : 26000])
);

const NEIGHBOR_BASE_COST_BY_ID = new Map<string, number>(
  NEIGHBOR_DISTRICTS_WGS84.map((d) => [d.id, d.unlockCostWan > 0 ? d.unlockCostWan : 18000])
);

/**
 * Picks the highest-density urban core city/districts for a chosen spawn point across any loaded
 * province/city/district in China, resetting starter territory cleanly to that spawn region.
 */
export function applySpawnToMap(
  map: CityMap,
  spawnInput: Partial<SpawnConfig> & { provinceId: string }
): SpawnConfig {
  const prov =
    map.provinces?.find((p) => p.id === spawnInput.provinceId) ??
    map.provinces?.find((p) => p.id === 'prov_sh');

  // Reset all province / city / district unlock states and restore catalog costs
  for (const p of map.provinces ?? []) {
    p.unlocked = false;
  }
  for (const c of map.cities ?? []) {
    c.unlocked = false;
  }
  for (const d of map.districts) {
    d.isStarter = false;
    d.unlocked = false;
    if (d.unlockCostWan <= 0) {
      d.unlockCostWan =
        SHANGHAI_BASE_COST_BY_ID.get(d.id) ??
        NEIGHBOR_BASE_COST_BY_ID.get(d.id) ??
        18000;
    }
  }

  const targetProvId = prov?.id ?? 'prov_sh';
  if (prov) prov.unlocked = true;

  const provCities = (map.cities ?? []).filter((c) => c.provinceId === targetProvId);
  let chosenCity = spawnInput.cityId
    ? provCities.find((c) => c.id === spawnInput.cityId)
    : undefined;

  if (!chosenCity && provCities.length > 0) {
    if (targetProvId === 'prov_sh') {
      chosenCity = provCities.find((c) => c.id === 'city_sh') ?? provCities[0];
    } else {
      // Default to the most populous city in that province (provincial capital / primary metropolis)
      const popByCity = new Map<string, number>();
      for (const d of map.districts) {
        if (d.provinceId === targetProvId && d.cityId) {
          popByCity.set(d.cityId, (popByCity.get(d.cityId) ?? 0) + (d.realPopulation ?? 0));
        }
      }
      chosenCity = [...provCities].sort(
        (a, b) => (popByCity.get(b.id) ?? 0) - (popByCity.get(a.id) ?? 0)
      )[0];
    }
  }

  if (chosenCity) chosenCity.unlocked = true;

  const cityDistricts = chosenCity
    ? map.districts.filter((d) => d.cityId === chosenCity!.id)
    : map.districts.filter((d) => d.provinceId === targetProvId);

  let leadDist: DistrictInfo | undefined = spawnInput.districtId
    ? cityDistricts.find((d) => d.id === spawnInput.districtId)
    : undefined;

  const starterDistricts: DistrictInfo[] = [];
  if (chosenCity?.id === 'city_sh' && !spawnInput.districtId) {
    for (const d of cityDistricts) {
      if (map.startYear >= d.unlockYear) {
        starterDistricts.push(d);
      }
    }
    leadDist = cityDistricts.find((d) => d.id === 'd_hp') ?? starterDistricts[0];
  } else if (cityDistricts.length > 0) {
    if (!leadDist) {
      const refX = spawnInput.wx ?? chosenCity?.x ?? prov?.x ?? cityDistricts[0].x;
      const refY = spawnInput.wy ?? chosenCity?.y ?? prov?.y ?? cityDistricts[0].y;
      leadDist = [...cityDistricts].sort((a, b) => {
        const da = Math.hypot(a.x - refX, a.y - refY) / Math.max(120, Math.sqrt(a.realPopulation ?? 300000));
        const db = Math.hypot(b.x - refX, b.y - refY) / Math.max(120, Math.sqrt(b.realPopulation ?? 300000));
        return da - db;
      })[0];
    }
    if (leadDist) {
      starterDistricts.push(leadDist);
      // Include up to 2 contiguous same-city core districts so players immediately have urban space
      const sameCityAdj = (leadDist.adjacentDistrictIds ?? [])
        .map((adjId) => cityDistricts.find((d) => d.id === adjId))
        .filter((d): d is DistrictInfo => Boolean(d))
        .filter((d) => d.id !== leadDist!.id)
        .sort(
          (a, b) =>
            Math.hypot(a.x - leadDist!.x, a.y - leadDist!.y) -
            Math.hypot(b.x - leadDist!.x, b.y - leadDist!.y)
        );
      for (const adj of sameCityAdj.slice(0, 2)) {
        starterDistricts.push(adj);
      }
    }
  }

  for (const d of starterDistricts) {
    d.isStarter = true;
    d.unlocked = true;
    d.unlockCostWan = 0;
  }

  const anchorX = spawnInput.wx ?? leadDist?.x ?? chosenCity?.x ?? prov?.x ?? map.width * 0.5;
  const anchorY = spawnInput.wy ?? leadDist?.y ?? chosenCity?.y ?? prov?.y ?? map.height * 0.5;
  let lat = spawnInput.lat ?? chosenCity?.lat ?? prov?.lat ?? 31.232;
  let lon = spawnInput.lon ?? chosenCity?.lon ?? prov?.lon ?? 121.475;
  if (map.geoBounds && (leadDist || chosenCity)) {
    const ll = worldToLatLon(anchorX, anchorY, map.geoBounds, map.width, map.height);
    lat = ll.lat;
    lon = ll.lon;
  }

  const cityName = chosenCity?.name ?? prov?.name ?? '上海市';
  const shortCity = cityName.replace(/(市|特別行政區|自治州|地區)$/, '') || cityName;
  const finalSpawn: SpawnConfig = {
    provinceId: targetProvId,
    provinceAdcode: prov?.adcode,
    provinceName: prov?.name ?? '上海市',
    cityId: chosenCity?.id ?? 'city_sh',
    cityName,
    districtId: leadDist?.id,
    districtName: leadDist?.name,
    lat,
    lon,
    wx: anchorX,
    wy: anchorY,
  };

  map.spawnConfig = finalSpawn;
  map.name = `${shortCity}啟航 · 全國軌道都市圈`;
  map.subtitle = `${finalSpawn.provinceName} · ${cityName}${leadDist ? `（${leadDist.name}）` : ''} · 分級聯動解鎖`;
  return finalSpawn;
}

