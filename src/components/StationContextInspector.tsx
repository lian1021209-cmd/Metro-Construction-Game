import React, { useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeftRight,
  Copy,
  FlipHorizontal2,
  Link2,
  RotateCcw,
  Ruler,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EscalatorDirection,
  FreeformFixture,
  FreeformSlab,
  FreeformStationLayout,
  FreeformSwitch,
  FreeformTrack,
  PsdMode,
  StationFloorId,
  StationVec2,
  TactileStyle,
} from '../types/metro';
import { TURNOUT_SPEED_KMH, type TrainFormationPreset } from '../utils/stationConstants';
import {
  autoFillPsdForFloor,
  cloneFreeformLayout,
  estimateTrackCurveMetrics,
  findNearestConcourseEdgePoint,
  getFloorY,
  polygonAreaSqm,
  uid,
} from '../utils/stationInteriorFreeform';
import type { SelectedStationEntity, Station3DTool } from './StationInterior3DEditor';

export interface ContextInspectorState {
  screenX: number;
  screenY: number;
  entity: SelectedStationEntity | null;
  localPt: StationVec2;
  floor: StationFloorId;
}

interface StationContextInspectorProps {
  state: ContextInspectorState;
  layout: FreeformStationLayout;
  activeFloor: StationFloorId;
  selectedLineId: string;
  costDeltaWan: number;
  formationRuler: TrainFormationPreset;
  measureActive: boolean;
  totalCapexYi: number;
  dailyOpexWan: number;
  onClose: () => void;
  onUpdateLayoutLive: (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => void;
  onCommitLayout: (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => void;
  onSelectEntity: (entity: SelectedStationEntity | null) => void;
  onSetTool: (tool: Station3DTool) => void;
  onSetFormationRuler: (preset: TrainFormationPreset) => void;
  onToggleMeasure: () => void;
  onFitCamera: () => void;
  onMirrorSelected: () => void;
  onNotify: (msg: string) => void;
}

export const StationContextInspector: React.FC<StationContextInspectorProps> = ({
  state,
  layout,
  activeFloor,
  selectedLineId,
  costDeltaWan,
  formationRuler,
  measureActive,
  totalCapexYi,
  dailyOpexWan,
  onClose,
  onUpdateLayoutLive,
  onCommitLayout,
  onSelectEntity,
  onSetTool,
  onSetFormationRuler,
  onToggleMeasure,
  onFitCamera,
  onMirrorSelected,
  onNotify,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const entity = state.entity;
  const slab: FreeformSlab | null =
    entity?.type === 'slab' ? layout.slabs.find((s) => s.id === entity.id) ?? null : null;
  const track: FreeformTrack | null =
    entity?.type === 'track' ? layout.tracks.find((t) => t.id === entity.id) ?? null : null;
  const sw: FreeformSwitch | null =
    entity?.type === 'switch' ? layout.switches.find((x) => x.id === entity.id) ?? null : null;
  const fixture: FreeformFixture | null =
    entity?.type === 'fixture' ? layout.fixtures.find((f) => f.id === entity.id) ?? null : null;

  const trackMetrics = useMemo(() => {
    if (!track) return null;
    return estimateTrackCurveMetrics(track.points, layout, track.floor);
  }, [track, layout]);

  const coords = useMemo(() => {
    if (fixture) {
      return {
        x: fixture.x,
        y: getFloorY(fixture.floor),
        z: fixture.z,
        angle: Math.round(fixture.rotation),
      };
    }
    if (slab && slab.points.length > 0) {
      const cx = slab.points.reduce((a, p) => a + p.x, 0) / slab.points.length;
      const cz = slab.points.reduce((a, p) => a + p.z, 0) / slab.points.length;
      return { x: cx, y: getFloorY(slab.floor), z: cz, angle: 0 };
    }
    if (track && track.points.length > 0) {
      const mid = track.points[Math.floor(track.points.length / 2)];
      return { x: mid.x, y: getFloorY(track.floor), z: mid.z, angle: 0 };
    }
    return { x: state.localPt.x, y: getFloorY(state.floor), z: state.localPt.z, angle: 0 };
  }, [fixture, slab, track, state.localPt, state.floor]);

  const safeLeft = Math.min(window.innerWidth - 296, Math.max(12, state.screenX + 10));
  const safeTop = Math.min(window.innerHeight - 380, Math.max(58, state.screenY + 10));

  const title = track
    ? '軌道工程參數'
    : sw
    ? '道岔／渡線參數'
    : slab
    ? slab.kind === 'platform'
      ? '站台樓板參數'
      : slab.kind === 'paid'
      ? '付費區地坪參數'
      : '站廳樓板參數'
    : fixture
    ? fixture.kind === 'exit'
      ? `出入口 ${fixture.label ?? ''}`
      : fixture.kind === 'psd'
      ? '屏蔽門系統'
      : fixture.kind === 'gate'
      ? '閘機陣列'
      : fixture.kind === 'escalator'
      ? '跨層電扶梯'
      : fixture.kind === 'stairs'
      ? '跨層步梯'
      : fixture.kind === 'elevator'
      ? '無障礙垂梯'
      : '站內設施參數'
    : '全局工程指令';

  const handleDelete = () => {
    if (!entity) return;
    onCommitLayout((prev) => ({
      ...prev,
      slabs: entity.type === 'slab' ? prev.slabs.filter((x) => x.id !== entity.id) : prev.slabs,
      tracks: entity.type === 'track' ? prev.tracks.filter((x) => x.id !== entity.id) : prev.tracks,
      switches:
        entity.type === 'switch'
          ? prev.switches.filter((x) => x.id !== entity.id)
          : entity.type === 'track'
          ? prev.switches.filter((x) => x.trackAId !== entity.id && x.trackBId !== entity.id)
          : prev.switches,
      fixtures:
        entity.type === 'fixture' ? prev.fixtures.filter((x) => x.id !== entity.id) : prev.fixtures,
    }));
    onSelectEntity(null);
    onClose();
  };

  return (
    <div
      ref={panelRef}
      style={{
        left: safeLeft,
        top: safeTop,
        backgroundColor: 'rgba(15, 23, 42, 0.86)',
        backdropFilter: 'blur(12px)',
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[1350] w-72 rounded-xl border border-cyan-400/35 p-3 text-slate-100 shadow-2xl"
    >
      {/* 頂部標題、即時造價差值與 (X, Y, Z) 座標 */}
      <div className="mb-2.5 flex items-start justify-between gap-2 border-b border-slate-700/80 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
            <span className="truncate text-xs font-bold tracking-wide text-white">{title}</span>
          </div>
          <div className="mt-1 font-mono text-[10px] text-cyan-200/85">
            ({coords.x.toFixed(1)}, {coords.y.toFixed(1)}, {coords.z.toFixed(1)}) m · {coords.angle}°
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {Math.abs(costDeltaWan) >= 1 && (
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                costDeltaWan > 0
                  ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
                  : 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
              }`}
            >
              {costDeltaWan > 0 ? `+¥${Math.round(costDeltaWan)}萬` : `-¥${Math.abs(Math.round(costDeltaWan))}萬`}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 1. 軌道參數 */}
      {track && trackMetrics && (
        <div className="space-y-2 text-[11px]">
          <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/60 p-2 font-mono text-[10px]">
            <div>
              <div className="text-slate-400">長度</div>
              <div className="font-bold text-white">{trackMetrics.lengthM}m</div>
            </div>
            <div>
              <div className="text-slate-400">半徑 R</div>
              <div
                className={`font-bold ${
                  trackMetrics.level === 'error'
                    ? 'text-rose-400'
                    : trackMetrics.level === 'warn'
                    ? 'text-amber-300'
                    : 'text-emerald-300'
                }`}
              >
                {trackMetrics.minRadiusM ? `${trackMetrics.minRadiusM}m` : '直線'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">坡度 g</div>
              <div className="font-bold text-cyan-300">{trackMetrics.maxGradePermille}‰</div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-slate-300">
              <span>超高 Cant (mm)</span>
              <span className="font-mono text-cyan-200">{track.cantMm ?? 0} mm</span>
            </div>
            <input
              type="range"
              min={0}
              max={150}
              step={5}
              value={track.cantMm ?? 0}
              onChange={(e) => {
                const cantMm = Number(e.target.value);
                onUpdateLayoutLive((prev) => ({
                  ...prev,
                  tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, cantMm } : t)),
                }));
              }}
              className="w-full accent-cyan-400"
            />
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-slate-300">
              <span>建議限速</span>
              <span className="font-mono text-cyan-200">{track.speedLimitKmh ?? 80} km/h</span>
            </div>
            <input
              type="range"
              min={25}
              max={160}
              step={5}
              value={track.speedLimitKmh ?? 80}
              onChange={(e) => {
                const speedLimitKmh = Number(e.target.value);
                onUpdateLayoutLive((prev) => ({
                  ...prev,
                  tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, speedLimitKmh } : t)),
                }));
              }}
              className="w-full accent-cyan-400"
            />
          </div>

          <div className="grid grid-cols-2 gap-1">
            {(['slab', 'ballast'] as const).map((bt) => (
              <button
                key={bt}
                type="button"
                onClick={() =>
                  onUpdateLayoutLive((prev) => ({
                    ...prev,
                    tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, ballastType: bt } : t)),
                  }))
                }
                className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                  (track.ballastType ?? 'slab') === bt
                    ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {bt === 'slab' ? '整體道床' : '碎石道床'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1 text-[10px]">
            <label className="flex items-center justify-between rounded border border-slate-700/70 bg-slate-900/50 px-2 py-1">
              <span>起點止衝擋</span>
              <input
                type="checkbox"
                checked={Boolean(track.hasStartBuffer)}
                onChange={(e) =>
                  onUpdateLayoutLive((prev) => ({
                    ...prev,
                    tracks: prev.tracks.map((t) =>
                      t.id === track.id
                        ? { ...t, hasStartBuffer: e.target.checked, hasStartPortal: !e.target.checked && t.hasStartPortal }
                        : t
                    ),
                  }))
                }
              />
            </label>
            <label className="flex items-center justify-between rounded border border-slate-700/70 bg-slate-900/50 px-2 py-1">
              <span>終點止衝擋</span>
              <input
                type="checkbox"
                checked={Boolean(track.hasEndBuffer)}
                onChange={(e) =>
                  onUpdateLayoutLive((prev) => ({
                    ...prev,
                    tracks: prev.tracks.map((t) =>
                      t.id === track.id
                        ? { ...t, hasEndBuffer: e.target.checked, hasEndPortal: !e.target.checked && t.hasEndPortal }
                        : t
                    ),
                  }))
                }
              />
            </label>
          </div>

          <div className="flex gap-1 pt-1">
            <button
              type="button"
              onClick={() =>
                onCommitLayout((prev) => ({
                  ...prev,
                  tracks: prev.tracks.map((t) =>
                    t.id === track.id
                      ? {
                          ...t,
                          points: [...t.points].reverse(),
                          direction:
                            t.direction === 'forward'
                              ? 'reverse'
                              : t.direction === 'reverse'
                              ? 'forward'
                              : 'both',
                        }
                      : t
                  ),
                }))
              }
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] hover:border-cyan-400/50 cursor-pointer"
            >
              <ArrowLeftRight className="h-3 w-3" />
              反轉方向
            </button>
            <button
              type="button"
              onClick={() => {
                const nid = uid('tr');
                onCommitLayout((prev) => ({
                  ...prev,
                  tracks: [
                    ...prev.tracks,
                    {
                      ...track,
                      id: nid,
                      points: track.points.map((p) => ({ x: p.x, z: p.z + 4.4 })),
                    },
                  ],
                }));
                onSelectEntity({ id: nid, type: 'track' });
              }}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] hover:border-cyan-400/50 cursor-pointer"
            >
              <Copy className="h-3 w-3" />
              複製股道
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="flex items-center justify-center rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. 道岔 / 渡線參數 */}
      {sw && (
        <div className="space-y-2 text-[11px]">
          <div className="text-[10px] text-slate-300">
            類型：{sw.kind === 'scissors' ? '八字剪刀渡線' : sw.kind === 'turnout' ? '單開道岔' : '單渡線'}
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-slate-300">
              <span>道岔號數（建議限速 {TURNOUT_SPEED_KMH[sw.turnoutNumber ?? 12]} km/h）</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {([9, 12, 18] as const).map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() =>
                    onUpdateLayoutLive((prev) => ({
                      ...prev,
                      switches: prev.switches.map((x) =>
                        x.id === sw.id ? { ...x, turnoutNumber: num } : x
                      ),
                    }))
                  }
                  className={`rounded border py-1 font-mono text-[10px] font-bold cursor-pointer ${
                    (sw.turnoutNumber ?? 12) === num
                      ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300'
                  }`}
                >
                  {num}號
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={handleDelete}
            className="flex w-full items-center justify-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 py-1.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            刪除道岔／渡線
          </button>
        </div>
      )}

      {/* 3. 樓板多邊形參數 */}
      {slab && (
        <div className="space-y-2 text-[11px]">
          <div className="flex justify-between rounded border border-slate-700/70 bg-slate-900/60 px-2 py-1 font-mono text-[10px]">
            <span className="text-slate-400">面積 / 頂點數</span>
            <span className="text-cyan-200">
              {Math.round(polygonAreaSqm(slab.points))} m² / {slab.points.length} 點
            </span>
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-slate-300">
              <span>樓板厚度</span>
              <span className="font-mono text-cyan-200">{(slab.thickness ?? 0.6).toFixed(2)} m</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={1.4}
              step={0.05}
              value={slab.thickness ?? 0.6}
              onChange={(e) => {
                const thickness = Number(e.target.value);
                onUpdateLayoutLive((prev) => ({
                  ...prev,
                  slabs: prev.slabs.map((s) => (s.id === slab.id ? { ...s, thickness } : s)),
                }));
              }}
              className="w-full accent-cyan-400"
            />
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-slate-300">
              <span>全域圓角倒角半徑</span>
              <span className="font-mono text-cyan-200">{(slab.cornerRadius ?? 0).toFixed(1)} m</span>
            </div>
            <input
              type="range"
              min={0}
              max={6}
              step={0.2}
              value={slab.cornerRadius ?? 0}
              onChange={(e) => {
                const cornerRadius = Number(e.target.value);
                onUpdateLayoutLive((prev) => ({
                  ...prev,
                  slabs: prev.slabs.map((s) => (s.id === slab.id ? { ...s, cornerRadius } : s)),
                }));
              }}
              className="w-full accent-cyan-400"
            />
          </div>

          {slab.kind === 'platform' && (
            <div className="grid grid-cols-2 gap-1">
              {(['yellow', 'gray'] as TactileStyle[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() =>
                    onUpdateLayoutLive((prev) => ({
                      ...prev,
                      slabs: prev.slabs.map((s) =>
                        s.id === slab.id ? { ...s, tactileStyle: st } : s
                      ),
                    }))
                  }
                  className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                    (slab.tactileStyle ?? 'yellow') === st
                      ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300'
                  }`}
                >
                  {st === 'yellow' ? '黃色盲道' : '灰色提示磚'}
                </button>
              ))}
            </div>
          )}

          <div className="flex gap-1 pt-1">
            {slab.floor !== 'B3' && (
              <button
                type="button"
                onClick={() => {
                  const targetFloor: StationFloorId = slab.floor === 'B1' ? 'B2' : 'B3';
                  const nid = uid('sl');
                  onCommitLayout((prev) => ({
                    ...prev,
                    hasB3: targetFloor === 'B3' ? true : prev.hasB3,
                    slabs: [
                      ...prev.slabs,
                      {
                        ...slab,
                        id: nid,
                        floor: targetFloor,
                        points: slab.points.map((p) => ({ ...p })),
                      },
                    ],
                  }));
                  onNotify(`已複製樓板至 ${targetFloor}`);
                }}
                className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] hover:border-cyan-400/50 cursor-pointer"
              >
                <Copy className="h-3 w-3" />
                複製至下一層
              </button>
            )}
            <button
              type="button"
              onClick={handleDelete}
              className="flex items-center justify-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              刪除
            </button>
          </div>
        </div>
      )}

      {/* 4. 設施參數 */}
      {fixture && (
        <div className="space-y-2 text-[11px]">
          {(fixture.kind === 'exit' || fixture.kind === 'signage') && (
            <div>
              <div className="mb-0.5 text-[10px] text-slate-400">
                {fixture.kind === 'exit' ? '出入口編號' : '導視文字'}
              </div>
              <input
                type="text"
                value={fixture.label ?? ''}
                onChange={(e) => {
                  const label = e.target.value;
                  onUpdateLayoutLive((prev) => ({
                    ...prev,
                    fixtures: prev.fixtures.map((f) => (f.id === fixture.id ? { ...f, label } : f)),
                  }));
                }}
                className="w-full rounded border border-slate-700 bg-slate-900/80 px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-cyan-400"
              />
            </div>
          )}

          {fixture.kind === 'escalator' && (
            <div className="grid grid-cols-3 gap-1">
              {(['up', 'down', 'both'] as EscalatorDirection[]).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() =>
                    onUpdateLayoutLive((prev) => ({
                      ...prev,
                      fixtures: prev.fixtures.map((f) =>
                        f.id === fixture.id ? { ...f, escalatorDirection: dir } : f
                      ),
                    }))
                  }
                  className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                    (fixture.escalatorDirection ?? 'both') === dir
                      ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300'
                  }`}
                >
                  {dir === 'up' ? '上行' : dir === 'down' ? '下行' : '雙向'}
                </button>
              ))}
            </div>
          )}

          {fixture.kind === 'psd' && (
            <>
              <div className="grid grid-cols-3 gap-1">
                {(['full', 'half', 'none'] as PsdMode[]).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() =>
                      onUpdateLayoutLive((prev) => ({
                        ...prev,
                        fixtures: prev.fixtures.map((f) =>
                          f.id === fixture.id ? { ...f, psdMode: pm } : f
                        ),
                      }))
                    }
                    className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                      (fixture.psdMode ?? 'full') === pm
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-slate-700 bg-slate-800/60 text-slate-300'
                    }`}
                  >
                    {pm === 'full' ? '全高' : pm === 'half' ? '半高' : '無門'}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between text-[10px] text-slate-300">
                <span>頂部路線色 LED 燈帶</span>
                <input
                  type="checkbox"
                  checked={fixture.ledStripEnabled !== false}
                  onChange={(e) =>
                    onUpdateLayoutLive((prev) => ({
                      ...prev,
                      fixtures: prev.fixtures.map((f) =>
                        f.id === fixture.id ? { ...f, ledStripEnabled: e.target.checked } : f
                      ),
                    }))
                  }
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  onCommitLayout((prev) =>
                    autoFillPsdForFloor(prev, fixture.floor, fixture.lineId ?? selectedLineId, fixture.psdMode ?? 'full')
                  );
                  onNotify('已沿本層站台邊緣自動補齊屏蔽門');
                }}
                className="flex w-full items-center justify-center gap-1 rounded border border-cyan-400/40 bg-cyan-500/15 py-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                沿月台自動補齊屏蔽門
              </button>
            </>
          )}

          {(fixture.kind === 'wall' ||
            fixture.kind === 'psd' ||
            fixture.kind === 'gate' ||
            fixture.kind === 'tvm' ||
            fixture.kind === 'signage' ||
            fixture.kind === 'ad-box' ||
            fixture.kind === 'equipment-room') && (
            <div>
              <div className="flex justify-between text-[10px] text-slate-300">
                <span>長度 / 陣列</span>
                <span className="font-mono text-cyan-200">{(fixture.length ?? 8).toFixed(1)} m</span>
              </div>
              <input
                type="range"
                min={2}
                max={64}
                step={0.5}
                value={fixture.length ?? 8}
                onChange={(e) => {
                  const length = Number(e.target.value);
                  onUpdateLayoutLive((prev) => ({
                    ...prev,
                    fixtures: prev.fixtures.map((f) => (f.id === fixture.id ? { ...f, length } : f)),
                  }));
                }}
                className="w-full accent-cyan-400"
              />
            </div>
          )}

          <div>
            <div className="flex justify-between text-[10px] text-slate-300">
              <span>旋轉角度</span>
              <span className="font-mono text-cyan-200">{Math.round(fixture.rotation)}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={fixture.rotation}
              onChange={(e) => {
                const rotation = Number(e.target.value);
                onUpdateLayoutLive((prev) => ({
                  ...prev,
                  fixtures: prev.fixtures.map((f) =>
                    f.id === fixture.id ? { ...f, rotation } : f
                  ),
                }));
              }}
              className="w-full accent-cyan-400"
            />
          </div>

          {fixture.kind === 'exit' && (
            <button
              type="button"
              onClick={() => {
                const edge = findNearestConcourseEdgePoint(layout, fixture.x, fixture.z);
                if (!edge) {
                  onNotify('尚未建立 B1 站廳樓板');
                  return;
                }
                const cloned = cloneFreeformLayout(layout);
                onCommitLayout(() => cloned);
                onNotify(`已重新計算通道連接（距離 ${edge.dist.toFixed(1)}m）`);
              }}
              className="flex w-full items-center justify-center gap-1 rounded border border-cyan-400/40 bg-cyan-500/15 py-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
              一鍵重連站廳通道
            </button>
          )}

          <div className="flex gap-1 pt-1">
            <button
              type="button"
              onClick={onMirrorSelected}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] hover:border-cyan-400/50 cursor-pointer"
            >
              <FlipHorizontal2 className="h-3 w-3" />
              鏡像複製
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="flex items-center justify-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              刪除
            </button>
          </div>
        </div>
      )}

      {/* 5. 空白處 / 全局工程指令 */}
      {!entity && (
        <div className="space-y-2 text-[11px]">
          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/60 p-2 font-mono text-[10px]">
            <div>
              <div className="text-slate-400">總造價 CAPEX</div>
              <div className="font-bold text-white">¥{totalCapexYi.toFixed(2)} 億</div>
            </div>
            <div>
              <div className="text-slate-400">日維護 OPEX</div>
              <div className="font-bold text-cyan-300">¥{dailyOpexWan.toFixed(1)} 萬</div>
            </div>
          </div>

          <div className="text-[10px] text-slate-400">快速放置（目前層：{activeFloor}）</div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['exit', '出入口'],
                ['escalator', '電扶梯'],
                ['elevator', '垂梯'],
                ['tvm', '售票機'],
                ['service-desk', '客服中心'],
                ['signage', '導視吊牌'],
              ] as Array<[Station3DTool, string]>
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  onSetTool(t);
                  onClose();
                }}
                className="rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] text-slate-200 hover:border-cyan-400/60 hover:text-white cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>

          <div className="text-[10px] text-slate-400">編組標尺</div>
          <div className="grid grid-cols-5 gap-1">
            {(['off', '6B', '8B', '6A', '8A'] as TrainFormationPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onSetFormationRuler(p)}
                className={`rounded border py-1 font-mono text-[9px] font-bold cursor-pointer ${
                  formationRuler === p
                    ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300'
                }`}
              >
                {p === 'off' ? '關' : p}
              </button>
            ))}
          </div>

          <div className="flex gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => {
                onToggleMeasure();
                onClose();
              }}
              className={`flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[10px] cursor-pointer ${
                measureActive
                  ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                  : 'border-slate-700 bg-slate-800/80 text-slate-200'
              }`}
            >
              <Ruler className="h-3 w-3" />
              量測尺
            </button>
            <button
              type="button"
              onClick={() => {
                onFitCamera();
                onClose();
              }}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 py-1 text-[10px] text-slate-200 hover:border-cyan-400/50 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              置中適配 (F)
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
