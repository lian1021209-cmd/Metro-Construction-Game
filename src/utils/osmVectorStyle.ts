import type {
  LayerSpecification,
  Map as MapLibreMap,
  StyleSpecification,
} from 'maplibre-gl';
import {
  BUILDING_EXTRUSION_LAYER_ID,
  buildExtrusionLayerSpec,
  buildRawBuildingHeightExpr,
  detectBuildingSourceInfo,
} from './buildingExtrusion';
import type { AppThemeId } from './themeRegistry';

const CARTO_VOYAGER_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';
const OPENFREEMAP_LIBERTY_STYLE_URL =
  'https://tiles.openfreemap.org/styles/liberty';
const OPENFREEMAP_POSITRON_STYLE_URL =
  'https://tiles.openfreemap.org/styles/positron';

export interface OsmMapThemePalette {
  background: string;
  landuse: string;
  residential: string;
  park: string;
  wood: string;
  water: string;
  waterShadow: string;
  waterway: string;
  building: string;
  buildingTop: string;
  buildingOutline: string;
  building3d: [string, string, string];
  roadPath: string;
  roadServiceCase: string;
  roadServiceFill: string;
  roadMinorCase: string;
  roadMinorFill: string;
  roadSecCase: string;
  roadSecFill: string;
  roadPriCase: string;
  roadPriFill: string;
  roadMotCase: string;
  roadMotFill: string;
  tunnelCase: string;
  tunnelFill: string;
  rail: string;
  railDash: string;
  aeroway: string;
  boundary: string;
  rasterOpacity: number;
  lightColor: string;
  lightIntensity: number;
}

/**
 * 6 套開源地圖（Carto Voyager / OpenFreeMap Liberty）向量圖層配色。
 * 僅修改底圖土地、水系、綠地、建物、道路、橋樑、隧道與邊界；
 * 所有 MetroForge 地鐵路線、車站、列車與疊加圖層均維持原色不受影響。
 */
export const OSM_MAP_THEME_PALETTES: Record<AppThemeId, OsmMapThemePalette | null> = {
  // paper 保留原始清爽淺色底圖配色（切換回 paper 時自動還原基準樣式）
  paper: null,
  midnight: {
    background: '#0b1220',
    landuse: '#0e1729',
    residential: '#101b2f',
    park: '#0f2428',
    wood: '#0c2023',
    water: '#061930',
    waterShadow: '#082240',
    waterway: '#0e335c',
    building: '#162338',
    buildingTop: '#1d2d47',
    buildingOutline: '#243857',
    building3d: ['#162338', '#20324d', '#2b4366'],
    roadPath: '#1b2b42',
    roadServiceCase: '#162336',
    roadServiceFill: '#1d2e45',
    roadMinorCase: '#1a2940',
    roadMinorFill: '#243854',
    roadSecCase: '#233b5c',
    roadSecFill: '#31507a',
    roadPriCase: '#2d4d78',
    roadPriFill: '#406ba3',
    roadMotCase: '#284a75',
    roadMotFill: '#4c7fb8',
    tunnelCase: '#152236',
    tunnelFill: '#1c2c42',
    rail: '#3d506b',
    railDash: '#162336',
    aeroway: '#253954',
    boundary: '#3b587d',
    rasterOpacity: 0.12,
    lightColor: '#c7dcff',
    lightIntensity: 0.42,
  },
  blueprint: {
    background: '#0a2240',
    landuse: '#0d294d',
    residential: '#0e2d54',
    park: '#0c335c',
    wood: '#0a2d52',
    water: '#06172c',
    waterShadow: '#09203b',
    waterway: '#164d80',
    building: '#123863',
    buildingTop: '#174475',
    buildingOutline: '#2c68a3',
    building3d: ['#123863', '#1c4d82', '#2662a3'],
    roadPath: '#1f5182',
    roadServiceCase: '#1a4673',
    roadServiceFill: '#23598f',
    roadMinorCase: '#235b91',
    roadMinorFill: '#2f72b0',
    roadSecCase: '#367ec2',
    roadSecFill: '#4d98de',
    roadPriCase: '#5aa4eb',
    roadPriFill: '#7ec0fc',
    roadMotCase: '#74b7f7',
    roadMotFill: '#b8dcff',
    tunnelCase: '#153a61',
    tunnelFill: '#1d4c7a',
    rail: '#5e96cc',
    railDash: '#113357',
    aeroway: '#3f80bf',
    boundary: '#60a5fa',
    rasterOpacity: 0.08,
    lightColor: '#dbeafe',
    lightIntensity: 0.46,
  },
  vintage: {
    background: '#f0e7d5',
    landuse: '#e8dec8',
    residential: '#ebe1cc',
    park: '#d5dbb9',
    wood: '#c9d1a8',
    water: '#b5c7c9',
    waterShadow: '#a3b6b8',
    waterway: '#94aab0',
    building: '#dcd0b8',
    buildingTop: '#e3d8c2',
    buildingOutline: '#c9baa0',
    building3d: ['#d9ccb2', '#e4d8c0', '#efe5d2'],
    roadPath: '#cbbca0',
    roadServiceCase: '#d1c3a7',
    roadServiceFill: '#f7f1e3',
    roadMinorCase: '#c9b795',
    roadMinorFill: '#fbf5e8',
    roadSecCase: '#bf9f6f',
    roadSecFill: '#f2dfb8',
    roadPriCase: '#b0824a',
    roadPriFill: '#e8c487',
    roadMotCase: '#995e33',
    roadMotFill: '#d99e5b',
    tunnelCase: '#ccbda1',
    tunnelFill: '#e8dec8',
    rail: '#87725c',
    railDash: '#f0e7d5',
    aeroway: '#d1c3a7',
    boundary: '#9c866c',
    rasterOpacity: 0.4,
    lightColor: '#fff3db',
    lightIntensity: 0.36,
  },
  emerald: {
    background: '#ecf2ed',
    landuse: '#e1ebe3',
    residential: '#e5efe7',
    park: '#c6dfc9',
    wood: '#b6d4ba',
    water: '#aed1d6',
    waterShadow: '#9cc2c7',
    waterway: '#84b1b8',
    building: '#d4e2d7',
    buildingTop: '#ddeae0',
    buildingOutline: '#bdcfc1',
    building3d: ['#cedfd2', '#dce9df', '#e9f2eb'],
    roadPath: '#b9cfc0',
    roadServiceCase: '#c0d4c6',
    roadServiceFill: '#f6faf7',
    roadMinorCase: '#b5ccb9',
    roadMinorFill: '#f8fcf9',
    roadSecCase: '#8db39a',
    roadSecFill: '#dceee0',
    roadPriCase: '#5e9676',
    roadPriFill: '#bfe0cb',
    roadMotCase: '#3d7858',
    roadMotFill: '#92c9ab',
    tunnelCase: '#b8cbbd',
    tunnelFill: '#dce8df',
    rail: '#627f6f',
    railDash: '#ecf2ed',
    aeroway: '#c5d6ca',
    boundary: '#698f79',
    rasterOpacity: 0.32,
    lightColor: '#f0fdf4',
    lightIntensity: 0.34,
  },
  carbon: {
    background: '#09090b',
    landuse: '#101013',
    residential: '#131317',
    park: '#141915',
    wood: '#111612',
    water: '#050507',
    waterShadow: '#0d0d11',
    waterway: '#202229',
    building: '#18181d',
    buildingTop: '#202026',
    buildingOutline: '#2a2a33',
    building3d: ['#18181d', '#24242b', '#33333d'],
    roadPath: '#222229',
    roadServiceCase: '#1b1b21',
    roadServiceFill: '#24242b',
    roadMinorCase: '#212128',
    roadMinorFill: '#2e2e36',
    roadSecCase: '#31313a',
    roadSecFill: '#43434f',
    roadPriCase: '#4a4336',
    roadPriFill: '#786238',
    roadMotCase: '#6e5729',
    roadMotFill: '#c98e2e',
    tunnelCase: '#17171c',
    tunnelFill: '#202026',
    rail: '#474752',
    railDash: '#121216',
    aeroway: '#303038',
    boundary: '#4a4a54',
    rasterOpacity: 0.08,
    lightColor: '#fef3c7',
    lightIntensity: 0.38,
  },
};

export function getOsmBackgroundColor(themeId: AppThemeId): string {
  return OSM_MAP_THEME_PALETTES[themeId]?.background ?? '#faf9f5';
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 5500
): Promise<StyleSpecification> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as StyleSpecification;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 将矢量底图调整为「无字清爽浅色完整路网风格」：
 * 1. 移除全部 symbol 文字/图标图层，彻底消除底图城市名、区名、路名、地标 POI 标签；
 * 2. 维持明亮干净的白色/浅米白城市底图风格、淡蓝水系与淡绿公园；
 * 3. 补强次干道与社区支路（minor / service / residential / tertiary）在常见规划缩放层级（z11+）的可见度，方便沿街精准布线。
 */
function buildCleanNoLabelsFullRoadStyle(
  baseStyle: StyleSpecification
): StyleSpecification {
  const transformedLayers: LayerSpecification[] = [];

  for (const rawLayer of baseStyle.layers ?? []) {
    // 1. 彻底移除所有底图文字与标注图标图层，以及默认 3D 建筑图层（由自定义白色美学挤压图层接管）
    if (rawLayer.type === 'symbol' || rawLayer.type === 'fill-extrusion') {
      continue;
    }

    const id = rawLayer.id;
    const nextLayer: LayerSpecification = { ...rawLayer };

    if (nextLayer.type === 'background') {
      nextLayer.paint = {
        ...(nextLayer.paint ?? {}),
        'background-color': '#faf9f5',
        'background-opacity': 1,
      };
      transformedLayers.push(nextLayer);
      continue;
    }

    if (nextLayer.type === 'line') {
      const lowerId = id.toLowerCase();
      const paint = { ...(nextLayer.paint ?? {}) } as Record<string, unknown>;

      // 次干道（secondary / tertiary）：从 z10 起清晰可见
      if (
        lowerId.includes('road_sec_case') ||
        lowerId.includes('bridge_sec_case') ||
        lowerId.includes('tunnel_sec_case')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 11, 10);
        paint['line-color'] = lowerId.includes('tunnel')
          ? '#e2dac6'
          : {
              stops: [
                [10, '#ebd8a6'],
                [13, '#ffe9b8'],
              ],
            };
        paint['line-width'] = {
          stops: [
            [10, 1.0],
            [11, 1.5],
            [12, 2.2],
            [13, 3.2],
            [14, 5.0],
            [15, 6.2],
            [16, 8.2],
            [17, 12.0],
            [18, 16.0],
          ],
        };
      } else if (
        lowerId.includes('road_sec_fill') ||
        lowerId.includes('bridge_sec_fill') ||
        lowerId.includes('tunnel_sec_fill')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 13, 11);
        paint['line-width'] = {
          stops: [
            [11, 0.8],
            [12, 1.4],
            [13, 2.0],
            [14, 3.2],
            [15, 4.2],
            [16, 6.0],
            [17, 10.0],
            [18, 14.0],
          ],
        };
      } else if (
        // 社区支路（minor / residential / unclassified）：从 z11（Leaflet z12）起清晰呈现灰白街道纹理
        lowerId.includes('road_minor_case') ||
        lowerId.includes('bridge_minor_case') ||
        lowerId.includes('tunnel_minor_case')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 13, 11);
        paint['line-color'] = lowerId.includes('tunnel')
          ? '#e4ded0'
          : {
              stops: [
                [11, '#dedbd2'],
                [14, '#d9d5cb'],
                [16, '#eddcb8'],
              ],
            };
        paint['line-opacity'] = 1;
        paint['line-width'] = {
          stops: [
            [11, 0.85],
            [12, 1.25],
            [13, 1.8],
            [14, 2.6],
            [15, 3.8],
            [16, 5.2],
            [17, 10.0],
            [18, 14.0],
          ],
        };
      } else if (
        lowerId.includes('road_minor_fill') ||
        lowerId.includes('bridge_minor_fill') ||
        lowerId.includes('tunnel_minor_fill')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 15, 12);
        paint['line-opacity'] = 1;
        paint['line-width'] = {
          stops: [
            [12, 0.65],
            [13, 1.0],
            [14, 1.6],
            [15, 2.6],
            [16, 3.8],
            [17, 8.0],
            [18, 12.0],
          ],
        };
      } else if (
        // 内部巷道与连接道（service）
        lowerId.includes('road_service_case') ||
        lowerId.includes('bridge_service_case') ||
        lowerId.includes('tunnel_service_case')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 15, 13);
        paint['line-color'] = {
          stops: [
            [13, '#e3e0d8'],
            [16, '#f5e4c3'],
          ],
        };
        paint['line-width'] = {
          stops: [
            [13, 0.9],
            [15, 1.6],
            [16, 3.0],
            [17, 6.0],
            [18, 8.0],
          ],
        };
      } else if (
        lowerId.includes('road_service_fill') ||
        lowerId.includes('bridge_service_fill') ||
        lowerId.includes('tunnel_service_fill')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 15, 14);
      } else if (
        // OpenFreeMap fallback 样式中的支路/次干道兼容
        (lowerId.includes('minor') ||
          lowerId.includes('tertiary') ||
          lowerId.includes('residential')) &&
        !lowerId.includes('rail')
      ) {
        nextLayer.minzoom = Math.min(nextLayer.minzoom ?? 13, 11);
        if (!lowerId.includes('fill') && !lowerId.includes('inner')) {
          paint['line-color'] = '#dcd8cf';
        }
      }

      nextLayer.paint = paint as Extract<
        LayerSpecification,
        { type: 'line' }
      >['paint'];
    }

    transformedLayers.push(nextLayer);
  }

  const buildingSrc = detectBuildingSourceInfo(baseStyle);
  if (
    buildingSrc &&
    !transformedLayers.some((l) => l.id === BUILDING_EXTRUSION_LAYER_ID)
  ) {
    transformedLayers.push(
      buildExtrusionLayerSpec(buildingSrc.source, buildingSrc.sourceLayer)
    );
  }

  return {
    ...baseStyle,
    name: 'MetroForge Clean Light No-Labels Full Street Map',
    layers: transformedLayers,
  };
}

/** 根據開源地圖圖層 ID / source-layer 計算對應風格的 paint 覆寫 */
function computeLayerPaintOverrides(
  layer: LayerSpecification,
  palette: OsmMapThemePalette
): Record<string, unknown> | null {
  const id = layer.id;
  // 嚴格跳過所有 MetroForge 地鐵路網、車站、光環、網格、OD 等業務圖層
  if (id.startsWith('metroforge-') && id !== BUILDING_EXTRUSION_LAYER_ID) {
    return null;
  }

  const lowerId = id.toLowerCase();
  const sourceLayer =
    'source-layer' in layer && typeof layer['source-layer'] === 'string'
      ? layer['source-layer'].toLowerCase()
      : '';

  if (layer.type === 'background') {
    return {
      'background-color': palette.background,
      'background-opacity': 1,
    };
  }

  if (layer.type === 'raster') {
    return {
      'raster-opacity': palette.rasterOpacity,
    };
  }

  if (layer.type === 'fill-extrusion' && id === BUILDING_EXTRUSION_LAYER_ID) {
    return {
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        buildRawBuildingHeightExpr(),
        8,
        palette.building3d[0],
        24,
        palette.building3d[1],
        52,
        palette.building3d[2],
      ],
    };
  }

  if (layer.type === 'fill') {
    if (lowerId.includes('water_shadow')) {
      return { 'fill-color': palette.waterShadow };
    }
    if (lowerId.includes('water') || sourceLayer === 'water') {
      return { 'fill-color': palette.water };
    }
    if (lowerId.includes('building-top')) {
      const paint = (layer.paint ?? {}) as Record<string, unknown>;
      const canOutline = !('fill-pattern' in paint) && paint['fill-antialias'] !== false;
      return canOutline
        ? {
            'fill-color': palette.buildingTop,
            'fill-outline-color': palette.buildingOutline,
          }
        : { 'fill-color': palette.buildingTop };
    }
    if (lowerId.includes('building') || sourceLayer === 'building' || sourceLayer === 'buildings') {
      const paint = (layer.paint ?? {}) as Record<string, unknown>;
      const canOutline = !('fill-pattern' in paint) && paint['fill-antialias'] !== false;
      return canOutline
        ? {
            'fill-color': palette.building,
            'fill-outline-color': palette.buildingOutline,
          }
        : { 'fill-color': palette.building };
    }
    if (
      lowerId.includes('wood') ||
      lowerId.includes('forest') ||
      lowerId.includes('nature_reserve') ||
      lowerId.includes('national_park')
    ) {
      return { 'fill-color': palette.wood };
    }
    if (
      lowerId.includes('park') ||
      lowerId.includes('grass') ||
      lowerId.includes('pitch') ||
      lowerId.includes('cemetery') ||
      lowerId.includes('wetland') ||
      sourceLayer === 'park'
    ) {
      return { 'fill-color': palette.park };
    }
    if (lowerId.includes('residential')) {
      return { 'fill-color': palette.residential };
    }
    if (lowerId.includes('aeroway')) {
      return { 'fill-color': palette.aeroway };
    }
    if (
      lowerId.includes('landuse') ||
      lowerId.includes('landcover') ||
      lowerId.includes('road_path_areas') ||
      lowerId.includes('road_area') ||
      lowerId.includes('sand') ||
      lowerId.includes('ice') ||
      sourceLayer === 'landuse' ||
      sourceLayer === 'landcover'
    ) {
      return { 'fill-color': palette.landuse };
    }
    return null;
  }

  if (layer.type === 'line') {
    const isTunnel = lowerId.includes('tunnel');
    const isCasing = lowerId.includes('case') || lowerId.includes('casing');

    // 水系線條
    if (lowerId.includes('waterway') || sourceLayer === 'water' || sourceLayer === 'waterway') {
      return { 'line-color': palette.waterway };
    }

    // 行政區界線
    if (lowerId.includes('boundary') || sourceLayer === 'boundaries' || sourceLayer === 'boundary') {
      return { 'line-color': palette.boundary };
    }

    // 既有鐵路底圖（非玩家地鐵路網）
    if (lowerId.includes('rail')) {
      if (lowerId.includes('dash') || lowerId.includes('hatching')) {
        return { 'line-color': palette.railDash };
      }
      return { 'line-color': palette.rail };
    }

    // 機場跑道／滑行道
    if (lowerId.includes('aeroway')) {
      return { 'line-color': palette.aeroway };
    }

    // 公園外框
    if (lowerId.includes('park_outline')) {
      return { 'line-color': palette.park };
    }

    // 步道／人行道
    if (lowerId.includes('path') || lowerId.includes('pedestrian')) {
      return { 'line-color': palette.roadPath };
    }

    // 高速公路 / 快速路（motorway / mot）
    if (lowerId.includes('motorway') || lowerId.includes('_mot_')) {
      if (isTunnel) {
        return { 'line-color': isCasing ? palette.tunnelCase : palette.tunnelFill };
      }
      return { 'line-color': isCasing ? palette.roadMotCase : palette.roadMotFill };
    }

    // 主幹道 / 省道（trunk / primary / pri）
    if (lowerId.includes('trunk') || lowerId.includes('primary') || lowerId.includes('_pri_')) {
      if (isTunnel) {
        return { 'line-color': isCasing ? palette.tunnelCase : palette.tunnelFill };
      }
      return { 'line-color': isCasing ? palette.roadPriCase : palette.roadPriFill };
    }

    // 次幹道 / 聯絡道（secondary / tertiary / sec / link）
    if (
      lowerId.includes('secondary') ||
      lowerId.includes('tertiary') ||
      lowerId.includes('_sec_') ||
      lowerId.includes('link')
    ) {
      if (isTunnel) {
        return { 'line-color': isCasing ? palette.tunnelCase : palette.tunnelFill };
      }
      return { 'line-color': isCasing ? palette.roadSecCase : palette.roadSecFill };
    }

    // 社區支路 / 一般街道（minor / street / residential）
    if (
      lowerId.includes('minor') ||
      lowerId.includes('street') ||
      lowerId.includes('residential')
    ) {
      if (isTunnel) {
        return { 'line-color': isCasing ? palette.tunnelCase : palette.tunnelFill };
      }
      return { 'line-color': isCasing ? palette.roadMinorCase : palette.roadMinorFill };
    }

    // 服務道 / 巷弄（service / track）
    if (lowerId.includes('service') || lowerId.includes('track')) {
      if (isTunnel) {
        return { 'line-color': isCasing ? palette.tunnelCase : palette.tunnelFill };
      }
      return { 'line-color': isCasing ? palette.roadServiceCase : palette.roadServiceFill };
    }

    // 其他未細分道路 fallback
    if (sourceLayer === 'roads' || sourceLayer === 'transportation') {
      return { 'line-color': isCasing ? palette.roadMinorCase : palette.roadMinorFill };
    }
  }

  return null;
}

function cloneStyleWithTheme(
  baseStyle: StyleSpecification,
  themeId: AppThemeId
): StyleSpecification {
  const palette = OSM_MAP_THEME_PALETTES[themeId];
  if (!palette) {
    return baseStyle;
  }

  const layers = (baseStyle.layers ?? []).map((layer) => {
    const overrides = computeLayerPaintOverrides(layer, palette);
    if (!overrides) return layer;
    return {
      ...layer,
      paint: {
        ...((layer.paint ?? {}) as Record<string, unknown>),
        ...overrides,
      },
    } as LayerSpecification;
  });

  return {
    ...baseStyle,
    layers,
  };
}

// 記錄每個 MapLibre 實例最初的「極簡白晝」基準 paint 屬性，以便切換回 paper 時無損還原
type OriginalPaintSnapshot = Map<string, Record<string, unknown>>;
const originalPaintCache = new WeakMap<MapLibreMap, OriginalPaintSnapshot>();
const lastAppliedThemeCache = new WeakMap<MapLibreMap, AppThemeId>();
const addedOutlineLayersCache = new WeakMap<MapLibreMap, Set<string>>();
const mutatedNonPaperMaps = new WeakSet<MapLibreMap>();

const TRACKED_PAINT_PROPS = [
  'background-color',
  'background-opacity',
  'raster-opacity',
  'fill-color',
  'fill-outline-color',
  'line-color',
  'fill-extrusion-color',
] as const;

function captureOriginalPaintsIfNeeded(
  mlMap: MapLibreMap,
  layers: ReadonlyArray<LayerSpecification>
): OriginalPaintSnapshot {
  let snap = originalPaintCache.get(mlMap);
  if (snap) return snap;

  snap = new Map();
  // 如果有快取的 paper 基準樣式，優先從基準樣式還原最精準的初始值
  const baselineById = new Map<string, LayerSpecification>();
  if (cachedStyledOsm) {
    for (const bl of cachedStyledOsm.layers ?? []) {
      baselineById.set(bl.id, bl);
    }
  }

  for (const layer of layers) {
    if (layer.id.startsWith('metroforge-') && layer.id !== BUILDING_EXTRUSION_LAYER_ID) {
      continue;
    }
    const sourceLayer = baselineById.get(layer.id) ?? layer;
    const saved: Record<string, unknown> = {};
    const paintObj = (sourceLayer.paint ?? {}) as Record<string, unknown>;
    for (const prop of TRACKED_PAINT_PROPS) {
      if (prop in paintObj) {
        saved[prop] = paintObj[prop];
      }
    }
    snap.set(layer.id, saved);
  }
  originalPaintCache.set(mlMap, snap);
  return snap;
}

function setDynamicPaintProperty(
  mlMap: MapLibreMap,
  layerId: string,
  prop: string,
  value: unknown
): void {
  try {
    (
      mlMap.setPaintProperty as (
        id: string,
        name: string,
        val: unknown
      ) => MapLibreMap
    ).call(mlMap, layerId, prop, value);
  } catch {
    // 忽略單一圖層不相容屬性
  }
}

/**
 * 記錄剛載入的 MapLibre 樣式已套用之初始風格，避免重複觸發整張底圖的 paint 寫入。
 */
export function markOsmThemeApplied(
  mlMap: MapLibreMap,
  themeId: AppThemeId
): void {
  if (!mlMap.isStyleLoaded()) return;
  let style: StyleSpecification | undefined;
  try {
    style = mlMap.getStyle();
  } catch {
    return;
  }
  const layers = (style?.layers ?? []) as LayerSpecification[];
  const originalSnap = captureOriginalPaintsIfNeeded(mlMap, layers);
  lastAppliedThemeCache.set(mlMap, themeId);

  const palette = OSM_MAP_THEME_PALETTES[themeId];
  if (palette) {
    mutatedNonPaperMaps.add(mlMap);
    const addedOutlines = new Set<string>();
    for (const layer of layers) {
      if (layer.type !== 'fill') continue;
      if (layer.id.startsWith('metroforge-') && layer.id !== BUILDING_EXTRUSION_LAYER_ID) {
        continue;
      }
      const overrides = computeLayerPaintOverrides(layer, palette);
      const orig = originalSnap.get(layer.id);
      if (overrides && 'fill-outline-color' in overrides && !(orig && 'fill-outline-color' in orig)) {
        addedOutlines.add(layer.id);
      }
    }
    addedOutlineLayersCache.set(mlMap, addedOutlines);
  }
}

/**
 * 即時重繪已載入的 MapLibre 開源底圖圖層配色，不重建地圖、不重抓圖磚、不改變玩家地鐵路網。
 */
export function applyOsmThemeToMapLibre(
  mlMap: MapLibreMap,
  themeId: AppThemeId
): void {
  if (!mlMap.isStyleLoaded()) return;
  if (lastAppliedThemeCache.get(mlMap) === themeId) return;

  let style: StyleSpecification | undefined;
  try {
    style = mlMap.getStyle();
  } catch {
    return;
  }
  const layers = (style?.layers ?? []) as LayerSpecification[];
  if (layers.length === 0) return;

  const originalSnap = captureOriginalPaintsIfNeeded(mlMap, layers);
  const palette = OSM_MAP_THEME_PALETTES[themeId];

  if (!palette && !mutatedNonPaperMaps.has(mlMap)) {
    lastAppliedThemeCache.set(mlMap, themeId);
    return;
  }

  let addedOutlines = addedOutlineLayersCache.get(mlMap);
  if (!addedOutlines) {
    addedOutlines = new Set<string>();
    addedOutlineLayersCache.set(mlMap, addedOutlines);
  }

  for (const layer of layers) {
    if (layer.id.startsWith('metroforge-') && layer.id !== BUILDING_EXTRUSION_LAYER_ID) {
      continue;
    }

    if (!palette) {
      // 還原回 paper 原始配色，且僅清除曾被此函式新增的 fill-outline-color
      const orig = originalSnap.get(layer.id);
      if (orig) {
        for (const [prop, val] of Object.entries(orig)) {
          setDynamicPaintProperty(mlMap, layer.id, prop, val);
        }
      }
      if (addedOutlines.has(layer.id)) {
        setDynamicPaintProperty(mlMap, layer.id, 'fill-outline-color', undefined);
      }
      continue;
    }

    const overrides = computeLayerPaintOverrides(layer, palette);
    if (!overrides) continue;
    const orig = originalSnap.get(layer.id);
    if ('fill-outline-color' in overrides && !(orig && 'fill-outline-color' in orig)) {
      addedOutlines.add(layer.id);
    }
    for (const [prop, val] of Object.entries(overrides)) {
      setDynamicPaintProperty(mlMap, layer.id, prop, val);
    }
  }

  if (palette) {
    mutatedNonPaperMaps.add(mlMap);
  } else {
    addedOutlines.clear();
  }
  lastAppliedThemeCache.set(mlMap, themeId);

  try {
    mlMap.setLight({
      anchor: 'viewport',
      color: palette ? palette.lightColor : '#ffffff',
      intensity: palette ? palette.lightIntensity : 0.36,
      position: [1.2, 165, 38],
    });
  } catch {
    // 忽略不支援光照的環境
  }
}

let cachedStyledOsm: StyleSpecification | null = null;
let inflightPromise: Promise<StyleSpecification> | null = null;

export async function loadTerrainFirstOsmStyle(
  themeId: AppThemeId = 'paper'
): Promise<StyleSpecification> {
  if (!cachedStyledOsm) {
    if (!inflightPromise) {
      inflightPromise = (async () => {
        let baseStyle: StyleSpecification;
        try {
          baseStyle = await fetchJsonWithTimeout(CARTO_VOYAGER_STYLE_URL, 5500);
        } catch {
          try {
            baseStyle = await fetchJsonWithTimeout(
              OPENFREEMAP_LIBERTY_STYLE_URL,
              5500
            );
          } catch {
            baseStyle = await fetchJsonWithTimeout(
              OPENFREEMAP_POSITRON_STYLE_URL,
              5500
            );
          }
        }

        const cleanFullStyle = buildCleanNoLabelsFullRoadStyle(baseStyle);
        cachedStyledOsm = cleanFullStyle;
        return cleanFullStyle;
      })().finally(() => {
        inflightPromise = null;
      });
    }
    await inflightPromise;
  }

  return cloneStyleWithTheme(cachedStyledOsm!, themeId);
}
