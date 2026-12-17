import { useCallback, useRef, useState } from 'react';
import L from 'leaflet';
import { CITY_BOUNDS_DELTA, CITY_PRESETS } from '../data/defaultBlueprint';
import type { CityPresetId, GeoPoint, MapViewportState } from '../types/metro';
import { wgs84ToGcj02 } from '../utils/geometry';

export function useViewport(initialCity: CityPresetId = 'shanghai') {
  const preset = CITY_PRESETS[initialCity] ?? CITY_PRESETS.shanghai;
  const mapRef = useRef<L.Map | null>(null);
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
    mapRef.current?.zoomIn();
  }, []);

  const zoomOut = useCallback(() => {
    mapRef.current?.zoomOut();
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
    vectorCanvasGetterRef,
    attachVectorCanvas,
    syncFromMap,
    zoomIn,
    zoomOut,
    flyToCity,
    flyToLocation,
  };
}
