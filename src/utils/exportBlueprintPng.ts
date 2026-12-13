import type L from 'leaflet';
import {
  type BasemapSourceOption,
  CITY_PRESETS,
  RESERVED_DISTRICT_OVERLAYS,
} from '../data/defaultBlueprint';
import { segmentKey } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  GeoPoint,
  LayerVisibility,
  MetroLine,
  MetroStation,
  TileBasemapId,
} from '../types/metro';
import { wgs84ToGcj02 } from './geometry';

export interface ExportBlueprintPngResult {
  fileName: string;
  usedTileFallback: boolean;
  tileLoadedCount: number;
  tileTotalCount: number;
}

const TILE_CSS_FILTERS: Record<TileBasemapId, string> = {
  'esri-dark': 'brightness(1.32) contrast(1.18) saturate(0.85)',
  'amap-dark':
    'invert(1) hue-rotate(192deg) brightness(0.84) contrast(1.16) saturate(0.45)',
  'carto-dark': 'brightness(1.22) contrast(1.12)',
  'offline-blueprint': 'none',
};

function resolveTileUrl(
  template: string,
  subdomains: string[] | undefined,
  z: number,
  x: number,
  y: number
): string {
  const s =
    subdomains && subdomains.length > 0
      ? subdomains[Math.abs(x + y) % subdomains.length]
      : '';
  return template
    .replace('{s}', s)
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{r}', '');
}

function loadCorsImage(
  url: string,
  timeoutMs = 2400
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };

    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(null);
    };

    img.src = url;
  });
}

export async function exportCleanBlueprintPng(params: {
  map: L.Map;
  cityPreset: CityPresetId;
  basemapMeta: BasemapSourceOption;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  layerVisibility: LayerVisibility;
}): Promise<ExportBlueprintPngResult> {
  const { map, cityPreset, basemapMeta, lines, stations, layerVisibility } =
    params;

  const size = map.getSize();
  const width = Math.max(640, size.x);
  const height = Math.max(480, size.y);
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建高清绘图上下文');
  }

  ctx.scale(dpr, dpr);

  // 1. 深色蓝图底板
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  const zoom = Math.max(0, Math.round(map.getZoom()));
  const nwWorld = map.project(
    map.containerPointToLatLng([0, 0]),
    zoom
  );
  const seWorld = map.project(
    map.containerPointToLatLng([width, height]),
    zoom
  );
  const worldSpanX = Math.max(1, seWorld.x - nwWorld.x);
  const worldSpanY = Math.max(1, seWorld.y - nwWorld.y);
  const scaleX = width / worldSpanX;
  const scaleY = height / worldSpanY;

  let tileLoadedCount = 0;
  let tileTotalCount = 0;

  // 2. 尝试绘制当前可见底图切片（遵循跨源 CORS 安全策略）
  if (basemapMeta.url) {
    const tileMinX = Math.floor(nwWorld.x / 256);
    const tileMaxX = Math.floor((seWorld.x - 0.001) / 256);
    const tileMinY = Math.floor(nwWorld.y / 256);
    const tileMaxY = Math.floor((seWorld.y - 0.001) / 256);
    const maxTileIdx = Math.pow(2, zoom);

    const tileJobs: Array<{
      dx: number;
      dy: number;
      dw: number;
      dh: number;
      promise: Promise<HTMLImageElement | null>;
    }> = [];

    for (let tx = tileMinX; tx <= tileMaxX; tx += 1) {
      for (let ty = tileMinY; ty <= tileMaxY; ty += 1) {
        if (ty < 0 || ty >= maxTileIdx) continue;
        const wrappedX = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
        const url = resolveTileUrl(
          basemapMeta.url,
          basemapMeta.subdomains,
          zoom,
          wrappedX,
          ty
        );
        const dx = (tx * 256 - nwWorld.x) * scaleX;
        const dy = (ty * 256 - nwWorld.y) * scaleY;
        const dw = 256 * scaleX + 0.6;
        const dh = 256 * scaleY + 0.6;
        tileTotalCount += 1;
        tileJobs.push({ dx, dy, dw, dh, promise: loadCorsImage(url) });
      }
    }

    const loadedTiles = await Promise.all(tileJobs.map((j) => j.promise));
    ctx.save();
    ctx.filter = TILE_CSS_FILTERS[basemapMeta.id] ?? 'none';
    loadedTiles.forEach((img, idx) => {
      if (!img) return;
      tileLoadedCount += 1;
      const job = tileJobs[idx];
      ctx.drawImage(img, job.dx, job.dy, job.dw, job.dh);
    });
    ctx.restore();
  }

  const usedTileFallback = Boolean(basemapMeta.url) && tileLoadedCount === 0;

  const toCanvasPoint = (pt: GeoPoint): { x: number; y: number } => {
    const displayPt =
      basemapMeta.coordinateSystem === 'gcj02' ? wgs84ToGcj02(pt) : pt;
    const p = map.latLngToContainerPoint([displayPt.lat, displayPt.lng]);
    return { x: p.x, y: p.y };
  };

  // 3. 经纬网格（若用户开启或底图因跨域回退深色蓝图）
  if (layerVisibility.graticule || usedTileFallback || !basemapMeta.url) {
    const bounds = map.getBounds();
    const step = zoom >= 14 ? 0.01 : zoom >= 12 ? 0.02 : 0.05;
    const startLat = Math.floor(bounds.getSouth() / step) * step;
    const endLat = Math.ceil(bounds.getNorth() / step) * step;
    const startLng = Math.floor(bounds.getWest() / step) * step;
    const endLng = Math.ceil(bounds.getEast() / step) * step;

    ctx.save();
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.7)';
    ctx.lineWidth = 1;
    for (let lat = startLat; lat <= endLat; lat += step) {
      const a = map.latLngToContainerPoint([lat, bounds.getWest()]);
      const b = map.latLngToContainerPoint([lat, bounds.getEast()]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let lng = startLng; lng <= endLng; lng += step) {
      const a = map.latLngToContainerPoint([bounds.getSouth(), lng]);
      const b = map.latLngToContainerPoint([bounds.getNorth(), lng]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. 分区轮廓
  if (layerVisibility.districts) {
    const overlays = RESERVED_DISTRICT_OVERLAYS.filter(
      (d) => d.city === cityPreset
    );
    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.fillStyle = 'rgba(30, 41, 59, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 5]);
    for (const district of overlays) {
      if (district.coordinates.length < 3) continue;
      ctx.beginPath();
      district.coordinates.forEach((coord, i) => {
        const p = toCanvasPoint(coord);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. 绘制地铁线路线段（含套管描边与高架/地面虚线样式）
  const stationLineColors: Record<string, string[]> = {};
  for (const line of lines) {
    const uniq = new Set(line.stationIds);
    for (const sid of uniq) {
      if (!stationLineColors[sid]) stationLineColors[sid] = [];
      stationLineColors[sid].push(line.color);
    }

    for (let i = 0; i < line.stationIds.length - 1; i += 1) {
      const fromId = line.stationIds[i];
      const toId = line.stationIds[i + 1];
      const stA = stations[fromId];
      const stB = stations[toId];
      if (!stA || !stB) continue;

      const pA = toCanvasPoint(stA.position);
      const pB = toCanvasPoint(stB.position);
      const segMeta =
        line.segmentMeta[segmentKey(fromId, toId)] ??
        line.segmentMeta[segmentKey(toId, fromId)];
      const align = segMeta?.alignment ?? 'underground';

      // 深色底框套管
      ctx.save();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.lineWidth = 8.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      ctx.restore();

      // 线路主色彩芯线
      ctx.save();
      ctx.strokeStyle = line.color;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      if (align === 'elevated') ctx.setLineDash([10, 6]);
      else if (align === 'at-grade') ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 6. 绘制站点圆点与高对比站名标签
  for (const station of Object.values(stations)) {
    const colors = stationLineColors[station.id] ?? ['#94a3b8'];
    const isInterchange = colors.length > 1;
    const ringColor = colors[0];
    const pt = toCanvasPoint(station.position);

    if (pt.x < -80 || pt.x > width + 80 || pt.y < -80 || pt.y > height + 80) {
      continue;
    }

    const radius = isInterchange ? 7.5 : 6;

    ctx.save();
    if (isInterchange) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius + 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = ringColor;
    ctx.stroke();

    // 站名文字描边 + 填充
    ctx.font =
      '600 12px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const labelY = pt.y - (isInterchange ? 13 : 11);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0f172a';
    ctx.strokeText(station.name, pt.x, labelY);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(station.name, pt.x, labelY);
    ctx.restore();
  }

  // 7. 右下角轻量蓝图铭牌（无操作按钮）
  const cityLabel = CITY_PRESETS[cityPreset].name;
  const stampText = `MetroForge · ${cityLabel}轨道交通蓝图 · ${lines.length} 条线路 · ${Object.keys(stations).length} 座车站`;
  ctx.save();
  ctx.font =
    '500 11px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
  const textMetrics = ctx.measureText(stampText);
  const boxW = textMetrics.width + 20;
  const boxH = 26;
  const boxX = width - boxW - 16;
  const boxY = height - boxH - 16;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stampText, boxX + 10, boxY + boxH / 2);
  ctx.restore();

  // 8. 自动触发高清 PNG 下载
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) {
    throw new Error('生成 PNG 图片数据失败');
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const fileName = `metroforge-${cityPreset}-${now.getFullYear()}${pad(
    now.getMonth() + 1
  )}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.png`;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

  return {
    fileName,
    usedTileFallback,
    tileLoadedCount,
    tileTotalCount,
  };
}
