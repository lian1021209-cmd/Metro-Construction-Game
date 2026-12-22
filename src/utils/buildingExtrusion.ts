import type {
  FillExtrusionLayerSpecification,
  Map as MapLibreMap,
  StyleSpecification,
} from 'maplibre-gl';
import type { GeoPoint, MetroStation } from '../types/metro';
import { haversineDistanceMeters } from './geometry';

export const BUILDING_EXTRUSION_LAYER_ID = 'metroforge-buildings-3d';
/** MapLibre zoom 13.5 ≈ Leaflet zoom 14.5，于 Z15 起完整立体拉升并淡出低缩略层级 */
export const BUILDING_EXTRUSION_MIN_ML_ZOOM = 13.5;

export interface BuildingSourceInfo {
  source: string;
  sourceLayer: string;
}

export function detectBuildingSourceInfo(
  style: StyleSpecification
): BuildingSourceInfo | null {
  for (const layer of style.layers ?? []) {
    if (
      (layer.type === 'fill' || layer.type === 'fill-extrusion') &&
      'source' in layer &&
      'source-layer' in layer &&
      typeof layer.source === 'string' &&
      typeof layer['source-layer'] === 'string'
    ) {
      const lid = layer.id.toLowerCase();
      const sl = layer['source-layer'].toLowerCase();
      if (sl === 'buildings' || sl === 'building' || lid.includes('building')) {
        return {
          source: layer.source,
          sourceLayer: layer['source-layer'],
        };
      }
    }
  }
  return null;
}

export function buildRawBuildingHeightExpr(): unknown[] {
  return [
    'case',
    ['>', ['to-number', ['get', 'render_height'], 0], 0],
    ['to-number', ['get', 'render_height'], 0],
    ['>', ['to-number', ['get', 'height'], 0], 0],
    ['to-number', ['get', 'height'], 0],
    ['>', ['to-number', ['get', 'levels'], 0], 0],
    ['*', ['to-number', ['get', 'levels'], 0], 3.5],
    ['>', ['to-number', ['get', 'building:levels'], 0], 0],
    ['*', ['to-number', ['get', 'building:levels'], 0], 3.5],
    ['!=', ['feature-state', 'autoHeight'], null],
    ['to-number', ['feature-state', 'autoHeight'], 16],
    [
      '+',
      11,
      [
        '*',
        [
          '%',
          [
            'abs',
            [
              'coalesce',
              ['to-number', ['id'], 3],
              ['to-number', ['get', 'sort_rank'], 3],
              3,
            ],
          ],
          8,
        ],
        2.9,
      ],
    ],
  ];
}

export function buildExtrusionLayerSpec(
  source: string,
  sourceLayer: string
): FillExtrusionLayerSpecification {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawHeightExpr: any = buildRawBuildingHeightExpr();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawBaseExpr: any = [
    'coalesce',
    ['to-number', ['get', 'render_min_height'], 0],
    ['to-number', ['get', 'min_height'], 0],
    0,
  ];

  return {
    id: BUILDING_EXTRUSION_LAYER_ID,
    type: 'fill-extrusion',
    source,
    'source-layer': sourceLayer,
    minzoom: BUILDING_EXTRUSION_MIN_ML_ZOOM,
    layout: {
      visibility: 'none',
    },
    filter: [
      'all',
      ['!', ['has', 'hide_3d']],
      ['>=', ['coalesce', ['to-number', ['get', 'layer'], 0], 0], 0],
    ],
    paint: {
      // MapLibre 规范要求 zoom 表达式必须位于 interpolate/step 顶层，避免样式校验报错导致矢量底图回退或空白
      'fill-extrusion-base': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13.55,
        0,
        14.15,
        rawBaseExpr,
      ] as unknown as number,
      // 放大至 Z15（MapLibre z14）平滑拔地而起，拉远时无缝淡出回平面
      'fill-extrusion-height': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13.55,
        0,
        14.15,
        rawHeightExpr,
      ] as unknown as number,
      // 极简白色建筑美学：#e6e4de ~ #f0f0ed 随高度微弱递增，配合定向光源形成柔和顶/侧面明暗差
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        rawHeightExpr,
        8,
        '#e6e4de',
        24,
        '#ebe9e4',
        52,
        '#f0f0ed',
      ] as unknown as string,
      'fill-extrusion-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13.55,
        0,
        14.15,
        0.78,
      ],
      'fill-extrusion-vertical-gradient': true,
    },
  };
}

export function createOfflineWhiteStyle(backgroundColor = '#faf9f5'): StyleSpecification {
  return {
    version: 8,
    name: 'MetroForge Offline Canvas',
    sources: {},
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': backgroundColor,
          'background-opacity': 1,
        },
      },
    ],
  };
}

function estimatePolygonRingAreaAndCentroid(ring: number[][]): {
  areaSqm: number;
  center: GeoPoint | null;
} {
  if (ring.length < 3) {
    return { areaSqm: 0, center: null };
  }
  let sumLng = 0;
  let sumLat = 0;
  const count = ring.length;
  for (let i = 0; i < count; i += 1) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }
  const refLng = sumLng / count;
  const refLat = sumLat / count;
  const metersPerLat = 111320;
  const metersPerLng = 111320 * Math.cos((refLat * Math.PI) / 180);

  let shoelace = 0;
  for (let i = 0; i < count; i += 1) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % count];
    const x1 = (p1[0] - refLng) * metersPerLng;
    const y1 = (p1[1] - refLat) * metersPerLat;
    const x2 = (p2[0] - refLng) * metersPerLng;
    const y2 = (p2[1] - refLat) * metersPerLat;
    shoelace += x1 * y2 - x2 * y1;
  }

  return {
    areaSqm: Math.abs(shoelace) * 0.5,
    center: { lat: refLat, lng: refLng },
  };
}

function extractFootprintStats(geometry: GeoJSON.Geometry): {
  areaSqm: number;
  center: GeoPoint | null;
} {
  if (geometry.type === 'Polygon') {
    const outer = geometry.coordinates[0];
    return outer ? estimatePolygonRingAreaAndCentroid(outer) : { areaSqm: 0, center: null };
  }
  if (geometry.type === 'MultiPolygon') {
    let totalArea = 0;
    let firstCenter: GeoPoint | null = null;
    for (const poly of geometry.coordinates) {
      if (!poly[0]) continue;
      const res = estimatePolygonRingAreaAndCentroid(poly[0]);
      totalArea += res.areaSqm;
      if (!firstCenter && res.center) firstCenter = res.center;
    }
    return { areaSqm: totalArea, center: firstCenter };
  }
  return { areaSqm: 0, center: null };
}

function deterministicHash01(id: string | number): number {
  const str = String(id);
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * 为缺乏显式高度/楼层属性的建筑轮廓，依建筑占地面积与 TOD 繁荣区位自动赋予自然建筑高度（米）
 */
export function computeAutoBuildingHeightMeters(params: {
  featureId: string | number;
  areaSqm: number;
  centroid: GeoPoint | null;
  cityCenter: GeoPoint;
  todStations: ReadonlyArray<{ position: GeoPoint; todLevel: number }>;
}): number {
  const { featureId, areaSqm, centroid, cityCenter, todStations } = params;
  const jitter = 0.84 + deterministicHash01(featureId) * 0.36; // 0.84 ~ 1.20 错落变化

  // 面积驱动基础高度
  let baseHeight = 12;
  if (areaSqm > 0) {
    if (areaSqm < 220) {
      baseHeight = 7.5 + (areaSqm / 220) * 5.5; // 低矮住宅/院落 7.5~13m
    } else if (areaSqm < 750) {
      baseHeight = 13 + ((areaSqm - 220) / 530) * 14; // 多层社区 13~27m
    } else if (areaSqm < 2600) {
      baseHeight = 26 + ((areaSqm - 750) / 1850) * 28; // 高层板楼/写字楼 26~54m
    } else if (areaSqm < 6500) {
      baseHeight = 24 + ((areaSqm - 2600) / 3900) * 16; // 大型商业综合体裙房/公建 24~40m
    } else {
      baseHeight = 16; // 超大占地场馆/厂房
    }
  }

  let zoneFactor = 1.0;
  if (centroid) {
    const centerDistKm = haversineDistanceMeters(centroid, cityCenter) / 1000;
    if (centerDistKm < 2.2) zoneFactor = 1.32;
    else if (centerDistKm < 5.5) zoneFactor = 1.14;
    else if (centerDistKm > 14) zoneFactor = 0.82;

    // 邻近 TOD Lv.2–5 繁华地铁站时显著拔高天际线
    let todBoost = 0;
    for (const st of todStations) {
      const distM = haversineDistanceMeters(centroid, st.position);
      if (distM <= 750) {
        const proximity = 1 - distM / 750;
        const levelWeight = Math.max(0, st.todLevel - 1) * 0.24 + 0.14;
        todBoost = Math.max(todBoost, proximity * levelWeight);
      }
    }
    zoneFactor += todBoost;
  }

  return Number(Math.max(6, Math.min(96, baseHeight * zoneFactor * jitter)).toFixed(1));
}

export function enrichVisibleBuildingHeights(params: {
  mlMap: MapLibreMap;
  sourceInfo: BuildingSourceInfo | null;
  cityCenter: GeoPoint;
  stations: Record<string, MetroStation>;
  operationalStationIds: Set<string>;
  processedCache: Map<string, number>;
  todEpochKey: string;
}): void {
  const {
    mlMap,
    sourceInfo,
    cityCenter,
    stations,
    operationalStationIds,
    processedCache,
    todEpochKey,
  } = params;

  if (!sourceInfo || !mlMap.isStyleLoaded() || mlMap.getZoom() < BUILDING_EXTRUSION_MIN_ML_ZOOM) {
    return;
  }

  const todStations: Array<{ position: GeoPoint; todLevel: number }> = [];
  for (const st of Object.values(stations)) {
    if (!operationalStationIds.has(st.id)) continue;
    todStations.push({
      position: st.position,
      todLevel: st.todState?.level ?? 1,
    });
  }

  let features: ReturnType<MapLibreMap['querySourceFeatures']>;
  try {
    features = mlMap.querySourceFeatures(sourceInfo.source, {
      sourceLayer: sourceInfo.sourceLayer,
    });
  } catch {
    return;
  }

  let updates = 0;
  for (const f of features) {
    if (f.id === undefined || f.id === null) continue;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const hasExplicitHeight =
      Number(props.render_height) > 0 ||
      Number(props.height) > 0 ||
      Number(props.levels) > 0 ||
      Number(props['building:levels']) > 0;
    if (hasExplicitHeight) continue;

    const cacheKey = `${todEpochKey}:${String(f.id)}`;
    if (processedCache.has(cacheKey)) continue;

    const { areaSqm, center } = extractFootprintStats(f.geometry as GeoJSON.Geometry);
    const autoHeight = computeAutoBuildingHeightMeters({
      featureId: f.id,
      areaSqm,
      centroid: center,
      cityCenter,
      todStations,
    });

    processedCache.set(cacheKey, autoHeight);
    try {
      mlMap.setFeatureState(
        {
          source: sourceInfo.source,
          sourceLayer: sourceInfo.sourceLayer,
          id: f.id,
        },
        { autoHeight }
      );
    } catch {
      // 忽略暂未就绪的图砖要素
    }

    updates += 1;
    if (updates >= 900) break;
  }

  if (processedCache.size > 6000) {
    processedCache.clear();
  }
}
