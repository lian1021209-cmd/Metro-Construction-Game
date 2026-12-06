import React, { useMemo } from 'react';
import { CityMap, Station, TrackSegment, TransitLine } from '../types/game';
import { evalSegmentElevationAt, pixelsToKmAt } from '../engine/simulation';

interface LineElevationProfileProps {
  map: CityMap;
  line: TransitLine;
  stations: Station[];
  segments: TrackSegment[];
  compact?: boolean;
  highlightStationId?: string;
}

export const LineElevationProfile: React.FC<LineElevationProfileProps> = ({
  map,
  line,
  stations,
  segments,
  compact = false,
  highlightStationId,
}) => {
  const profile = useMemo(() => {
    const stMap = new Map(stations.map((s) => [s.id, s]));
    const segMap = new Map<string, TrackSegment>();
    for (const seg of segments) {
      segMap.set(`${seg.fromStationId}_${seg.toStationId}`, seg);
      segMap.set(`${seg.toStationId}_${seg.fromStationId}`, seg);
    }

    const orderedStations = line.stationIds
      .map((id) => stMap.get(id))
      .filter((s): s is Station => Boolean(s));

    if (orderedStations.length < 2) {
      return null;
    }

    const samples: Array<{
      distKm: number;
      railM: number;
      groundM: number;
      isWater: boolean;
    }> = [];
    const stationMarkers: Array<{
      id: string;
      name: string;
      distKm: number;
      railM: number;
      groundM: number;
      depth: string;
    }> = [];
    const crossingTags = new Set<string>();

    let cumKm = 0;
    let maxGrade = 0;

    for (let i = 0; i < orderedStations.length - 1; i++) {
      const a = orderedStations[i];
      const b = orderedStations[i + 1];
      const seg = segMap.get(`${a.id}_${b.id}`);
      const segKm = Math.max(
        0.35,
        pixelsToKmAt(seg?.length ?? Math.hypot(b.x - a.x, b.y - a.y), map, (a.y + b.y) / 2)
      );

      if (seg?.maxGradePercent && seg.maxGradePercent > maxGrade) {
        maxGrade = seg.maxGradePercent;
      }
      if (seg?.crossingLabel) crossingTags.add(seg.crossingLabel);

      const isReversed = seg ? seg.fromStationId === b.id && seg.toStationId === a.id : false;
      const steps = 10;
      for (let s = 0; s <= steps; s++) {
        if (i > 0 && s === 0) continue;
        const frac = s / steps;
        const evalT = isReversed ? 1 - frac : frac;
        const st0 = isReversed ? b : a;
        const st1 = isReversed ? a : b;
        const ev = evalSegmentElevationAt(map, st0, st1, seg, evalT);
        const distKm = cumKm + segKm * frac;
        if (Math.abs(ev.slope * 100) > maxGrade) {
          maxGrade = Math.abs(ev.slope * 100);
        }
        samples.push({
          distKm,
          railM: ev.absElevM,
          groundM: ev.groundElevM,
          isWater: ev.groundElevM <= -1.5,
        });
        if (s === 0) {
          stationMarkers.push({
            id: a.id,
            name: a.name,
            distKm,
            railM: ev.absElevM,
            groundM: ev.groundElevM,
            depth: a.depth,
          });
        }
        if (i === orderedStations.length - 2 && s === steps) {
          stationMarkers.push({
            id: b.id,
            name: b.name,
            distKm,
            railM: ev.absElevM,
            groundM: ev.groundElevM,
            depth: b.depth,
          });
        }
      }
      cumKm += segKm;
    }

    if (stationMarkers.length > 0 && samples.length > 0) {
      // Ensure intermediate station markers are also recorded cleanly
      let runningKm = 0;
      const fullMarkers: typeof stationMarkers = [];
      for (let i = 0; i < orderedStations.length; i++) {
        const st = orderedStations[i];
        if (i > 0) {
          const prev = orderedStations[i - 1];
          const seg = segMap.get(`${prev.id}_${st.id}`);
          runningKm += Math.max(
            0.35,
            pixelsToKmAt(seg?.length ?? Math.hypot(st.x - prev.x, st.y - prev.y), map, (prev.y + st.y) / 2)
          );
        }
        const nearest = samples.reduce((best, cur) =>
          Math.abs(cur.distKm - runningKm) < Math.abs(best.distKm - runningKm) ? cur : best
        );
        fullMarkers.push({
          id: st.id,
          name: st.name,
          distKm: runningKm,
          railM: nearest.railM,
          groundM: nearest.groundM,
          depth: st.depth,
        });
      }
      return {
        samples,
        stations: fullMarkers,
        totalKm: cumKm,
        maxGrade: Number(maxGrade.toFixed(1)),
        crossingTags: Array.from(crossingTags),
      };
    }

    return {
      samples,
      stations: stationMarkers,
      totalKm: cumKm,
      maxGrade: Number(maxGrade.toFixed(1)),
      crossingTags: Array.from(crossingTags),
    };
  }, [map, line.stationIds, stations, segments]);

  if (!profile) {
    return (
      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 text-center">
        至少連接 2 座車站後，將顯示路線縱斷面高程起伏圖
      </div>
    );
  }

  const width = compact ? 320 : 620;
  const height = compact ? 132 : 188;
  const padL = compact ? 28 : 38;
  const padR = compact ? 12 : 18;
  const padT = compact ? 18 : 24;
  const padB = compact ? 28 : 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allY = profile.samples.flatMap((s) => [s.railM, s.groundM]);
  const minY = Math.min(-34, Math.floor(Math.min(...allY) / 5) * 5 - 4);
  const maxY = Math.max(18, Math.ceil(Math.max(...allY) / 5) * 5 + 4);
  const spanY = Math.max(10, maxY - minY);
  const totalKm = Math.max(0.5, profile.totalKm);

  const toX = (distKm: number) => padL + (distKm / totalKm) * plotW;
  const toY = (elevM: number) => padT + ((maxY - elevM) / spanY) * plotH;

  const groundPts = profile.samples.map((s) => `${toX(s.distKm).toFixed(1)},${toY(s.groundM).toFixed(1)}`);
  const groundAreaPts = [
    `${padL},${height - padB}`,
    ...groundPts,
    `${padL + plotW},${height - padB}`,
  ].join(' ');
  const railPts = profile.samples
    .map((s) => `${toX(s.distKm).toFixed(1)},${toY(s.railM).toFixed(1)}`)
    .join(' ');

  const zeroY = toY(0);
  const refLevels = [20, 0, -15, -30].filter((v) => v >= minY + 2 && v <= maxY - 2);

  return (
    <div className="rounded-xl bg-slate-950 text-slate-100 border border-slate-800 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-semibold">
          <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: line.color }} />
          <span>縱斷面高程與坡度剖面</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[10px] text-slate-300">
          <span>總長 {profile.totalKm.toFixed(1)} km</span>
          <span
            className={
              profile.maxGrade > 3.2
                ? 'text-amber-300 font-semibold'
                : 'text-emerald-300'
            }
          >
            最大坡度 {profile.maxGrade}%
          </span>
          {profile.crossingTags.slice(0, compact ? 1 : 3).map((tag) => (
            <span
              key={tag}
              className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-sky-300"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
        {/* Horizontal datum gridlines */}
        {refLevels.map((lvl) => {
          const y = toY(lvl);
          return (
            <g key={lvl}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={lvl === 0 ? 'rgba(148, 163, 184, 0.5)' : 'rgba(148, 163, 184, 0.16)'}
                strokeDasharray={lvl === 0 ? '4 3' : '2 3'}
                strokeWidth={lvl === 0 ? 1 : 0.7}
              />
              <text
                x={padL - 4}
                y={y + 3}
                textAnchor="end"
                fontSize={compact ? 8 : 9}
                fill="#94A3B8"
                fontFamily="IBM Plex Mono, monospace"
              >
                {lvl > 0 ? `+${lvl}` : lvl}m
              </text>
            </g>
          );
        })}

        {/* Water / River Crossings */}
        {profile.samples.map((s, idx) => {
          if (!s.isWater || idx === 0) return null;
          const prev = profile.samples[idx - 1];
          const x0 = toX(prev.distKm);
          const x1 = toX(s.distKm);
          return (
            <rect
              key={`w_${idx}`}
              x={x0}
              y={zeroY}
              width={Math.max(2, x1 - x0)}
              height={Math.max(4, toY(-4.5) - zeroY)}
              fill="rgba(56, 189, 248, 0.35)"
            />
          );
        })}

        {/* Ground Terrain Silhouette */}
        <polygon points={groundAreaPts} fill="rgba(30, 41, 59, 0.65)" />
        <polyline
          fill="none"
          stroke="rgba(148, 163, 184, 0.78)"
          strokeWidth={1.3}
          points={groundPts.join(' ')}
        />

        {/* Viaduct Support Pillars (for elevated sections above terrain) */}
        {profile.samples.map((s, idx) => {
          if (idx % 2 !== 0 || s.railM - s.groundM < 3) return null;
          const x = toX(s.distKm);
          return (
            <line
              key={`p_${idx}`}
              x1={x}
              y1={toY(s.railM)}
              x2={x}
              y2={toY(s.groundM)}
              stroke="rgba(203, 213, 225, 0.35)"
              strokeWidth={1.4}
            />
          );
        })}

        {/* Rail Longitudinal Alignment Curve */}
        <polyline
          fill="none"
          stroke={line.color}
          strokeWidth={compact ? 2.6 : 3.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={railPts}
        />

        {/* Station Markers & Labels */}
        {profile.stations.map((st, idx) => {
          const sx = toX(st.distKm);
          const sy = toY(st.railM);
          const gy = toY(st.groundM);
          const isHL = highlightStationId === st.id;
          const showText =
            !compact ||
            isHL ||
            idx === 0 ||
            idx === profile.stations.length - 1 ||
            profile.stations.length <= 5 ||
            idx % 2 === 0;
          const labelY = height - padB + 12 + (idx % 2 === 1 && !compact ? 10 : 0);

          return (
            <g key={`${st.id}_${idx}`}>
              <line
                x1={sx}
                y1={gy}
                x2={sx}
                y2={sy}
                stroke={isHL ? '#38BDF8' : 'rgba(226, 232, 240, 0.38)'}
                strokeWidth={isHL ? 1.5 : 1}
                strokeDasharray="2 2"
              />
              {isHL && (
                <circle cx={sx} cy={sy} r={6} fill="none" stroke="#38BDF8" strokeWidth={1.5} />
              )}
              <circle
                cx={sx}
                cy={sy}
                r={isHL ? 3.8 : 3}
                fill="#FFFFFF"
                stroke={line.color}
                strokeWidth={1.8}
              />
              {showText && (
                <>
                  <text
                    x={sx}
                    y={sy - 6}
                    textAnchor="middle"
                    fontSize={compact ? 7.5 : 8.5}
                    fill={isHL ? '#7DD3FC' : '#CBD5E1'}
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {Math.round(st.railM)}m
                  </text>
                  <text
                    x={sx}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={compact ? 8 : 9.5}
                    fontWeight={isHL ? 700 : 500}
                    fill={isHL ? '#FFFFFF' : '#E2E8F0'}
                    fontFamily="Noto Sans TC, sans-serif"
                  >
                    {st.name.length > 5 && compact ? `${st.name.slice(0, 4)}…` : st.name}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
