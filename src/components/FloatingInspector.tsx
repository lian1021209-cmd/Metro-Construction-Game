import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { CHINA_METRO_PALETTE } from '../data/defaultBlueprint';
import { segmentKey } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  GeoPoint,
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  SegmentMeta,
  SelectionTarget,
  TrackAlignmentType,
} from '../types/metro';
import {
  estimateSegmentConstructionCost,
  estimateStationConstructionCostYi,
} from '../utils/economicsEngine';
import { formatTrackLengthMeters } from '../utils/geometry';
import {
  LAND_USE_LABELS,
  type NetworkOdEvaluation,
  type SegmentOdFlow,
  type StationOdFlow,
  undirectedSegmentKey,
} from '../utils/odFlowEngine';
import {
  computeLineOperationTiming,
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
  onInsertStationAt: (
    geoPos: GeoPoint,
    insertOnSegment: { lineId: string; segmentIndex: number }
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
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700/80 bg-[#131d31]/95 px-3.5 text-xs font-medium text-slate-200 shadow-lg backdrop-blur-sm transition-colors hover:bg-slate-800 hover:text-white cursor-pointer whitespace-nowrap"
        >
          <ChevronLeft className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          <span className="max-w-[200px] truncate">{collapsedSummary}</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="悬浮属性面板"
      className="fixed top-20 right-3 z-[900] flex max-h-[calc(100vh-6.5rem)] w-[340px] flex-col rounded-lg border border-slate-700/80 bg-[#131d31]/95 shadow-2xl backdrop-blur-md transition-transform duration-150 ease-out"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-3.5">
        <h2 className="text-sm font-semibold tracking-wide text-slate-100 truncate">
          {selection.kind === 'station' ? '车站属性' : '区间/线段属性'}
        </h2>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="收起属性栏"
            aria-label="收起属性栏"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="关闭属性栏"
            aria-label="关闭属性栏"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
        {selection.kind === 'station' && selectedStation && (
          <StationInspectorBody
            station={selectedStation}
            lines={lines}
            stationFlow={odEvaluation.stations[selectedStation.id]}
            waitingMetrics={stationWaiting[selectedStation.id]}
            onUpdateStation={onUpdateStation}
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
    <span className="text-slate-400 whitespace-nowrap">{label}</span>
    <div className="text-right text-slate-200 min-w-0 truncate">{value}</div>
  </div>
);

interface StationInspectorBodyProps {
  station: MetroStation;
  lines: MetroLine[];
  stationFlow?: StationOdFlow;
  waitingMetrics?: StationWaitingMetrics;
  onUpdateStation: (stationId: string, patch: Partial<MetroStation>) => void;
  onRegenerateCandidates: (stationId: string) => void;
  onEnsureCandidates: (stationId: string) => void;
  onDeleteStation: (stationId: string) => void;
}

const StationInspectorBody: React.FC<StationInspectorBodyProps> = ({
  station,
  lines,
  stationFlow,
  waitingMetrics,
  onUpdateStation,
  onRegenerateCandidates,
  onEnsureCandidates,
  onDeleteStation,
}) => {
  const servingLines = lines.filter((l) => l.stationIds.includes(station.id));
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
            className="mb-1.5 block text-xs font-medium text-slate-400"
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
            className="h-9 w-full rounded-md border border-slate-700 bg-[#0f172a] px-3 text-xs font-medium text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">
              候选站名（2–5字）
            </span>
            <button
              type="button"
              disabled={isNamingLoading}
              onClick={() => onRegenerateCandidates(station.id)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#0f172a] px-2 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:border-sky-400/60 hover:bg-slate-800 hover:text-sky-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3 w-3 ${isNamingLoading ? 'animate-spin' : ''}`}
              />
              {isNamingLoading ? '查询中' : '重新生成'}
            </button>
          </div>

          {candidateNames.length === 0 ? (
            <div className="flex h-8 items-center justify-center rounded-md border border-slate-800 bg-[#0f172a]/70 px-3 text-[11px] text-slate-400">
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
                        ? 'border-sky-400/80 bg-sky-500/20 text-sky-200'
                        : 'border-slate-700/80 bg-[#0f172a] text-slate-200 hover:border-slate-500 hover:bg-slate-800'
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
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              车站编号
            </label>
            <input
              id="station-code-input"
              type="text"
              value={station.code}
              maxLength={12}
              onChange={(e) => onUpdateStation(station.id, { code: e.target.value })}
              className="font-mono-tabular h-8 w-full rounded-md border border-slate-700 bg-[#0f172a] px-2.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-400">
              WGS-84 经纬度
            </span>
            <div className="font-mono-tabular flex h-8 items-center justify-end rounded-md border border-slate-800 bg-[#0f172a]/70 px-2.5 text-[11px] text-slate-300">
              {station.position.lat.toFixed(4)}, {station.position.lng.toFixed(4)}
            </div>
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-400">
            站体敷设方式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md bg-[#0f172a] p-1">
            {ALIGNMENT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { alignment: opt.value })
                }
                className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  station.alignment === opt.value
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-400">
            站台型式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md bg-[#0f172a] p-1">
            {PLATFORM_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { platformType: opt.value })
                }
                className={`h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  station.platformType === opt.value
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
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
            <span className="font-mono-tabular font-semibold text-amber-300">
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

      <section className="border-t border-slate-800/90 pt-4 space-y-2.5">
        <div className="text-xs font-semibold text-slate-200">所属线路</div>
        {servingLines.length === 0 ? (
          <p className="text-slate-500">暂无关联线路</p>
        ) : (
          <div className="space-y-2">
            {servingLines.map((line) => (
              <div
                key={line.id}
                className="flex items-center justify-between gap-3 min-h-[22px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: line.color }}
                  />
                  <span className="text-slate-200 truncate">{line.name}</span>
                </div>
                <span className="font-mono-tabular text-slate-400 shrink-0">
                  共 {line.stationIds.length} 站
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="border-t border-slate-800/90 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">候车 / 进出站</span>
          <span className="text-[11px] text-sky-400/90">实时 OD 模型</span>
        </div>

        <InfoRow
          label="日均进站客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-100">
              {formatPax(stationFlow?.dailyBoardings ?? 0)} 人次
            </span>
          }
        />
        <InfoRow
          label="日均出站客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-100">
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
                  ? 'text-sky-300'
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
                  ? 'text-rose-300'
                  : waitingMetrics?.status === 'busy'
                  ? 'text-amber-300'
                  : 'text-emerald-300'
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

      <section className="border-t border-slate-800/90 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">周边覆盖</span>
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
            <span className="text-slate-200">
              {stationFlow
                ? LAND_USE_LABELS[stationFlow.landUse.primaryType]
                : '—'}
            </span>
          }
        />
        <InfoRow
          label="邻近地标/路网"
          value={
            <span className="text-slate-300" title={resolvedNearby}>
              {resolvedNearby ?? (isNamingLoading ? '查询中…' : '待匹配周边路网')}
            </span>
          }
        />
        <InfoRow
          label="800m 覆盖人口"
          value={
            <span className="font-mono-tabular text-slate-200">
              {stationFlow
                ? `${formatPax(stationFlow.landUse.catchmentPop)} 人`
                : '— 人'}
            </span>
          }
        />
      </section>

      <div className="border-t border-slate-800/90 pt-4">
        <button
          type="button"
          onClick={() => onDeleteStation(station.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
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
  onInsertStationAt: (
    geoPos: GeoPoint,
    insertOnSegment: { lineId: string; segmentIndex: number }
  ) => void;
}

const SegmentInspectorBody: React.FC<SegmentInspectorBodyProps> = ({
  cityPreset,
  line,
  stations,
  fromStation,
  toStation,
  segmentIndex,
  segmentFlow,
  onUpdateLine,
  onDeleteLine,
  onUpdateSegmentMeta,
  onInsertStationAt,
}) => {
  const key = segmentKey(fromStation.id, toStation.id);
  const segMeta: SegmentMeta = line.segmentMeta[key] ?? {
    alignment: 'underground',
    designSpeedKmh: 80,
  };

  const costDetail = estimateSegmentConstructionCost(
    fromStation.position,
    toStation.position,
    segMeta.alignment,
    cityPreset
  );
  const meters = costDetail.meters;

  const handleInsertMidpoint = () => {
    const mid: GeoPoint = {
      lat: (fromStation.position.lat + toStation.position.lat) / 2,
      lng: (fromStation.position.lng + toStation.position.lng) / 2,
    };
    onInsertStationAt(mid, { lineId: line.id, segmentIndex });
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
              <span className="font-medium text-slate-100">{line.name}</span>
            </span>
          }
        />

        <InfoRow
          label="区间起讫"
          value={`${fromStation.name} — ${toStation.name}`}
        />

        <InfoRow
          label="区间长度"
          value={
            <span className="font-mono-tabular font-semibold text-sky-300">
              {formatTrackLengthMeters(meters)}
            </span>
          }
        />

        <InfoRow
          label="估算造价"
          value={
            <span className="font-mono-tabular font-semibold text-amber-300">
              ¥ {costDetail.totalYi.toFixed(2)} 亿元
            </span>
          }
        />

        <div className="flex items-center justify-end gap-2 text-[11px] text-slate-500">
          {costDetail.crossesWater && (
            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              跨水系加成 +{Math.round(costDetail.surchargeRate * 100)}%
            </span>
          )}
          <span className="font-mono-tabular">
            综合单价：{costDetail.unitRateYi.toFixed(1)} 亿元 / km
          </span>
        </div>
      </section>

      <section className="border-t border-slate-800/90 pt-4 space-y-3.5">
        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-400">
            敷设方式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md bg-[#0f172a] p-1">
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
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-400">
            设计最高时速 (km/h)
          </span>
          <div className="grid grid-cols-4 gap-1 rounded-md bg-[#0f172a] p-1">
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
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {speed}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={handleInsertMidpoint}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-[#0f172a] text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/60 hover:text-sky-300 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          在区间中点新增车站
        </button>
      </section>

      <section className="border-t border-slate-800/90 pt-4 space-y-3.5">
        <div>
          <label
            htmlFor="line-name-input"
            className="mb-1.5 block text-xs font-medium text-slate-400"
          >
            线路名称
          </label>
          <input
            id="line-name-input"
            type="text"
            value={line.name}
            maxLength={24}
            onChange={(e) => onUpdateLine(line.id, { name: e.target.value })}
            className="h-8 w-full rounded-md border border-slate-700 bg-[#0f172a] px-2.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-400">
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
                      ? 'ring-2 ring-white ring-offset-2 ring-offset-[#131d31]'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: item.color }}
                />
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-t border-slate-800/90 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">运营与断面指标</span>
          <span className="text-[11px] text-sky-400/90">实时 OD 分配</span>
        </div>

        <InfoRow
          label="区间断面客流"
          value={
            <span className="font-mono-tabular font-medium text-slate-100">
              {formatPax(segmentFlow?.dailySectionFlow ?? 0)} 人次/日
            </span>
          }
        />
        <InfoRow
          label="高峰小时断面"
          value={
            <span className="font-mono-tabular text-sky-300">
              {formatPax(segmentFlow?.peakHourFlow ?? 0)} 人次/h
            </span>
          }
        />
        <InfoRow
          label="高峰满载率"
          value={
            <span className="font-mono-tabular text-slate-200">
              {((segmentFlow?.loadFactor ?? 0) * 100).toFixed(1)}%
            </span>
          }
        />

        {(() => {
          const timing = computeLineOperationTiming(line, stations);
          const fleetCount = timing?.fleetCount ?? 2;
          const currentHeadway =
            timing?.headwayMinutes ?? line.operationPlan?.headwayMinutes ?? 6;
          const cycleMinutes = timing?.cycleMinutes ?? 18;
          const hourlyCapacity = timing?.hourlyCapacity ?? 14400;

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
            <div className="pt-2 space-y-3 border-t border-slate-800/70">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-400">
                    发车间隔（全线）
                  </span>
                  <span className="font-mono-tabular font-medium text-sky-300">
                    {currentHeadway} 分钟
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-md bg-[#0f172a] p-1">
                  {HEADWAY_PRESETS.map((min) => {
                    const active = Math.abs(currentHeadway - min) < 0.6;
                    return (
                      <button
                        key={min}
                        type="button"
                        onClick={() => applyHeadway(min)}
                        className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-slate-200'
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
                  <span className="font-medium text-slate-400">上线配车数</span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    运力 {formatPax(hourlyCapacity)} 人/h
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#0f172a] px-2 py-1">
                  <button
                    type="button"
                    disabled={fleetCount <= 1}
                    onClick={() => applyFleet(fleetCount - 1)}
                    aria-label="减少配车"
                    className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-300 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono-tabular text-xs font-semibold text-slate-100">
                    {fleetCount} 列
                    <span className="ml-1.5 font-normal text-slate-400">
                      （周转 {Math.round(cycleMinutes)} 分）
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={fleetCount >= 40}
                    onClick={() => applyFleet(fleetCount + 1)}
                    aria-label="增加配车"
                    className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-300 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      <div className="border-t border-slate-800/90 pt-4">
        <button
          type="button"
          onClick={() => onDeleteLine(line.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          删除整条线路
        </button>
      </div>
    </>
  );
};
