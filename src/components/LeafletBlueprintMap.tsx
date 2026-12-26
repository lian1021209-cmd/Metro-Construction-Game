import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Map as MapLibreMap,
  Marker as MapLibreMarker,
  setWorkerUrl,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  BASEMAP_SOURCES,
  buildCityScopeOverlay,
  CITY_BOUNDS_DELTA,
  CITY_PRESETS,
  MAX_CITY_ZOOM,
  MIN_CITY_ZOOM,
} from '../data/defaultBlueprint';
import { resolveOrientedSegmentMeta } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  CustomCityLocation,
  DepotTier,
  EditorToolMode,
  GeoPoint,
  LayerVisibility,
  MapCameraDimension,
  MapViewMode,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  RealismConfig,
  SegmentFault,
  SegmentMeta,
  SegmentOperationStatus,
  SelectionTarget,
  SimSpeed,
  SubstationTier,
  TileBasemapId,
  TodLevel,
  TrackAlignmentType,
  TrackRenderMode,
  TrackedPassengerLiveState,
  TrackedPassengerPlan,
} from '../types/metro';
import { computeOperationalLineIdsByStation } from '../utils/dispatchSchedules';
import {
  estimateDepotLeadTrackCost,
  estimateSegmentConstructionCost,
  validateSegmentAlignmentAtArea,
} from '../utils/economicsEngine';
import {
  analyzeSegmentCurveGeometry,
  computeCurveSpanMidpoint,
  createOffsetBendPoint,
  formatTrackLengthMeters,
  haversineDistanceMeters,
  roundGeoPoint,
  sampleSegmentCurve,
} from '../utils/geometry';
import {
  getLineSections,
  getLineUniqueStationIds,
  isSectionLoop,
  isSegmentBlockedByUnopenedPhase,
  isSegmentEffectivelyOperational,
  isStationOperationalOnLine,
} from '../utils/lineSections';
import {
  DEPOT_SPECS,
  resolveLineSpeedAndStock,
  SUBSTATION_SPECS,
  TRACK_ALIGNMENT_SPECS,
} from '../utils/lineStandards';
import {
  type NetworkOdEvaluation,
  undirectedSegmentKey,
} from '../utils/odFlowEngine';
import {
  applyOsmThemeToMapLibre,
  getOsmBackgroundColor,
  loadTerrainFirstOsmStyle,
  markOsmThemeApplied,
} from '../utils/osmVectorStyle';
import type { AppThemeId } from '../utils/themeRegistry';
import {
  BUILDING_EXTRUSION_MIN_ML_ZOOM,
  type BuildingSourceInfo,
  createOfflineWhiteStyle,
  detectBuildingSourceInfo,
  enrichVisibleBuildingHeights,
} from '../utils/buildingExtrusion';
import {
  compute25dTrainScreenBearing,
  computeReplayStrokeWidth,
  ensure25dMetroSourcesAndLayers,
  set25dLayersVisibility,
  sync25dDistrictsAndGraticule,
  sync25dLinesLayer,
  sync25dOdLayer,
  sync25dPreviewLayer,
  sync25dReplayLayer,
  sync25dTodLayer,
} from '../utils/mapLibre25dLayers';
import type { ReplayOverlayState } from '../utils/buildTimeline';
import {
  findAutoMatchedLineIdsForSubstation,
  type NetworkPowerGridReport,
  type SubstationLoadInfo,
} from '../utils/powerGridEngine';
import { getStationTodMultiplier } from '../utils/todProsperity';
import {
  findActiveFaultOnSpan,
  sampleTrainsOnNetwork,
  type StationWaitingMetrics,
} from '../utils/trainSimulation';
import {
  buildNetworkTrackSchematics,
  computeHalfGaugeMeters,
  sampleTrainOnSchematics,
  type SectionTrackSchematic,
} from '../utils/trackSchematic';

setWorkerUrl(maplibreWorkerUrl);

const WHITE_FALLBACK_TILE_URL =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ffffff"/></svg>'
  );

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

type ZoomLabelTier = 'far' | 'mid' | 'near';

function getZoomLabelTier(zoom: number): ZoomLabelTier {
  if (zoom < 12) return 'far';
  if (zoom < 13.5) return 'mid';
  return 'near';
}

function estimateLabelWidthPx(text: string, fontPx: number, padX: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // CJK / fullwidth / wide symbols
    w += code > 0x2e7f ? fontPx * 1.04 : fontPx * 0.6;
  }
  return w + padX * 2;
}

interface LabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function labelRectsOverlap(
  a: LabelRect,
  b: LabelRect,
  padX: number,
  padY: number
): boolean {
  return !(
    a.right + padX < b.left ||
    a.left - padX > b.right ||
    a.bottom + padY < b.top ||
    a.top - padY > b.bottom
  );
}

function buildStationMarkerHtml(
  station: MetroStation,
  lineColors: string[],
  isPlannedOnly: boolean,
  isSelected: boolean,
  waiting: StationWaitingMetrics | undefined,
  brushRole: 'anchor' | 'target' | null,
  cursorCss: string
): string {
  const isUnserved = lineColors.length === 0;
  const isInterchange = lineColors.length > 1;
  const ringColor = lineColors[0] ?? '#94a3b8';

  let outerRing = isInterchange
    ? 'box-shadow: 0 0 0 1.5px rgba(255,255,255,0.95), 0 2px 5px rgba(15,23,42,0.22);'
    : isUnserved
    ? 'box-shadow: 0 0 0 1.5px rgba(255,255,255,0.9), 0 1px 3px rgba(15,23,42,0.14);'
    : 'box-shadow: 0 0 0 1.5px rgba(255,255,255,0.92), 0 1.5px 4px rgba(15,23,42,0.22);';

  if (waiting?.status === 'overloaded') {
    outerRing =
      'box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px rgba(225,29,72,0.85), 0 0 8px rgba(225,29,72,0.28);';
  } else if (waiting?.status === 'busy') {
    outerRing =
      'box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px rgba(217,119,6,0.72);';
  }

  if (isSelected) {
    outerRing =
      'box-shadow: 0 0 0 3px rgba(2,132,199,0.85), 0 2px 8px rgba(15,23,42,0.24);';
  }

  if (brushRole === 'anchor') {
    outerRing =
      'box-shadow: 0 0 0 2.5px #ffffff, 0 0 0 5px #0284c7, 0 2px 8px rgba(2,132,199,0.35);';
  } else if (brushRole === 'target') {
    outerRing =
      'box-shadow: 0 0 0 2.5px #ffffff, 0 0 0 5px #059669, 0 2px 8px rgba(5,150,105,0.35);';
  }

  const hasThroughService = (station.throughServicePairs?.length ?? 0) > 0;
  const isCrossPlatform = station.transferType === 'cross-platform';
  const interchangeBorderColor = isPlannedOnly
    ? '#334155'
    : hasThroughService
    ? '#0284c7'
    : isCrossPlatform
    ? '#0f766e'
    : '#334155';

  const safeName = escapeHtml(station.name);
  const throughTag =
    isInterchange && hasThroughService
      ? `<div class="mf-st-badge" style="background:rgba(224,242,254,0.96);border:1px solid rgba(2,132,199,0.55);font-weight:700;color:#0369a1;">跨线贯通</div>`
      : '';
  const crowdBadge =
    waiting?.status === 'overloaded'
      ? `<div class="mf-st-badge" style="background:rgba(255,241,242,0.95);border:1px solid rgba(251,113,133,0.75);font-weight:600;color:#be123c;box-shadow:0 1px 2px rgba(15,23,42,0.08);">候车拥挤</div>`
      : throughTag;

  const nodeMarkup = isInterchange
    ? `<div class="mf-st-node" style="
        display:inline-flex;
        align-items:center;
        gap:3px;
        padding:2px 4px;
        border-radius:9999px;
        background:${hasThroughService ? '#f0f9ff' : '#ffffff'};
        border:2px ${isPlannedOnly ? 'dashed' : 'solid'} ${interchangeBorderColor};
        opacity:${isPlannedOnly ? 0.8 : 1};
        ${outerRing}
        cursor:${cursorCss};
      ">${lineColors
        .slice(0, 4)
        .map(
          (c) =>
            `<span style="width:7.5px;height:7.5px;border-radius:9999px;background:${c};display:block;shrink:0;"></span>`
        )
        .join('')}</div>`
    : `<div class="mf-st-node" style="
        width:${isUnserved ? 12 : 13}px;
        height:${isUnserved ? 12 : 13}px;
        border-radius:9999px;
        background:${isUnserved ? '#f8fafc' : '#ffffff'};
        border:${
          isUnserved
            ? '2.5px solid #94a3b8'
            : isPlannedOnly
            ? `2.5px dashed ${ringColor}`
            : `3px solid ${ringColor}`
        };
        opacity:${isPlannedOnly ? 0.85 : 1};
        ${outerRing}
        cursor:${cursorCss};
        user-select:none;
        -webkit-user-drag:none;
      "></div>`;

  const labelBg = isSelected
    ? 'rgba(224,242,254,0.96)'
    : isUnserved || isPlannedOnly
    ? 'rgba(248,250,252,0.94)'
    : 'rgba(255,255,255,0.95)';
  const labelBorder = isSelected
    ? '1px solid rgba(14,165,233,0.55)'
    : isUnserved || isPlannedOnly
    ? '1px dashed rgba(148,163,184,0.9)'
    : '1px solid rgba(148,163,184,0.65)';
  const labelColor = isSelected
    ? '#0369a1'
    : isUnserved || isPlannedOnly
    ? '#475569'
    : '#0f172a';

  const isKeep = isSelected || brushRole !== null;
  const isOverloaded = waiting?.status === 'overloaded';
  const prio = isKeep
    ? 4
    : isOverloaded
    ? 3
    : isInterchange
    ? 2
    : !isUnserved && !isPlannedOnly
    ? 1
    : 0;

  return `
    <div class="mf-st-marker" data-mf-keep="${isKeep ? '1' : '0'}" data-mf-overloaded="${isOverloaded ? '1' : '0'}" data-mf-prio="${prio}" style="cursor:${cursorCss};">
      <div class="mf-st-label" style="
        background:${labelBg};
        border:${labelBorder};
        color:${labelColor};
        cursor:${cursorCss};
      ">${safeName}</div>
      ${nodeMarkup}
      ${crowdBadge}
    </div>
  `;
}

function buildStationIcon(
  station: MetroStation,
  lineColors: string[],
  isPlannedOnly: boolean,
  isSelected: boolean,
  waiting: StationWaitingMetrics | undefined,
  brushRole: 'anchor' | 'target' | null,
  cursorCss: string
): L.DivIcon {
  return L.divIcon({
    className: 'metro-station-div-icon',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: buildStationMarkerHtml(
      station,
      lineColors,
      isPlannedOnly,
      isSelected,
      waiting,
      brushRole,
      cursorCss
    ),
  });
}

function buildTrainIconHtml(
  color: string,
  bearingDeg: number,
  isDwelling: boolean,
  serviceRole: 'normal' | 'short-turn' | 'express' = 'normal',
  isSelected = false
): string {
  const fill = isSelected
    ? '#f0f9ff'
    : serviceRole === 'express'
    ? '#fffbeb'
    : '#ffffff';
  const borderStroke = isSelected
    ? '#0284c7'
    : serviceRole === 'express'
    ? '#d97706'
    : serviceRole === 'short-turn'
    ? '#0284c7'
    : '#334155';
  const ring = isSelected
    ? 'filter: drop-shadow(0 0 5px rgba(2,132,199,0.95)) drop-shadow(0 1px 2px rgba(15,23,42,0.35));'
    : isDwelling
    ? `filter: drop-shadow(0 0 4px ${color}) drop-shadow(0 1px 2px rgba(15,23,42,0.32));`
    : 'filter: drop-shadow(0 1px 2.5px rgba(15,23,42,0.28));';
  const innerMarkup =
    serviceRole === 'express'
      ? `
        <rect x="3.2" y="3.2" width="7.2" height="3.6" rx="1.1" fill="${color}"/>
        <path d="M11.6 2.5L14.2 5L11.6 7.5V2.5Z" fill="#d97706"/>
        <path d="M14.8 2.5L17.6 5L14.8 7.5V2.5Z" fill="${color}"/>
      `
      : serviceRole === 'short-turn'
      ? `
        <rect x="3.2" y="3.2" width="3.2" height="3.6" rx="1" fill="#0284c7"/>
        <rect x="7" y="3.2" width="6.5" height="3.6" rx="1" fill="${color}"/>
        <path d="M15 2.6L17.6 5L15 7.4V2.6Z" fill="${color}"/>
      `
      : `
        <rect x="3.5" y="3.2" width="10" height="3.6" rx="1.2" fill="${color}"/>
        <path d="M15 2.6L17.6 5L15 7.4V2.6Z" fill="${color}"/>
      `;
  return `
    <div data-train-rot data-mf-keep="${isSelected ? '1' : '0'}" style="width:22px;height:14px;display:flex;align-items:center;justify-content:center;transform:rotate(${bearingDeg.toFixed(
      1
    )}deg);transform-origin:center center;cursor:pointer;${ring}">
      <svg class="mf-train-glyph" width="20" height="10" viewBox="0 0 20 10" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="18" height="8" rx="3.5" fill="${fill}" stroke="${borderStroke}" stroke-width="${
    isSelected ? '1.8' : '1.35'
  }"/>
        ${innerMarkup}
      </svg>
    </div>
  `;
}

function buildDepotMarkerHtml(
  depot: MetroDepot,
  isSelected: boolean,
  isBrushAnchor: boolean,
  cursorCss: string,
  lineColor?: string | null
): string {
  const safeName = escapeHtml(depot.name);
  const spec = DEPOT_SPECS[depot.tier];
  const isConnected = Boolean(depot.connectedStationId);
  const borderColor = isSelected
    ? '#0284c7'
    : isBrushAnchor
    ? '#059669'
    : isConnected
    ? lineColor ?? '#334155'
    : '#94a3b8';
  const shadow = isSelected
    ? 'box-shadow:0 0 0 3px rgba(2,132,199,0.75), 0 2px 8px rgba(15,23,42,0.22);'
    : isBrushAnchor
    ? 'box-shadow:0 0 0 3px rgba(5,150,105,0.75), 0 2px 8px rgba(5,150,105,0.25);'
    : 'box-shadow:0 1px 4px rgba(15,23,42,0.22);';

  return `
    <div class="mf-aux-marker" data-mf-keep="${isSelected || isBrushAnchor ? '1' : '0'}" style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
      <div class="mf-aux-icon" style="
        width:24px;
        height:15px;
        border-radius:4px;
        background:#ffffff;
        border:2.2px ${isConnected ? 'solid' : 'dashed'} ${borderColor};
        display:flex;
        flex-direction:column;
        justify-content:center;
        gap:2.5px;
        padding:0 3.5px;
        ${shadow}
        cursor:${cursorCss};
      ">
        <span style="height:1.8px;background:${borderColor};border-radius:1px;display:block;"></span>
        <span style="height:1.8px;background:${borderColor};border-radius:1px;display:block;"></span>
      </div>
      <div class="mf-aux-label" style="
        margin-top:3px;
        padding:1px 5px;
        border-radius:4px;
        background:rgba(255,255,255,0.95);
        border:1px solid ${isSelected ? 'rgba(14,165,233,0.6)' : 'rgba(148,163,184,0.65)'};
        font-size:10px;
        line-height:1.22;
        font-weight:600;
        color:#334155;
        text-shadow:0 0 3px #ffffff, 0 0 5px #ffffff;
        white-space:nowrap;
        pointer-events:none;
      ">${safeName} · +${spec.capacityTrains}列</div>
    </div>
  `;
}

function buildDepotIcon(
  depot: MetroDepot,
  isSelected: boolean,
  isBrushAnchor: boolean,
  cursorCss: string,
  lineColor?: string | null
): L.DivIcon {
  return L.divIcon({
    className: 'metro-depot-div-icon',
    iconSize: [148, 52],
    iconAnchor: [74, 24],
    html: buildDepotMarkerHtml(
      depot,
      isSelected,
      isBrushAnchor,
      cursorCss,
      lineColor
    ),
  });
}

function buildSubstationMarkerHtml(
  substation: MetroSubstation,
  loadInfo: SubstationLoadInfo | undefined,
  isSelected: boolean,
  cursorCss: string
): string {
  const safeName = escapeHtml(substation.name);
  const spec = SUBSTATION_SPECS[substation.tier];
  const status = loadInfo?.status ?? 'normal';
  const loadPct = loadInfo?.loadPercent ?? 0;

  const borderColor = isSelected
    ? '#0284c7'
    : status === 'overloaded'
    ? '#e11d48'
    : status === 'tight'
    ? '#d97706'
    : '#0f766e';

  const statusTag =
    status === 'overloaded'
      ? `超载 ${loadPct}%`
      : status === 'tight'
      ? `吃紧 ${loadPct}%`
      : `${spec.shortLabel}${loadPct > 0 ? ` · ${loadPct}%` : ''}`;

  const shadow = isSelected
    ? 'box-shadow:0 0 0 3px rgba(2,132,199,0.75), 0 2px 8px rgba(15,23,42,0.22);'
    : status === 'overloaded'
    ? 'box-shadow:0 0 0 2px rgba(225,29,72,0.45), 0 2px 6px rgba(225,29,72,0.22);'
    : 'box-shadow:0 1px 4px rgba(15,23,42,0.2);';

  const boltColor =
    status === 'overloaded'
      ? '#e11d48'
      : status === 'tight'
      ? '#d97706'
      : '#0f766e';

  return `
    <div class="mf-aux-marker" data-mf-keep="${isSelected || status === 'overloaded' ? '1' : '0'}" style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
      <div class="mf-aux-icon" style="
        width:22px;
        height:22px;
        border-radius:6px;
        background:#ffffff;
        border:2.2px solid ${borderColor};
        display:flex;
        align-items:center;
        justify-content:center;
        ${shadow}
        cursor:${cursorCss};
      ">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="${boltColor}" stroke="${boltColor}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
        </svg>
      </div>
      <div class="mf-aux-label" style="
        margin-top:3px;
        padding:1px 5px;
        border-radius:4px;
        background:${
          status === 'overloaded'
            ? 'rgba(255,241,242,0.96)'
            : status === 'tight'
            ? 'rgba(255,251,235,0.96)'
            : 'rgba(255,255,255,0.95)'
        };
        border:1px solid ${
          isSelected
            ? 'rgba(14,165,233,0.65)'
            : status === 'overloaded'
            ? 'rgba(225,29,72,0.55)'
            : status === 'tight'
            ? 'rgba(217,119,6,0.55)'
            : 'rgba(148,163,184,0.65)'
        };
        font-size:10px;
        line-height:1.22;
        font-weight:600;
        font-variant-numeric:tabular-nums;
        color:${
          status === 'overloaded'
            ? '#be123c'
            : status === 'tight'
            ? '#92400e'
            : '#334155'
        };
        text-shadow:0 0 3px #ffffff, 0 0 5px #ffffff;
        white-space:nowrap;
        pointer-events:none;
      ">${safeName} · ${statusTag}</div>
    </div>
  `;
}

function buildSubstationIcon(
  substation: MetroSubstation,
  loadInfo: SubstationLoadInfo | undefined,
  isSelected: boolean,
  cursorCss: string
): L.DivIcon {
  return L.divIcon({
    className: 'metro-substation-div-icon',
    iconSize: [148, 52],
    iconAnchor: [74, 24],
    html: buildSubstationMarkerHtml(substation, loadInfo, isSelected, cursorCss),
  });
}

function buildTrainIcon(
  color: string,
  bearingDeg: number,
  isDwelling: boolean,
  serviceRole: 'normal' | 'short-turn' | 'express' = 'normal',
  isSelected = false
): L.DivIcon {
  return L.divIcon({
    className: 'metro-train-div-icon',
    iconSize: [22, 14],
    iconAnchor: [11, 7],
    html: buildTrainIconHtml(
      color,
      bearingDeg,
      isDwelling,
      serviceRole,
      isSelected
    ),
  });
}

interface LeafletBlueprintMapProps {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  realism?: RealismConfig;
  basemapId: TileBasemapId;
  onChangeBasemap: (id: TileBasemapId) => void;
  themeId?: AppThemeId;
  initialCenter: GeoPoint;
  initialZoom: number;
  zoomLevel: number;
  cameraDimension?: MapCameraDimension;
  trackRenderMode?: TrackRenderMode;
  reset25dCameraSignal?: number;
  onCameraPoseChange?: (pose: { pitch: number; bearing: number }) => void;
  onAttachMap: (map: L.Map | null) => void;
  onAttachVectorMap?: (mlMap: MapLibreMap | null) => void;
  onAttachVectorCanvas?: (getter: (() => HTMLCanvasElement | null) | null) => void;
  onSyncFromMap: (center: GeoPoint, zoom: number) => void;
  stations: Record<string, MetroStation>;
  depots: Record<string, MetroDepot>;
  substations?: Record<string, MetroSubstation>;
  powerGridReport?: NetworkPowerGridReport;
  depotBuildTier?: DepotTier;
  substationBuildTier?: SubstationTier;
  lines: MetroLine[];
  activeLineId: string | null;
  toolMode: EditorToolMode;
  brushBuildStatus?: SegmentOperationStatus;
  brushAlignment?: TrackAlignmentType;
  instantBuild?: boolean;
  displayTotalMinute?: number;
  selection: SelectionTarget;
  onSelect: (target: SelectionTarget) => void;
  onAddOrInsertStation: (
    geoPos: GeoPoint,
    insertOnSegment?: { lineId: string; sectionIndex?: number; segmentIndex: number }
  ) => void;
  onPlaceStandaloneStation: (geoPos: GeoPoint) => string | null;
  onPlaceDepot: (
    geoPos: GeoPoint,
    tier?: DepotTier,
    crossesWater?: boolean
  ) => string | null;
  onMoveDepot: (depotId: string, pos: GeoPoint) => void;
  onDeleteDepot: (depotId: string) => void;
  onPlaceSubstation?: (
    geoPos: GeoPoint,
    tier?: SubstationTier,
    crossesWater?: boolean
  ) => string | null;
  onMoveSubstation?: (substationId: string, pos: GeoPoint) => void;
  onDeleteSubstation?: (substationId: string) => void;
  onConnectDepotToStation: (
    depotId: string,
    stationId: string,
    waypoints?: GeoPoint[],
    crossesWaterOverride?: boolean
  ) => boolean;
  onConnectStations: (
    lineId: string | null,
    fromId: string,
    toId: string,
    defaultStatus?: SegmentOperationStatus,
    routeOpts?: {
      waypoints?: GeoPoint[];
      crossesWaterOverride?: boolean;
      alignment?: TrackAlignmentType;
      instantBuild?: boolean;
      simTotalMinute?: number;
    }
  ) => {
    ok: boolean;
    connectedEndStationId?: string;
    closedLoop?: boolean;
    mergedSections?: boolean;
    createdNewSection?: boolean;
    startedConstruction?: boolean;
    constructionDays?: number;
    alignmentUsed?: TrackAlignmentType;
    lineId?: string;
    message?: string;
  };
  onEraseSegment: (
    lineId: string,
    sectionIndex: number,
    segmentIndex: number
  ) => boolean | void;
  onToolFeedback?: (msg: string) => void;
  onMoveStation: (stationId: string, pos: GeoPoint) => void;
  onDeleteStation: (stationId: string) => void;
  onUpdateSegmentMeta: (
    lineId: string,
    fromId: string,
    toId: string,
    patch: Partial<SegmentMeta>
  ) => void;
  layerVisibility: LayerVisibility;
  mapViewMode: MapViewMode;
  odEvaluation: NetworkOdEvaluation;
  simSpeed: SimSpeed;
  simMinutesRef: React.RefObject<number>;
  stationWaiting: Record<string, StationWaitingMetrics>;
  activeFaults?: SegmentFault[];
  trackedPassenger?: TrackedPassengerPlan | null;
  trackedPassengerState?: TrackedPassengerLiveState | null;
  followingTrainId?: string | null;
  followBearingEnabled?: boolean;
  onCancelFollowTrain?: (reason: 'manual' | 'missing') => void;
  replayOverlay?: ReplayOverlayState | null;
  hideTrains?: boolean;
  hideUiForScreenshot?: boolean;
}

export const LeafletBlueprintMap: React.FC<LeafletBlueprintMapProps> = ({
  cityPreset,
  customCity = null,
  realism,
  basemapId,
  onChangeBasemap,
  themeId = 'paper',
  initialCenter,
  initialZoom,
  zoomLevel,
  cameraDimension = '2d',
  trackRenderMode = 'simple',
  reset25dCameraSignal = 0,
  onCameraPoseChange,
  onAttachMap,
  onAttachVectorMap,
  onAttachVectorCanvas,
  onSyncFromMap,
  stations,
  depots,
  substations = {},
  powerGridReport,
  depotBuildTier = 'depot',
  substationBuildTier = 'standard',
  lines,
  activeLineId,
  toolMode,
  brushBuildStatus = 'operational',
  brushAlignment = 'underground',
  instantBuild = false,
  displayTotalMinute = 440,
  selection,
  onSelect,
  onAddOrInsertStation,
  onPlaceStandaloneStation,
  onPlaceDepot,
  onMoveDepot,
  onDeleteDepot,
  onPlaceSubstation,
  onMoveSubstation,
  onDeleteSubstation,
  onConnectDepotToStation,
  onConnectStations,
  onEraseSegment,
  onToolFeedback,
  onMoveStation,
  onDeleteStation,
  onUpdateSegmentMeta,
  layerVisibility,
  mapViewMode,
  odEvaluation,
  simSpeed,
  simMinutesRef,
  stationWaiting,
  activeFaults,
  trackedPassenger = null,
  trackedPassengerState = null,
  followingTrainId = null,
  followBearingEnabled = false,
  onCancelFollowTrain,
  replayOverlay = null,
  hideTrains = false,
  hideUiForScreenshot = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mlContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const mlMapRef = useRef<MapLibreMap | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const districtsLayerRef = useRef<L.LayerGroup | null>(null);
  const graticuleLayerRef = useRef<L.LayerGroup | null>(null);
  const todLayerRef = useRef<L.LayerGroup | null>(null);
  const linesLayerRef = useRef<L.LayerGroup | null>(null);
  const odLayerRef = useRef<L.LayerGroup | null>(null);
  const previewLayerRef = useRef<L.LayerGroup | null>(null);
  const handlesLayerRef = useRef<L.LayerGroup | null>(null);
  const trainsLayerRef = useRef<L.LayerGroup | null>(null);
  const replayLayerRef = useRef<L.LayerGroup | null>(null);
  const depotsLayerRef = useRef<L.LayerGroup | null>(null);
  const substationsLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const markerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const depotMarkerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const substationMarkerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const trainMarkerByIdRef = useRef<
    Map<
      string,
      {
        marker: L.Marker;
        color: string;
        isDwelling: boolean;
        serviceRole: 'normal' | 'short-turn' | 'express';
        isSelected: boolean;
      }
    >
  >(new Map());
  const draggingRef = useRef<{ stationId: string; latLng: L.LatLng } | null>(null);
  const pointerDownStationRef = useRef<string | null>(null);
  const markerHtmlSigRef = useRef<Map<string, string>>(new Map());
  const draggingDepotRef = useRef<{ depotId: string; latLng: L.LatLng } | null>(
    null
  );
  const draggingSubstationRef = useRef<{
    substationId: string;
    latLng: L.LatLng;
  } | null>(null);
  const schematicCacheRef = useRef<{
    lines: MetroLine[] | null;
    stations: Record<string, MetroStation> | null;
    halfGaugeMeters: number;
    byLine: Map<string, SectionTrackSchematic[]>;
  }>({ lines: null, stations: null, halfGaugeMeters: -1, byLine: new Map() });
  const draggingWaypointRef = useRef<{
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
  } | null>(null);

  const buildingSourceRef = useRef<BuildingSourceInfo | null>(null);
  const buildingHeightCacheRef = useRef<Map<string, number>>(new Map());
  const mlLoadedRef = useRef(false);
  const transition25dTimerRef = useRef<number>(0);
  const rightDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const followCameraRef = useRef<{
    activeTrainId: string | null;
    lastDimension: MapCameraDimension;
    smoothedLat: number;
    smoothedLng: number;
    smoothedBearing: number;
    lastFrameMs: number;
    introUntilMs: number;
    isProgrammaticMove: boolean;
    missingFrames: number;
    lastEnrichMs: number;
    lastUiSyncMs: number;
  }>({
    activeTrainId: null,
    lastDimension: '2d',
    smoothedLat: 0,
    smoothedLng: 0,
    smoothedBearing: 0,
    lastFrameMs: 0,
    introUntilMs: 0,
    isProgrammaticMove: false,
    missingFrames: 0,
    lastEnrichMs: 0,
    lastUiSyncMs: 0,
  });
  const labelLayoutRafRef = useRef<number | null>(null);
  const lastLineRenderKeyRef = useRef<string>('');
  const renderReplayLayerRef = useRef<() => void>(() => {});
  const mlStationMarkersRef = useRef<Map<string, MapLibreMarker>>(new Map());
  const mlDepotMarkersRef = useRef<Map<string, MapLibreMarker>>(new Map());
  const mlSubstationMarkersRef = useRef<Map<string, MapLibreMarker>>(new Map());
  const mlTrainMarkersRef = useRef<
    Map<
      string,
      {
        marker: MapLibreMarker;
        color: string;
        isDwelling: boolean;
        serviceRole: 'normal' | 'short-turn' | 'express';
        isSelected: boolean;
      }
    >
  >(new Map());
  const mlExtraMarkersRef = useRef<MapLibreMarker[]>([]);
  const dragging25dStationRef = useRef<{
    stationId: string;
    position: GeoPoint;
  } | null>(null);
  const pointerDown25dStationRef = useRef<string | null>(null);
  const dragging25dDepotRef = useRef<{
    depotId: string;
    position: GeoPoint;
  } | null>(null);
  const dragging25dSubstationRef = useRef<{
    substationId: string;
    position: GeoPoint;
  } | null>(null);
  const dragging25dWaypointRef = useRef<{
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
  } | null>(null);

  const brushRef = useRef<{
    anchorId: string | null;
    anchorKind: 'station' | 'depot';
    waypoints: GeoPoint[];
    snapTargetId: string | null;
    isPointerDown: boolean;
    downStationId: string | null;
    downDepotId: string | null;
    downClientPt: { x: number; y: number } | null;
    dragMoved: boolean;
    lastCursorLatLng: L.LatLng | null;
    visitedInStroke: Set<string>;
    lastFeedbackPair: string | null;
  }>({
    anchorId: null,
    anchorKind: 'station',
    waypoints: [],
    snapTargetId: null,
    isPointerDown: false,
    downStationId: null,
    downDepotId: null,
    downClientPt: null,
    dragMoved: false,
    lastCursorLatLng: null,
    visitedInStroke: new Set(),
    lastFeedbackPair: null,
  });

  const [brushVisual, setBrushVisual] = useState<{
    anchorId: string | null;
    anchorKind: 'station' | 'depot';
    snapTargetId: string | null;
  }>({ anchorId: null, anchorKind: 'station', snapTargetId: null });

  const [brushTooltip, setBrushTooltip] = useState<{
    x: number;
    y: number;
    text: string;
    tone: 'normal' | 'loop' | 'warn';
  } | null>(null);

  const [cursorGeo, setCursorGeo] = useState<GeoPoint>(initialCenter);
  const [scaleInfo, setScaleInfo] = useState<{ barPx: number; label: string }>({
    barPx: 80,
    label: '1 km',
  });
  const [tileIssueCount, setTileIssueCount] = useState(0);
  const [tileSlowFallback, setTileSlowFallback] = useState(false);

  const basemapMeta = useMemo(
    () => BASEMAP_SOURCES.find((b) => b.id === basemapId) ?? BASEMAP_SOURCES[0],
    [basemapId]
  );

  const toDisplay = useCallback(
    (pt: GeoPoint): L.LatLngExpression => [pt.lat, pt.lng],
    []
  );

  const fromDisplay = useCallback(
    (latLng: L.LatLng): GeoPoint => ({ lat: latLng.lat, lng: latLng.lng }),
    []
  );

  // 用 ref 保存最新状态与回调，避免 Leaflet 原生事件监听读到过期闭包
  const latestRef = useRef({
    cityPreset,
    customCity,
    realism,
    stations,
    depots,
    substations,
    powerGridReport,
    depotBuildTier,
    substationBuildTier,
    lines,
    activeLineId,
    toolMode,
    brushBuildStatus,
    brushAlignment,
    instantBuild,
    displayTotalMinute,
    hideUiForScreenshot,
    selection,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onPlaceStandaloneStation,
    onPlaceDepot,
    onMoveDepot,
    onDeleteDepot,
    onPlaceSubstation,
    onMoveSubstation,
    onDeleteSubstation,
    onConnectDepotToStation,
    onConnectStations,
    onEraseSegment,
    onToolFeedback,
    onMoveStation,
    onDeleteStation,
    onUpdateSegmentMeta,
    onSyncFromMap,
    onAttachVectorMap,
    onAttachVectorCanvas,
    onCameraPoseChange,
    cameraDimension,
    trackRenderMode,
    zoomLevel,
    layerVisibility,
    mapViewMode,
    odEvaluation,
    activeFaults,
    stationWaiting,
    trackedPassenger,
    trackedPassengerState,
    followingTrainId,
    followBearingEnabled,
    onCancelFollowTrain,
    replayOverlay,
    hideTrains,
    themeId,
  });

  latestRef.current = {
    cityPreset,
    customCity,
    realism,
    stations,
    depots,
    substations,
    powerGridReport,
    depotBuildTier,
    substationBuildTier,
    lines,
    activeLineId,
    toolMode,
    brushBuildStatus,
    brushAlignment,
    instantBuild,
    displayTotalMinute,
    hideUiForScreenshot,
    selection,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onPlaceStandaloneStation,
    onPlaceDepot,
    onMoveDepot,
    onDeleteDepot,
    onPlaceSubstation,
    onMoveSubstation,
    onDeleteSubstation,
    onConnectDepotToStation,
    onConnectStations,
    onEraseSegment,
    onToolFeedback,
    onMoveStation,
    onDeleteStation,
    onUpdateSegmentMeta,
    onSyncFromMap,
    onAttachVectorMap,
    onAttachVectorCanvas,
    onCameraPoseChange,
    cameraDimension,
    trackRenderMode,
    zoomLevel,
    layerVisibility,
    mapViewMode,
    odEvaluation,
    activeFaults,
    stationWaiting,
    trackedPassenger,
    trackedPassengerState,
    followingTrainId,
    followBearingEnabled,
    onCancelFollowTrain,
    replayOverlay,
    hideTrains,
    themeId,
  };

  const syncVectorCamera = useCallback((map: L.Map) => {
    const mlMap = mlMapRef.current;
    if (!mlMap || latestRef.current.cameraDimension === '2.5d') return;
    const c = map.getCenter();
    mlMap.jumpTo({
      center: [c.lng, c.lat],
      zoom: Math.max(0, map.getZoom() - 1),
    });
  }, []);

  const stationLineMembership = useMemo(() => {
    const map: Record<string, { colors: string[]; anyOperational: boolean }> = {};
    for (const line of lines) {
      const uniq = getLineUniqueStationIds(line);
      for (const sid of uniq) {
        if (!map[sid]) map[sid] = { colors: [], anyOperational: false };
        map[sid].colors.push(line.color);
        if (
          !map[sid].anyOperational &&
          isStationOperationalOnLine(line, sid, stations)
        ) {
          map[sid].anyOperational = true;
        }
      }
    }
    return map;
  }, [lines, stations]);

  const brushVisualRef = useRef(brushVisual);
  brushVisualRef.current = brushVisual;

  const stationLineMembershipRef = useRef(stationLineMembership);
  stationLineMembershipRef.current = stationLineMembership;

  const updateScaleAndGraticule = useCallback((map: L.Map) => {
    const size = map.getSize();
    const y = size.y * 0.5;
    const leftPt = L.point(size.x * 0.5 - 48, y);
    const rightPt = L.point(size.x * 0.5 + 48, y);
    const distMeters = map.distance(
      map.containerPointToLatLng(leftPt),
      map.containerPointToLatLng(rightPt)
    );

    const niceSteps = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    let chosen = niceSteps[niceSteps.length - 1];
    for (const s of niceSteps) {
      if (s >= distMeters * 0.75) {
        chosen = s;
        break;
      }
    }
    const barPx = distMeters > 0 ? Math.round((chosen / distMeters) * 96) : 80;
    const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
    setScaleInfo({ barPx: Math.max(32, Math.min(140, barPx)), label });

    // 更新经纬辅助网格
    const gratGroup = graticuleLayerRef.current;
    if (!gratGroup) return;
    gratGroup.clearLayers();
    if (!latestRef.current.layerVisibility.graticule) return;

    const bounds = map.getBounds();
    const zoom = map.getZoom();
    const step = zoom >= 14 ? 0.01 : zoom >= 12 ? 0.02 : zoom >= 10 ? 0.05 : 0.2;
    const startLat = Math.floor(bounds.getSouth() / step) * step;
    const endLat = Math.ceil(bounds.getNorth() / step) * step;
    const startLng = Math.floor(bounds.getWest() / step) * step;
    const endLng = Math.ceil(bounds.getEast() / step) * step;

    for (let lat = startLat; lat <= endLat; lat += step) {
      L.polyline(
        [
          [lat, bounds.getWest()],
          [lat, bounds.getEast()],
        ],
        {
          pane: 'metro-graticule-pane',
          color: '#cbd5e1',
          weight: 1,
          opacity: 0.65,
          interactive: false,
        }
      ).addTo(gratGroup);
    }
    for (let lng = startLng; lng <= endLng; lng += step) {
      L.polyline(
        [
          [bounds.getSouth(), lng],
          [bounds.getNorth(), lng],
        ],
        {
          pane: 'metro-graticule-pane',
          color: '#cbd5e1',
          weight: 1,
          opacity: 0.65,
          interactive: false,
        }
      ).addTo(gratGroup);
    }
  }, []);

  // 按縮放層級與螢幕碰撞檢測裁切站名與附屬設施標籤（避免縮放時文字覆蓋地圖）
  const runStationLabelLayout = useCallback(() => {
    const is25d = latestRef.current.cameraDimension === '2.5d';
    const curStations = latestRef.current.stations;
    const curDepots = latestRef.current.depots;
    const curSubstations = latestRef.current.substations;

    const projectZoomAndContainer = (() => {
      if (is25d) {
        const mlMap = mlMapRef.current;
        const container = mlContainerRef.current;
        if (!mlMap || !container) return null;
        const w = container.clientWidth || 1280;
        const h = container.clientHeight || 720;
        return {
          zoom: mlMap.getZoom() + 1,
          container,
          w,
          h,
          is25d: true,
        };
      }
      const map = mapRef.current;
      if (!map) return null;
      const container = map.getContainer();
      const size = map.getSize();
      return {
        zoom: map.getZoom(),
        container,
        w: size.x || container.clientWidth || 1280,
        h: size.y || container.clientHeight || 720,
        is25d: false,
      };
    })();

    if (!projectZoomAndContainer) return;

    const { zoom, container, w, h } = projectZoomAndContainer;
    const tier = getZoomLabelTier(zoom);
    if (container.dataset.mfZoomTier !== tier) {
      container.dataset.mfZoomTier = tier;
    }

    // 站點圓點隨縮放連續縮小（zoom 9 → 0.45x，zoom 14+ → 1.0x）
    const nodeScale = Math.max(
      0.45,
      Math.min(1, 0.45 + ((zoom - 9) / 5) * 0.55)
    );
    const nodeScaleStr = nodeScale.toFixed(2);
    if (container.style.getPropertyValue('--mf-node-scale') !== nodeScaleStr) {
      container.style.setProperty('--mf-node-scale', nodeScaleStr);
    }

    const fontPx = tier === 'mid' ? 10 : 11;
    const labelPadX = tier === 'mid' ? 4.5 : 6;
    const labelH = tier === 'mid' ? 16 : 19;
    const labelBottomOffset = tier === 'mid' ? 14 : 15;
    const collidePadX = tier === 'mid' ? 9 : 6;
    const collidePadY = tier === 'mid' ? 5 : 3;
    const allowNodeCull = latestRef.current.toolMode !== 'draw-line';
    const minDotDist =
      !allowNodeCull ? 0 : tier === 'far' ? 15 : tier === 'mid' ? 11 : 0;
    const minDotDistSq = minDotDist * minDotDist;

    type Candidate = {
      id: string;
      el: HTMLElement;
      keep: boolean;
      prio: number;
      x: number;
      y: number;
      rect: LabelRect;
      isAux: boolean;
    };

    const candidates: Candidate[] = [];
    const margin = 120;

    const projectPoint = (lat: number, lng: number, leafletMarker?: L.Marker) => {
      if (projectZoomAndContainer.is25d) {
        const mlMap = mlMapRef.current;
        if (!mlMap) return null;
        const pt = mlMap.project([lng, lat]);
        return { x: pt.x, y: pt.y };
      }
      const map = mapRef.current;
      if (!map || !leafletMarker) return null;
      const pt = map.latLngToContainerPoint(leafletMarker.getLatLng());
      return { x: pt.x, y: pt.y };
    };

    if (projectZoomAndContainer.is25d) {
      for (const [id, marker] of mlStationMarkersRef.current.entries()) {
        const st = curStations[id];
        const root = marker.getElement().querySelector('.mf-st-marker') as HTMLElement | null;
        if (!st || !root) continue;
        const pt = projectPoint(st.position.lat, st.position.lng);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const prio = Number(root.dataset.mfPrio ?? 0);
        const lw = estimateLabelWidthPx(st.name, fontPx, labelPadX);
        candidates.push({
          id,
          el: root,
          keep,
          prio,
          x: pt.x,
          y: pt.y,
          isAux: false,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y - labelBottomOffset - labelH,
            bottom: pt.y - labelBottomOffset,
          },
        });
      }
      for (const [id, marker] of mlDepotMarkersRef.current.entries()) {
        const dp = curDepots[id];
        const root = marker.getElement().querySelector('.mf-aux-marker') as HTMLElement | null;
        if (!dp || !root) continue;
        const pt = projectPoint(dp.position.lat, dp.position.lng);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const lw = estimateLabelWidthPx(`${dp.name} · +99列`, 10, 5);
        candidates.push({
          id: `depot:${id}`,
          el: root,
          keep,
          prio: keep ? 4 : -1,
          x: pt.x,
          y: pt.y,
          isAux: true,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y + 10,
            bottom: pt.y + 27,
          },
        });
      }
      for (const [id, marker] of mlSubstationMarkersRef.current.entries()) {
        const sub = curSubstations[id];
        const root = marker.getElement().querySelector('.mf-aux-marker') as HTMLElement | null;
        if (!sub || !root) continue;
        const pt = projectPoint(sub.position.lat, sub.position.lng);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const lw = estimateLabelWidthPx(`${sub.name} · 100%`, 10, 5);
        candidates.push({
          id: `sub:${id}`,
          el: root,
          keep,
          prio: keep ? 4 : -1,
          x: pt.x,
          y: pt.y,
          isAux: true,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y + 12,
            bottom: pt.y + 29,
          },
        });
      }
    } else {
      for (const [id, marker] of markerByIdRef.current.entries()) {
        const st = curStations[id];
        const root = marker.getElement()?.querySelector('.mf-st-marker') as HTMLElement | null;
        if (!st || !root) continue;
        const pt = projectPoint(st.position.lat, st.position.lng, marker);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const prio = Number(root.dataset.mfPrio ?? 0);
        const lw = estimateLabelWidthPx(st.name, fontPx, labelPadX);
        candidates.push({
          id,
          el: root,
          keep,
          prio,
          x: pt.x,
          y: pt.y,
          isAux: false,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y - labelBottomOffset - labelH,
            bottom: pt.y - labelBottomOffset,
          },
        });
      }
      for (const [id, marker] of depotMarkerByIdRef.current.entries()) {
        const dp = curDepots[id];
        const root = marker.getElement()?.querySelector('.mf-aux-marker') as HTMLElement | null;
        if (!dp || !root) continue;
        const pt = projectPoint(dp.position.lat, dp.position.lng, marker);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const lw = estimateLabelWidthPx(`${dp.name} · +99列`, 10, 5);
        candidates.push({
          id: `depot:${id}`,
          el: root,
          keep,
          prio: keep ? 4 : -1,
          x: pt.x,
          y: pt.y,
          isAux: true,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y + 10,
            bottom: pt.y + 27,
          },
        });
      }
      for (const [id, marker] of substationMarkerByIdRef.current.entries()) {
        const sub = curSubstations[id];
        const root = marker.getElement()?.querySelector('.mf-aux-marker') as HTMLElement | null;
        if (!sub || !root) continue;
        const pt = projectPoint(sub.position.lat, sub.position.lng, marker);
        if (!pt || pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
        const keep = root.dataset.mfKeep === '1';
        const lw = estimateLabelWidthPx(`${sub.name} · 100%`, 10, 5);
        candidates.push({
          id: `sub:${id}`,
          el: root,
          keep,
          prio: keep ? 4 : -1,
          x: pt.x,
          y: pt.y,
          isAux: true,
          rect: {
            left: pt.x - lw * 0.5,
            right: pt.x + lw * 0.5,
            top: pt.y + 12,
            bottom: pt.y + 29,
          },
        });
      }
    }

    candidates.sort((a, b) => {
      if (a.prio !== b.prio) return b.prio - a.prio;
      return a.id.localeCompare(b.id);
    });

    const accepted: LabelRect[] = [];
    const acceptedDots: Array<{ x: number; y: number }> = [];

    for (const c of candidates) {
      let hideNode = false;
      if (minDotDistSq > 0 && !c.keep && c.prio < 3) {
        for (let i = 0; i < acceptedDots.length; i++) {
          const dx = c.x - acceptedDots[i].x;
          const dy = c.y - acceptedDots[i].y;
          if (dx * dx + dy * dy < minDotDistSq) {
            hideNode = true;
            break;
          }
        }
      }
      if (!hideNode) {
        acceptedDots.push({ x: c.x, y: c.y });
      }
      const alreadyNodeHidden = c.el.classList.contains('mf-node-hidden');
      if (hideNode !== alreadyNodeHidden) {
        c.el.classList.toggle('mf-node-hidden', hideNode);
      }

      let hide = hideNode;
      if (!hide && tier === 'far') {
        hide = !c.keep;
      } else if (!hide && !c.keep) {
        for (let i = 0; i < accepted.length; i++) {
          if (labelRectsOverlap(c.rect, accepted[i], collidePadX, collidePadY)) {
            hide = true;
            break;
          }
        }
      }
      if (!hide) {
        accepted.push(c.rect);
      }
      const alreadyHidden = c.el.classList.contains('mf-label-hidden');
      if (hide !== alreadyHidden) {
        c.el.classList.toggle('mf-label-hidden', hide);
      }
    }

    // 同步裁切縮放時互相重疊的列車（保留選取中列車與直達快車優先顯示）
    const minTrainDist = tier === 'far' ? 18 : tier === 'mid' ? 11 : 0;
    const minTrainDistSq = minTrainDist * minTrainDist;
    const trainItems: Array<{
      id: string;
      el: HTMLElement;
      keep: boolean;
      prio: number;
      x: number;
      y: number;
    }> = [];

    if (projectZoomAndContainer.is25d) {
      const mlMap = mlMapRef.current;
      if (mlMap) {
        for (const [tid, entry] of mlTrainMarkersRef.current.entries()) {
          const rotEl = entry.marker.getElement().querySelector('[data-train-rot]') as HTMLElement | null;
          if (!rotEl) continue;
          const keep = entry.isSelected;
          const ll = entry.marker.getLngLat();
          const pt = mlMap.project([ll.lng, ll.lat]);
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          trainItems.push({
            id: tid,
            el: rotEl,
            keep,
            prio: keep ? 3 : entry.serviceRole === 'express' ? 2 : 1,
            x: pt.x,
            y: pt.y,
          });
        }
      }
    } else {
      const map = mapRef.current;
      if (map) {
        for (const [tid, entry] of trainMarkerByIdRef.current.entries()) {
          const rotEl = entry.marker.getElement()?.querySelector('[data-train-rot]') as HTMLElement | null;
          if (!rotEl) continue;
          const keep = entry.isSelected;
          const pt = map.latLngToContainerPoint(entry.marker.getLatLng());
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          trainItems.push({
            id: tid,
            el: rotEl,
            keep,
            prio: keep ? 3 : entry.serviceRole === 'express' ? 2 : 1,
            x: pt.x,
            y: pt.y,
          });
        }
      }
    }

    if (minTrainDistSq === 0) {
      for (const t of trainItems) {
        if (t.el.classList.contains('mf-train-hidden')) {
          t.el.classList.remove('mf-train-hidden');
        }
      }
    } else {
      trainItems.sort((a, b) => {
        if (a.prio !== b.prio) return b.prio - a.prio;
        return a.id.localeCompare(b.id);
      });
      const acceptedTrains: Array<{ x: number; y: number }> = [];
      for (const t of trainItems) {
        let hideTrain = false;
        if (!t.keep) {
          for (let i = 0; i < acceptedTrains.length; i++) {
            const dx = t.x - acceptedTrains[i].x;
            const dy = t.y - acceptedTrains[i].y;
            if (dx * dx + dy * dy < minTrainDistSq) {
              hideTrain = true;
              break;
            }
          }
        }
        if (!hideTrain) {
          acceptedTrains.push({ x: t.x, y: t.y });
        }
        const alreadyHidden = t.el.classList.contains('mf-train-hidden');
        if (hideTrain !== alreadyHidden) {
          t.el.classList.toggle('mf-train-hidden', hideTrain);
        }
      }
    }
  }, []);

  const scheduleStationLabelLayout = useCallback(() => {
    if (labelLayoutRafRef.current !== null) return;
    labelLayoutRafRef.current = window.requestAnimationFrame(() => {
      labelLayoutRafRef.current = null;
      runStationLabelLayout();
    });
  }, [runStationLabelLayout]);

  useEffect(() => {
    return () => {
      if (labelLayoutRafRef.current !== null) {
        window.cancelAnimationFrame(labelLayoutRafRef.current);
        labelLayoutRafRef.current = null;
      }
    };
  }, []);

  const findStationNearContainerPoint = useCallback(
    (
      map: L.Map,
      pt: L.Point,
      radiusPx: number,
      excludeStationId?: string | null
    ): MetroStation | null => {
      const { stations: curStations, toDisplay: convertDisplay } =
        latestRef.current;
      let best: { station: MetroStation; dist: number } | null = null;
      for (const st of Object.values(curStations)) {
        if (excludeStationId && st.id === excludeStationId) continue;
        const stPt = map.latLngToContainerPoint(
          L.latLng(convertDisplay(st.position))
        );
        const dist = pt.distanceTo(stPt);
        if (dist <= radiusPx && (!best || dist < best.dist)) {
          best = { station: st, dist };
        }
      }
      return best?.station ?? null;
    },
    []
  );

  const detectMapWaterAlongCurve = useCallback(
    (curveGeoPts: GeoPoint[]): boolean => {
      const mlMap = mlMapRef.current;
      const map = mapRef.current;
      if (!mlMap || curveGeoPts.length === 0) return false;
      try {
        if (!mlMap.isStyleLoaded()) return false;
        const is25d = latestRef.current.cameraDimension === '2.5d';
        const step = Math.max(1, Math.floor(curveGeoPts.length / 8));
        for (let i = 0; i < curveGeoPts.length; i += step) {
          const gp = curveGeoPts[i];
          const cpt = is25d
            ? mlMap.project([gp.lng, gp.lat])
            : map
            ? map.latLngToContainerPoint([gp.lat, gp.lng])
            : mlMap.project([gp.lng, gp.lat]);
          const feats = mlMap.queryRenderedFeatures([cpt.x, cpt.y]);
          if (
            feats.some((f) => {
              const lid = f.layer?.id?.toLowerCase() ?? '';
              const slay =
                typeof f.sourceLayer === 'string'
                  ? f.sourceLayer.toLowerCase()
                  : '';
              return (
                lid.includes('water') ||
                slay === 'water' ||
                slay === 'waterway'
              );
            })
          ) {
            return true;
          }
        }
      } catch {
        // 静默兜底
      }
      return false;
    },
    []
  );

  const renderBrushPreview = useCallback(
    (anchorId: string | null, cursorLatLng: L.LatLng | null) => {
      const previewGroup = previewLayerRef.current;
      const map = mapRef.current;
      if (!previewGroup || !map) return;
      previewGroup.clearLayers();

      const brush = brushRef.current;
      if (
        !anchorId ||
        !cursorLatLng ||
        latestRef.current.toolMode !== 'draw-line'
      ) {
        setBrushTooltip(null);
        setBrushVisual((prev) =>
          prev.anchorId === anchorId && prev.snapTargetId === null
            ? prev
            : { anchorId, anchorKind: brush.anchorKind, snapTargetId: null }
        );
        return;
      }

      const {
        stations: curStations,
        depots: curDepots,
        lines: curLines,
        activeLineId: curActiveLineId,
        cityPreset: curCity,
        customCity: curCustomCity,
        realism: curRealism,
        brushBuildStatus: curBrushStatus,
        brushAlignment: curBrushAlignment,
        instantBuild: curInstantBuild,
        toDisplay: convertDisplay,
        fromDisplay: convertCanonical,
      } = latestRef.current;

      const isDepotAnchor = brush.anchorKind === 'depot';
      const anchorSt = !isDepotAnchor ? curStations[anchorId] : undefined;
      const anchorDp = isDepotAnchor ? curDepots[anchorId] : undefined;
      const anchorPos = anchorSt?.position ?? anchorDp?.position;
      if (!anchorPos) {
        setBrushTooltip(null);
        return;
      }

      const cursorPt = map.latLngToContainerPoint(cursorLatLng);
      const snapSt = findStationNearContainerPoint(
        map,
        cursorPt,
        24,
        isDepotAnchor ? null : anchorId
      );
      const targetGeo = snapSt ? snapSt.position : convertCanonical(cursorLatLng);
      const activeLine = curLines.find((l) => l.id === curActiveLineId);
      const { defaultSpeedKmh, rollingStockType } =
        resolveLineSpeedAndStock(activeLine);
      const isPlannedBrush =
        !isDepotAnchor && curBrushStatus === 'under-construction';

      const wps = brush.waypoints;
      const curveGeoPts = sampleSegmentCurve(anchorPos, targetGeo, wps);
      const pts: L.LatLngExpression[] = curveGeoPts.map((pt) =>
        convertDisplay(pt)
      );

      const alignCheck = !isDepotAnchor
        ? validateSegmentAlignmentAtArea(
            anchorPos,
            targetGeo,
            curBrushAlignment,
            curCity,
            {
              customCityCenter: curCustomCity?.center ?? null,
              fromStation: anchorSt,
              toStation: snapSt,
              waypoints: wps,
            }
          )
        : { ok: true as const };

      const strokeColor = isDepotAnchor
        ? '#475569'
        : !alignCheck.ok
        ? '#e11d48'
        : activeLine?.color ?? '#0284c7';

      const previewDash =
        isDepotAnchor || !snapSt || isPlannedBrush || !alignCheck.ok
          ? '7 6'
          : curBrushAlignment === 'elevated'
          ? '10 6'
          : curBrushAlignment === 'at-grade'
          ? '4 5'
          : undefined;

      L.polyline(pts, {
        pane: 'metro-preview-pane',
        color: '#ffffff',
        weight: isDepotAnchor ? 6.5 : 8,
        opacity: isPlannedBrush ? 0.72 : 0.9,
        lineCap: 'round',
        interactive: false,
      }).addTo(previewGroup);

      L.polyline(pts, {
        pane: 'metro-preview-pane',
        color: strokeColor,
        weight: isDepotAnchor ? 3.2 : 4.5,
        dashArray: previewDash,
        opacity: isPlannedBrush ? 0.65 : 0.92,
        lineCap: 'round',
        interactive: false,
      }).addTo(previewGroup);

      // 渲染无级自由走线已放置的弯点标记
      wps.forEach((wp) => {
        L.circleMarker(convertDisplay(wp), {
          pane: 'metro-preview-pane',
          radius: 4.5,
          color: strokeColor,
          weight: 2,
          fillColor: '#ffffff',
          fillOpacity: 1,
          interactive: false,
        }).addTo(previewGroup);
      });

      const mapWater = detectMapWaterAlongCurve(curveGeoPts);
      const maxTodLevel = Math.max(
        anchorSt?.todState?.level ?? 1,
        snapSt?.todState?.level ?? 1
      ) as TodLevel;
      const costOpts = {
        waterCrossingPenalty: curRealism?.waterCrossingPenalty ?? true,
        customCityActive: Boolean(curCustomCity),
        customCityCenter: curCustomCity?.center ?? null,
        todLevel: maxTodLevel,
        designSpeedKmh: defaultSpeedKmh,
        rollingStockType,
        crossesWaterOverride: mapWater,
      };
      const segCost = isDepotAnchor
        ? estimateDepotLeadTrackCost(anchorPos, targetGeo, curCity, wps, costOpts)
        : estimateSegmentConstructionCost(
            anchorPos,
            targetGeo,
            curBrushAlignment,
            curCity,
            wps,
            costOpts
          );

      let tone: 'normal' | 'loop' | 'warn' = 'normal';
      let suffix = '';
      if (isDepotAnchor) {
        suffix = snapSt ? ' · 接驳出入段线' : ' · 点击车站接驳出入段线';
      } else if (snapSt && activeLine) {
        const secs = getLineSections(activeLine);
        const anchorSecIdx = secs.findIndex(
          (sec) =>
            !isSectionLoop(sec) &&
            (sec[0] === anchorId || sec[sec.length - 1] === anchorId)
        );
        const snapSecIdx = secs.findIndex(
          (sec) =>
            !isSectionLoop(sec) &&
            (sec[0] === snapSt.id || sec[sec.length - 1] === snapSt.id)
        );
        if (anchorSecIdx >= 0 && anchorSecIdx === snapSecIdx) {
          const sec = secs[anchorSecIdx];
          if (
            sec.length >= 3 &&
            ((anchorId === sec[sec.length - 1] && snapSt.id === sec[0]) ||
              (anchorId === sec[0] && snapSt.id === sec[sec.length - 1]))
          ) {
            tone = 'loop';
            suffix = ' · 闭合成环线';
          }
        } else if (
          anchorSecIdx >= 0 &&
          snapSecIdx >= 0 &&
          anchorSecIdx !== snapSecIdx
        ) {
          const secA = secs[anchorSecIdx];
          const secB = secs[snapSecIdx];
          if (!secA.some((id) => secB.includes(id))) {
            tone = 'loop';
            suffix = ' · 贯通合并区段';
          }
        }
      }

      if (!alignCheck.ok) {
        tone = 'warn';
        suffix += ' · ⚠ 核心区禁地面线';
      }
      if (!isDepotAnchor && segCost.hasSharpBend) {
        tone = 'warn';
        suffix += ` · 急弯限速${segCost.effectiveSpeedKmh}km/h`;
      }
      if (segCost.crossesWater) {
        tone = 'warn';
        suffix +=
          curBrushAlignment === 'underground'
            ? ' · 水下盾构'
            : curBrushAlignment === 'elevated'
            ? ' · 跨江大桥'
            : ' · 跨水桥涵';
      } else if (tone === 'normal' && isPlannedBrush) {
        suffix += ' · 预留规划';
      }
      if (!isDepotAnchor && 'demolitionRate' in segCost && segCost.demolitionRate >= 0.08) {
        suffix += ' · 含征地拆迁';
      }
      if (wps.length > 0 && !snapSt) {
        suffix += ` · 已加${wps.length}弯点(右键撤销)`;
      }

      const alignShort = isDepotAnchor
        ? '出入段线'
        : TRACK_ALIGNMENT_SPECS[curBrushAlignment].shortLabel;
      const durationLabel =
        !isDepotAnchor && curInstantBuild && !isPlannedBrush
          ? '瞬间完工'
          : `${segCost.constructionDays}天`;
      const targetText = snapSt
        ? `→ ${snapSt.name}`
        : isDepotAnchor
        ? '点击空地拐弯 / 点车站接驳'
        : '点空地沿街拐弯 / 点站点成线';

      setBrushTooltip({
        x: cursorPt.x + 14,
        y: cursorPt.y - 14,
        text: `[${alignShort}] ${targetText} · ${formatTrackLengthMeters(
          segCost.meters
        )} · ¥${segCost.totalYi.toFixed(2)}亿 · ${durationLabel}${suffix}`,
        tone,
      });

      const nextSnapId = snapSt?.id ?? null;
      brushRef.current.snapTargetId = nextSnapId;
      setBrushVisual((prev) =>
        prev.anchorId === anchorId &&
        prev.anchorKind === brush.anchorKind &&
        prev.snapTargetId === nextSnapId
          ? prev
          : { anchorId, anchorKind: brush.anchorKind, snapTargetId: nextSnapId }
      );
    },
    [detectMapWaterAlongCurve, findStationNearContainerPoint]
  );

  const resetBrushState = useCallback(() => {
    brushRef.current.anchorId = null;
    brushRef.current.anchorKind = 'station';
    brushRef.current.waypoints = [];
    brushRef.current.snapTargetId = null;
    brushRef.current.isPointerDown = false;
    brushRef.current.downStationId = null;
    brushRef.current.downDepotId = null;
    brushRef.current.downClientPt = null;
    brushRef.current.dragMoved = false;
    brushRef.current.lastCursorLatLng = null;
    brushRef.current.visitedInStroke.clear();
    brushRef.current.lastFeedbackPair = null;
    previewLayerRef.current?.clearLayers();
    if (mlMapRef.current && mlLoadedRef.current) {
      sync25dPreviewLayer(null, mlMapRef.current);
    }
    setBrushTooltip((prev) => (prev === null ? prev : null));
    setBrushVisual((prev) =>
      prev.anchorId === null &&
      prev.anchorKind === 'station' &&
      prev.snapTargetId === null
        ? prev
        : {
            anchorId: null,
            anchorKind: 'station',
            snapTargetId: null,
          }
    );
    mapRef.current?.dragging.enable();
    if (latestRef.current.cameraDimension === '2.5d') {
      mlMapRef.current?.dragPan.enable();
    }
  }, []);

  const updateScaleForMlMap = useCallback((mlMap: MapLibreMap) => {
    const el = mlMap.getContainer();
    const w = el.clientWidth || 800;
    const h = el.clientHeight || 600;
    const p1 = mlMap.unproject([w * 0.5 - 48, h * 0.5]);
    const p2 = mlMap.unproject([w * 0.5 + 48, h * 0.5]);
    const distMeters = haversineDistanceMeters(
      { lat: p1.lat, lng: p1.lng },
      { lat: p2.lat, lng: p2.lng }
    );
    const niceSteps = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    let chosen = niceSteps[niceSteps.length - 1];
    for (const s of niceSteps) {
      if (s >= distMeters * 0.75) {
        chosen = s;
        break;
      }
    }
    const rawPx = distMeters > 0 ? Math.round((chosen / distMeters) * 96) : 80;
    const nextBarPx = Math.max(32, Math.min(140, rawPx));
    const nextLabel = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
    setScaleInfo((prev) =>
      prev.barPx === nextBarPx && prev.label === nextLabel
        ? prev
        : { barPx: nextBarPx, label: nextLabel }
    );
  }, []);

  const findStationNear25dPoint = useCallback(
    (
      mlMap: MapLibreMap,
      pt: { x: number; y: number },
      radiusPx: number,
      excludeStationId?: string | null
    ): MetroStation | null => {
      let best: { station: MetroStation; dist: number } | null = null;
      for (const st of Object.values(latestRef.current.stations)) {
        if (excludeStationId && st.id === excludeStationId) continue;
        const proj = mlMap.project([st.position.lng, st.position.lat]);
        const dist = Math.hypot(pt.x - proj.x, pt.y - proj.y);
        if (dist <= radiusPx && (!best || dist < best.dist)) {
          best = { station: st, dist };
        }
      }
      return best?.station ?? null;
    },
    []
  );

  const hitTest25dSegment = useCallback(
    (
      mlMap: MapLibreMap,
      pt: { x: number; y: number },
      maxDistPx = 12
    ): {
      lineId: string;
      sectionIndex: number;
      segmentIndex: number;
      fromId: string;
      toId: string;
      projectedGeo: GeoPoint;
    } | null => {
      const { stations: curStations, lines: curLines } = latestRef.current;
      const clickPt = L.point(pt.x, pt.y);
      let best: {
        lineId: string;
        sectionIndex: number;
        segmentIndex: number;
        fromId: string;
        toId: string;
        dist: number;
        projectedGeo: GeoPoint;
      } | null = null;

      for (const line of curLines) {
        const sections = getLineSections(line);
        for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex += 1) {
          const sec = sections[sectionIndex];
          for (let idx = 0; idx < sec.length - 1; idx += 1) {
            const fromId = sec[idx];
            const toId = sec[idx + 1];
            const fromSt = curStations[fromId];
            const toSt = curStations[toId];
            if (!fromSt || !toSt) continue;
            const segMeta = resolveOrientedSegmentMeta(
              line.segmentMeta,
              fromId,
              toId
            );
            const curveGeoPts = sampleSegmentCurve(
              fromSt.position,
              toSt.position,
              segMeta.waypoints
            );
            for (let k = 0; k < curveGeoPts.length - 1; k += 1) {
              const pA0 = mlMap.project([
                curveGeoPts[k].lng,
                curveGeoPts[k].lat,
              ]);
              const pB0 = mlMap.project([
                curveGeoPts[k + 1].lng,
                curveGeoPts[k + 1].lat,
              ]);
              const pA = L.point(pA0.x, pA0.y);
              const pB = L.point(pB0.x, pB0.y);
              const dist = L.LineUtil.pointToSegmentDistance(clickPt, pA, pB);
              if (dist <= maxDistPx && (!best || dist < best.dist)) {
                const projPt = L.LineUtil.closestPointOnSegment(clickPt, pA, pB);
                const ll = mlMap.unproject([projPt.x, projPt.y]);
                best = {
                  lineId: line.id,
                  sectionIndex,
                  segmentIndex: idx,
                  fromId,
                  toId,
                  dist,
                  projectedGeo: { lat: ll.lat, lng: ll.lng },
                };
              }
            }
          }
        }
      }
      return best;
    },
    []
  );

  const hitTest25dDepotLead = useCallback(
    (
      mlMap: MapLibreMap,
      pt: { x: number; y: number },
      maxDistPx = 11
    ): string | null => {
      const { depots: curDepots, stations: curStations } = latestRef.current;
      const clickPt = L.point(pt.x, pt.y);
      let best: { depotId: string; dist: number } | null = null;
      for (const depot of Object.values(curDepots)) {
        if (!depot.connectedStationId) continue;
        const st = curStations[depot.connectedStationId];
        if (!st) continue;
        const curve = sampleSegmentCurve(
          depot.position,
          st.position,
          depot.leadWaypoints
        );
        for (let k = 0; k < curve.length - 1; k += 1) {
          const pA0 = mlMap.project([curve[k].lng, curve[k].lat]);
          const pB0 = mlMap.project([curve[k + 1].lng, curve[k + 1].lat]);
          const dist = L.LineUtil.pointToSegmentDistance(
            clickPt,
            L.point(pA0.x, pA0.y),
            L.point(pB0.x, pB0.y)
          );
          if (dist <= maxDistPx && (!best || dist < best.dist)) {
            best = { depotId: depot.id, dist };
          }
        }
      }
      return best?.depotId ?? null;
    },
    []
  );

  const runBuildingHeightEnrichment = useCallback(() => {
    const mlMap = mlMapRef.current;
    if (
      !mlMap ||
      !mlLoadedRef.current ||
      latestRef.current.cameraDimension !== '2.5d' ||
      mlMap.getZoom() < BUILDING_EXTRUSION_MIN_ML_ZOOM
    ) {
      return;
    }
    const {
      cityPreset: curCity,
      customCity: curCustomCity,
      stations: curStations,
      lines: curLines,
    } = latestRef.current;
    const cityCenter = curCustomCity?.center ?? CITY_PRESETS[curCity].center;
    const opLinesByStation = computeOperationalLineIdsByStation(
      curLines,
      curStations
    );
    const opIds = new Set(
      Object.entries(opLinesByStation)
        .filter(([, s]) => s.size > 0)
        .map(([sid]) => sid)
    );
    let todSum = 0;
    for (const sid of opIds) {
      todSum += curStations[sid]?.todState?.level ?? 1;
    }
    const todEpochKey = `${curCity}:${opIds.size}:${todSum}`;
    enrichVisibleBuildingHeights({
      mlMap,
      sourceInfo: buildingSourceRef.current,
      cityCenter,
      stations: curStations,
      operationalStationIds: opIds,
      processedCache: buildingHeightCacheRef.current,
      todEpochKey,
    });
  }, []);

  const render25dBrushPreview = useCallback(
    (anchorId: string | null, cursorGeoPt: GeoPoint | null) => {
      const mlMap = mlMapRef.current;
      if (!mlMap || !mlLoadedRef.current) return;
      const brush = brushRef.current;
      if (
        !anchorId ||
        !cursorGeoPt ||
        latestRef.current.toolMode !== 'draw-line'
      ) {
        sync25dPreviewLayer(null, mlMap);
        setBrushTooltip(null);
        setBrushVisual((prev) =>
          prev.anchorId === anchorId && prev.snapTargetId === null
            ? prev
            : { anchorId, anchorKind: brush.anchorKind, snapTargetId: null }
        );
        return;
      }

      const {
        stations: curStations,
        depots: curDepots,
        lines: curLines,
        activeLineId: curActiveLineId,
        cityPreset: curCity,
        customCity: curCustomCity,
        realism: curRealism,
        brushBuildStatus: curBrushStatus,
        brushAlignment: curBrushAlignment,
        instantBuild: curInstantBuild,
      } = latestRef.current;

      const isDepotAnchor = brush.anchorKind === 'depot';
      const anchorSt = !isDepotAnchor ? curStations[anchorId] : undefined;
      const anchorDp = isDepotAnchor ? curDepots[anchorId] : undefined;
      const anchorPos = anchorSt?.position ?? anchorDp?.position;
      if (!anchorPos) {
        sync25dPreviewLayer(null, mlMap);
        setBrushTooltip(null);
        return;
      }

      const cursorPt = mlMap.project([cursorGeoPt.lng, cursorGeoPt.lat]);
      const snapSt = findStationNear25dPoint(
        mlMap,
        cursorPt,
        24,
        isDepotAnchor ? null : anchorId
      );
      const targetGeo = snapSt ? snapSt.position : cursorGeoPt;
      const activeLine = curLines.find((l) => l.id === curActiveLineId);
      const { defaultSpeedKmh, rollingStockType } =
        resolveLineSpeedAndStock(activeLine);
      const isPlannedBrush =
        !isDepotAnchor && curBrushStatus === 'under-construction';

      const wps = brush.waypoints;
      const curveGeoPts = sampleSegmentCurve(anchorPos, targetGeo, wps);
      const alignCheck = !isDepotAnchor
        ? validateSegmentAlignmentAtArea(
            anchorPos,
            targetGeo,
            curBrushAlignment,
            curCity,
            {
              customCityCenter: curCustomCity?.center ?? null,
              fromStation: anchorSt,
              toStation: snapSt,
              waypoints: wps,
            }
          )
        : { ok: true as const };

      const strokeColor = isDepotAnchor
        ? '#475569'
        : !alignCheck.ok
        ? '#e11d48'
        : activeLine?.color ?? '#0284c7';

      sync25dPreviewLayer({
        mlMap,
        curveGeoPts,
        waypoints: wps,
        color: strokeColor,
        weight: isDepotAnchor ? 3.2 : 4.5,
      });

      const mapWater = detectMapWaterAlongCurve(curveGeoPts);
      const maxTodLevel = Math.max(
        anchorSt?.todState?.level ?? 1,
        snapSt?.todState?.level ?? 1
      ) as TodLevel;
      const costOpts = {
        waterCrossingPenalty: curRealism?.waterCrossingPenalty ?? true,
        customCityActive: Boolean(curCustomCity),
        customCityCenter: curCustomCity?.center ?? null,
        todLevel: maxTodLevel,
        designSpeedKmh: defaultSpeedKmh,
        rollingStockType,
        crossesWaterOverride: mapWater,
      };
      const segCost = isDepotAnchor
        ? estimateDepotLeadTrackCost(anchorPos, targetGeo, curCity, wps, costOpts)
        : estimateSegmentConstructionCost(
            anchorPos,
            targetGeo,
            curBrushAlignment,
            curCity,
            wps,
            costOpts
          );

      let tone: 'normal' | 'loop' | 'warn' = 'normal';
      let suffix = '';
      if (isDepotAnchor) {
        suffix = snapSt ? ' · 接驳出入段线' : ' · 点击车站接驳出入段线';
      } else if (snapSt && activeLine) {
        const secs = getLineSections(activeLine);
        const anchorSecIdx = secs.findIndex(
          (sec) =>
            !isSectionLoop(sec) &&
            (sec[0] === anchorId || sec[sec.length - 1] === anchorId)
        );
        const snapSecIdx = secs.findIndex(
          (sec) =>
            !isSectionLoop(sec) &&
            (sec[0] === snapSt.id || sec[sec.length - 1] === snapSt.id)
        );
        if (anchorSecIdx >= 0 && anchorSecIdx === snapSecIdx) {
          const sec = secs[anchorSecIdx];
          if (
            sec.length >= 3 &&
            ((anchorId === sec[sec.length - 1] && snapSt.id === sec[0]) ||
              (anchorId === sec[0] && snapSt.id === sec[sec.length - 1]))
          ) {
            tone = 'loop';
            suffix = ' · 闭合成环线';
          }
        } else if (
          anchorSecIdx >= 0 &&
          snapSecIdx >= 0 &&
          anchorSecIdx !== snapSecIdx
        ) {
          const secA = secs[anchorSecIdx];
          const secB = secs[snapSecIdx];
          if (!secA.some((id) => secB.includes(id))) {
            tone = 'loop';
            suffix = ' · 贯通合并区段';
          }
        }
      }

      if (!alignCheck.ok) {
        tone = 'warn';
        suffix += ' · ⚠ 核心区禁地面线';
      }
      if (!isDepotAnchor && segCost.hasSharpBend) {
        tone = 'warn';
        suffix += ` · 急弯限速${segCost.effectiveSpeedKmh}km/h`;
      }
      if (segCost.crossesWater) {
        tone = 'warn';
        suffix +=
          curBrushAlignment === 'underground'
            ? ' · 水下盾构'
            : curBrushAlignment === 'elevated'
            ? ' · 跨江大桥'
            : ' · 跨水桥涵';
      } else if (tone === 'normal' && isPlannedBrush) {
        suffix += ' · 预留规划';
      }
      if (wps.length > 0 && !snapSt) {
        suffix += ` · 已加${wps.length}弯点(右键撤销)`;
      }

      const alignShort = isDepotAnchor
        ? '出入段线'
        : TRACK_ALIGNMENT_SPECS[curBrushAlignment].shortLabel;
      const durationLabel =
        !isDepotAnchor && curInstantBuild && !isPlannedBrush
          ? '瞬间完工'
          : `${segCost.constructionDays}天`;
      const targetText = snapSt
        ? `→ ${snapSt.name}`
        : isDepotAnchor
        ? '点击空地拐弯 / 点车站接驳'
        : '点空地沿街拐弯 / 点站点成线';

      setBrushTooltip({
        x: cursorPt.x + 14,
        y: cursorPt.y - 14,
        text: `[${alignShort}] ${targetText} · ${formatTrackLengthMeters(
          segCost.meters
        )} · ¥${segCost.totalYi.toFixed(2)}亿 · ${durationLabel}${suffix}`,
        tone,
      });

      const nextSnapId = snapSt?.id ?? null;
      brushRef.current.snapTargetId = nextSnapId;
      setBrushVisual((prev) =>
        prev.anchorId === anchorId &&
        prev.anchorKind === brush.anchorKind &&
        prev.snapTargetId === nextSnapId
          ? prev
          : { anchorId, anchorKind: brush.anchorKind, snapTargetId: nextSnapId }
      );
    },
    [detectMapWaterAlongCurve, findStationNear25dPoint]
  );

  const clearAll25dMarkers = useCallback(() => {
    for (const m of mlStationMarkersRef.current.values()) m.remove();
    mlStationMarkersRef.current.clear();
    for (const m of mlDepotMarkersRef.current.values()) m.remove();
    mlDepotMarkersRef.current.clear();
    for (const m of mlSubstationMarkersRef.current.values()) m.remove();
    mlSubstationMarkersRef.current.clear();
    for (const e of mlTrainMarkersRef.current.values()) e.marker.remove();
    mlTrainMarkersRef.current.clear();
    for (const m of mlExtraMarkersRef.current) m.remove();
    mlExtraMarkersRef.current = [];
  }, []);

  const sync25dLinesWithDrag = useCallback(() => {
    const mlMap = mlMapRef.current;
    if (
      !mlMap ||
      !mlLoadedRef.current ||
      latestRef.current.cameraDimension !== '2.5d'
    ) {
      return;
    }
    const cur = latestRef.current;
    const liveMlZoom = Math.max(
      MIN_CITY_ZOOM,
      Math.min(MAX_CITY_ZOOM, mlMap.getZoom() + 1)
    );
    sync25dLinesLayer({
      mlMap,
      lines: cur.lines,
      stations: cur.stations,
      depots: cur.replayOverlay?.active ? {} : cur.depots,
      substations: cur.replayOverlay?.active ? {} : cur.substations,
      powerGridReport: cur.powerGridReport,
      activeLineId: cur.activeLineId,
      selection: cur.selection,
      mapViewMode: cur.mapViewMode,
      odEvaluation: cur.odEvaluation,
      activeFaults: cur.activeFaults ?? [],
      hideUiForScreenshot: cur.hideUiForScreenshot,
      trackRenderMode: cur.trackRenderMode,
      zoomLevel: liveMlZoom,
      replayActive: Boolean(cur.replayOverlay?.active),
      dragStationOverride: dragging25dStationRef.current,
      dragDepotOverride: dragging25dDepotRef.current,
      dragSubstationOverride: dragging25dSubstationRef.current,
      dragWaypointOverride: dragging25dWaypointRef.current,
    });
  }, []);

  const renderLinesLayer = useCallback(() => {
    const group = linesLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (latestRef.current.replayOverlay?.active) {
      // 回放模式改由 renderReplayLayer 獨立繪製單一連續細實線，避免疊加分段線／白邊／股道
      return;
    }

    const {
      lines: curLines,
      stations: curStations,
      depots: curDepots,
      substations: curSubstations,
      powerGridReport: curPowerReport,
      activeLineId: curActiveLineId,
      toolMode: curToolMode,
      selection: curSelection,
      mapViewMode: curMapViewMode,
      odEvaluation: curOdEval,
      activeFaults: curFaults,
      displayTotalMinute: curTotalMinute,
      hideUiForScreenshot: curHideUi,
      trackRenderMode: curTrackRenderMode,
      zoomLevel: curZoomLevel,
      toDisplay: convertDisplay,
      fromDisplay: convertCanonical,
      onSelect: selectFn,
      onEraseSegment: eraseSegmentFn,
    } = latestRef.current;

    const isSchematic = curTrackRenderMode === 'schematic';
    const liveZoom = mapRef.current?.getZoom() ?? curZoomLevel;
    const isFarZoom = liveZoom < 12;
    const isMidZoom = !isFarZoom && liveZoom < 13.5;
    lastLineRenderKeyRef.current = `${getZoomLabelTier(liveZoom)}:${Math.round(liveZoom * 2)}`;
    const refCenterLat =
      mapRef.current?.getCenter().lat ??
      CITY_PRESETS[latestRef.current.cityPreset].center.lat;
    const halfGauge = isSchematic && !isFarZoom
      ? computeHalfGaugeMeters(refCenterLat, liveZoom)
      : 0;

    const hitInteractive =
      !isFarZoom && (curToolMode === 'select' || curToolMode === 'erase');

    const getStationGeoPos = (st: MetroStation): GeoPoint => {
      if (draggingRef.current?.stationId === st.id) {
        return convertCanonical(draggingRef.current.latLng);
      }
      return st.position;
    };

    if (isFarZoom) {
      // 远景（zoom < 12）：每条线路按连通区段合并为单一连续细实线，无分段、无虚线、无粗白边
      const slimW = Math.max(
        1.3,
        Math.min(2.4, 1.3 + ((liveZoom - 8) / 4) * 1.1)
      );
      for (const line of curLines) {
        const isActive = line.id === curActiveLineId;
        const lineW = isActive ? slimW + 0.5 : slimW;
        const opacity =
          curMapViewMode === 'od-flow' ? 0.5 : isActive ? 1 : 0.9;
        for (const sec of getLineSections(line)) {
          const stitched: L.LatLngExpression[] = [];
          for (let idx = 0; idx < sec.length - 1; idx += 1) {
            const fromId = sec[idx];
            const toId = sec[idx + 1];
            const fromSt = curStations[fromId];
            const toSt = curStations[toId];
            if (!fromSt || !toSt) continue;
            const segMeta = resolveOrientedSegmentMeta(
              line.segmentMeta,
              fromId,
              toId
            );
            const dragWp = draggingWaypointRef.current;
            const activeWaypoints =
              dragWp &&
              dragWp.lineId === line.id &&
              dragWp.fromId === fromId &&
              dragWp.toId === toId
                ? dragWp.waypoints
                : segMeta.waypoints;
            const curveGeoPts = sampleSegmentCurve(
              getStationGeoPos(fromSt),
              getStationGeoPos(toSt),
              activeWaypoints
            );
            for (let k = 0; k < curveGeoPts.length; k++) {
              if (idx > 0 && k === 0 && stitched.length > 0) continue;
              stitched.push(convertDisplay(curveGeoPts[k]));
            }
          }
          if (stitched.length >= 2) {
            L.polyline(stitched, {
              pane: 'metro-lines-pane',
              color: line.color,
              weight: lineW,
              opacity,
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);
          }
        }
      }
      return;
    }

    // 选中主变电所时绘制供电覆盖范围与馈线接驳关系
    if (curSelection?.kind === 'substation' && !curHideUi) {
      const selSub = curSubstations[curSelection.substationId];
      if (selSub) {
        const subPos =
          draggingSubstationRef.current?.substationId === selSub.id
            ? convertCanonical(draggingSubstationRef.current.latLng)
            : selSub.position;
        const spec = SUBSTATION_SPECS[selSub.tier];
        const subLoad = curPowerReport?.substations[selSub.id];
        const feedColor =
          subLoad?.status === 'overloaded'
            ? '#e11d48'
            : subLoad?.status === 'tight'
            ? '#d97706'
            : '#0f766e';

        L.circle(convertDisplay(subPos), {
          pane: 'metro-lines-pane',
          radius: spec.coverageRadiusKm * 1000,
          color: feedColor,
          weight: 1.5,
          dashArray: '6 5',
          opacity: 0.55,
          fillColor: feedColor,
          fillOpacity: 0.05,
          interactive: false,
        }).addTo(group);

        const servedLineIds =
          subLoad?.servedLineIds ??
          (selSub.connectedLineIds && selSub.connectedLineIds.length > 0
            ? selSub.connectedLineIds
            : findAutoMatchedLineIdsForSubstation(
                subPos,
                spec.coverageRadiusKm,
                curLines,
                curStations
              ));

        for (const lid of servedLineIds) {
          const ln = curLines.find((l) => l.id === lid);
          if (!ln) continue;
          const uniq = getLineUniqueStationIds(ln);
          let nearestSt: MetroStation | null = null;
          let nearestDist = Infinity;
          for (const sid of uniq) {
            const st = curStations[sid];
            if (!st) continue;
            const d = haversineDistanceMeters(subPos, getStationGeoPos(st));
            if (d < nearestDist) {
              nearestDist = d;
              nearestSt = st;
            }
          }
          if (nearestSt) {
            L.polyline(
              [convertDisplay(subPos), convertDisplay(getStationGeoPos(nearestSt))],
              {
                pane: 'metro-lines-pane',
                color: ln.color,
                weight: 2.2,
                dashArray: '4 4',
                opacity: 0.78,
                interactive: false,
              }
            ).addTo(group);
          }
        }
      }
    }

    // 绘制车辆段出入段联络线（回放模式只保留正线）
    if (!latestRef.current.replayOverlay?.active)
    for (const depot of Object.values(curDepots)) {
      if (!depot.connectedStationId) continue;
      const targetSt = curStations[depot.connectedStationId];
      if (!targetSt) continue;
      const dpPos =
        draggingDepotRef.current?.depotId === depot.id
          ? convertCanonical(draggingDepotRef.current.latLng)
          : depot.position;
      const leadCurve = sampleSegmentCurve(
        dpPos,
        getStationGeoPos(targetSt),
        depot.leadWaypoints
      );
      const leadPts = leadCurve.map((pt) => convertDisplay(pt));
      const isDepotSel =
        curSelection?.kind === 'depot' && curSelection.depotId === depot.id;

      L.polyline(leadPts, {
        pane: 'metro-lines-pane',
        color: '#ffffff',
        weight: isDepotSel ? 7 : 5.5,
        opacity: curMapViewMode === 'od-flow' ? 0.55 : 0.9,
        lineCap: 'round',
        interactive: false,
      }).addTo(group);

      const leadCore = L.polyline(leadPts, {
        pane: 'metro-lines-pane',
        color: isDepotSel ? '#0284c7' : '#64748b',
        weight: 2.8,
        dashArray: '6 4',
        opacity: curMapViewMode === 'od-flow' ? 0.45 : 0.9,
        lineCap: 'round',
        interactive: hitInteractive,
      }).addTo(group);

      if (hitInteractive) {
        leadCore.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          selectFn({ kind: 'depot', depotId: depot.id });
        });
      }
    }

    const networkSchematics = isSchematic
      ? buildNetworkTrackSchematics({
          lines: curLines,
          stations: curStations,
          halfGaugeMeters: halfGauge,
          getStationPos: getStationGeoPos,
          dragWaypointOverride: draggingWaypointRef.current,
        })
      : [];

    const schematicSliceMap = new Map<
      string,
      SectionTrackSchematic['segments'][number]
    >();
    if (isSchematic && networkSchematics.length > 0) {
      const casingWeight =
        (liveZoom >= 14 ? 2.2 : isMidZoom ? 1.35 : 1.75) + (isMidZoom ? 1.3 : 1.8);
      const casingOpacity = curMapViewMode === 'od-flow' ? 0.35 : 0.8;

      // 1) 站台方塊（貼合連續樣條曲線切線）
      for (const sc of networkSchematics) {
        for (const seg of sc.segments) {
          schematicSliceMap.set(
            `${sc.lineId}|${seg.sectionIndex}|${seg.segmentIndex}`,
            seg
          );
        }
        for (const plat of sc.platforms) {
          L.polygon(
            plat.corners.map((pt) => convertDisplay(pt)),
            {
              pane: 'metro-lines-pane',
              color: plat.strokeColor,
              weight: liveZoom >= 14 ? 1.4 : 0.9,
              opacity: curMapViewMode === 'od-flow' ? 0.32 : 0.78,
              fillColor: plat.color,
              fillOpacity: curMapViewMode === 'od-flow' ? 0.25 : 0.9,
              lineJoin: 'round',
              interactive: false,
            }
          ).addTo(group);
        }
      }

      // 2) 整條路線連續不斷裂的白色套管描邊（轉彎、進站口 100% 無缺口）
      for (const sc of networkSchematics) {
        const upPts = sc.fullUpTrack.map((p) => convertDisplay(p));
        const downPts = sc.fullDownTrack.map((p) => convertDisplay(p));
        L.polyline(upPts, {
          pane: 'metro-lines-pane',
          color: '#ffffff',
          weight: casingWeight,
          opacity: casingOpacity,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
        L.polyline(downPts, {
          pane: 'metro-lines-pane',
          color: '#ffffff',
          weight: casingWeight,
          opacity: casingOpacity,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        // 3) 雙島四線平滑 S 型分叉外側越行軌道
        const outerRailW = liveZoom >= 14 ? 2.2 : 1.6;
        for (const outer of sc.outerBypassTracks) {
          const oPts = outer.map((p) => convertDisplay(p));
          L.polyline(oPts, {
            pane: 'metro-lines-pane',
            color: '#ffffff',
            weight: casingWeight,
            opacity: casingOpacity,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
          L.polyline(oPts, {
            pane: 'metro-lines-pane',
            color: sc.lineColor,
            weight: outerRailW,
            opacity: curMapViewMode === 'od-flow' ? 0.38 : 0.95,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
      }
    }

    for (const line of curLines) {
      const isActive = line.id === curActiveLineId;
      const sections = getLineSections(line);
      sections.forEach((sec, sectionIndex) => {
        for (let idx = 0; idx < sec.length - 1; idx += 1) {
          const fromId = sec[idx];
          const toId = sec[idx + 1];
          const fromSt = curStations[fromId];
          const toSt = curStations[toId];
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
          const dragWp = draggingWaypointRef.current;
          const activeWaypoints =
            dragWp &&
            dragWp.lineId === line.id &&
            dragWp.fromId === fromId &&
            dragWp.toId === toId
              ? dragWp.waypoints
              : segMeta.waypoints;

          const segSlice = isSchematic
            ? schematicSliceMap.get(`${line.id}|${sectionIndex}|${idx}`)
            : undefined;
          const curveGeoPts = segSlice
            ? segSlice.centerLine
            : sampleSegmentCurve(
                getStationGeoPos(fromSt),
                getStationGeoPos(toSt),
                activeWaypoints
              );
          const pts: L.LatLngExpression[] = curveGeoPts.map((pt) =>
            convertDisplay(pt)
          );

          const isSelected =
            curSelection?.kind === 'segment' &&
            curSelection.lineId === line.id &&
            curSelection.sectionIndex === sectionIndex &&
            curSelection.segmentIndex === idx;

          const segFlow =
            curOdEval.segments[undirectedSegmentKey(line.id, fromId, toId)];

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
            : 0.92;

          if (curMapViewMode === 'congestion') {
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
          } else if (curMapViewMode === 'od-flow') {
            restOpacity = underConstruction ? 0.24 : 0.42;
          }

          const alignDash =
            segMeta.alignment === 'elevated'
              ? '10 6'
              : segMeta.alignment === 'at-grade'
              ? '4 5'
              : undefined;
          const dashArray = underConstruction ? '5 5' : alignDash;

          if (isSelected) {
            L.polyline(pts, {
              pane: 'metro-lines-pane',
              color: '#0284c7',
              weight: isSchematic ? baseWeight + 12 : baseWeight + 9,
              opacity: 0.42,
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);
          }

          const railWeight = isSchematic
            ? liveZoom >= 14
              ? isActive
                ? 2.4
                : 2.0
              : isMidZoom
              ? isActive
                ? 1.65
                : 1.35
              : isActive
              ? 2.0
              : 1.7
            : underConstruction
            ? Math.max(2.2, baseWeight - 1.0)
            : baseWeight;

          const schematicTracks = isSchematic
            ? segSlice
              ? [
                  segSlice.upTrack.map((p) => convertDisplay(p)),
                  segSlice.downTrack.map((p) => convertDisplay(p)),
                ]
              : [pts]
            : [pts];

          // 浅色完整街区底图加宽白色套管描边（真实轨道模式下已按整条线一次性连续绘制套管）
          if (!isSchematic) {
            L.polyline(pts, {
              pane: 'metro-lines-pane',
              color: '#ffffff',
              weight: baseWeight + (isMidZoom ? 2 : 2.8),
              opacity:
                curMapViewMode === 'od-flow'
                  ? 0.55
                  : underConstruction
                  ? 0.8
                  : 0.95,
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);
          }

          const curveGeoInfo = analyzeSegmentCurveGeometry(
            getStationGeoPos(fromSt),
            getStationGeoPos(toSt),
            activeWaypoints,
            segMeta.designSpeedKmh ?? 80
          );

          const segFault = findActiveFaultOnSpan(
            curFaults,
            line.id,
            fromId,
            toId
          );

          const isReadyToOpen = segMeta.status === 'ready-to-open';
          const isTimedConstruction =
            underConstruction &&
            !isReadyToOpen &&
            typeof segMeta.constructionStartTotalMinute === 'number' &&
            typeof segMeta.constructionDurationMinutes === 'number' &&
            segMeta.constructionDurationMinutes > 0;

          // 施工围挡 / 待开通外框视觉回馈
          if (underConstruction) {
            L.polyline(pts, {
              pane: 'metro-lines-pane',
              color: isReadyToOpen ? '#0ea5e9' : isTimedConstruction ? '#f59e0b' : '#94a3b8',
              weight: baseWeight + 4,
              opacity: isReadyToOpen ? 0.5 : 0.42,
              dashArray: isReadyToOpen ? '5 4' : '6 5',
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);
          }

          // 曲线转弯半径过急：亮起细小琥珀色限速警示描边
          if (curveGeoInfo.hasSharpBend && !segFault) {
            L.polyline(pts, {
              pane: 'metro-lines-pane',
              color: '#f59e0b',
              weight: baseWeight + 4.5,
              opacity: 0.72,
              dashArray: '3 4',
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);
          }

          if (segFault) {
            const isCriticalFault =
              segFault.type === 'single-track-block' ||
              segFault.type === 'track-intrusion';
            const faultColor = isCriticalFault ? '#e11d48' : '#d97706';
            L.polyline(pts, {
              pane: 'metro-lines-pane',
              color: faultColor,
              weight: baseWeight + 8,
              opacity: 0.72,
              dashArray: '8 8',
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group);

            const midGeo =
              curveGeoPts[Math.floor(curveGeoPts.length / 2)] ??
              computeCurveSpanMidpoint(
                fromSt.position,
                toSt.position,
                activeWaypoints ?? [],
                Math.floor((activeWaypoints?.length ?? 0) / 2)
              );
            const faultLabel =
              segFault.type === 'single-track-block'
                ? '⚠ 单向中断'
                : segFault.type === 'track-intrusion'
                ? '⚠ 异物限速35'
                : '⚠ 限速45';
            const faultBadge = L.marker(convertDisplay(midGeo), {
              pane: 'metro-handles-pane',
              icon: L.divIcon({
                className: 'metro-fault-badge',
                iconSize: [88, 20],
                iconAnchor: [44, 10],
                html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:4px;background:${
                  isCriticalFault
                    ? 'rgba(225,29,72,0.94)'
                    : 'rgba(217,119,6,0.94)'
                };color:#ffffff;border:1.5px solid #ffffff;box-shadow:0 2px 5px rgba(15,23,42,0.28);font-size:10px;font-weight:700;white-space:nowrap;cursor:pointer;">${faultLabel}</div>`,
              }),
              zIndexOffset: 280,
            }).addTo(group);
            faultBadge.on('click', (e: L.LeafletMouseEvent) => {
              L.DomEvent.stopPropagation(e);
              selectFn({
                kind: 'segment',
                lineId: line.id,
                fromId,
                toId,
                sectionIndex,
                segmentIndex: idx,
              });
            });
          } else if (underConstruction && !curHideUi && curMapViewMode !== 'od-flow') {
            const midGeo =
              curveGeoPts[Math.floor(curveGeoPts.length / 2)] ??
              computeCurveSpanMidpoint(
                fromSt.position,
                toSt.position,
                activeWaypoints ?? [],
                Math.floor((activeWaypoints?.length ?? 0) / 2)
              );
            const pct = isTimedConstruction
              ? Math.max(
                  0,
                  Math.min(
                    99,
                    Math.round(
                      ((curTotalMinute -
                        (segMeta.constructionStartTotalMinute ?? curTotalMinute)) /
                        Math.max(1, segMeta.constructionDurationMinutes ?? 1)) *
                        100
                    )
                  )
                )
              : null;
            const badgeText = isReadyToOpen
              ? '完工待开通'
              : pct !== null
              ? `围挡施工 ${pct}%`
              : '预留规划';
            const badgeStyle = isReadyToOpen
              ? 'background:rgba(240,249,255,0.96);border:1px solid rgba(14,165,233,0.75);color:#0369a1;'
              : pct !== null
              ? 'background:rgba(255,251,235,0.95);border:1px solid rgba(245,158,11,0.65);color:#92400e;'
              : 'background:rgba(248,250,252,0.92);border:1px dashed rgba(148,163,184,0.8);color:#475569;';
            const progressBadge = L.marker(convertDisplay(midGeo), {
              pane: 'metro-handles-pane',
              icon: L.divIcon({
                className: 'metro-construction-badge',
                iconSize: [86, 18],
                iconAnchor: [43, 9],
                html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:9999px;${badgeStyle}box-shadow:0 1px 3px rgba(15,23,42,0.12);font-size:9.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;">${badgeText}</div>`,
              }),
              zIndexOffset: 240,
            }).addTo(group);
            progressBadge.on('click', (e: L.LeafletMouseEvent) => {
              L.DomEvent.stopPropagation(e);
              selectFn({
                kind: 'segment',
                lineId: line.id,
                fromId,
                toId,
                sectionIndex,
                segmentIndex: idx,
              });
            });
          }

          // 主线路色彩芯线（真实軌道模式繪製雙線並行／雙島四線越行軌道）
          const coreLines: L.Polyline[] = schematicTracks.map((railPts) =>
            L.polyline(railPts, {
              pane: 'metro-lines-pane',
              color: strokeColor,
              weight: underConstruction && isSchematic
                ? Math.max(1.4, railWeight - 0.5)
                : railWeight,
              opacity: restOpacity,
              dashArray,
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }).addTo(group)
          );

          // 透明加宽命中线（建造与画笔连线模式下不拦截地图点击）
          const hitLine = L.polyline(pts, {
            pane: 'metro-lines-pane',
            color: '#ffffff',
            weight: isSchematic ? 22 : 18,
            opacity: 0.001,
            lineCap: 'round',
            interactive: hitInteractive,
          }).addTo(group);

          if (hitInteractive) {
            hitLine.on('mouseover', () => {
              if (latestRef.current.toolMode === 'erase') {
                for (const cl of coreLines) {
                  cl.setStyle({
                    color: '#e11d48',
                    weight: railWeight + (isSchematic ? 1.4 : 3),
                    opacity: 1,
                  });
                }
              } else {
                for (const cl of coreLines) {
                  cl.setStyle({
                    weight: railWeight + (isSchematic ? 1.1 : 2),
                    opacity: underConstruction ? 0.88 : 1,
                  });
                }
              }
            });
            hitLine.on('mouseout', () => {
              for (const cl of coreLines) {
                cl.setStyle({
                  color: strokeColor,
                  weight:
                    underConstruction && isSchematic
                      ? Math.max(1.4, railWeight - 0.5)
                      : railWeight,
                  opacity: restOpacity,
                });
              }
            });
            hitLine.on('click', (e: L.LeafletMouseEvent) => {
              L.DomEvent.stopPropagation(e);
              if (latestRef.current.toolMode === 'erase') {
                eraseSegmentFn(line.id, sectionIndex, idx);
              } else {
                selectFn({
                  kind: 'segment',
                  lineId: line.id,
                  fromId,
                  toId,
                  sectionIndex,
                  segmentIndex: idx,
                });
              }
            });
            hitLine.on('contextmenu', (e: L.LeafletMouseEvent) => {
              L.DomEvent.stopPropagation(e);
              L.DomEvent.preventDefault(e.originalEvent);
              eraseSegmentFn(line.id, sectionIndex, idx);
            });
          }
        }
      });
    }

    // 真實軌道模式：繪製單渡線、八字剪刀交叉渡線、折返/存車線、預留延伸道與止衝擋 T 型橫線
    if (isSchematic && networkSchematics.length > 0) {
      const switchW = liveZoom >= 14 ? 2.1 : 1.5;
      for (const sc of networkSchematics) {
        for (const extra of sc.crossoverTracks) {
          const ePts = extra.map((pt) => convertDisplay(pt));
          L.polyline(ePts, {
            pane: 'metro-lines-pane',
            color: '#ffffff',
            weight: switchW + 1.8,
            opacity: curMapViewMode === 'od-flow' ? 0.25 : 0.72,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
          L.polyline(ePts, {
            pane: 'metro-lines-pane',
            color: sc.lineColor,
            weight: switchW,
            opacity: curMapViewMode === 'od-flow' ? 0.42 : 0.94,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
        for (const prov of sc.provisionTracks) {
          L.polyline(
            prov.map((pt) => convertDisplay(pt)),
            {
              pane: 'metro-lines-pane',
              color: sc.lineColor,
              weight: Math.max(1.3, switchW - 0.5),
              dashArray: '5 5',
              opacity: curMapViewMode === 'od-flow' ? 0.25 : 0.48,
              lineCap: 'round',
              lineJoin: 'round',
              interactive: false,
            }
          ).addTo(group);
        }
        for (const [b1, b2] of sc.bufferStopBars) {
          L.polyline([convertDisplay(b1), convertDisplay(b2)], {
            pane: 'metro-lines-pane',
            color: '#0f172a',
            weight: liveZoom >= 15 ? 3.2 : 2.3,
            opacity: curMapViewMode === 'od-flow' ? 0.45 : 0.94,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
      }
    }
  }, []);

  const computeCityBounds = useCallback(
    (
      targetCity: CityPresetId,
      customLoc?: CustomCityLocation | null
    ): L.LatLngBounds => {
      const center = customLoc?.center ?? CITY_PRESETS[targetCity].center;
      const swWgs: GeoPoint = {
        lat: center.lat - CITY_BOUNDS_DELTA.lat,
        lng: center.lng - CITY_BOUNDS_DELTA.lng,
      };
      const neWgs: GeoPoint = {
        lat: center.lat + CITY_BOUNDS_DELTA.lat,
        lng: center.lng + CITY_BOUNDS_DELTA.lng,
      };
      return L.latLngBounds([swWgs.lat, swWgs.lng], [neWgs.lat, neWgs.lng]);
    },
    []
  );

  const initConfigRef = useRef({
    cityPreset,
    customCity,
    center: initialCenter,
    zoom: Math.max(MIN_CITY_ZOOM, Math.min(MAX_CITY_ZOOM, initialZoom)),
  });

  // 初始化纯白底图画布实例（仅挂载时创建一次，锁定单一城市尺度与初始视角）
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const {
      cityPreset: startCity,
      customCity: startCustomCity,
      center: startCenter,
      zoom: startZoom,
    } = initConfigRef.current;
    const initialBounds = computeCityBounds(startCity, startCustomCity);

    const map = L.map(el, {
      center: [startCenter.lat, startCenter.lng],
      zoom: startZoom,
      minZoom: MIN_CITY_ZOOM,
      maxZoom: MAX_CITY_ZOOM,
      maxBounds: initialBounds,
      maxBoundsViscosity: 0.75,
      zoomControl: false,
      doubleClickZoom: false,
      zoomAnimation: false,
      fadeAnimation: false,
      attributionControl: true,
    });
    map.getContainer().dataset.mfZoomTier = getZoomLabelTier(startZoom);

    const districtsPane = map.createPane('metro-districts-pane');
    districtsPane.style.zIndex = '350';
    districtsPane.style.pointerEvents = 'none';

    const graticulePane = map.createPane('metro-graticule-pane');
    graticulePane.style.zIndex = '360';
    graticulePane.style.pointerEvents = 'none';

    const todPane = map.createPane('metro-tod-pane');
    todPane.style.zIndex = '375';
    todPane.style.pointerEvents = 'none';

    const linesPane = map.createPane('metro-lines-pane');
    linesPane.style.zIndex = '420';

    const odPane = map.createPane('metro-od-pane');
    odPane.style.zIndex = '435';
    odPane.style.pointerEvents = 'none';

    const replayPane = map.createPane('metro-replay-pane');
    replayPane.style.zIndex = '445';
    replayPane.style.pointerEvents = 'none';

    const trainsPane = map.createPane('metro-trains-pane');
    trainsPane.style.zIndex = '450';
    trainsPane.style.pointerEvents = 'none';

    const previewPane = map.createPane('metro-preview-pane');
    previewPane.style.zIndex = '460';
    previewPane.style.pointerEvents = 'none';

    const handlesPane = map.createPane('metro-handles-pane');
    handlesPane.style.zIndex = '470';

    districtsLayerRef.current = L.layerGroup().addTo(map);
    graticuleLayerRef.current = L.layerGroup().addTo(map);
    todLayerRef.current = L.layerGroup().addTo(map);
    linesLayerRef.current = L.layerGroup().addTo(map);
    odLayerRef.current = L.layerGroup().addTo(map);
    replayLayerRef.current = L.layerGroup().addTo(map);
    trainsLayerRef.current = L.layerGroup().addTo(map);
    previewLayerRef.current = L.layerGroup().addTo(map);
    handlesLayerRef.current = L.layerGroup().addTo(map);
    depotsLayerRef.current = L.layerGroup().addTo(map);
    substationsLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;
    onAttachMap(map);

    requestAnimationFrame(() => {
      if (mapRef.current) {
        mapRef.current.invalidateSize();
        updateScaleAndGraticule(mapRef.current);
        syncVectorCamera(mapRef.current);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current) {
        mapRef.current.invalidateSize();
        mlMapRef.current?.resize();
        syncVectorCamera(mapRef.current);
        updateScaleAndGraticule(mapRef.current);
      }
    });
    resizeObserver.observe(el);

    map.on('move zoom viewreset', () => {
      syncVectorCamera(map);
      scheduleStationLabelLayout();
      if (latestRef.current.cameraDimension !== '2.5d') {
        const z = map.getZoom();
        const key = `${getZoomLabelTier(z)}:${Math.round(z * 2)}`;
        if (key !== lastLineRenderKeyRef.current) {
          lastLineRenderKeyRef.current = key;
          if (latestRef.current.replayOverlay?.active) {
            renderReplayLayerRef.current();
          } else {
            renderLinesLayer();
          }
        }
      }
    });

    map.on('dragstart', () => {
      if (latestRef.current.followingTrainId && !followCameraRef.current.isProgrammaticMove) {
        followCameraRef.current.activeTrainId = null;
        latestRef.current.onCancelFollowTrain?.('manual');
      }
    });

    const handleLeafletWheel = () => {
      if (latestRef.current.followingTrainId) {
        followCameraRef.current.activeTrainId = null;
        latestRef.current.onCancelFollowTrain?.('manual');
      }
    };
    el.addEventListener('wheel', handleLeafletWheel, { passive: true });

    map.on('moveend zoomend', () => {
      if (latestRef.current.cameraDimension === '2.5d') return;
      syncVectorCamera(map);
      scheduleStationLabelLayout();
      const zEnd = map.getZoom();
      const keyEnd = `${getZoomLabelTier(zEnd)}:${Math.round(zEnd * 2)}`;
      if (keyEnd !== lastLineRenderKeyRef.current) {
        lastLineRenderKeyRef.current = keyEnd;
        if (latestRef.current.replayOverlay?.active) {
          renderReplayLayerRef.current();
        } else {
          renderLinesLayer();
        }
      }
      if (followCameraRef.current.isProgrammaticMove) {
        const now = performance.now();
        if (now - followCameraRef.current.lastUiSyncMs > 600) {
          followCameraRef.current.lastUiSyncMs = now;
          updateScaleAndGraticule(map);
        }
        return;
      }
      const c = map.getCenter();
      latestRef.current.onSyncFromMap(
        latestRef.current.fromDisplay(c),
        map.getZoom()
      );
      updateScaleAndGraticule(map);
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorGeo(latestRef.current.fromDisplay(e.latlng));
      const {
        toolMode: curMode,
        activeLineId: curActiveLineId,
        lines: curLines,
        onConnectStations: connectFn,
        onToolFeedback: feedbackFn,
      } = latestRef.current;

      if (curMode !== 'draw-line') return;

      const brush = brushRef.current;
      brush.lastCursorLatLng = e.latlng;
      if (
        brush.isPointerDown &&
        brush.downClientPt &&
        (brush.downStationId || brush.downDepotId)
      ) {
        const dx = e.originalEvent.clientX - brush.downClientPt.x;
        const dy = e.originalEvent.clientY - brush.downClientPt.y;
        if (!brush.dragMoved && dx * dx + dy * dy > 49) {
          brush.dragMoved = true;
          if (!brush.anchorId) {
            if (brush.downDepotId) {
              brush.anchorKind = 'depot';
              brush.anchorId = brush.downDepotId;
            } else if (brush.downStationId) {
              brush.anchorKind = 'station';
              brush.anchorId = brush.downStationId;
            }
          }
        }
      }

      const activeAnchor = brush.anchorId;
      if (!activeAnchor) {
        renderBrushPreview(null, null);
        return;
      }

      if (brush.isPointerDown && brush.dragMoved && brush.anchorKind === 'station') {
        const cursorPt = map.latLngToContainerPoint(e.latlng);
        const snapSt = findStationNearContainerPoint(
          map,
          cursorPt,
          24,
          activeAnchor
        );
        if (snapSt) {
          const activeLine = curLines.find((l) => l.id === curActiveLineId);
          const secs = activeLine ? getLineSections(activeLine) : [];
          const canCloseLoop = secs.some(
            (ids) =>
              ids.length >= 3 &&
              !isSectionLoop(ids) &&
              ((activeAnchor === ids[ids.length - 1] && snapSt.id === ids[0]) ||
                (activeAnchor === ids[0] && snapSt.id === ids[ids.length - 1]))
          );

          if (!brush.visitedInStroke.has(snapSt.id) || canCloseLoop) {
            const anchorPos = latestRef.current.stations[activeAnchor]?.position;
            const mapWater = anchorPos
              ? detectMapWaterAlongCurve(
                  sampleSegmentCurve(anchorPos, snapSt.position, brush.waypoints)
                )
              : false;
            const res = connectFn(
              curActiveLineId,
              activeAnchor,
              snapSt.id,
              latestRef.current.brushBuildStatus,
              {
                waypoints:
                  brush.waypoints.length > 0 ? [...brush.waypoints] : undefined,
                crossesWaterOverride: mapWater,
                alignment: latestRef.current.brushAlignment,
                instantBuild: latestRef.current.instantBuild,
                simTotalMinute: latestRef.current.displayTotalMinute,
              }
            );
            if (res.ok) {
              brush.visitedInStroke.add(snapSt.id);
              brush.lastFeedbackPair = null;
              brush.waypoints = [];
              if (res.closedLoop) {
                feedbackFn?.('已闭合成环线，双向内外环列车开始运营');
                resetBrushState();
                return;
              }
              if (res.mergedSections) {
                feedbackFn?.('已将两段独立区段贯通合并为连续线路！');
              } else if (res.createdNewSection) {
                feedbackFn?.('已为当前线路新建独立运营区段');
              }
              brush.anchorId = snapSt.id;
            } else if (res.message) {
              const pairKey = `${activeAnchor}->${snapSt.id}`;
              if (brush.lastFeedbackPair !== pairKey) {
                brush.lastFeedbackPair = pairKey;
                feedbackFn?.(res.message);
              }
            }
          }
        }
      }

      renderBrushPreview(brush.anchorId, e.latlng);
    });

    const handleGlobalMouseUp = (ev: MouseEvent) => {
      if (pointerDownStationRef.current) {
        pointerDownStationRef.current = null;
        if (latestRef.current.cameraDimension !== '2.5d') {
          map.dragging.enable();
        }
      }
      if (pointerDown25dStationRef.current) {
        pointerDown25dStationRef.current = null;
        if (latestRef.current.cameraDimension === '2.5d') {
          mlMapRef.current?.dragPan.enable();
        }
      }

      const brush = brushRef.current;
      if (!brush.isPointerDown) return;

      map.dragging.enable();
      const mlMap = mlMapRef.current;
      const is25d = latestRef.current.cameraDimension === '2.5d' && Boolean(mlMap);
      if (is25d) {
        mlMap?.dragPan.enable();
      }

      const {
        toolMode: curMode,
        activeLineId: curActiveLineId,
        brushBuildStatus: curBrushStatus,
        onConnectStations: connectFn,
        onConnectDepotToStation: connectDepotFn,
        onToolFeedback: feedbackFn,
      } = latestRef.current;

      const wasDragMoved = brush.dragMoved;
      const downStationId = brush.downStationId;
      const downDepotId = brush.downDepotId;

      brush.isPointerDown = false;
      brush.downStationId = null;
      brush.downDepotId = null;
      brush.downClientPt = null;
      brush.dragMoved = false;

      if (curMode !== 'draw-line') {
        resetBrushState();
        return;
      }

      const emitConnectFeedback = (res: {
        ok: boolean;
        closedLoop?: boolean;
        mergedSections?: boolean;
        createdNewSection?: boolean;
        message?: string;
      }) => {
        if (res.ok) {
          if (res.closedLoop) {
            feedbackFn?.('已闭合成环线，双向内外环列车开始运营');
          } else if (res.mergedSections) {
            feedbackFn?.('已将两段独立区段贯通合并为连续线路！');
          } else if (res.createdNewSection) {
            feedbackFn?.('已为当前线路新建独立运营区段');
          }
        } else if (res.message) {
          feedbackFn?.(res.message);
        }
      };

      if (wasDragMoved) {
        // 拖拽连线松开即完成本次笔画
        const containerEl = is25d && mlMap ? mlMap.getContainer() : map.getContainer();
        const rect = containerEl.getBoundingClientRect();
        const localX = ev.clientX - rect.left;
        const localY = ev.clientY - rect.top;
        if (brush.anchorId) {
          const snapSt =
            is25d && mlMap
              ? findStationNear25dPoint(
                  mlMap,
                  { x: localX, y: localY },
                  24,
                  brush.anchorKind === 'station' ? brush.anchorId : null
                )
              : findStationNearContainerPoint(
                  map,
                  L.point(localX, localY),
                  24,
                  brush.anchorKind === 'station' ? brush.anchorId : null
                );
          if (snapSt) {
            if (brush.anchorKind === 'depot') {
              const dp = latestRef.current.depots[brush.anchorId];
              const mapWater = dp
                ? detectMapWaterAlongCurve(
                    sampleSegmentCurve(
                      dp.position,
                      snapSt.position,
                      brush.waypoints
                    )
                  )
                : false;
              const ok = connectDepotFn(
                brush.anchorId,
                snapSt.id,
                brush.waypoints.length > 0 ? [...brush.waypoints] : undefined,
                mapWater
              );
              if (ok) {
                feedbackFn?.(`已将出入段线接驳至「${snapSt.name}」`);
              }
            } else {
              const stA = latestRef.current.stations[brush.anchorId];
              const mapWater = stA
                ? detectMapWaterAlongCurve(
                    sampleSegmentCurve(
                      stA.position,
                      snapSt.position,
                      brush.waypoints
                    )
                  )
                : false;
              const res = connectFn(
                curActiveLineId,
                brush.anchorId,
                snapSt.id,
                curBrushStatus,
                {
                  waypoints:
                    brush.waypoints.length > 0
                      ? [...brush.waypoints]
                      : undefined,
                  crossesWaterOverride: mapWater,
                  alignment: latestRef.current.brushAlignment,
                  instantBuild: latestRef.current.instantBuild,
                  simTotalMinute: latestRef.current.displayTotalMinute,
                }
              );
              emitConnectFeedback(res);
            }
          }
        }
        resetBrushState();
        return;
      }

      // 原地点击车辆段：作为出入段线锚点
      if (downDepotId) {
        if (brush.anchorKind === 'depot' && brush.anchorId === downDepotId) {
          resetBrushState();
        } else {
          brush.anchorKind = 'depot';
          brush.anchorId = downDepotId;
          brush.waypoints = [];
          const dp = latestRef.current.depots[downDepotId];
          if (is25d) {
            render25dBrushPreview(downDepotId, dp?.position ?? null);
          } else {
            const anchorLatLng = dp
              ? L.latLng(latestRef.current.toDisplay(dp.position))
              : null;
            renderBrushPreview(downDepotId, anchorLatLng);
          }
        }
        return;
      }

      // 原地点击站点：完成车辆段接驳或连续区段连线
      if (downStationId) {
        if (brush.anchorId && brush.anchorKind === 'depot') {
          const dp = latestRef.current.depots[brush.anchorId];
          const st = latestRef.current.stations[downStationId];
          const mapWater =
            dp && st
              ? detectMapWaterAlongCurve(
                  sampleSegmentCurve(dp.position, st.position, brush.waypoints)
                )
              : false;
          const ok = connectDepotFn(
            brush.anchorId,
            downStationId,
            brush.waypoints.length > 0 ? [...brush.waypoints] : undefined,
            mapWater
          );
          if (ok && st) {
            feedbackFn?.(`已修筑出入段线接驳至「${st.name}」`);
          }
          resetBrushState();
          return;
        }

        if (!brush.anchorId) {
          brush.anchorKind = 'station';
          brush.anchorId = downStationId;
          brush.waypoints = [];
          const st = latestRef.current.stations[downStationId];
          if (is25d) {
            render25dBrushPreview(downStationId, st?.position ?? null);
          } else {
            const anchorLatLng = st
              ? L.latLng(latestRef.current.toDisplay(st.position))
              : null;
            renderBrushPreview(downStationId, anchorLatLng);
          }
        } else if (brush.anchorId === downStationId) {
          resetBrushState();
        } else {
          const stA = latestRef.current.stations[brush.anchorId];
          const stB = latestRef.current.stations[downStationId];
          const mapWater =
            stA && stB
              ? detectMapWaterAlongCurve(
                  sampleSegmentCurve(stA.position, stB.position, brush.waypoints)
                )
              : false;
          const res = connectFn(
            curActiveLineId,
            brush.anchorId,
            downStationId,
            curBrushStatus,
            {
              waypoints:
                brush.waypoints.length > 0 ? [...brush.waypoints] : undefined,
              crossesWaterOverride: mapWater,
              alignment: latestRef.current.brushAlignment,
              instantBuild: latestRef.current.instantBuild,
              simTotalMinute: latestRef.current.displayTotalMinute,
            }
          );
          emitConnectFeedback(res);
          if (res.ok) {
            if (res.closedLoop) {
              resetBrushState();
            } else {
              brush.anchorId = downStationId;
              brush.waypoints = [];
              const st = latestRef.current.stations[downStationId];
              if (is25d) {
                render25dBrushPreview(downStationId, st?.position ?? null);
              } else {
                const anchorLatLng = st
                  ? L.latLng(latestRef.current.toDisplay(st.position))
                  : null;
                renderBrushPreview(downStationId, anchorLatLng);
              }
            }
          }
        }
      }
    };

    window.addEventListener('mouseup', handleGlobalMouseUp);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const {
        toolMode: curMode,
        depotBuildTier: curDepotTier,
        substationBuildTier: curSubstationTier,
        fromDisplay: convertCanonical,
        onPlaceStandaloneStation: placeFn,
        onPlaceDepot: placeDepotFn,
        onPlaceSubstation: placeSubFn,
        onSelect: selectFn,
      } = latestRef.current;

      if (curMode === 'build-station') {
        const clickPt = map.latLngToContainerPoint(e.latlng);
        const nearby = findStationNearContainerPoint(map, clickPt, 18);
        if (nearby) {
          selectFn({ kind: 'station', stationId: nearby.id });
        } else {
          placeFn(convertCanonical(e.latlng));
        }
        return;
      }

      if (curMode === 'build-depot') {
        const geo = convertCanonical(e.latlng);
        const mapWater = detectMapWaterAlongCurve([geo]);
        placeDepotFn(geo, curDepotTier, mapWater);
        return;
      }

      if (curMode === 'build-substation') {
        const geo = convertCanonical(e.latlng);
        const mapWater = detectMapWaterAlongCurve([geo]);
        placeSubFn?.(geo, curSubstationTier, mapWater);
        return;
      }

      if (curMode === 'draw-line') {
        const brush = brushRef.current;
        if (brush.anchorId) {
          if (brush.waypoints.length < 8) {
            brush.waypoints = [
              ...brush.waypoints,
              roundGeoPoint(convertCanonical(e.latlng)),
            ];
            brush.lastCursorLatLng = e.latlng;
            renderBrushPreview(brush.anchorId, e.latlng);
          } else {
            latestRef.current.onToolFeedback?.('单区间最多添加 8 个自由弯点');
          }
        } else {
          resetBrushState();
        }
        return;
      }

      selectFn(null);
    });

    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(e.originalEvent);
      if (latestRef.current.toolMode === 'draw-line') {
        const brush = brushRef.current;
        if (brush.anchorId && brush.waypoints.length > 0) {
          brush.waypoints = brush.waypoints.slice(0, -1);
          renderBrushPreview(
            brush.anchorId,
            brush.lastCursorLatLng ?? e.latlng
          );
        } else {
          resetBrushState();
        }
      }
    });

    map.on('dblclick', (e: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(e.originalEvent);
      const { toolMode: curMode } = latestRef.current;
      if (curMode !== 'select') return;

      const clickPt = map.latLngToContainerPoint(e.latlng);
      const {
        stations: curStations,
        toDisplay: convertDisplay,
        onSelect: selectFn,
      } = latestRef.current;

      // 选取与拖拽模式下仅支持双击选中既有站点，不再自动新建或插站
      for (const st of Object.values(curStations)) {
        const stLatLng = L.latLng(convertDisplay(st.position));
        const stPt = map.latLngToContainerPoint(stLatLng);
        if (clickPt.distanceTo(stPt) <= 18) {
          selectFn({ kind: 'station', stationId: st.id });
          return;
        }
      }
    });

    const markersMap = markerByIdRef.current;
    const depotMarkersMap = depotMarkerByIdRef.current;
    const substationMarkersMap = substationMarkerByIdRef.current;
    const trainsMap = trainMarkerByIdRef.current;
    return () => {
      el.removeEventListener('wheel', handleLeafletWheel);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
      resizeObserver.disconnect();
      onAttachMap(null);
      latestRef.current.onAttachVectorCanvas?.(null);
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      markersMap.clear();
      depotMarkersMap.clear();
      substationMarkersMap.clear();
      trainsMap.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [
    computeCityBounds,
    detectMapWaterAlongCurve,
    findStationNear25dPoint,
    findStationNearContainerPoint,
    onAttachMap,
    render25dBrushPreview,
    renderBrushPreview,
    resetBrushState,
    syncVectorCamera,
    updateScaleAndGraticule,
  ]);

  // 同步当前城市的单城规划边界
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setMaxBounds(computeCityBounds(cityPreset, customCity));
  }, [cityPreset, computeCityBounds, customCity]);

  const sync25dExtraOverlays = useCallback(() => {
    const mlMap = mlMapRef.current;
    for (const m of mlExtraMarkersRef.current) m.remove();
    mlExtraMarkersRef.current = [];
    if (
      !mlMap ||
      !mlLoadedRef.current ||
      latestRef.current.cameraDimension !== '2.5d' ||
      latestRef.current.hideUiForScreenshot
    ) {
      return;
    }

    const {
      lines: curLines,
      stations: curStations,
      selection: curSelection,
      toolMode: curToolMode,
      mapViewMode: curMapViewMode,
      odEvaluation: curOdEval,
      activeFaults: curFaults,
      displayTotalMinute: curTotalMinute,
      trackedPassenger: curTrackedPax,
      trackedPassengerState: curTrackedState,
      onSelect: selectFn,
      onUpdateSegmentMeta: updateSegMetaFn,
    } = latestRef.current;

    // 1. 故障 / 围挡施工进度徽标
    for (const line of curLines) {
      const sections = getLineSections(line);
      sections.forEach((sec, sectionIndex) => {
        for (let idx = 0; idx < sec.length - 1; idx += 1) {
          const fromId = sec[idx];
          const toId = sec[idx + 1];
          const fromSt = curStations[fromId];
          const toSt = curStations[toId];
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
          const segFault = findActiveFaultOnSpan(
            curFaults,
            line.id,
            fromId,
            toId
          );

          if (!segFault && (!underConstruction || curMapViewMode === 'od-flow')) {
            continue;
          }

          const curveGeoPts = sampleSegmentCurve(
            fromSt.position,
            toSt.position,
            segMeta.waypoints
          );
          const midGeo =
            curveGeoPts[Math.floor(curveGeoPts.length / 2)] ??
            computeCurveSpanMidpoint(
              fromSt.position,
              toSt.position,
              segMeta.waypoints ?? [],
              Math.floor((segMeta.waypoints?.length ?? 0) / 2)
            );

          const el = document.createElement('div');
          if (segFault) {
            const isCriticalFault =
              segFault.type === 'single-track-block' ||
              segFault.type === 'track-intrusion';
            const faultLabel =
              segFault.type === 'single-track-block'
                ? '⚠ 单向中断'
                : segFault.type === 'track-intrusion'
                ? '⚠ 异物限速35'
                : '⚠ 限速45';
            el.innerHTML = `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:4px;background:${
              isCriticalFault
                ? 'rgba(225,29,72,0.94)'
                : 'rgba(217,119,6,0.94)'
            };color:#ffffff;border:1.5px solid #ffffff;box-shadow:0 2px 5px rgba(15,23,42,0.28);font-size:10px;font-weight:700;white-space:nowrap;cursor:pointer;">${faultLabel}</div>`;
          } else {
            const isReadyToOpen = segMeta.status === 'ready-to-open';
            const isPhaseLocked = isSegmentBlockedByUnopenedPhase(
              line,
              fromId,
              toId
            );
            const isTimedConstruction =
              !isReadyToOpen &&
              typeof segMeta.constructionStartTotalMinute === 'number' &&
              typeof segMeta.constructionDurationMinutes === 'number' &&
              segMeta.constructionDurationMinutes > 0;
            const pct = isTimedConstruction
              ? Math.max(
                  0,
                  Math.min(
                    99,
                    Math.round(
                      ((curTotalMinute -
                        (segMeta.constructionStartTotalMinute ?? curTotalMinute)) /
                        Math.max(1, segMeta.constructionDurationMinutes ?? 1)) *
                        100
                    )
                  )
                )
              : null;
            const badgeText = isPhaseLocked && isReadyToOpen
              ? '分段锁定待开'
              : isPhaseLocked && pct !== null
              ? `分段施工 ${pct}%`
              : isPhaseLocked
              ? '分段未开通'
              : isReadyToOpen
              ? '完工待开通'
              : pct !== null
              ? `围挡施工 ${pct}%`
              : '预留规划';
            const badgeStyle = isPhaseLocked
              ? 'background:rgba(238,242,255,0.96);border:1px solid rgba(99,102,241,0.72);color:#3730a3;'
              : isReadyToOpen
              ? 'background:rgba(240,249,255,0.96);border:1px solid rgba(14,165,233,0.75);color:#0369a1;'
              : pct !== null
              ? 'background:rgba(255,251,235,0.95);border:1px solid rgba(245,158,11,0.65);color:#92400e;'
              : 'background:rgba(248,250,252,0.92);border:1px dashed rgba(148,163,184,0.8);color:#475569;';
            el.innerHTML = `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:9999px;${badgeStyle}box-shadow:0 1px 3px rgba(15,23,42,0.12);font-size:9.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;">${badgeText}</div>`;
          }

          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            selectFn({
              kind: 'segment',
              lineId: line.id,
              fromId,
              toId,
              sectionIndex,
              segmentIndex: idx,
            });
          });

          const m = new MapLibreMarker({ element: el, anchor: 'center' })
            .setLngLat([midGeo.lng, midGeo.lat])
            .addTo(mlMap);
          mlExtraMarkersRef.current.push(m);
        }
      });
    }

    // 2. 单站 OD 流向百分比标签
    if (curSelection?.kind === 'station') {
      const focusSt = curStations[curSelection.stationId];
      const pairs = curOdEval.topOdPairsByStation[curSelection.stationId] ?? [];
      if (focusSt && pairs.length > 0) {
        const isOdViewMode = curMapViewMode === 'od-flow';
        const sortedOutbound = [...pairs]
          .map((p) => ({
            pair: p,
            trips:
              p.outboundTrips > 0
                ? p.outboundTrips
                : Math.round(p.totalTrips * 0.5),
          }))
          .filter((item) => item.trips > 0 && Boolean(curStations[item.pair.partnerStationId]))
          .sort((a, b) => b.trips - a.trips)
          .slice(0, 5);
        const totalPool = Math.max(
          curOdEval.stations[curSelection.stationId]?.dailyBoardings ?? 0,
          sortedOutbound.reduce((sum, item) => sum + item.trips, 0),
          1
        );

        sortedOutbound.forEach(({ pair, trips }, idx) => {
          const partner = curStations[pair.partnerStationId];
          if (!partner) return;
          const pct = Math.min(99.9, Math.max(0.1, (trips / totalPool) * 100));
          const bendSide = idx % 2 === 0 ? 'left' : 'right';
          const bendOffset = 0.14 + (idx % 3) * 0.04;
          const ctrl = createOffsetBendPoint(
            focusSt.position,
            partner.position,
            bendSide,
            bendOffset
          );
          const curvePts = sampleSegmentCurve(
            focusSt.position,
            partner.position,
            [ctrl],
            20
          );
          const midGeo =
            curvePts[Math.floor(curvePts.length / 2)] ?? partner.position;
          const badgeText = isOdViewMode
            ? `${escapeHtml(partner.name)} · ${trips.toLocaleString('zh-CN')}人`
            : `${escapeHtml(partner.name)} ${pct.toFixed(0)}%`;
          const el = document.createElement('div');
          el.style.pointerEvents = 'none';
          el.innerHTML = `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:4px;background:rgba(255,255,255,0.92);border:1px solid rgba(79,70,229,0.38);box-shadow:0 1px 2px rgba(15,23,42,0.12);font-size:10px;font-weight:600;color:#312e81;white-space:nowrap;">${badgeText}</div>`;
          const m = new MapLibreMarker({ element: el, anchor: 'center' })
            .setLngLat([midGeo.lng, midGeo.lat])
            .addTo(mlMap);
          mlExtraMarkersRef.current.push(m);
        });
      }
    }

    // 3. 追踪中的个体乘客即时位置针
    if (curTrackedPax && curTrackedState) {
      const destSt = curStations[curTrackedPax.destinationId];
      if (destSt) {
        const destEl = document.createElement('div');
        destEl.style.pointerEvents = 'none';
        destEl.innerHTML =
          '<div style="width:20px;height:20px;border-radius:9999px;border:2px dashed #059669;background:rgba(5,150,105,0.1);"></div>';
        const dm = new MapLibreMarker({ element: destEl, anchor: 'center' })
          .setLngLat([destSt.position.lng, destSt.position.lat])
          .addTo(mlMap);
        mlExtraMarkersRef.current.push(dm);
      }

      const pos = curTrackedState.currentPosition;
      if (pos.lat !== 0 || pos.lng !== 0) {
        const paxEl = document.createElement('div');
        paxEl.style.pointerEvents = 'none';
        paxEl.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;">
          <div style="padding:1px 6px;border-radius:4px;background:#0f172a;color:#ffffff;border:1.5px solid #38bdf8;box-shadow:0 2px 6px rgba(15,23,42,0.28);font-size:10px;font-weight:600;white-space:nowrap;">
            ${escapeHtml(curTrackedPax.personaLabel)} · ${escapeHtml(
          curTrackedState.status
        )}
          </div>
          <div style="width:9px;height:9px;margin-top:2px;border-radius:9999px;background:#0284c7;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.35);"></div>
        </div>`;
        const pm = new MapLibreMarker({ element: paxEl, anchor: 'bottom' })
          .setLngLat([pos.lng, pos.lat])
          .addTo(mlMap);
        mlExtraMarkersRef.current.push(pm);
      }
    }

    // 4. 选中区间时的可拖拽弯道控制点（● 拖动/右键删除）与新增弯点（+）
    if (curSelection?.kind === 'segment' && curToolMode === 'select') {
      const line = curLines.find((l) => l.id === curSelection.lineId);
      const sec = line
        ? getLineSections(line)[curSelection.sectionIndex] ?? []
        : [];
      const fromId = sec[curSelection.segmentIndex];
      const toId = sec[curSelection.segmentIndex + 1];
      const fromSt = fromId ? curStations[fromId] : undefined;
      const toSt = toId ? curStations[toId] : undefined;

      if (line && fromSt && toSt) {
        const segMeta = resolveOrientedSegmentMeta(
          line.segmentMeta,
          fromId,
          toId
        );
        const waypoints = segMeta.waypoints ? [...segMeta.waypoints] : [];

        waypoints.forEach((wp, wpIdx) => {
          const el = document.createElement('div');
          el.innerHTML = `<div title="拖拽调整弯道 · 右键删除弯点" style="width:14px;height:14px;border-radius:9999px;background:#ffffff;border:3px solid #0284c7;box-shadow:0 1px 4px rgba(15,23,42,0.32);cursor:grab;"></div>`;
          el.addEventListener('click', (ev) => ev.stopPropagation());
          el.addEventListener('contextmenu', (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            const remaining = waypoints.filter((_, i) => i !== wpIdx);
            updateSegMetaFn(line.id, fromId, toId, {
              waypoints: remaining.length > 0 ? remaining : undefined,
            });
          });

          const handle = new MapLibreMarker({
            element: el,
            anchor: 'center',
            draggable: true,
          })
            .setLngLat([wp.lng, wp.lat])
            .addTo(mlMap);

          handle.on('dragstart', () => {
            const ll = handle.getLngLat();
            const nextWps = [...waypoints];
            nextWps[wpIdx] = roundGeoPoint({ lat: ll.lat, lng: ll.lng });
            dragging25dWaypointRef.current = {
              lineId: line.id,
              fromId,
              toId,
              waypoints: nextWps,
            };
          });
          handle.on('drag', () => {
            const ll = handle.getLngLat();
            const nextWps = [...waypoints];
            nextWps[wpIdx] = roundGeoPoint({ lat: ll.lat, lng: ll.lng });
            dragging25dWaypointRef.current = {
              lineId: line.id,
              fromId,
              toId,
              waypoints: nextWps,
            };
            sync25dLinesWithDrag();
          });
          handle.on('dragend', () => {
            const ll = handle.getLngLat();
            const nextWps = [...waypoints];
            nextWps[wpIdx] = roundGeoPoint({ lat: ll.lat, lng: ll.lng });
            dragging25dWaypointRef.current = null;
            updateSegMetaFn(line.id, fromId, toId, { waypoints: nextWps });
          });

          mlExtraMarkersRef.current.push(handle);
        });

        if (waypoints.length < 8) {
          for (let spanIdx = 0; spanIdx <= waypoints.length; spanIdx += 1) {
            const midPt = computeCurveSpanMidpoint(
              fromSt.position,
              toSt.position,
              waypoints,
              spanIdx
            );
            const el = document.createElement('div');
            el.innerHTML = `<div title="拖拽拉出弯道（或点击微弯）" style="width:16px;height:16px;border-radius:9999px;background:rgba(255,255,255,0.92);border:1.5px dashed #0284c7;color:#0284c7;font-size:12px;line-height:13px;font-weight:700;text-align:center;box-shadow:0 1px 3px rgba(15,23,42,0.18);cursor:grab;">+</div>`;

            let dragged = false;
            el.addEventListener('click', (ev) => {
              ev.stopPropagation();
              if (dragged) {
                dragged = false;
                return;
              }
              const nextWps = [...waypoints];
              if (nextWps.length === 0) {
                nextWps.push(
                  createOffsetBendPoint(
                    fromSt.position,
                    toSt.position,
                    'left',
                    0.14
                  )
                );
              } else {
                nextWps.splice(spanIdx, 0, roundGeoPoint(midPt));
              }
              updateSegMetaFn(line.id, fromId, toId, { waypoints: nextWps });
            });

            const addHandle = new MapLibreMarker({
              element: el,
              anchor: 'center',
              draggable: true,
            })
              .setLngLat([midPt.lng, midPt.lat])
              .addTo(mlMap);

            addHandle.on('dragstart', () => {
              dragged = true;
              const ll = addHandle.getLngLat();
              const nextWps = [...waypoints];
              nextWps.splice(
                spanIdx,
                0,
                roundGeoPoint({ lat: ll.lat, lng: ll.lng })
              );
              dragging25dWaypointRef.current = {
                lineId: line.id,
                fromId,
                toId,
                waypoints: nextWps,
              };
            });
            addHandle.on('drag', () => {
              const ll = addHandle.getLngLat();
              const nextWps = [...waypoints];
              nextWps.splice(
                spanIdx,
                0,
                roundGeoPoint({ lat: ll.lat, lng: ll.lng })
              );
              dragging25dWaypointRef.current = {
                lineId: line.id,
                fromId,
                toId,
                waypoints: nextWps,
              };
              sync25dLinesWithDrag();
            });
            addHandle.on('dragend', () => {
              const ll = addHandle.getLngLat();
              const nextWps = [...waypoints];
              nextWps.splice(
                spanIdx,
                0,
                roundGeoPoint({ lat: ll.lat, lng: ll.lng })
              );
              dragging25dWaypointRef.current = null;
              updateSegMetaFn(line.id, fromId, toId, { waypoints: nextWps });
            });

            mlExtraMarkersRef.current.push(addHandle);
          }
        }
      }
    }
  }, [sync25dLinesWithDrag]);

  const sync25dAllVectorLayers = useCallback(() => {
    const mlMap = mlMapRef.current;
    if (
      !mlMap ||
      !mlLoadedRef.current ||
      latestRef.current.cameraDimension !== '2.5d'
    ) {
      return;
    }
    const cur = latestRef.current;
    sync25dDistrictsAndGraticule(
      mlMap,
      cur.cityPreset,
      cur.customCity,
      cur.layerVisibility
    );
    sync25dTodLayer(
      mlMap,
      cur.lines,
      cur.stations,
      cur.layerVisibility,
      cur.mapViewMode,
      cur.realism
    );
    const liveMlZoom = Math.max(
      MIN_CITY_ZOOM,
      Math.min(MAX_CITY_ZOOM, mlMap.getZoom() + 1)
    );
    lastLineRenderKeyRef.current = `${getZoomLabelTier(liveMlZoom)}:${Math.round(liveMlZoom * 2)}`;
    sync25dLinesLayer({
      mlMap,
      lines: cur.lines,
      stations: cur.stations,
      depots: cur.replayOverlay?.active ? {} : cur.depots,
      substations: cur.replayOverlay?.active ? {} : cur.substations,
      powerGridReport: cur.powerGridReport,
      activeLineId: cur.activeLineId,
      selection: cur.selection,
      mapViewMode: cur.mapViewMode,
      odEvaluation: cur.odEvaluation,
      activeFaults: cur.activeFaults ?? [],
      hideUiForScreenshot: cur.hideUiForScreenshot,
      trackRenderMode: cur.trackRenderMode,
      zoomLevel: liveMlZoom,
      replayActive: Boolean(cur.replayOverlay?.active),
      dragStationOverride: dragging25dStationRef.current,
      dragDepotOverride: dragging25dDepotRef.current,
      dragSubstationOverride: dragging25dSubstationRef.current,
      dragWaypointOverride: dragging25dWaypointRef.current,
    });
    sync25dOdLayer({
      mlMap,
      selection: cur.selection,
      stations: cur.stations,
      odEvaluation: cur.odEvaluation,
      mapViewMode: cur.mapViewMode,
      trackedPassenger: cur.trackedPassenger,
      trackedPassengerState: cur.trackedPassengerState,
      hideUiForScreenshot: cur.hideUiForScreenshot,
    });
    sync25dReplayLayer(mlMap, cur.replayOverlay, liveMlZoom);
    sync25dExtraOverlays();
  }, [sync25dExtraOverlays]);

  const sync25dAllEntitiesRef = useRef<() => void>(() => {});

  const setMlInteractionHandlers = useCallback(
    (mlMap: MapLibreMap, enabled: boolean) => {
      if (enabled) {
        mlMap.scrollZoom.enable();
        mlMap.boxZoom.enable();
        mlMap.dragRotate.enable();
        mlMap.dragPan.enable();
        mlMap.keyboard.enable();
        mlMap.touchZoomRotate.enable();
        mlMap.doubleClickZoom.disable();
      } else {
        mlMap.scrollZoom.disable();
        mlMap.boxZoom.disable();
        mlMap.dragRotate.disable();
        mlMap.dragPan.disable();
        mlMap.keyboard.disable();
        mlMap.touchZoomRotate.disable();
        mlMap.doubleClickZoom.disable();
      }
    },
    []
  );

  // 切换底图样式：默认启用免费开源 OSM 矢量地形图（支持 2D / 2.5D 立體建築），纯白离线画布在 2.5D 下同步挂载纯白矢量底图承载倾斜视角
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (mlMapRef.current) {
      clearAll25dMarkers();
      mlMapRef.current.remove();
      mlMapRef.current = null;
    }
    mlLoadedRef.current = false;
    buildingSourceRef.current = null;
    buildingHeightCacheRef.current.clear();
    map.getContainer().classList.remove('metroforge-vector-host');
    map.attributionControl?.removeAttribution(basemapMeta.attribution);
    latestRef.current.onAttachVectorMap?.(null);
    latestRef.current.onAttachVectorCanvas?.(null);

    setTileIssueCount(0);
    setTileSlowFallback(false);

    const tileUrl = basemapMeta.url;
    let cancelled = false;
    let slowTimer = 0;
    let enrichTimer = 0;

    const mountRasterFallback = () => {
      if (cancelled || !mapRef.current || !tileUrl) return;
      let anyTileLoaded = false;
      window.clearTimeout(slowTimer);
      slowTimer = window.setTimeout(() => {
        if (!anyTileLoaded) {
          setTileSlowFallback(true);
        }
      }, 4500);

      const layer = L.tileLayer(tileUrl, {
        subdomains: basemapMeta.subdomains ?? 'abc',
        maxNativeZoom: basemapMeta.maxNativeZoom,
        maxZoom: MAX_CITY_ZOOM,
        attribution: basemapMeta.attribution,
        errorTileUrl: WHITE_FALLBACK_TILE_URL,
        className: basemapMeta.tileClassName ?? '',
      });

      layer.on('tileerror', () => {
        setTileIssueCount((c) => c + 1);
      });
      layer.on('tileload', () => {
        anyTileLoaded = true;
        window.clearTimeout(slowTimer);
        setTileIssueCount(0);
        setTileSlowFallback(false);
      });

      layer.addTo(mapRef.current);
      tileLayerRef.current = layer;
    };

    let vectorLoaded = false;
    let fallbackTriggered = false;
    let preLoadErrors = 0;

    if (tileUrl) {
      slowTimer = window.setTimeout(() => {
        if (!vectorLoaded && !cancelled) {
          setTileSlowFallback(true);
        }
      }, 6000);
    }

    const triggerRasterFallback = () => {
      if (cancelled || fallbackTriggered || vectorLoaded) return;
      fallbackTriggered = true;
      window.clearTimeout(slowTimer);
      clearAll25dMarkers();
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      mlLoadedRef.current = false;
      buildingSourceRef.current = null;
      mlContainerRef.current?.classList.remove('is-25d');
      if (mapRef.current) {
        const leafletEl = mapRef.current.getContainer();
        leafletEl.classList.remove('metroforge-vector-host');
        leafletEl.classList.remove('is-25d-hidden');
        mapRef.current.dragging.enable();
        mapRef.current.scrollWheelZoom.enable();
        mapRef.current.touchZoom.enable();
        mapRef.current.attributionControl?.removeAttribution(
          basemapMeta.attribution
        );
        mapRef.current.invalidateSize();
      }
      latestRef.current.onAttachVectorMap?.(null);
      latestRef.current.onAttachVectorCanvas?.(null);
      mountRasterFallback();
    };

    void (async () => {
      try {
        const initialTheme = latestRef.current.themeId;
        const style = tileUrl
          ? await loadTerrainFirstOsmStyle(initialTheme)
          : createOfflineWhiteStyle(getOsmBackgroundColor(initialTheme));
        if (cancelled || !mlContainerRef.current || !mapRef.current) return;

        const is25dNow = latestRef.current.cameraDimension === '2.5d';
        const currentCenter = mapRef.current.getCenter();
        const currentZoom = Math.max(0, mapRef.current.getZoom() - 1);

        const mlMap = new MapLibreMap({
          container: mlContainerRef.current,
          style,
          center: [currentCenter.lng, currentCenter.lat],
          zoom: currentZoom,
          minZoom: Math.max(0, MIN_CITY_ZOOM - 1),
          maxZoom: Math.max(0, MAX_CITY_ZOOM - 1),
          pitch: is25dNow ? 48 : 0,
          bearing: is25dNow ? -16 : 0,
          maxPitch: 62,
          interactive: true,
          doubleClickZoom: false,
          pitchWithRotate: true,
          attributionControl: false,
          canvasContextAttributes: {
            preserveDrawingBuffer: true,
            antialias: true,
          },
        });

        setMlInteractionHandlers(mlMap, is25dNow);

        const canvasEl = mlMap.getCanvas();
        const handleCanvasMouseDown = (ev: MouseEvent) => {
          if (ev.button === 2) {
            rightDragStartRef.current = { x: ev.clientX, y: ev.clientY };
          }
        };
        canvasEl.addEventListener('mousedown', handleCanvasMouseDown);

        mlMap.on('load', () => {
          if (cancelled) return;
          vectorLoaded = true;
          mlLoadedRef.current = true;
          window.clearTimeout(slowTimer);
          setTileIssueCount(0);
          setTileSlowFallback(false);
          buildingSourceRef.current = detectBuildingSourceInfo(mlMap.getStyle());
          ensure25dMetroSourcesAndLayers(mlMap);
          markOsmThemeApplied(mlMap, initialTheme);
          if (latestRef.current.themeId !== initialTheme) {
            applyOsmThemeToMapLibre(mlMap, latestRef.current.themeId);
          }
          const active25d = latestRef.current.cameraDimension === '2.5d';
          set25dLayersVisibility(mlMap, active25d);
          mlMap.resize();
          if (active25d) {
            mlContainerRef.current?.classList.add('is-25d');
            if (mapRef.current) {
              mapRef.current.getContainer().classList.add('is-25d-hidden');
              mapRef.current.dragging.disable();
              mapRef.current.scrollWheelZoom.disable();
              mapRef.current.touchZoom.disable();
            }
            setMlInteractionHandlers(mlMap, true);
            sync25dAllVectorLayers();
            sync25dAllEntitiesRef.current();
            updateScaleForMlMap(mlMap);
            scheduleStationLabelLayout();
            runBuildingHeightEnrichment();
          } else if (mapRef.current) {
            syncVectorCamera(mapRef.current);
          }
        });

        mlMap.on('move', () => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          scheduleStationLabelLayout();
          const zMl = mlMap.getZoom() + 1;
          const keyMl = `${getZoomLabelTier(zMl)}:${Math.round(zMl * 2)}`;
          if (keyMl !== lastLineRenderKeyRef.current) {
            sync25dAllVectorLayers();
          }
          updateScaleForMlMap(mlMap);
          if (latestRef.current.layerVisibility.graticule && mlLoadedRef.current) {
            sync25dDistrictsAndGraticule(
              mlMap,
              latestRef.current.cityPreset,
              latestRef.current.customCity,
              latestRef.current.layerVisibility
            );
          }
          latestRef.current.onCameraPoseChange?.({
            pitch: mlMap.getPitch(),
            bearing: mlMap.getBearing(),
          });
        });

        mlMap.on('dragstart', (ev) => {
          if (
            latestRef.current.cameraDimension === '2.5d' &&
            latestRef.current.followingTrainId &&
            ev.originalEvent
          ) {
            followCameraRef.current.activeTrainId = null;
            latestRef.current.onCancelFollowTrain?.('manual');
          }
        });

        mlMap.on('rotatestart', (ev) => {
          if (
            latestRef.current.cameraDimension === '2.5d' &&
            latestRef.current.followingTrainId &&
            ev.originalEvent
          ) {
            followCameraRef.current.activeTrainId = null;
            latestRef.current.onCancelFollowTrain?.('manual');
          }
        });

        mlMap.on('wheel', (ev) => {
          if (
            latestRef.current.cameraDimension === '2.5d' &&
            latestRef.current.followingTrainId &&
            ev.originalEvent
          ) {
            followCameraRef.current.activeTrainId = null;
            latestRef.current.onCancelFollowTrain?.('manual');
          }
        });

        mlMap.on('moveend', () => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          if (followCameraRef.current.isProgrammaticMove) {
            const now = performance.now();
            if (now - followCameraRef.current.lastUiSyncMs > 600) {
              followCameraRef.current.lastUiSyncMs = now;
              updateScaleForMlMap(mlMap);
            }
            if (now - followCameraRef.current.lastEnrichMs > 1200) {
              followCameraRef.current.lastEnrichMs = now;
              runBuildingHeightEnrichment();
            }
            return;
          }
          const c = mlMap.getCenter();
          const z = Math.max(
            MIN_CITY_ZOOM,
            Math.min(MAX_CITY_ZOOM, Math.round(mlMap.getZoom() + 1))
          );
          if (mapRef.current) {
            mapRef.current.setView([c.lat, c.lng], z, { animate: false });
          }
          latestRef.current.onSyncFromMap({ lat: c.lat, lng: c.lng }, z);
          updateScaleForMlMap(mlMap);
          scheduleStationLabelLayout();
          runBuildingHeightEnrichment();
        });

        mlMap.on('sourcedata', (ev) => {
          if (
            latestRef.current.cameraDimension !== '2.5d' ||
            !ev.isSourceLoaded ||
            !buildingSourceRef.current ||
            ev.sourceId !== buildingSourceRef.current.source
          ) {
            return;
          }
          window.clearTimeout(enrichTimer);
          enrichTimer = window.setTimeout(() => {
            if (!cancelled) runBuildingHeightEnrichment();
          }, 90);
        });

        mlMap.on('mousemove', (ev) => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          const geo: GeoPoint = { lat: ev.lngLat.lat, lng: ev.lngLat.lng };
          setCursorGeo(geo);

          const {
            toolMode: curMode,
            activeLineId: curActiveLineId,
            lines: curLines,
            onConnectStations: connectFn,
            onToolFeedback: feedbackFn,
          } = latestRef.current;

          if (curMode !== 'draw-line') return;

          const brush = brushRef.current;
          brush.lastCursorLatLng = L.latLng(geo.lat, geo.lng);
          if (
            brush.isPointerDown &&
            brush.downClientPt &&
            (brush.downStationId || brush.downDepotId)
          ) {
            const dx = ev.originalEvent.clientX - brush.downClientPt.x;
            const dy = ev.originalEvent.clientY - brush.downClientPt.y;
            if (!brush.dragMoved && dx * dx + dy * dy > 49) {
              brush.dragMoved = true;
              if (!brush.anchorId) {
                if (brush.downDepotId) {
                  brush.anchorKind = 'depot';
                  brush.anchorId = brush.downDepotId;
                } else if (brush.downStationId) {
                  brush.anchorKind = 'station';
                  brush.anchorId = brush.downStationId;
                }
              }
            }
          }

          const activeAnchor = brush.anchorId;
          if (!activeAnchor) {
            render25dBrushPreview(null, null);
            return;
          }

          if (
            brush.isPointerDown &&
            brush.dragMoved &&
            brush.anchorKind === 'station'
          ) {
            const snapSt = findStationNear25dPoint(
              mlMap,
              ev.point,
              24,
              activeAnchor
            );
            if (snapSt) {
              const activeLine = curLines.find((l) => l.id === curActiveLineId);
              const secs = activeLine ? getLineSections(activeLine) : [];
              const canCloseLoop = secs.some(
                (ids) =>
                  ids.length >= 3 &&
                  !isSectionLoop(ids) &&
                  ((activeAnchor === ids[ids.length - 1] && snapSt.id === ids[0]) ||
                    (activeAnchor === ids[0] && snapSt.id === ids[ids.length - 1]))
              );

              if (!brush.visitedInStroke.has(snapSt.id) || canCloseLoop) {
                const anchorPos =
                  latestRef.current.stations[activeAnchor]?.position;
                const mapWater = anchorPos
                  ? detectMapWaterAlongCurve(
                      sampleSegmentCurve(
                        anchorPos,
                        snapSt.position,
                        brush.waypoints
                      )
                    )
                  : false;
                const res = connectFn(
                  curActiveLineId,
                  activeAnchor,
                  snapSt.id,
                  latestRef.current.brushBuildStatus,
                  {
                    waypoints:
                      brush.waypoints.length > 0
                        ? [...brush.waypoints]
                        : undefined,
                    crossesWaterOverride: mapWater,
                    alignment: latestRef.current.brushAlignment,
                    instantBuild: latestRef.current.instantBuild,
                    simTotalMinute: latestRef.current.displayTotalMinute,
                  }
                );
                if (res.ok) {
                  brush.visitedInStroke.add(snapSt.id);
                  brush.lastFeedbackPair = null;
                  brush.waypoints = [];
                  if (res.closedLoop) {
                    feedbackFn?.('已闭合成环线，双向内外环列车开始运营');
                    resetBrushState();
                    return;
                  }
                  if (res.mergedSections) {
                    feedbackFn?.('已将两段独立区段贯通合并为连续线路！');
                  } else if (res.createdNewSection) {
                    feedbackFn?.('已为当前线路新建独立运营区段');
                  }
                  brush.anchorId = snapSt.id;
                } else if (res.message) {
                  const pairKey = `${activeAnchor}->${snapSt.id}`;
                  if (brush.lastFeedbackPair !== pairKey) {
                    brush.lastFeedbackPair = pairKey;
                    feedbackFn?.(res.message);
                  }
                }
              }
            }
          }

          render25dBrushPreview(brush.anchorId, geo);
        });

        mlMap.on('click', (ev) => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          const geo: GeoPoint = { lat: ev.lngLat.lat, lng: ev.lngLat.lng };
          const {
            toolMode: curMode,
            depotBuildTier: curDepotTier,
            substationBuildTier: curSubstationTier,
            onPlaceStandaloneStation: placeFn,
            onPlaceDepot: placeDepotFn,
            onPlaceSubstation: placeSubFn,
            onEraseSegment: eraseSegFn,
            onSelect: selectFn,
          } = latestRef.current;

          if (curMode === 'build-station') {
            const nearby = findStationNear25dPoint(mlMap, ev.point, 18);
            if (nearby) {
              selectFn({ kind: 'station', stationId: nearby.id });
            } else {
              placeFn(geo);
            }
            return;
          }

          if (curMode === 'build-depot') {
            const mapWater = detectMapWaterAlongCurve([geo]);
            placeDepotFn(geo, curDepotTier, mapWater);
            return;
          }

          if (curMode === 'build-substation') {
            const mapWater = detectMapWaterAlongCurve([geo]);
            placeSubFn?.(geo, curSubstationTier, mapWater);
            return;
          }

          if (curMode === 'draw-line') {
            const brush = brushRef.current;
            if (brush.anchorId) {
              if (brush.waypoints.length < 8) {
                brush.waypoints = [...brush.waypoints, roundGeoPoint(geo)];
                brush.lastCursorLatLng = L.latLng(geo.lat, geo.lng);
                render25dBrushPreview(brush.anchorId, geo);
              } else {
                latestRef.current.onToolFeedback?.('单区间最多添加 8 个自由弯点');
              }
            } else {
              resetBrushState();
            }
            return;
          }

          if (curMode === 'select' || curMode === 'erase') {
            const segHit = hitTest25dSegment(mlMap, ev.point, 12);
            if (segHit) {
              if (curMode === 'erase') {
                eraseSegFn(
                  segHit.lineId,
                  segHit.sectionIndex,
                  segHit.segmentIndex
                );
              } else {
                selectFn({
                  kind: 'segment',
                  lineId: segHit.lineId,
                  fromId: segHit.fromId,
                  toId: segHit.toId,
                  sectionIndex: segHit.sectionIndex,
                  segmentIndex: segHit.segmentIndex,
                });
              }
              return;
            }
            const depotHit = hitTest25dDepotLead(mlMap, ev.point, 11);
            if (depotHit) {
              selectFn({ kind: 'depot', depotId: depotHit });
              return;
            }
          }

          selectFn(null);
        });

        mlMap.on('dblclick', (ev) => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          ev.preventDefault();
          if (latestRef.current.toolMode !== 'select') return;

          // 选取与拖拽模式下仅支持双击选中既有站点，不再自动新建或插站
          const nearby = findStationNear25dPoint(mlMap, ev.point, 18);
          if (nearby) {
            latestRef.current.onSelect({
              kind: 'station',
              stationId: nearby.id,
            });
          }
        });

        mlMap.on('contextmenu', (ev) => {
          if (latestRef.current.cameraDimension !== '2.5d') return;
          ev.originalEvent.preventDefault();
          const startPt = rightDragStartRef.current;
          rightDragStartRef.current = null;
          if (startPt) {
            const dist = Math.hypot(
              ev.originalEvent.clientX - startPt.x,
              ev.originalEvent.clientY - startPt.y
            );
            if (dist >= 5) {
              // 右键拖曳已用于旋转 2.5D 视角与俯仰角，不触发撤销或拆线
              return;
            }
          }

          if (latestRef.current.toolMode === 'draw-line') {
            const brush = brushRef.current;
            if (brush.anchorId && brush.waypoints.length > 0) {
              brush.waypoints = brush.waypoints.slice(0, -1);
              const fallbackGeo: GeoPoint = brush.lastCursorLatLng
                ? {
                    lat: brush.lastCursorLatLng.lat,
                    lng: brush.lastCursorLatLng.lng,
                  }
                : { lat: ev.lngLat.lat, lng: ev.lngLat.lng };
              render25dBrushPreview(brush.anchorId, fallbackGeo);
            } else {
              resetBrushState();
            }
            return;
          }

          const segHit = hitTest25dSegment(mlMap, ev.point, 12);
          if (segHit) {
            latestRef.current.onEraseSegment(
              segHit.lineId,
              segHit.sectionIndex,
              segHit.segmentIndex
            );
          }
        });

        mlMap.on('error', (ev: unknown) => {
          if (vectorLoaded || cancelled) return;
          preLoadErrors += 1;
          const errMsg =
            ev &&
            typeof ev === 'object' &&
            'error' in ev &&
            ev.error instanceof Error
              ? ev.error.message.toLowerCase()
              : '';
          if (
            errMsg.includes('webgl') ||
            errMsg.includes('worker') ||
            errMsg.includes('style') ||
            preLoadErrors >= 5
          ) {
            if (tileUrl) {
              triggerRasterFallback();
            }
          }
        });

        mlMapRef.current = mlMap;
        latestRef.current.onAttachVectorMap?.(mlMap);
        if (tileUrl) {
          mapRef.current.getContainer().classList.add('metroforge-vector-host');
          mapRef.current.attributionControl?.addAttribution(
            basemapMeta.attribution
          );
        }
        latestRef.current.onAttachVectorCanvas?.(() =>
          mlMapRef.current ? mlMapRef.current.getCanvas() : null
        );
        mlMap.resize();
        syncVectorCamera(mapRef.current);
      } catch {
        if (tileUrl) {
          triggerRasterFallback();
        }
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      window.clearTimeout(enrichTimer);
      clearAll25dMarkers();
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      mlLoadedRef.current = false;
      buildingSourceRef.current = null;
      map.getContainer().classList.remove('metroforge-vector-host');
      map.attributionControl?.removeAttribution(basemapMeta.attribution);
      latestRef.current.onAttachVectorMap?.(null);
      latestRef.current.onAttachVectorCanvas?.(null);
    };
  }, [
    basemapMeta,
    clearAll25dMarkers,
    detectMapWaterAlongCurve,
    findStationNear25dPoint,
    hitTest25dDepotLead,
    hitTest25dSegment,
    render25dBrushPreview,
    resetBrushState,
    runBuildingHeightEnrichment,
    setMlInteractionHandlers,
    sync25dAllVectorLayers,
    syncVectorCamera,
    updateScaleForMlMap,
  ]);

  // 即時套用視覺風格至開源地圖向量圖層（道路/水系/公園/建物變色；地鐵路網維持原色）
  useEffect(() => {
    const mlMap = mlMapRef.current;
    if (!mlMap || !mlLoadedRef.current) return;
    applyOsmThemeToMapLibre(mlMap, themeId);
  }, [themeId]);

  // 同步经纬辅助网格开关（2D + 2.5D）
  useEffect(() => {
    if (mapRef.current) {
      updateScaleAndGraticule(mapRef.current);
    }
    if (
      cameraDimension === '2.5d' &&
      mlMapRef.current &&
      mlLoadedRef.current
    ) {
      sync25dDistrictsAndGraticule(
        mlMapRef.current,
        cityPreset,
        customCity,
        layerVisibility
      );
    }
  }, [
    cameraDimension,
    cityPreset,
    customCity,
    layerVisibility,
    updateScaleAndGraticule,
  ]);

  // 同步预留行政分区边界容器
  useEffect(() => {
    const group = districtsLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!layerVisibility.districts) return;

    const overlays = [buildCityScopeOverlay(cityPreset, customCity)];
    for (const district of overlays) {
      const latLngs = district.coordinates.map((pt) => toDisplay(pt));
      L.polygon(latLngs, {
        pane: 'metro-districts-pane',
        color: '#94a3b8',
        weight: 1.5,
        dashArray: '8 6',
        opacity: 0.75,
        fill: false,
        interactive: false,
      }).addTo(group);
    }
  }, [cityPreset, customCity, layerVisibility.districts, toDisplay]);

  // 切换工具模式或当前线路时清理未完成的画笔状态并刷新光标
  useEffect(() => {
    resetBrushState();
    const map = mapRef.current;
    const targets: HTMLElement[] = [];
    if (map) targets.push(map.getContainer());
    if (mlMapRef.current) targets.push(mlMapRef.current.getCanvas());

    for (const container of targets) {
      container.classList.remove('cursor-crosshair', 'cursor-cell');
      if (
        toolMode === 'build-station' ||
        toolMode === 'build-depot' ||
        toolMode === 'build-substation' ||
        toolMode === 'draw-line'
      ) {
        container.classList.add('cursor-crosshair');
      } else if (toolMode === 'erase') {
        container.classList.add('cursor-cell');
      }
    }
  }, [toolMode, activeLineId, resetBrushState]);

  const hasTimedConstruction = useMemo(
    () =>
      lines.some((l) =>
        Object.values(l.segmentMeta).some(
          (m) =>
            m.status === 'under-construction' &&
            typeof m.constructionDurationMinutes === 'number'
        )
      ),
    [lines]
  );
  const constructionBadgeTick = hasTimedConstruction
    ? Math.floor(displayTotalMinute / 3)
    : 0;

  // 同步轨道线路线段图层
  useEffect(() => {
    renderLinesLayer();
  }, [
    lines,
    stations,
    depots,
    substations,
    powerGridReport,
    activeLineId,
    selection,
    toolMode,
    mapViewMode,
    odEvaluation,
    activeFaults,
    hideUiForScreenshot,
    trackRenderMode,
    zoomLevel,
    constructionBadgeTick,
    renderLinesLayer,
  ]);

  // 渲染 TOD 沿線繁榮光環（可透過「底圖與圖層」開關控制）
  useEffect(() => {
    const todGroup = todLayerRef.current;
    if (!todGroup) return;
    todGroup.clearLayers();

    if (
      !layerVisibility.todGlow ||
      mapViewMode === 'od-flow' ||
      realism?.todGrowthEnabled === false
    ) {
      return;
    }

    const opLinesByStation = computeOperationalLineIdsByStation(lines, stations);
    for (const station of Object.values(stations)) {
      const opCount = opLinesByStation[station.id]?.size ?? 0;
      if (opCount <= 0) continue;
      const todInfo = getStationTodMultiplier(station, true, opCount);
      const center = toDisplay(station.position);

      L.circle(center, {
        pane: 'metro-tod-pane',
        radius: todInfo.spec.haloRadiusMeters,
        stroke: false,
        fillColor: todInfo.spec.haloColor,
        fillOpacity: todInfo.spec.haloOpacity * 0.52,
        interactive: false,
      }).addTo(todGroup);

      L.circle(center, {
        pane: 'metro-tod-pane',
        radius: todInfo.spec.haloRadiusMeters * 0.48,
        stroke: false,
        fillColor: todInfo.spec.haloColor,
        fillOpacity: todInfo.spec.haloOpacity,
        interactive: false,
      }).addTo(todGroup);
    }
  }, [
    layerVisibility.todGlow,
    lines,
    mapViewMode,
    realism?.todGrowthEnabled,
    stations,
    toDisplay,
  ]);

  // 渲染單站 OD 客流去向弧線（點選任意車站即在底圖以柔和半透明弧線顯示主要目的地分佈，並標記追蹤中的個別乘客）
  useEffect(() => {
    const odGroup = odLayerRef.current;
    if (!odGroup) return;
    odGroup.clearLayers();

    if (hideUiForScreenshot) {
      return;
    }

    if (selection?.kind === 'station') {
      const focusStation = stations[selection.stationId];
      const pairs = odEvaluation.topOdPairsByStation[selection.stationId] ?? [];
      if (focusStation && pairs.length > 0) {
        const isOdViewMode = mapViewMode === 'od-flow';
        const sortedOutbound = [...pairs]
          .map((p) => ({
            pair: p,
            trips:
              p.outboundTrips > 0
                ? p.outboundTrips
                : Math.round(p.totalTrips * 0.5),
          }))
          .filter((item) => item.trips > 0 && Boolean(stations[item.pair.partnerStationId]))
          .sort((a, b) => b.trips - a.trips);

        const displayItems = isOdViewMode
          ? sortedOutbound.slice(0, 10)
          : sortedOutbound.slice(0, 5);

        const totalPool = Math.max(
          odEvaluation.stations[selection.stationId]?.dailyBoardings ?? 0,
          sortedOutbound.reduce((sum, item) => sum + item.trips, 0),
          1
        );
        const maxTrips = Math.max(1, ...displayItems.map((d) => d.trips));

        displayItems.forEach(({ pair, trips }, idx) => {
          const partner = stations[pair.partnerStationId];
          if (!partner) return;

          const ratio = trips / maxTrips;
          const pct = Math.min(99.9, Math.max(0.1, (trips / totalPool) * 100));
          const arcWeight = isOdViewMode ? 2.2 + ratio * 5.2 : 1.8 + ratio * 4.2;
          const arcColor =
            ratio >= 0.65 ? '#4338ca' : ratio >= 0.3 ? '#4f46e5' : '#6366f1';
          const arcOpacity = isOdViewMode
            ? 0.48 + ratio * 0.42
            : 0.28 + ratio * 0.36;
          const bendSide = idx % 2 === 0 ? 'left' : 'right';
          const bendOffset = 0.14 + (idx % 3) * 0.04;
          const ctrl = createOffsetBendPoint(
            focusStation.position,
            partner.position,
            bendSide,
            bendOffset
          );
          const curvePts = sampleSegmentCurve(
            focusStation.position,
            partner.position,
            [ctrl],
            28
          );
          const latLngs = curvePts.map((pt) => toDisplay(pt));

          L.polyline(latLngs, {
            pane: 'metro-od-pane',
            color: '#ffffff',
            weight: arcWeight + 2.4,
            opacity: isOdViewMode ? 0.7 : 0.45,
            lineCap: 'round',
            interactive: false,
          }).addTo(odGroup);

          L.polyline(latLngs, {
            pane: 'metro-od-pane',
            color: arcColor,
            weight: arcWeight,
            opacity: arcOpacity,
            lineCap: 'round',
            interactive: false,
          }).addTo(odGroup);

          L.circleMarker(toDisplay(partner.position), {
            pane: 'metro-od-pane',
            radius: 4.5 + ratio * 4,
            color: '#ffffff',
            weight: 1.8,
            fillColor: arcColor,
            fillOpacity: isOdViewMode ? 0.9 : 0.72,
            interactive: false,
          }).addTo(odGroup);

          if (idx < 5) {
            const midGeo =
              curvePts[Math.floor(curvePts.length / 2)] ?? partner.position;
            const badgeText = isOdViewMode
              ? `${escapeHtml(partner.name)} · ${trips.toLocaleString('zh-CN')}人`
              : `${escapeHtml(partner.name)} ${pct.toFixed(0)}%`;
            const badgeIcon = L.divIcon({
              className: 'metro-od-flow-badge',
              iconSize: [120, 20],
              iconAnchor: [60, 10],
              html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:4px;background:rgba(255,255,255,0.92);border:1px solid rgba(79,70,229,0.38);box-shadow:0 1px 2px rgba(15,23,42,0.12);font-size:10px;font-weight:600;color:#312e81;white-space:nowrap;pointer-events:none;">${badgeText}</div>`,
            });
            L.marker(toDisplay(midGeo), {
              pane: 'metro-od-pane',
              icon: badgeIcon,
              interactive: false,
            }).addTo(odGroup);
          }
        });
      }
    }

    // 若有正在追蹤的個別乘客，於地圖標記其即時所在位置與目的連線
    if (trackedPassenger && trackedPassengerState) {
      const destSt = stations[trackedPassenger.destinationId];
      if (destSt) {
        L.circleMarker(toDisplay(destSt.position), {
          pane: 'metro-od-pane',
          radius: 10,
          color: '#059669',
          weight: 2,
          dashArray: '4 3',
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(odGroup);
      }

      const pos = trackedPassengerState.currentPosition;
      if (pos.lat !== 0 || pos.lng !== 0) {
        const paxBadge = L.divIcon({
          className: 'metro-tracked-pax-pin',
          iconSize: [148, 34],
          iconAnchor: [74, 30],
          html: `<div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;">
            <div style="padding:1px 6px;border-radius:4px;background:#0f172a;color:#ffffff;border:1.5px solid #38bdf8;box-shadow:0 2px 6px rgba(15,23,42,0.28);font-size:10px;font-weight:600;white-space:nowrap;">
              ${escapeHtml(trackedPassenger.personaLabel)} · ${escapeHtml(
            trackedPassengerState.status
          )}
            </div>
            <div style="width:9px;height:9px;margin-top:2px;border-radius:9999px;background:#0284c7;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.35);"></div>
          </div>`,
        });
        L.marker(toDisplay(pos), {
          pane: 'metro-handles-pane',
          icon: paxBadge,
          interactive: false,
          zIndexOffset: 320,
        }).addTo(odGroup);
      }
    }
  }, [
    hideUiForScreenshot,
    mapViewMode,
    odEvaluation.stations,
    odEvaluation.topOdPairsByStation,
    selection,
    stations,
    toDisplay,
    trackedPassenger,
    trackedPassengerState,
  ]);

  // 选中区间时渲染可拖拽弯曲控制点（● 拖动/右键删除）与新增弯点（+ 拖动或点击弯曲）
  useEffect(() => {
    const handlesGroup = handlesLayerRef.current;
    if (!handlesGroup) return;
    handlesGroup.clearLayers();
    draggingWaypointRef.current = null;

    if (hideUiForScreenshot || selection?.kind !== 'segment' || toolMode !== 'select') {
      return;
    }

    const line = lines.find((l) => l.id === selection.lineId);
    if (!line) return;
    const sec = getLineSections(line)[selection.sectionIndex] ?? [];
    const fromId = sec[selection.segmentIndex];
    const toId = sec[selection.segmentIndex + 1];
    const fromSt = fromId ? stations[fromId] : undefined;
    const toSt = toId ? stations[toId] : undefined;
    if (!fromSt || !toSt) return;

    const segMeta = resolveOrientedSegmentMeta(line.segmentMeta, fromId, toId);
    const waypoints = segMeta.waypoints ? [...segMeta.waypoints] : [];

    // 1. 已有弯曲控制点
    waypoints.forEach((wp, wpIdx) => {
      const icon = L.divIcon({
        className: 'metro-curve-handle-icon',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
        html: `<div title="拖拽调整弯道 · 右键删除弯点" style="width:14px;height:14px;border-radius:9999px;background:#ffffff;border:3px solid #0284c7;box-shadow:0 1px 4px rgba(15,23,42,0.32);cursor:grab;"></div>`,
      });

      const handle = L.marker(toDisplay(wp), {
        pane: 'metro-handles-pane',
        icon,
        draggable: true,
        zIndexOffset: 650,
      });

      handle.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
      });

      handle.on('contextmenu', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        L.DomEvent.preventDefault(e.originalEvent);
        const remaining = waypoints.filter((_, i) => i !== wpIdx);
        latestRef.current.onUpdateSegmentMeta(line.id, fromId, toId, {
          waypoints: remaining.length > 0 ? remaining : undefined,
        });
      });

      handle.on('dragstart', () => {
        const nextWps = [...waypoints];
        nextWps[wpIdx] = roundGeoPoint(
          latestRef.current.fromDisplay(handle.getLatLng())
        );
        draggingWaypointRef.current = {
          lineId: line.id,
          fromId,
          toId,
          waypoints: nextWps,
        };
      });

      handle.on('drag', () => {
        const nextWps = [...waypoints];
        nextWps[wpIdx] = roundGeoPoint(
          latestRef.current.fromDisplay(handle.getLatLng())
        );
        draggingWaypointRef.current = {
          lineId: line.id,
          fromId,
          toId,
          waypoints: nextWps,
        };
        renderLinesLayer();
      });

      handle.on('dragend', () => {
        const nextWps = [...waypoints];
        nextWps[wpIdx] = roundGeoPoint(
          latestRef.current.fromDisplay(handle.getLatLng())
        );
        draggingWaypointRef.current = null;
        latestRef.current.onUpdateSegmentMeta(line.id, fromId, toId, {
          waypoints: nextWps,
        });
      });

      handle.addTo(handlesGroup);
    });

    // 2. 每段跨度上的 + 新增弯点手柄（最多支持 8 个控制点）
    if (waypoints.length < 8) {
      for (let spanIdx = 0; spanIdx <= waypoints.length; spanIdx += 1) {
        const midPt = computeCurveSpanMidpoint(
          fromSt.position,
          toSt.position,
          waypoints,
          spanIdx
        );

        const plusIcon = L.divIcon({
          className: 'metro-curve-add-icon',
          iconSize: [16, 16],
          iconAnchor: [8, 8],
          html: `<div title="拖拽拉出弯道（或点击微弯）" style="width:16px;height:16px;border-radius:9999px;background:rgba(255,255,255,0.92);border:1.5px dashed #0284c7;color:#0284c7;font-size:12px;line-height:13px;font-weight:700;text-align:center;box-shadow:0 1px 3px rgba(15,23,42,0.18);cursor:grab;">+</div>`,
        });

        const addHandle = L.marker(toDisplay(midPt), {
          pane: 'metro-handles-pane',
          icon: plusIcon,
          draggable: true,
          zIndexOffset: 620,
        });

        addHandle.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          const nextWps = [...waypoints];
          if (nextWps.length === 0) {
            nextWps.push(
              createOffsetBendPoint(fromSt.position, toSt.position, 'left', 0.14)
            );
          } else {
            nextWps.splice(spanIdx, 0, roundGeoPoint(midPt));
          }
          latestRef.current.onUpdateSegmentMeta(line.id, fromId, toId, {
            waypoints: nextWps,
          });
        });

        addHandle.on('dragstart', () => {
          const nextWps = [...waypoints];
          nextWps.splice(
            spanIdx,
            0,
            roundGeoPoint(latestRef.current.fromDisplay(addHandle.getLatLng()))
          );
          draggingWaypointRef.current = {
            lineId: line.id,
            fromId,
            toId,
            waypoints: nextWps,
          };
        });

        addHandle.on('drag', () => {
          const nextWps = [...waypoints];
          nextWps.splice(
            spanIdx,
            0,
            roundGeoPoint(latestRef.current.fromDisplay(addHandle.getLatLng()))
          );
          draggingWaypointRef.current = {
            lineId: line.id,
            fromId,
            toId,
            waypoints: nextWps,
          };
          renderLinesLayer();
        });

        addHandle.on('dragend', () => {
          const nextWps = [...waypoints];
          nextWps.splice(
            spanIdx,
            0,
            roundGeoPoint(latestRef.current.fromDisplay(addHandle.getLatLng()))
          );
          draggingWaypointRef.current = null;
          latestRef.current.onUpdateSegmentMeta(line.id, fromId, toId, {
            waypoints: nextWps,
          });
        });

        addHandle.addTo(handlesGroup);
      }
    }
  }, [selection, lines, stations, hideUiForScreenshot, toolMode, toDisplay, renderLinesLayer]);

  // 同步向量小列车位置与朝向（支持 60fps 平滑行进与停站提示，兼容 2D / 2.5D）
  const syncTrainsLayer = useCallback(() => {
    const trainsGroup = trainsLayerRef.current;
    const {
      lines: curLines,
      stations: curStations,
      depots: curDepots,
      substations: curSubstations,
      realism: curRealism,
      activeFaults: curFaults,
      selection: curSelection,
      cameraDimension: curDim,
      trackRenderMode: curTrackRenderMode,
      zoomLevel: curZoomLevel,
      hideUiForScreenshot: curHideUi,
      hideTrains: curHideTrains,
      toDisplay: convertDisplay,
    } = latestRef.current;

    if (curHideTrains) {
      if (trainsGroup && trainMarkerByIdRef.current.size > 0) {
        trainsGroup.clearLayers();
        trainMarkerByIdRef.current.clear();
      }
      if (mlTrainMarkersRef.current.size > 0) {
        for (const e of mlTrainMarkersRef.current.values()) e.marker.remove();
        mlTrainMarkersRef.current.clear();
      }
      return;
    }

    const samples = sampleTrainsOnNetwork(
      curLines,
      curStations,
      simMinutesRef.current ?? 440,
      curDepots,
      curRealism?.peakTideFlow !== false,
      curFaults,
      curSubstations,
      curRealism
    );

    const isSchematicTrains = curTrackRenderMode === 'schematic';
    const trainActiveZoom =
      curDim === '2.5d' && mlMapRef.current && mlLoadedRef.current
        ? Math.max(10, Math.min(18, mlMapRef.current.getZoom() + 1))
        : mapRef.current?.getZoom() ?? curZoomLevel;

    if (isSchematicTrains) {
      const refLat =
        curDim === '2.5d' && mlMapRef.current
          ? mlMapRef.current.getCenter().lat
          : mapRef.current?.getCenter().lat ??
            CITY_PRESETS[latestRef.current.cityPreset].center.lat;
      const liveHalfGauge = computeHalfGaugeMeters(refLat, trainActiveZoom);
      const cache = schematicCacheRef.current;
      if (
        cache.lines !== curLines ||
        cache.stations !== curStations ||
        Math.abs(cache.halfGaugeMeters - liveHalfGauge) > 0.25
      ) {
        const list = buildNetworkTrackSchematics({
          lines: curLines,
          stations: curStations,
          halfGaugeMeters: liveHalfGauge,
          getStationPos: (st) => st.position,
        });
        const byLine = new Map<string, SectionTrackSchematic[]>();
        for (const sc of list) {
          const arr = byLine.get(sc.lineId);
          if (arr) arr.push(sc);
          else byLine.set(sc.lineId, [sc]);
        }
        cache.lines = curLines;
        cache.stations = curStations;
        cache.halfGaugeMeters = liveHalfGauge;
        cache.byLine = byLine;
      }
    }

    const resolveTrainRenderPose = (
      sample: (typeof samples)[number]
    ): { position: GeoPoint; bearingDeg: number } => {
      if (!isSchematicTrains) {
        return { position: sample.position, bearingDeg: sample.bearingDeg };
      }
      const snapped = sampleTrainOnSchematics(
        schematicCacheRef.current.byLine,
        sample.lineId,
        sample.fromId,
        sample.toId,
        sample.legProgress,
        (sample.serviceRole ?? 'normal') === 'express'
      );
      return snapped ?? { position: sample.position, bearingDeg: sample.bearingDeg };
    };

    const selectedTrainId =
      curSelection?.kind === 'train' ? curSelection.trainId : null;

    if (curDim === '2.5d') {
      if (trainsGroup && trainMarkerByIdRef.current.size > 0) {
        trainsGroup.clearLayers();
        trainMarkerByIdRef.current.clear();
      }
      const mlMap = mlMapRef.current;
      const mlTrains = mlTrainMarkersRef.current;
      if (!mlMap || !mlLoadedRef.current || curHideUi) {
        for (const e of mlTrains.values()) e.marker.remove();
        mlTrains.clear();
        return;
      }

      const activeIds = new Set(samples.map((s) => s.trainId));
      for (const [tid, entry] of mlTrains.entries()) {
        if (!activeIds.has(tid)) {
          entry.marker.remove();
          mlTrains.delete(tid);
        }
      }

      for (const sample of samples) {
        const role = sample.serviceRole ?? 'normal';
        const isSelected = selectedTrainId === sample.trainId;
        const renderPose = resolveTrainRenderPose(sample);
        const renderPos = renderPose.position;
        const screenBearing = compute25dTrainScreenBearing(
          mlMap,
          renderPos,
          renderPose.bearingDeg
        );
        const existing = mlTrains.get(sample.trainId);
        if (!existing) {
          const el = document.createElement('div');
          el.classList.add('mf-ml-train-marker');
          el.innerHTML = buildTrainIconHtml(
            sample.color,
            screenBearing,
            sample.isDwelling,
            role,
            isSelected
          );
          el.style.zIndex = isSelected ? '29' : role === 'express' ? '26' : '24';
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (latestRef.current.toolMode === 'erase') return;
            latestRef.current.onSelect({
              kind: 'train',
              trainId: sample.trainId,
              lineId: sample.lineId,
            });
          });
          const marker = new MapLibreMarker({ element: el, anchor: 'center' })
            .setLngLat([renderPos.lng, renderPos.lat])
            .addTo(mlMap);
          mlTrains.set(sample.trainId, {
            marker,
            color: sample.color,
            isDwelling: sample.isDwelling,
            serviceRole: role,
            isSelected,
          });
        } else {
          existing.marker.setLngLat([renderPos.lng, renderPos.lat]);
          if (
            existing.color !== sample.color ||
            existing.isDwelling !== sample.isDwelling ||
            existing.serviceRole !== role ||
            existing.isSelected !== isSelected
          ) {
            const el = existing.marker.getElement();
            el.innerHTML = buildTrainIconHtml(
              sample.color,
              screenBearing,
              sample.isDwelling,
              role,
              isSelected
            );
            el.style.zIndex = isSelected ? '29' : role === 'express' ? '26' : '24';
            existing.color = sample.color;
            existing.isDwelling = sample.isDwelling;
            existing.serviceRole = role;
            existing.isSelected = isSelected;
          } else {
            const rotEl = existing.marker
              .getElement()
              .querySelector<HTMLElement>('[data-train-rot]');
            if (rotEl) {
              rotEl.style.transform = `rotate(${screenBearing.toFixed(1)}deg)`;
            }
          }
        }
      }
    } else {
      if (mlTrainMarkersRef.current.size > 0) {
        for (const e of mlTrainMarkersRef.current.values()) e.marker.remove();
        mlTrainMarkersRef.current.clear();
      }

      if (trainsGroup) {

    const trainMap = trainMarkerByIdRef.current;
    const activeIds = new Set(samples.map((s) => s.trainId));

    for (const [tid, entry] of trainMap.entries()) {
      if (!activeIds.has(tid)) {
        trainsGroup.removeLayer(entry.marker);
        trainMap.delete(tid);
      }
    }

    for (const sample of samples) {
      const renderPose = resolveTrainRenderPose(sample);
      const displayLatLng = convertDisplay(renderPose.position);
      const role = sample.serviceRole ?? 'normal';
      const isSelected = selectedTrainId === sample.trainId;
      const existing = trainMap.get(sample.trainId);
      if (!existing) {
        const marker = L.marker(displayLatLng, {
          pane: 'metro-trains-pane',
          icon: buildTrainIcon(
            sample.color,
            renderPose.bearingDeg,
            sample.isDwelling,
            role,
            isSelected
          ),
          interactive: true,
          zIndexOffset: isSelected ? 290 : role === 'express' ? 255 : 240,
        });
        marker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          if (latestRef.current.toolMode === 'erase') return;
          latestRef.current.onSelect({
            kind: 'train',
            trainId: sample.trainId,
            lineId: sample.lineId,
          });
        });
        marker.addTo(trainsGroup);
        trainMap.set(sample.trainId, {
          marker,
          color: sample.color,
          isDwelling: sample.isDwelling,
          serviceRole: role,
          isSelected,
        });
      } else {
        existing.marker.setLatLng(displayLatLng);
        if (
          existing.color !== sample.color ||
          existing.isDwelling !== sample.isDwelling ||
          existing.serviceRole !== role ||
          existing.isSelected !== isSelected
        ) {
          existing.marker.setIcon(
            buildTrainIcon(
              sample.color,
              renderPose.bearingDeg,
              sample.isDwelling,
              role,
              isSelected
            )
          );
          existing.marker.setZIndexOffset(
            isSelected ? 290 : role === 'express' ? 255 : 240
          );
          existing.color = sample.color;
          existing.isDwelling = sample.isDwelling;
          existing.serviceRole = role;
          existing.isSelected = isSelected;
        } else {
          const rotEl = existing.marker
            .getElement()
            ?.querySelector<HTMLElement>('[data-train-rot]');
          if (rotEl) {
            rotEl.style.transform = `rotate(${renderPose.bearingDeg.toFixed(1)}deg)`;
          }
        }
      }
      }
    }
    }
    const activeContainer =
      curDim === '2.5d' ? mlContainerRef.current : mapRef.current?.getContainer();
    const activeTier = activeContainer?.dataset.mfZoomTier;
    if (activeTier === 'far' || activeTier === 'mid') {
      scheduleStationLabelLayout();
    }
    const targetFollowId = latestRef.current.followingTrainId;
    const followState = followCameraRef.current;
    if (!targetFollowId) {
      followState.activeTrainId = null;
      followState.missingFrames = 0;
      followState.isProgrammaticMove = false;
      followState.introUntilMs = 0;
      return;
    }

    const followedSample = samples.find((s) => s.trainId === targetFollowId);
    if (!followedSample) {
      followState.missingFrames += 1;
      if (followState.missingFrames >= 6) {
        followState.activeTrainId = null;
        followState.missingFrames = 0;
        latestRef.current.onCancelFollowTrain?.('missing');
      }
      return;
    }

    followState.missingFrames = 0;
    const followedPose = resolveTrainRenderPose(followedSample);
    const followedRenderPos = followedPose.position;
    const nowMs = performance.now();
    const isFreshLock =
      followState.activeTrainId !== targetFollowId ||
      followState.lastDimension !== curDim;
    const targetCompassBearing = latestRef.current.followBearingEnabled
      ? followedPose.bearingDeg + 90
      : 0;

    if (curDim === '2.5d') {
      const mlMap = mlMapRef.current;
      if (!mlMap || !mlLoadedRef.current) return;

      if (isFreshLock) {
        const curCenter = mlMap.getCenter();
        const curBearing = mlMap.getBearing();
        const desiredZoom = Math.min(16.0, Math.max(mlMap.getZoom(), 15.1));
        const desiredPitch = Math.max(50, Math.min(58, mlMap.getPitch() < 38 ? 54 : mlMap.getPitch()));
        followState.activeTrainId = targetFollowId;
        followState.lastDimension = curDim;
        followState.smoothedLat = followedRenderPos.lat;
        followState.smoothedLng = followedRenderPos.lng;
        followState.smoothedBearing = targetCompassBearing;
        followState.lastFrameMs = nowMs;
        followState.introUntilMs = nowMs + 680;
        followState.isProgrammaticMove = true;
        mlMap.easeTo({
          center: [followedRenderPos.lng, followedRenderPos.lat],
          zoom: desiredZoom,
          pitch: desiredPitch,
          bearing:
            curBearing + ((targetCompassBearing - curBearing + 540) % 360) - 180,
          duration: 620,
          easing: (t) => 1 - Math.pow(1 - t, 3),
        });
        // 记录目标起始值，避免过渡结束后产生跳跃
        if (Math.hypot(curCenter.lat - followedRenderPos.lat, curCenter.lng - followedRenderPos.lng) > 0.08) {
          followState.introUntilMs = nowMs + 720;
        }
        return;
      }

      if (nowMs < followState.introUntilMs) {
        followState.smoothedLat = followedRenderPos.lat;
        followState.smoothedLng = followedRenderPos.lng;
        followState.smoothedBearing = targetCompassBearing;
        followState.lastFrameMs = nowMs;
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0.008, (nowMs - followState.lastFrameMs) / 1000));
      followState.lastFrameMs = nowMs;
      const posAlpha = 1 - Math.exp(-dtSec * 6.5);
      const bearingAlpha = 1 - Math.exp(-dtSec * 3.8);

      followState.smoothedLat += (followedRenderPos.lat - followState.smoothedLat) * posAlpha;
      followState.smoothedLng += (followedRenderPos.lng - followState.smoothedLng) * posAlpha;
      const angleDelta =
        ((targetCompassBearing - followState.smoothedBearing + 540) % 360) - 180;
      followState.smoothedBearing += angleDelta * bearingAlpha;

      followState.isProgrammaticMove = true;
      mlMap.jumpTo({
        center: [followState.smoothedLng, followState.smoothedLat],
        bearing: followState.smoothedBearing,
      });
      followState.isProgrammaticMove = false;
      return;
    }

    // 2D Leaflet 平滑鏡頭跟隨
    const map = mapRef.current;
    if (!map) return;
    const targetLatLng = L.latLng(convertDisplay(followedRenderPos));
    if (isFreshLock) {
      const targetZoom = Math.max(map.getZoom(), 14);
      followState.activeTrainId = targetFollowId;
      followState.lastDimension = curDim;
      followState.smoothedLat = targetLatLng.lat;
      followState.smoothedLng = targetLatLng.lng;
      followState.smoothedBearing = 0;
      followState.lastFrameMs = nowMs;
      followState.introUntilMs = nowMs + 520;
      followState.isProgrammaticMove = true;
      map.flyTo(targetLatLng, targetZoom, {
        animate: true,
        duration: 0.48,
      });
      window.setTimeout(() => {
        if (followCameraRef.current.activeTrainId === targetFollowId) {
          followCameraRef.current.isProgrammaticMove = false;
        }
      }, 540);
      return;
    }

    if (nowMs < followState.introUntilMs) {
      followState.smoothedLat = targetLatLng.lat;
      followState.smoothedLng = targetLatLng.lng;
      followState.lastFrameMs = nowMs;
      return;
    }

    const dtSec = Math.min(0.1, Math.max(0.008, (nowMs - followState.lastFrameMs) / 1000));
    followState.lastFrameMs = nowMs;
    const posAlpha = 1 - Math.exp(-dtSec * 6.5);
    followState.smoothedLat += (targetLatLng.lat - followState.smoothedLat) * posAlpha;
    followState.smoothedLng += (targetLatLng.lng - followState.smoothedLng) * posAlpha;

    followState.isProgrammaticMove = true;
    map.setView([followState.smoothedLat, followState.smoothedLng], map.getZoom(), {
      animate: false,
    });
    followState.isProgrammaticMove = false;
  }, [simMinutesRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const trainsPane = map.getPane('metro-trains-pane');
    if (trainsPane) {
      trainsPane.style.display = hideUiForScreenshot ? 'none' : '';
    }
    const handlesPane = map.getPane('metro-handles-pane');
    if (handlesPane) {
      handlesPane.style.display = hideUiForScreenshot ? 'none' : '';
    }
    const previewPane = map.getPane('metro-preview-pane');
    if (previewPane) {
      previewPane.style.display = hideUiForScreenshot ? 'none' : '';
    }
    const attrEl = map
      .getContainer()
      .querySelector<HTMLElement>('.leaflet-control-attribution');
    if (attrEl) {
      attrEl.style.display =
        hideUiForScreenshot || basemapId === 'offline-blueprint' ? 'none' : '';
    }
  }, [basemapId, hideUiForScreenshot]);

  useEffect(() => {
    syncTrainsLayer();
    if (hideTrains || (simSpeed === 0 && !followingTrainId)) return;

    let rafId = 0;
    const loop = () => {
      syncTrainsLayer();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    simSpeed,
    hideTrains,
    followingTrainId,
    followBearingEnabled,
    cameraDimension,
    lines,
    stations,
    depots,
    substations,
    basemapId,
    selection,
    syncTrainsLayer,
  ]);

  // 建造順序回放覆蓋層（單一連續細實線，無分段、無虛線、無光暈、無筆刷點）
  const renderReplayLayer = useCallback(() => {
    const curOverlay = latestRef.current.replayOverlay;
    const isReplayActive = Boolean(curOverlay?.active);
    const leafletEl = mapRef.current?.getContainer();
    if (leafletEl) {
      if (isReplayActive) {
        leafletEl.dataset.mfReplay = 'true';
      } else {
        delete leafletEl.dataset.mfReplay;
      }
    }
    const mlEl = mlContainerRef.current;
    if (mlEl) {
      if (isReplayActive) {
        mlEl.dataset.mfReplay = 'true';
      } else {
        delete mlEl.dataset.mfReplay;
      }
    }

    const group = replayLayerRef.current;
    if (group) {
      group.clearLayers();
      if (curOverlay?.active && latestRef.current.cameraDimension !== '2.5d') {
        const liveZoom = mapRef.current?.getZoom() ?? latestRef.current.zoomLevel;
        const strokeWeight = computeReplayStrokeWidth(liveZoom);
        const convertDisplay = latestRef.current.toDisplay;

        if (curOverlay.showFutureGhost) {
          for (const gl of curOverlay.ghostLines) {
            if (gl.points.length >= 2) {
              L.polyline(
                gl.points.map((p) => convertDisplay(p)),
                {
                  pane: 'metro-replay-pane',
                  color: gl.color,
                  weight: strokeWeight,
                  opacity: 0.16,
                  lineCap: 'round',
                  lineJoin: 'round',
                  interactive: false,
                }
              ).addTo(group);
            }
          }
        }

        for (const cl of curOverlay.continuousLines) {
          if (cl.points.length >= 2) {
            L.polyline(
              cl.points.map((p) => convertDisplay(p)),
              {
                pane: 'metro-replay-pane',
                color: cl.color,
                weight: strokeWeight,
                opacity: 1,
                lineCap: 'round',
                lineJoin: 'round',
                interactive: false,
              }
            ).addTo(group);
          }
        }
      }
    }

    const mlMap = mlMapRef.current;
    if (mlMap && mlLoadedRef.current && latestRef.current.cameraDimension === '2.5d') {
      const liveMlZoom = Math.max(
        MIN_CITY_ZOOM,
        Math.min(MAX_CITY_ZOOM, mlMap.getZoom() + 1)
      );
      sync25dReplayLayer(mlMap, curOverlay, liveMlZoom);
    }
  }, []);

  useEffect(() => {
    renderReplayLayerRef.current = renderReplayLayer;
  }, [renderReplayLayer]);

  useEffect(() => {
    renderReplayLayer();
    if (cameraDimension === '2.5d') {
      sync25dAllEntitiesRef.current();
    } else {
      renderLinesLayer();
    }
  }, [replayOverlay, cameraDimension, toDisplay, renderReplayLayer, renderLinesLayer]);

  // 同步车站节点 Marker（持久化实例以保证拖拽丝滑不中断，并响应当前工具模式）
  useEffect(() => {
    const markersGroup = markersLayerRef.current;
    if (!markersGroup) return;

    const existingMap = markerByIdRef.current;
    const activeIds = new Set(Object.keys(stations));
    const canDragMarker = toolMode === 'select' || toolMode === 'build-station';
    const cursorCss =
      toolMode === 'draw-line'
        ? 'crosshair'
        : toolMode === 'erase'
        ? 'cell'
        : 'grab';

    // 移除已删除站点
    for (const [id, marker] of existingMap.entries()) {
      if (!activeIds.has(id)) {
        markersGroup.removeLayer(marker);
        existingMap.delete(id);
        markerHtmlSigRef.current.delete(id);
      }
    }

    // 新增或更新站点
    for (const station of Object.values(stations)) {
      const membership = stationLineMembership[station.id];
      const colors = membership?.colors ?? [];
      const isPlannedOnly = colors.length > 0 && !membership.anyOperational;
      const isSelected =
        selection?.kind === 'station' && selection.stationId === station.id;
      const waiting = stationWaiting[station.id];
      const brushRole =
        brushVisual.anchorId === station.id
          ? 'anchor'
          : brushVisual.snapTargetId === station.id
          ? 'target'
          : null;
      const htmlSig = buildStationMarkerHtml(
        station,
        colors,
        isPlannedOnly,
        isSelected,
        waiting,
        brushRole,
        cursorCss
      );
      const displayLatLng = toDisplay(station.position);

      let marker = existingMap.get(station.id);
      const isBusyDragging =
        draggingRef.current?.stationId === station.id ||
        pointerDownStationRef.current === station.id;

      if (!marker) {
        const icon = buildStationIcon(
          station,
          colors,
          isPlannedOnly,
          isSelected,
          waiting,
          brushRole,
          cursorCss
        );
        marker = L.marker(displayLatLng, {
          icon,
          draggable: canDragMarker,
          zIndexOffset: isSelected || brushRole ? 500 : 100,
        });

        const stId = station.id;
        let didDrag = false;

        marker.on('mousedown', (e: L.LeafletMouseEvent) => {
          didDrag = false;
          if (e.originalEvent.button !== 0) return;
          const curMode = latestRef.current.toolMode;
          if (curMode === 'select' || curMode === 'build-station') {
            pointerDownStationRef.current = stId;
            return;
          }
          if (curMode !== 'draw-line') return;
          L.DomEvent.stopPropagation(e);
          mapRef.current?.dragging.disable();
          const brush = brushRef.current;
          brush.isPointerDown = true;
          brush.downStationId = stId;
          brush.downClientPt = {
            x: e.originalEvent.clientX,
            y: e.originalEvent.clientY,
          };
          brush.dragMoved = false;
          brush.visitedInStroke = new Set([stId]);
          brush.lastFeedbackPair = null;
        });

        marker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          if (didDrag) {
            didDrag = false;
            return;
          }
          const curMode = latestRef.current.toolMode;
          if (curMode === 'erase') {
            latestRef.current.onDeleteStation(stId);
            return;
          }
          if (curMode === 'draw-line') {
            // 画笔连线由 mousedown/mouseup 统一处理，避免触发选中弹窗
            return;
          }
          latestRef.current.onSelect({ kind: 'station', stationId: stId });
        });

        marker.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          latestRef.current.onDeleteStation(stId);
        });

        marker.on('dragstart', () => {
          didDrag = true;
          pointerDownStationRef.current = stId;
          mapRef.current?.dragging.disable();
          marker!.setZIndexOffset(650);
          draggingRef.current = {
            stationId: stId,
            latLng: marker!.getLatLng(),
          };
        });

        marker.on('drag', () => {
          draggingRef.current = {
            stationId: stId,
            latLng: marker!.getLatLng(),
          };
          renderLinesLayer();
        });

        marker.on('dragend', () => {
          const finalLatLng = marker!.getLatLng();
          draggingRef.current = null;
          pointerDownStationRef.current = null;
          if (latestRef.current.cameraDimension !== '2.5d') {
            mapRef.current?.dragging.enable();
          }
          marker!.setZIndexOffset(500);
          latestRef.current.onMoveStation(
            stId,
            latestRef.current.fromDisplay(finalLatLng)
          );
        });

        marker.addTo(markersGroup);
        if (latestRef.current.replayOverlay?.active) {
          const inner = marker.getElement()?.firstElementChild as HTMLElement | null;
          inner?.classList.add('mf-replay-pop');
        }
        existingMap.set(station.id, marker);
        markerHtmlSigRef.current.set(station.id, htmlSig);
      } else if (!isBusyDragging) {
        if (markerHtmlSigRef.current.get(station.id) !== htmlSig) {
          const icon = buildStationIcon(
            station,
            colors,
            isPlannedOnly,
            isSelected,
            waiting,
            brushRole,
            cursorCss
          );
          marker.setIcon(icon);
          markerHtmlSigRef.current.set(station.id, htmlSig);
        }
        marker.setZIndexOffset(isSelected || brushRole ? 500 : 100);
        marker.setLatLng(displayLatLng);
      }

      if (!isBusyDragging) {
        const isEnabled = Boolean(marker.dragging?.enabled());
        if (canDragMarker && !isEnabled) {
          marker.dragging?.enable();
        } else if (!canDragMarker && isEnabled) {
          marker.dragging?.disable();
        }
      }
    }
    scheduleStationLabelLayout();
  }, [
    stations,
    stationLineMembership,
    selection,
    stationWaiting,
    toolMode,
    brushVisual,
    toDisplay,
    renderLinesLayer,
    scheduleStationLabelLayout,
  ]);

  // 同步车辆段 / 停车场 Marker（支持拖拽、橡皮擦删除、画笔拉线接驳正线）
  useEffect(() => {
    const depotsGroup = depotsLayerRef.current;
    if (!depotsGroup) return;

    const existingMap = depotMarkerByIdRef.current;
    const activeIds = new Set(Object.keys(depots));
    const canDragDepot = toolMode === 'select' || toolMode === 'build-depot';
    const cursorCss =
      toolMode === 'draw-line'
        ? 'crosshair'
        : toolMode === 'erase'
        ? 'cell'
        : 'grab';

    for (const [id, marker] of existingMap.entries()) {
      if (!activeIds.has(id)) {
        depotsGroup.removeLayer(marker);
        existingMap.delete(id);
      }
    }

    for (const depot of Object.values(depots)) {
      const isSelected =
        selection?.kind === 'depot' && selection.depotId === depot.id;
      const isBrushAnchor =
        brushVisual.anchorKind === 'depot' && brushVisual.anchorId === depot.id;
      const servedLine = depot.connectedLineId
        ? lines.find((l) => l.id === depot.connectedLineId)
        : undefined;
      const icon = buildDepotIcon(
        depot,
        isSelected,
        isBrushAnchor,
        cursorCss,
        servedLine?.color ?? null
      );
      const displayLatLng = toDisplay(depot.position);

      let marker = existingMap.get(depot.id);
      if (!marker) {
        marker = L.marker(displayLatLng, {
          icon,
          draggable: true,
          zIndexOffset: isSelected || isBrushAnchor ? 480 : 90,
        });

        const dpId = depot.id;
        marker.on('mousedown', (e: L.LeafletMouseEvent) => {
          if (latestRef.current.toolMode !== 'draw-line') return;
          if (e.originalEvent.button !== 0) return;
          L.DomEvent.stopPropagation(e);
          mapRef.current?.dragging.disable();
          const brush = brushRef.current;
          brush.isPointerDown = true;
          brush.downDepotId = dpId;
          brush.downStationId = null;
          brush.downClientPt = {
            x: e.originalEvent.clientX,
            y: e.originalEvent.clientY,
          };
          brush.dragMoved = false;
          brush.lastFeedbackPair = null;
        });

        marker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          const curMode = latestRef.current.toolMode;
          if (curMode === 'erase') {
            latestRef.current.onDeleteDepot(dpId);
            return;
          }
          if (curMode === 'draw-line') {
            return;
          }
          latestRef.current.onSelect({ kind: 'depot', depotId: dpId });
        });

        marker.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          latestRef.current.onDeleteDepot(dpId);
        });

        marker.on('dragstart', () => {
          draggingDepotRef.current = {
            depotId: dpId,
            latLng: marker!.getLatLng(),
          };
        });

        marker.on('drag', () => {
          draggingDepotRef.current = {
            depotId: dpId,
            latLng: marker!.getLatLng(),
          };
          renderLinesLayer();
        });

        marker.on('dragend', () => {
          const finalLatLng = marker!.getLatLng();
          draggingDepotRef.current = null;
          latestRef.current.onMoveDepot(
            dpId,
            latestRef.current.fromDisplay(finalLatLng)
          );
        });

        marker.addTo(depotsGroup);
        if (latestRef.current.replayOverlay?.active) {
          const inner = marker.getElement()?.firstElementChild as HTMLElement | null;
          inner?.classList.add('mf-replay-pop');
        }
        existingMap.set(depot.id, marker);
      } else {
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelected || isBrushAnchor ? 480 : 90);
        if (draggingDepotRef.current?.depotId !== depot.id) {
          marker.setLatLng(displayLatLng);
        }
      }

      if (canDragDepot) {
        marker.dragging?.enable();
      } else {
        marker.dragging?.disable();
      }
    }
    scheduleStationLabelLayout();
  }, [depots, lines, selection, toolMode, brushVisual, toDisplay, renderLinesLayer, scheduleStationLabelLayout]);

  // 同步主变电所 Marker（支持拖拽、橡皮擦删除、点击查看负荷与连线线路）
  useEffect(() => {
    const subsGroup = substationsLayerRef.current;
    if (!subsGroup) return;

    const existingMap = substationMarkerByIdRef.current;
    const activeIds = new Set(Object.keys(substations));
    const canDragSub = toolMode === 'select' || toolMode === 'build-substation';
    const cursorCss =
      toolMode === 'erase'
        ? 'cell'
        : canDragSub
        ? 'grab'
        : 'pointer';

    for (const [id, marker] of existingMap.entries()) {
      if (!activeIds.has(id)) {
        subsGroup.removeLayer(marker);
        existingMap.delete(id);
      }
    }

    for (const sub of Object.values(substations)) {
      const isSelected =
        selection?.kind === 'substation' && selection.substationId === sub.id;
      const loadInfo = powerGridReport?.substations[sub.id];
      const icon = buildSubstationIcon(sub, loadInfo, isSelected, cursorCss);
      const displayLatLng = toDisplay(sub.position);

      let marker = existingMap.get(sub.id);
      if (!marker) {
        marker = L.marker(displayLatLng, {
          icon,
          draggable: true,
          zIndexOffset: isSelected ? 470 : 85,
        });

        const subId = sub.id;
        marker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          if (latestRef.current.toolMode === 'erase') {
            latestRef.current.onDeleteSubstation?.(subId);
            return;
          }
          latestRef.current.onSelect({ kind: 'substation', substationId: subId });
        });

        marker.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          latestRef.current.onDeleteSubstation?.(subId);
        });

        marker.on('dragstart', () => {
          draggingSubstationRef.current = {
            substationId: subId,
            latLng: marker!.getLatLng(),
          };
        });

        marker.on('drag', () => {
          draggingSubstationRef.current = {
            substationId: subId,
            latLng: marker!.getLatLng(),
          };
          renderLinesLayer();
        });

        marker.on('dragend', () => {
          const finalLatLng = marker!.getLatLng();
          draggingSubstationRef.current = null;
          latestRef.current.onMoveSubstation?.(
            subId,
            latestRef.current.fromDisplay(finalLatLng)
          );
        });

        marker.addTo(subsGroup);
        if (latestRef.current.replayOverlay?.active) {
          const inner = marker.getElement()?.firstElementChild as HTMLElement | null;
          inner?.classList.add('mf-replay-pop');
        }
        existingMap.set(sub.id, marker);
      } else {
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelected ? 470 : 85);
        if (draggingSubstationRef.current?.substationId !== sub.id) {
          marker.setLatLng(displayLatLng);
        }
      }

      if (canDragSub) {
        marker.dragging?.enable();
      } else {
        marker.dragging?.disable();
      }
    }
    scheduleStationLabelLayout();
  }, [
    powerGridReport,
    renderLinesLayer,
    scheduleStationLabelLayout,
    selection,
    substations,
    toDisplay,
    toolMode,
  ]);

  // 2.5D 矢量图层同步（线路、TOD 光环、OD 弧线、追踪标签与拖拽弯点）
  useEffect(() => {
    if (cameraDimension === '2.5d') {
      sync25dAllVectorLayers();
      runBuildingHeightEnrichment();
    }
  }, [
    cameraDimension,
    basemapId,
    cityPreset,
    customCity,
    layerVisibility,
    lines,
    stations,
    depots,
    substations,
    powerGridReport,
    activeLineId,
    selection,
    toolMode,
    mapViewMode,
    odEvaluation,
    activeFaults,
    hideUiForScreenshot,
    trackRenderMode,
    zoomLevel,
    constructionBadgeTick,
    trackedPassenger,
    trackedPassengerState,
    realism,
    sync25dAllVectorLayers,
    runBuildingHeightEnrichment,
  ]);

  // 2.5D 模式下同步车站、车辆段、主变电所持久化 Marker
  const sync25dEntityMarkers = useCallback(() => {
    const mlMap = mlMapRef.current;
    if (
      !mlMap ||
      !mlLoadedRef.current ||
      latestRef.current.cameraDimension !== '2.5d'
    ) {
      return;
    }

    const {
      stations: curStations,
      depots: curDepots,
      substations: curSubstations,
      powerGridReport: curPowerReport,
      lines: curLines,
      selection: curSelection,
      toolMode: curToolMode,
      stationWaiting: curWaiting,
    } = latestRef.current;

    const cursorCss =
      curToolMode === 'draw-line'
        ? 'crosshair'
        : curToolMode === 'erase'
        ? 'cell'
        : 'grab';

    // 1. 车站 Marker
    const stMap = mlStationMarkersRef.current;
    const activeStIds = new Set(Object.keys(curStations));
    const canDragStation =
      curToolMode === 'select' || curToolMode === 'build-station';

    for (const [id, m] of stMap.entries()) {
      if (!activeStIds.has(id)) {
        m.remove();
        stMap.delete(id);
      }
    }

    for (const station of Object.values(curStations)) {
      const membership = stationLineMembershipRef.current[station.id];
      const colors = membership?.colors ?? [];
      const isPlannedOnly = colors.length > 0 && !membership.anyOperational;
      const isSelected =
        curSelection?.kind === 'station' &&
        curSelection.stationId === station.id;
      const waiting = curWaiting[station.id];
      const curBrushVisual = brushVisualRef.current;
      const brushRole =
        curBrushVisual.anchorId === station.id
          ? 'anchor'
          : curBrushVisual.snapTargetId === station.id
          ? 'target'
          : null;
      const html = buildStationMarkerHtml(
        station,
        colors,
        isPlannedOnly,
        isSelected,
        waiting,
        brushRole,
        cursorCss
      );

      let marker = stMap.get(station.id);
      const isBusy25dDragging =
        dragging25dStationRef.current?.stationId === station.id ||
        pointerDown25dStationRef.current === station.id;

      if (!marker) {
        const el = document.createElement('div');
        el.innerHTML = html;
        el.dataset.mfHtmlSig = html;
        if (latestRef.current.replayOverlay?.active) {
          (el.firstElementChild as HTMLElement | null)?.classList.add('mf-replay-pop');
        }
        el.style.zIndex = isSelected || brushRole ? '40' : '25';

        const stId = station.id;
        let didDrag = false;

        el.addEventListener('mousedown', (ev) => {
          didDrag = false;
          if (ev.button !== 0) return;
          const mode = latestRef.current.toolMode;
          if (mode === 'select' || mode === 'build-station') {
            // 仅暂停地图平移，不阻断冒泡以便 MapLibre Marker 接收 mousedown 启动拖拽
            pointerDown25dStationRef.current = stId;
            mlMapRef.current?.dragPan.disable();
            return;
          }
          if (mode !== 'draw-line') return;
          ev.stopPropagation();
          mlMapRef.current?.dragPan.disable();
          const brush = brushRef.current;
          brush.isPointerDown = true;
          brush.downStationId = stId;
          brush.downDepotId = null;
          brush.downClientPt = { x: ev.clientX, y: ev.clientY };
          brush.dragMoved = false;
          brush.visitedInStroke = new Set([stId]);
          brush.lastFeedbackPair = null;
        });

        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (didDrag) {
            didDrag = false;
            return;
          }
          const mode = latestRef.current.toolMode;
          if (mode === 'erase') {
            latestRef.current.onDeleteStation(stId);
            return;
          }
          if (mode === 'draw-line') return;
          latestRef.current.onSelect({ kind: 'station', stationId: stId });
        });

        el.addEventListener('contextmenu', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          latestRef.current.onDeleteStation(stId);
        });

        marker = new MapLibreMarker({
          element: el,
          anchor: 'center',
          draggable: canDragStation,
        })
          .setLngLat([station.position.lng, station.position.lat])
          .addTo(mlMap);

        marker.on('dragstart', () => {
          didDrag = true;
          pointerDown25dStationRef.current = stId;
          mlMapRef.current?.dragPan.disable();
          el.style.zIndex = '55';
          const ll = marker!.getLngLat();
          dragging25dStationRef.current = {
            stationId: stId,
            position: { lat: ll.lat, lng: ll.lng },
          };
        });
        marker.on('drag', () => {
          const ll = marker!.getLngLat();
          dragging25dStationRef.current = {
            stationId: stId,
            position: { lat: ll.lat, lng: ll.lng },
          };
          sync25dLinesWithDrag();
        });
        marker.on('dragend', () => {
          const ll = marker!.getLngLat();
          dragging25dStationRef.current = null;
          pointerDown25dStationRef.current = null;
          if (latestRef.current.cameraDimension === '2.5d') {
            mlMapRef.current?.dragPan.enable();
          }
          el.style.zIndex = '40';
          latestRef.current.onMoveStation(stId, {
            lat: ll.lat,
            lng: ll.lng,
          });
        });

        stMap.set(station.id, marker);
      } else if (!isBusy25dDragging) {
        const el = marker.getElement();
        if (el.dataset.mfHtmlSig !== html) {
          el.innerHTML = html;
          el.dataset.mfHtmlSig = html;
        }
        el.style.zIndex = isSelected || brushRole ? '40' : '25';
        if (marker.isDraggable() !== canDragStation) {
          marker.setDraggable(canDragStation);
        }
        marker.setLngLat([station.position.lng, station.position.lat]);
      }
    }

    // 2. 车辆段 Marker
    const dpMap = mlDepotMarkersRef.current;
    const activeDpIds = new Set(Object.keys(curDepots));
    const canDragDepot =
      curToolMode === 'select' || curToolMode === 'build-depot';

    for (const [id, m] of dpMap.entries()) {
      if (!activeDpIds.has(id)) {
        m.remove();
        dpMap.delete(id);
      }
    }

    for (const depot of Object.values(curDepots)) {
      const isSelected =
        curSelection?.kind === 'depot' && curSelection.depotId === depot.id;
      const curBrushVisual = brushVisualRef.current;
      const isBrushAnchor =
        curBrushVisual.anchorKind === 'depot' &&
        curBrushVisual.anchorId === depot.id;
      const servedLine = depot.connectedLineId
        ? curLines.find((l) => l.id === depot.connectedLineId)
        : undefined;
      const html = buildDepotMarkerHtml(
        depot,
        isSelected,
        isBrushAnchor,
        cursorCss,
        servedLine?.color ?? null
      );

      let marker = dpMap.get(depot.id);
      if (!marker) {
        const el = document.createElement('div');
        el.innerHTML = html;
        if (latestRef.current.replayOverlay?.active) {
          (el.firstElementChild as HTMLElement | null)?.classList.add('mf-replay-pop');
        }
        el.style.zIndex = isSelected || isBrushAnchor ? '38' : '22';

        const dpId = depot.id;
        let didDrag = false;

        el.addEventListener('mousedown', (ev) => {
          if (latestRef.current.toolMode !== 'draw-line') return;
          if (ev.button !== 0) return;
          ev.stopPropagation();
          mlMapRef.current?.dragPan.disable();
          const brush = brushRef.current;
          brush.isPointerDown = true;
          brush.downDepotId = dpId;
          brush.downStationId = null;
          brush.downClientPt = { x: ev.clientX, y: ev.clientY };
          brush.dragMoved = false;
          brush.lastFeedbackPair = null;
        });

        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (didDrag) {
            didDrag = false;
            return;
          }
          const mode = latestRef.current.toolMode;
          if (mode === 'erase') {
            latestRef.current.onDeleteDepot(dpId);
            return;
          }
          if (mode === 'draw-line') return;
          latestRef.current.onSelect({ kind: 'depot', depotId: dpId });
        });

        el.addEventListener('contextmenu', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          latestRef.current.onDeleteDepot(dpId);
        });

        marker = new MapLibreMarker({
          element: el,
          anchor: 'center',
          draggable: canDragDepot,
        })
          .setLngLat([depot.position.lng, depot.position.lat])
          .addTo(mlMap);

        marker.on('dragstart', () => {
          didDrag = true;
          const ll = marker!.getLngLat();
          dragging25dDepotRef.current = {
            depotId: dpId,
            position: { lat: ll.lat, lng: ll.lng },
          };
        });
        marker.on('drag', () => {
          const ll = marker!.getLngLat();
          dragging25dDepotRef.current = {
            depotId: dpId,
            position: { lat: ll.lat, lng: ll.lng },
          };
          sync25dLinesWithDrag();
        });
        marker.on('dragend', () => {
          const ll = marker!.getLngLat();
          dragging25dDepotRef.current = null;
          latestRef.current.onMoveDepot(dpId, { lat: ll.lat, lng: ll.lng });
        });

        dpMap.set(depot.id, marker);
      } else {
        const el = marker.getElement();
        el.innerHTML = html;
        el.style.zIndex = isSelected || isBrushAnchor ? '38' : '22';
        marker.setDraggable(canDragDepot);
        if (dragging25dDepotRef.current?.depotId !== depot.id) {
          marker.setLngLat([depot.position.lng, depot.position.lat]);
        }
      }
    }

    // 3. 主变电所 Marker
    const subMap = mlSubstationMarkersRef.current;
    const activeSubIds = new Set(Object.keys(curSubstations));
    const canDragSub =
      curToolMode === 'select' || curToolMode === 'build-substation';
    const subCursorCss =
      curToolMode === 'erase'
        ? 'cell'
        : canDragSub
        ? 'grab'
        : 'pointer';

    for (const [id, m] of subMap.entries()) {
      if (!activeSubIds.has(id)) {
        m.remove();
        subMap.delete(id);
      }
    }

    for (const sub of Object.values(curSubstations)) {
      const isSelected =
        curSelection?.kind === 'substation' &&
        curSelection.substationId === sub.id;
      const loadInfo = curPowerReport?.substations[sub.id];
      const html = buildSubstationMarkerHtml(
        sub,
        loadInfo,
        isSelected,
        subCursorCss
      );

      let marker = subMap.get(sub.id);
      if (!marker) {
        const el = document.createElement('div');
        el.innerHTML = html;
        if (latestRef.current.replayOverlay?.active) {
          (el.firstElementChild as HTMLElement | null)?.classList.add('mf-replay-pop');
        }
        el.style.zIndex = isSelected ? '37' : '21';

        const subId = sub.id;
        let didDrag = false;

        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (didDrag) {
            didDrag = false;
            return;
          }
          if (latestRef.current.toolMode === 'erase') {
            latestRef.current.onDeleteSubstation?.(subId);
            return;
          }
          latestRef.current.onSelect({ kind: 'substation', substationId: subId });
        });

        el.addEventListener('contextmenu', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          latestRef.current.onDeleteSubstation?.(subId);
        });

        marker = new MapLibreMarker({
          element: el,
          anchor: 'center',
          draggable: canDragSub,
        })
          .setLngLat([sub.position.lng, sub.position.lat])
          .addTo(mlMap);

        marker.on('dragstart', () => {
          didDrag = true;
          const ll = marker!.getLngLat();
          dragging25dSubstationRef.current = {
            substationId: subId,
            position: { lat: ll.lat, lng: ll.lng },
          };
        });
        marker.on('drag', () => {
          const ll = marker!.getLngLat();
          dragging25dSubstationRef.current = {
            substationId: subId,
            position: { lat: ll.lat, lng: ll.lng },
          };
          sync25dLinesWithDrag();
        });
        marker.on('dragend', () => {
          const ll = marker!.getLngLat();
          dragging25dSubstationRef.current = null;
          latestRef.current.onMoveSubstation?.(subId, {
            lat: ll.lat,
            lng: ll.lng,
          });
        });

        subMap.set(sub.id, marker);
      } else {
        const el = marker.getElement();
        el.innerHTML = html;
        el.style.zIndex = isSelected ? '37' : '21';
        marker.setDraggable(canDragSub);
        if (dragging25dSubstationRef.current?.substationId !== sub.id) {
          marker.setLngLat([sub.position.lng, sub.position.lat]);
        }
      }
    }
    scheduleStationLabelLayout();
  }, [scheduleStationLabelLayout, sync25dLinesWithDrag]);

  sync25dAllEntitiesRef.current = sync25dEntityMarkers;

  useEffect(() => {
    if (cameraDimension === '2.5d') {
      sync25dEntityMarkers();
    }
  }, [
    cameraDimension,
    basemapId,
    stations,
    depots,
    substations,
    powerGridReport,
    lines,
    selection,
    stationWaiting,
    toolMode,
    brushVisual,
    sync25dEntityMarkers,
  ]);

  // 2D / 2.5D 视角平滑切换：倾斜俯仰角至 48°、挂载 3D 建筑拉伸与 MapLibre 交互
  useEffect(() => {
    const mlContainer = mlContainerRef.current;
    const map = mapRef.current;
    const mlMap = mlMapRef.current;

    resetBrushState();
    window.clearTimeout(transition25dTimerRef.current);

    if (cameraDimension === '2.5d') {
      if (mlMap) {
        mlContainer?.classList.add('is-25d');
        map?.getContainer().classList.add('is-25d-hidden');
        map?.dragging.disable();
        map?.scrollWheelZoom.disable();
        map?.touchZoom.disable();
        setMlInteractionHandlers(mlMap, true);
        if (map && mlMap.getPitch() < 2) {
          const c = map.getCenter();
          mlMap.jumpTo({
            center: [c.lng, c.lat],
            zoom: Math.max(0, map.getZoom() - 1),
            pitch: 0,
            bearing: 0,
          });
        }
        if (mlLoadedRef.current) {
          set25dLayersVisibility(mlMap, true);
          sync25dAllVectorLayers();
          sync25dAllEntitiesRef.current();
          updateScaleForMlMap(mlMap);
        }
        syncTrainsLayer();
        mlMap.resize();
        mlMap.easeTo({
          pitch: 48,
          bearing: -16,
          duration: 520,
          easing: (t) => 1 - Math.pow(1 - t, 3),
        });
        transition25dTimerRef.current = window.setTimeout(() => {
          runBuildingHeightEnrichment();
        }, 560);
      } else {
        // 若矢量底图尚在初始化或已降级为光栅底图，保留 Leaflet 可见避免出现白屏
        mlContainer?.classList.remove('is-25d');
        map?.getContainer().classList.remove('is-25d-hidden');
        map?.dragging.enable();
        map?.scrollWheelZoom.enable();
        map?.touchZoom.enable();
      }
    } else {
      mlContainer?.classList.remove('is-25d');
      map?.getContainer().classList.remove('is-25d-hidden');
      map?.dragging.enable();
      map?.scrollWheelZoom.enable();
      map?.touchZoom.enable();
      clearAll25dMarkers();

      if (mlMap) {
        setMlInteractionHandlers(mlMap, false);
        if (map && mlLoadedRef.current && mlMap.getPitch() > 1) {
          const c = mlMap.getCenter();
          const z = Math.max(
            MIN_CITY_ZOOM,
            Math.min(MAX_CITY_ZOOM, Math.round(mlMap.getZoom() + 1))
          );
          map.setView([c.lat, c.lng], z, { animate: false });
          updateScaleAndGraticule(map);
        }
        mlMap.easeTo({
          pitch: 0,
          bearing: 0,
          duration: 360,
        });
        transition25dTimerRef.current = window.setTimeout(() => {
          if (mlMapRef.current && latestRef.current.cameraDimension === '2d') {
            set25dLayersVisibility(mlMapRef.current, false);
          }
        }, 380);
      }
      syncTrainsLayer();
      latestRef.current.onCameraPoseChange?.({ pitch: 0, bearing: 0 });
    }
  }, [
    cameraDimension,
    clearAll25dMarkers,
    resetBrushState,
    runBuildingHeightEnrichment,
    setMlInteractionHandlers,
    sync25dAllVectorLayers,
    syncTrainsLayer,
    updateScaleAndGraticule,
    updateScaleForMlMap,
  ]);

  // 2.5D 指北复位信号：将方位角平顺回正至正北（保持 48° 俯仰）
  useEffect(() => {
    if (reset25dCameraSignal <= 0 || cameraDimension !== '2.5d') return;
    const mlMap = mlMapRef.current;
    if (!mlMap) return;
    mlMap.easeTo({
      pitch: 48,
      bearing: 0,
      duration: 420,
    });
  }, [reset25dCameraSignal, cameraDimension]);

  const hintText =
    cameraDimension === '2.5d'
      ? zoomLevel < 15
        ? '2.5D 倾斜视角 · 放大至 Z15+ 自动拉升立体建筑 · 右键拖曳旋转'
        : toolMode === 'draw-line'
        ? '2.5D 连线模式 · 点站启笔/点空地拐弯 · 右键拖曳旋转视角'
        : '2.5D 立体建筑模式 · 右键拖曳旋转方位与俯仰角 · 左键拖曳平移'
      : toolMode === 'build-station'
      ? '左键点击地图任意处放置独立站 · 拖拽站点微调位置'
      : toolMode === 'build-depot'
      ? '点击郊区或空地新建车辆段/停车场（远郊省 42% 地价）· 用画笔拉出入段线接驳车站'
      : toolMode === 'build-substation'
      ? '点击地图放置主变电所（自动覆盖周边 7.5–11.5 km 线路供电，防止超载降功率限速）'
      : toolMode === 'draw-line'
      ? '点选起点站（或车辆段）后可点击空地自由拐弯，再点终点站成线 · 右键撤销弯点/取消'
      : toolMode === 'erase'
      ? '点击区间拆除连线（保留站点） · 点击删除车站、车辆段或主变电所'
      : '点击站点/区间/段场/变电所编辑属性 · 拖拽移位 · 右键区间可拆线';

  return (
    <div className="mf-map-bg relative h-full w-full">
      <div
        ref={mlContainerRef}
        className={`metroforge-ml-host ${cameraDimension === '2.5d' ? 'is-25d' : ''}`}
        aria-hidden={cameraDimension !== '2.5d'}
      />
      <div
        ref={containerRef}
        className={`relative z-10 h-full w-full ${
          cameraDimension === '2.5d' ? 'is-25d-hidden' : ''
        }`}
        aria-label="极简城市轨道交通规划画布"
      />

      {/* 画笔连线实时造价与环线提示 */}
      {!hideUiForScreenshot && brushTooltip && toolMode === 'draw-line' && (
        <div
          className={`pointer-events-none fixed z-[860] rounded border px-2 py-1 text-[11px] font-medium shadow-md backdrop-blur-md whitespace-nowrap ${
            brushTooltip.tone === 'loop'
              ? 'border-emerald-300 bg-emerald-50/95 text-emerald-800'
              : brushTooltip.tone === 'warn'
              ? 'border-amber-300 bg-amber-50/95 text-amber-800'
              : 'border-slate-200 bg-white/95 text-slate-800'
          }`}
          style={{
            left: `${brushTooltip.x}px`,
            top: `${brushTooltip.y}px`,
          }}
        >
          {brushTooltip.text}
        </div>
      )}

      {/* 左下角：視圖圖例、真实地面比例尺、经纬度坐标与操作说明 */}
      {!hideUiForScreenshot && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-[800] flex max-w-[360px] flex-col gap-1.5 text-xs text-slate-600">
          {mapViewMode === 'congestion' && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-2.5 rounded-md border border-slate-200/90 bg-white/92 px-2.5 py-1.5 text-[11px] text-slate-700 shadow-sm backdrop-blur-md">
              <span className="font-semibold text-slate-900">斷面滿載率</span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                暢通 &lt;65%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-amber-600" />
                繁忙 65–90%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-rose-600" />
                超載 ≥90%
              </span>
            </div>
          )}

          {mapViewMode === 'od-flow' && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-indigo-200/90 bg-white/92 px-2.5 py-1.5 text-[11px] text-slate-700 shadow-sm backdrop-blur-md">
              <span className="h-2 w-2 rounded-full bg-indigo-600 shrink-0" />
              {selection?.kind === 'station' && stations[selection.stationId] ? (
                <span>
                  <strong className="text-indigo-900">
                    {stations[selection.stationId].name}
                  </strong>{' '}
                  主要 OD 客流流向（弧線粗細代表雙向日均人次）
                </span>
              ) : (
                <span>請點擊地圖任意車站，查看該站主要 OD 客流去向弧線</span>
              )}
            </div>
          )}

          {mapViewMode === 'standard' &&
            layerVisibility.todGlow &&
            realism?.todGrowthEnabled !== false && (
              <div className="pointer-events-auto inline-flex w-fit items-center gap-1.5 rounded-md border border-amber-200/80 bg-white/88 px-2.5 py-1 text-[11px] text-slate-600 shadow-xs backdrop-blur-md">
                <span className="h-2 w-2 rounded-full bg-amber-500/80" />
                <span>TOD 沿線繁榮光環顯示中（Lv.1–Lv.5）</span>
              </div>
            )}

          {(tileIssueCount >= 3 || tileSlowFallback) &&
            basemapId !== 'offline-blueprint' && (
              <div className="pointer-events-auto inline-flex items-center gap-2 rounded-md border border-slate-200/90 bg-white/92 px-2.5 py-1 text-[11px] text-slate-700 shadow-sm backdrop-blur-md">
                <span>部分开源底图加载较慢，已自动保底白色画布</span>
                <button
                  type="button"
                  onClick={() => onChangeBasemap('offline-blueprint')}
                  className="text-sky-600 hover:text-sky-700 underline cursor-pointer"
                >
                  切换纯白底图
                </button>
              </div>
            )}

          <div className="flex items-center gap-2.5 rounded-md border border-slate-200/90 bg-white/88 px-2.5 py-1 text-slate-700 shadow-sm backdrop-blur-md">
            <div className="flex items-center gap-1.5">
              <span
                className="inline-block h-1.5 border-b border-l border-r border-slate-700"
                style={{ width: `${scaleInfo.barPx}px` }}
              />
              <span className="font-mono-tabular text-slate-800">
                {scaleInfo.label}
              </span>
            </div>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono-tabular text-slate-600">
              {cursorGeo.lat.toFixed(4)}°, {cursorGeo.lng.toFixed(4)}°
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono-tabular text-slate-500">
              Z{zoomLevel}
              {cameraDimension === '2.5d' ? ' · 2.5D' : ''}
            </span>
          </div>

          <p className="rounded-md border border-slate-200/80 bg-white/84 px-2.5 py-0.5 text-[11px] text-slate-500 shadow-xs backdrop-blur-md truncate">
            {hintText}
          </p>
        </div>
      )}
    </div>
  );
};
