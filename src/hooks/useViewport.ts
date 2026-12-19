import { useCallback, useRef, useState } from 'react';
import L from 'leaflet';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CITY_BOUNDS_DELTA, CITY_PRESETS } from '../data/defaultBlueprint';
import type {
  CityPresetId,
  GeoPoint,
  MapCameraDimension,
  MapViewportState,
} from '../types/metro';
import { wgs84ToGcj02 } from '../utils/geometry';

export function useViewport(initialCity: CityPresetId = 'shanghai') {
  const preset = CITY_PRESETS[initialCity] ?? CITY_PRESETS.shanghai;
  const mapRef = useRef<L.Map | null>(null);
  const vectorMapRef = useRef<MapLibreMap | null>(null);
  const cameraDimensionRef = useRef<MapCameraDimension>('2d');
  const vectorCanvasGetterRef = useRef<(() => HTMLCanvasElement | null) | null>(
    null
  );

  const [viewport, setViewport] = useState<MapViewportState>({
    center: preset.center,
    zoom: preset.zoom,
  });

  const attachMap = useCallback((map: L.Map | null) => {
    mapRef.current = map;
  }, []);

  const attachVectorMap = useCallback((mlMap: MapLibreMap | null) => {
    vectorMapRef.current = mlMap;
  }, []);

  const setActiveCameraDimension = useCallback((dim: MapCameraDimension) => {
    cameraDimensionRef.current = dim;
  }, []);

  const attachVectorCanvas = useCallback(
    (getter: (() => HTMLCanvasElement | null) | null) => {
      vectorCanvasGetterRef.current = getter;
    },
    []
  );

  const syncFromMap = useCallback((center: GeoPoint, zoom: number) => {
    setViewport({ center, zoom });
  }, []);

  const zoomIn = useCallback(() => {
    if (cameraDimensionRef.current === '2.5d' && vectorMapRef.current) {
      vectorMapRef.current.zoomIn({ duration: 220 });
      return;
    }
    mapRef.current?.zoomIn();
  }, []);

  const zoomOut = useCallback(() => {
    if (cameraDimensionRef.current === '2.5d' && vectorMapRef.current) {
      vectorMapRef.current.zoomOut({ duration: 220 });
      return;
    }
    mapRef.current?.zoomOut();
  }, []);

  const panToLocation = useCallback((center: GeoPoint) => {
    if (cameraDimensionRef.current === '2.5d' && vectorMapRef.current) {
      vectorMapRef.current.easeTo({
        center: [center.lng, center.lat],
        duration: 420,
      });
      return;
    }
    mapRef.current?.panTo([center.lat, center.lng], { animate: true });
  }, []);

  const flyToLocation = useCallback(
    (center: GeoPoint, zoom = 12, useGcj02 = false) => {
      const displayCenter = useGcj02 ? wgs84ToGcj02(center) : center;
      const swWgs: GeoPoint = {
        lat: center.lat - CITY_BOUNDS_DELTA.lat,
        lng: center.lng - CITY_BOUNDS_DELTA.lng,
      };
      const neWgs: GeoPoint = {
        lat: center.lat + CITY_BOUNDS_DELTA.lat,
        lng: center.lng + CITY_BOUNDS_DELTA.lng,
      };
      const sw = useGcj02 ? wgs84ToGcj02(swWgs) : swWgs;
      const ne = useGcj02 ? wgs84ToGcj02(neWgs) : neWgs;

      setViewport({ center, zoom });
      if (mapRef.current) {
        mapRef.current.setMaxBounds(
          L.latLngBounds([sw.lat, sw.lng], [ne.lat, ne.lng])
        );
        mapRef.current.setView([displayCenter.lat, displayCenter.lng], zoom, {
          animate: false,
        });
      }
      if (cameraDimensionRef.current === '2.5d' && vectorMapRef.current) {
        vectorMapRef.current.easeTo({
          center: [displayCenter.lng, displayCenter.lat],
          zoom: Math.max(0, zoom - 1),
          duration: 480,
        });
      }
    },
    []
  );

  const flyToCity = useCallback(
    (cityId: CityPresetId, useGcj02 = false) => {
      const target = CITY_PRESETS[cityId];
      flyToLocation(target.center, target.zoom, useGcj02);
    },
    [flyToLocation]
  );

  return {
    viewport,
    mapRef,
    attachMap,
    attachVectorMap,
    setActiveCameraDimension,
    vectorCanvasGetterRef,
    attachVectorCanvas,
    syncFromMap,
    zoomIn,
    zoomOut,
    panToLocation,
    flyToCity,
    flyToLocation,
  };
}
