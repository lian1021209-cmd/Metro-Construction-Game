import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const CARTO_VOYAGER_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';

const KEPT_PLACE_LAYER_IDS = new Set([
  // OpenFreeMap / OpenMapTiles 仅保留大地点（国家/省/市/区片区）文字
  'label_country_1',
  'label_country_2',
  'label_country_3',
  'label_state',
  'label_city_capital',
  'label_city',
  'label_town',
  'label_other',
  // Carto Voyager GL 备援样式对应大地点图层
  'place_continent',
  'place_country_1',
  'place_country_2',
  'place_state',
  'place_capital_dot_z7',
  'place_city_dot_z7',
  'place_city_dot_r2',
  'place_city_dot_r4',
  'place_city_dot_r7',
  'place_city_r5',
  'place_city_r6',
  'place_town',
  'place_suburbs',
]);

function isRoadOrRailLayer(id: string): boolean {
  return (
    id.startsWith('road_') ||
    id.startsWith('bridge_') ||
    id.startsWith('tunnel_') ||
    id === 'rail' ||
    id === 'rail_dash' ||
    id.startsWith('aeroway_runway') ||
    id.startsWith('aeroway-runway') ||
    id.startsWith('aeroway_taxiway') ||
    id.startsWith('aeroway-taxiway')
  );
}

function isMajorRoadId(id: string): boolean {
  return (
    id.includes('motorway') ||
    id.includes('mot_') ||
    id.includes('trunk')
  );
}

function isMediumRoadId(id: string): boolean {
  return (
    id.includes('primary') ||
    id.includes('pri_') ||
    id.includes('secondary') ||
    id.includes('tertiary') ||
    id.includes('sec_')
  );
}

function transformLayer(layer: LayerSpecification): LayerSpecification {
  const id = layer.id;

  // 1. 隐藏 3D 建筑、地面建筑轮廓、居民区色块、低缩放棕黄色地形图与铁路装饰虚线，保证平地呈现纯净白色
  if (
    id === 'building' ||
    id === 'building-top' ||
    id === 'building-3d' ||
    id === 'natural_earth' ||
    id === 'water_shadow' ||
    id === 'landuse_residential' ||
    id === 'landuse_hospital' ||
    id === 'landuse_school' ||
    id === 'landuse' ||
    id.includes('hatching') ||
    id.includes('rail_dash')
  ) {
    return {
      ...layer,
      layout: {
        ...(layer.layout ?? {}),
        visibility: 'none',
      },
    } as LayerSpecification;
  }

  // 2. 符号文字图层：去掉道路名、POI、公交地铁站、门牌号等杂项，仅保留大地名
  if (layer.type === 'symbol') {
    if (!KEPT_PLACE_LAYER_IDS.has(id)) {
      return {
        ...layer,
        layout: {
          ...(layer.layout ?? {}),
          visibility: 'none',
        },
      };
    }

    const isCityTier =
      id.includes('city') ||
      id.includes('capital') ||
      id.includes('state') ||
      id.includes('country');

    const nextLayout: Record<string, unknown> = {
      ...(layer.layout ?? {}),
      visibility: 'visible',
      'icon-image': '',
      'text-field': [
        'coalesce',
        ['get', 'name:zh'],
        ['get', 'name:zh-Hans'],
        ['get', 'name'],
      ],
      'text-padding': isCityTier ? 14 : 18,
      'text-max-width': 9,
      'text-letter-spacing': 0.04,
    };

    if (id === 'label_city' || id === 'label_city_capital') {
      nextLayout['text-size'] = [
        'interpolate',
        ['linear'],
        ['zoom'],
        8,
        12.5,
        12,
        14.5,
        15,
        16,
      ];
    } else if (
      id === 'label_town' ||
      id === 'label_other' ||
      id === 'place_suburbs' ||
      id === 'place_town'
    ) {
      nextLayout['text-size'] = [
        'interpolate',
        ['linear'],
        ['zoom'],
        10,
        11,
        13,
        12,
        16,
        13.5,
      ];
    }

    const nextLayer: Record<string, unknown> = {
      ...layer,
      layout: nextLayout,
      paint: {
        ...(layer.paint ?? {}),
        'text-color': isCityTier ? '#475569' : '#64748b',
        'text-halo-color': 'rgba(255, 255, 255, 0.96)',
        'text-halo-width': 1.8,
        'text-halo-blur': 0.3,
        'text-opacity': isCityTier ? 0.85 : 0.72,
      },
    };

    if (id === 'label_other') {
      nextLayer.filter = [
        'in',
        ['get', 'class'],
        ['literal', ['suburb', 'borough']],
      ];
      nextLayer.minzoom = 11;
    }

    if (id === 'place_suburbs') {
      nextLayer.minzoom = 11;
    }

    return nextLayer as unknown as LayerSpecification;
  }

  // 3. 平地底色：纯净规划白
  if (layer.type === 'background') {
    return {
      ...layer,
      paint: {
        ...(layer.paint ?? {}),
        'background-color': '#ffffff',
        'background-opacity': 1,
      },
    };
  }

  // 4. 地形色块：山地林地与公园绿地（鲜明自然绿）、海洋河湖（清晰天蓝）
  if (layer.type === 'fill') {
    if (id === 'water') {
      return {
        ...layer,
        paint: {
          'fill-color': '#92ccf0',
          'fill-outline-color': '#78b8e2',
          'fill-antialias': true,
          'fill-opacity': 1,
        },
      };
    }
    if (
      id === 'landcover_wood' ||
      id === 'park_national_park' ||
      id === 'park_nature_reserve' ||
      id === 'landcover'
    ) {
      return {
        ...layer,
        paint: {
          'fill-color': '#a8e090',
          'fill-antialias': true,
          'fill-opacity': 0.92,
        },
      };
    }
    if (id === 'park') {
      return {
        ...layer,
        paint: {
          'fill-color': '#b8e8a2',
          'fill-outline-color': '#99d480',
          'fill-antialias': true,
          'fill-opacity': 0.9,
        },
      };
    }
    if (
      id === 'landcover_grass' ||
      id === 'landuse_pitch' ||
      id === 'landuse_track'
    ) {
      return {
        ...layer,
        paint: {
          'fill-color': '#c7edb4',
          'fill-antialias': true,
          'fill-opacity': 0.85,
        },
      };
    }
    if (id === 'landcover_wetland') {
      return {
        ...layer,
        paint: {
          'fill-color': '#b2e2cc',
          'fill-antialias': true,
          'fill-opacity': 0.88,
        },
      };
    }
    if (id === 'landcover_ice') {
      return {
        ...layer,
        paint: {
          'fill-color': '#dff2f8',
          'fill-opacity': 0.9,
        },
      };
    }
    if (id === 'landcover_sand') {
      return {
        ...layer,
        paint: {
          'fill-color': '#f5f2e4',
          'fill-opacity': 0.55,
        },
      };
    }
    if (id === 'landuse_cemetery') {
      return {
        ...layer,
        paint: {
          'fill-color': '#d7edd0',
          'fill-opacity': 0.72,
        },
      };
    }
    if (id === 'aeroway_fill') {
      return {
        ...layer,
        paint: {
          'fill-color': '#f1f3f6',
          'fill-opacity': 0.65,
        },
      };
    }
    if (id === 'road_area_pattern' || id === 'road_path_areas') {
      return {
        ...layer,
        paint: {
          'fill-color': '#e9edf2',
          'fill-opacity': 0.75,
        },
      };
    }
  }

  // 5. 水系与统一灰色路网
  if (layer.type === 'line') {
    if (id.startsWith('waterway')) {
      return {
        ...layer,
        paint: {
          ...(layer.paint ?? {}),
          'line-color': id === 'waterway_other' ? '#a5d4f2' : '#92ccf0',
          'line-opacity': id === 'waterway_tunnel' ? 0.45 : 0.95,
        },
      };
    }
    if (id === 'park_outline') {
      return {
        ...layer,
        paint: {
          ...(layer.paint ?? {}),
          'line-color': '#99d480',
          'line-opacity': 0.75,
        },
      };
    }
    if (id.startsWith('boundary')) {
      return {
        ...layer,
        paint: {
          ...(layer.paint ?? {}),
          'line-color': '#cbd5e1',
          'line-opacity': 0.55,
        },
      };
    }

    if (isRoadOrRailLayer(id)) {
      const isTunnel = id.startsWith('tunnel_');
      const isCasing = id.endsWith('_casing') || id.includes('_case');
      const isRail = id.includes('rail');

      if (isRail) {
        return {
          ...layer,
          paint: {
            ...(layer.paint ?? {}),
            'line-color': '#c8cfd8',
            'line-width': 1,
            'line-opacity': isTunnel ? 0.3 : 0.6,
          },
        };
      }

      if (isCasing) {
        return {
          ...layer,
          paint: {
            ...(layer.paint ?? {}),
            'line-color': '#f8fafc',
            'line-opacity': isTunnel ? 0.35 : 0.7,
          },
        };
      }

      let fillColor = '#d9dfe7';
      if (isMajorRoadId(id)) {
        fillColor = '#bbc3ce';
      } else if (isMediumRoadId(id)) {
        fillColor = '#c9d0da';
      }

      return {
        ...layer,
        paint: {
          ...(layer.paint ?? {}),
          'line-color': fillColor,
          'line-opacity': isTunnel ? 0.45 : 0.9,
        },
      };
    }
  }

  return layer;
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
      baseStyle = await fetchJsonWithTimeout(OPENFREEMAP_STYLE_URL, 5500);
    } catch {
      baseStyle = await fetchJsonWithTimeout(CARTO_VOYAGER_STYLE_URL, 5500);
    }

    const transformed: StyleSpecification = {
      ...baseStyle,
      name: 'MetroForge OSM Terrain White',
      layers: (baseStyle.layers ?? []).map((layer) => transformLayer(layer)),
    };
    cachedStyledOsm = transformed;
    return transformed;
  })().finally(() => {
    inflightPromise = null;
  });

  return inflightPromise;
}
