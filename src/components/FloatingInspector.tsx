import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { CHINA_METRO_PALETTE } from '../data/defaultBlueprint';
import { resolveOrientedSegmentMeta } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  GeoPoint,
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  SegmentMeta,
  SegmentOperationStatus,
  SelectionTarget,
  TrackAlignmentType,
} from '../types/metro';
import {
  estimateSegmentConstructionCost,
  estimateStationConstructionCostYi,
} from '../utils/economicsEngine';
import {
  computeCurveSpanMidpoint,
  createOffsetBendPoint,
  formatTrackLengthMeters,
  roundGeoPoint,
} from '../utils/geometry';
import {
  getLineSections,
  isSegmentOperational,
  isStationOperationalOnLine,
} from '../utils/lineSections';
import {
  LAND_USE_LABELS,
  type NetworkOdEvaluation,
  type SegmentOdFlow,
  type StationOdFlow,
  undirectedSegmentKey,
} from '../utils/odFlowEngine';
import {
  computeLineOperationTiming,
  computeLineSectionTimings,
  type StationWaitingMetrics,
} from '../utils/trainSimulation';

function formatPax(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

interface FloatingInspectorProps {
  cityPreset: CityPresetId;
  selection: SelectionTarget;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onClose: () => void;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  odEvaluation: NetworkOdEvaluation;
  stationWaiting: Record<string, StationWaitingMetrics>;
  onUpdateStation: (stationId: string, patch: Partial<MetroStation>) => void;
  onRegenerateCandidates: (stationId: string) => void;
  onEnsureCandidates: (stationId: string) => void;
  onDeleteStation: (stationId: string) => void;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onDeleteLine: (lineId: string) => void;
  onUpdateSegmentMeta: (
    lineId: string,
    fromId: string,
    toId: string,
    patch: Partial<SegmentMeta>
  ) => void;
  onSetSectionStatus: (
    lineId: string,
    sectionIndex: number,
    status: SegmentOperationStatus
  ) => void;
  onEraseSegment: (
    lineId: string,
    sectionIndex: number,
    segmentIndex: number
  ) => void;
  onInsertStationAt: (
    geoPos: GeoPoint,
    insertOnSegment: {
      lineId: string;
      sectionIndex?: number;
      segmentIndex: number;
    }
  ) => void;
}

const ALIGNMENT_OPTIONS: ReadonlyArray<{ value: TrackAlignmentType; label: string }> = [
  { value: 'underground', label: '地下' },
  { value: 'elevated', label: '高架' },
  { value: 'at-grade', label: '地面' },
];

const PLATFORM_OPTIONS: ReadonlyArray<{ value: PlatformLayoutType; label: string }> = [
  { value: 'island', label: '岛式' },
  { value: 'side', label: '侧式' },
  { value: 'stacked', label: '叠层' },
];

const SPEED_OPTIONS = [60, 80, 100, 120];

export const FloatingInspector: React.FC<FloatingInspectorProps> = ({
  cityPreset,
  selection,
  collapsed,
  onToggleCollapse,
  onClose,
  stations,
  lines,
  odEvaluation,
  stationWaiting,
  onUpdateStation,
  onRegenerateCandidates,
  onEnsureCandidates,
  onDeleteStation,
  onUpdateLine,
  onDeleteLine,
  onUpdateSegmentMeta,
  onSetSectionStatus,
  onEraseSegment,
  onInsertStationAt,
}) => {
  if (!selection) return null;

  const selectedStation =
    selection.kind === 'station' ? stations[selection.stationId] ?? null : null;

  const selectedLine =
    selection.kind === 'segment'
      ? lines.find((l) => l.id === selection.lineId) ?? null
      : null;

  const fromStation =
    selection.kind === 'segment' ? stations[selection.fromId] ?? null : null;
  const toStation =
    selection.kind === 'segment' ? stations[selection.toId] ?? null : null;

  if (selection.kind === 'station' && !selectedStation) return null;
  if (selection.kind === 'segment' && (!selectedLine || !fromStation || !toStation)) {
    return null;
  }

  const collapsedSummary =
    selection.kind === 'station' && selectedStation
      ? `车站属性 · ${selectedStation.name}`
      : selectedLine && fromStation && toStation
      ? `区间属性 · ${fromStation.name}—${toStation.name}`
      : '属性面板';

  if (collapsed) {
    return (
      <div className="fixed top-20 right-3 z-[900]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200/90 bg-white/88 px-3.5 text-xs font-medium text-slate-800 shadow-md backdrop-blur-md transition-colors hover:bg-white cursor-pointer whitespace-nowrap"
        >
          <ChevronLeft className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span className="max-w-[200px] truncate">{collapsedSummary}</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="悬浮属性面板"
      className="fixed top-20 right-3 z-[900] flex max-h-[calc(100vh-6.5rem)] w-[340px] flex-col rounded-lg border border-slate-200/90 bg-white/88 text-slate-800 shadow-xl backdrop-blur-md transition-transform duration-150 ease-out"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-200/80 px-5 py-3.5">
        <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
          {selection.kind === 'station' ? '车站属性' : '区间/线段属性'}
        </h2>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="收起属性栏"
            aria-label="收起属性栏"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="关闭属性栏"
            aria-label="关闭属性栏"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
        {selection.kind === 'station' && selectedStation && (
          <StationInspectorBody
            station={selectedStation}
            stations={stations}
            lines={lines}
            stationFlow={odEvaluation.stations[selectedStation.id]}
            waitingMetrics={stationWaiting[selectedStation.id]}
            onUpdateStation={onUpdateStation}
            onUpdateLine={onUpdateLine}
            onRegenerateCandidates={onRegenerateCandidates}
            onEnsureCandidates={onEnsureCandidates}
            onDeleteStation={onDeleteStation}
          />
        )}

        {selection.kind === 'segment' &&
          selectedLine &&
          fromStation &&
          toStation && (
            <SegmentInspectorBody
              cityPreset={cityPreset}
              line={selectedLine}
              stations={stations}
              fromStation={fromStation}
              toStation={toStation}
              sectionIndex={selection.sectionIndex}
              segmentIndex={selection.segmentIndex}
              segmentFlow={
                odEvaluation.segments[
                  undirectedSegmentKey(
                    selectedLine.id,
                    fromStation.id,
                    toStation.id
                  )
                ]
              }
              onUpdateLine={onUpdateLine}
              onDeleteLine={onDeleteLine}
              onUpdateSegmentMeta={onUpdateSegmentMeta}
              onSetSectionStatus={onSetSectionStatus}
              onEraseSegment={onEraseSegment}
              onInsertStationAt={onInsertStationAt}
            />
          )}
      </div>
    </aside>
  );
};

interface InfoRowProps {
  label: string;
  value: React.ReactNode;
}

const InfoRow: React.FC<InfoRowProps> = ({ label, value }) => (
  <div className="grid grid-cols-[96px_1fr] items-center gap-3 min-h-[24px]">
    <span className="text-slate-500 whitespace-nowrap">{label}</span>
    <div className="text-right text-slate-800 min-w-0 truncate">{value}</div>
  </div>
);

interface StationInspectorBodyProps {
  station: MetroStation;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  stationFlow?: StationOdFlow;
  waitingMetrics?: StationWaitingMetrics;
  onUpdateStation: (stationId: string, patch: Partial<MetroStation>) => void;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onRegenerateCandidates: (stationId: string) => void;
  onEnsureCandidates: (stationId: string) => void;
  onDeleteStation: (stationId: string) => void;
}

const StationInspectorBody: React.FC<StationInspectorBodyProps> = ({
  station,
  stations,
  lines,
  stationFlow,
  waitingMetrics,
  onUpdateStation,
  onUpdateLine,
  onRegenerateCandidates,
  onEnsureCandidates,
  onDeleteStation,
}) => {
  const servingLines = lines.filter((l) =>
    getLineSections(l).some((sec) => sec.includes(station.id))
  );
  const candidateNames = station.namingContext?.candidates ?? [];
  const isNamingLoading = Boolean(station.namingContext?.isLoading);
  const resolvedDistrict = station.namingContext?.districtName;
  const resolvedNearby = station.namingContext?.nearbyContext;

  React.useEffect(() => {
    if (!isNamingLoading && candidateNames.length === 0) {
      onEnsureCandidates(station.id);
    }
  }, [candidateNames.length, isNamingLoading, onEnsureCandidates, station.id]);

  return (
    <>
      <section className="space-y-3.5">
        <div>
          <label
            htmlFor="station-name-input"
            className="mb-1.5 block text-xs font-medium text-slate-500"
          >
            站名
          </label>
          <input
            id="station-name-input"
            type="text"
            value={station.name}
            maxLength={32}
            placeholder="输入自定义站名（建议2–5字）"
            onChange={(e) => onUpdateStation(station.id, { name: e.target.value })}
            className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              候选站名（2–5字）
            </span>
            <button
              type="button"
              disabled={isNamingLoading}
              onClick={() => onRegenerateCandidates(station.id)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-sky-700 transition-colors hover:border-sky-400 hover:bg-sky-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3 w-3 ${isNamingLoading ? 'animate-spin' : ''}`}
              />
              {isNamingLoading ? '查询中' : '重新生成'}
            </button>
          </div>

          {candidateNames.length === 0 ? (
            <div className="flex h-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-3 text-[11px] text-slate-500">
              {isNamingLoading
                ? '正在从地图查询周边街道与地标…'
                : '暂未匹配周边地名，请点击重新生成或手动输入'}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {candidateNames.map((candidate) => {
                const isCurrent = station.name.trim() === candidate;
                return (
                  <button
                    key={candidate}
                    type="button"
                    onClick={() =>
                      onUpdateStation(station.id, {
                        name: candidate,
                        namingContext: {
                          ...station.namingContext,
                          districtName: resolvedDistrict,
                          nearbyContext: resolvedNearby,
                          candidates: candidateNames,
                          manuallyEdited: true,
                          autoGenerated: true,
                        },
                      })
                    }
                    title={`套用站名：${candidate}`}
                    className={`h-8 truncate rounded-md border px-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      isCurrent
                        ? 'border-sky-500 bg-sky-50 text-sky-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {candidate}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-[110px_1fr] gap-3">
          <div>
            <label
              htmlFor="station-code-input"
              className="mb-1.5 block text-xs font-medium text-slate-500"
            >
              车站编号
            </label>
            <input
              id="station-code-input"
              type="text"
              value={station.code}
              maxLength={12}
              onChange={(e) => onUpdateStation(station.id, { code: e.target.value })}
              className="font-mono-tabular h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-500">
              WGS-84 经纬度
            </span>
            <div className="font-mono-tabular flex h-8 items-center justify-end rounded-md border border-slate-200 bg-slate-50 px-2.5 text-[11px] text-slate-700">
              {station.position.lat.toFixed(4)}, {station.position.lng.toFixed(4)}
            </div>
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            站体敷设方式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {ALIGNMENT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { alignment: opt.value })
                }
                className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  station.alignment === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            站台型式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {PLATFORM_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { platformType: opt.value })
                }
                className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  station.platformType === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <InfoRow
          label="站体建站造价"
          value={
            <span className="font-mono-tabular font-semibold text-amber-700">
              ¥{' '}
              {estimateStationConstructionCostYi(
                station.alignment,
                station.platformType
              ).toFixed(2)}{' '}
              亿元
            </span>
          }
        />
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">所属线路与发车调度</span>
          <span className="text-[11px] text-slate-500">可快捷加车疏散</span>
        </div>
        {servingLines.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
            未通车独立站（切换底部「画笔连线」工具从本站拖曳或点击串联即可通车）
          </p>
        ) : (
          <div className="space-y-3">
            {servingLines.map((line) => {
              const isOperationalHere = isStationOperationalOnLine(
                line,
                station.id,
                stations
              );
              const sectionTimings = computeLineSectionTimings(line, stations);
              const timing = computeLineOperationTiming(line, stations);
              const totalFleet = sectionTimings.reduce(
                (acc, t) => acc + t.fleetCount,
                0
              );
              const cycleMinutes = timing?.cycleMinutes ?? 18;
              const currentHeadway =
                timing?.headwayMinutes ?? line.operationPlan?.headwayMinutes ?? 6;
              const fleetCount = timing?.fleetCount ?? 2;

              const setQuickHeadway = (targetMin: number) => {
                const nextFleet = Math.max(
                  1,
                  Math.min(40, Math.round(cycleMinutes / targetMin))
                );
                onUpdateLine(line.id, {
                  operationPlan: {
                    headwayMinutes: targetMin,
                    fleetCount: nextFleet,
                    trainFormation: line.operationPlan?.trainFormation ?? '6B',
                  },
                });
              };

              const addOneTrain = () => {
                const nextFleet = Math.min(40, fleetCount + 1);
                const nextHeadway = Math.max(
                  1.5,
                  Number((cycleMinutes / nextFleet).toFixed(1))
                );
                onUpdateLine(line.id, {
                  operationPlan: {
                    headwayMinutes: nextHeadway,
                    fleetCount: nextFleet,
                    trainFormation: line.operationPlan?.trainFormation ?? '6B',
                  },
                });
              };

              return (
                <div key={line.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 min-h-[22px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: line.color }}
                      />
                      <span className="text-slate-800 truncate">{line.name}</span>
                    </div>
                    {isOperationalHere ? (
                      <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                        {sectionTimings.length > 1
                          ? `${sectionTimings.length}段独立 · ${currentHeadway}分/班 · 共${totalFleet}列`
                          : `${currentHeadway}分/班 · ${fleetCount}列`}
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-amber-700 shrink-0">
                        在建/预留（暂未通车）
                      </span>
                    )}
                  </div>

                  {isOperationalHere && timing && (
                    <div className="flex items-center gap-1">
                      <div className="grid flex-1 grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-0.5">
                        {[2, 3, 5, 8].map((min) => {
                          const active = Math.abs(currentHeadway - min) < 0.6;
                          return (
                            <button
                              key={min}
                              type="button"
                              onClick={() => setQuickHeadway(min)}
                              className={`font-mono-tabular h-6 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {min}分
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        disabled={fleetCount >= 40}
                        onClick={addOneTrain}
                        title="加开 1 列列车加密运力"
                        className="h-7 rounded-md border border-sky-200 bg-sky-50 px-2 text-[11px] font-medium text-sky-700 transition-colors hover:bg-sky-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                      >
                        +1列
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">候车 / 进出站</span>
          <span className="text-[11px] text-sky-600">实时 OD 模型</span>
        </div>

        <InfoRow
          label="日均进站客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-900">
              {formatPax(stationFlow?.dailyBoardings ?? 0)} 人次
            </span>
          }
        />
        <InfoRow
          label="日均出站客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-900">
              {formatPax(stationFlow?.dailyAlightings ?? 0)} 人次
            </span>
          }
        />
        <InfoRow
          label="换乘客流占比"
          value={
            <span
              className={`font-mono-tabular font-medium ${
                (stationFlow?.transferShare ?? 0) > 0
                  ? 'text-sky-700'
                  : 'text-slate-400'
              }`}
            >
              {((stationFlow?.transferShare ?? 0) * 100).toFixed(1)}%
            </span>
          }
        />
        <InfoRow
          label="当前站台候车"
          value={
            <span
              className={`font-mono-tabular font-medium ${
                waitingMetrics?.status === 'overloaded'
                  ? 'text-rose-600'
                  : waitingMetrics?.status === 'busy'
                  ? 'text-amber-700'
                  : 'text-emerald-700'
              }`}
            >
              约 {formatPax(waitingMetrics?.waitingPax ?? 0)} 人 ·{' '}
              {waitingMetrics?.status === 'overloaded'
                ? '过载'
                : waitingMetrics?.status === 'busy'
                ? '繁忙'
                : '畅通'}
            </span>
          }
        />
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">周边覆盖</span>
          <span className="text-[11px] text-slate-500">
            {isNamingLoading ? '地理反查中…' : '实景反向地理编码'}
          </span>
        </div>

        <InfoRow
          label="所属行政区"
          value={resolvedDistrict ?? (isNamingLoading ? '查询中…' : '待地理反查')}
        />
        <InfoRow
          label="主导用地属性"
          value={
            <span className="text-slate-800">
              {stationFlow
                ? LAND_USE_LABELS[stationFlow.landUse.primaryType]
                : '—'}
            </span>
          }
        />
        <InfoRow
          label="邻近地标/路网"
          value={
            <span className="text-slate-700" title={resolvedNearby}>
              {resolvedNearby ?? (isNamingLoading ? '查询中…' : '待匹配周边路网')}
            </span>
          }
        />
        <InfoRow
          label="800m 覆盖人口"
          value={
            <span className="font-mono-tabular text-slate-800">
              {stationFlow
                ? `${formatPax(stationFlow.landUse.catchmentPop)} 人`
                : '— 人'}
            </span>
          }
        />
      </section>

      <div className="border-t border-slate-200/80 pt-4">
        <button
          type="button"
          onClick={() => onDeleteStation(station.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          删除此车站
        </button>
      </div>
    </>
  );
};

const HEADWAY_PRESETS = [3, 5, 6, 8, 12];

interface SegmentInspectorBodyProps {
  cityPreset: CityPresetId;
  line: MetroLine;
  stations: Record<string, MetroStation>;
  fromStation: MetroStation;
  toStation: MetroStation;
  sectionIndex: number;
  segmentIndex: number;
  segmentFlow?: SegmentOdFlow;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onDeleteLine: (lineId: string) => void;
  onUpdateSegmentMeta: (
    lineId: string,
    fromId: string,
    toId: string,
    patch: Partial<SegmentMeta>
  ) => void;
  onSetSectionStatus: (
    lineId: string,
    sectionIndex: number,
    status: SegmentOperationStatus
  ) => void;
  onEraseSegment: (
    lineId: string,
    sectionIndex: number,
    segmentIndex: number
  ) => void;
  onInsertStationAt: (
    geoPos: GeoPoint,
    insertOnSegment: {
      lineId: string;
      sectionIndex?: number;
      segmentIndex: number;
    }
  ) => void;
}

const SegmentInspectorBody: React.FC<SegmentInspectorBodyProps> = ({
  cityPreset,
  line,
  stations,
  fromStation,
  toStation,
  sectionIndex,
  segmentIndex,
  segmentFlow,
  onUpdateLine,
  onDeleteLine,
  onUpdateSegmentMeta,
  onSetSectionStatus,
  onEraseSegment,
  onInsertStationAt,
}) => {
  const segMeta = resolveOrientedSegmentMeta(
    line.segmentMeta,
    fromStation.id,
    toStation.id
  );
  const waypoints = segMeta.waypoints ?? [];
  const sections = getLineSections(line);
  const currentSection = sections[sectionIndex] ?? [];
  const operational = isSegmentOperational(segMeta);

  const costDetail = estimateSegmentConstructionCost(
    fromStation.position,
    toStation.position,
    segMeta.alignment,
    cityPreset,
    waypoints
  );
  const meters = costDetail.meters;

  const handleInsertMidpoint = () => {
    const mid = computeCurveSpanMidpoint(
      fromStation.position,
      toStation.position,
      waypoints,
      Math.floor(waypoints.length / 2)
    );
    onInsertStationAt(roundGeoPoint(mid), {
      lineId: line.id,
      sectionIndex,
      segmentIndex,
    });
  };

  const handleQuickBend = (side: 'left' | 'right') => {
    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
      waypoints: [
        createOffsetBendPoint(
          fromStation.position,
          toStation.position,
          side,
          0.16
        ),
      ],
    });
  };

  const handleAddWaypoint = () => {
    if (waypoints.length >= 8) return;
    if (waypoints.length === 0) {
      onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
        waypoints: [
          createOffsetBendPoint(
            fromStation.position,
            toStation.position,
            'left',
            0.14
          ),
        ],
      });
      return;
    }
    const insertIdx = Math.floor(waypoints.length / 2);
    const pt = roundGeoPoint(
      computeCurveSpanMidpoint(
        fromStation.position,
        toStation.position,
        waypoints,
        insertIdx
      )
    );
    const next = [...waypoints];
    next.splice(insertIdx, 0, pt);
    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
      waypoints: next,
    });
  };

  const handleStraighten = () => {
    if (waypoints.length === 0) return;
    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
      waypoints: undefined,
    });
  };

  return (
    <>
      <section className="space-y-2.5">
        <InfoRow
          label="所属线路"
          value={
            <span className="inline-flex items-center justify-end gap-2">
              <span
                className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                style={{ backgroundColor: line.color }}
              />
              <span className="font-medium text-slate-900">{line.name}</span>
            </span>
          }
        />

        {sections.length > 1 && (
          <InfoRow
            label="所属独立区段"
            value={
              <span className="font-mono-tabular text-sky-700 font-medium">
                第 {sectionIndex + 1} / {sections.length} 段（{currentSection.length}站）
              </span>
            }
          />
        )}

        <InfoRow
          label="区间起讫"
          value={`${fromStation.name} — ${toStation.name}`}
        />

        <InfoRow
          label="区间长度"
          value={
            <span className="font-mono-tabular font-semibold text-sky-700">
              {formatTrackLengthMeters(meters)}
            </span>
          }
        />

        <InfoRow
          label="估算造价"
          value={
            <span className="font-mono-tabular font-semibold text-amber-700">
              ¥ {costDetail.totalYi.toFixed(2)} 亿元
            </span>
          }
        />

        <div className="flex items-center justify-end gap-2 text-[11px] text-slate-500">
          {costDetail.crossesWater && (
            <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
              跨水系加成 +{Math.round(costDetail.surchargeRate * 100)}%
            </span>
          )}
          <span className="font-mono-tabular">
            综合单价：{costDetail.unitRateYi.toFixed(1)} 亿元 / km
          </span>
        </div>
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-3.5">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">运营状态</span>
            <span
              className={`text-[11px] font-medium ${
                operational ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {operational ? '正式通车运营' : '在建 / 预留（虚线）'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() =>
                onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                  status: 'operational',
                })
              }
              className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                operational
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              正式运营
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                  status: 'under-construction',
                })
              }
              className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                !operational
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              在建 / 预留
            </button>
          </div>
          {currentSection.length >= 3 && (
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onSetSectionStatus(line.id, sectionIndex, 'operational')
                }
                className="h-6 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
              >
                整段正式开通
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetSectionStatus(line.id, sectionIndex, 'under-construction')
                }
                className="h-6 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 cursor-pointer"
              >
                整段设为在建
              </button>
            </div>
          )}
          {!operational && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-amber-700">
              虚线展示 · 暂不发车、不计入 OD 客流与每日维护费。
            </p>
          )}
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            敷设方式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {ALIGNMENT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                    alignment: opt.value,
                  })
                }
                className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  segMeta.alignment === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            设计最高时速 (km/h)
          </span>
          <div className="grid grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {SPEED_OPTIONS.map((speed) => (
              <button
                key={speed}
                type="button"
                onClick={() =>
                  onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                    designSpeedKmh: speed,
                  })
                }
                className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  segMeta.designSpeedKmh === speed
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {speed}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">区间走线弯曲</span>
            <span className="font-mono-tabular text-[11px] font-medium text-sky-700">
              {waypoints.length === 0
                ? '直线'
                : `平滑弯道 · ${waypoints.length} 控点`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => handleQuickBend('left')}
              className="h-7 rounded bg-white text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
            >
              左弯弧
            </button>
            <button
              type="button"
              onClick={() => handleQuickBend('right')}
              className="h-7 rounded bg-white text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
            >
              右弯弧
            </button>
            <button
              type="button"
              disabled={waypoints.length >= 8}
              onClick={handleAddWaypoint}
              className="h-7 rounded bg-white text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-sky-50 hover:text-sky-700 disabled:opacity-40 cursor-pointer"
            >
              加弯点
            </button>
            <button
              type="button"
              disabled={waypoints.length === 0}
              onClick={handleStraighten}
              className="h-7 rounded bg-white text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              拉直
            </button>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            可在地图上直接拖拽线段上的“+”或蓝色圆点调弯，右键圆点删除。
          </p>
        </div>

        <button
          type="button"
          onClick={handleInsertMidpoint}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 transition-colors hover:border-sky-400 hover:bg-sky-50/60 hover:text-sky-700 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          在区间中点新增车站
        </button>
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-3.5">
        <div>
          <label
            htmlFor="line-name-input"
            className="mb-1.5 block text-xs font-medium text-slate-500"
          >
            线路名称
          </label>
          <input
            id="line-name-input"
            type="text"
            value={line.name}
            maxLength={24}
            onChange={(e) => onUpdateLine(line.id, { name: e.target.value })}
            className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            线路标识色
          </span>
          <div className="grid grid-cols-5 gap-2">
            {CHINA_METRO_PALETTE.map((item) => {
              const selected =
                line.color.toLowerCase() === item.color.toLowerCase();
              return (
                <button
                  key={item.color}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => onUpdateLine(line.id, { color: item.color })}
                  className={`h-6 rounded-sm transition-transform cursor-pointer ${
                    selected
                      ? 'ring-2 ring-slate-900 ring-offset-2 ring-offset-white'
                      : 'opacity-90 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: item.color }}
                />
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">运营与断面指标</span>
          <span className="text-[11px] text-sky-600">实时 OD 分配</span>
        </div>

        {!operational && (
          <p className="rounded-md border border-dashed border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-800">
            当前区间为在建/预留状态，切换为「正式运营」后开始分配客流与发车。
          </p>
        )}

        <InfoRow
          label="区间断面客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-900">
              {formatPax(segmentFlow?.dailySectionFlow ?? 0)} 人次/日
            </span>
          }
        />
        <InfoRow
          label="高峰小时断面"
          value={
            <span className="font-mono-tabular text-sky-700">
              {formatPax(segmentFlow?.peakHourFlow ?? 0)} 人次/h
            </span>
          }
        />
        <InfoRow
          label="高峰满载率"
          value={
            <span className="font-mono-tabular text-slate-800">
              {((segmentFlow?.loadFactor ?? 0) * 100).toFixed(1)}%
            </span>
          }
        />

        {(() => {
          const sectionTimings = computeLineSectionTimings(line, stations);
          const matchingTiming =
            sectionTimings.find((t) =>
              t.legs.some(
                (leg) =>
                  (leg.fromId === fromStation.id &&
                    leg.toId === toStation.id) ||
                  (leg.fromId === toStation.id && leg.toId === fromStation.id)
              )
            ) ?? computeLineOperationTiming(line, stations);
          const fleetCount = matchingTiming?.fleetCount ?? 2;
          const currentHeadway =
            matchingTiming?.headwayMinutes ??
            line.operationPlan?.headwayMinutes ??
            6;
          const cycleMinutes = matchingTiming?.cycleMinutes ?? 18;
          const hourlyCapacity = matchingTiming?.hourlyCapacity ?? 14400;

          const applyHeadway = (targetMin: number) => {
            const clamped = Math.max(2, Math.min(20, targetMin));
            const nextFleet = Math.max(
              1,
              Math.min(40, Math.round(cycleMinutes / clamped))
            );
            onUpdateLine(line.id, {
              operationPlan: {
                headwayMinutes: clamped,
                fleetCount: nextFleet,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
              },
            });
          };

          const applyFleet = (nextFleetRaw: number) => {
            const nextFleet = Math.max(1, Math.min(40, nextFleetRaw));
            const nextHeadway = Math.max(
              1.5,
              Number((cycleMinutes / nextFleet).toFixed(1))
            );
            onUpdateLine(line.id, {
              operationPlan: {
                headwayMinutes: nextHeadway,
                fleetCount: nextFleet,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
              },
            });
          };

          return (
            <div className="pt-2 space-y-3 border-t border-slate-200/70">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-500">
                    发车间隔（全线）
                  </span>
                  <span className="font-mono-tabular font-medium text-sky-700">
                    {currentHeadway} 分钟
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
                  {HEADWAY_PRESETS.map((min) => {
                    const active = Math.abs(currentHeadway - min) < 0.6;
                    return (
                      <button
                        key={min}
                        type="button"
                        onClick={() => applyHeadway(min)}
                        className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {min}分
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-500">上线配车数</span>
                  <span className="font-mono-tabular text-[11px] text-slate-500">
                    运力 {formatPax(hourlyCapacity)} 人/h
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1">
                  <button
                    type="button"
                    disabled={fleetCount <= 1}
                    onClick={() => applyFleet(fleetCount - 1)}
                    aria-label="减少配车"
                    className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono-tabular text-xs font-semibold text-slate-900">
                    {fleetCount} 列
                    <span className="ml-1.5 font-normal text-slate-500">
                      （周转 {Math.round(cycleMinutes)} 分）
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={fleetCount >= 40}
                    onClick={() => applyFleet(fleetCount + 1)}
                    aria-label="增加配车"
                    className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      <div className="border-t border-slate-200/80 pt-4 space-y-2">
        <button
          type="button"
          onClick={() => onEraseSegment(line.id, sectionIndex, segmentIndex)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100 cursor-pointer"
        >
          <Scissors className="h-3.5 w-3.5" />
          拆除该区间连线（保留站点）
        </button>
        <button
          type="button"
          onClick={() => onDeleteLine(line.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          删除整条线路
        </button>
      </div>
    </>
  );
};
