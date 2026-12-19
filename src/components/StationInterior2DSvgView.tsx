import React, { useMemo } from 'react';
import type {
  FreeformStationLayout,
  MetroLine,
  StationFloorId,
} from '../types/metro';
import {
  buildSwitchCurves,
  buildTrackCurve,
} from '../utils/stationInteriorFreeform';

interface StationInterior2DSvgViewProps {
  layout: FreeformStationLayout;
  activeFloor: StationFloorId;
  servingLines: MetroLine[];
  selectedId?: string | null;
  onSelect?: (id: string, type: 'slab' | 'track' | 'switch' | 'fixture') => void;
}

export const StationInterior2DSvgView: React.FC<StationInterior2DSvgViewProps> = ({
  layout,
  activeFloor,
  servingLines,
  selectedId,
  onSelect,
}) => {
  const lineColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ln of servingLines) map.set(ln.id, ln.color);
    return map;
  }, [servingLines]);

  const viewBox = useMemo(() => {
    let minX = -32;
    let maxX = 32;
    let minZ = -20;
    let maxZ = 20;
    for (const s of layout.slabs) {
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }
    for (const t of layout.tracks) {
      for (const p of t.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }
    const pad = 10;
    return `${minX - pad} ${minZ - pad} ${maxX - minX + pad * 2} ${maxZ - minZ + pad * 2}`;
  }, [layout]);

  const slabs = layout.slabs.filter((s) => s.floor === activeFloor);
  const tracks = layout.tracks.filter((t) => t.floor === activeFloor && t.points.length >= 2);
  const switches = layout.switches.filter((sw) => sw.floor === activeFloor);
  const fixtures = layout.fixtures.filter((f) => f.floor === activeFloor);

  // Subtle ghost of other floors
  const ghostSlabs = layout.slabs.filter((s) => s.floor !== activeFloor);

  return (
    <div className="flex h-full w-full items-center justify-center bg-[#f4f6f9] p-5">
      <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          <span className="font-semibold text-slate-800">
            {activeFloor} 平面工程藍圖（輔助檢視，單位：公尺）
          </span>
          <span>1:1 即時同步自 3D 模型</span>
        </div>
        <div className="relative flex-1 overflow-hidden">
          <svg
            viewBox={viewBox}
            className="h-full w-full"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <pattern id="mf-bp-grid" width="10" height="10" patternUnits="userSpaceOnUse">
                <path
                  d="M 10 0 L 0 0 0 10"
                  fill="none"
                  stroke="#e2e8f0"
                  strokeWidth="0.25"
                />
              </pattern>
            </defs>
            <rect x="-200" y="-200" width="400" height="400" fill="url(#mf-bp-grid)" />

            {/* Ghost slabs from other floors */}
            {ghostSlabs.map((s) => (
              <polygon
                key={`g-${s.id}`}
                points={s.points.map((p) => `${p.x},${p.z}`).join(' ')}
                fill="#cbd5e1"
                fillOpacity="0.16"
                stroke="#94a3b8"
                strokeWidth="0.22"
                strokeDasharray="1.2 1.2"
              />
            ))}

            {/* Active floor slabs */}
            {slabs.map((s) => {
              const sel = selectedId === s.id;
              const fill =
                s.kind === 'concourse'
                  ? '#eee8dc'
                  : s.kind === 'paid'
                  ? '#e0e8f0'
                  : '#e3e6eb';
              return (
                <polygon
                  key={s.id}
                  points={s.points.map((p) => `${p.x},${p.z}`).join(' ')}
                  fill={fill}
                  stroke={sel ? '#0284c7' : '#64748b'}
                  strokeWidth={sel ? '0.6' : '0.32'}
                  className="cursor-pointer"
                  onClick={() => onSelect?.(s.id, 'slab')}
                />
              );
            })}

            {/* Continuous spline tracks */}
            {tracks.map((tr) => {
              const curve = buildTrackCurve(tr.points);
              const pts = curve.getPoints(Math.max(20, tr.points.length * 14));
              const d = pts
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.z.toFixed(2)}`)
                .join(' ');
              const color = lineColorMap.get(tr.lineId) ?? '#0284c7';
              const sel = selectedId === tr.id;
              return (
                <g
                  key={tr.id}
                  className="cursor-pointer"
                  onClick={() => onSelect?.(tr.id, 'track')}
                >
                  <path
                    d={d}
                    fill="none"
                    stroke={sel ? '#0284c7' : '#475569'}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth="0.7"
                    strokeLinecap="round"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="#f8fafc"
                    strokeWidth="1.45"
                    strokeDasharray="0.25 1.1"
                  />
                </g>
              );
            })}

            {/* Switches / Crossovers */}
            {switches.map((sw) => {
              const curves = buildSwitchCurves(sw, layout.tracks);
              const sel = selectedId === sw.id;
              return (
                <g
                  key={sw.id}
                  className="cursor-pointer"
                  onClick={() => onSelect?.(sw.id, 'switch')}
                >
                  {curves.map((c, idx) => {
                    const pts = c.getPoints(24);
                    const d = pts
                      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.z.toFixed(2)}`)
                      .join(' ');
                    return (
                      <path
                        key={idx}
                        d={d}
                        fill="none"
                        stroke={sel ? '#0284c7' : '#0f172a'}
                        strokeWidth="1.1"
                        strokeLinecap="round"
                      />
                    );
                  })}
                </g>
              );
            })}

            {/* Free-form rotated fixtures */}
            {fixtures.map((fx) => {
              const sel = selectedId === fx.id;
              const transform = `translate(${fx.x}, ${fx.z}) rotate(${fx.rotation})`;
              return (
                <g
                  key={fx.id}
                  transform={transform}
                  className="cursor-pointer"
                  onClick={() => onSelect?.(fx.id, 'fixture')}
                >
                  {fx.kind === 'wall' && (
                    <rect
                      x={-(fx.length ?? 10) / 2}
                      y={-0.35}
                      width={fx.length ?? 10}
                      height={0.7}
                      fill={sel ? '#0284c7' : '#334155'}
                      rx="0.2"
                    />
                  )}
                  {fx.kind === 'psd' && (
                    <rect
                      x={-(fx.length ?? 24) / 2}
                      y={-0.25}
                      width={fx.length ?? 24}
                      height={0.5}
                      fill={sel ? '#0284c7' : lineColorMap.get(fx.lineId ?? '') ?? '#0ea5e9'}
                      rx="0.2"
                    />
                  )}
                  {fx.kind === 'gate' && (
                    <rect
                      x={-(fx.length ?? 8) / 2}
                      y={-0.75}
                      width={fx.length ?? 8}
                      height={1.5}
                      fill={sel ? '#0284c7' : '#059669'}
                      fillOpacity="0.82"
                      rx="0.2"
                    />
                  )}
                  {fx.kind === 'escalator' && (
                    <g>
                      <rect x={-4.8} y={-0.95} width={9.6} height={1.9} fill="#0d9488" rx="0.25" />
                      <line x1={-3} y1={0} x2={3} y2={0} stroke="#ffffff" strokeWidth="0.32" />
                      <polyline points="1.8,-0.55 3.1,0 1.8,0.55" fill="none" stroke="#ffffff" strokeWidth="0.32" />
                    </g>
                  )}
                  {fx.kind === 'stairs' && (
                    <rect x={-4.2} y={-1.05} width={8.4} height={2.1} fill="#d97706" rx="0.25" />
                  )}
                  {fx.kind === 'elevator' && (
                    <g>
                      <rect x={-1.35} y={-1.35} width={2.7} height={2.7} fill="#6366f1" rx="0.3" />
                      <text
                        x={0}
                        y={0.45}
                        textAnchor="middle"
                        fontSize="1.15"
                        fill="#ffffff"
                        fontWeight="bold"
                      >
                        E
                      </text>
                    </g>
                  )}
                  {fx.kind === 'exit' && (
                    <g>
                      <rect x={-2.1} y={-2.1} width={4.2} height={4.2} fill="#0f766e" rx="0.5" />
                      <text
                        x={0}
                        y={0.85}
                        textAnchor="middle"
                        fontSize="2.5"
                        fill="#ffffff"
                        fontWeight="bold"
                      >
                        {fx.label ?? 'A'}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
};
