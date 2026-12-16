import type L from 'leaflet';
import {
  type BasemapSourceOption,
  CITY_PRESETS,
  RESERVED_DISTRICT_OVERLAYS,
} from '../data/defaultBlueprint';
import type {
  CityPresetId,
  GeoPoint,
  LayerVisibility,
  MetroLine,
  MetroStation,
} from '../types/metro';
import { sampleSegmentCurve } from './geometry';
import {
  getLineSections,
  getLineUniqueStationIds,
  isSegmentOperational,
  resolveLineSegmentMeta,
} from './lineSections';

export interface ExportBlueprintPngResult {
  fileName: string;
  usedTileFallback: boolean;
  tileLoadedCount: number;
  tileTotalCount: number;
}

export async function exportCleanBlueprintPng(params: {
  map: L.Map;
  cityPreset: CityPresetId;
  basemapMeta: BasemapSourceOption;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  layerVisibility: LayerVisibility;
  getVectorCanvas?: () => HTMLCanvasElement | null;
}): Promise<ExportBlueprintPngResult> {
  const {
    map,
    cityPreset,
    basemapMeta,
    lines,
    stations,
    layerVisibility,
    getVectorCanvas,
  } = params;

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

  // 1. 纯白规划画布底色
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const zoom = Math.max(0, Math.round(map.getZoom()));
  let tileLoadedCount = 0;
  let tileTotalCount = 0;
  let vectorDrawn = false;

  if (basemapMeta.id === 'osm-standard' && getVectorCanvas) {
    const vecCanvas = getVectorCanvas();
    if (vecCanvas && vecCanvas.width > 0 && vecCanvas.height > 0) {
      try {
        ctx.drawImage(vecCanvas, 0, 0, width, height);
        vectorDrawn = true;
        tileLoadedCount = 1;
        tileTotalCount = 1;
      } catch {
        vectorDrawn = false;
      }
    }
  }

  const usedTileFallback =
    !vectorDrawn && Boolean(basemapMeta.url) && tileLoadedCount === 0;

  const toCanvasPoint = (pt: GeoPoint): { x: number; y: number } => {
    const p = map.latLngToContainerPoint([pt.lat, pt.lng]);
    return { x: p.x, y: p.y };
  };

  // 2. 经纬网格（仅在用户手动开启时绘制）
  if (layerVisibility.graticule) {
    const bounds = map.getBounds();
    const step = zoom >= 14 ? 0.01 : zoom >= 12 ? 0.02 : 0.05;
    const startLat = Math.floor(bounds.getSouth() / step) * step;
    const endLat = Math.ceil(bounds.getNorth() / step) * step;
    const startLng = Math.floor(bounds.getWest() / step) * step;
    const endLng = Math.ceil(bounds.getEast() / step) * step;

    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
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
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    for (const district of overlays) {
      if (district.coordinates.length < 3) continue;
      ctx.beginPath();
      district.coordinates.forEach((coord, i) => {
        const p = toCanvasPoint(coord);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. 绘制地铁线路线段（含多区段、套管描边与高架/地面/在建虚线样式）
  const stationLineColors: Record<string, string[]> = {};
  for (const line of lines) {
    const uniq = getLineUniqueStationIds(line);
    for (const sid of uniq) {
      if (!stationLineColors[sid]) stationLineColors[sid] = [];
      stationLineColors[sid].push(line.color);
    }

    for (const sec of getLineSections(line)) {
      for (let i = 0; i < sec.length - 1; i += 1) {
        const fromId = sec[i];
        const toId = sec[i + 1];
        const stA = stations[fromId];
        const stB = stations[toId];
        if (!stA || !stB) continue;

        const segMeta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
        const underConstruction = !isSegmentOperational(segMeta);
        const align = segMeta.alignment;
        const curveCanvasPts = sampleSegmentCurve(
          stA.position,
          stB.position,
          segMeta.waypoints
        ).map((pt) => toCanvasPoint(pt));

        const traceCurve = () => {
          ctx.beginPath();
          curveCanvasPts.forEach((p, idx) => {
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
        };

        // 浅色底图白色套管描边
        ctx.save();
        ctx.strokeStyle = underConstruction
          ? 'rgba(255, 255, 255, 0.72)'
          : 'rgba(255, 255, 255, 0.94)';
        ctx.lineWidth = 8.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        traceCurve();
        ctx.stroke();
        ctx.restore();

        // 线路主色彩芯线
        ctx.save();
        ctx.strokeStyle = line.color;
        ctx.globalAlpha = underConstruction ? 0.55 : 1;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (underConstruction) ctx.setLineDash([7, 6]);
        else if (align === 'elevated') ctx.setLineDash([10, 6]);
        else if (align === 'at-grade') ctx.setLineDash([4, 5]);
        traceCurve();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 6. 绘制站点圆点 / 换乘胶囊与高对比站名标签
  for (const station of Object.values(stations)) {
    const colors = stationLineColors[station.id] ?? [];
    const isUnserved = colors.length === 0;
    const isInterchange = colors.length > 1;
    const pt = toCanvasPoint(station.position);

    if (pt.x < -80 || pt.x > width + 80 || pt.y < -80 || pt.y > height + 80) {
      continue;
    }

    ctx.save();
    let labelOffsetTop = 11;

    if (isInterchange) {
      const displayColors = colors.slice(0, 4);
      const dotDiameter = 8;
      const dotGap = 3;
      const padX = 4.5;
      const padY = 3.5;
      const capW =
        displayColors.length * dotDiameter +
        (displayColors.length - 1) * dotGap +
        padX * 2;
      const capH = dotDiameter + padY * 2;
      const capX = pt.x - capW / 2;
      const capY = pt.y - capH / 2;
      labelOffsetTop = capH / 2 + 5;

      // 白色外晕
      ctx.beginPath();
      ctx.roundRect(capX - 1.5, capY - 1.5, capW + 3, capH + 3, (capH + 3) / 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();

      // 换乘白底胶囊与深灰描边
      ctx.beginPath();
      ctx.roundRect(capX, capY, capW, capH, capH / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#334155';
      ctx.stroke();

      // 各接入线路色点
      displayColors.forEach((c, idx) => {
        const cx = capX + padX + dotDiameter / 2 + idx * (dotDiameter + dotGap);
        ctx.beginPath();
        ctx.arc(cx, pt.y, dotDiameter / 2, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
    } else if (isUnserved) {
      const radius = 5.5;
      labelOffsetTop = 10;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#94a3b8';
      ctx.stroke();
    } else {
      const radius = 6;
      const ringColor = colors[0];
      labelOffsetTop = 11;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius + 1.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = ringColor;
      ctx.stroke();
    }

    // 站名白色微光描边 + 深色/灰调填充
    ctx.font =
      '600 12px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const labelY = pt.y - labelOffsetTop;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.strokeText(station.name, pt.x, labelY);
    ctx.fillStyle = isUnserved ? '#475569' : '#0f172a';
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
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.9)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#334155';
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
