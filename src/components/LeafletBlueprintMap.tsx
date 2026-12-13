import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  BASEMAP_SOURCES,
  CITY_BOUNDS_DELTA,
  CITY_PRESETS,
  MAX_CITY_ZOOM,
  MIN_CITY_ZOOM,
  RESERVED_DISTRICT_OVERLAYS,
} from '../data/defaultBlueprint';
import { segmentKey } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  GeoPoint,
  LayerVisibility,
  MetroLine,
  MetroStation,
  SelectionTarget,
  SimSpeed,
  TileBasemapId,
} from '../types/metro';
import { gcj02ToWgs84, wgs84ToGcj02 } from '../utils/geometry';
import {
  sampleTrainsOnNetwork,
  type StationWaitingMetrics,
} from '../utils/trainSimulation';

const DARK_FALLBACK_TILE_URL =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#0f172a"/></svg>'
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
  const ringColor = lineColors[0] ?? '#94a3b8';
  const dotSize = isInterchange ? 16 : 13;

  let outerRing = isInterchange
    ? 'box-shadow: 0 0 0 2px #f8fafc, 0 0 0 4px #0f172a;'
    : 'box-shadow: 0 1px 4px rgba(15,23,42,0.85);';

  if (waiting?.status === 'overloaded') {
    outerRing =
      'box-shadow: 0 0 0 2px #0f172a, 0 0 0 4.5px rgba(244,63,94,0.9), 0 0 10px rgba(244,63,94,0.45);';
  } else if (waiting?.status === 'busy') {
    outerRing =
      'box-shadow: 0 0 0 2px #0f172a, 0 0 0 3.5px rgba(251,191,36,0.75);';
  }

  if (isSelected) {
    outerRing =
      'box-shadow: 0 0 0 3px rgba(56,189,248,0.88), 0 0 10px rgba(15,23,42,0.9);';
  }

  const safeName = escapeHtml(station.name);
  const crowdBadge =
    waiting?.status === 'overloaded'
      ? `<div style="margin-top:2px;padding:0 4px;border-radius:3px;background:rgba(136,19,55,0.9);border:1px solid rgba(251,113,133,0.65);font-size:9px;line-height:1.3;font-weight:600;color:#fecdd3;white-space:nowrap;pointer-events:none;">候车拥挤</div>`
      : '';

  return L.divIcon({
    className: 'metro-station-div-icon',
    iconSize: [140, 56],
    iconAnchor: [70, 28],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
        <div style="
          margin-bottom:4px;
          padding:1px 4px;
          font-size:11px;
          line-height:1.2;
          font-weight:600;
          color:${isSelected ? '#7dd3fc' : '#f1f5f9'};
          text-shadow:0 1px 3px #0f172a, 0 0 4px #0f172a, 1px 0 2px #0f172a, -1px 0 2px #0f172a;
          white-space:nowrap;
          pointer-events:none;
        ">${safeName}</div>
        <div style="
          width:${dotSize}px;
          height:${dotSize}px;
          border-radius:9999px;
          background:#f8fafc;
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
  const fill = isDwelling ? '#ffffff' : '#f8fafc';
  const ring = isDwelling
    ? `filter: drop-shadow(0 0 4px ${color}) drop-shadow(0 1px 2px rgba(15,23,42,0.95));`
    : 'filter: drop-shadow(0 1px 3px rgba(15,23,42,0.95));';
  return `
    <div data-train-rot style="width:20px;height:12px;display:flex;align-items:center;justify-content:center;transform:rotate(${bearingDeg.toFixed(
      1
    )}deg);transform-origin:center center;${ring}">
      <svg width="20" height="10" viewBox="0 0 20 10" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="18" height="8" rx="3.5" fill="${fill}" stroke="#0f172a" stroke-width="1.4"/>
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
  onSyncFromMap,
  stations,
  lines,
  activeLineId,
  selection,
  onSelect,
  onAddOrInsertStation,
  onMoveStation,
  onDeleteStation,
  layerVisibility,
  simSpeed,
  simMinutesRef,
  stationWaiting,
  hideUiForScreenshot = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const districtsLayerRef = useRef<L.LayerGroup | null>(null);
  const graticuleLayerRef = useRef<L.LayerGroup | null>(null);
  const linesLayerRef = useRef<L.LayerGroup | null>(null);
  const trainsLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const markerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const trainMarkerByIdRef = useRef<
    Map<string, { marker: L.Marker; color: string; isDwelling: boolean }>
  >(new Map());
  const draggingRef = useRef<{ stationId: string; latLng: L.LatLng } | null>(null);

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
    (pt: GeoPoint): L.LatLngExpression => {
      const converted =
        basemapMeta.coordinateSystem === 'gcj02' ? wgs84ToGcj02(pt) : pt;
      return [converted.lat, converted.lng];
    },
    [basemapMeta.coordinateSystem]
  );

  const fromDisplay = useCallback(
    (latLng: L.LatLng): GeoPoint => {
      const raw = { lat: latLng.lat, lng: latLng.lng };
      return basemapMeta.coordinateSystem === 'gcj02' ? gcj02ToWgs84(raw) : raw;
    },
    [basemapMeta.coordinateSystem]
  );

  // 用 ref 保存最新状态与回调，避免 Leaflet 原生事件监听读到过期闭包
  const latestRef = useRef({
    stations,
    lines,
    activeLineId,
    selection,
    basemapMeta,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onMoveStation,
    onDeleteStation,
    onSyncFromMap,
    layerVisibility,
  });

  latestRef.current = {
    stations,
    lines,
    activeLineId,
    selection,
    basemapMeta,
    toDisplay,
    fromDisplay,
    onSelect,
    onAddOrInsertStation,
    onMoveStation,
    onDeleteStation,
    onSyncFromMap,
    layerVisibility,
  };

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
          color: '#1e293b',
          weight: 1,
          opacity: 0.55,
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
          color: '#1e293b',
          weight: 1,
          opacity: 0.55,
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
      onSelect: selectFn,
    } = latestRef.current;

    const getDisplayPos = (st: MetroStation): L.LatLngExpression => {
      if (draggingRef.current?.stationId === st.id) {
        return draggingRef.current.latLng;
      }
      return convertDisplay(st.position);
    };

    for (const line of curLines) {
      const isActive = line.id === curActiveLineId;
      for (let idx = 0; idx < line.stationIds.length - 1; idx += 1) {
        const fromId = line.stationIds[idx];
        const toId = line.stationIds[idx + 1];
        const fromSt = curStations[fromId];
        const toSt = curStations[toId];
        if (!fromSt || !toSt) continue;

        const pts: L.LatLngExpression[] = [
          getDisplayPos(fromSt),
          getDisplayPos(toSt),
        ];

        const segMeta = line.segmentMeta[segmentKey(fromId, toId)];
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
            color: '#38bdf8',
            weight: baseWeight + 8,
            opacity: 0.75,
            lineCap: 'round',
            interactive: false,
          }).addTo(group);
        }

        // 深色套管描边
        L.polyline(pts, {
          pane: 'metro-lines-pane',
          color: '#0f172a',
          weight: baseWeight + 3,
          opacity: 0.95,
          lineCap: 'round',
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
    (targetCity: CityPresetId, isGcj02: boolean): L.LatLngBounds => {
      const center = CITY_PRESETS[targetCity].center;
      const swWgs: GeoPoint = {
        lat: center.lat - CITY_BOUNDS_DELTA.lat,
        lng: center.lng - CITY_BOUNDS_DELTA.lng,
      };
      const neWgs: GeoPoint = {
        lat: center.lat + CITY_BOUNDS_DELTA.lat,
        lng: center.lng + CITY_BOUNDS_DELTA.lng,
      };
      const sw = isGcj02 ? wgs84ToGcj02(swWgs) : swWgs;
      const ne = isGcj02 ? wgs84ToGcj02(neWgs) : neWgs;
      return L.latLngBounds([sw.lat, sw.lng], [ne.lat, ne.lng]);
    },
    []
  );

  const initConfigRef = useRef({
    cityPreset,
    center: initialCenter,
    zoom: Math.max(MIN_CITY_ZOOM, Math.min(MAX_CITY_ZOOM, initialZoom)),
    coordinateSystem: basemapMeta.coordinateSystem,
  });

  // 初始化 Leaflet 地图实例（仅挂载时创建一次，锁定单一城市尺度与初始市区视角）
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const {
      cityPreset: startCity,
      center: startCenter,
      zoom: startZoom,
      coordinateSystem: startSys,
    } = initConfigRef.current;
    const isGcj = startSys === 'gcj02';
    const displayStart = isGcj ? wgs84ToGcj02(startCenter) : startCenter;
    const initialBounds = computeCityBounds(startCity, isGcj);

    const map = L.map(el, {
      center: [displayStart.lat, displayStart.lng],
      zoom: startZoom,
      minZoom: MIN_CITY_ZOOM,
      maxZoom: MAX_CITY_ZOOM,
      maxBounds: initialBounds,
      maxBoundsViscosity: 0.9,
      zoomControl: false,
      doubleClickZoom: false,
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

    districtsLayerRef.current = L.layerGroup().addTo(map);
    graticuleLayerRef.current = L.layerGroup().addTo(map);
    linesLayerRef.current = L.layerGroup().addTo(map);
    trainsLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;
    onAttachMap(map);

    requestAnimationFrame(() => {
      if (mapRef.current) {
        mapRef.current.invalidateSize();
        updateScaleAndGraticule(mapRef.current);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current) {
        mapRef.current.invalidateSize();
        updateScaleAndGraticule(mapRef.current);
      }
    });
    resizeObserver.observe(el);

    map.on('moveend zoomend', () => {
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
          const fromSt = curStations[line.stationIds[idx]];
          const toSt = curStations[line.stationIds[idx + 1]];
          if (!fromSt || !toSt) continue;

          const pA = map.latLngToContainerPoint(L.latLng(convertDisplay(fromSt.position)));
          const pB = map.latLngToContainerPoint(L.latLng(convertDisplay(toSt.position)));
          const dist = L.LineUtil.pointToSegmentDistance(clickPt, pA, pB);

          if (dist <= 14 && (!bestSegment || dist < bestSegment.dist)) {
            const projectedPt = L.LineUtil.closestPointOnSegment(clickPt, pA, pB);
            bestSegment = {
              lineId: line.id,
              segmentIndex: idx,
              dist,
              projectedLatLng: map.containerPointToLatLng(projectedPt),
            };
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
      markersMap.clear();
      trainsMap.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [computeCityBounds, onAttachMap, updateScaleAndGraticule]);

  const prevCoordSystemRef = useRef<'wgs84' | 'gcj02'>(basemapMeta.coordinateSystem);

  // 同步当前城市的单城规划边界（随城市预设及坐标系切换实时更新）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextBounds = computeCityBounds(
      cityPreset,
      basemapMeta.coordinateSystem === 'gcj02'
    );
    map.setMaxBounds(nextBounds);
  }, [basemapMeta.coordinateSystem, cityPreset, computeCityBounds]);

  // 切换底图图砖来源（含加载失败时的暗色备援底色）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (prevCoordSystemRef.current !== basemapMeta.coordinateSystem) {
      const prevSystem = prevCoordSystemRef.current;
      const rawCenter = map.getCenter();
      const canonicalCenter =
        prevSystem === 'gcj02'
          ? gcj02ToWgs84({ lat: rawCenter.lat, lng: rawCenter.lng })
          : { lat: rawCenter.lat, lng: rawCenter.lng };
      const nextCenter =
        basemapMeta.coordinateSystem === 'gcj02'
          ? wgs84ToGcj02(canonicalCenter)
          : canonicalCenter;
      prevCoordSystemRef.current = basemapMeta.coordinateSystem;
      map.setView([nextCenter.lat, nextCenter.lng], map.getZoom(), { animate: false });
    }

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    setTileIssueCount(0);
    setTileSlowFallback(false);

    if (!basemapMeta.url) {
      return;
    }

    let anyTileLoaded = false;
    const slowTimer = window.setTimeout(() => {
      if (!anyTileLoaded) {
        setTileSlowFallback(true);
      }
    }, 4500);

    const tileOptions: L.TileLayerOptions = {
      maxNativeZoom: basemapMeta.maxNativeZoom,
      maxZoom: MAX_CITY_ZOOM,
      attribution: basemapMeta.attribution,
      errorTileUrl: DARK_FALLBACK_TILE_URL,
      className: basemapMeta.tileClassName ?? '',
    };
    if (basemapMeta.subdomains && basemapMeta.subdomains.length > 0) {
      tileOptions.subdomains = basemapMeta.subdomains;
    }

    const layer = L.tileLayer(basemapMeta.url, tileOptions);

    layer.on('tileerror', () => {
      setTileIssueCount((c) => c + 1);
    });
    layer.on('tileload', () => {
      anyTileLoaded = true;
      window.clearTimeout(slowTimer);
      setTileIssueCount(0);
      setTileSlowFallback(false);
    });

    layer.addTo(map);
    tileLayerRef.current = layer;

    return () => {
      window.clearTimeout(slowTimer);
    };
  }, [basemapMeta]);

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
        color: '#334155',
        weight: 1.2,
        dashArray: '6 5',
        fillColor: '#1e293b',
        fillOpacity: 0.1,
        interactive: false,
      }).addTo(group);
    }
  }, [cityPreset, layerVisibility.districts, toDisplay]);

  // 同步轨道线路线段图层
  useEffect(() => {
    renderLinesLayer();
  }, [lines, stations, activeLineId, selection, basemapId, renderLinesLayer]);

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
    const attrEl = map
      .getContainer()
      .querySelector<HTMLElement>('.leaflet-control-attribution');
    if (attrEl) {
      attrEl.style.display = hideUiForScreenshot ? 'none' : '';
    }
  }, [hideUiForScreenshot]);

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
      const colors = stationLineMembership[station.id] ?? ['#94a3b8'];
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
    <div className="relative h-full w-full bg-[#0f172a]">
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label="轨道交通开源底图工作台"
      />

      {/* 左下角：真实地面比例尺、经纬度坐标与操作说明 */}
      {!hideUiForScreenshot && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-[800] flex flex-col gap-1.5 text-xs text-slate-400">
          {(tileIssueCount >= 3 || tileSlowFallback) &&
            basemapId !== 'offline-blueprint' && (
              <div className="pointer-events-auto inline-flex items-center gap-2 rounded-md border border-slate-700/80 bg-[#131d31]/95 px-2.5 py-1 text-[11px] text-slate-300 shadow">
                <span>部分图砖加载较慢或受限，已启用深色备援底色</span>
              {basemapId !== 'amap-dark' && (
                <button
                  type="button"
                  onClick={() => onChangeBasemap('amap-dark')}
                  className="text-sky-400 hover:text-sky-300 underline cursor-pointer"
                >
                  切换高德大陆路网
                </button>
              )}
              <button
                type="button"
                onClick={() => onChangeBasemap('offline-blueprint')}
                className="text-slate-400 hover:text-slate-200 underline cursor-pointer"
              >
                纯暗色底板
              </button>
            </div>
          )}

          <div className="flex items-center gap-3 rounded-md bg-[#0f172a]/75 px-2.5 py-1 backdrop-blur-xs">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-1.5 border-b border-l border-r border-slate-300"
                style={{ width: `${scaleInfo.barPx}px` }}
              />
              <span className="font-mono-tabular text-slate-200">
                {scaleInfo.label}
              </span>
            </div>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="font-mono-tabular text-slate-300">
              {cursorGeo.lat.toFixed(4)}°N, {cursorGeo.lng.toFixed(4)}°E
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="font-mono-tabular text-slate-400">Z{zoomLevel}</span>
          </div>

          <p className="rounded-md bg-[#0f172a]/65 px-2.5 py-0.5 text-[11px] text-slate-400/95 backdrop-blur-xs">
            左键双击增点 · 拖拽节点移位 · 右键删点 · 点击线段或站点查看属性 · 滚轮缩放 · 拖拽平移
          </p>
        </div>
      )}
    </div>
  );
};
