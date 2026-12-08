import React, { useMemo } from 'react';
import {
  ArrowLeftRight,
  Building2,
  GitCommitHorizontal,
  MapPin,
  Plus,
  Spline,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  CityMap,
  DEPTH_LEVELS,
  DifficultyConfig,
  ElevationMode,
  Language,
  Station,
  StationSize,
  STATION_CONFIGS,
  TOD_CONFIGS,
  TodPropertyKind,
  TrackDepth,
  TrackSegment,
  TransitLine,
} from '../types/game';
import { pixelsToKm } from '../engine/simulation';
import { analyzeStationNameIssue, suggestStationNameCandidates } from '../engine/noise';
import { formatCurrencyWan, t } from '../i18n/translations';
import { LineElevationProfile } from './LineElevationProfile';

interface FloatingInspectorsProps {
  lang: Language;
  map: CityMap;
  difficulty: DifficultyConfig;
  stations: Station[];
  segments: TrackSegment[];
  lines: TransitLine[];
  selectedStationId: string | null;
  selectedSegmentId: string | null;
  anchor: { sx: number; sy: number } | null;
  onClose: () => void;
  onUpdateStation: (id: string, patch: Partial<Station>) => void;
  onUpgradeStation: (id: string, newSize: StationSize) => void;
  onDevelopTod: (stationId: string, kind: TodPropertyKind) => void;
  onDeleteStation: (id: string) => void;
  onStartExtendFromStation: (stationId: string) => void;
  onChangeSegmentDepth: (segmentId: string, depth: TrackDepth) => void;
  onResetSegmentCurve: (segmentId: string) => void;
  onInsertStationOnSegment: (segmentId: string) => void;
  onDeleteSegment: (segmentId: string) => void;
  onSelectStation: (stationId: string) => void;
}

function clampPopoverPos(
  anchor: { sx: number; sy: number } | null,
  width: number,
  estHeight: number
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  if (!anchor) {
    return {
      left: Math.max(16, Math.min(vw - width - 20, vw - width - 24)),
      top: Math.max(60, Math.min(vh - estHeight - 20, 72)),
    };
  }

  const gap = 22;
  let left = anchor.sx + gap;
  if (left + width > vw - 16) {
    left = anchor.sx - width - gap;
  }
  left = Math.max(16, Math.min(vw - width - 16, left));

  let top = anchor.sy - 54;
  top = Math.max(58, Math.min(vh - estHeight - 18, top));

  return { left, top };
}

const popoverSurface =
  'bg-white/97 backdrop-blur-md border border-slate-200/95 text-slate-900 shadow-[0_14px_38px_rgba(15,23,42,0.14)] rounded-xl';

export const FloatingInspectors: React.FC<FloatingInspectorsProps> = ({
  lang,
  map,
  difficulty,
  stations,
  segments,
  lines,
  selectedStationId,
  selectedSegmentId,
  anchor,
  onClose,
  onUpdateStation,
  onUpgradeStation,
  onDevelopTod,
  onDeleteStation,
  onStartExtendFromStation,
  onChangeSegmentDepth,
  onResetSegmentCurve,
  onInsertStationOnSegment,
  onDeleteSegment,
  onSelectStation,
}) => {
  const selectedStation = useMemo(
    () => (selectedStationId ? stations.find((s) => s.id === selectedStationId) ?? null : null),
    [selectedStationId, stations]
  );

  const selectedSegment = useMemo(
    () => (selectedSegmentId ? segments.find((s) => s.id === selectedSegmentId) ?? null : null),
    [selectedSegmentId, segments]
  );

  if (selectedSegment && !selectedStation) {
    const stA = stations.find((s) => s.id === selectedSegment.fromStationId);
    const stB = stations.find((s) => s.id === selectedSegment.toStationId);
    const owningLines = lines.filter((l) => {
      if (l.segmentIds.includes(selectedSegment.id)) return true;
      for (let i = 0; i < l.stationIds.length - 1; i++) {
        const a = l.stationIds[i];
        const b = l.stationIds[i + 1];
        if (
          (a === selectedSegment.fromStationId && b === selectedSegment.toStationId) ||
          (a === selectedSegment.toStationId && b === selectedSegment.fromStationId)
        ) {
          return true;
        }
      }
      return false;
    });
    const primaryLine = owningLines[0] ?? null;

    let activeTrainsOnSeg = 0;
    let passengersOnSeg = 0;
    for (const line of owningLines) {
      for (const train of line.trains) {
        const curA = line.stationIds[train.segmentIndex];
        const curB = line.stationIds[train.segmentIndex + 1];
        if (
          (curA === selectedSegment.fromStationId && curB === selectedSegment.toStationId) ||
          (curA === selectedSegment.toStationId && curB === selectedSegment.fromStationId)
        ) {
          activeTrainsOnSeg += 1;
          passengersOnSeg += train.passengers.length;
        }
      }
    }

    const bendCount = selectedSegment.nodes?.length ?? 0;
    const isBent =
      bendCount > 0 ||
      (stA &&
        stB &&
        Math.hypot(
          selectedSegment.controlX - (stA.x + stB.x) / 2,
          selectedSegment.controlY - (stA.y + stB.y) / 2
        ) > 2);

    const lenKm = pixelsToKm(selectedSegment.length, map);
    const midElev =
      selectedSegment.midElevM !== undefined
        ? `${selectedSegment.midElevM >= 0 ? '+' : ''}${Math.round(selectedSegment.midElevM)}m`
        : selectedSegment.depth;
    const pos = clampPopoverPos(anchor, 356, 460);

    return (
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        style={{ left: pos.left, top: pos.top }}
        className={`fixed z-30 w-[356px] ${popoverSurface} p-4 space-y-3 max-h-[min(78vh,560px)] overflow-y-auto`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500">
              {primaryLine ? (
                <span className="inline-flex items-center gap-1.5 text-slate-900 font-semibold">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: primaryLine.color }}
                  />
                  <span>{owningLines.map((l) => l.name).join(' · ')}</span>
                </span>
              ) : (
                <span className="text-slate-700 font-semibold">軌道線段</span>
              )}
              <span>·</span>
              <span className={selectedSegment.isDraft ? 'text-blue-700' : 'text-emerald-700'}>
                {selectedSegment.isDraft ? '規劃草案' : '正式區間'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-950 flex-wrap">
              {stA ? (
                <button
                  onClick={() => onSelectStation(stA.id)}
                  className="hover:text-blue-700 transition-colors cursor-pointer truncate max-w-[125px]"
                  title="切換檢視起點站"
                >
                  {stA.name}
                </button>
              ) : (
                <span>未知站點</span>
              )}
              <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {stB ? (
                <button
                  onClick={() => onSelectStation(stB.id)}
                  className="hover:text-blue-700 transition-colors cursor-pointer truncate max-w-[125px]"
                  title="切換檢視終點站"
                >
                  {stB.name}
                </button>
              ) : (
                <span>未知站點</span>
              )}
            </div>

            {selectedSegment.crossingLabel && (
              <div className="text-[11px] text-slate-500">
                地形工法：{selectedSegment.crossingLabel}
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => onDeleteSegment(selectedSegment.id)}
              title="拆除此線段"
              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              title="關閉 (Esc)"
              className="p-1.5 text-slate-400 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 4-Column Segment Telemetry */}
        <div className="grid grid-cols-4 divide-x divide-slate-200 py-1 text-center">
          <div>
            <div className="text-[10px] text-slate-500">區間里程</div>
            <div className="text-xs font-mono-tabular font-bold text-slate-950 mt-0.5">
              {lenKm.toFixed(2)} km
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">層級標高</div>
            <div className="text-xs font-mono-tabular font-bold text-blue-700 mt-0.5">
              {selectedSegment.depth} · {midElev}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">最大坡度</div>
            <div
              className={`text-xs font-mono-tabular font-bold mt-0.5 ${
                (selectedSegment.maxGradePercent ?? 0) >= 3.0
                  ? 'text-amber-700'
                  : 'text-slate-950'
              }`}
            >
              {(selectedSegment.maxGradePercent ?? 0).toFixed(1)}%
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">列車／折點</div>
            <div className="text-xs font-mono-tabular font-bold text-slate-950 mt-0.5">
              {activeTrainsOnSeg} 班 · {bendCount} 點
            </div>
          </div>
        </div>

        {/* Cost & Load Summary */}
        <div className="flex items-center justify-between text-[11px] text-slate-600 pt-2 border-t border-slate-200 font-mono-tabular">
          <span>
            建設造價 <strong className="text-slate-900">{formatCurrencyWan(selectedSegment.buildCost, lang)}</strong>
          </span>
          <span>
            區間乘載 <strong className="text-slate-900">{passengersOnSeg} 人</strong>
          </span>
        </div>

        {/* Depth Level Switcher */}
        <div className="space-y-1.5 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700">調整區間埋深與高架層級</span>
            <span className="font-mono-tabular text-slate-500">{selectedSegment.depth}</span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {(Object.keys(DEPTH_LEVELS) as TrackDepth[]).map((dKey) => {
              const active = selectedSegment.depth === dKey;
              return (
                <button
                  key={dKey}
                  onClick={() => onChangeSegmentDepth(selectedSegment.id, dKey)}
                  className={`py-1.5 rounded-md border text-[11px] font-mono-tabular font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {dKey}
                </button>
              );
            })}
          </div>
        </div>

        {/* Line Elevation Profile */}
        {primaryLine && primaryLine.stationIds.length >= 2 && (
          <div className="pt-1 border-t border-slate-200">
            <LineElevationProfile
              map={map}
              line={primaryLine}
              stations={stations}
              segments={segments}
              compact
            />
          </div>
        )}

        {/* Quick Segment Node Actions */}
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onInsertStationOnSegment(selectedSegment.id)}
              className="py-1.5 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>在此插入車站</span>
            </button>
            <button
              disabled={!isBent}
              onClick={() => onResetSegmentCurve(selectedSegment.id)}
              className="py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 text-slate-700 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <GitCommitHorizontal className="w-3.5 h-3.5" />
              <span>拉直／清除折點</span>
            </button>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>雙擊線段加節點 · 拖曳節點改曲線 · 右鍵節點刪除</span>
            <button
              onClick={() => onDeleteSegment(selectedSegment.id)}
              className="text-rose-600 hover:text-rose-700 font-medium cursor-pointer shrink-0 ml-2"
            >
              拆除線段
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (selectedStation) {
    const otherStations = stations.filter((s) => s.id !== selectedStation.id);
    const nameIssue = analyzeStationNameIssue(map, selectedStation, selectedStation.name, otherStations);
    const nameProposals = suggestStationNameCandidates(
      map,
      selectedStation.x,
      selectedStation.y,
      otherStations
    );
    const isPlanning = Boolean(selectedStation.isDraft || selectedStation.namingPhase === 'planning');
    const servingLines = lines.filter((l) => l.stationIds.includes(selectedStation.id));
    const pos = clampPopoverPos(anchor, 368, 560);

    return (
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        style={{ left: pos.left, top: pos.top }}
        className={`fixed z-30 w-[368px] ${popoverSurface} p-4 space-y-3.5 max-h-[min(78vh,620px)] overflow-y-auto`}
      >
        {/* Header & Name Editing */}
        <div className="space-y-2 pb-2.5 border-b border-slate-200">
          <div className="flex items-center justify-between text-[11px]">
            <span
              className={`font-semibold ${
                isPlanning ? 'text-blue-700' : 'text-emerald-700'
              }`}
            >
              {isPlanning
                ? `規劃施工中 · ${selectedStation.engineeringCode ?? '暫編'}（通車定案）`
                : `正式營運站名${selectedStation.builtYear ? ` · ${selectedStation.builtYear}年` : ''}`}
            </span>
            {selectedStation.previousName && (
              <span
                className="text-slate-400 truncate max-w-[140px]"
                title={`原站名：${selectedStation.previousName}`}
              >
                原：{selectedStation.previousName}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-1.5">
            <input
              type="text"
              value={selectedStation.name}
              onChange={(e) => onUpdateStation(selectedStation.id, { name: e.target.value })}
              placeholder="輸入在地地名、路名或地標..."
              className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-slate-950 focus:outline-none focus:border-blue-600"
            />
            <button
              onClick={() => onStartExtendFromStation(selectedStation.id)}
              title="從此站延伸路線"
              className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Spline className="w-3.5 h-3.5 text-blue-600" />
              <span>延伸</span>
            </button>
            <button
              onClick={() => onDeleteStation(selectedStation.id)}
              title="拆除車站（右鍵點擊地圖站點也可直接移除）"
              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              title="關閉 (Esc)"
              className="p-1.5 text-slate-400 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Serving Lines Summary */}
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1 text-slate-400">
              <MapPin className="w-3 h-3" />
              停靠路線：
            </span>
            {servingLines.length > 0 ? (
              <span className="flex items-center gap-2 flex-wrap">
                {servingLines.map((l) => (
                  <span key={l.id} className="inline-flex items-center gap-1 font-medium text-slate-800">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: l.color }}
                    />
                    <span>{l.name}</span>
                  </span>
                ))}
                {servingLines.length >= 2 && (
                  <span className="text-blue-700 font-semibold">· 換乘樞紐</span>
                )}
              </span>
            ) : (
              <span className="text-slate-400">尚未連入路線（雙擊或點選延伸連線）</span>
            )}
          </div>

          {selectedStation.nearbyChangeNote && (
            <div className="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1.5 text-[10px] leading-snug text-sky-900">
              街區變遷：{selectedStation.nearbyChangeNote}
            </div>
          )}

          {selectedStation.suggestedRename &&
            selectedStation.suggestedRename !== selectedStation.name && (
              <div className="rounded-lg bg-violet-50 border border-violet-200 p-2 text-[10px] space-y-1.5 text-violet-950">
                <div className="font-semibold">
                  時代演變更名建議：「{selectedStation.suggestedRename}」
                </div>
                {selectedStation.renameReason && (
                  <div className="text-violet-800/85 leading-snug">
                    {selectedStation.renameReason}
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() =>
                      onUpdateStation(selectedStation.id, {
                        name: selectedStation.suggestedRename!,
                      })
                    }
                    className="px-2 py-1 rounded bg-violet-700 hover:bg-violet-800 text-white font-medium cursor-pointer"
                  >
                    更名為「{selectedStation.suggestedRename}」
                  </button>
                  <button
                    onClick={() =>
                      onUpdateStation(selectedStation.id, {
                        suggestedRename: undefined,
                        renameReason: undefined,
                      })
                    }
                    className="px-2 py-1 rounded bg-white border border-violet-200 text-violet-800 hover:bg-violet-100 cursor-pointer"
                  >
                    維持原名
                  </button>
                </div>
              </div>
            )}

          {(nameIssue.hasDuplicate || nameIssue.isGenericCode || nameIssue.spatialWarning) && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[10px] leading-snug text-amber-800 space-y-0.5">
              {nameIssue.hasDuplicate && (
                <div>與既有車站「{nameIssue.duplicateStationName}」重名或易混淆</div>
              )}
              {nameIssue.isGenericCode && (
                <div>請避免使用純編號作為正式站名，建議選用下方在地提案</div>
              )}
              {nameIssue.spatialWarning && <div>{nameIssue.spatialWarning}</div>}
            </div>
          )}

          {nameProposals.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] text-slate-500 font-medium">
                候選站名提案（0–600 公尺分層空間檢索 · 多角度提案）
              </div>
              <div className="flex flex-wrap gap-1">
                {nameProposals.map((cand, idx) => {
                  const active = selectedStation.name.trim() === cand.name;
                  return (
                    <button
                      key={`${cand.sourceType}_${cand.name}`}
                      onClick={() => onUpdateStation(selectedStation.id, { name: cand.name })}
                      className={`px-2 py-1 rounded-md border text-[10px] flex items-center gap-1 transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
                      }`}
                    >
                      <span className={active ? 'text-slate-300' : 'text-slate-400'}>
                        {idx + 1}·{cand.label}
                      </span>
                      <span className="font-medium">{cand.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Station Operational Telemetry */}
        <div className="grid grid-cols-4 divide-x divide-slate-200 py-1 text-center text-xs">
          <div>
            <div className="text-[10px] text-slate-500">候車中</div>
            <div className="font-mono-tabular font-bold text-blue-700 mt-0.5">
              {selectedStation.waiting.length}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">進/出站</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">
              {selectedStation.boardedTotal}/{selectedStation.alightedTotal}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">吞吐容量</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">
              {(STATION_CONFIGS[selectedStation.size].hourlyCapacity / 1000).toFixed(0)}k/時
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">最大編組</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">
              {STATION_CONFIGS[selectedStation.size].maxCars} 節
            </div>
          </div>
        </div>

        {/* Station Size & Upgrade */}
        <div className="space-y-1.5 pt-2 border-t border-slate-200">
          <span className="text-[11px] font-semibold text-slate-600">規模等級與造價</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(STATION_CONFIGS) as StationSize[]).map((sz) => {
              const cfg = STATION_CONFIGS[sz];
              const active = selectedStation.size === sz;
              return (
                <button
                  key={sz}
                  onClick={() => onUpgradeStation(selectedStation.id, sz)}
                  className={`p-2.5 text-left rounded-lg border text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-50/70 border-blue-600 text-slate-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span className="truncate">{cfg.label}</span>
                    <span className="text-[10px] font-mono-tabular text-blue-700">
                      {cfg.maxCars}節
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono-tabular mt-0.5">
                    {(cfg.hourlyCapacity / 1000).toFixed(0)}k/h · 維護 {cfg.maintenance}萬/日
                  </div>
                  <div className="text-[10px] text-amber-700 font-medium font-mono-tabular">
                    造價 {formatCurrencyWan(cfg.cost, lang)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* TOD Rail + Property Development */}
        <div className="space-y-2 pt-2.5 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-amber-600" />
              <span>TOD 上蓋物業開發</span>
            </span>
            {selectedStation.todProperty && (
              <span className="text-[10px] font-mono-tabular font-semibold text-emerald-700">
                +{formatCurrencyWan(selectedStation.todProperty.monthlyRentWan, lang)}/月
              </span>
            )}
          </div>

          {selectedStation.todProperty ? (
            (() => {
              const tod = selectedStation.todProperty;
              const cfg = TOD_CONFIGS[tod.kind];
              const upgradeCost = Math.round(cfg.costWan * 0.7 * difficulty.costMultiplier);
              return (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {cfg.label} · Lv.{tod.level}
                    </span>
                    <span className="font-mono-tabular text-emerald-700 font-semibold">
                      月租 +{formatCurrencyWan(tod.monthlyRentWan, lang)}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    已併入銀行抵押授信，降低全線貸款利率並帶動周邊地價與客流。
                  </p>
                  {tod.level < 3 ? (
                    <button
                      onClick={() => onDevelopTod(selectedStation.id, tod.kind)}
                      className="w-full py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium font-mono-tabular cursor-pointer"
                    >
                      擴建至 Lv.{tod.level + 1} (+65% 月租 · {formatCurrencyWan(upgradeCost, lang)})
                    </button>
                  ) : (
                    <div className="text-[10px] font-medium text-amber-700 text-center py-0.5">
                      已達最高規模 Lv.3
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="space-y-1.5">
              {selectedStation.isDraft && (
                <div className="text-[10px] text-blue-700 bg-blue-50 border border-blue-200 rounded-md px-2 py-1">
                  請先點擊底部「確認建設」竣工後即可開發上蓋物業
                </div>
              )}
              <div className="grid grid-cols-3 gap-1.5">
                {(['retail', 'office', 'apartment'] as TodPropertyKind[]).map((kind) => {
                  const cfg = TOD_CONFIGS[kind];
                  const devCost = Math.round(cfg.costWan * difficulty.costMultiplier);
                  return (
                    <button
                      key={kind}
                      disabled={selectedStation.isDraft}
                      onClick={() => onDevelopTod(selectedStation.id, kind)}
                      className="p-2 rounded-lg border border-slate-200 bg-white hover:border-amber-500 hover:bg-amber-50/40 disabled:opacity-45 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-[11px] font-semibold text-slate-900 truncate">
                        {kind === 'retail' ? '商業廣場' : kind === 'office' ? '寫字樓' : '住宅社區'}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-amber-700 mt-0.5">
                        {formatCurrencyWan(devCost, lang)}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-emerald-700">
                        +{formatCurrencyWan(cfg.baseMonthlyRentWan, lang)}/月
                      </div>
                      {cfg.presaleRebateWan > 0 && (
                        <div className="text-[9px] font-mono-tabular text-blue-700">
                          即返 {formatCurrencyWan(cfg.presaleRebateWan, lang)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Elevation & Platform Config */}
        <div className="space-y-2.5 pt-2.5 border-t border-slate-200 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-700 font-medium">車站標高方式</span>
            <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
              {(
                [
                  {
                    id: 'underground' as const,
                    label: t(lang, 'underground'),
                    meters: -15,
                    depth: 'B1' as TrackDepth,
                  },
                  {
                    id: 'ground' as const,
                    label: t(lang, 'ground'),
                    meters: 0,
                    depth: 'B1' as TrackDepth,
                  },
                  {
                    id: 'elevated' as const,
                    label: t(lang, 'elevated'),
                    meters: 10,
                    depth: 'EL' as TrackDepth,
                  },
                ]
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() =>
                    onUpdateStation(selectedStation.id, {
                      elevationMode: m.id,
                      elevationMeters: m.meters,
                      depth: m.depth,
                    })
                  }
                  className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    selectedStation.elevationMode === m.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">主站台軌面相對地面高度</span>
              <span className="font-mono-tabular font-semibold text-blue-700">
                {selectedStation.elevationMeters > 0
                  ? `+${selectedStation.elevationMeters}m`
                  : `${selectedStation.elevationMeters}m`}
              </span>
            </div>
            <input
              type="range"
              min={-40}
              max={18}
              step={1}
              value={selectedStation.elevationMeters}
              onChange={(e) => {
                const meters = Number(e.target.value);
                const mode: ElevationMode =
                  meters > 2 ? 'elevated' : meters >= -2 ? 'ground' : 'underground';
                const depth: TrackDepth =
                  meters > 2
                    ? 'EL'
                    : meters >= -16
                    ? 'B1'
                    : meters >= -24
                    ? 'B2'
                    : meters >= -30
                    ? 'B3'
                    : meters >= -36
                    ? 'B4'
                    : 'B5';
                onUpdateStation(selectedStation.id, {
                  elevationMeters: meters,
                  elevationMode: mode,
                  depth,
                });
              }}
              className="w-full accent-blue-600"
            />
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">月台擴建</span>
              <span className="font-mono-tabular font-semibold text-blue-700">
                {selectedStation.platforms} 座
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={8}
              value={selectedStation.platforms}
              onChange={(e) => {
                const platforms = Number(e.target.value);
                const baseTp = STATION_CONFIGS[selectedStation.size].throughput;
                onUpdateStation(selectedStation.id, {
                  platforms,
                  throughputCapacity: Math.round(baseTp * (0.7 + platforms * 0.18)),
                });
              }}
              className="w-full accent-blue-600"
            />
          </div>

          <label className="flex items-center justify-between pt-1 cursor-pointer">
            <span className="text-slate-700 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>設為快車停靠站</span>
            </span>
            <input
              type="checkbox"
              checked={selectedStation.isExpressStop}
              onChange={(e) =>
                onUpdateStation(selectedStation.id, { isExpressStop: e.target.checked })
              }
              className="w-4 h-4 accent-blue-600 rounded"
            />
          </label>
        </div>

        {(() => {
          const servingLine = lines.find(
            (l) => !l.isDraft && l.stationIds.includes(selectedStation.id) && l.stationIds.length >= 2
          );
          if (!servingLine) return null;
          return (
            <div className="pt-1">
              <LineElevationProfile
                map={map}
                line={servingLine}
                stations={stations}
                segments={segments}
                compact
                highlightStationId={selectedStation.id}
              />
            </div>
          );
        })()}

        <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-100">
          提示：可直接拖曳地圖上的站點移動位置，或右鍵點擊站點快速移除
        </div>
      </div>
    );
  }

  return null;
};
