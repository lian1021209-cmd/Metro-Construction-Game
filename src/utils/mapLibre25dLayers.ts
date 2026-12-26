import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type {
  CityPresetId,
  CustomCityLocation,
  GeoPoint,
  LayerVisibility,
  MapViewMode,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  RealismConfig,
  SegmentFault,
  SelectionTarget,
  TrackAlignmentType,
  TrackRenderMode,
  TrackedPassengerLiveState,
  TrackedPassengerPlan,
} from '../types/metro';
import { buildCityScopeOverlay } from '../data/defaultBlueprint';
import { resolveOrientedSegmentMeta } from '../hooks/useMetroStore';
import { computeOperationalLineIdsByStation } from './dispatchSchedules';
import {
  analyzeSegmentCurveGeometry,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineSections,
  getLineUniqueStationIds,
  isSegmentEffectivelyOperational,
} from './lineSections';
import { SUBSTATION_SPECS } from './lineStandards';
import {
  type NetworkOdEvaluation,
  undirectedSegmentKey,
} from './odFlowEngine';
import {
  findAutoMatchedLineIdsForSubstation,
  type NetworkPowerGridReport,
} from './powerGridEngine';
import { getStationTodMultiplier } from './todProsperity';
import { findActiveFaultOnSpan } from './trainSimulation';
import { BUILDING_EXTRUSION_LAYER_ID } from './buildingExtrusion';
import type { ReplayOverlayState } from './buildTimeline';
import {
  buildNetworkTrackSchematics,
  computeHalfGaugeMeters,
} from './trackSchematic';

const SRC_DISTRICTS = 'metro-25d-districts-src';
const SRC_GRATICULE = 'metro-25d-graticule-src';
const SRC_TOD = 'metro-25d-tod-src';
const SRC_SUBSTATION_COV = 'metro-25d-sub-cov-src';
const SRC_LINES = 'metro-25d-lines-src';
const SRC_OD = 'metro-25d-od-src';
const SRC_PREVIEW = 'metro-25d-preview-src';
const SRC_REPLAY = 'metro-25d-replay-src';
const SRC_PLATFORMS = 'metro-25d-platforms-src';

export const ML_25D_LAYER_IDS = [
  'metro-25d-districts-line',
  'metro-25d-graticule-line',
  'metro-25d-tod-fill',
  'metro-25d-sub-cov-fill',
  'metro-25d-sub-cov-line',
  'metro-25d-lines-sel',
  'metro-25d-lines-elevated-shadow',
  'metro-25d-lines-casing',
  'metro-25d-platforms-fill',
  'metro-25d-platforms-line',
  'metro-25d-lines-fence',
  'metro-25d-lines-core-solid',
  'metro-25d-lines-core-elevated',
  'metro-25d-lines-core-atgrade',
  'metro-25d-lines-core-planned',
  'metro-25d-lines-core-provision',
  'metro-25d-platforms-buffer',
  'metro-25d-platforms-buffer-bar',
  'metro-25d-od-glow',
  'metro-25d-od-core',
  'metro-25d-preview-casing',
  'metro-25d-preview-core',
  'metro-25d-preview-points',
  'metro-25d-replay-ghost-line',
  'metro-25d-replay-ghost-pt',
  'metro-25d-replay-glow',
  'metro-25d-replay-core',
  'metro-25d-replay-brush',
] as const;

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export function buildGeoCirclePolygon(
  center: GeoPoint,
  radiusMeters: number,
  steps = 28
): number[][][] {
  const latScale = radiusMeters / 111320;
  const lngScale =
    radiusMeters / (111320 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  const ring: number[][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    ring.push([
      center.lng + Math.cos(theta) * lngScale,
      center.lat + Math.sin(theta) * latScale,
    ]);
  }
  return [ring];
}

export function compute25dTrainScreenBearing(
  mlMap: MapLibreMap,
  pos: GeoPoint,
  fallbackBearingDeg: number
): number {
  try {
    const rad = (fallbackBearingDeg * Math.PI) / 180;
    const stepDeg = 0.00035;
    const latCos = Math.max(0.2, Math.cos((pos.lat * Math.PI) / 180));
    const nextLng = pos.lng + (Math.cos(rad) * stepDeg) / latCos;
    const nextLat = pos.lat - Math.sin(rad) * stepDeg;
    const p1 = mlMap.project([pos.lng, pos.lat]);
    const p2 = mlMap.project([nextLng, nextLat]);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    if (dx * dx + dy * dy > 0.01) {
      return (Math.atan2(dy, dx) * 180) / Math.PI;
    }
  } catch {
    // 忽略投影异常
  }
  return fallbackBearingDeg - mlMap.getBearing();
}

export function ensure25dMetroSourcesAndLayers(mlMap: MapLibreMap): void {
  const ensureSource = (id: string) => {
    if (!mlMap.getSource(id)) {
      mlMap.addSource(id, { type: 'geojson', data: EMPTY_FC });
    }
  };

  ensureSource(SRC_DISTRICTS);
  ensureSource(SRC_GRATICULE);
  ensureSource(SRC_TOD);
  ensureSource(SRC_SUBSTATION_COV);
  ensureSource(SRC_LINES);
  ensureSource(SRC_OD);
  ensureSource(SRC_PREVIEW);
  ensureSource(SRC_REPLAY);
  ensureSource(SRC_PLATFORMS);

  if (!mlMap.getLayer('metro-25d-districts-line')) {
    mlMap.addLayer({
      id: 'metro-25d-districts-line',
      type: 'line',
      source: SRC_DISTRICTS,
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#94a3b8',
        'line-width': 1.5,
        'line-opacity': 0.72,
        'line-dasharray': [5, 4],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-graticule-line')) {
    mlMap.addLayer({
      id: 'metro-25d-graticule-line',
      type: 'line',
      source: SRC_GRATICULE,
      layout: { visibility: 'none' },
      paint: {
        'line-color': '#cbd5e1',
        'line-width': 1,
        'line-opacity': 0.62,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-tod-fill')) {
    mlMap.addLayer({
      id: 'metro-25d-tod-fill',
      type: 'fill',
      source: SRC_TOD,
      layout: { visibility: 'none' },
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': ['get', 'opacity'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-sub-cov-fill')) {
    mlMap.addLayer({
      id: 'metro-25d-sub-cov-fill',
      type: 'fill',
      source: SRC_SUBSTATION_COV,
      filter: ['==', ['geometry-type'], 'Polygon'],
      layout: { visibility: 'none' },
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': 0.06,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-sub-cov-line')) {
    mlMap.addLayer({
      id: 'metro-25d-sub-cov-line',
      type: 'line',
      source: SRC_SUBSTATION_COV,
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { visibility: 'none', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': 0.72,
        'line-dasharray': [3, 3],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-lines-sel')) {
    mlMap.addLayer({
      id: 'metro-25d-lines-sel',
      type: 'line',
      source: SRC_LINES,
      filter: ['==', ['get', 'kind'], 'selection'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#0284c7',
        'line-width': ['get', 'width'],
        'line-opacity': 0.48,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-lines-elevated-shadow')) {
    mlMap.addLayer({
      id: 'metro-25d-lines-elevated-shadow',
      type: 'line',
      source: SRC_LINES,
      filter: ['==', ['get', 'kind'], 'elevated-shadow'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': 'rgba(15, 23, 42, 0.22)',
        'line-width': ['get', 'width'],
        'line-blur': 2.5,
        'line-translate': [2.5, 4.5],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-lines-casing')) {
    mlMap.addLayer({
      id: 'metro-25d-lines-casing',
      type: 'line',
      source: SRC_LINES,
      filter: ['==', ['get', 'kind'], 'casing'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-platforms-fill')) {
    mlMap.addLayer({
      id: 'metro-25d-platforms-fill',
      type: 'fill',
      source: SRC_PLATFORMS,
      filter: ['==', ['geometry-type'], 'Polygon'],
      layout: { visibility: 'none' },
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': 0.88,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-platforms-line')) {
    mlMap.addLayer({
      id: 'metro-25d-platforms-line',
      type: 'line',
      source: SRC_PLATFORMS,
      filter: ['==', ['geometry-type'], 'Polygon'],
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'strokeColor'],
        'line-width': 1.4,
        'line-opacity': 0.82,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-lines-fence')) {
    mlMap.addLayer({
      id: 'metro-25d-lines-fence',
      type: 'line',
      source: SRC_LINES,
      filter: ['==', ['get', 'kind'], 'fence'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [2.5, 2.2],
      },
    });
  }

  const addCoreLayer = (
    id: string,
    dashKind: string,
    dasharray?: number[]
  ) => {
    if (mlMap.getLayer(id)) return;
    mlMap.addLayer({
      id,
      type: 'line',
      source: SRC_LINES,
      filter: [
        'all',
        ['==', ['get', 'kind'], 'core'],
        ['==', ['get', 'dashKind'], dashKind],
      ],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        ...(dasharray ? { 'line-dasharray': dasharray } : {}),
      },
    });
  };

  addCoreLayer('metro-25d-lines-core-solid', 'solid');
  addCoreLayer('metro-25d-lines-core-elevated', 'elevated', [2.4, 1.3]);
  addCoreLayer('metro-25d-lines-core-atgrade', 'at-grade', [1.0, 1.2]);
  addCoreLayer('metro-25d-lines-core-planned', 'planned', [1.4, 1.4]);
  addCoreLayer('metro-25d-lines-core-provision', 'provision', [1.6, 1.6]);

  if (!mlMap.getLayer('metro-25d-platforms-buffer')) {
    mlMap.addLayer({
      id: 'metro-25d-platforms-buffer',
      type: 'circle',
      source: SRC_PLATFORMS,
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': 2.6,
        'circle-color': '#ffffff',
        'circle-stroke-width': 1.8,
        'circle-stroke-color': ['get', 'color'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-platforms-buffer-bar')) {
    mlMap.addLayer({
      id: 'metro-25d-platforms-buffer-bar',
      type: 'line',
      source: SRC_PLATFORMS,
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#0f172a',
        'line-width': 2.4,
        'line-opacity': 0.92,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-od-glow')) {
    mlMap.addLayer({
      id: 'metro-25d-od-glow',
      type: 'line',
      source: SRC_OD,
      filter: ['==', ['get', 'kind'], 'glow'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-od-core')) {
    mlMap.addLayer({
      id: 'metro-25d-od-core',
      type: 'line',
      source: SRC_OD,
      filter: ['==', ['get', 'kind'], 'core'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-preview-casing')) {
    mlMap.addLayer({
      id: 'metro-25d-preview-casing',
      type: 'line',
      source: SRC_PREVIEW,
      filter: ['==', ['get', 'kind'], 'casing'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': ['get', 'width'],
        'line-opacity': 0.9,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-preview-core')) {
    mlMap.addLayer({
      id: 'metro-25d-preview-core',
      type: 'line',
      source: SRC_PREVIEW,
      filter: ['==', ['get', 'kind'], 'core'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': 0.92,
        'line-dasharray': [1.8, 1.4],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-preview-points')) {
    mlMap.addLayer({
      id: 'metro-25d-preview-points',
      type: 'circle',
      source: SRC_PREVIEW,
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': 4.5,
        'circle-color': '#ffffff',
        'circle-stroke-width': 2,
        'circle-stroke-color': ['get', 'color'],
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-replay-ghost-line')) {
    mlMap.addLayer({
      id: 'metro-25d-replay-ghost-line',
      type: 'line',
      source: SRC_REPLAY,
      filter: ['==', ['get', 'kind'], 'ghost-line'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['coalesce', ['get', 'width'], 2.2],
        'line-opacity': 0.16,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-replay-ghost-pt')) {
    mlMap.addLayer({
      id: 'metro-25d-replay-ghost-pt',
      type: 'circle',
      source: SRC_REPLAY,
      filter: ['==', ['get', 'kind'], 'ghost-pt'],
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': 3,
        'circle-color': '#ffffff',
        'circle-stroke-width': 1.2,
        'circle-stroke-color': '#94a3b8',
        'circle-opacity': 0.45,
        'circle-stroke-opacity': 0.45,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-replay-glow')) {
    mlMap.addLayer({
      id: 'metro-25d-replay-glow',
      type: 'line',
      source: SRC_REPLAY,
      filter: ['==', ['get', 'kind'], 'glow'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 11,
        'line-blur': 4,
        'line-opacity': 0.38,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-replay-core')) {
    mlMap.addLayer({
      id: 'metro-25d-replay-core',
      type: 'line',
      source: SRC_REPLAY,
      filter: ['==', ['get', 'kind'], 'core'],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['coalesce', ['get', 'width'], 2.2],
        'line-opacity': 1,
      },
    });
  }

  if (!mlMap.getLayer('metro-25d-replay-brush')) {
    mlMap.addLayer({
      id: 'metro-25d-replay-brush',
      type: 'circle',
      source: SRC_REPLAY,
      filter: ['==', ['get', 'kind'], 'brush'],
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': 7,
        'circle-color': '#ffffff',
        'circle-stroke-width': 3.5,
        'circle-stroke-color': ['get', 'color'],
      },
    });
  }
}

export function set25dLayersVisibility(
  mlMap: MapLibreMap,
  visible: boolean
): void {
  const vis = visible ? 'visible' : 'none';
  if (mlMap.getLayer(BUILDING_EXTRUSION_LAYER_ID)) {
    mlMap.setLayoutProperty(BUILDING_EXTRUSION_LAYER_ID, 'visibility', vis);
  }
  for (const id of ML_25D_LAYER_IDS) {
    if (mlMap.getLayer(id)) {
      mlMap.setLayoutProperty(id, 'visibility', vis);
    }
  }
}

function setSourceData(
  mlMap: MapLibreMap,
  sourceId: string,
  fc: GeoJSON.FeatureCollection
): void {
  const src = mlMap.getSource(sourceId) as GeoJSONSource | undefined;
  src?.setData(fc);
}

export function sync25dDistrictsAndGraticule(
  mlMap: MapLibreMap,
  cityPreset: CityPresetId,
  customCity: CustomCityLocation | null | undefined,
  layerVisibility: LayerVisibility
): void {
  const distFeatures: GeoJSON.Feature[] = [];
  if (layerVisibility.districts) {
    const scope = buildCityScopeOverlay(cityPreset, customCity);
    const coords = scope.coordinates.map((pt) => [pt.lng, pt.lat]);
    if (coords.length > 0) {
      coords.push(coords[0]);
      distFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
  }
  setSourceData(mlMap, SRC_DISTRICTS, {
    type: 'FeatureCollection',
    features: distFeatures,
  });

  const gratFeatures: GeoJSON.Feature[] = [];
  if (layerVisibility.graticule) {
    const b = mlMap.getBounds();
    const zoom = mlMap.getZoom() + 1;
    const step = zoom >= 14 ? 0.01 : zoom >= 12 ? 0.02 : zoom >= 10 ? 0.05 : 0.2;
    const sLat = Math.floor(b.getSouth() / step) * step;
    const eLat = Math.ceil(b.getNorth() / step) * step;
    const sLng = Math.floor(b.getWest() / step) * step;
    const eLng = Math.ceil(b.getEast() / step) * step;
    for (let lat = sLat; lat <= eLat; lat += step) {
      gratFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [b.getWest(), lat],
            [b.getEast(), lat],
          ],
        },
      });
    }
    for (let lng = sLng; lng <= eLng; lng += step) {
      gratFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [lng, b.getSouth()],
            [lng, b.getNorth()],
          ],
        },
      });
    }
  }
  setSourceData(mlMap, SRC_GRATICULE, {
    type: 'FeatureCollection',
    features: gratFeatures,
  });
}

export function sync25dTodLayer(
  mlMap: MapLibreMap,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  layerVisibility: LayerVisibility,
  mapViewMode: MapViewMode,
  realism?: RealismConfig
): void {
  if (
    !layerVisibility.todGlow ||
    mapViewMode === 'od-flow' ||
    realism?.todGrowthEnabled === false
  ) {
    setSourceData(mlMap, SRC_TOD, EMPTY_FC);
    return;
  }

  const features: GeoJSON.Feature[] = [];
  const opLinesByStation = computeOperationalLineIdsByStation(lines, stations);
  for (const station of Object.values(stations)) {
    const opCount = opLinesByStation[station.id]?.size ?? 0;
    if (opCount <= 0) continue;
    const todInfo = getStationTodMultiplier(station, true, opCount);
    features.push({
      type: 'Feature',
      properties: {
        color: todInfo.spec.haloColor,
        opacity: todInfo.spec.haloOpacity * 0.52,
      },
      geometry: {
        type: 'Polygon',
        coordinates: buildGeoCirclePolygon(
          station.position,
          todInfo.spec.haloRadiusMeters,
          24
        ),
      },
    });
    features.push({
      type: 'Feature',
      properties: {
        color: todInfo.spec.haloColor,
        opacity: todInfo.spec.haloOpacity,
      },
      geometry: {
        type: 'Polygon',
        coordinates: buildGeoCirclePolygon(
          station.position,
          todInfo.spec.haloRadiusMeters * 0.48,
          24
        ),
      },
    });
  }

  setSourceData(mlMap, SRC_TOD, { type: 'FeatureCollection', features });
}

export function sync25dLinesLayer(params: {
  mlMap: MapLibreMap;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  depots: Record<string, MetroDepot>;
  substations: Record<string, MetroSubstation>;
  powerGridReport?: NetworkPowerGridReport;
  activeLineId: string | null;
  selection: SelectionTarget;
  mapViewMode: MapViewMode;
  odEvaluation: NetworkOdEvaluation;
  activeFaults: SegmentFault[];
  hideUiForScreenshot: boolean;
  trackRenderMode?: TrackRenderMode;
  zoomLevel?: number;
  replayActive?: boolean;
  dragStationOverride?: { stationId: string; position: GeoPoint } | null;
  dragDepotOverride?: { depotId: string; position: GeoPoint } | null;
  dragSubstationOverride?: { substationId: string; position: GeoPoint } | null;
  dragWaypointOverride?: {
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
  } | null;
}): void {
  const {
    mlMap,
    lines,
    stations,
    depots,
    substations,
    powerGridReport,
    activeLineId,
    selection,
    mapViewMode,
    odEvaluation,
    activeFaults,
    hideUiForScreenshot,
    trackRenderMode = 'simple',
    zoomLevel,
    replayActive = false,
    dragStationOverride,
    dragDepotOverride,
    dragSubstationOverride,
    dragWaypointOverride,
  } = params;
  if (replayActive) {
    // 回放模式由 sync25dReplayLayer 獨立繪製單一連續細實線，避免疊加分段線／白邊／股道
    setSourceData(mlMap, SRC_SUBSTATION_COV, EMPTY_FC);
    setSourceData(mlMap, SRC_PLATFORMS, EMPTY_FC);
    setSourceData(mlMap, SRC_LINES, EMPTY_FC);
    return;
  }
  const isSchematic = trackRenderMode === 'schematic';
  const effectiveZoom = zoomLevel ?? Math.max(10, Math.min(18, mlMap.getZoom() + 1));
  const isFarZoom = effectiveZoom < 12;
  const isMidZoom = !isFarZoom && effectiveZoom < 13.5;
  const refCenter = mlMap.getCenter();
  const halfGaugeMeters = computeHalfGaugeMeters(refCenter.lat, effectiveZoom);

  const getStationPos = (st: MetroStation): GeoPoint =>
    dragStationOverride?.stationId === st.id
      ? dragStationOverride.position
      : st.position;

  // 1. 变电所覆盖圈与馈线（远景只保留线路与地图）
  const subCovFeatures: GeoJSON.Feature[] = [];
  if (!isFarZoom && selection?.kind === 'substation' && !hideUiForScreenshot) {
    const selSub = substations[selection.substationId];
    if (selSub) {
      const subPos =
        dragSubstationOverride?.substationId === selSub.id
          ? dragSubstationOverride.position
          : selSub.position;
      const spec = SUBSTATION_SPECS[selSub.tier];
      const subLoad = powerGridReport?.substations[selSub.id];
      const feedColor =
        subLoad?.status === 'overloaded'
          ? '#e11d48'
          : subLoad?.status === 'tight'
          ? '#d97706'
          : '#0f766e';

      const ringCoords = buildGeoCirclePolygon(
        subPos,
        spec.coverageRadiusKm * 1000,
        40
      );
      subCovFeatures.push({
        type: 'Feature',
        properties: { color: feedColor, width: 1.5 },
        geometry: { type: 'Polygon', coordinates: ringCoords },
      });
      subCovFeatures.push({
        type: 'Feature',
        properties: { color: feedColor, width: 1.5 },
        geometry: { type: 'LineString', coordinates: ringCoords[0] },
      });

      const servedLineIds =
        subLoad?.servedLineIds ??
        (selSub.connectedLineIds && selSub.connectedLineIds.length > 0
          ? selSub.connectedLineIds
          : findAutoMatchedLineIdsForSubstation(
              subPos,
              spec.coverageRadiusKm,
              lines,
              stations
            ));

      for (const lid of servedLineIds) {
        const ln = lines.find((l) => l.id === lid);
        if (!ln) continue;
        let nearestSt: MetroStation | null = null;
        let nearestScore = Infinity;
        for (const sid of getLineUniqueStationIds(ln)) {
          const st = stations[sid];
          if (!st) continue;
          const p = getStationPos(st);
          const d = Math.hypot(p.lat - subPos.lat, p.lng - subPos.lng);
          if (d < nearestScore) {
            nearestScore = d;
            nearestSt = st;
          }
        }
        if (nearestSt) {
          const p = getStationPos(nearestSt);
          subCovFeatures.push({
            type: 'Feature',
            properties: { color: ln.color, width: 2.2 },
            geometry: {
              type: 'LineString',
              coordinates: [
                [subPos.lng, subPos.lat],
                [p.lng, p.lat],
              ],
            },
          });
        }
      }
    }
  }
  setSourceData(mlMap, SRC_SUBSTATION_COV, {
    type: 'FeatureCollection',
    features: subCovFeatures,
  });

  // 2. 轨道段 + 车辆段联络线
  const lineFeatures: GeoJSON.Feature[] = [];
  const platformFeatures: GeoJSON.Feature[] = [];

  if (isFarZoom) {
    // 远景（zoom < 12）：每条线路按连通区段合并为单一连续细实线，无分段、无虚线、无粗白边
    const slimWidth = Math.max(
      1.3,
      Math.min(2.4, 1.3 + ((effectiveZoom - 8) / 4) * 1.1)
    );
    for (const line of lines) {
      const isActive = line.id === activeLineId;
      const lineW = isActive ? slimWidth + 0.5 : slimWidth;
      const opacity =
        mapViewMode === 'od-flow' ? 0.5 : isActive ? 1 : 0.9;
      for (const sec of getLineSections(line)) {
        const stitched: number[][] = [];
        for (let idx = 0; idx < sec.length - 1; idx += 1) {
          const fromId = sec[idx];
          const toId = sec[idx + 1];
          const fromSt = stations[fromId];
          const toSt = stations[toId];
          if (!fromSt || !toSt) continue;
          const segMeta = resolveOrientedSegmentMeta(
            line.segmentMeta,
            fromId,
            toId
          );
          const activeWaypoints =
            dragWaypointOverride &&
            dragWaypointOverride.lineId === line.id &&
            dragWaypointOverride.fromId === fromId &&
            dragWaypointOverride.toId === toId
              ? dragWaypointOverride.waypoints
              : segMeta.waypoints;
          const curveGeoPts = sampleSegmentCurve(
            getStationPos(fromSt),
            getStationPos(toSt),
            activeWaypoints
          );
          for (let k = 0; k < curveGeoPts.length; k++) {
            if (idx > 0 && k === 0 && stitched.length > 0) continue;
            stitched.push([curveGeoPts[k].lng, curveGeoPts[k].lat]);
          }
        }
        if (stitched.length >= 2) {
          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind: 'solid',
              color: line.color,
              width: lineW,
              opacity,
            },
            geometry: { type: 'LineString', coordinates: stitched },
          });
        }
      }
    }
    setSourceData(mlMap, SRC_PLATFORMS, {
      type: 'FeatureCollection',
      features: platformFeatures,
    });
    setSourceData(mlMap, SRC_LINES, {
      type: 'FeatureCollection',
      features: lineFeatures,
    });
    return;
  }

  for (const depot of Object.values(depots)) {
    if (!depot.connectedStationId) continue;
    const targetSt = stations[depot.connectedStationId];
    if (!targetSt) continue;
    const dpPos =
      dragDepotOverride?.depotId === depot.id
        ? dragDepotOverride.position
        : depot.position;
    const leadCurve = sampleSegmentCurve(
      dpPos,
      getStationPos(targetSt),
      depot.leadWaypoints
    );
    const coords = leadCurve.map((pt) => [pt.lng, pt.lat]);
    const isDepotSel =
      selection?.kind === 'depot' && selection.depotId === depot.id;

    lineFeatures.push({
      type: 'Feature',
      properties: {
        kind: 'casing',
        width: isDepotSel ? 5.2 : 4,
        opacity: mapViewMode === 'od-flow' ? 0.55 : 0.85,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
    lineFeatures.push({
      type: 'Feature',
      properties: {
        kind: 'core',
        dashKind: 'planned',
        color: isDepotSel ? '#0284c7' : '#64748b',
        width: 2.2,
        opacity: mapViewMode === 'od-flow' ? 0.45 : 0.9,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  if (isSchematic) {
    const schematics = buildNetworkTrackSchematics({
      lines,
      stations,
      halfGaugeMeters,
      getStationPos,
      dragWaypointOverride,
    });
    const railWidth = effectiveZoom >= 14 ? 2.2 : isMidZoom ? 1.35 : 1.75;
    const casingWidth = railWidth + (isMidZoom ? 1.3 : 1.8);

    for (const sc of schematics) {
      const line = lines.find((l) => l.id === sc.lineId);
      if (!line) continue;
      const isActive = line.id === activeLineId;
      const lineRailWidth = isActive ? railWidth + 0.3 : railWidth;
      const fullUpCoords = sc.fullUpTrack.map((p) => [p.lng, p.lat]);
      const fullDownCoords = sc.fullDownTrack.map((p) => [p.lng, p.lat]);

      // 1) 整段連續白色套管描邊（確保轉彎／站口 0 斷裂缺口）
      const casingOpacity = mapViewMode === 'od-flow' ? 0.35 : 0.8;
      lineFeatures.push(
        {
          type: 'Feature',
          properties: { kind: 'casing', width: casingWidth, opacity: casingOpacity },
          geometry: { type: 'LineString', coordinates: fullUpCoords },
        },
        {
          type: 'Feature',
          properties: { kind: 'casing', width: casingWidth, opacity: casingOpacity },
          geometry: { type: 'LineString', coordinates: fullDownCoords },
        }
      );

      // 2) 雙島四線平滑 S 型分叉外側越行軌道
      for (const outer of sc.outerBypassTracks) {
        const oCoords = outer.map((p) => [p.lng, p.lat]);
        lineFeatures.push(
          {
            type: 'Feature',
            properties: { kind: 'casing', width: casingWidth, opacity: casingOpacity },
            geometry: { type: 'LineString', coordinates: oCoords },
          },
          {
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind: 'solid',
              color: sc.lineColor,
              width: Math.max(1.6, lineRailWidth - 0.25),
              opacity: mapViewMode === 'od-flow' ? 0.38 : 0.94,
            },
            geometry: { type: 'LineString', coordinates: oCoords },
          }
        );
      }

      // 3) 依區間切片繪製著色軌道（共享精準邊界頂點 + 圓頭連接）
      for (const seg of sc.segments) {
        const { fromId, toId, sectionIndex, segmentIndex } = seg;
        const fromSt = stations[fromId];
        const toSt = stations[toId];
        if (!fromSt || !toSt) continue;

        const segMeta = resolveOrientedSegmentMeta(
          line.segmentMeta,
          fromId,
          toId
        );
        const underConstruction = !isSegmentEffectivelyOperational(
          line,
          segMeta,
          fromId,
          toId
        );
        const isSelected =
          selection?.kind === 'segment' &&
          selection.lineId === line.id &&
          selection.sectionIndex === sectionIndex &&
          selection.segmentIndex === segmentIndex;
        const segFlow =
          odEvaluation.segments[undirectedSegmentKey(line.id, fromId, toId)];

        let strokeColor = line.color;
        let restOpacity = underConstruction
          ? isSelected
            ? 0.85
            : 0.56
          : isActive || isSelected
          ? 1
          : 0.94;

        if (mapViewMode === 'congestion') {
          if (underConstruction) {
            strokeColor = '#94a3b8';
            restOpacity = 0.45;
          } else {
            const lf = segFlow?.loadFactor ?? 0;
            strokeColor = lf >= 0.9 ? '#e11d48' : lf >= 0.65 ? '#d97706' : '#16a34a';
            restOpacity = 0.96;
          }
        } else if (mapViewMode === 'od-flow') {
          restOpacity = underConstruction ? 0.22 : 0.42;
        }

        const dashKind = underConstruction
          ? 'planned'
          : segMeta.alignment === 'elevated'
          ? 'elevated'
          : segMeta.alignment === 'at-grade'
          ? 'at-grade'
          : 'solid';

        const centerCoords = seg.centerLine.map((p) => [p.lng, p.lat]);
        const upCoords = seg.upTrack.map((p) => [p.lng, p.lat]);
        const downCoords = seg.downTrack.map((p) => [p.lng, p.lat]);

        if (isSelected) {
          lineFeatures.push({
            type: 'Feature',
            properties: { kind: 'selection', width: lineRailWidth * 4 + 6 },
            geometry: { type: 'LineString', coordinates: centerCoords },
          });
        }

        if (segMeta.alignment === 'elevated' && !underConstruction) {
          lineFeatures.push({
            type: 'Feature',
            properties: { kind: 'elevated-shadow', width: lineRailWidth * 2 + 5 },
            geometry: { type: 'LineString', coordinates: centerCoords },
          });
        }

        const segFault = findActiveFaultOnSpan(activeFaults, line.id, fromId, toId);
        const curveGeoInfo = analyzeSegmentCurveGeometry(
          getStationPos(fromSt),
          getStationPos(toSt),
          segMeta.waypoints,
          segMeta.designSpeedKmh ?? 80
        );
        const isTimedConstruction =
          underConstruction &&
          typeof segMeta.constructionStartTotalMinute === 'number' &&
          typeof segMeta.constructionDurationMinutes === 'number' &&
          segMeta.constructionDurationMinutes > 0;

        if (underConstruction) {
          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'fence',
              color: isTimedConstruction ? '#f59e0b' : '#94a3b8',
              width: lineRailWidth * 2 + 6,
              opacity: 0.4,
            },
            geometry: { type: 'LineString', coordinates: centerCoords },
          });
        } else if (curveGeoInfo.hasSharpBend && !segFault) {
          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'fence',
              color: '#f59e0b',
              width: lineRailWidth * 2 + 6,
              opacity: 0.65,
            },
            geometry: { type: 'LineString', coordinates: centerCoords },
          });
        }
        if (segFault) {
          const isCritical =
            segFault.type === 'single-track-block' ||
            segFault.type === 'track-intrusion';
          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'fence',
              color: isCritical ? '#e11d48' : '#d97706',
              width: lineRailWidth * 2 + 9,
              opacity: 0.72,
            },
            geometry: { type: 'LineString', coordinates: centerCoords },
          });
        }

        lineFeatures.push(
          {
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind,
              color: strokeColor,
              width: underConstruction ? Math.max(1.4, lineRailWidth - 0.5) : lineRailWidth,
              opacity: restOpacity,
            },
            geometry: { type: 'LineString', coordinates: upCoords },
          },
          {
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind,
              color: strokeColor,
              width: underConstruction ? Math.max(1.4, lineRailWidth - 0.5) : lineRailWidth,
              opacity: restOpacity,
            },
            geometry: { type: 'LineString', coordinates: downCoords },
          }
        );
      }

      // 4) 站台多邊形（貼合曲線切線）
      for (const plat of sc.platforms) {
        const ring = plat.corners.map((p) => [p.lng, p.lat]);
        ring.push(ring[0]);
        platformFeatures.push({
          type: 'Feature',
          properties: {
            color: plat.color,
            strokeColor: plat.strokeColor,
          },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      }

      // 5) 單渡線 / 八字交叉渡線 / 折返線 / 中置存車袋軌
      for (const extra of sc.crossoverTracks) {
        if (extra.length < 2) continue;
        const eCoords = extra.map((p) => [p.lng, p.lat]);
        lineFeatures.push(
          {
            type: 'Feature',
            properties: { kind: 'casing', width: casingWidth - 0.6, opacity: 0.72 },
            geometry: { type: 'LineString', coordinates: eCoords },
          },
          {
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind: 'solid',
              color: sc.lineColor,
              width: Math.max(1.5, lineRailWidth - 0.45),
              opacity: mapViewMode === 'od-flow' ? 0.42 : 0.92,
            },
            geometry: { type: 'LineString', coordinates: eCoords },
          }
        );
      }

      // 6) 預留延伸道與預留換乘聯絡線（虛線淡色呈現）
      for (const prov of sc.provisionTracks) {
        if (prov.length < 2) continue;
        lineFeatures.push({
          type: 'Feature',
          properties: {
            kind: 'core',
            dashKind: 'provision',
            color: sc.lineColor,
            width: Math.max(1.3, lineRailWidth - 0.7),
            opacity: mapViewMode === 'od-flow' ? 0.25 : 0.48,
          },
          geometry: {
            type: 'LineString',
            coordinates: prov.map((p) => [p.lng, p.lat]),
          },
        });
      }

      // 7) 止衝擋 T 型垂直橫線（Buffer Stop）
      for (const [b1, b2] of sc.bufferStopBars) {
        platformFeatures.push({
          type: 'Feature',
          properties: { color: '#0f172a' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [b1.lng, b1.lat],
              [b2.lng, b2.lat],
            ],
          },
        });
      }
    }
  } else {
    for (const line of lines) {
      const isActive = line.id === activeLineId;
      const sections = getLineSections(line);
      sections.forEach((sec, sectionIndex) => {
        for (let idx = 0; idx < sec.length - 1; idx += 1) {
          const fromId = sec[idx];
          const toId = sec[idx + 1];
          const fromSt = stations[fromId];
          const toSt = stations[toId];
          if (!fromSt || !toSt) continue;

          const segMeta = resolveOrientedSegmentMeta(
            line.segmentMeta,
            fromId,
            toId
          );
          const underConstruction = !isSegmentEffectivelyOperational(
            line,
            segMeta,
            fromId,
            toId
          );
          const activeWaypoints =
            dragWaypointOverride &&
            dragWaypointOverride.lineId === line.id &&
            dragWaypointOverride.fromId === fromId &&
            dragWaypointOverride.toId === toId
              ? dragWaypointOverride.waypoints
              : segMeta.waypoints;

          const curveGeoPts = sampleSegmentCurve(
            getStationPos(fromSt),
            getStationPos(toSt),
            activeWaypoints
          );
          const coords = curveGeoPts.map((pt) => [pt.lng, pt.lat]);

          const isSelected =
            selection?.kind === 'segment' &&
            selection.lineId === line.id &&
            selection.sectionIndex === sectionIndex &&
            selection.segmentIndex === idx;

          const segFlow =
            odEvaluation.segments[undirectedSegmentKey(line.id, fromId, toId)];

          let strokeColor = line.color;
          let baseWeight = isMidZoom
            ? isActive
              ? 3.8
              : 2.8
            : isActive
            ? 4.8
            : 3.6;
          let restOpacity = underConstruction
            ? isSelected
              ? 0.85
              : 0.58
            : isActive || isSelected
            ? 1
            : 0.94;

          if (mapViewMode === 'congestion') {
            if (underConstruction) {
              strokeColor = '#94a3b8';
              restOpacity = 0.45;
            } else {
              const lf = segFlow?.loadFactor ?? 0;
              if (lf >= 0.9) {
                strokeColor = '#e11d48';
                baseWeight = isMidZoom ? 4.8 : 5.8;
                restOpacity = 0.98;
              } else if (lf >= 0.65) {
                strokeColor = '#d97706';
                baseWeight = isMidZoom ? 4.1 : 5.0;
                restOpacity = 0.96;
              } else {
                strokeColor = '#16a34a';
                baseWeight = isMidZoom ? 3.4 : 4.2;
                restOpacity = 0.92;
              }
            }
          } else if (mapViewMode === 'od-flow') {
            restOpacity = underConstruction ? 0.24 : 0.44;
          }

          const dashKind = underConstruction
            ? 'planned'
            : segMeta.alignment === 'elevated'
            ? 'elevated'
            : segMeta.alignment === 'at-grade'
            ? 'at-grade'
            : 'solid';

          if (isSelected) {
            lineFeatures.push({
              type: 'Feature',
              properties: { kind: 'selection', width: baseWeight + 9 },
              geometry: { type: 'LineString', coordinates: coords },
            });
          }

          if (segMeta.alignment === 'elevated' && !underConstruction) {
            lineFeatures.push({
              type: 'Feature',
              properties: { kind: 'elevated-shadow', width: baseWeight + 4 },
              geometry: { type: 'LineString', coordinates: coords },
            });
          }

          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'casing',
              width: baseWeight + (isMidZoom ? 2 : 2.8),
              opacity:
                mapViewMode === 'od-flow'
                  ? 0.55
                  : underConstruction
                  ? 0.8
                  : 0.96,
            },
            geometry: { type: 'LineString', coordinates: coords },
          });

          const curveGeoInfo = analyzeSegmentCurveGeometry(
            getStationPos(fromSt),
            getStationPos(toSt),
            activeWaypoints,
            segMeta.designSpeedKmh ?? 80
          );
          const segFault = findActiveFaultOnSpan(
            activeFaults,
            line.id,
            fromId,
            toId
          );
          const isTimedConstruction =
            underConstruction &&
            typeof segMeta.constructionStartTotalMinute === 'number' &&
            typeof segMeta.constructionDurationMinutes === 'number' &&
            segMeta.constructionDurationMinutes > 0;

          if (underConstruction) {
            lineFeatures.push({
              type: 'Feature',
              properties: {
                kind: 'fence',
                color: isTimedConstruction ? '#f59e0b' : '#94a3b8',
                width: baseWeight + 4,
                opacity: 0.44,
              },
              geometry: { type: 'LineString', coordinates: coords },
            });
          }

          if (curveGeoInfo.hasSharpBend && !segFault) {
            lineFeatures.push({
              type: 'Feature',
              properties: {
                kind: 'fence',
                color: '#f59e0b',
                width: baseWeight + 4.5,
                opacity: 0.72,
              },
              geometry: { type: 'LineString', coordinates: coords },
            });
          }

          if (segFault) {
            const isCriticalFault =
              segFault.type === 'single-track-block' ||
              segFault.type === 'track-intrusion';
            lineFeatures.push({
              type: 'Feature',
              properties: {
                kind: 'fence',
                color: isCriticalFault ? '#e11d48' : '#d97706',
                width: baseWeight + 8,
                opacity: 0.75,
              },
              geometry: { type: 'LineString', coordinates: coords },
            });
          }

          lineFeatures.push({
            type: 'Feature',
            properties: {
              kind: 'core',
              dashKind,
              color: strokeColor,
              width: baseWeight,
              opacity: restOpacity,
            },
            geometry: { type: 'LineString', coordinates: coords },
          });
        }
      });
    }
  }

  setSourceData(mlMap, SRC_PLATFORMS, {
    type: 'FeatureCollection',
    features: platformFeatures,
  });
  setSourceData(mlMap, SRC_LINES, {
    type: 'FeatureCollection',
    features: lineFeatures,
  });
}

function buildCurvedOdArcCoords(
  a: GeoPoint,
  b: GeoPoint,
  indexOffset = 0
): number[][] {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return [
      [a.lng, a.lat],
      [b.lng, b.lat],
    ];
  }
  const nx = -dy / len;
  const ny = dx / len;
  const bend = len * (0.14 + (indexOffset % 3) * 0.03) * (indexOffset % 2 === 0 ? 1 : -1);
  const ctrl: GeoPoint = {
    lat: (a.lat + b.lat) * 0.5 + ny * bend,
    lng: (a.lng + b.lng) * 0.5 + nx * bend,
  };
  const coords: number[][] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    coords.push([
      u * u * a.lng + 2 * u * t * ctrl.lng + t * t * b.lng,
      u * u * a.lat + 2 * u * t * ctrl.lat + t * t * b.lat,
    ]);
  }
  return coords;
}

export function sync25dOdLayer(params: {
  mlMap: MapLibreMap;
  selection: SelectionTarget;
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  mapViewMode: MapViewMode;
  trackedPassenger: TrackedPassengerPlan | null;
  trackedPassengerState: TrackedPassengerLiveState | null;
  hideUiForScreenshot: boolean;
}): void {
  const {
    mlMap,
    selection,
    stations,
    odEvaluation,
    mapViewMode,
    trackedPassenger,
    hideUiForScreenshot,
  } = params;

  if (hideUiForScreenshot) {
    setSourceData(mlMap, SRC_OD, EMPTY_FC);
    return;
  }

  const features: GeoJSON.Feature[] = [];

  if (selection?.kind === 'station') {
    const focusSt = stations[selection.stationId];
    const pairs = odEvaluation.topOdPairsByStation[selection.stationId] ?? [];
    if (focusSt && pairs.length > 0) {
      const isOdMode = mapViewMode === 'od-flow';
      const sorted = [...pairs]
        .map((p) => ({
          pair: p,
          trips: p.outboundTrips > 0 ? p.outboundTrips : Math.round(p.totalTrips * 0.5),
        }))
        .filter((it) => it.trips > 0 && Boolean(stations[it.pair.partnerStationId]))
        .sort((a, b) => b.trips - a.trips)
        .slice(0, isOdMode ? 12 : 8);

      const maxTrips = Math.max(1, sorted[0]?.trips ?? 1);
      sorted.forEach((it, idx) => {
        const dest = stations[it.pair.partnerStationId];
        if (!dest) return;
        const ratio = it.trips / maxTrips;
        const coords = buildCurvedOdArcCoords(focusSt.position, dest.position, idx);
        features.push({
          type: 'Feature',
          properties: {
            kind: 'glow',
            color: '#6366f1',
            width: 3 + ratio * (isOdMode ? 7 : 5),
            opacity: 0.16 + ratio * 0.14,
          },
          geometry: { type: 'LineString', coordinates: coords },
        });
        features.push({
          type: 'Feature',
          properties: {
            kind: 'core',
            color: '#4f46e5',
            width: 1.5 + ratio * (isOdMode ? 4 : 3),
            opacity: 0.45 + ratio * 0.4,
          },
          geometry: { type: 'LineString', coordinates: coords },
        });
      });
    }
  } else if (mapViewMode === 'od-flow') {
    const seenPairs = new Set<string>();
    const topPairs: Array<{ a: string; b: string; trips: number }> = [];
    for (const [originId, list] of Object.entries(
      odEvaluation.topOdPairsByStation
    )) {
      for (const item of list) {
        const key =
          originId < item.partnerStationId
            ? `${originId}<->${item.partnerStationId}`
            : `${item.partnerStationId}<->${originId}`;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        topPairs.push({
          a: originId,
          b: item.partnerStationId,
          trips: item.totalTrips,
        });
      }
    }
    topPairs.sort((x, y) => y.trips - x.trips);
    const maxNetTrips = Math.max(1, topPairs[0]?.trips ?? 1);
    topPairs.slice(0, 14).forEach((pair, idx) => {
      const a = stations[pair.a];
      const b = stations[pair.b];
      if (!a || !b) return;
      const ratio = pair.trips / maxNetTrips;
      const coords = buildCurvedOdArcCoords(a.position, b.position, idx);
      features.push({
        type: 'Feature',
        properties: {
          kind: 'core',
          color: '#6366f1',
          width: 1.6 + ratio * 2.8,
          opacity: 0.36 + ratio * 0.34,
        },
        geometry: { type: 'LineString', coordinates: coords },
      });
    });
  }

  if (trackedPassenger) {
    for (const leg of trackedPassenger.legs) {
      const coords: number[][] = [];
      for (const sid of leg.stationIds) {
        const st = stations[sid];
        if (st) coords.push([st.position.lng, st.position.lat]);
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          properties: {
            kind: 'glow',
            color: leg.lineColor || '#0284c7',
            width: 9,
            opacity: 0.35,
          },
          geometry: { type: 'LineString', coordinates: coords },
        });
        features.push({
          type: 'Feature',
          properties: {
            kind: 'core',
            color: leg.lineColor || '#0284c7',
            width: 4,
            opacity: 0.95,
          },
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    }
  }

  setSourceData(mlMap, SRC_OD, { type: 'FeatureCollection', features });
}

export function sync25dPreviewLayer(params: {
  mlMap: MapLibreMap;
  curveGeoPts: GeoPoint[];
  waypoints: GeoPoint[];
  color: string;
  weight: number;
} | null, mlMapFallback?: MapLibreMap): void {
  if (!params) {
    if (mlMapFallback) setSourceData(mlMapFallback, SRC_PREVIEW, EMPTY_FC);
    return;
  }
  const { mlMap, curveGeoPts, waypoints, color, weight } = params;
  const coords = curveGeoPts.map((p) => [p.lng, p.lat]);
  const features: GeoJSON.Feature[] = [];
  if (coords.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'casing', width: weight + 3.5 },
      geometry: { type: 'LineString', coordinates: coords },
    });
    features.push({
      type: 'Feature',
      properties: { kind: 'core', color, width: weight },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }
  for (const wp of waypoints) {
    features.push({
      type: 'Feature',
      properties: { color },
      geometry: { type: 'Point', coordinates: [wp.lng, wp.lat] },
    });
  }
  setSourceData(mlMap, SRC_PREVIEW, { type: 'FeatureCollection', features });
}

export function resolve25dAlignmentLabel(align: TrackAlignmentType): string {
  return align === 'elevated' ? '高架' : align === 'at-grade' ? '地面' : '地下';
}

function slicePolylineByFraction(
  pts: GeoPoint[],
  fraction: number
): { sliced: GeoPoint[]; tip: GeoPoint | null } {
  if (pts.length === 0) return { sliced: [], tip: null };
  if (pts.length === 1) return { sliced: [pts[0]], tip: pts[0] };
  const clamped = Math.max(0, Math.min(1, fraction));
  if (clamped <= 0.001) return { sliced: [pts[0]], tip: pts[0] };
  if (clamped >= 0.999) return { sliced: pts, tip: pts[pts.length - 1] };

  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const dx = pts[i + 1].lng - pts[i].lng;
    const dy = pts[i + 1].lat - pts[i].lat;
    const len = Math.hypot(dx, dy);
    segLens.push(len);
    total += len;
  }
  if (total <= 1e-12) return { sliced: [pts[0]], tip: pts[0] };

  const target = total * clamped;
  let accum = 0;
  const sliced: GeoPoint[] = [pts[0]];
  for (let i = 0; i < segLens.length; i += 1) {
    const segLen = segLens[i];
    if (accum + segLen >= target) {
      const localT = segLen > 1e-12 ? (target - accum) / segLen : 0;
      const tip: GeoPoint = {
        lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * localT,
        lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * localT,
      };
      sliced.push(tip);
      return { sliced, tip };
    }
    sliced.push(pts[i + 1]);
    accum += segLen;
  }
  return { sliced: pts, tip: pts[pts.length - 1] };
}

export function computeReplayStrokeWidth(zoom: number): number {
  if (zoom < 12) {
    return Math.max(1.3, Math.min(2.4, 1.3 + ((zoom - 8) / 4) * 1.1));
  }
  if (zoom < 13.5) {
    return 2.4 + ((zoom - 12) / 1.5) * 0.6;
  }
  return Math.min(3.8, 3.0 + ((zoom - 13.5) / 3) * 0.8);
}

export function sync25dReplayLayer(
  mlMap: MapLibreMap,
  replayOverlay: ReplayOverlayState | null | undefined,
  zoomLevel?: number
): void {
  if (!mlMap.getSource(SRC_REPLAY)) return;
  if (!replayOverlay || !replayOverlay.active) {
    setSourceData(mlMap, SRC_REPLAY, EMPTY_FC);
    return;
  }

  const effectiveZoom = zoomLevel ?? Math.max(8, Math.min(18, mlMap.getZoom() + 1));
  const strokeWidth = computeReplayStrokeWidth(effectiveZoom);
  const features: GeoJSON.Feature[] = [];

  if (replayOverlay.showFutureGhost) {
    for (const gl of replayOverlay.ghostLines) {
      if (gl.points.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { kind: 'ghost-line', color: gl.color, width: strokeWidth },
          geometry: {
            type: 'LineString',
            coordinates: gl.points.map((p) => [p.lng, p.lat]),
          },
        });
      }
    }
  }

  for (const cl of replayOverlay.continuousLines) {
    if (cl.points.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { kind: 'core', color: cl.color, width: strokeWidth },
        geometry: {
          type: 'LineString',
          coordinates: cl.points.map((p) => [p.lng, p.lat]),
        },
      });
    }
  }

  setSourceData(mlMap, SRC_REPLAY, { type: 'FeatureCollection', features });
}

