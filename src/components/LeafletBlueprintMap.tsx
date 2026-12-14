import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  BASEMAP_SOURCES,
  CITY_BOUNDS_DELTA,
  CITY_PRESETS,
  MAX_CITY_ZOOM,
  MIN_CITY_ZOOM,
  RESERVED_DISTRICT_OVERLAYS,
} from '../data/defaultBlueprint';
import { resolveOrientedSegmentMeta } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  GeoPoint,
  LayerVisibility,
  MetroLine,
  MetroStation,
  SegmentMeta,
  SelectionTarget,
  SimSpeed,
  TileBasemapId,
} from '../types/metro';
import {
  computeCurveSpanMidpoint,
  createOffsetBendPoint,
  roundGeoPoint,
  sampleSegmentCurve,
} from '../utils/geometry';
import { loadTerrainFirstOsmStyle } from '../utils/osmVectorStyle';
import {
  sampleTrainsOnNetwork,
  type StationWaitingMetrics,
} from '../utils/trainSimulation';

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

function buildStationIcon(
  station: MetroStation,
  lineColors: string[],
  isSelected: boolean,
  waiting?: StationWaitingMetrics
): L.DivIcon {
  const isInterchange = lineColors.length > 1;
  const ringColor = lineColors[0] ?? '#64748b';
  const dotSize = isInterchange ? 16 : 13;

  let outerRing = isInterchange
    ? 'box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px #334155, 0 2px 5px rgba(15,23,42,0.18);'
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

  const safeName = escapeHtml(station.name);
  const crowdBadge =
    waiting?.status === 'overloaded'
      ? `<div style="margin-top:2px;padding:0 4px;border-radius:3px;background:rgba(255,241,242,0.95);border:1px solid rgba(251,113,133,0.75);font-size:9px;line-height:1.3;font-weight:600;color:#be123c;white-space:nowrap;pointer-events:none;box-shadow:0 1px 2px rgba(15,23,42,0.08);">候车拥挤</div>`
      : '';

  return L.divIcon({
    className: 'metro-station-div-icon',
    iconSize: [140, 56],
    iconAnchor: [70, 28],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
        <div style="
          margin-bottom:4px;
          padding:1px 5px;
          border-radius:4px;
          background:${isSelected ? 'rgba(224,242,254,0.92)' : 'rgba(255,255,255,0.86)'};
          border:1px solid ${isSelected ? 'rgba(14,165,233,0.45)' : 'rgba(203,213,225,0.7)'};
          box-shadow:0 1px 2px rgba(15,23,42,0.08);
          font-size:11px;
          line-height:1.2;
          font-weight:600;
          color:${isSelected ? '#0369a1' : '#0f172a'};
          text-shadow:0 0 3px #ffffff, 0 0 6px #ffffff;
          white-space:nowrap;
          pointer-events:none;
        ">${safeName}</div>
        <div style="
          width:${dotSize}px;
          height:${dotSize}px;
          border-radius:9999px;
          background:#ffffff;
          border:3px solid ${ringColor};
          ${outerRing}
          cursor:grab;
        "></div>
        ${crowdBadge}
      </div>
    `,
  });
}

function buildTrainIconHtml(
  color: string,
  bearingDeg: number,
  isDwelling: boolean
): string {
  const fill = '#ffffff';
  const ring = isDwelling
    ? `filter: drop-shadow(0 0 4px ${color}) drop-shadow(0 1px 2px rgba(15,23,42,0.32));`
    : 'filter: drop-shadow(0 1px 2.5px rgba(15,23,42,0.28));';
  return `
    <div data-train-rot style="width:20px;height:12px;display:flex;align-items:center;justify-content:center;transform:rotate(${bearingDeg.toFixed(
      1
    )}deg);transform-origin:center center;${ring}">
      <svg width="20" height="10" viewBox="0 0 20 10" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="18" height="8" rx="3.5" fill="${fill}" stroke="#334155" stroke-width="1.35"/>
        <rect x="3.5" y="3.2" width="10" height="3.6" rx="1.2" fill="${color}"/>
        <path d="M15 2.6L17.6 5L15 7.4V2.6Z" fill="${color}"/>
      </svg>
    </div>
  `;
}

function buildTrainIcon(
  color: string,
  bearingDeg: number,
  isDwelling: boolean
): L.DivIcon {
  return L.divIcon({
    className: 'metro-train-div-icon',
    iconSize: [20, 12],
    iconAnchor: [10, 6],
    html: buildTrainIconHtml(color, bearingDeg, isDwelling),
  });
}

interface LeafletBlueprintMapProps {
  cityPreset: CityPresetId;
  basemapId: TileBasemapId;
  onChangeBasemap: (id: TileBasemapId) => void;
  initialCenter: GeoPoint;
  initialZoom: number;
  zoomLevel: number;
  onAttachMap: (map: L.Map | null) => void;
  onAttachVectorCanvas?: (getter: (() => HTMLCanvasElement | null) | null) => void;
  onSyncFromMap: (center: GeoPoint, zoom: number) => void;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  activeLineId: string | null;
  selection: SelectionTarget;
  onSelect: (target: SelectionTarget) => void;
  onAddOrInsertStation: (
    geoPos: GeoPoint,
    insertOnSegment?: { lineId: string; segmentIndex: number }
  ) => void;
  onMoveStation: (stationId: string, pos: GeoPoint) => void;
  onDeleteStation: (stationId: string) => void;
  onUpdateSegmentMeta: (
    lineId: string,
    fromId: string,
    toId: string,
    patch: Partial<SegmentMeta>
  ) => void;
  layerVisibility: LayerVisibility;
  simSpeed: SimSpeed;
  simMinutesRef: React.RefObject<number>;
  stationWaiting: Record<string, StationWaitingMetrics>;
  hideUiForScreenshot?: boolean;
}

export const LeafletBlueprintMap: React.FC<LeafletBlueprintMapProps> = ({
  cityPreset,
  basemapId,
  onChangeBasemap,
  initialCenter,
  initialZoom,
  zoomLevel,
  onAttachMap,
  onAttachVectorCanvas,
  onSyncFromMap,
  stations,
  lines,
  activeLineId,
  selection,
  onSelect,
  onAddOrInsertStation,
  onMoveStation,
  onDeleteStation,
  onUpdateSegmentMeta,
  layerVisibility,
  simSpeed,
  simMinutesRef,
  stationWaiting,
  hideUiForScreenshot = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mlContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const mlMapRef = useRef<MapLibreMap | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const districtsLayerRef = useRef<L.LayerGroup | null>(null);
  const graticuleLayerRef = useRef<L.LayerGroup | null>(null);
  const linesLayerRef = useRef<L.LayerGroup | null>(null);
  const handlesLayerRef = useRef<L.LayerGroup | null>(null);
  const trainsLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const markerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const trainMarkerByIdRef = useRef<
    Map<string, { marker: L.Marker; color: string; isDwelling: boolean }>
  >(new Map());
  const draggingRef = useRef<{ stationId: string; latLng: L.LatLng } | null>(null);
  const draggingWaypointRef = useRef<{
    lineId: string;
    fromId: string;
    toId: string;
    waypoints: GeoPoint[];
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
    stations,
    lines,
    activeLineId,
    selection,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onMoveStation,
    onDeleteStation,
    onUpdateSegmentMeta,
    onSyncFromMap,
    onAttachVectorCanvas,
    layerVisibility,
  });

  latestRef.current = {
    stations,
    lines,
    activeLineId,
    selection,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onMoveStation,
    onDeleteStation,
    onUpdateSegmentMeta,
    onSyncFromMap,
    onAttachVectorCanvas,
    layerVisibility,
  };

  const syncVectorCamera = useCallback((map: L.Map) => {
    const mlMap = mlMapRef.current;
    if (!mlMap) return;
    const c = map.getCenter();
    mlMap.jumpTo({
      center: [c.lng, c.lat],
      zoom: Math.max(0, map.getZoom() - 1),
    });
  }, []);

  const stationLineMembership = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const line of lines) {
      const uniq = new Set(line.stationIds);
      for (const sid of uniq) {
        if (!map[sid]) map[sid] = [];
        map[sid].push(line.color);
      }
    }
    return map;
  }, [lines]);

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

  const renderLinesLayer = useCallback(() => {
    const group = linesLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const {
      lines: curLines,
      stations: curStations,
      activeLineId: curActiveLineId,
      selection: curSelection,
      toDisplay: convertDisplay,
      fromDisplay: convertCanonical,
      onSelect: selectFn,
    } = latestRef.current;

    const getStationGeoPos = (st: MetroStation): GeoPoint => {
      if (draggingRef.current?.stationId === st.id) {
        return convertCanonical(draggingRef.current.latLng);
      }
      return st.position;
    };

    for (const line of curLines) {
      const isActive = line.id === curActiveLineId;
      for (let idx = 0; idx < line.stationIds.length - 1; idx += 1) {
        const fromId = line.stationIds[idx];
        const toId = line.stationIds[idx + 1];
        const fromSt = curStations[fromId];
        const toSt = curStations[toId];
        if (!fromSt || !toSt) continue;

        const segMeta = resolveOrientedSegmentMeta(line.segmentMeta, fromId, toId);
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
        const pts: L.LatLngExpression[] = curveGeoPts.map((pt) =>
          convertDisplay(pt)
        );

        const isSelected =
          curSelection?.kind === 'segment' &&
          curSelection.lineId === line.id &&
          curSelection.segmentIndex === idx;

        const baseWeight = isActive ? 5.5 : 4;
        const dashArray =
          segMeta?.alignment === 'elevated'
            ? '10 6'
            : segMeta?.alignment === 'at-grade'
            ? '4 5'
            : undefined;

        if (isSelected) {
          L.polyline(pts, {
            pane: 'metro-lines-pane',
            color: '#0284c7',
            weight: baseWeight + 8,
            opacity: 0.45,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }

        // 浅色底图白色套管描边，增强线路对比度
        L.polyline(pts, {
          pane: 'metro-lines-pane',
          color: '#ffffff',
          weight: baseWeight + 3.2,
          opacity: 0.94,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        // 主线路色彩芯线
        const coreLine = L.polyline(pts, {
          pane: 'metro-lines-pane',
          color: line.color,
          weight: baseWeight,
          opacity: isActive || isSelected ? 1 : 0.88,
          dashArray,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        // 透明加宽命中线
        const hitLine = L.polyline(pts, {
          pane: 'metro-lines-pane',
          color: '#ffffff',
          weight: 18,
          opacity: 0.001,
          lineCap: 'round',
          interactive: true,
        }).addTo(group);

        hitLine.on('mouseover', () => {
          coreLine.setStyle({ weight: baseWeight + 2, opacity: 1 });
        });
        hitLine.on('mouseout', () => {
          coreLine.setStyle({
            weight: baseWeight,
            opacity: isActive || isSelected ? 1 : 0.88,
          });
        });
        hitLine.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          selectFn({
            kind: 'segment',
            lineId: line.id,
            fromId,
            toId,
            segmentIndex: idx,
          });
        });
      }
    }
  }, []);

  const computeCityBounds = useCallback(
    (targetCity: CityPresetId): L.LatLngBounds => {
      const center = CITY_PRESETS[targetCity].center;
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
    center: initialCenter,
    zoom: Math.max(MIN_CITY_ZOOM, Math.min(MAX_CITY_ZOOM, initialZoom)),
  });

  // 初始化纯白底图画布实例（仅挂载时创建一次，锁定单一城市尺度与初始视角）
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const {
      cityPreset: startCity,
      center: startCenter,
      zoom: startZoom,
    } = initConfigRef.current;
    const initialBounds = computeCityBounds(startCity);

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

    const districtsPane = map.createPane('metro-districts-pane');
    districtsPane.style.zIndex = '350';
    districtsPane.style.pointerEvents = 'none';

    const graticulePane = map.createPane('metro-graticule-pane');
    graticulePane.style.zIndex = '360';
    graticulePane.style.pointerEvents = 'none';

    const linesPane = map.createPane('metro-lines-pane');
    linesPane.style.zIndex = '420';

    const trainsPane = map.createPane('metro-trains-pane');
    trainsPane.style.zIndex = '450';
    trainsPane.style.pointerEvents = 'none';

    const handlesPane = map.createPane('metro-handles-pane');
    handlesPane.style.zIndex = '470';

    districtsLayerRef.current = L.layerGroup().addTo(map);
    graticuleLayerRef.current = L.layerGroup().addTo(map);
    linesLayerRef.current = L.layerGroup().addTo(map);
    trainsLayerRef.current = L.layerGroup().addTo(map);
    handlesLayerRef.current = L.layerGroup().addTo(map);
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
    });

    map.on('moveend zoomend', () => {
      syncVectorCamera(map);
      const c = map.getCenter();
      latestRef.current.onSyncFromMap(
        latestRef.current.fromDisplay(c),
        map.getZoom()
      );
      updateScaleAndGraticule(map);
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorGeo(latestRef.current.fromDisplay(e.latlng));
    });

    map.on('click', () => {
      latestRef.current.onSelect(null);
    });

    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(e.originalEvent);
    });

    map.on('dblclick', (e: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(e.originalEvent);
      const clickPt = map.latLngToContainerPoint(e.latlng);
      const {
        stations: curStations,
        lines: curLines,
        toDisplay: convertDisplay,
        fromDisplay: convertCanonical,
        onSelect: selectFn,
        onAddOrInsertStation: addOrInsertFn,
      } = latestRef.current;

      // 若双击位置靠近现有站点（18px 内），直接选中该站点
      for (const st of Object.values(curStations)) {
        const stLatLng = L.latLng(convertDisplay(st.position));
        const stPt = map.latLngToContainerPoint(stLatLng);
        if (clickPt.distanceTo(stPt) <= 18) {
          selectFn({ kind: 'station', stationId: st.id });
          return;
        }
      }

      // 若双击靠近既有线段（14px 内），在线段投影点插站
      let bestSegment: {
        lineId: string;
        segmentIndex: number;
        dist: number;
        projectedLatLng: L.LatLng;
      } | null = null;

      for (const line of curLines) {
        for (let idx = 0; idx < line.stationIds.length - 1; idx += 1) {
          const fromId = line.stationIds[idx];
          const toId = line.stationIds[idx + 1];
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
            const pA = map.latLngToContainerPoint(
              L.latLng(convertDisplay(curveGeoPts[k]))
            );
            const pB = map.latLngToContainerPoint(
              L.latLng(convertDisplay(curveGeoPts[k + 1]))
            );
            const dist = L.LineUtil.pointToSegmentDistance(clickPt, pA, pB);

            if (dist <= 14 && (!bestSegment || dist < bestSegment.dist)) {
              const projectedPt = L.LineUtil.closestPointOnSegment(
                clickPt,
                pA,
                pB
              );
              bestSegment = {
                lineId: line.id,
                segmentIndex: idx,
                dist,
                projectedLatLng: map.containerPointToLatLng(projectedPt),
              };
            }
          }
        }
      }

      if (bestSegment) {
        addOrInsertFn(convertCanonical(bestSegment.projectedLatLng), {
          lineId: bestSegment.lineId,
          segmentIndex: bestSegment.segmentIndex,
        });
      } else {
        addOrInsertFn(convertCanonical(e.latlng));
      }
    });

    const markersMap = markerByIdRef.current;
    const trainsMap = trainMarkerByIdRef.current;
    return () => {
      resizeObserver.disconnect();
      onAttachMap(null);
      latestRef.current.onAttachVectorCanvas?.(null);
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      markersMap.clear();
      trainsMap.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [computeCityBounds, onAttachMap, syncVectorCamera, updateScaleAndGraticule]);

  // 同步当前城市的单城规划边界
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setMaxBounds(computeCityBounds(cityPreset));
  }, [cityPreset, computeCityBounds]);

  // 切换底图样式：默认启用免费开源 OSM 矢量地形图（山地绿/海洋水系蓝/平地白/灰调道路），并支持切换纯白离线画布
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (mlMapRef.current) {
      mlMapRef.current.remove();
      mlMapRef.current = null;
    }
    map.getContainer().classList.remove('metroforge-vector-host');
    map.attributionControl?.removeAttribution(basemapMeta.attribution);
    latestRef.current.onAttachVectorCanvas?.(null);

    setTileIssueCount(0);
    setTileSlowFallback(false);

    const tileUrl = basemapMeta.url;
    if (!tileUrl) {
      return;
    }

    let cancelled = false;
    let slowTimer = 0;

    const mountRasterFallback = () => {
      if (cancelled || !mapRef.current) return;
      let anyTileLoaded = false;
      window.clearTimeout(slowTimer);
      slowTimer = window.setTimeout(() => {
        if (!anyTileLoaded) {
          setTileSlowFallback(true);
        }
      }, 4500);

      const layer = L.tileLayer(tileUrl, {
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

    slowTimer = window.setTimeout(() => {
      if (!vectorLoaded && !cancelled) {
        setTileSlowFallback(true);
      }
    }, 6000);

    const triggerRasterFallback = () => {
      if (cancelled || fallbackTriggered || vectorLoaded) return;
      fallbackTriggered = true;
      window.clearTimeout(slowTimer);
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      mapRef.current?.getContainer().classList.remove('metroforge-vector-host');
      mapRef.current?.attributionControl?.removeAttribution(
        basemapMeta.attribution
      );
      latestRef.current.onAttachVectorCanvas?.(null);
      mountRasterFallback();
    };

    void (async () => {
      try {
        const style = await loadTerrainFirstOsmStyle();
        if (cancelled || !mlContainerRef.current || !mapRef.current) return;

        const currentCenter = mapRef.current.getCenter();
        const currentZoom = Math.max(0, mapRef.current.getZoom() - 1);

        const mlMap = new MapLibreMap({
          container: mlContainerRef.current,
          style,
          center: [currentCenter.lng, currentCenter.lat],
          zoom: currentZoom,
          interactive: false,
          attributionControl: false,
          canvasContextAttributes: {
            preserveDrawingBuffer: true,
            antialias: true,
          },
        });

        mlMap.on('load', () => {
          if (cancelled) return;
          vectorLoaded = true;
          window.clearTimeout(slowTimer);
          setTileIssueCount(0);
          setTileSlowFallback(false);
          mlMap.resize();
          if (mapRef.current) {
            syncVectorCamera(mapRef.current);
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
            preLoadErrors >= 2
          ) {
            triggerRasterFallback();
          }
        });

        mlMapRef.current = mlMap;
        mapRef.current.getContainer().classList.add('metroforge-vector-host');
        mapRef.current.attributionControl?.addAttribution(
          basemapMeta.attribution
        );
        latestRef.current.onAttachVectorCanvas?.(() =>
          mlMapRef.current ? mlMapRef.current.getCanvas() : null
        );
        mlMap.resize();
        syncVectorCamera(mapRef.current);
      } catch {
        triggerRasterFallback();
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      if (mlMapRef.current) {
        mlMapRef.current.remove();
        mlMapRef.current = null;
      }
      map.getContainer().classList.remove('metroforge-vector-host');
      map.attributionControl?.removeAttribution(basemapMeta.attribution);
      latestRef.current.onAttachVectorCanvas?.(null);
    };
  }, [basemapMeta, syncVectorCamera]);

  // 同步经纬辅助网格开关
  useEffect(() => {
    if (mapRef.current) {
      updateScaleAndGraticule(mapRef.current);
    }
  }, [layerVisibility.graticule, updateScaleAndGraticule]);

  // 同步预留行政分区边界容器
  useEffect(() => {
    const group = districtsLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!layerVisibility.districts) return;

    const overlays = RESERVED_DISTRICT_OVERLAYS.filter(
      (d) => d.city === cityPreset
    );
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
  }, [cityPreset, layerVisibility.districts, toDisplay]);

  // 同步轨道线路线段图层
  useEffect(() => {
    renderLinesLayer();
  }, [lines, stations, activeLineId, selection, renderLinesLayer]);

  // 选中区间时渲染可拖拽弯曲控制点（● 拖动/右键删除）与新增弯点（+ 拖动或点击弯曲）
  useEffect(() => {
    const handlesGroup = handlesLayerRef.current;
    if (!handlesGroup) return;
    handlesGroup.clearLayers();
    draggingWaypointRef.current = null;

    if (hideUiForScreenshot || selection?.kind !== 'segment') return;

    const line = lines.find((l) => l.id === selection.lineId);
    if (!line) return;
    const fromId = line.stationIds[selection.segmentIndex];
    const toId = line.stationIds[selection.segmentIndex + 1];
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
  }, [selection, lines, stations, hideUiForScreenshot, toDisplay, renderLinesLayer]);

  // 同步向量小列车位置与朝向（支持 60fps 平滑行进与停站提示）
  const syncTrainsLayer = useCallback(() => {
    const trainsGroup = trainsLayerRef.current;
    if (!trainsGroup) return;

    const {
      lines: curLines,
      stations: curStations,
      toDisplay: convertDisplay,
    } = latestRef.current;

    const samples = sampleTrainsOnNetwork(
      curLines,
      curStations,
      simMinutesRef.current ?? 440
    );

    const trainMap = trainMarkerByIdRef.current;
    const activeIds = new Set(samples.map((s) => s.trainId));

    for (const [tid, entry] of trainMap.entries()) {
      if (!activeIds.has(tid)) {
        trainsGroup.removeLayer(entry.marker);
        trainMap.delete(tid);
      }
    }

    for (const sample of samples) {
      const displayLatLng = convertDisplay(sample.position);
      const existing = trainMap.get(sample.trainId);
      if (!existing) {
        const marker = L.marker(displayLatLng, {
          pane: 'metro-trains-pane',
          icon: buildTrainIcon(sample.color, sample.bearingDeg, sample.isDwelling),
          interactive: false,
          zIndexOffset: 240,
        });
        marker.addTo(trainsGroup);
        trainMap.set(sample.trainId, {
          marker,
          color: sample.color,
          isDwelling: sample.isDwelling,
        });
      } else {
        existing.marker.setLatLng(displayLatLng);
        if (
          existing.color !== sample.color ||
          existing.isDwelling !== sample.isDwelling
        ) {
          existing.marker.setIcon(
            buildTrainIcon(sample.color, sample.bearingDeg, sample.isDwelling)
          );
          existing.color = sample.color;
          existing.isDwelling = sample.isDwelling;
        } else {
          const rotEl = existing.marker
            .getElement()
            ?.querySelector<HTMLElement>('[data-train-rot]');
          if (rotEl) {
            rotEl.style.transform = `rotate(${sample.bearingDeg.toFixed(1)}deg)`;
          }
        }
      }
    }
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
    if (simSpeed === 0) return;

    let rafId = 0;
    const loop = () => {
      syncTrainsLayer();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [simSpeed, lines, stations, basemapId, syncTrainsLayer]);

  // 同步车站节点 Marker（持久化实例以保证拖拽丝滑不中断）
  useEffect(() => {
    const markersGroup = markersLayerRef.current;
    if (!markersGroup) return;

    const existingMap = markerByIdRef.current;
    const activeIds = new Set(Object.keys(stations));

    // 移除已删除站点
    for (const [id, marker] of existingMap.entries()) {
      if (!activeIds.has(id)) {
        markersGroup.removeLayer(marker);
        existingMap.delete(id);
      }
    }

    // 新增或更新站点
    for (const station of Object.values(stations)) {
      const colors = stationLineMembership[station.id] ?? ['#64748b'];
      const isSelected =
        selection?.kind === 'station' && selection.stationId === station.id;
      const waiting = stationWaiting[station.id];
      const icon = buildStationIcon(station, colors, isSelected, waiting);
      const displayLatLng = toDisplay(station.position);

      let marker = existingMap.get(station.id);
      if (!marker) {
        marker = L.marker(displayLatLng, {
          icon,
          draggable: true,
          zIndexOffset: isSelected ? 500 : 100,
        });

        const stId = station.id;
        marker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          latestRef.current.onSelect({ kind: 'station', stationId: stId });
        });

        marker.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          latestRef.current.onDeleteStation(stId);
        });

        marker.on('dragstart', () => {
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
          latestRef.current.onMoveStation(
            stId,
            latestRef.current.fromDisplay(finalLatLng)
          );
        });

        marker.addTo(markersGroup);
        existingMap.set(station.id, marker);
      } else {
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelected ? 500 : 100);
        if (draggingRef.current?.stationId !== station.id) {
          marker.setLatLng(displayLatLng);
        }
      }
    }
  }, [
    stations,
    stationLineMembership,
    selection,
    stationWaiting,
    toDisplay,
    renderLinesLayer,
  ]);

  return (
    <div className="relative h-full w-full bg-white">
      <div
        ref={mlContainerRef}
        className="metroforge-ml-host"
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        className="relative z-10 h-full w-full"
        aria-label="轨道交通免费开源地形画布"
      />

      {/* 左下角：真实地面比例尺、经纬度坐标与操作说明 */}
      {!hideUiForScreenshot && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-[800] flex flex-col gap-1.5 text-xs text-slate-600">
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

          <div className="flex items-center gap-3 rounded-md border border-slate-200/90 bg-white/88 px-2.5 py-1 text-slate-700 shadow-sm backdrop-blur-md">
            <div className="flex items-center gap-2">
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
              {cursorGeo.lat.toFixed(4)}°N, {cursorGeo.lng.toFixed(4)}°E
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono-tabular text-slate-500">Z{zoomLevel}</span>
          </div>

          <p className="rounded-md border border-slate-200/80 bg-white/84 px-2.5 py-0.5 text-[11px] text-slate-500 shadow-xs backdrop-blur-md">
            左键双击增点 · 点击线段拖拽“+”或圆点可弯曲（右键删弯点） · 拖拽站点移位 · 滚轮缩放
          </p>
        </div>
      )}
    </div>
  );
};
