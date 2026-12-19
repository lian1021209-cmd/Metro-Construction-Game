import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import {
  BUILDING_EXTRUSION_LAYER_ID,
  buildExtrusionLayerSpec,
  detectBuildingSourceInfo,
} from './buildingExtrusion';

const CARTO_VOYAGER_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';
const OPENFREEMAP_LIBERTY_STYLE_URL =
  'https://tiles.openfreemap.org/styles/liberty';
const OPENFREEMAP_POSITRON_STYLE_URL =
  'https://tiles.openfreemap.org/styles/positron';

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

let cachedStyledOsm: StyleSpecification | null = null;
let inflightPromise: Promise<StyleSpecification> | null = null;

export async function loadTerrainFirstOsmStyle(): Promise<StyleSpecification> {
  if (cachedStyledOsm) {
    return cachedStyledOsm;
  }
  if (inflightPromise) {
    return inflightPromise;
  }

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

  return inflightPromise;
}
