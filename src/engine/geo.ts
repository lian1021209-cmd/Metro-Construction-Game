import type { StyleSpecification } from 'maplibre-gl';
import { BuildingModel, CityCell, CityMap, CityPoi, RiverPath, RoadSegment } from '../types/game';
import {
  getWorldPopCellQ,
  WORLDPOP_CELL_COLS,
  WORLDPOP_CELL_ROWS,
  WORLDPOP_HI_HEIGHT,
  WORLDPOP_HI_WIDTH,
} from './worldpopBaseline';

export type OpenMapStyleId = 'esri_light_gray' | 'canvas_vector' | 'esri_dark_gray';

export function lonToNormX(lon: number): number {
  return (lon + 180) / 360;
}

export function latToNormY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

export function normXToLon(nx: number): number {
  return nx * 360 - 180;
}

export function normYToLat(ny: number): number {
  const n = Math.PI - 2 * Math.PI * ny;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export interface GeoBounds {
  centerLat: number;
  centerLon: number;
  defaultZoom: number;
  minNx: number;
  maxNx: number;
  minNy: number;
  maxNy: number;
}

export function createGeoBounds(
  centerLat: number,
  centerLon: number,
  defaultZoom: number,
  mapWidth: number,
  mapHeight: number
): GeoBounds {
  const cx = lonToNormX(centerLon);
  const cy = latToNormY(centerLat);
  const worldPxAtDefault = 256 * Math.pow(2, defaultZoom);
  const halfSpanX = mapWidth / (2 * worldPxAtDefault);
  const halfSpanY = mapHeight / (2 * worldPxAtDefault);
  return {
    centerLat,
    centerLon,
    defaultZoom,
    minNx: cx - halfSpanX,
    maxNx: cx + halfSpanX,
    minNy: cy - halfSpanY,
    maxNy: cy + halfSpanY,
  };
}

export function latLonToWorld(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number
): { x: number; y: number } {
  const nx = lonToNormX(lon);
  const ny = latToNormY(lat);
  return {
    x: ((nx - bounds.minNx) / (bounds.maxNx - bounds.minNx)) * mapWidth,
    y: ((ny - bounds.minNy) / (bounds.maxNy - bounds.minNy)) * mapHeight,
  };
}

export function worldToLatLon(
  wx: number,
  wy: number,
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number
): { lat: number; lon: number } {
  const nx = bounds.minNx + (wx / mapWidth) * (bounds.maxNx - bounds.minNx);
  const ny = bounds.minNy + (wy / mapHeight) * (bounds.maxNy - bounds.minNy);
  return {
    lat: normYToLat(ny),
    lon: normXToLon(nx),
  };
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Free, API-keyless Esri World Light Gray Base Raster Style for MapLibre GL
 */
export function getEsriLightGrayStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      esri_light_gray: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Tiles © Esri — Esri, DeLorme, NAVTEQ',
      },
    },
    layers: [
      {
        id: 'esri-light-gray-bg',
        type: 'background',
        paint: {
          'background-color': '#EEF1F4',
        },
      },
      {
        id: 'esri-light-gray-base',
        type: 'raster',
        source: 'esri_light_gray',
        paint: {
          'raster-brightness-max': 0.92,
          'raster-contrast': 0.28,
          'raster-saturation': -0.05,
        },
      },
    ],
  };
}

/**
 * Free, API-keyless Esri World Dark Gray Base Raster Style for MapLibre GL
 */
export function getEsriDarkGrayStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      esri_dark_gray: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'Tiles © Esri — Esri, DeLorme, NAVTEQ',
      },
    },
    layers: [
      {
        id: 'esri-dark-gray-bg',
        type: 'background',
        paint: {
          'background-color': '#09111E',
        },
      },
      {
        id: 'esri-dark-gray-base',
        type: 'raster',
        source: 'esri_dark_gray',
        paint: {
          'raster-brightness-min': 0.02,
          'raster-contrast': 0.28,
          'raster-saturation': 0.12,
        },
      },
    ],
  };
}

/**
 * Pure GeoJSON vector river & crisp light cartographic background fallback style (zero external tile dependencies)
 */
export function getPureCanvasGeoStyle(isDark = false): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: 'pure-light-bg',
        type: 'background',
        paint: {
          'background-color': isDark ? '#091526' : '#CFE1F1',
        },
      },
    ],
  };
}

const ringLonLatCache = new WeakMap<GeoBounds, WeakMap<object, number[][] | null>>();

function closeWorldRingToLonLat(
  ring: { x: number; y: number }[],
  geo: GeoBounds,
  mapWidth: number,
  mapHeight: number
): number[][] | null {
  let geoCache = ringLonLatCache.get(geo);
  if (!geoCache) {
    geoCache = new WeakMap();
    ringLonLatCache.set(geo, geoCache);
  }
  if (geoCache.has(ring)) {
    return geoCache.get(ring) ?? null;
  }
  if (ring.length < 3) {
    geoCache.set(ring, null);
    return null;
  }
  const coords: number[][] = [];
  for (const pt of ring) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const ll = worldToLatLon(pt.x, pt.y, geo, mapWidth, mapHeight);
    if (!Number.isFinite(ll.lon) || !Number.isFinite(ll.lat)) continue;
    coords.push([ll.lon, ll.lat]);
  }
  if (coords.length < 3) {
    geoCache.set(ring, null);
    return null;
  }
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([first[0], first[1]]);
  }
  const res = coords.length >= 4 ? coords : null;
  geoCache.set(ring, res);
  return res;
}

/**
 * Converts a RiverPath centerline into a closed GeoJSON-compatible polygon ring in world coordinates
 * so river channels (Yangtze, Qiantang, Suzhou Creek, etc.) render smoothly as filled vector polygons.
 */
export function riverPathToPolygonRing(river: RiverPath): { x: number; y: number }[] {
  const pts = river.points;
  if (pts.length < 2) return [];
  const leftSide: { x: number; y: number }[] = [];
  const rightSide: { x: number; y: number }[] = [];

  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.max(0.001, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    const halfW = Math.max(0.7, (river.widths?.[i] ?? river.width) * 0.5);
    leftSide.push({ x: pts[i].x + nx * halfW, y: pts[i].y + ny * halfW });
    rightSide.push({ x: pts[i].x - nx * halfW, y: pts[i].y - ny * halfW });
  }

  return [...leftSide, ...rightSide.reverse()];
}

export interface RiverGeoJsonCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: { id: string; name: string };
    geometry: {
      type: 'Polygon';
      coordinates: number[][][];
    };
  }>;
}

const riversGeoJsonCache = new WeakMap<CityMap, { sig: string; data: RiverGeoJsonCollection }>();
const waterPolysGeoJsonCache = new WeakMap<
  CityMap,
  { ref: CityMap['waterPolygons']; len: number; data: RiverGeoJsonCollection }
>();
const pureLandGeoJsonCache = new WeakMap<CityMap, { sig: string; data: GeoJsonMultiPolygonCollection }>();

export interface RoadGeoJsonCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: { tier: 'highway' | 'arterial' | 'secondary' | 'local'; name: string };
    geometry: {
      type: 'LineString';
      coordinates: number[][];
    };
  }>;
}

const roadsGeoJsonCache = new WeakMap<CityMap, { roadCount: number; data: RoadGeoJsonCollection }>();

export function buildCityRiversGeoJson(map: CityMap): RiverGeoJsonCollection {
  if (!map.geoBounds) {
    return { type: 'FeatureCollection', features: [] };
  }
  const activeIds = map.rivers
    .filter((rv) => !rv.skipPolylineWaterCheck)
    .map((rv) => rv.id)
    .join(',');
  const cached = riversGeoJsonCache.get(map);
  if (cached && cached.sig === activeIds) return cached.data;
  const geo = map.geoBounds;
  const features = map.rivers
    .filter((rv) => !rv.skipPolylineWaterCheck)
    .map((rv) => {
      const ringWorld = riverPathToPolygonRing(rv);
      const coords = closeWorldRingToLonLat(ringWorld, geo, map.width, map.height);
      if (!coords) return null;
      return {
        type: 'Feature' as const,
        properties: { id: rv.id, name: rv.name },
        geometry: {
          type: 'Polygon' as const,
          coordinates: [coords],
        },
      };
    })
    .filter((f): f is NonNullable<typeof f> => f !== null);

  const res: RiverGeoJsonCollection = { type: 'FeatureCollection', features };
  riversGeoJsonCache.set(map, { sig: activeIds, data: res });
  return res;
}

export interface GeoJsonMultiPolygonFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean>;
  geometry: {
    type: 'MultiPolygon';
    coordinates: number[][][][];
  };
}

export interface GeoJsonMultiPolygonCollection {
  type: 'FeatureCollection';
  features: GeoJsonMultiPolygonFeature[];
}

export function buildPureLandGeoJson(map: CityMap): GeoJsonMultiPolygonCollection {
  if (!map.geoBounds) {
    return { type: 'FeatureCollection', features: [] };
  }
  const provCount = map.provinces?.length ?? 0;
  const cityCount = map.cities?.length ?? 0;
  const distCount = map.districts.length;
  const sampleJsPts = map.districts[16]?.polygons?.[0]?.length ?? 0;
  const sampleProvPts = map.provinces?.[0]?.polygons?.[0]?.length ?? 0;
  const sig = `${provCount}_${cityCount}_${distCount}_${sampleJsPts}_${sampleProvPts}`;
  const cached = pureLandGeoJsonCache.get(map);
  if (cached && cached.sig === sig) {
    return cached.data;
  }
  const geo = map.geoBounds;
  const features: GeoJsonMultiPolygonFeature[] = [];

  for (const d of map.districts) {
    const rings = d.polygons ?? (d.polygon ? [d.polygon] : []);
    const polyCoords: number[][][][] = [];
    for (const r of rings) {
      const closed = closeWorldRingToLonLat(r, geo, map.width, map.height);
      if (closed) polyCoords.push([closed]);
    }
    if (polyCoords.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: { id: d.id, name: d.name },
      geometry: {
        type: 'MultiPolygon',
        coordinates: polyCoords,
      },
    });
  }

  for (const p of map.provinces ?? []) {
    if (p.loaded || !p.polygons || p.polygons.length === 0) continue;
    const polyCoords: number[][][][] = [];
    for (const r of p.polygons) {
      const closed = closeWorldRingToLonLat(r, geo, map.width, map.height);
      if (closed) polyCoords.push([closed]);
    }
    if (polyCoords.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: { id: p.id, name: p.name },
      geometry: {
        type: 'MultiPolygon',
        coordinates: polyCoords,
      },
    });
  }

  const data: GeoJsonMultiPolygonCollection = { type: 'FeatureCollection', features };
  pureLandGeoJsonCache.set(map, { sig, data });
  return data;
}

export function buildWaterPolygonsGeoJson(map: CityMap): RiverGeoJsonCollection {
  if (!map.geoBounds || !map.waterPolygons) {
    return { type: 'FeatureCollection', features: [] };
  }
  const cached = waterPolysGeoJsonCache.get(map);
  if (cached && cached.ref === map.waterPolygons && cached.len === map.waterPolygons.length) {
    return cached.data;
  }
  const geo = map.geoBounds;
  const features: RiverGeoJsonCollection['features'] = [];
  for (const wp of map.waterPolygons) {
    const outer = closeWorldRingToLonLat(wp.points, geo, map.width, map.height);
    if (!outer) continue;
    const rings: number[][][] = [outer];
    if (wp.holes && wp.holes.length > 0) {
      for (const h of wp.holes) {
        const holeCoords = closeWorldRingToLonLat(h, geo, map.width, map.height);
        if (holeCoords) rings.push(holeCoords);
      }
    }
    features.push({
      type: 'Feature',
      properties: { id: wp.id, name: wp.id },
      geometry: {
        type: 'Polygon',
        coordinates: rings,
      },
    });
  }
  const res: RiverGeoJsonCollection = { type: 'FeatureCollection', features };
  waterPolysGeoJsonCache.set(map, { ref: map.waterPolygons, len: map.waterPolygons.length, data: res });
  return res;
}

export function buildCityRoadsGeoJson(map: CityMap): RoadGeoJsonCollection {
  if (!map.geoBounds || map.roads.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  const cached = roadsGeoJsonCache.get(map);
  if (cached && cached.roadCount === map.roads.length) {
    return cached.data;
  }
  const geo = map.geoBounds;
  const features: RoadGeoJsonCollection['features'] = [];

  let curTier: 'highway' | 'arterial' | 'secondary' | 'local' | null = null;
  let curName = '';
  let curCoords: number[][] = [];
  let lastWx = NaN;
  let lastWy = NaN;

  const flushChain = () => {
    if (curTier && curCoords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { tier: curTier, name: curName },
        geometry: {
          type: 'LineString',
          coordinates: curCoords,
        },
      });
    }
    curTier = null;
    curCoords = [];
  };

  for (const r of map.roads) {
    const tier: 'highway' | 'arterial' | 'secondary' | 'local' =
      r.tier ?? (r.isArterial ? 'arterial' : r.capacity >= 600 ? 'secondary' : 'local');

    if (r.points && r.points.length >= 2) {
      flushChain();
      const coords: number[][] = [];
      for (const pt of r.points) {
        const ll = worldToLatLon(pt.x, pt.y, geo, map.width, map.height);
        if (Number.isFinite(ll.lon) && Number.isFinite(ll.lat)) {
          coords.push([ll.lon, ll.lat]);
        }
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { tier, name: r.name },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
      continue;
    }

    const canChain =
      curTier === tier &&
      Math.abs(r.x1 - lastWx) < 1e-4 &&
      Math.abs(r.y1 - lastWy) < 1e-4 &&
      curCoords.length < 64;

    if (canChain) {
      const ll2 = worldToLatLon(r.x2, r.y2, geo, map.width, map.height);
      if (Number.isFinite(ll2.lon) && Number.isFinite(ll2.lat)) {
        curCoords.push([ll2.lon, ll2.lat]);
        lastWx = r.x2;
        lastWy = r.y2;
      }
    } else {
      flushChain();
      const ll1 = worldToLatLon(r.x1, r.y1, geo, map.width, map.height);
      const ll2 = worldToLatLon(r.x2, r.y2, geo, map.width, map.height);
      if (
        Number.isFinite(ll1.lon) &&
        Number.isFinite(ll1.lat) &&
        Number.isFinite(ll2.lon) &&
        Number.isFinite(ll2.lat)
      ) {
        curTier = tier;
        curName = r.name;
        curCoords = [
          [ll1.lon, ll1.lat],
          [ll2.lon, ll2.lat],
        ];
        lastWx = r.x2;
        lastWy = r.y2;
      }
    }
  }
  flushChain();

  const data: RoadGeoJsonCollection = { type: 'FeatureCollection', features };
  roadsGeoJsonCache.set(map, { roadCount: map.roads.length, data });
  return data;
}

export function buildTieredRegionsGeoJson(
  map: CityMap,
  canUnlockCity: (city: NonNullable<CityMap['cities']>[number]) => boolean,
  canUnlockDistrict: (district: CityMap['districts'][number]) => boolean,
  spawnOptions?: {
    selectingSpawn?: boolean;
    selectedProvinceId?: string;
    selectedCityId?: string;
    selectedDistrictId?: string;
  }
): GeoJsonMultiPolygonCollection {
  if (!map.geoBounds) {
    return { type: 'FeatureCollection', features: [] };
  }
  const geo = map.geoBounds;
  const features: GeoJsonMultiPolygonFeature[] = [];
  const provUnlockedMap = new Map<string, boolean>(
    (map.provinces ?? []).map((p) => [p.id, p.unlocked])
  );
  const cityUnlockedMap = new Map<string, boolean>(
    (map.cities ?? []).map((c) => [c.id, c.unlocked])
  );

  const toMultiPolygonCoords = (rings: { x: number; y: number }[][]): number[][][][] => {
    const out: number[][][][] = [];
    for (const r of rings) {
      const closed = closeWorldRingToLonLat(r, geo, map.width, map.height);
      if (closed) out.push([closed]);
    }
    return out;
  };

  if (spawnOptions?.selectingSpawn) {
    for (const prov of map.provinces ?? []) {
      const polyCoords = toMultiPolygonCoords(prov.polygons ?? []);
      if (polyCoords.length === 0) continue;
      const isSelected = prov.id === spawnOptions.selectedProvinceId;
      features.push({
        type: 'Feature',
        properties: {
          regionId: prov.id,
          tier: 1,
          unlocked: true,
          isStarter: isSelected,
          canUnlock: true,
          selectingSpawn: true,
          isSpawnSelected: isSelected,
        },
        geometry: { type: 'MultiPolygon', coordinates: polyCoords },
      });
    }

    if (spawnOptions.selectedProvinceId) {
      for (const city of map.cities ?? []) {
        if (city.provinceId !== spawnOptions.selectedProvinceId) continue;
        const polyCoords = toMultiPolygonCoords(city.polygons ?? []);
        if (polyCoords.length === 0) continue;
        const isSelected = city.id === spawnOptions.selectedCityId;
        features.push({
          type: 'Feature',
          properties: {
            regionId: city.id,
            tier: 2,
            unlocked: true,
            isStarter: isSelected,
            canUnlock: true,
            selectingSpawn: true,
            isSpawnSelected: isSelected,
          },
          geometry: { type: 'MultiPolygon', coordinates: polyCoords },
        });
      }

      for (const d of map.districts) {
        if (d.provinceId !== spawnOptions.selectedProvinceId) continue;
        const rings = d.polygons ?? (d.polygon ? [d.polygon] : []);
        const polyCoords = toMultiPolygonCoords(rings);
        if (polyCoords.length === 0) continue;
        const isSelected = d.id === spawnOptions.selectedDistrictId;
        features.push({
          type: 'Feature',
          properties: {
            regionId: d.id,
            tier: 3,
            unlocked: true,
            isStarter: isSelected,
            canUnlock: true,
            selectingSpawn: true,
            isSpawnSelected: isSelected,
          },
          geometry: { type: 'MultiPolygon', coordinates: polyCoords },
        });
      }
    }

    return { type: 'FeatureCollection', features };
  }

  // Tier 1: Locked Provinces
  for (const prov of map.provinces ?? []) {
    if (prov.unlocked) continue;
    const polyCoords = toMultiPolygonCoords(prov.polygons ?? []);
    if (polyCoords.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        regionId: prov.id,
        tier: 1,
        unlocked: false,
        isStarter: false,
        canUnlock: true,
      },
      geometry: { type: 'MultiPolygon', coordinates: polyCoords },
    });
  }

  // Tier 2: Locked Cities in Unlocked Provinces
  for (const city of map.cities ?? []) {
    if (city.unlocked) continue;
    if (!provUnlockedMap.get(city.provinceId)) continue;
    const polyCoords = toMultiPolygonCoords(city.polygons ?? []);
    if (polyCoords.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        regionId: city.id,
        tier: 2,
        unlocked: false,
        isStarter: false,
        canUnlock: canUnlockCity(city),
      },
      geometry: { type: 'MultiPolygon', coordinates: polyCoords },
    });
  }

  // Tier 3: Districts inside Unlocked Provinces & Cities (uniformly checked including prov_sh)
  for (const d of map.districts) {
    const provUnlocked = d.provinceId ? Boolean(provUnlockedMap.get(d.provinceId)) : true;
    const cityUnlocked = d.cityId ? Boolean(cityUnlockedMap.get(d.cityId)) : true;
    if (!provUnlocked || !cityUnlocked) continue;
    const rings = d.polygons ?? (d.polygon ? [d.polygon] : []);
    const polyCoords = toMultiPolygonCoords(rings);
    if (polyCoords.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        regionId: d.id,
        tier: 3,
        unlocked: d.unlocked,
        isStarter: Boolean(d.isStarter),
        canUnlock: !d.unlocked && canUnlockDistrict(d),
      },
      geometry: { type: 'MultiPolygon', coordinates: polyCoords },
    });
  }

  return { type: 'FeatureCollection', features };
}

export interface OverpassGeoResult {
  roads: RoadSegment[];
  buildings: BuildingModel[];
  pois: CityPoi[];
}

const overpassCache = new Map<string, OverpassGeoResult>();

/**
 * Fetches real arterial roads, building footprints, and major landmarks around the city core
 * from OpenStreetMap Overpass API so 2.5D models, POIs, and road tooltips match real streets.
 */
export async function fetchOverpassCityGeometry(
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number,
  focusCenter?: { lat: number; lon: number }
): Promise<OverpassGeoResult | null> {
  const cLat = focusCenter?.lat ?? 31.232;
  const cLon = focusCenter?.lon ?? 121.475;
  const key = `${cLat.toFixed(3)}_${cLon.toFixed(3)}`;
  const cached = overpassCache.get(key);
  if (cached) return cached;

  const dLatRoad = 0.14;
  const dLonRoad = 0.18;
  const dLatBld = 0.024;
  const dLonBld = 0.03;

  const query = `
[out:json][timeout:14];
(
  way["highway"~"motorway|trunk|primary|secondary"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  way["highway"="tertiary"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  way["building"](${cLat - dLatBld},${cLon - dLonBld},${cLat + dLatBld},${cLon + dLonBld});
  nwr["amenity"~"university|college|hospital|library|theatre|arts_centre|townhall|place_of_worship|bus_station"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["tourism"~"museum|attraction|gallery|theme_park|zoo"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["historic"~"monument|memorial|palace|temple|city_gate|ruins"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["railway"~"station|halt"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["aeroway"="terminal"]["name"](${cLat - 0.35},${cLon - 0.45},${cLat + 0.35},${cLon + 0.45});
  nwr["place"~"neighbourhood|quarter|suburb|town|village"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["leisure"~"park|stadium|sports_centre"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["shop"~"mall|department_store"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  nwr["building"~"public|civic|stadium|train_station|hospital|university"]["name"](${cLat - dLatRoad},${cLon - dLonRoad},${cLat + dLatRoad},${cLon + dLonRoad});
  way["landuse"="residential"]["name"](${cLat - dLatBld * 2},${cLon - dLonBld * 2},${cLat + dLatBld * 2},${cLon + dLonBld * 2});
  node["highway"="bus_stop"]["name"](${cLat - dLatBld * 2},${cLon - dLonBld * 2},${cLat + dLatBld * 2},${cLon + dLonBld * 2});
);
out body center 4800;
>;
out skel qt;
`.trim();

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter',
  ];

  interface OverpassJsonPayload {
    elements: Array<{
      type: 'node' | 'way' | 'relation';
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      nodes?: number[];
      tags?: Record<string, string>;
    }>;
  }

  try {
    let json: OverpassJsonPayload | null = null;

    for (const url of endpoints) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8500);
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        json = (await res.json()) as OverpassJsonPayload;
        if (json?.elements) break;
      } catch {
        // try next Overpass mirror
      }
    }

    if (!json || !json.elements) return null;

    const nodeMap = new Map<number, { x: number; y: number }>();
    for (const el of json.elements) {
      if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
        nodeMap.set(el.id, latLonToWorld(el.lat, el.lon, bounds, mapWidth, mapHeight));
      }
    }

    const roads: RoadSegment[] = [];
    const buildings: BuildingModel[] = [];
    const pois: CityPoi[] = [];
    const seenPoiNames = new Set<string>();

    for (const el of json.elements) {
      const elLat = el.lat ?? el.center?.lat;
      const elLon = el.lon ?? el.center?.lon;
      if (elLat !== undefined && elLon !== undefined && el.tags?.name && !el.tags.highway) {
        const rawPlace =
          el.tags['name:zh-Hant'] || el.tags['name:zh-TW'] || el.tags['name:zh'] || el.tags.name;
        const tName = rawPlace ? toTraditionalPlaceName(rawPlace) : '';
        if (tName && tName.length >= 2 && tName.length <= 18) {
          registerLocalOsmPlace(tName, elLat, elLon, classifyOsmPlaceKind(el.tags));
        }
      } else if (el.type === 'node' && elLat !== undefined && elLon !== undefined && el.tags?.highway === 'bus_stop' && el.tags?.name) {
        const rawBus =
          el.tags['name:zh-Hant'] || el.tags['name:zh-TW'] || el.tags['name:zh'] || el.tags.name;
        const bName = rawBus ? toTraditionalPlaceName(rawBus) : '';
        if (bName && bName.length >= 2 && bName.length <= 16) {
          registerLocalOsmPlace(bName, elLat, elLon, 'transit');
        }
      }

      if (elLat !== undefined && elLon !== undefined && el.tags?.name) {
        const isMajorPoi =
          el.tags.aeroway === 'terminal' ||
          el.tags.amenity === 'university' ||
          el.tags.amenity === 'hospital';
        if (isMajorPoi) {
          const name = toTraditionalPlaceName(
            el.tags['name:zh-Hant'] || el.tags['name:zh-TW'] || el.tags['name:zh'] || el.tags.name
          );
          if (!seenPoiNames.has(name) && pois.length < 32) {
            seenPoiNames.add(name);
            const pt = latLonToWorld(elLat, elLon, bounds, mapWidth, mapHeight);
            const kind: CityPoi['kind'] =
              el.tags.aeroway === 'terminal'
                ? 'airport'
                : el.tags.amenity === 'hospital'
                ? 'hospital'
                : 'university';
            pois.push({ id: `osm_poi_${el.id}`, name, kind, x: Math.round(pt.x), y: Math.round(pt.y) });
          }
        }
      }

      if (el.type === 'node') continue;

      if (el.type !== 'way' || !el.nodes || el.nodes.length < 2) continue;

      if (el.tags?.highway) {
        const rawRoadName =
          el.tags['name:zh-Hant'] ||
          el.tags['name:zh-TW'] ||
          el.tags['name:zh'] ||
          el.tags.name ||
          el.tags.ref ||
          '';
        const roadName = rawRoadName ? toTraditionalPlaceName(rawRoadName) : '';
        const isPrimary = el.tags.highway === 'motorway' || el.tags.highway === 'trunk' || el.tags.highway === 'primary';
        for (let i = 0; i < el.nodes.length - 1; i++) {
          const p1 = nodeMap.get(el.nodes[i]);
          const p2 = nodeMap.get(el.nodes[i + 1]);
          if (!p1 || !p2) continue;
          roads.push({
            id: `osm_rd_${el.id}_${i}`,
            name: roadName,
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
            tier: el.tags.highway === 'motorway' || el.tags.highway === 'trunk' ? 'highway' : isPrimary ? 'arterial' : el.tags.highway === 'secondary' ? 'secondary' : 'local',
            isArterial: isPrimary,
            capacity: el.tags.highway === 'motorway' || el.tags.highway === 'trunk' ? 1800 : isPrimary ? 1200 : 800,
            saturation: 0.12 + ((el.id % 30) / 100),
          });
        }
      } else if (el.tags?.building && buildings.length < 950) {
        const pts: { x: number; y: number }[] = [];
        for (const nid of el.nodes) {
          const pt = nodeMap.get(nid);
          if (pt) pts.push(pt);
        }
        if (pts.length >= 3) {
          let sumX = 0;
          let sumY = 0;
          let bestEdgeLen = 0;
          let bestAngle = 0;
          for (let i = 0; i < pts.length; i++) {
            sumX += pts[i].x;
            sumY += pts[i].y;
            const next = pts[(i + 1) % pts.length];
            const ex = next.x - pts[i].x;
            const ey = next.y - pts[i].y;
            const elen = Math.hypot(ex, ey);
            if (elen > bestEdgeLen) {
              bestEdgeLen = elen;
              bestAngle = Math.atan2(ey, ex);
            }
          }
          const cx = sumX / pts.length;
          const cy = sumY / pts.length;
          const cosA = Math.cos(-bestAngle);
          const sinA = Math.sin(-bestAngle);
          let minU = Infinity;
          let maxU = -Infinity;
          let minV = Infinity;
          let maxV = -Infinity;
          for (const p of pts) {
            const dx = p.x - cx;
            const dy = p.y - cy;
            const u = dx * cosA - dy * sinA;
            const v = dx * sinA + dy * cosA;
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
          }
          const bw = Math.min(3.8, Math.max(0.45, maxU - minU));
          const bd = Math.min(3.6, Math.max(0.42, maxV - minV));
          if (Number.isFinite(cx) && Number.isFinite(cy)) {
            const levels = Number(el.tags['building:levels'] || 0);
            const isCommercial =
              el.tags.building === 'commercial' ||
              el.tags.building === 'office' ||
              el.tags.building === 'retail' ||
              el.tags.building === 'hotel';
            const height =
              levels > 0
                ? Math.min(115, 8 + levels * 2.8)
                : isCommercial
                ? 24 + (el.id % 32)
                : 12 + (el.id % 20);
            const kind: BuildingModel['kind'] =
              height > 66 ? 'landmark' : height > 32 || isCommercial ? 'cbd' : el.tags.building === 'industrial' || el.tags.building === 'warehouse' ? 'ind' : 'res';
            buildings.push({
              id: `osm_bld_${el.id}`,
              x: Number((cx - bw * 0.5).toFixed(2)),
              y: Number((cy - bd * 0.5).toFixed(2)),
              w: Number(bw.toFixed(2)),
              d: Number(bd.toFixed(2)),
              h: Number.isFinite(height) ? Math.round(height) : 18,
              angle: Number(bestAngle.toFixed(3)),
              kind,
              lit: 0.4 + ((el.id % 60) / 100),
            });
          }
        }
      }
    }

    buildings.sort((a, b) => a.y + a.d - (b.y + b.d));
    const result = { roads, buildings, pois };
    overpassCache.set(key, result);
    return result;
  } catch {
    return null;
  }
}

const SIMP_CHARS =
  '东广园学医门华兴丰宝汇宁长闸静杨闵卢贤岛湾港泾黄龙凤万达国际铁车机体育电视楼厦旧红绿蓝银铜临滨边云阳阴枫树叶观庵阁台乡卫场厂铺号弄环线纵横复乐寿庆顺强胜永泰浅宽圆双单两头顶内后发飞跃进开闭启辉雾农术数经贸运输邮讯网络信息创新设规划务安环态旅游休闲娱乐购物餐饮宾馆饭茶商场百货中心基地社区花园别墅公寓家园庭府邸桥坝码航库变电钢铁机械纺织造船枢纽总分张赵刘陈吴孙马胡林罗郑谢韩冯邓曹萧袁潘蒋蔡余魏苏吕任姚沈钟姜崔谭陆汪廖韦贾傅邹颜倪温芦鲁葛毕聂齐庄沪粤闽豫鄂湘赣川渝贵陕辽联证券保险资进税务员会政法院检公消队邮动广报图博美展馆宫青职师医复济财语海电设研药诊福敬殡仪纪森植动物游乐迪欢世外豫庙佛真教圣堂思伦爱武康东明环国恒久港罗福凯梦象合百联八第新大悦万仲印松沪西藏河汉津京苏淀';
const TRAD_CHARS =
  '東廣園學醫門華興豐寶匯寧長閘靜楊閔盧賢島灣港涇黃龍鳳萬達國際鐵車機體育電視樓廈舊紅綠藍銀銅臨濱邊雲陽陰楓樹葉觀庵閣臺鄉衛場廠鋪號弄環線縱橫復樂壽慶順強勝永泰淺寬圓雙單兩頭頂內後發飛躍進開閉啟輝霧農術數經貿運輸郵訊網絡信息創新設規劃務安環態旅遊休閒娛樂購物餐飲賓館飯茶商場百貨中心基地社區花園別墅公寓家園庭府邸橋壩碼航庫變電鋼鐵機械紡織造船樞紐總分張趙劉陳吳孫馬胡林羅鄭謝韓馮鄧曹蕭袁潘蔣蔡餘魏蘇呂任姚沈鍾姜崔譚陸汪廖韋賈傅鄒顏倪溫蘆魯葛畢聶齊莊滬粵閩豫鄂湘贛川渝貴陝遼聯證券保險資進稅務員會政法院檢公消隊郵動廣報圖博美展館宮青職師醫復濟財語海電設研藥診福敬殯儀紀森植動物遊樂迪歡世外豫廟佛真教聖堂思倫愛武康東明環國恆久港羅福凱夢象合百聯八第新大悅萬仲印松滬西藏河漢津京蘇澱';

const S2T_MAP = (() => {
  const m = new Map<string, string>();
  const sArr = Array.from(SIMP_CHARS);
  const tArr = Array.from(TRAD_CHARS);
  for (let i = 0; i < Math.min(sArr.length, tArr.length); i++) {
    if (sArr[i] !== tArr[i]) m.set(sArr[i], tArr[i]);
  }
  // Essential extras that differ cleanly in place names
  const extras: [string, string][] = [
    ['区', '區'], ['镇', '鎮'], ['村', '村'], ['里', '里'], ['街', '街'], ['路', '路'],
    ['桥', '橋'], ['庙', '廟'], ['寺', '寺'], ['园', '園'], ['场', '場'], ['馆', '館'],
    ['学', '學'], ['院', '院'], ['医', '醫'], ['站', '站'], ['港', '港'], ['湾', '灣'],
    ['滩', '灘'], ['闸', '閘'], ['汇', '匯'], ['宁', '寧'], ['卢', '盧'], ['闵', '閔'],
    ['杨', '楊'], ['松', '松'], ['嘉', '嘉'], ['青', '青'], ['浦', '浦'], ['奉', '奉'],
    ['贤', '賢'], ['崇', '崇'], ['宝', '寶'], ['东', '東'], ['西', '西'], ['南', '南'],
    ['北', '北'], ['中', '中'], ['大', '大'], ['小', '小'], ['老', '老'], ['新', '新'],
    ['泽', '澤'], ['练', '練'], ['朱', '朱'], ['泾', '涇'], ['罗', '羅'], ['吴', '吳'],
    ['淞', '淞'], ['沪', '滬'], ['屿', '嶼'], ['鼓', '鼓'], ['浪', '浪'], ['寿', '壽'],
    ['宁', '寧'], ['屿', '嶼'], ['张', '張'], ['陈', '陳'], ['周', '周'], ['唐', '唐'],
    ['顾', '顧'], ['马', '馬'], ['陆', '陸'], ['万', '萬'], ['达', '達'], ['华', '華'],
    ['兴', '興'], ['丰', '豐'], ['隆', '隆'], ['盛', '盛'], ['联', '聯'], ['悦', '悅'],
    ['凯', '凱'], ['瑞', '瑞'], ['国', '國'], ['际', '際'], ['亚', '亞'], ['欧', '歐'],
    ['环', '環'], ['线', '線'], ['道', '道'], ['号', '號'], ['楼', '樓'], ['厦', '廈'],
    ['滨', '濱'], ['边', '邊'], ['临', '臨'], ['云', '雲'], ['阳', '陽'], ['阴', '陰'],
    ['铁', '鐵'], ['车', '車'], ['机', '機'], ['电', '電'], ['网', '網'], ['体', '體'],
    ['育', '育'], ['观', '觀'], ['圣', '聖'], ['堂', '堂'], ['宫', '宮'], ['阁', '閣'],
    ['亭', '亭'], ['台', '臺'], ['塔', '塔'], ['碑', '碑'], ['庄', '莊'], ['厂', '廠'],
    ['广', '廣'], ['开', '開'], ['关', '關'], ['门', '門'], ['卫', '衛'], ['乐', '樂'],
    ['庆', '慶'], ['顺', '順'], ['强', '強'], ['胜', '勝'], ['浅', '淺'], ['宽', '寬'],
    ['圆', '圓'], ['双', '雙'], ['单', '單'], ['头', '頭'], ['顶', '頂'], ['内', '內'],
    ['后', '後'], ['发', '發'], ['飞', '飛'], ['跃', '躍'], ['进', '進'], ['启', '啟'],
    ['辉', '輝'], ['雾', '霧'], ['农', '農'], ['术', '術'], ['数', '數'], ['经', '經'],
    ['贸', '貿'], ['运', '運'], ['输', '輸'], ['邮', '郵'], ['讯', '訊'], ['络', '絡'],
    ['创', '創'], ['设', '設'], ['规', '規'], ['划', '劃'], ['务', '務'], ['态', '態'],
    ['游', '遊'], ['闲', '閒'], ['娱', '娛'], ['购', '購'], ['饮', '飲'], ['宾', '賓'],
    ['饭', '飯'], ['商', '商'], ['货', '貨'], ['社', '社'], ['别', '別'], ['庭', '庭'],
    ['坝', '壩'], ['码', '碼'], ['库', '庫'], ['变', '變'], ['钢', '鋼'], ['织', '織'],
    ['枢', '樞'], ['纽', '紐'], ['总', '總'], ['赵', '趙'], ['刘', '劉'], ['孙', '孫'],
    ['谢', '謝'], ['韩', '韓'], ['冯', '馮'], ['邓', '鄧'], ['萧', '蕭'], ['蒋', '蔣'],
    ['苏', '蘇'], ['吕', '呂'], ['钟', '鍾'], ['谭', '譚'], ['韦', '韋'], ['贾', '賈'],
    ['邹', '鄒'], ['颜', '顏'], ['温', '溫'], ['芦', '蘆'], ['鲁', '魯'], ['毕', '畢'],
    ['聂', '聶'], ['齐', '齊'], ['粤', '粵'], ['闽', '閩'], ['赣', '贛'], ['贵', '貴'],
    ['陕', '陝'], ['辽', '遼'], ['证', '證'], ['险', '險'], ['资', '資'], ['税', '稅'],
    ['昆', '崑'], ['仓', '倉'], ['浔', '潯'], ['盐', '鹽'], ['钱', '錢'], ['余', '餘'],
    ['锡', '錫'], ['桐', '桐'], ['乡', '鄉'], ['越', '越'], ['柯', '柯'], ['萧', '蕭'],
    ['绍', '紹'], ['湖', '湖'], ['常', '常'], ['启', '啟'], ['吴', '吳'], ['娄', '婁'],
    ['员', '員'], ['会', '會'], ['检', '檢'], ['动', '動'], ['报', '報'], ['图', '圖'],
    ['展', '展'], ['览', '覽'], ['职', '職'], ['复', '復'], ['济', '濟'], ['财', '財'],
    ['语', '語'], ['研', '研'], ['药', '藥'], ['诊', '診'], ['仪', '儀'], ['纪', '紀'],
    ['欢', '歡'], ['伦', '倫'], ['爱', '愛'], ['梦', '夢'], ['淀', '澱'],
    ['无', '無'], ['浒', '滸'], ['诸', '諸'], ['缙', '縉'], ['瓯', '甌'], ['镇', '鎮'],
    ['扬', '揚'], ['淮', '淮'], ['盐', '鹽'], ['连', '連'], ['宿', '宿'], ['迁', '遷'],
    ['徐', '徐'], ['宁', '寧'], ['绍', '紹'], ['温', '溫'], ['丽', '麗'], ['义', '義'],
    ['乌', '烏'], ['兰', '蘭'], ['溪', '溪'], ['诸', '諸'], ['桐', '桐'], ['庐', '廬'],
    ['锦', '錦'], ['坛', '壇'], ['苍', '蒼'], ['沟', '溝'], ['岭', '嶺'], ['峡', '峽'],
    ['润', '潤'], ['澜', '瀾'], ['焕', '煥'], ['独', '獨'], ['矿', '礦'], ['纬', '緯'],
    ['纯', '純'], ['纳', '納'], ['维', '維'], ['艺', '藝'], ['视', '視'], ['觉', '覺'],
    ['议', '議'], ['诚', '誠'], ['调', '調'], ['轨', '軌'], ['转', '轉'], ['轮', '輪'],
    ['轻', '輕'], ['载', '載'], ['邻', '鄰'], ['间', '間'], ['闻', '聞'], ['阅', '閱'],
    ['隐', '隱'], ['韵', '韻'], ['领', '領'], ['驾', '駕'], ['骏', '駿'], ['鸿', '鴻'],
    ['鹏', '鵬'], ['历', '曆'], ['协', '協'], ['处', '處'], ['实', '實'], ['导', '導'],
    ['尔', '爾'], ['归', '歸'], ['当', '當'], ['户', '戶'], ['扬', '揚'], ['据', '據'],
    ['标', '標'], ['条', '條'], ['来', '來'], ['产', '產'], ['业', '業'], ['书', '書'],
    ['剧', '劇'], ['画', '畫'], ['竞', '競'], ['节', '節'], ['约', '約'], ['稳', '穩'],
    ['积', '積'], ['优', '優'], ['传', '傳'], ['军', '軍'], ['劳', '勞'], ['变', '變'],
    ['叙', '敘'], ['叶', '葉'], ['圣', '聖'], ['壮', '壯'], ['声', '聲'], ['奥', '奧'],
    ['对', '對'], ['将', '將'], ['应', '應'], ['态', '態'], ['战', '戰'], ['风', '風'],
    ['鸟', '鳥'], ['鱼', '魚'], ['鸡', '雞'], ['鸭', '鴨'], ['鹅', '鵝'], ['鹤', '鶴'],
    ['鹰', '鷹'], ['县', '縣'], ['气', '氣'], ['热', '熱'], ['畅', '暢'], ['礼', '禮'],
    ['统', '統'], ['细', '細'], ['连', '連'], ['乡', '鄉'], ['铝', '鋁'], ['针', '針'],
  ];
  for (const [s, t] of extras) m.set(s, t);
  return m;
})();

export function toTraditionalPlaceName(text: string): string {
  return Array.from(text)
    .map((ch) => S2T_MAP.get(ch) ?? ch)
    .join('');
}

export interface LocalOsmPlace {
  name: string;
  lat: number;
  lon: number;
  kind: 'facility' | 'landmark' | 'neighborhood' | 'transit';
}

function classifyOsmPlaceKind(tags: Record<string, string>): LocalOsmPlace['kind'] {
  if (tags.highway === 'bus_stop' || tags.amenity === 'bus_station' || tags.amenity === 'ferry_terminal' || tags.railway === 'tram_stop') {
    return 'transit';
  }
  if (
    tags.amenity === 'place_of_worship' ||
    tags.historic ||
    tags.tourism === 'attraction' ||
    tags.tourism === 'viewpoint' ||
    tags.tourism === 'theme_park' ||
    tags.tourism === 'zoo' ||
    tags.tourism === 'gallery' ||
    tags.aeroway === 'terminal' ||
    tags.place === 'square' ||
    tags.man_made === 'bridge' ||
    tags.man_made === 'pier' ||
    Boolean(tags.bridge)
  ) {
    return 'landmark';
  }
  if (
    tags.amenity === 'hospital' ||
    tags.amenity === 'clinic' ||
    tags.amenity === 'doctors' ||
    tags.amenity === 'pharmacy' ||
    tags.amenity === 'university' ||
    tags.amenity === 'college' ||
    tags.amenity === 'school' ||
    tags.amenity === 'kindergarten' ||
    tags.amenity === 'library' ||
    tags.amenity === 'museum' ||
    tags.amenity === 'theatre' ||
    tags.amenity === 'arts_centre' ||
    tags.amenity === 'exhibition_centre' ||
    tags.amenity === 'conference_centre' ||
    tags.amenity === 'convention_centre' ||
    tags.amenity === 'marketplace' ||
    tags.amenity === 'townhall' ||
    tags.amenity === 'community_centre' ||
    tags.amenity === 'social_facility' ||
    tags.amenity === 'post_office' ||
    tags.amenity === 'police' ||
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.leisure === 'playground' ||
    tags.leisure === 'pitch' ||
    tags.leisure === 'stadium' ||
    tags.leisure === 'sports_centre' ||
    tags.shop === 'mall' ||
    tags.shop === 'department_store' ||
    tags.shop === 'supermarket' ||
    tags.railway === 'station' ||
    tags.railway === 'halt' ||
    tags.tourism === 'museum' ||
    tags.tourism === 'exhibition_centre' ||
    tags.building === 'hospital' ||
    tags.building === 'university' ||
    tags.building === 'school' ||
    tags.building === 'stadium' ||
    tags.building === 'train_station'
  ) {
    return 'facility';
  }
  return 'neighborhood';
}

function isMajorCivicOsmTags(tags: Record<string, string>): boolean {
  return Boolean(
    tags.leisure === 'park' ||
      tags.leisure === 'garden' ||
      tags.leisure === 'stadium' ||
      tags.leisure === 'sports_centre' ||
      tags.amenity === 'university' ||
      tags.amenity === 'college' ||
      tags.amenity === 'school' ||
      tags.amenity === 'hospital' ||
      tags.amenity === 'library' ||
      tags.amenity === 'museum' ||
      tags.amenity === 'theatre' ||
      tags.amenity === 'arts_centre' ||
      tags.amenity === 'exhibition_centre' ||
      tags.amenity === 'conference_centre' ||
      tags.amenity === 'convention_centre' ||
      tags.amenity === 'place_of_worship' ||
      tags.amenity === 'bus_station' ||
      tags.amenity === 'ferry_terminal' ||
      tags.amenity === 'townhall' ||
      tags.tourism === 'museum' ||
      tags.tourism === 'attraction' ||
      tags.tourism === 'gallery' ||
      tags.tourism === 'theme_park' ||
      tags.tourism === 'zoo' ||
      tags.tourism === 'exhibition_centre' ||
      tags.historic ||
      tags.railway === 'station' ||
      tags.railway === 'halt' ||
      tags.aeroway === 'terminal' ||
      tags.place === 'square' ||
      tags.building === 'hospital' ||
      tags.building === 'university' ||
      tags.building === 'stadium' ||
      tags.building === 'train_station'
  );
}

const localOsmPlacesByGeoCell = new Map<string, LocalOsmPlace[]>();
const localOsmPlaceDedupe = new Set<string>();

function osmCellKey(lat: number, lon: number): string {
  return `${Math.round(lat / 0.02)}_${Math.round(lon / 0.02)}`;
}

export function registerLocalOsmPlace(
  name: string,
  lat: number,
  lon: number,
  kind: LocalOsmPlace['kind']
): void {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2) return;
  const dedupeKey = `${trimmed}_${lat.toFixed(4)}_${lon.toFixed(4)}`;
  if (localOsmPlaceDedupe.has(dedupeKey)) return;
  localOsmPlaceDedupe.add(dedupeKey);
  const ck = osmCellKey(lat, lon);
  let arr = localOsmPlacesByGeoCell.get(ck);
  if (!arr) {
    arr = [];
    localOsmPlacesByGeoCell.set(ck, arr);
  }
  arr.push({ name: trimmed, lat, lon, kind });
}

export function getNearbyLocalOsmPlaces(
  map: CityMap,
  wx: number,
  wy: number,
  maxDistPx: number
): Array<{ name: string; dist: number; kind: LocalOsmPlace['kind'] }> {
  if (!map.geoBounds || localOsmPlacesByGeoCell.size === 0) return [];
  const centerLL = worldToLatLon(wx, wy, map.geoBounds, map.width, map.height);
  const baseLatIdx = Math.round(centerLL.lat / 0.02);
  const baseLonIdx = Math.round(centerLL.lon / 0.02);
  const bestByName = new Map<string, { name: string; dist: number; kind: LocalOsmPlace['kind'] }>();

  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLon = -1; dLon <= 1; dLon++) {
      const bucket = localOsmPlacesByGeoCell.get(`${baseLatIdx + dLat}_${baseLonIdx + dLon}`);
      if (!bucket) continue;
      for (const p of bucket) {
        const pt = latLonToWorld(p.lat, p.lon, map.geoBounds, map.width, map.height);
        const dist = Math.hypot(wx - pt.x, wy - pt.y);
        if (dist <= maxDistPx) {
          const prev = bestByName.get(p.name);
          if (!prev || dist < prev.dist) {
            bestByName.set(p.name, { name: p.name, dist, kind: p.kind });
          }
        }
      }
    }
  }

  return Array.from(bestByName.values()).sort((a, b) => a.dist - b.dist);
}

export interface ReverseGeocodePlace {
  road?: string;
  neighborhood?: string;
  subdistrict?: string;
  landmark?: string;
  buildingName?: string;
  bridge?: string;
  waterway?: string;
}

const reverseGeocodeCache = new Map<string, ReverseGeocodePlace | null>();
const reverseGeocodeCellCache = new Map<string, ReverseGeocodePlace | null>();
const reverseGeocodeInFlight = new Map<string, Promise<ReverseGeocodePlace | null>>();

function tightGeoCellKey(lat: number, lon: number): string {
  const qLat = Math.round(lat / 0.0003) * 0.0003;
  const qLon = Math.round(lon / 0.0003) * 0.0003;
  return `${qLat.toFixed(4)}_${qLon.toFixed(4)}`;
}

export function getCachedReverseGeocodePlace(lat: number, lon: number): ReverseGeocodePlace | null {
  const exactKey = `${lat.toFixed(4)}_${lon.toFixed(4)}`;
  if (reverseGeocodeCache.has(exactKey)) {
    return reverseGeocodeCache.get(exactKey) ?? null;
  }
  const cellKey = tightGeoCellKey(lat, lon);
  if (reverseGeocodeCellCache.has(cellKey)) {
    return reverseGeocodeCellCache.get(cellKey) ?? null;
  }
  return null;
}

async function queryNominatimReverse(lat: number, lon: number): Promise<ReverseGeocodePlace | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&zoom=18&addressdetails=1&accept-language=zh-TW`,
      {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = (await res.json()) as {
      category?: string;
      type?: string;
      name?: string;
      address?: Record<string, string>;
    };

    const addr = data.address ?? {};
    const road =
      addr.road ||
      addr.pedestrian ||
      addr.footway ||
      addr.street ||
      (data.category === 'highway' && data.type !== 'bus_stop' && data.name ? data.name : undefined);
    const neighborhood =
      addr.quarter ||
      addr.neighbourhood ||
      addr.residential ||
      addr.village ||
      addr.hamlet ||
      addr.city_block ||
      addr.suburb;
    const subdistrict = addr.town || addr.suburb || addr.city_district || addr.county;

    const bridge =
      data.name &&
      ((data.category === 'man_made' && (data.type === 'bridge' || data.type === 'pier')) ||
        /(?:橋|大橋|立交橋|陸橋|碼頭)$/.test(data.name))
        ? data.name
        : undefined;

    const waterway =
      data.name &&
      (data.category === 'waterway' ||
        (data.category === 'natural' && data.type === 'water'))
        ? data.name
        : undefined;

    let landmark: string | undefined;
    const isMajorPoiCategory =
      (data.category === 'tourism' &&
        (data.type === 'museum' ||
          data.type === 'attraction' ||
          data.type === 'gallery' ||
          data.type === 'theme_park' ||
          data.type === 'zoo' ||
          data.type === 'viewpoint')) ||
      (data.category === 'leisure' &&
        (data.type === 'park' ||
          data.type === 'garden' ||
          data.type === 'playground' ||
          data.type === 'pitch' ||
          data.type === 'stadium' ||
          data.type === 'sports_centre')) ||
      data.category === 'historic' ||
      data.category === 'railway' ||
      data.category === 'aeroway' ||
      (data.category === 'place' && data.type === 'square') ||
      (data.category === 'shop' &&
        (data.type === 'mall' || data.type === 'department_store' || data.type === 'supermarket')) ||
      (data.category === 'amenity' &&
        (data.type === 'university' ||
          data.type === 'college' ||
          data.type === 'school' ||
          data.type === 'kindergarten' ||
          data.type === 'hospital' ||
          data.type === 'clinic' ||
          data.type === 'doctors' ||
          data.type === 'pharmacy' ||
          data.type === 'library' ||
          data.type === 'museum' ||
          data.type === 'theatre' ||
          data.type === 'arts_centre' ||
          data.type === 'marketplace' ||
          data.type === 'townhall' ||
          data.type === 'community_centre' ||
          data.type === 'post_office' ||
          data.type === 'police' ||
          data.type === 'place_of_worship' ||
          data.type === 'bus_station' ||
          data.type === 'ferry_terminal'));

    if (data.name && isMajorPoiCategory && data.name !== road && data.name !== bridge) {
      landmark = data.name;
    }

    const buildingName =
      data.name &&
      !landmark &&
      !bridge &&
      !waterway &&
      data.name !== road &&
      (data.category === 'building' ||
        data.category === 'office' ||
        data.category === 'shop' ||
        data.category === 'barrier' ||
        data.category === 'entrance' ||
        (data.category === 'highway' && data.type === 'bus_stop'))
        ? data.name
        : undefined;

    return {
      road: road ? toTraditionalPlaceName(road) : undefined,
      neighborhood: neighborhood ? toTraditionalPlaceName(neighborhood) : undefined,
      subdistrict: subdistrict ? toTraditionalPlaceName(subdistrict) : undefined,
      landmark: landmark ? toTraditionalPlaceName(landmark) : undefined,
      buildingName: buildingName ? toTraditionalPlaceName(buildingName) : undefined,
      bridge: bridge ? toTraditionalPlaceName(bridge) : undefined,
      waterway: waterway ? toTraditionalPlaceName(waterway) : undefined,
    };
  } catch {
    return null;
  }
}

async function queryPhotonReverse(lat: number, lon: number): Promise<ReverseGeocodePlace | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`,
      {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = (await res.json()) as {
      features?: Array<{
        properties?: {
          name?: string;
          street?: string;
          district?: string;
          locality?: string;
          suburb?: string;
          osm_key?: string;
          osm_value?: string;
        };
      }>;
    };

    const features = json.features ?? [];
    if (features.length === 0) return null;

    let road: string | undefined;
    let neighborhood: string | undefined;
    let subdistrict: string | undefined;
    let landmark: string | undefined;
    let buildingName: string | undefined;
    let bridge: string | undefined;
    let waterway: string | undefined;

    for (const feat of features) {
      const props = feat.properties;
      if (!props) continue;
      if (!road) {
        road = props.street || (props.osm_key === 'highway' && props.osm_value !== 'bus_stop' ? props.name : undefined);
      }
      if (!neighborhood) {
        neighborhood = props.locality || props.district;
      }
      if (!subdistrict) {
        subdistrict = props.suburb;
      }
      if (!bridge && props.name && ((props.osm_key === 'man_made' && (props.osm_value === 'bridge' || props.osm_value === 'pier')) || /(?:橋|大橋|碼頭)$/.test(props.name))) {
        bridge = props.name;
      }
      if (!waterway && props.name && (props.osm_key === 'waterway' || (props.osm_key === 'natural' && props.osm_value === 'water'))) {
        waterway = props.name;
      }
      const isPoi =
        props.osm_key === 'tourism' ||
        props.osm_key === 'leisure' ||
        props.osm_key === 'historic' ||
        props.osm_key === 'railway' ||
        props.osm_key === 'aeroway' ||
        props.osm_key === 'amenity' ||
        props.osm_key === 'shop';
      if (!landmark && isPoi && props.name && props.name !== road && props.name !== bridge) {
        landmark = props.name;
      } else if (
        !buildingName &&
        props.name &&
        props.name !== road &&
        props.name !== bridge &&
        (props.osm_key === 'building' ||
          props.osm_key === 'office' ||
          (props.osm_key === 'highway' && props.osm_value === 'bus_stop'))
      ) {
        buildingName = props.name;
      }
    }

    return {
      road: road ? toTraditionalPlaceName(road) : undefined,
      neighborhood: neighborhood ? toTraditionalPlaceName(neighborhood) : undefined,
      subdistrict: subdistrict ? toTraditionalPlaceName(subdistrict) : undefined,
      landmark: landmark ? toTraditionalPlaceName(landmark) : undefined,
      buildingName: buildingName ? toTraditionalPlaceName(buildingName) : undefined,
      bridge: bridge ? toTraditionalPlaceName(bridge) : undefined,
      waterway: waterway ? toTraditionalPlaceName(waterway) : undefined,
    };
  } catch {
    return null;
  }
}

export async function reverseGeocodeStationPlace(
  lat: number,
  lon: number
): Promise<ReverseGeocodePlace | null> {
  const exactKey = `${lat.toFixed(4)}_${lon.toFixed(4)}`;
  const cellKey = tightGeoCellKey(lat, lon);
  if (reverseGeocodeCache.has(exactKey)) {
    return reverseGeocodeCache.get(exactKey) ?? null;
  }
  const existingFlight = reverseGeocodeInFlight.get(exactKey);
  if (existingFlight) return existingFlight;

  const task = (async (): Promise<ReverseGeocodePlace | null> => {
    const nom = await queryNominatimReverse(lat, lon);
    let merged: ReverseGeocodePlace | null = nom ? { ...nom } : null;

    if (!merged || (!merged.road && !merged.neighborhood && !merged.landmark && !merged.buildingName && !merged.bridge)) {
      const photon = await queryPhotonReverse(lat, lon);
      if (photon) {
        merged = {
          road: merged?.road || photon.road,
          neighborhood: merged?.neighborhood || photon.neighborhood,
          subdistrict: merged?.subdistrict || photon.subdistrict,
          landmark: merged?.landmark || photon.landmark,
          buildingName: merged?.buildingName || photon.buildingName,
          bridge: merged?.bridge || photon.bridge,
          waterway: merged?.waterway || photon.waterway,
        };
      }
    }

    if (
      merged &&
      !merged.road &&
      !merged.neighborhood &&
      !merged.subdistrict &&
      !merged.landmark &&
      !merged.buildingName &&
      !merged.bridge &&
      !merged.waterway
    ) {
      merged = null;
    }

    reverseGeocodeCache.set(exactKey, merged);
    if (merged || !reverseGeocodeCellCache.has(cellKey)) {
      reverseGeocodeCellCache.set(cellKey, merged);
    }
    reverseGeocodeInFlight.delete(exactKey);
    return merged;
  })();

  reverseGeocodeInFlight.set(exactKey, task);
  return task;
}

export function prefetchReverseGeocodePlace(
  lat: number,
  lon: number,
  onReady?: () => void
): void {
  const exactKey = `${lat.toFixed(4)}_${lon.toFixed(4)}`;
  if (reverseGeocodeCache.has(exactKey) || reverseGeocodeInFlight.has(exactKey)) return;
  reverseGeocodeStationPlace(lat, lon).then((res) => {
    if (res && onReady) onReady();
  });
}

export interface SpatialRoadSeg {
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tier: 'highway' | 'arterial' | 'secondary' | 'local';
  isBridge?: boolean;
}

export interface SpatialPlaceItem {
  name: string;
  x: number;
  y: number;
  distM: number;
  category: 'building' | 'facility' | 'landmark' | 'bridge' | 'waterway' | 'neighborhood' | 'transit';
  isMajorCivic?: boolean;
}

export interface SpatialContext500m {
  lat: number;
  lon: number;
  roads: SpatialRoadSeg[];
  places: SpatialPlaceItem[];
}

const spatialContext500Cache = new Map<string, SpatialContext500m | null>();
const spatialContext500InFlight = new Map<string, Promise<SpatialContext500m | null>>();

function spatial500CellKey(lat: number, lon: number): string {
  // ~75m micro-grid cell so shifting a short block along any street yields distinct local context
  const qLat = Math.round(lat / 0.0007) * 0.0007;
  const qLon = Math.round(lon / 0.0007) * 0.0007;
  return `${qLat.toFixed(4)}_${qLon.toFixed(4)}`;
}

export function getCachedSpatialContext500m(lat: number, lon: number): SpatialContext500m | null {
  const exact = spatialContext500Cache.get(spatial500CellKey(lat, lon));
  if (exact) return exact;

  // Tight 120m neighbor reuse while preserving high spatial variation density
  const baseLat = Math.round(lat / 0.0007);
  const baseLon = Math.round(lon / 0.0007);
  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLon = -1; dLon <= 1; dLon++) {
      if (dLat === 0 && dLon === 0) continue;
      const k = `${((baseLat + dLat) * 0.0007).toFixed(4)}_${((baseLon + dLon) * 0.0007).toFixed(4)}`;
      const entry = spatialContext500Cache.get(k);
      if (entry && haversineKm(lat, lon, entry.lat, entry.lon) <= 0.12) {
        return entry;
      }
    }
  }
  return null;
}

/**
 * High-resolution 0-150m / 150-350m / 350-600m Overpass micro-spatial query.
 * Fetches close buildings, gates/entrances, bus stops, alleys, clinics, schools, parks,
 * markets, temples, bridges/culverts, waterways, and cross streets around the exact click point.
 */
export async function fetchSpatialContext500m(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number
): Promise<SpatialContext500m | null> {
  const key = spatial500CellKey(lat, lon);
  if (spatialContext500Cache.has(key)) {
    return spatialContext500Cache.get(key) ?? null;
  }
  const inflight = spatialContext500InFlight.get(key);
  if (inflight) return inflight;

  const qLat = Math.round(lat / 0.0007) * 0.0007;
  const qLon = Math.round(lon / 0.0007) * 0.0007;
  const query = `
[out:json][timeout:6];
(
  way(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["highway"]["name"];
  nwr(around:240,${qLat.toFixed(5)},${qLon.toFixed(5)})["building"]["name"];
  node(around:240,${qLat.toFixed(5)},${qLon.toFixed(5)})["barrier"="gate"]["name"];
  node(around:240,${qLat.toFixed(5)},${qLon.toFixed(5)})["entrance"]["name"];
  node(around:320,${qLat.toFixed(5)},${qLon.toFixed(5)})["highway"="bus_stop"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["amenity"~"hospital|clinic|doctors|pharmacy|university|college|school|kindergarten|library|museum|theatre|arts_centre|exhibition_centre|conference_centre|convention_centre|marketplace|townhall|community_centre|social_facility|post_office|police|place_of_worship|bus_station|ferry_terminal"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["leisure"~"park|garden|playground|pitch|stadium|sports_centre"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["tourism"~"museum|attraction|gallery|theme_park|zoo|viewpoint|exhibition_centre"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["historic"]["name"];
  nwr(around:450,${qLat.toFixed(5)},${qLon.toFixed(5)})["shop"~"mall|department_store|supermarket"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["man_made"~"bridge|pier"]["name"];
  way(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["bridge"]["name"];
  way(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["tunnel"="culvert"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["railway"~"station|halt|tram_stop"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["aeroway"="terminal"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["waterway"~"river|canal|stream|ditch|drain"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["natural"="water"]["name"];
  nwr(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["place"~"neighbourhood|quarter|suburb|village|hamlet|town|square|locality|city_block"]["name"];
  way(around:600,${qLat.toFixed(5)},${qLon.toFixed(5)})["landuse"~"residential|commercial|retail"]["name"];
);
out body center 1100;
>;
out skel qt;
`.trim();

  const task = (async (): Promise<SpatialContext500m | null> => {
    const endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];
    for (const url of endpoints) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;

        const json = (await res.json()) as {
          elements: Array<{
            type: 'node' | 'way' | 'relation';
            id: number;
            lat?: number;
            lon?: number;
            center?: { lat: number; lon: number };
            nodes?: number[];
            tags?: Record<string, string>;
          }>;
        };

        const nodeMap = new Map<number, { x: number; y: number }>();
        for (const el of json.elements) {
          if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
            nodeMap.set(el.id, latLonToWorld(el.lat, el.lon, bounds, mapWidth, mapHeight));
          }
        }

        const roads: SpatialRoadSeg[] = [];
        const places: SpatialPlaceItem[] = [];
        const seenPlace = new Set<string>();

        for (const el of json.elements) {
          const tags = el.tags;
          if (!tags) continue;
          const elLat = el.lat ?? el.center?.lat;
          const elLon = el.lon ?? el.center?.lon;

          if (tags.highway && tags.highway !== 'bus_stop' && tags.name && el.type === 'way' && el.nodes && el.nodes.length >= 2) {
            const rawName = tags['name:zh-Hant'] || tags['name:zh-TW'] || tags['name:zh'] || tags.name;
            const rName = rawName ? toTraditionalPlaceName(rawName) : '';
            const bridgeTag = tags['bridge:name'] || (tags.bridge ? rName : '');
            const isPrimary = tags.highway === 'motorway' || tags.highway === 'trunk' || tags.highway === 'primary';
            const tier: SpatialRoadSeg['tier'] =
              tags.highway === 'motorway' || tags.highway === 'trunk'
                ? 'highway'
                : isPrimary
                ? 'arterial'
                : tags.highway === 'secondary'
                ? 'secondary'
                : 'local';

            for (let i = 0; i < el.nodes.length - 1; i++) {
              const p1 = nodeMap.get(el.nodes[i]);
              const p2 = nodeMap.get(el.nodes[i + 1]);
              if (!p1 || !p2) continue;
              roads.push({
                name: rName,
                x1: p1.x,
                y1: p1.y,
                x2: p2.x,
                y2: p2.y,
                tier,
                isBridge: Boolean(tags.bridge),
              });
            }

            if (bridgeTag && elLat !== undefined && elLon !== undefined) {
              const bName = toTraditionalPlaceName(bridgeTag);
              if (/(?:橋|大橋|立交橋|陸橋|渡|涵洞)$/.test(bName) && !seenPlace.has(`bridge_${bName}`)) {
                seenPlace.add(`bridge_${bName}`);
                const pt = latLonToWorld(elLat, elLon, bounds, mapWidth, mapHeight);
                places.push({
                  name: bName,
                  x: pt.x,
                  y: pt.y,
                  distM: haversineKm(lat, lon, elLat, elLon) * 1000,
                  category: 'bridge',
                });
              }
            }
            continue;
          }

          if (elLat !== undefined && elLon !== undefined && tags.name) {
            const rawName = tags['name:zh-Hant'] || tags['name:zh-TW'] || tags['name:zh'] || tags.name;
            const tName = rawName ? toTraditionalPlaceName(rawName).trim() : '';
            if (!tName || tName.length < 2 || tName.length > 32) continue;

            let category: SpatialPlaceItem['category'] = 'neighborhood';
            const majorCivic = isMajorCivicOsmTags(tags);
            if (tags.highway === 'bus_stop' || tags.amenity === 'bus_station' || tags.railway === 'tram_stop') {
              category = 'transit';
              registerLocalOsmPlace(tName, elLat, elLon, 'transit');
            } else if (tags.man_made === 'bridge' || tags.man_made === 'pier' || tags.bridge || tags.tunnel === 'culvert' || /(?:橋|大橋|碼頭|渡口)$/.test(tName)) {
              category = 'bridge';
            } else if (tags.waterway || tags.natural === 'water') {
              category = 'waterway';
            } else if (tags.barrier === 'gate' || tags.entrance || (tags.building && !tags.amenity && !tags.leisure && !tags.tourism && !tags.historic)) {
              category = 'building';
              registerLocalOsmPlace(tName, elLat, elLon, 'facility');
            } else {
              const kind = classifyOsmPlaceKind(tags);
              category = kind;
              registerLocalOsmPlace(tName, elLat, elLon, kind);
            }

            const dedupe = `${category}_${tName}`;
            if (!seenPlace.has(dedupe)) {
              seenPlace.add(dedupe);
              const pt = latLonToWorld(elLat, elLon, bounds, mapWidth, mapHeight);
              places.push({
                name: tName,
                x: pt.x,
                y: pt.y,
                distM: haversineKm(lat, lon, elLat, elLon) * 1000,
                category,
                isMajorCivic: majorCivic,
              });
            }
          }
        }

        places.sort((a, b) => a.distM - b.distM);
        const ctx: SpatialContext500m = { lat: qLat, lon: qLon, roads, places };
        spatialContext500Cache.set(key, ctx);
        spatialContext500InFlight.delete(key);
        return ctx;
      } catch {
        // try next mirror
      }
    }
    spatialContext500InFlight.delete(key);
    return null;
  })();

  spatialContext500InFlight.set(key, task);
  return task;
}

export function prefetchSpatialContext500m(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number
): void {
  const key = spatial500CellKey(lat, lon);
  if (spatialContext500Cache.has(key) || spatialContext500InFlight.has(key)) return;
  void fetchSpatialContext500m(lat, lon, bounds, mapWidth, mapHeight);
}

const localStreetsCache = new Map<string, RoadSegment[]>();
const localStreetsInFlight = new Map<string, Promise<RoadSegment[]>>();

/**
 * Loads dense local OSM roads & local POIs/neighborhoods/bus-stops for a quantized 0.06° (~6.6km)
 * tile anywhere in China so every region has dense (~100m) meaningful station names like Shanghai.
 */
export async function fetchLocalOverpassStreets(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  mapWidth: number,
  mapHeight: number
): Promise<RoadSegment[]> {
  const qLat = Math.round(lat / 0.06) * 0.06;
  const qLon = Math.round(lon / 0.06) * 0.06;
  const key = `${qLat.toFixed(2)}_${qLon.toFixed(2)}`;
  const cached = localStreetsCache.get(key);
  if (cached) return cached;
  const inflight = localStreetsInFlight.get(key);
  if (inflight) return inflight;

  const dLat = 0.045;
  const dLon = 0.055;
  const query = `
[out:json][timeout:10];
(
  way["highway"~"motorway|trunk|primary|secondary|tertiary"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  way["highway"~"residential|unclassified"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["place"~"neighbourhood|quarter|suburb|town|village|hamlet"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["amenity"~"university|college|hospital|library|theatre|arts_centre|exhibition_centre|conference_centre|townhall|place_of_worship|bus_station"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["tourism"~"museum|attraction|gallery|theme_park|zoo|exhibition_centre"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["historic"~"monument|memorial|palace|temple|city_gate|ruins"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["railway"~"station|halt"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["leisure"~"park|stadium|sports_centre"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["shop"~"mall|department_store"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  nwr["building"~"public|civic|stadium|train_station|hospital|university"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  way["landuse"="residential"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
  node["highway"="bus_stop"]["name"](${qLat - dLat},${qLon - dLon},${qLat + dLat},${qLon + dLon});
);
out body center 3200;
>;
out skel qt;
`.trim();

  const task = (async (): Promise<RoadSegment[]> => {
    const endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];
    for (const url of endpoints) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;

        const json = (await res.json()) as {
          elements: Array<{
            type: 'node' | 'way' | 'relation';
            id: number;
            lat?: number;
            lon?: number;
            center?: { lat: number; lon: number };
            nodes?: number[];
            tags?: Record<string, string>;
          }>;
        };

        const nodeMap = new Map<number, { x: number; y: number }>();
        for (const el of json.elements) {
          if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
            nodeMap.set(el.id, latLonToWorld(el.lat, el.lon, bounds, mapWidth, mapHeight));
          }
        }

        const roads: RoadSegment[] = [];
        for (const el of json.elements) {
          const elLat = el.lat ?? el.center?.lat;
          const elLon = el.lon ?? el.center?.lon;
          if (elLat !== undefined && elLon !== undefined && el.tags?.name && !el.tags.highway) {
            const rawPlace =
              el.tags['name:zh-Hant'] || el.tags['name:zh-TW'] || el.tags['name:zh'] || el.tags.name;
            const tName = rawPlace ? toTraditionalPlaceName(rawPlace) : '';
            if (tName && tName.length >= 2 && tName.length <= 32) {
              registerLocalOsmPlace(tName, elLat, elLon, classifyOsmPlaceKind(el.tags));
            }
          } else if (
            el.type === 'node' &&
            elLat !== undefined &&
            elLon !== undefined &&
            el.tags?.highway === 'bus_stop' &&
            el.tags?.name
          ) {
            const rawBus =
              el.tags['name:zh-Hant'] || el.tags['name:zh-TW'] || el.tags['name:zh'] || el.tags.name;
            const bName = rawBus ? toTraditionalPlaceName(rawBus) : '';
            if (bName && bName.length >= 2 && bName.length <= 16) {
              registerLocalOsmPlace(bName, elLat, elLon, 'transit');
            }
          }

          if (el.type !== 'way' || !el.nodes || el.nodes.length < 2 || !el.tags?.highway) continue;
          const rawName =
            el.tags['name:zh-Hant'] ||
            el.tags['name:zh-TW'] ||
            el.tags['name:zh'] ||
            el.tags.name ||
            el.tags.ref ||
            '';
          const roadName = rawName ? toTraditionalPlaceName(rawName) : '';
          const isPrimary =
            el.tags.highway === 'motorway' ||
            el.tags.highway === 'trunk' ||
            el.tags.highway === 'primary';
          for (let i = 0; i < el.nodes.length - 1; i++) {
            const p1 = nodeMap.get(el.nodes[i]);
            const p2 = nodeMap.get(el.nodes[i + 1]);
            if (!p1 || !p2) continue;
            roads.push({
              id: `osm_loc_${el.id}_${i}`,
              name: roadName,
              x1: p1.x,
              y1: p1.y,
              x2: p2.x,
              y2: p2.y,
              tier:
                el.tags.highway === 'motorway' || el.tags.highway === 'trunk'
                  ? 'highway'
                  : isPrimary
                  ? 'arterial'
                  : el.tags.highway === 'residential' || el.tags.highway === 'tertiary'
                  ? 'local'
                  : 'secondary',
              isArterial: isPrimary,
              capacity:
                el.tags.highway === 'motorway' || el.tags.highway === 'trunk'
                  ? 1800
                  : isPrimary
                  ? 1200
                  : 800,
              saturation: 0.14 + ((el.id % 25) / 100),
            });
          }
        }

        localStreetsCache.set(key, roads);
        localStreetsInFlight.delete(key);
        return roads;
      } catch {
        // try fallback mirror
      }
    }
    localStreetsInFlight.delete(key);
    return [];
  })();

  localStreetsInFlight.set(key, task);
  return task;
}

export const POP_HEATMAP_STOPS: Array<{ t: number; r: number; g: number; b: number; a: number }> = [
  { t: 0.0, r: 248, g: 245, b: 235, a: 0 },   // Sparse countryside: completely transparent
  { t: 0.14, r: 253, g: 230, b: 138, a: 54 }, // #FDE68A Soft Feathered Gold
  { t: 0.34, r: 251, g: 191, b: 36, a: 96 },  // #FBBF24 Warm Amber
  { t: 0.54, r: 249, g: 115, b: 22, a: 132 }, // #F97316 Soft Tangerine
  { t: 0.74, r: 239, g: 68, b: 68, a: 162 },  // #EF4444 Restrained Coral-Red
  { t: 0.90, r: 192, g: 38, b: 211, a: 184 }, // #C026D3 Soft Magenta Halo
  { t: 1.0, r: 126, g: 34, b: 206, a: 204 },  // #7E22CE Translucent Core (60k+/km²)
];

function buildPopHeatmapLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let lo = POP_HEATMAP_STOPS[0];
    let hi = POP_HEATMAP_STOPS[POP_HEATMAP_STOPS.length - 1];
    for (let s = 0; s < POP_HEATMAP_STOPS.length - 1; s++) {
      if (t >= POP_HEATMAP_STOPS[s].t && t <= POP_HEATMAP_STOPS[s + 1].t) {
        lo = POP_HEATMAP_STOPS[s];
        hi = POP_HEATMAP_STOPS[s + 1];
        break;
      }
    }
    const span = Math.max(1e-6, hi.t - lo.t);
    const k = Math.max(0, Math.min(1, (t - lo.t) / span));
    const idx = i * 4;
    lut[idx] = Math.round(lo.r + (hi.r - lo.r) * k);
    lut[idx + 1] = Math.round(lo.g + (hi.g - lo.g) * k);
    lut[idx + 2] = Math.round(lo.b + (hi.b - lo.b) * k);
    lut[idx + 3] = Math.round(lo.a + (hi.a - lo.a) * k);
  }
  return lut;
}

const POP_HEATMAP_LUT = buildPopHeatmapLut();

const baselineCellTotalsMap = new WeakMap<CityCell[], Float32Array>();

export function registerCityCellsBaseline(cells: CityCell[]): Float32Array {
  const arr = new Float32Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    arr[i] = cells[i].population + cells[i].jobs;
  }
  baselineCellTotalsMap.set(cells, arr);
  return arr;
}

let worldpopHiResCache: Float32Array | null = null;
let worldpopHiResPromise: Promise<Float32Array | null> | null = null;

export function isWorldPopHiResReady(): boolean {
  return worldpopHiResCache !== null;
}

function smoothGrid5Tap(src: Float32Array, width: number, height: number, passes: number): Float32Array {
  const a = new Float32Array(src);
  const b = new Float32Array(src.length);
  const w0 = 0.44;
  const w1 = 0.2;
  const w2 = 0.08;

  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const xm2 = x >= 2 ? x - 2 : 0;
        const xm1 = x >= 1 ? x - 1 : 0;
        const xp1 = x + 1 < width ? x + 1 : width - 1;
        const xp2 = x + 2 < width ? x + 2 : width - 1;
        b[rowOff + x] =
          a[rowOff + xm2] * w2 +
          a[rowOff + xm1] * w1 +
          a[rowOff + x] * w0 +
          a[rowOff + xp1] * w1 +
          a[rowOff + xp2] * w2;
      }
    }
    for (let y = 0; y < height; y++) {
      const ym2 = (y >= 2 ? y - 2 : 0) * width;
      const ym1 = (y >= 1 ? y - 1 : 0) * width;
      const y0 = y * width;
      const yp1 = (y + 1 < height ? y + 1 : height - 1) * width;
      const yp2 = (y + 2 < height ? y + 2 : height - 1) * width;
      for (let x = 0; x < width; x++) {
        a[y0 + x] =
          b[ym2 + x] * w2 +
          b[ym1 + x] * w1 +
          b[y0 + x] * w0 +
          b[yp1 + x] * w1 +
          b[yp2 + x] * w2;
      }
    }
  }
  return a;
}

/**
 * Asynchronously loads and pre-smooths the real WorldPop 2020 1km UN-adjusted spatial raster
 * (/assets/worldpop_yrd_2020.png, 636x936) in Web Mercator game coordinates.
 */
export function preloadWorldPopHiRes(onLoaded?: () => void): Float32Array | null {
  if (worldpopHiResCache) return worldpopHiResCache;
  if (typeof window === 'undefined' || typeof Image === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  if (!worldpopHiResPromise) {
    worldpopHiResPromise = new Promise<Float32Array | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = WORLDPOP_HI_WIDTH;
          c.height = WORLDPOP_HI_HEIGHT;
          const ctx = c.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, WORLDPOP_HI_WIDTH, WORLDPOP_HI_HEIGHT);
          const rgba = ctx.getImageData(0, 0, WORLDPOP_HI_WIDTH, WORLDPOP_HI_HEIGHT).data;
          const raw = new Float32Array(WORLDPOP_HI_WIDTH * WORLDPOP_HI_HEIGHT);
          for (let i = 0; i < raw.length; i++) {
            raw[i] = rgba[i * 4] / 255;
          }
          worldpopHiResCache = smoothGrid5Tap(raw, WORLDPOP_HI_WIDTH, WORLDPOP_HI_HEIGHT, 2);
          resolve(worldpopHiResCache);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = '/assets/worldpop_yrd_2020.png';
    });
  }

  if (onLoaded) {
    worldpopHiResPromise.then((res) => {
      if (res) onLoaded();
    });
  }
  return null;
}

let worldpopSyncFallbackCache: Float32Array | null = null;
function getSmoothedWorldPopSyncFallback(): Float32Array {
  if (worldpopSyncFallbackCache) return worldpopSyncFallbackCache;
  const q = getWorldPopCellQ();
  const raw = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) raw[i] = q[i] / 255;
  worldpopSyncFallbackCache = smoothGrid5Tap(raw, WORLDPOP_CELL_COLS, WORLDPOP_CELL_ROWS, 2);
  return worldpopSyncFallbackCache;
}

function sampleBilinear(
  grid: Float32Array,
  gw: number,
  gh: number,
  uNorm: number,
  vNorm: number
): number {
  const gx = Math.max(0, Math.min(gw - 1.0001, uNorm * gw - 0.5));
  const gy = Math.max(0, Math.min(gh - 1.0001, vNorm * gh - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const row0 = y0 * gw;
  const row1 = y1 * gw;
  return (
    (grid[row0 + x0] * (1 - fx) + grid[row0 + x1] * fx) * (1 - fy) +
    (grid[row1 + x0] * (1 - fx) + grid[row1 + x1] * fx) * fy
  );
}

export function getCellsPopulationChecksum(cells: CityCell[]): number {
  let sum = cells.length;
  for (let i = 0; i < cells.length; i += 19) {
    sum += cells[i].population + cells[i].jobs;
  }
  return Math.round(sum / 500);
}

/**
 * Generates an ultra-smooth, WorldPop 2020-grounded continuous density heatmap canvas:
 * White/Cream (#FFF8E0, 0) -> Yellow -> Orange -> Red -> Magenta -> Deep Purple (#4C1D95, 60k+/km²).
 * Every non-water land pixel receives continuous color coverage (zero blank land holes),
 * while water pixels feather cleanly to transparent at coastlines and riverbanks.
 */
export function buildPopulationHeatmapCanvas(cityMap: CityMap): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cols = cityMap.cols;
  const rows = cityMap.rows;
  if (cols <= 1 || rows <= 1 || cityMap.cells.length === 0) return null;

  const n = cols * rows;
  const baseline = baselineCellTotalsMap.get(cityMap.cells) ?? registerCityCellsBaseline(cityMap.cells);

  const landRaw = new Float32Array(n);
  const deltaRaw = new Float32Array(n);

  for (let i = 0; i < cityMap.cells.length && i < n; i++) {
    const c = cityMap.cells[i];
    if (c.terrain === 'water') {
      landRaw[i] = 0;
      deltaRaw[i] = 0;
    } else {
      landRaw[i] = 1;
      deltaRaw[i] = Math.max(0, c.population + c.jobs - (baseline[i] ?? 0));
    }
  }

  const deltaSmooth = smoothGrid5Tap(deltaRaw, cols, rows, 3);

  const useHiRes = worldpopHiResCache !== null;
  const baseGrid = useHiRes ? worldpopHiResCache! : getSmoothedWorldPopSyncFallback();
  const baseW = useHiRes ? WORLDPOP_HI_WIDTH : WORLDPOP_CELL_COLS;
  const baseH = useHiRes ? WORLDPOP_HI_HEIGHT : WORLDPOP_CELL_ROWS;

  // 4x upscaling (848x1248, ~790m/px) paired with vector coastline & river/lake masking
  const upScale = 4;
  const outW = cols * upScale;
  const outH = rows * upScale;
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let vectorMaskData: Uint8ClampedArray | null = null;
  if (cityMap.districts.length > 0 && cityMap.width > 0 && cityMap.height > 0) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = outW;
    maskCanvas.height = outH;
    const maskCtx = maskCanvas.getContext('2d');
    if (maskCtx) {
      const sx = outW / cityMap.width;
      const sy = outH / cityMap.height;
      maskCtx.clearRect(0, 0, outW, outH);
      maskCtx.fillStyle = '#ffffff';

      const traceWorldRing = (ring: { x: number; y: number }[]) => {
        if (ring.length < 3) return;
        maskCtx.moveTo(ring[0].x * sx, ring[0].y * sy);
        for (let i = 1; i < ring.length; i++) {
          maskCtx.lineTo(ring[i].x * sx, ring[i].y * sy);
        }
        maskCtx.closePath();
      };

      maskCtx.beginPath();
      for (const d of cityMap.districts) {
        const rings = d.polygons ?? (d.polygon ? [d.polygon] : []);
        for (const ring of rings) traceWorldRing(ring);
      }
      for (const p of cityMap.provinces ?? []) {
        if (p.loaded || !p.polygons) continue;
        for (const ring of p.polygons) traceWorldRing(ring);
      }
      maskCtx.fill();

      // Carve out inland lakes and variable-width rivers/estuaries cleanly (preserving inner islands via evenodd)
      maskCtx.globalCompositeOperation = 'destination-out';
      for (const wp of cityMap.waterPolygons ?? []) {
        maskCtx.beginPath();
        traceWorldRing(wp.points);
        if (wp.holes && wp.holes.length > 0) {
          for (const h of wp.holes) traceWorldRing(h);
        }
        maskCtx.fill('evenodd');
      }
      maskCtx.beginPath();
      for (const rv of cityMap.rivers) {
        if (rv.skipPolylineWaterCheck) continue;
        const poly = riverPathToPolygonRing(rv);
        if (poly.length >= 3) traceWorldRing(poly);
      }
      maskCtx.fill();
      maskCtx.globalCompositeOperation = 'source-over';

      const featherCanvas = document.createElement('canvas');
      featherCanvas.width = outW;
      featherCanvas.height = outH;
      const fCtx = featherCanvas.getContext('2d');
      if (fCtx) {
        fCtx.filter = 'blur(1.1px)';
        fCtx.drawImage(maskCanvas, 0, 0);
        fCtx.filter = 'none';
        vectorMaskData = fCtx.getImageData(0, 0, outW, outH).data;
      } else {
        vectorMaskData = maskCtx.getImageData(0, 0, outW, outH).data;
      }
    }
  }

  const landSmooth = vectorMaskData ? null : smoothGrid5Tap(landRaw, cols, rows, 3);
  const img = ctx.createImageData(outW, outH);
  const px = img.data;

  for (let oy = 0; oy < outH; oy++) {
    const vNorm = (oy + 0.5) / outH;
    for (let ox = 0; ox < outW; ox++) {
      const uNorm = (ox + 0.5) / outW;
      const outIdx = (oy * outW + ox) * 4;

      let coastFade = 1;
      if (vectorMaskData) {
        const maskAlpha = vectorMaskData[outIdx + 3];
        if (maskAlpha <= 6) continue;
        coastFade = maskAlpha / 255;
      } else if (landSmooth) {
        const landFrac = sampleBilinear(landSmooth, cols, rows, uNorm, vNorm);
        if (landFrac <= 0.04) continue;
        coastFade = Math.min(1, Math.max(0, (landFrac - 0.04) * 1.45));
      }

      const baseNorm = sampleBilinear(baseGrid, baseW, baseH, uNorm, vNorm);
      const todDelta = sampleBilinear(deltaSmooth, cols, rows, uNorm, vNorm);
      const norm = Math.max(0, Math.min(1, baseNorm + Math.min(0.28, todDelta / 2600)));

      const lutIdx = Math.min(255, Math.max(0, Math.round(norm * 255))) * 4;
      px[outIdx] = POP_HEATMAP_LUT[lutIdx];
      px[outIdx + 1] = POP_HEATMAP_LUT[lutIdx + 1];
      px[outIdx + 2] = POP_HEATMAP_LUT[lutIdx + 2];
      px[outIdx + 3] = Math.round(POP_HEATMAP_LUT[lutIdx + 3] * coastFade);
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

export interface BuildingGeoJsonFeature {
  type: 'Feature';
  properties: {
    tier: 'podium' | 'shaft' | 'crown' | 'roof_accent';
    kind: BuildingModel['kind'];
    height: number;
    baseHeight: number;
    lit: number;
    tone: number;
  };
  geometry: {
    type: 'Polygon';
    coordinates: number[][][];
  };
}

export interface BuildingGeoJsonCollection {
  type: 'FeatureCollection';
  features: BuildingGeoJsonFeature[];
}

const buildingsGeoJsonCache = new WeakMap<
  CityMap,
  { bCount: number; rCount: number; data: BuildingGeoJsonCollection }
>();

function rotatedBoxLonLatRing(
  cx: number,
  cy: number,
  w: number,
  d: number,
  angle: number,
  geo: GeoBounds,
  mapW: number,
  mapH: number
): number[][] {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  const ring: number[][] = [];
  for (const [lx, ly] of corners) {
    const wx = cx + lx * cos - ly * sin;
    const wy = cy + lx * sin + ly * cos;
    const ll = worldToLatLon(wx, wy, geo, mapW, mapH);
    ring.push([ll.lon, ll.lat]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

/**
 * Generates multi-tier stepped 3D architectural GeoJSON polygons (podium + shaft + setback tower + lit crown)
 * filtered against roads and water channels for crisp MapLibre WebGL fill-extrusion rendering.
 */
export function buildBuildingsGeoJson(cityMap: CityMap): BuildingGeoJsonCollection {
  if (!cityMap.geoBounds || cityMap.buildings.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  const cached = buildingsGeoJsonCache.get(cityMap);
  if (
    cached &&
    cached.bCount === cityMap.buildings.length &&
    cached.rCount === cityMap.roads.length
  ) {
    return cached.data;
  }

  const geo = cityMap.geoBounds;
  const mapW = cityMap.width;
  const mapH = cityMap.height;

  // Spatial hash of major roads so buildings stay strictly outside street carriageways
  const ROAD_GRID = 4;
  const roadGrid = new Map<number, Array<{ x1: number; y1: number; x2: number; y2: number; pad: number }>>();
  for (const r of cityMap.roads) {
    if (r.tier === 'local') continue;
    const pad = r.tier === 'highway' ? 0.58 : r.tier === 'arterial' ? 0.44 : 0.30;
    const pts = r.points && r.points.length >= 2 ? r.points : [{ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y2 }];
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const seg = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, pad };
      const minGx = Math.floor((Math.min(p1.x, p2.x) - pad) / ROAD_GRID);
      const maxGx = Math.floor((Math.max(p1.x, p2.x) + pad) / ROAD_GRID);
      const minGy = Math.floor((Math.min(p1.y, p2.y) - pad) / ROAD_GRID);
      const maxGy = Math.floor((Math.max(p1.y, p2.y) + pad) / ROAD_GRID);
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gy = minGy; gy <= maxGy; gy++) {
          const k = (gx + 5000) * 16384 + (gy + 5000);
          let arr = roadGrid.get(k);
          if (!arr) {
            arr = [];
            roadGrid.set(k, arr);
          }
          arr.push(seg);
        }
      }
    }
  }

  const hitsMajorRoad = (px: number, py: number, extraPad: number): boolean => {
    if (roadGrid.size === 0) return false;
    const gx = Math.floor(px / ROAD_GRID);
    const gy = Math.floor(py / ROAD_GRID);
    const k = (gx + 5000) * 16384 + (gy + 5000);
    const arr = roadGrid.get(k);
    if (!arr) return false;
    for (const s of arr) {
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq === 0 ? 0 : ((px - s.x1) * dx + (py - s.y1) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
      if (d < s.pad + extraPad) return true;
    }
    return false;
  };

  const features: BuildingGeoJsonFeature[] = [];
  for (let i = 0; i < cityMap.buildings.length; i++) {
    const b = cityMap.buildings[i];
    const cx = b.x + b.w * 0.5;
    const cy = b.y + b.d * 0.5;
    const angle = b.angle ?? 0;

    if (hitsMajorRoad(cx, cy, Math.min(b.w, b.d) * 0.28)) continue;

    // Convert abstract height to architectural meters (low 12m warehouses -> 280m landmarks)
    const fullMeters = Math.max(12, Math.min(295, b.h * 2.35));
    const tone = ((i * 37 + Math.round(cx * 13 + cy * 7)) % 100) / 100;

    if ((b.kind === 'cbd' || b.kind === 'landmark') && fullMeters >= 62) {
      // Stepped architectural podium + main tower shaft + inset upper crown
      const podiumH = Math.round(Math.min(26, fullMeters * 0.19));
      const midH = Math.round(fullMeters * (b.kind === 'landmark' ? 0.72 : 0.84));

      features.push({
        type: 'Feature',
        properties: {
          tier: 'podium',
          kind: b.kind,
          height: podiumH,
          baseHeight: 0,
          lit: b.lit,
          tone,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [rotatedBoxLonLatRing(cx, cy, b.w * 1.16, b.d * 1.16, angle, geo, mapW, mapH)],
        },
      });

      features.push({
        type: 'Feature',
        properties: {
          tier: 'shaft',
          kind: b.kind,
          height: midH,
          baseHeight: podiumH,
          lit: b.lit,
          tone,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [rotatedBoxLonLatRing(cx, cy, b.w * 0.92, b.d * 0.92, angle, geo, mapW, mapH)],
        },
      });

      if (fullMeters > midH + 8) {
        features.push({
          type: 'Feature',
          properties: {
            tier: 'crown',
            kind: b.kind,
            height: Math.round(fullMeters),
            baseHeight: midH,
            lit: b.lit,
            tone,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [rotatedBoxLonLatRing(cx, cy, b.w * 0.66, b.d * 0.66, angle, geo, mapW, mapH)],
          },
        });
      }

      if (b.lit >= 0.58) {
        const capW = fullMeters > midH + 8 ? b.w * 0.68 : b.w * 0.94;
        const capD = fullMeters > midH + 8 ? b.d * 0.68 : b.d * 0.94;
        features.push({
          type: 'Feature',
          properties: {
            tier: 'roof_accent',
            kind: b.kind,
            height: Math.round(fullMeters) + 2.5,
            baseHeight: Math.round(fullMeters) - 1.5,
            lit: b.lit,
            tone,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [rotatedBoxLonLatRing(cx, cy, capW, capD, angle, geo, mapW, mapH)],
          },
        });
      }
    } else {
      // Residential slabs, civic mid-rises & industrial low-slung halls
      features.push({
        type: 'Feature',
        properties: {
          tier: 'shaft',
          kind: b.kind,
          height: Math.round(fullMeters),
          baseHeight: 0,
          lit: b.lit,
          tone,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [rotatedBoxLonLatRing(cx, cy, b.w, b.d, angle, geo, mapW, mapH)],
        },
      });
    }
  }

  const data: BuildingGeoJsonCollection = { type: 'FeatureCollection', features };
  buildingsGeoJsonCache.set(cityMap, {
    bCount: cityMap.buildings.length,
    rCount: cityMap.roads.length,
    data,
  });
  return data;
}

export const WORLDPOP_CHINA_MAIN_BOUNDS = {
  minLon: 73.0,
  maxLon: 135.5,
  minLat: 17.8,
  maxLat: 53.8,
} as const;

export const WORLDPOP_TW_BOUNDS = {
  minLon: 118.1,
  maxLon: 122.2,
  minLat: 21.7,
  maxLat: 26.5,
} as const;
