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
import { decodeWorldPopQToDensityKm2, getWorldPopCellQ } from './worldpopBaseline';
import {
  SHANGHAI_DIANSHAN_LAKE_WGS84,
  SHANGHAI_DISHUI_LAKE_WGS84,
  SHANGHAI_DISTRICTS_WGS84,
  SHANGHAI_EXACT_WATER_POLYS_WGS84,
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
  QIANTANG_RIVER_WIDTHS_PX,
  TAIHU_LAKE_POLY_WGS84,
  YANGCHENG_LAKE_POLY_WGS84,
  YANGTZE_NORTH_BRANCH_WGS84,
  YANGTZE_NORTH_BRANCH_WIDTHS_PX,
  YANGTZE_RIVER_WGS84,
  YANGTZE_RIVER_WIDTHS_PX,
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
  if ((s.endsWith('公交站') || s.endsWith('招呼站') || s.endsWith('公車站')) && s.length > 4) {
    s = s.slice(0, -3);
  }
  return s;
}

const MINOR_COMMERCIAL_OR_NOISE_RE =
  /(?:有限公司|責任公司|集團|分公司|辦事處|門市部|專賣店|便利店|藥房|藥店|大藥房|牙科|診所|衛生室|衛生站|美容|美髮|理髮|餐飲|餐廳|小吃|奶茶|咖啡|旅館|賓館|招待所|網吧|網咖|棋牌室|停車場|洗車|維修|加油站|快遞|驛站|儲蓄所|營業廳|支行|物業|售樓處|售樓部|服務站|公廁|垃圾站|配電房|變電站)$/;

const SENTENCE_OR_UNIT_NOISE_RE = /(?:的|與|及|之一|第[一二三四五六七八九十\d]+期|\d+號樓|\d+單元|\d+號院)/;

const MAJOR_CIVIC_LANDMARK_RE =
  /(?:公園|植物園|動物園|大學|學院|中學|附中|一中|二中|三中|四中|五中|六中|七中|八中|九中|十中|醫院|醫學院|圖書館|博物館|美術館|紀念館|科技館|文化館|展覽館|大劇院|劇院|音樂廳|體育館|體育場|奧體|體育中心|會展中心|博覽中心|市民中心|藝術中心|文化中心|文化宮|少年宮|寺|廟|祠|觀|塔|門|宮|壇|陵|古鎮|古城|火車站|高鐵站|客運站|機場|碼頭|廣場)$/;

const UNIVERSITY_ABBR_MAP: Array<[RegExp, string]> = [
  [/北京大學第三(?:附屬)?醫院/, '北醫三院'],
  [/北京大學第一(?:附屬)?醫院/, '北大醫院'],
  [/北京大學人民醫院/, '人民醫院'],
  [/上海交通大學$/, '上海交大'],
  [/上海交通大學.*校區$/, '交大校區'],
  [/華東師範大學/, '華東師大'],
  [/北京師範大學/, '北師大'],
  [/華中師範大學/, '華中師大'],
  [/南京師範大學/, '南師大'],
  [/東北師範大學/, '東北師大'],
  [/陝西師範大學/, '陝師大'],
  [/華南師範大學/, '華南師大'],
  [/中國科學技術大學/, '中科大'],
  [/北京航空航天大學/, '北航'],
  [/南京航空航天大學/, '南航'],
  [/哈爾濱工業大學/, '哈工大'],
  [/西安電子科技大學/, '西電'],
  [/中國人民大學/, '人民大學'],
  [/北京理工大學/, '北理工'],
  [/華南理工大學/, '華南理工'],
  [/大連理工大學/, '大連理工'],
  [/電子科技大學/, '電子科大'],
  [/中國海洋大學/, '海洋大學'],
  [/同濟大學醫學院附屬/, ''],
];

function cjkLen(s: string): number {
  return (s.match(/[\u4e00-\u9fff]/g) || []).length;
}

function isPureCjk(s: string): boolean {
  return /^[\u4e00-\u9fff]+$/.test(s);
}

/**
 * Distills verbose institution, civic landmark, road, or neighborhood names into crisp
 * Mainland China metro station names (strictly 2–5 CJK chars preferred, max 6 CJK chars).
 * Returns null if the name is commercial clutter or >6 chars without a meaningful short form.
 */
function distillMetroStationName(
  raw: string,
  role: 'landmark' | 'road' | 'geography'
): string | null {
  let s = cleanPlaceLabel(raw);
  if (!s || s.length < 2 || isColdCodeName(s)) return null;

  // Strip trailing parentheticals like "（北院區）", "(新館)" when stem >= 2 chars
  s = s.replace(/(?:（[^）]*）|\([^)]*\))$/, '').trim();
  if (!s || s.length < 2) return null;

  if (MINOR_COMMERCIAL_OR_NOISE_RE.test(s) || SENTENCE_OR_UNIT_NOISE_RE.test(s)) {
    return null;
  }

  if (role === 'road') {
    s = s.replace(/(?:延伸段|延長段|連接線|輔路|高架快速路|高架橋|高架路|快速道路|快速路|支路)$/, (m, off) =>
      off >= 2 ? '' : m
    );
    if (s.length > 5) {
      s = s.replace(/(?:[一二三四五六七八九十]+|[0-9]+)段$/, '');
    }
    if (isPureCjk(s) && s.length > 6) {
      return null;
    }
    return s.length >= 2 ? s : null;
  }

  // Known exact abbreviations
  for (const [pat, repl] of UNIVERSITY_ABBR_MAP) {
    if (pat.test(s)) {
      if (repl) {
        s = repl;
      } else {
        s = s.replace(pat, '');
      }
      break;
    }
  }

  // Strip annex / campus / building-wing suffixes
  s = s.replace(
    /(?:[東西南北中]?校區|[東西南北中]?院區|分院|門診部|急診部|住院部|國際部|初中部|高中部|附小|主樓|綜合樓|教學樓|實驗樓|辦公樓|游泳館|網球館|羽毛球館|籃球場)$/,
    (m, off) => (off >= 2 ? '' : m)
  );

  // Strip "(大學/醫學院)附屬" prefix -> e.g. "復旦大學附屬中山醫院" -> "中山醫院", "上海交通大學醫學院附屬瑞金醫院" -> "瑞金醫院"
  s = s.replace(/^[\u4e00-\u9fff]{2,8}(?:大學|醫學院)(?:醫學院)?附屬(?=[\u4e00-\u9fff]{2,})/, '');
  // Numbered affiliated hospital e.g. "中山大學附屬第一醫院" / "浙江大學醫學院附屬第一醫院" -> "中山一院" / "浙大一院"
  s = s.replace(
    /^([\u4e00-\u9fff]{2,4})大學(?:醫學院)?附屬第([一二三四五六七八九十])醫院$/,
    (_, uni: string, num: string) => `${uni.slice(0, 2)}大${num}院`
  );
  // University-affiliated high schools e.g. "華師大附屬中學" -> "華師附中"
  s = s.replace(
    /^([\u4e00-\u9fff]{2,4})大學附屬(?:高級|初級|實驗)?中學$/,
    (_, uni: string) => `${uni.slice(0, 2)}附中`
  );

  // Olympic / Exhibition / Cultural Sports Centers
  if (/奧林匹克體育中心/.test(s)) {
    s = '奧體中心';
  } else if (/奧林匹克公園/.test(s) && s.length > 6) {
    s = '奧林匹克公園';
  } else if (/文化藝術中心/.test(s)) {
    s = '文化中心';
  } else if (/文化體育中心/.test(s)) {
    s = '文體中心';
  } else if (/市民活動中心|公共服務中心/.test(s)) {
    s = '市民中心';
  } else if (/國際會展中心/.test(s)) {
    const pre = s.replace(/國際會展中心$/, '');
    s = pre.length === 2 ? `${pre}會展` : '會展中心';
  } else if (/國際博覽中心/.test(s)) {
    s = '博覽中心';
  } else if (/會展中心$/.test(s) && s.length > 6) {
    s = '會展中心';
  } else if (/體育中心$/.test(s) && s.length > 6) {
    s = s.replace(/^[\u4e00-\u9fff]{2,3}(?:省|市|區|縣)/, '');
    if (s.length > 6) s = '體育中心';
  }

  // Numbered & Senior Middle Schools: e.g. "北京市第八中學" -> "北京八中", "深圳高級中學" -> "深圳中學"
  s = s.replace(
    /^([\u4e00-\u9fff]{2,3})(?:省|市|區|縣)?第([一二三四五六七八九十]+)(?:高級|初級|實驗)?中學$/,
    (_, loc: string, num: string) => `${loc.slice(0, 2)}${num}中`
  );
  s = s.replace(
    /^([\u4e00-\u9fff]{2,4})(?:高級中學|完全中學)$/,
    (_, stem: string) => `${stem.replace(/(?:省|市|區|縣)$/, '').slice(0, 2)}中學`
  );

  // Generic over-long specialized universities e.g. "北京理工大學" handled, "南京工業大學" -> "南京工大"
  if (s.length > 5) {
    s = s.replace(
      /^([\u4e00-\u9fff]{2})(師範|理工|科技|醫科|財經|政法|工業|農業|林業|中醫藥)大學$/,
      (_, loc: string, kind: string) => `${loc}${kind[0]}大`
    );
  }

  // Strip leading administrative/rank prefixes ("國立/市立/XX省/XX市/XX區") when verbose (> 5 chars)
  s = s.replace(/^(?:國立|市立|省立|區立|縣立)(?=[\u4e00-\u9fff]{3,})/, '');
  if (s.length > 5) {
    // First remove just the admin marker ("廣東省人民醫院" -> "省人民醫院" or "深圳市圖書館" -> "深圳圖書館")
    if (/^[\u4e00-\u9fff]{2,3}省人民醫院$/.test(s)) {
      s = '省人民醫院';
    } else {
      const dropAdminChar = s.replace(/^([\u4e00-\u9fff]{2,3})[省市區縣](?=[\u4e00-\u9fff]{3,})/, '$1');
      if (dropAdminChar.length <= 6) {
        s = dropAdminChar;
      } else {
        const dropFullPrefix = s.replace(/^[\u4e00-\u9fff]{2,4}(?:省|市|自治區|區|縣)(?=[\u4e00-\u9fff]{3,})/, '');
        if (dropFullPrefix.length >= 3) s = dropFullPrefix;
      }
    }
  }

  // Compact verbose modifiers if still > 6 CJK chars (e.g. "人民第一中心醫院" -> "第一醫院", "朝陽城市森林公園" -> "朝陽公園")
  if (isPureCjk(s) && s.length > 6) {
    s = s.replace(/(?:城市|生態|中央|綜合|現代|國際|中心)/g, '');
  }
  if (isPureCjk(s) && s.length > 6) {
    // Strip minor commercial suffixes on plazas/buildings only if prefix itself is meaningful (>=3)
    const strippedBuilding = s.replace(/(?:大廈|大樓|廣場|中心)$/, '');
    if (strippedBuilding.length >= 3 && strippedBuilding.length <= 5) {
      s = strippedBuilding;
    }
  }

  // Enforce strict Mainland metro character length (2..5 preferred, max 6 CJK chars)
  if (isPureCjk(s)) {
    if (s.length < 2 || s.length > 6) return null;
  } else {
    const cc = cjkLen(s);
    if (cc > 0 && cc > 6) return null;
    if (s.length < 2 || s.length > 14) return null;
  }

  if (MINOR_COMMERCIAL_OR_NOISE_RE.test(s) || SENTENCE_OR_UNIT_NOISE_RE.test(s)) {
    return null;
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

  if (isPureCjk(kwA) && isPureCjk(kwB)) {
    if (kwA.length + kwB.length <= 5) return `${kwA}${kwB}`;
    if (kwA.length + kwB.length <= 6) return `${kwA}${kwB}`;
    return `${kwA.slice(0, 2)}${kwB.slice(0, 2)}`;
  }
  const joined = `${kwA}·${kwB}`;
  return joined.length <= 12 ? joined : null;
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
    const kwHint = extractRoadKeyword(cleanHint);
    const shortHint = kwHint.length >= 2 && kwHint.length <= 3 ? kwHint : cleanHint.slice(0, 2);
    const combo =
      isPureCjk(base) && isPureCjk(shortHint) && base.length + shortHint.length <= 6
        ? `${base}${shortHint}`
        : `${base.slice(0, 3)}·${shortHint.slice(0, 2)}`;
    if (!used.has(combo) && cjkLen(combo) <= 6) return combo;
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
  isMajorCivic: boolean;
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
  isMajorCivic?: boolean;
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
    { distM: number; isMajorCivic: boolean; isBuilding: boolean; isBusStop: boolean; isMajorExitAnchor: boolean }
  >();
  const addLandmark = (
    rawName: string | undefined,
    distM: number,
    opts: { isMajorCivic?: boolean; isBuilding?: boolean; isBusStop?: boolean; isMajorExitAnchor?: boolean } = {}
  ) => {
    if (!rawName || distM > 600) return;
    const distilled = distillMetroStationName(rawName, 'landmark');
    if (!distilled) return;

    const inferredMajor =
      !opts.isBusStop &&
      Boolean(opts.isMajorCivic || MAJOR_CIVIC_LANDMARK_RE.test(distilled));

    const prev = landmarksMap.get(distilled);
    if (!prev || distM < prev.distM || (inferredMajor && !prev.isMajorCivic && distM <= prev.distM + 80)) {
      landmarksMap.set(distilled, {
        distM: prev ? Math.min(distM, prev.distM) : distM,
        isMajorCivic: Boolean(inferredMajor || prev?.isMajorCivic),
        isBuilding: Boolean(opts.isBuilding && !inferredMajor && (!prev || prev.isBuilding)),
        isBusStop: Boolean(opts.isBusStop && (!prev || prev.isBusStop)),
        isMajorExitAnchor: Boolean(
          opts.isMajorExitAnchor ||
            inferredMajor ||
            prev?.isMajorExitAnchor ||
            /(?:火車站|車站|機場|公園|大學|廣場|醫院)$/.test(distilled)
        ),
      });
    }
  };

  if (cachedGeo?.landmark) {
    addLandmark(cachedGeo.landmark, 32, { isMajorCivic: true, isMajorExitAnchor: true });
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
          addLandmark(p.name, actualDistM, { isMajorCivic: Boolean(p.isMajorCivic), isBuilding: true });
        }
      } else if (p.category === 'facility' || p.category === 'landmark') {
        addLandmark(p.name, actualDistM, { isMajorCivic: Boolean(p.isMajorCivic), isMajorExitAnchor: true });
      } else if (p.category === 'transit' && actualDistM <= 260) {
        addLandmark(p.name, actualDistM + 40, { isBusStop: true });
      }
    }
  }

  for (const op of getNearbyLocalOsmPlaces(map, wx, wy, r600px)) {
    const distM = op.dist * mPerPx;
    if (op.kind === 'facility' || op.kind === 'landmark') {
      addLandmark(op.name, distM, {
        isMajorCivic: op.kind === 'landmark' || MAJOR_CIVIC_LANDMARK_RE.test(op.name),
        isMajorExitAnchor: true,
      });
    } else if (op.kind === 'transit' && distM <= 240) {
      addLandmark(op.name, distM + 45, { isBusStop: true });
    }
  }

  for (const poi of map.pois) {
    const dist = Math.hypot(wx - poi.x, wy - poi.y);
    if (dist <= r600px) {
      const majorPoi =
        poi.kind === 'rail' ||
        poi.kind === 'airport' ||
        poi.kind === 'park' ||
        poi.kind === 'university' ||
        poi.kind === 'hospital' ||
        poi.kind === 'civic' ||
        poi.kind === 'museum' ||
        MAJOR_CIVIC_LANDMARK_RE.test(poi.name);
      addLandmark(poi.name, dist * mPerPx, {
        isMajorCivic: majorPoi,
        isMajorExitAnchor: majorPoi,
      });
    }
  }

  const gazetteer = getProjectedShanghaiPlaces(map);
  for (const gp of gazetteer) {
    const dist = Math.hypot(wx - gp.x, wy - gp.y);
    if (dist <= r600px && gp.kind === 'landmark') {
      addLandmark(gp.name, dist * mPerPx, { isMajorCivic: true, isMajorExitAnchor: true });
    }
  }

  // Prioritize verified major civic landmarks (parks, schools, hospitals, museums, stadiums, hubs, temples)
  // within 350m, preferring concise 2–5 char names
  const landmarks: LandmarkItem[] = Array.from(landmarksMap.entries())
    .map(([name, meta]) => ({
      name,
      distM: meta.distM,
      band: getDistanceBand(meta.distM),
      isMajorCivic: meta.isMajorCivic,
      isBuilding: meta.isBuilding,
      isBusStop: meta.isBusStop,
      isMajorExitAnchor: meta.isMajorExitAnchor,
    }))
    .sort((a, b) => {
      const aMaj350 = a.isMajorCivic && a.distM <= 350 ? 0 : 1;
      const bMaj350 = b.isMajorCivic && b.distM <= 350 ? 0 : 1;
      if (aMaj350 !== bMaj350) return aMaj350 - bMaj350;
      if (a.band !== b.band) return a.band - b.band;
      const aLenBonus = isPureCjk(a.name) && a.name.length <= 5 ? -15 : 0;
      const bLenBonus = isPureCjk(b.name) && b.name.length <= 5 ? -15 : 0;
      const aCost = a.distM + (a.isBusStop ? 95 : a.isBuilding ? 35 : 0) + aLenBonus;
      const bCost = b.distM + (b.isBusStop ? 95 : b.isBuilding ? 35 : 0) + bLenBonus;
      return aCost - bCost;
    });

  // 3. Micro-places, Bridges & Waterways within 600m
  const bridgesMap = new Map<string, number>();
  const addBridge = (raw: string | undefined, distM: number) => {
    if (!raw || distM > 600) return;
    const clean = distillMetroStationName(raw, 'geography');
    if (!clean) return;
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
    const clean = distillMetroStationName(raw, 'geography');
    if (!clean) return;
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
    const clean = distillMetroStationName(raw, 'geography');
    if (!clean) return;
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

  // 4. Single roads within 600m (distilled to <= 6 chars cleanly)
  const singleRoadMap = new Map<string, { distM: number; tierWeight: number; isAlley: boolean }>();
  if (cachedGeo?.road && isValidStreetName(cachedGeo.road) && !isHighwayCode(cachedGeo.road)) {
    const rc = distillMetroStationName(cachedGeo.road, 'road');
    if (rc) {
      singleRoadMap.set(rc, {
        distM: 20,
        tierWeight: 1.0,
        isAlley: /(?:巷|弄|胡同|里|條)$/.test(rc),
      });
    }
  }
  for (const nr of nearbyRoads) {
    if (nr.isCode || nr.isBridge) continue;
    const rc = distillMetroStationName(nr.name, 'road');
    if (!rc) continue;
    const prev = singleRoadMap.get(rc);
    if (!prev || nr.distM < prev.distM) {
      singleRoadMap.set(rc, {
        distM: nr.distM,
        tierWeight: nr.tierWeight,
        isAlley: nr.tierWeight <= 0.8 || /(?:巷|弄|胡同|里|支路)$/.test(rc),
      });
    }
  }
  for (const gp of gazetteer) {
    if (gp.kind !== 'road') continue;
    const distM = Math.hypot(wx - gp.x, wy - gp.y) * mPerPx;
    const rc = distillMetroStationName(gp.name, 'road');
    if (rc && distM <= 600 && !singleRoadMap.has(rc)) {
      singleRoadMap.set(rc, { distM, tierWeight: 0.9, isAlley: false });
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
      ? distillMetroStationName(cachedGeo.subdistrict, 'geography') ?? undefined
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
 * Generates 3 concise (2–5 chars, max 6 chars) Mainland-metro-style station name proposals:
 *   - Balances ~5:5 between Civic Landmarks (when a major park/school/hospital/museum/stadium/temple/hub
 *     lies within 350m) and Cross-Road Intersections / Traditional Settlements.
 *   - Strictly allocates 3 diverse proposal sources whenever available:
 *       1) Distilled Civic Landmark / Public Facility
 *       2) Cross-Road Intersection or Main Arterial
 *       3) Traditional Neighborhood / Old Settlement / Bridge / Waterway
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
    if (!cand.name || cand.name.length < 2 || isColdCodeName(cand.name)) return;
    if (isPureCjk(cand.name) && cand.name.length > 6) return;
    const base = stripStationSuffix(cand.name);
    const dedupeKey = `${cand.angle}_${base}`;
    if (seenBaseInPool.has(dedupeKey)) return;
    seenBaseInPool.add(dedupeKey);
    pool.push({
      ...cand,
      roots: extractStemTokens(cand.name),
    });
  };

  // Angle 1: Distilled Civic Landmarks, Public Facilities, Historic Temples & Hubs (boosted inside 350m)
  for (const lm of search.landmarks) {
    const typePenalty = lm.isMajorCivic ? -60 : lm.isBusStop ? 260 : lm.isBuilding ? 120 : 40;
    const label = lm.isMajorCivic ? '地標設施' : lm.isBuilding ? '近距建築' : lm.isBusStop ? '公車站' : '設施';
    pushCandidate({
      name: lm.name,
      sourceType: 'landmark',
      angle: 'landmark',
      label,
      band: lm.band,
      distM: lm.distM,
      isMajorCivic: lm.isMajorCivic,
      baseScore: lm.band * 1000 + lm.distM + typePenalty + (isPureCjk(lm.name) && lm.name.length <= 5 ? -15 : 0),
      allowDirExit: lm.isMajorExitAnchor && search.singleRoads.length > 0,
    });
  }

  // Angle 2: Cross-Road Intersections & Main Arterials
  for (const inter of search.intersections) {
    const band = getDistanceBand(inter.distM);
    pushCandidate({
      name: inter.name,
      sourceType: 'road',
      angle: 'road',
      label: '路口',
      band,
      distM: inter.distM,
      baseScore: band * 1000 + inter.score + 45,
      roadA: inter.roadA,
      roadB: inter.roadB,
      allowDirExit: false,
    });
  }

  for (const sr of search.singleRoads) {
    const effective = sr.distM / sr.tierWeight + (sr.isAlley && sr.band === 0 ? 110 : 195);
    pushCandidate({
      name: sr.name,
      sourceType: 'road',
      angle: 'road',
      label: sr.tierWeight >= 0.95 ? '主幹道' : sr.isAlley && sr.band === 0 ? '巷弄' : '路名',
      band: sr.band,
      distM: sr.distM,
      baseScore: sr.band * 1000 + effective,
      allowDirExit: sr.tierWeight >= 0.9 && search.microPlaces.length > 0,
    });
  }

  // Angle 3: Traditional Settlements, Old Place Names, Bridges & Waterways
  for (const br of search.bridges) {
    pushCandidate({
      name: br.name,
      sourceType: 'geography',
      angle: 'geography',
      label: '橋梁',
      band: br.band,
      distM: br.distM,
      baseScore: br.band * 1000 + br.distM + 20,
      allowDirExit: false,
    });
  }
  for (const mp of search.microPlaces) {
    pushCandidate({
      name: mp.name,
      sourceType: 'settlement',
      angle: 'geography',
      label: '片區',
      band: mp.band,
      distM: mp.distM,
      baseScore: mp.band * 1000 + mp.distM + 35,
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
      baseScore: ww.band * 1000 + ww.distM + 60,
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
        nearbySimilar: col.nearbySimilarPenalty > 200,
        finalScore: item.baseScore + col.nearbySimilarPenalty,
      };
    })
    .filter((item) => !item.blocked)
    .sort((a, b) => a.finalScore - b.finalScore);

  const pickBestForAngle = (
    angle: CandidateAngle,
    pickedNames: Set<string>,
    pickedRoots: Set<string>,
    avoidRootOverlap: boolean
  ) => {
    for (const c of evaluated) {
      if (c.angle !== angle || pickedNames.has(c.name)) continue;
      if (avoidRootOverlap && !c.roadA && !c.roadB && c.roots.some((r) => pickedRoots.has(r))) {
        continue;
      }
      return c;
    }
    return null;
  };

  const pickedNames = new Set<string>();
  const pickedRoots = new Set<string>();
  const markPicked = (c: (typeof evaluated)[number]) => {
    pickedNames.add(c.name);
    for (const r of c.roots) pickedRoots.add(r);
  };

  // Pick top non-colliding representative from each of the 3 distinct sources
  const bestLandmark = pickBestForAngle('landmark', pickedNames, pickedRoots, false);
  if (bestLandmark) markPicked(bestLandmark);
  const bestRoad = pickBestForAngle('road', pickedNames, pickedRoots, true) ?? pickBestForAngle('road', pickedNames, pickedRoots, false);
  if (bestRoad) markPicked(bestRoad);
  const bestGeo = pickBestForAngle('geography', pickedNames, pickedRoots, true) ?? pickBestForAngle('geography', pickedNames, pickedRoots, false);
  if (bestGeo) markPicked(bestGeo);

  // Determine whether a clean Major Civic Landmark exists within 350m (drives ~5:5 landmark vs road/settlement split)
  const hasMajorLandmarkWithin350m = Boolean(
    bestLandmark && bestLandmark.isMajorCivic && bestLandmark.distM <= 350 && !bestLandmark.nearbySimilar
  );

  // Order proposals so proposals[0] (default station name) selects the Major Civic Landmark when within 350m,
  // or falls back to Cross-Road / Settlement when no major civic landmark is within 350m,
  // while keeping the 3 sources strictly diversified across the 3 chips!
  const orderedRaw: Array<(typeof evaluated)[number]> = [];
  if (hasMajorLandmarkWithin350m) {
    if (bestLandmark) orderedRaw.push(bestLandmark);
    if (bestRoad) orderedRaw.push(bestRoad);
    if (bestGeo) orderedRaw.push(bestGeo);
  } else {
    const primaryNonLandmark =
      bestGeo && (!bestRoad || bestGeo.finalScore < bestRoad.finalScore) ? bestGeo : bestRoad;
    if (primaryNonLandmark) orderedRaw.push(primaryNonLandmark);
    if (bestLandmark) orderedRaw.push(bestLandmark);
    if (primaryNonLandmark === bestRoad && bestGeo) orderedRaw.push(bestGeo);
    else if (primaryNonLandmark === bestGeo && bestRoad) orderedRaw.push(bestRoad);
  }

  const proposals: StationNameProposal[] = orderedRaw.map((c) => ({
    name: c.name,
    sourceType: c.sourceType,
    label: c.label,
  }));

  // Backfill if one of the 3 sources had no valid features within 600m
  if (proposals.length < 3) {
    for (const cand of evaluated) {
      if (proposals.length >= 3) break;
      if (pickedNames.has(cand.name)) continue;
      if (!cand.roadA && !cand.roadB && cand.roots.some((r) => pickedRoots.has(r))) continue;
      markPicked(cand);
      proposals.push({ name: cand.name, sourceType: cand.sourceType, label: cand.label });
    }
    for (const cand of evaluated) {
      if (proposals.length >= 3) break;
      if (pickedNames.has(cand.name)) continue;
      markPicked(cand);
      proposals.push({ name: cand.name, sourceType: cand.sourceType, label: cand.label });
    }
  }

  if (proposals.length < 3) {
    const usedNames = new Set(existingStations.map((s) => s.name.trim()));
    if (search.subdistrict && !pickedNames.has(search.subdistrict) && !usedNames.has(search.subdistrict)) {
      proposals.push({ name: search.subdistrict, sourceType: 'settlement', label: '片區' });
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

function isPointInRiverPath(
  px: number,
  py: number,
  pts: { x: number; y: number }[],
  defaultWidth: number,
  widths?: number[],
  widthScale = 1.05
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
    const halfW = (w1 + (w2 - w1) * t) * 0.5 * widthScale;
    const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    if (d <= halfW) return true;
  }
  return false;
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


export interface BuildingWaterEnv {
  rivers?: RiverPath[];
  waterPolygons?: { points: { x: number; y: number }[]; holes?: { x: number; y: number }[][] }[];
  districts?: DistrictInfo[];
}

interface RingWithBBox {
  ring: { x: number; y: number }[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface WaterPolyBox extends RingWithBBox {
  holes: RingWithBBox[];
}

function buildRingsWithBBox(rings: { x: number; y: number }[][]): RingWithBBox[] {
  const out: RingWithBBox[] = [];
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
    out.push({ ring, minX, maxX, minY, maxY });
  }
  return out;
}

export function generateBuildingsFromCells(
  _cols: number,
  _rows: number,
  cellSize: number,
  cells: CityCell[],
  seed: number,
  _centers: { x: number; y: number; radius: number; type: 'cbd' | 'res' | 'ind' }[] = [],
  waterEnv?: BuildingWaterEnv
): BuildingModel[] {
  const buildings: BuildingModel[] = [];
  let bIdx = 0;

  const waterBoxes: WaterPolyBox[] = (waterEnv?.waterPolygons ?? [])
    .map((w) => {
      const outer = buildRingsWithBBox([w.points])[0];
      if (!outer) return null;
      return {
        ...outer,
        holes: w.holes && w.holes.length > 0 ? buildRingsWithBBox(w.holes) : [],
      };
    })
    .filter((w): w is WaterPolyBox => w !== null);

  const riverBoxes = (waterEnv?.rivers ?? [])
    .filter((rv) => !rv.skipPolylineWaterCheck && rv.points.length >= 2)
    .map((rv) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of rv.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const maxW = rv.widths && rv.widths.length > 0 ? Math.max(rv.width, ...rv.widths) : rv.width;
      const pad = maxW * 0.5 + 1.5;
      return {
        pts: rv.points,
        width: rv.width,
        widths: rv.widths,
        minX: minX - pad,
        maxX: maxX + pad,
        minY: minY - pad,
        maxY: maxY + pad,
      };
    });

  const districtBoxes = (waterEnv?.districts ?? []).map((d) => {
    const rawRings = d.polygons ?? (d.polygon ? [d.polygon] : []);
    const rings = buildRingsWithBBox(rawRings);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of rings) {
      if (r.minX < minX) minX = r.minX;
      if (r.maxX > maxX) maxX = r.maxX;
      if (r.minY < minY) minY = r.minY;
      if (r.maxY > maxY) maxY = r.maxY;
    }
    return { rings, minX, maxX, minY, maxY };
  });

  const isPointClearOfWater = (px: number, py: number, waterfrontPad = 0.85): boolean => {
    // Must lie on land inside at least one district polygon when districts are available
    if (districtBoxes.length > 0) {
      let insideLand = false;
      for (const db of districtBoxes) {
        if (px < db.minX || px > db.maxX || py < db.minY || py > db.maxY) continue;
        for (const rb of db.rings) {
          if (px < rb.minX || px > rb.maxX || py < rb.minY || py > rb.maxY) continue;
          if (isPointInRing(px, py, rb.ring)) {
            insideLand = true;
            break;
          }
        }
        if (insideLand) break;
      }
      if (!insideLand) return false;
    }

    for (const wb of waterBoxes) {
      if (
        px < wb.minX - waterfrontPad ||
        px > wb.maxX + waterfrontPad ||
        py < wb.minY - waterfrontPad ||
        py > wb.maxY + waterfrontPad
      ) {
        continue;
      }
      const checkPt = (cx: number, cy: number): boolean =>
        isPointInRing(cx, cy, wb.ring) &&
        !wb.holes.some(
          (h) =>
            cx >= h.minX && cx <= h.maxX && cy >= h.minY && cy <= h.maxY && isPointInRing(cx, cy, h.ring)
        );
      if (
        checkPt(px, py) ||
        checkPt(px - waterfrontPad, py) ||
        checkPt(px + waterfrontPad, py) ||
        checkPt(px, py - waterfrontPad) ||
        checkPt(px, py + waterfrontPad)
      ) {
        return false;
      }
    }

    for (const rv of riverBoxes) {
      if (px < rv.minX || px > rv.maxX || py < rv.minY || py > rv.maxY) continue;
      if (isPointInRiverPath(px, py, rv.pts, rv.width, rv.widths, 1.08)) {
        return false;
      }
    }

    return true;
  };

  const hashBuilding = (ix: number, iy: number, s: number): number => {
    let h =
      Math.imul(ix | 0, 374761393) ^
      Math.imul(iy | 0, 668265263) ^
      Math.imul(s | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  // Pick dense urban cells first so megaregion rendering remains crisp across all districts
  const denseCells = cells
    .filter((c) => c.terrain === 'land' && c.zone !== 'park' && c.population + c.jobs >= 280)
    .sort((a, b) => b.population + b.jobs - (a.population + a.jobs));

  const MAX_BUILDINGS = 8500;

  for (const cell of denseCells) {
    if (buildings.length >= MAX_BUILDINGS) break;
    const density = cell.population + cell.jobs;
    const isCommercial = cell.zone === 'commercial' || cell.zone === 'hub' || cell.zone === 'civic';
    const isIndustrial = cell.zone === 'industrial';

    // Generate authentic urban street-block density (multiple smaller real-scale footprints per 3.1km cell)
    const count = isCommercial
      ? density > 2200
        ? 9
        : density > 1400
        ? 7
        : 5
      : isIndustrial
      ? density > 1300
        ? 4
        : 3
      : density > 2000
      ? 7
      : density > 1100
      ? 5
      : 3;

    const baseX = cell.gx * cellSize;
    const baseY = cell.gy * cellSize;
    // Cohesive district-block orientation (gentle variation per neighborhood)
    const streetAngle = (hashBuilding(cell.gx >> 1, cell.gy >> 1, seed + 17) - 0.5) * 0.42;

    const colsSub = count >= 7 ? 3 : 2;
    const rowsSub = Math.ceil(count / colsSub);
    const slotW = (cellSize - 4) / colsSub;
    const slotH = (cellSize - 4) / rowsSub;

    for (let k = 0; k < count; k++) {
      if (buildings.length >= MAX_BUILDINGS) break;
      const r1 = hashBuilding(cell.gx * 7 + k * 3, cell.gy * 11 + k, seed + 41);
      const r2 = hashBuilding(cell.gx * 13 + k, cell.gy * 5 + k * 7, seed + 73);
      const r3 = hashBuilding(cell.gx + k * 3, cell.gy + k * 5, seed + 109);
      const r4 = hashBuilding(cell.gx * 17 + k, cell.gy * 19 + k, seed + 151);

      if (count <= 3 && density < 680 && r1 < 0.28) continue;

      let kind: BuildingModel['kind'] = 'res';
      // Realistic meter proportions at ~49.5m/px:
      // res slab: ~55-115m x 30-60m (1.1-2.3px x 0.6-1.2px)
      let w = 1.15 + r1 * 1.15;
      let d = 0.65 + r2 * 0.6;
      let h = 12 + (density / 2600) * 18 + r3 * 12;
      let angle = streetAngle + (r4 > 0.62 ? Math.PI * 0.5 : 0);

      if (cell.zone === 'commercial' || cell.zone === 'hub') {
        const towerScore = r3 * 0.45 + r4 * 0.55;
        const isTower =
          (cell.zone === 'hub' && towerScore > 0.54) ||
          (density > 900 && towerScore > 0.62) ||
          (density > 580 && r4 > 0.84);
        kind = isTower ? 'landmark' : r3 > 0.25 ? 'cbd' : 'res';
        if (kind === 'landmark') {
          w = 1.45 + r1 * 0.85;
          d = 1.35 + r2 * 0.75;
          h = 74 + r4 * 48;
        } else if (kind === 'cbd') {
          w = 1.15 + r1 * 0.95;
          d = 0.95 + r2 * 0.85;
          h = 30 + (density / 2600) * 44 + r3 * 18;
        } else {
          w = 1.1 + r1 * 0.85;
          d = 0.75 + r2 * 0.65;
          h = 16 + r3 * 16;
        }
      } else if (cell.zone === 'civic') {
        kind = r3 > 0.6 ? 'cbd' : 'res';
        w = 1.4 + r1 * 0.9;
        d = 1.0 + r2 * 0.7;
        h = 18 + r3 * 22;
      } else if (isIndustrial) {
        kind = 'ind';
        w = 1.9 + r1 * 1.7;
        d = 1.3 + r2 * 1.1;
        h = 6 + r3 * 7;
        angle = streetAngle;
      }

      const sx = k % colsSub;
      const sy = Math.floor(k / colsSub);
      const cx = baseX + 2 + sx * slotW + slotW * (0.28 + r1 * 0.44);
      const cy = baseY + 2 + sy * slotH + slotH * (0.28 + r2 * 0.44);
      const bx = Number((cx - w * 0.5).toFixed(2));
      const by = Number((cy - d * 0.5).toFixed(2));

      // Strict river, lake, and coastline setback check (center + footprint extent)
      const hw = w * 0.55;
      const hd = d * 0.55;
      if (
        !isPointClearOfWater(cx, cy, 0.95) ||
        !isPointClearOfWater(cx - hw, cy - hd, 0.6) ||
        !isPointClearOfWater(cx + hw, cy + hd, 0.6)
      ) {
        continue;
      }

      buildings.push({
        id: `bld_${bIdx++}`,
        x: bx,
        y: by,
        w: Number(w.toFixed(2)),
        d: Number(d.toFixed(2)),
        h: Math.round(h),
        angle: Number(angle.toFixed(3)),
        kind,
        lit: Number((0.32 + r4 * 0.68).toFixed(2)),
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
  const yangtzeNorthPoints = YANGTZE_NORTH_BRANCH_WGS84.map(([la, lo]) => toWorld(la, lo));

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
      skipPolylineWaterCheck: SHANGHAI_EXACT_WATER_POLYS_WGS84.some((w) => w.id.startsWith('river_suzhou')),
      points: suzhouPoints,
    },
    {
      id: 'rv_qt',
      name: '錢塘江',
      width: 28,
      widths: QIANTANG_RIVER_WIDTHS_PX,
      points: qiantangPoints,
    },
    {
      id: 'rv_cj',
      name: '長江',
      width: 48,
      widths: YANGTZE_RIVER_WIDTHS_PX,
      points: yangtzePoints,
    },
    {
      id: 'rv_cj_north',
      name: '長江北支',
      width: 36,
      widths: YANGTZE_NORTH_BRANCH_WIDTHS_PX,
      points: yangtzeNorthPoints,
    },
  ];

  // 3. Exact inland water bodies (sub-meter Shanghai Huangpu/Suzhou/Dianshan/Dishui with island holes + regional lakes)
  const shanghaiWaterPolygons =
    SHANGHAI_EXACT_WATER_POLYS_WGS84.length > 0
      ? SHANGHAI_EXACT_WATER_POLYS_WGS84.map((w) => ({
          id: w.id,
          name: w.name,
          points: w.points.map(([la, lo]) => toWorld(la, lo)),
          ...(w.holes && w.holes.length > 0
            ? { holes: w.holes.map((h) => h.map(([la, lo]) => toWorld(la, lo))) }
            : {}),
        }))
      : [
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
        ];

  const waterPolygons: NonNullable<CityMap['waterPolygons']> = [
    ...shanghaiWaterPolygons,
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
    holes: (lake.holes ?? []).filter((h) => h.length >= 3).map(computeRingBbox),
  }));

  const riverChecks = rivers
    .filter((rv) => !rv.skipPolylineWaterCheck)
    .map((rv) => {
      const bb = computeRingBbox(rv.points);
      const maxW = rv.widths && rv.widths.length > 0 ? Math.max(rv.width, ...rv.widths) : rv.width;
      const pad = maxW * 0.6;
      return {
        points: rv.points,
        width: rv.width,
        widths: rv.widths,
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
            const inHole = wc.holes.some(
              (h) => wx >= h.minX && wx <= h.maxX && wy >= h.minY && wy <= h.maxY && isPointInRing(wx, wy, h.ring)
            );
            if (!inHole) {
              isWater = true;
              break;
            }
          }
        }
      }
      if (!isWater) {
        for (const rc of riverChecks) {
          if (
            wx >= rc.minX &&
            wx <= rc.maxX &&
            wy >= rc.minY &&
            wy <= rc.maxY &&
            isPointInRiverPath(wx, wy, rc.points, rc.width, rc.widths, 1.05)
          ) {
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
      let densityPerSqKm = 0;

      if (terrain === 'land') {
        const wpQ = wpQGrid[gy * cols + gx] ?? 0;
        const wpRatio = wpQ / 255;
        densityPerSqKm = Math.round(decodeWorldPopQToDensityKm2(wpQ));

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

        // Check proximity to regional civic/hub/park POIs so land-use reflects hospitals, campuses, rail hubs, and parks
        let nearestPoiKind: CityPoi['kind'] | null = null;
        let nearestPoiDist = Infinity;
        for (const p of pois) {
          const d = Math.hypot(wx - p.x, wy - p.y);
          if (d < cellSize * 1.1 && d < nearestPoiDist) {
            nearestPoiDist = d;
            nearestPoiKind = p.kind;
          }
        }

        const wpScalar = Math.round(Math.max(60, Math.pow(wpRatio, 1.35) * 2450 + bestScore * 180));

        if (nearestPoiKind === 'rail' || nearestPoiKind === 'airport') {
          zone = 'hub';
          jobs = Math.max(85, Math.round(wpScalar * 0.72));
          population = Math.max(45, Math.round(wpScalar * 0.36));
        } else if (nearestPoiKind === 'university' || nearestPoiKind === 'hospital') {
          zone = 'civic';
          jobs = Math.max(75, Math.round(wpScalar * 0.65));
          population = Math.max(55, Math.round(wpScalar * 0.45));
        } else if (nearestPoiKind === 'park') {
          zone = 'park';
          population = Math.max(45, Math.round(wpScalar * 0.48));
          jobs = Math.max(25, Math.round(wpScalar * 0.32));
        } else if (bestScore > 0.14 || wpRatio >= 0.26) {
          if (bestType === 'cbd' && bestScore > 0.35) {
            if (wpRatio < 0.32 || localJitter > 0.88) {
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
          } else if (localJitter > 0.90 && wpRatio > 0.35) {
            zone = 'civic';
            jobs = Math.max(45, Math.round(wpScalar * 0.56));
            population = Math.max(45, Math.round(wpScalar * 0.44));
          } else {
            zone = localJitter > 0.84 && wpRatio > 0.42 ? 'commercial' : 'residential';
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
        landValue: zone === 'commercial' || zone === 'hub' ? 1.5 : zone === 'civic' ? 1.3 : 1.0,
        roadCongestion: Math.min(1, (population + jobs) / 2800),
        coveredByMetro: false,
        coverageRatio: 0,
        densityPerSqKm,
        lightSeed: hash2D(gx, gy, seed + 303),
      });
    }
  }

  registerCityCellsBaseline(cells);
  const roads: CityMap['roads'] = []; // Loaded asynchronously via OpenStreetMap Overpass
  const buildings = generateBuildingsFromCells(cols, rows, cellSize, cells, seed, [], {
    rivers,
    waterPolygons,
    districts,
  });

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

export function recomputeCoastalCellsPrecision(map: CityMap): boolean {
  const { cols, rows, cellSize, width: w, height: h, districts, waterPolygons = [], rivers } = map;
  if (cols <= 0 || rows <= 0 || districts.length === 0) return false;

  const computeRingBbox = (ring: { x: number; y: number }[]) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { ring, minX, maxX, minY, maxY };
  };

  const landChecks = districts.map((d) => {
    const rings = (d.polygons ?? (d.polygon ? [d.polygon] : [])).filter((r) => r.length >= 3).map(computeRingBbox);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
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
    holes: (lake.holes ?? []).filter((hr) => hr.length >= 3).map(computeRingBbox),
  }));

  const riverChecks = rivers
    .filter((rv) => !rv.skipPolylineWaterCheck && rv.points.length >= 2)
    .map((rv) => {
      const bb = computeRingBbox(rv.points);
      const maxW = rv.widths && rv.widths.length > 0 ? Math.max(rv.width, ...rv.widths) : rv.width;
      const pad = maxW * 0.6;
      return {
        points: rv.points,
        width: rv.width,
        widths: rv.widths,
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
  const buckets: Array<typeof landChecks> = Array.from({ length: BUCKET_X * BUCKET_Y }, () => []);
  for (const dc of landChecks) {
    if (!Number.isFinite(dc.minX)) continue;
    const x0 = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(dc.minX / bucketW)));
    const x1 = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(dc.maxX / bucketW)));
    const y0 = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(dc.minY / bucketH)));
    const y1 = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(dc.maxY / bucketH)));
    for (let by = y0; by <= y1; by++) {
      for (let bx = x0; bx <= x1; bx++) buckets[by * BUCKET_X + bx].push(dc);
    }
  }

  const isInsideDistrict = (sx: number, sy: number): boolean => {
    const bx = Math.max(0, Math.min(BUCKET_X - 1, Math.floor(sx / bucketW)));
    const by = Math.max(0, Math.min(BUCKET_Y - 1, Math.floor(sy / bucketH)));
    const list = buckets[by * BUCKET_X + bx];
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

  const wpQGrid = getWorldPopCellQ();
  const edgeOffsets = [
    [-0.33, 0], [0.33, 0], [0, -0.33], [0, 0.33],
    [-0.33, -0.33], [0.33, -0.33], [-0.33, 0.33], [0.33, 0.33],
  ];

  let flipped = 0;
  for (let i = 0; i < map.cells.length; i++) {
    const cell = map.cells[i];
    const wx = (cell.gx + 0.5) * cellSize;
    const wy = (cell.gy + 0.5) * cellSize;

    let insideLand = isInsideDistrict(wx, wy);
    if (!insideLand) {
      for (let k = 0; k < edgeOffsets.length; k++) {
        if (isInsideDistrict(wx + edgeOffsets[k][0] * cellSize, wy + edgeOffsets[k][1] * cellSize)) {
          insideLand = true;
          break;
        }
      }
    }

    let isWater = !insideLand;
    if (!isWater) {
      for (const wc of waterChecks) {
        if (wx >= wc.minX && wx <= wc.maxX && wy >= wc.minY && wy <= wc.maxY && isPointInRing(wx, wy, wc.ring)) {
          const inHole = wc.holes.some(
            (hr) => wx >= hr.minX && wx <= hr.maxX && wy >= hr.minY && wy <= hr.maxY && isPointInRing(wx, wy, hr.ring)
          );
          if (!inHole) {
            isWater = true;
            break;
          }
        }
      }
    }
    if (!isWater) {
      for (const rc of riverChecks) {
        if (
          wx >= rc.minX && wx <= rc.maxX && wy >= rc.minY && wy <= rc.maxY &&
          isPointInRiverPath(wx, wy, rc.points, rc.width, rc.widths, 1.05)
        ) {
          isWater = true;
          break;
        }
      }
    }

    const nextTerrain: TerrainType = isWater ? 'water' : 'land';
    if (cell.terrain !== nextTerrain) {
      cell.terrain = nextTerrain;
      flipped++;
      if (isWater) {
        cell.elevation = 0.12;
        cell.zone = 'none';
        cell.population = 0;
        cell.jobs = 0;
        cell.densityPerSqKm = 0;
      } else {
        const wpQ = wpQGrid[cell.gy * cols + cell.gx] ?? 0;
        const wpRatio = wpQ / 255;
        cell.elevation = 0.42;
        cell.zone = wpRatio > 0.25 ? 'residential' : 'none';
        cell.densityPerSqKm = Math.round(decodeWorldPopQToDensityKm2(wpQ));
        const scalar = Math.round(Math.max(45, Math.pow(wpRatio, 1.35) * 2100));
        cell.population = Math.max(40, Math.round(scalar * 0.78));
        cell.jobs = Math.max(15, Math.round(scalar * 0.22));
      }
    }
  }

  registerCityCellsBaseline(map.cells);
  map.buildings = generateBuildingsFromCells(cols, rows, cellSize, map.cells, map.seed, [], {
    rivers,
    waterPolygons,
    districts,
  });
  return flipped > 0;
}


