import type { GeoPoint } from '../types/metro';
import { haversineDistanceMeters } from './geometry';

export interface NamingGenerationResult {
  candidates: string[];
  districtName?: string;
  nearbyContext?: string;
  resolvedFromOsm: boolean;
}

interface OsmCandidateItem {
  name: string;
  category: 'poi' | 'road' | 'area' | 'admin';
  distMeters: number;
}

interface CachedGeoPool {
  items: OsmCandidateItem[];
  districtName?: string;
  nearbyContext?: string;
  resolvedFromOsm: boolean;
  fetchedAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const geoPoolCache = new Map<string, CachedGeoPool>();
const inFlightCache = new Map<string, Promise<CachedGeoPool>>();

const GENERIC_BLACKLIST = new Set([
  '电梯',
  '扶梯',
  '楼梯',
  '出入口',
  '安全出口',
  '消防通道',
  '洗手间',
  '卫生间',
  '公共厕所',
  '厕所',
  '公厕',
  '停车场',
  '停车库',
  '地下车库',
  '地上停车场',
  '门卫',
  '保安室',
  '传达室',
  '垃圾站',
  '配电室',
  '变电站',
  '加油站',
  '充电站',
  '公交站',
  '地铁站',
  '车站',
  '便利店',
  '超市',
  '药店',
  '银行',
  '网点',
  '营业厅',
  '自动取款',
  '取款机',
  'atm',
  '快递柜',
  '物业',
  '管理处',
  '服务中心',
  '政府',
  '星巴克',
  '肯德基',
  '麦当劳',
  '瑞幸',
  '瑞幸咖啡',
  '喜茶',
  '全家',
  '罗森',
  '中国',
]);

const BARE_CITY_NAMES = new Set([
  '北京',
  '上海',
  '天津',
  '重庆',
  '沈阳',
  '哈尔滨',
  '长春',
  '大连',
  '广州',
  '深圳',
  '成都',
  '杭州',
  '南京',
  '武汉',
  '西安',
  '苏州',
  '郑州',
  '长沙',
  '青岛',
  '宁波',
  '无锡',
  '佛山',
  '东莞',
  '合肥',
  '昆明',
  '济南',
  '厦门',
  '福州',
]);

const CITY_PREFIX_RE =
  /^(?:北京|上海|天津|重庆|沈阳|哈尔滨|长春|大连|广州|深圳|成都|杭州|南京|武汉|西安|苏州|郑州|长沙|青岛|宁波|无锡|佛山|东莞|合肥|昆明|济南|厦门|福州)(?:市(?!政府|广场|公园|医院|大学|中学|小学|图书馆|博物馆|体育))?/;

const DISTRICT_PREFIX_RE =
  /^(?:[\u4e00-\u9fff]{2,3}(?:区|县|市))(?!政府|广场|公园|医院|大学|中学|小学|学院|中心|路|街|大道)/;

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function cacheKeyForPoint(pt: GeoPoint): string {
  return `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
}

/**
 * 规范化站名：去除末尾冗余"站"字并严格控制在 2~5 字（保留铁路客运枢纽标准后缀）
 */
export function normalizeStationName(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '');

  if (
    /(?:火车站|高铁站|动车站|[东南西北]站)$/.test(trimmed) ||
    /^(?:北京|上海|天津|重庆|广州|深圳|成都|杭州|南京|武汉|西安|沈阳|郑州|长沙|苏州)站$/.test(
      trimmed
    )
  ) {
    return trimmed.length <= 5 ? trimmed : trimmed.slice(0, 5);
  }
  const cleaned = trimmed.replace(/(?:地铁站|轻轨站|公交站|车站|站)$/g, '');
  if (cleaned.length <= 5) return cleaned;
  return cleaned.slice(0, 5);
}

function isValidMetroName(name: string): boolean {
  if (!name || name.length < 2 || name.length > 5) return false;
  if (!hasCjk(name)) return false;
  if (GENERIC_BLACKLIST.has(name.toLowerCase())) return false;
  if (BARE_CITY_NAMES.has(name) || BARE_CITY_NAMES.has(name.replace(/市$/, ''))) {
    return false;
  }
  if (/^[A-Za-z0-9-]+$/.test(name)) return false;
  if (/^\d+(?:号|号楼|号院|栋|单元|室|层|幢|座)/.test(name)) return false;
  if (/(?:教学楼|实验楼|办公楼|综合楼|宿舍楼|公寓楼|食堂|餐厅|门卫室|传达室|配电房|垃圾房)$/.test(name)) {
    return false;
  }
  if (/^(?:无名|未命名|未知|新建|第?[一二三四五六七八九十0-9]+出?口)$/.test(name)) {
    return false;
  }
  return true;
}

/**
 * 从路口/公交站牌中拆分出独立道路名（例如 "仓场路嘉罗公路" -> ["仓场路", "嘉罗公路"]）
 */
function extractRoadTokens(raw: string): string[] {
  const clean = raw.replace(/[（(][^）)]*[）)]/g, '').trim();
  const matches = clean.match(
    /[\u4e00-\u9fff0-9]{1,5}(?:快速路|高架路|环路|大街|大道|公路|胡同|弄|巷|街|路)/g
  );
  if (!matches) return [];
  return matches
    .map((m) => normalizeStationName(m))
    .filter((m) => isValidMetroName(m));
}

/**
 * 从原始 OSM 名称提炼 2~5 字地铁站名候选
 */
function refineOsmNames(
  raw: string,
  category: OsmCandidateItem['category']
): string[] {
  if (!raw || !hasCjk(raw)) return [];
  const base = raw
    .split(/[;；/、,，|]/)[0]
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim();

  if (!base || GENERIC_BLACKLIST.has(base.toLowerCase())) return [];

  const results: string[] = [];
  const push = (val: string) => {
    const n = normalizeStationName(val);
    if (isValidMetroName(n) && !results.includes(n)) {
      results.push(n);
    }
  };

  if (category === 'road') {
    const roads = extractRoadTokens(base);
    for (const r of roads) push(r);
    if (results.length === 0) push(base);
    return results;
  }

  // 街道办 / 社区 / 居委会 / 村委会 / 开发区提炼核心片区词根
  if (category === 'area') {
    const stripped = base.replace(
      /(?:街道办事处|街道|地区办事处|社区居委会|居委会|村委会|社区|高新技术产业开发区|经济技术开发区|新技术开发区|风景区|旅游区|开发区|高新区|镇|乡)$/g,
      ''
    );
    if (stripped.length >= 2 && stripped.length <= 5) {
      push(stripped);
      return results;
    }
    if (base.length >= 2 && base.length <= 5) {
      push(base);
    }
    return results;
  }

  // POI 名称：若原始名称本身已精炼（2~5字，如“深圳大学”“广州塔”“深圳北站”），直接保留不剥离城市前缀
  let shortPoi = base
    .replace(/(?:有限公司|股份有限公司|旗舰店|专卖店|大药房|分院|门诊部|总站|首末站|校区|分校|院区)$/g, '')
    .trim();

  if (shortPoi.length > 5) {
    shortPoi = shortPoi
      .replace(CITY_PREFIX_RE, '')
      .replace(DISTRICT_PREFIX_RE, '')
      .replace(/步行街$/g, '')
      .trim();
  }

  // 若看起来是双路名拼接（如公交站牌 "仓场路嘉罗公路"），拆分为独立道路名而非截断
  const roadSplit = extractRoadTokens(shortPoi);
  if (roadSplit.length >= 2) {
    for (const r of roadSplit) push(r);
    return results;
  }

  if (shortPoi.length > 5) {
    for (const r of roadSplit) push(r);

    // 尝试截取公园 / 广场 / 医院 / 大学 / 中学 / 小学 / 体育馆 / 博物馆 / 大桥等核心地标段
    const landmarkMatch = shortPoi.match(
      /[\u4e00-\u9fff]{2,4}(?:体育中心|会展中心|市民中心|植物园|动物园|纪念馆|图书馆|美术馆|博物馆|科技馆|大剧院|公园|广场|医院|大学|学院|中学|小学|大厦|中心|体育场|体育馆|剧院|大桥|码头|古镇|枢纽)/
    );
    if (landmarkMatch) {
      shortPoi = landmarkMatch[0];
    }
  }

  if (shortPoi.length >= 2 && shortPoi.length <= 5) {
    push(shortPoi);
  }

  return results;
}

function buildAdminDerivatives(districtName?: string, cityOrArea?: string): string[] {
  const out: string[] = [];
  const roots = [districtName, cityOrArea]
    .filter((v): v is string => Boolean(v && hasCjk(v)))
    .map((v) => v.replace(/(?:市辖区|自治区|自治州|街道|地区|新区|区|县|市)$/g, '').trim())
    .filter((stem) => stem.length >= 2 && stem.length <= 3);

  const suffixes = ['广场', '中心', '公园', '大街', '新城', '北', '南'];
  for (const stem of roots) {
    if (isValidMetroName(stem) && !out.includes(stem)) {
      out.push(stem);
    }
    for (const sfx of suffixes) {
      const combined = `${stem}${sfx}`;
      if (isValidMetroName(combined) && !out.includes(combined)) {
        out.push(combined);
      }
    }
  }
  return out;
}

interface NominatimResponse {
  error?: string;
  name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string | undefined>;
}

interface PhotonFeature {
  properties?: {
    name?: string;
    street?: string;
    locality?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
  };
  geometry?: {
    coordinates?: [number, number];
  };
}

interface PhotonResponse {
  features?: PhotonFeature[];
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4500,
  externalSignal?: AbortSignal
): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      globalThis.clearTimeout(timer);
      return null;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchOsmGeoPool(
  position: GeoPoint,
  signal?: AbortSignal
): Promise<CachedGeoPool> {
  const key = cacheKeyForPoint(position);
  const existing = geoPoolCache.get(key);
  if (existing && Date.now() - existing.fetchedAt < CACHE_TTL_MS) {
    return existing;
  }

  const pending = inFlightCache.get(key);
  if (pending) return pending;

  const task = (async (): Promise<CachedGeoPool> => {
    const lat = position.lat.toFixed(6);
    const lng = position.lng.toFixed(6);

    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=zh-CN,zh`;
    const photonUrl = `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=18&radius=2.5`;

    const [nomRes, firstPhotonRes] = await Promise.all([
      fetchJsonWithTimeout<NominatimResponse>(nominatimUrl, 5000, signal),
      fetchJsonWithTimeout<PhotonResponse>(photonUrl, 5000, signal),
    ]);

    let photonRes = firstPhotonRes;
    if (nomRes === null && photonRes === null && !signal?.aborted) {
      await new Promise((r) => globalThis.setTimeout(r, 350));
      photonRes = await fetchJsonWithTimeout<PhotonResponse>(
        `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=18&radius=4.0`,
        5000,
        signal
      );
    }

    const items: OsmCandidateItem[] = [];
    const seenNames = new Set<string>();

    const addItem = (
      rawName: string | undefined,
      category: OsmCandidateItem['category'],
      distMeters: number
    ) => {
      if (!rawName) return;
      const refined = refineOsmNames(rawName, category);
      for (const name of refined) {
        if (!seenNames.has(name)) {
          seenNames.add(name);
          items.push({ name, category, distMeters });
        }
      }
    };

    let districtName: string | undefined;
    let fallbackCityOrArea: string | undefined;

    if (nomRes && !nomRes.error) {
      const addr = nomRes.address ?? {};
      districtName =
        addr.city_district ||
        addr.district ||
        addr.county ||
        addr.borough ||
        addr.suburb ||
        addr.town ||
        addr.city;
      fallbackCityOrArea =
        addr.town || addr.village || addr.suburb || addr.city || addr.state;

      if (nomRes.name) {
        const isRoadType = nomRes.category === 'highway';
        addItem(nomRes.name, isRoadType ? 'road' : 'poi', 10);
      }

      addItem(addr.amenity || addr.leisure || addr.tourism || addr.shop, 'poi', 20);
      addItem(addr.road || addr.pedestrian, 'road', 30);
      addItem(addr.neighbourhood, 'area', 60);
      addItem(addr.quarter, 'area', 80);
      addItem(addr.village || addr.hamlet || addr.town, 'area', 120);
      addItem(addr.suburb, 'area', 160);
    }

    if (photonRes?.features && photonRes.features.length > 0) {
      for (const feat of photonRes.features) {
        const props = feat.properties;
        if (!props) continue;

        const coords = feat.geometry?.coordinates;
        const dist =
          coords && coords.length === 2
            ? haversineDistanceMeters(position, { lat: coords[1], lng: coords[0] })
            : 400;

        if (!districtName && props.district) {
          districtName = props.district;
        }
        if (
          !districtName &&
          props.city &&
          /区|县/.test(props.city)
        ) {
          districtName = props.city;
        }
        if (!fallbackCityOrArea) {
          fallbackCityOrArea = props.locality || props.district || props.city;
        }

        const key = props.osm_key;
        const val = props.osm_value ?? '';
        const isTransitStop = key === 'railway' || val === 'bus_stop';
        const isRoad = key === 'highway' && val !== 'bus_stop';
        const isGenericBuilding =
          key === 'building' &&
          val !== 'public' &&
          val !== 'civic' &&
          val !== 'train_station' &&
          val !== 'transportation' &&
          val !== 'stadium' &&
          val !== 'hospital' &&
          val !== 'museum';
        const isNoisyShopOrFood =
          key === 'shop' ||
          val === 'restaurant' ||
          val === 'cafe' ||
          val === 'fast_food' ||
          val === 'bank' ||
          val === 'atm' ||
          val === 'pharmacy' ||
          val === 'parking' ||
          val === 'bicycle_parking' ||
          val === 'toilets' ||
          val === 'clinic' ||
          val === 'dentist' ||
          val === 'hairdresser' ||
          val === 'fuel';
        const isPoi =
          isTransitStop ||
          key === 'leisure' ||
          (key === 'amenity' && !isNoisyShopOrFood) ||
          key === 'tourism';

        if (props.name && !isGenericBuilding && !isNoisyShopOrFood) {
          if (isTransitStop) {
            addItem(props.name, 'poi', dist);
            addItem(props.name, 'road', dist + 15);
          } else {
            addItem(props.name, isRoad ? 'road' : isPoi ? 'poi' : 'area', dist);
          }
        }
        if (props.street) {
          addItem(props.street, 'road', dist + 25);
        }
        if (props.locality) {
          addItem(props.locality, 'area', dist + 50);
        }
        if (props.district) {
          addItem(props.district, 'area', dist + 90);
        }
      }
    }

    // 若 Nominatim 主请求成功但近距信息偏少，补充查询 zoom=14 行政与乡镇层级（若主请求已超时则跳过，避免双倍等待）
    if (items.length < 3 && nomRes !== null) {
      const nomWideUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1&accept-language=zh-CN,zh`;
      const wideRes = await fetchJsonWithTimeout<NominatimResponse>(
        nomWideUrl,
        3000,
        signal
      );
      if (wideRes && !wideRes.error) {
        const addr = wideRes.address ?? {};
        districtName =
          districtName ||
          addr.city_district ||
          addr.district ||
          addr.county ||
          addr.town ||
          addr.city;
        fallbackCityOrArea =
          fallbackCityOrArea || addr.town || addr.village || addr.suburb || addr.city;

        addItem(addr.town || addr.village || addr.hamlet, 'area', 300);
        addItem(addr.suburb || addr.quarter, 'area', 400);
        addItem(addr.city_district || addr.district || addr.county, 'admin', 600);
      }
    }

    // 若查无足够具体路名/地标，基于真实所在行政区/乡镇词根生成合理候补（绝不套用固定城市）
    if (items.length < 6 && (districtName || fallbackCityOrArea)) {
      const adminDerivatives = buildAdminDerivatives(
        districtName,
        fallbackCityOrArea
      );
      for (let i = 0; i < adminDerivatives.length; i += 1) {
        const name = adminDerivatives[i];
        if (!seenNames.has(name)) {
          seenNames.add(name);
          items.push({ name, category: 'admin', distMeters: 900 + i * 50 });
        }
      }
    }

    items.sort((a, b) => a.distMeters - b.distMeters);

    const networkUnavailable = nomRes === null && photonRes === null;
    const nearbyContext =
      items.length > 0
        ? items
            .slice(0, 3)
            .map((it) => it.name)
            .join(' · ')
        : networkUnavailable
        ? '地理反查连接超时（已使用默认站名，可手动修改）'
        : undefined;

    const pool: CachedGeoPool = {
      items,
      districtName,
      nearbyContext,
      resolvedFromOsm: items.length > 0 || Boolean(districtName),
      fetchedAt: Date.now(),
    };

    if (pool.resolvedFromOsm) {
      geoPoolCache.set(key, pool);
    }

    return pool;
  })();

  inFlightCache.set(key, task);
  try {
    return await task;
  } finally {
    inFlightCache.delete(key);
  }
}

function selectCandidatesFromPool(
  pool: CachedGeoPool,
  options?: {
    existingNames?: string[];
    excludeNames?: string[];
    seed?: number;
  }
): NamingGenerationResult {
  const existingSet = new Set(options?.existingNames ?? []);
  const excludeSet = new Set(options?.excludeNames ?? []);
  const seed = options?.seed ?? 0;

  const candidates: string[] = [];
  const tryPush = (name: string, allowExisting = false): boolean => {
    if (!isValidMetroName(name)) return false;
    if (candidates.includes(name)) return false;
    if (excludeSet.has(name)) return false;
    if (!allowExisting && existingSet.has(name)) return false;
    candidates.push(name);
    return true;
  };

  const byCategory = (cats: OsmCandidateItem['category'][]): string[] => {
    const matched = pool.items
      .filter((it) => cats.includes(it.category))
      .map((it) => it.name);
    if (matched.length === 0) return [];
    const rotated: string[] = [];
    for (let i = 0; i < matched.length; i += 1) {
      rotated.push(matched[(i + seed) % matched.length]);
    }
    return rotated;
  };

  // 第一轮：尽量兼顾 地标/POI、道路、片区/村镇 三类，轮替选取
  const buckets = [
    byCategory(['poi']),
    byCategory(['road']),
    byCategory(['area', 'admin']),
  ];
  for (const bucket of buckets) {
    for (const name of bucket) {
      if (tryPush(name)) break;
    }
  }

  // 第二轮：从全部真实周边词条按 seed 轮替补足 3 个
  if (candidates.length < 3 && pool.items.length > 0) {
    for (let i = 0; i < pool.items.length; i += 1) {
      if (candidates.length >= 3) break;
      const item = pool.items[(i + seed) % pool.items.length];
      tryPush(item.name);
    }
  }

  // 第三轮：若仅剩与排除集合重叠的真实词条，放宽 exclude 限制但绝不捏造跨城市地名
  if (candidates.length < 3 && pool.items.length > 0) {
    for (let i = 0; i < pool.items.length; i += 1) {
      if (candidates.length >= 3) break;
      const name = pool.items[(i + seed) % pool.items.length].name;
      if (!candidates.includes(name) && !existingSet.has(name)) {
        candidates.push(name);
      }
    }
  }

  // 第四轮：若在海洋等完全无地理数据的区域（或离线），返回中性无城市归属占位候选
  if (candidates.length === 0) {
    const neutral = ['新建站点', '中心站点', '规划站点', '换乘站点', '枢纽站点'];
    for (let i = 0; i < neutral.length && candidates.length < 3; i += 1) {
      const n = neutral[(i + seed) % neutral.length];
      if (!candidates.includes(n)) candidates.push(n);
    }
  }

  return {
    candidates: candidates.slice(0, 3),
    districtName: pool.districtName,
    nearbyContext: pool.nearbyContext,
    resolvedFromOsm: pool.resolvedFromOsm,
  };
}

/**
 * 若当前坐标已命中本地缓存，同步立即返回下一组真实候选（用于顺滑「重新生成」）
 */
export function getCachedStationNameCandidates(
  position: GeoPoint,
  options?: {
    existingNames?: string[];
    excludeNames?: string[];
    seed?: number;
  }
): NamingGenerationResult | null {
  const cached = geoPoolCache.get(cacheKeyForPoint(position));
  if (!cached || Date.now() - cached.fetchedAt >= CACHE_TTL_MS) {
    return null;
  }
  return selectCandidatesFromPool(cached, options);
}

/**
 * 异步调用开源地图反向地理编码接口（Nominatim + Photon），为真实经纬度提炼 3 个 2~5 字候选站名
 */
export async function resolveLocalizedStationNames(
  position: GeoPoint,
  options?: {
    existingNames?: string[];
    excludeNames?: string[];
    seed?: number;
    signal?: AbortSignal;
  }
): Promise<NamingGenerationResult> {
  const pool = await fetchOsmGeoPool(position, options?.signal);
  return selectCandidatesFromPool(pool, options);
}
