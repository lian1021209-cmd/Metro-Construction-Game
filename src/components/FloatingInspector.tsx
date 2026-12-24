import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  LayoutGrid,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
  Scissors,
  ShieldCheck,
  TrainFront,
  Trash2,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { CHINA_METRO_PALETTE, CITY_PRESETS } from '../data/defaultBlueprint';
import { resolveOrientedSegmentMeta } from '../hooks/useMetroStore';
import type {
  CityPresetId,
  CustomCityLocation,
  DepotTier,
  DesignSpeedKmh,
  EconomyMode,
  GeoPoint,
  LineRollingStockType,
  LiveTrainTelemetry,
  MapCameraDimension,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  PlatformLayoutType,
  RealismConfig,
  SegmentFault,
  SegmentMeta,
  SegmentOperationStatus,
  SelectionTarget,
  ShortTurnRatio,
  SignalingSystemType,
  SubstationTier,
  TodLevel,
  TrackAlignmentType,
  TrackedPassengerLiveState,
  TrackedPassengerPlan,
  TrainFormationCode,
  TransferType,
  TripPurpose,
  TurnbackTrackType,
} from '../types/metro';
import {
  findParallelLineForFault,
  findShortTurnBypassForFault,
} from '../utils/achievementsAndReports';
import {
  computeOperationalLineIdsByStation,
  getLineScheduleTags,
  resolveExpressStopsForRun,
  resolveShortTurnForRun,
  SHORT_TURN_RATIO_META,
  suggestDefaultShortTurnEndpoints,
} from '../utils/dispatchSchedules';
import {
  estimateDepotConstructionCostYi,
  estimateDepotLeadTrackCost,
  estimateSegmentConstructionCost,
  estimateStationConstructionDetail,
  estimateSubstationConstructionCostYi,
  isBudgetConstrainedMode,
} from '../utils/economicsEngine';
import {
  FORMATION_SPECS,
  getStationPlatformLengthCars,
  type PlatformLengthCars,
  resolveEffectiveRunFormation,
} from '../utils/formationSpecs';
import {
  computeCurveSpanMidpoint,
  createOffsetBendPoint,
  formatTrackLengthMeters,
  haversineDistanceMeters,
  polylineLengthMeters,
  roundGeoPoint,
  sampleSegmentCurve,
} from '../utils/geometry';
import {
  canOpenSegmentIndividually,
  evaluateOpeningPhaseStatus,
  getLineOperationalRuns,
  getLineSections,
  getLineUniqueStationIds,
  isSectionLoop,
  isSegmentEffectivelyOperational,
  isSegmentReadyToOpen,
  isStationOperationalOnLine,
} from '../utils/lineSections';
import {
  BASE_NO_DEPOT_FLEET_CAP,
  computeDepthDiffTransferPenalty,
  computeExpressOvertakeQuality,
  computeLineDepotCapacity,
  computeTerminalTurnaroundMinutes,
  DEPOT_SPECS,
  getRunMinHeadwayLimit,
  getStationLineDepthMeters,
  getStationTransferType,
  getStationTurnbackType,
  isThroughServiceEnabledAtStation,
  LINE_SPEED_OPTIONS,
  LINE_STANDARD_PRESETS,
  PSD_UPGRADE_COST_YI,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
  SIGNALING_SPECS,
  SIGNALING_UPGRADE_ORDER,
  SUBSTATION_SPECS,
  TRACK_ALIGNMENT_SPECS,
  TRANSFER_TYPE_SPECS,
  TURNBACK_SPECS,
  UNDERGROUND_DEPTH_TIERS,
} from '../utils/lineStandards';
import {
  LAND_USE_LABELS,
  type NetworkOdEvaluation,
  type SegmentOdFlow,
  type StationOdFlow,
  type StationOdPairFlow,
  undirectedSegmentKey,
} from '../utils/odFlowEngine';
import {
  buildStationSampledPassengers,
  computeStationTopDestinations,
} from '../utils/passengerTracking';
import type { NetworkPowerGridReport } from '../utils/powerGridEngine';
import {
  getStationTodMultiplier,
  getStationTodState,
  TOD_LEVEL_SPECS,
} from '../utils/todProsperity';
import {
  computeLineOperationTiming,
  computeLineSectionTimings,
  findActiveFaultOnSpan,
  resolveLineHeadwayForPeriod,
  type SimPeriodLabel,
  type StationWaitingMetrics,
  type TimePeriodInfo,
} from '../utils/trainSimulation';

function formatPax(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

const PURPOSE_BADGE_CLASS: Record<TripPurpose, string> = {
  通勤: 'border-sky-200 bg-sky-50 text-sky-700',
  高鐵接駁: 'border-violet-200 bg-violet-50 text-violet-700',
  商業消費: 'border-amber-200 bg-amber-50 text-amber-800',
  返家: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

interface FloatingInspectorProps {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  economyMode?: EconomyMode;
  realism?: RealismConfig;
  selection: SelectionTarget;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onClose: () => void;
  onSelectTarget?: (target: SelectionTarget) => void;
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  substations?: Record<string, MetroSubstation>;
  powerGridReport?: NetworkPowerGridReport;
  lines: MetroLine[];
  odEvaluation: NetworkOdEvaluation;
  stationWaiting: Record<string, StationWaitingMetrics>;
  timePeriod?: TimePeriodInfo;
  displayTotalMinute?: number;
  trackedPassenger?: TrackedPassengerPlan | null;
  trackedPassengerState?: TrackedPassengerLiveState | null;
  onTrackRandomPassenger?: (
    originStationId: string,
    preferredDestId?: string
  ) => void;
  onSelectTrackedPassengerPlan?: (plan: TrackedPassengerPlan) => void;
  onClearTrackedPassenger?: () => void;
  liveTrainTelemetry?: LiveTrainTelemetry | null;
  cameraDimension?: MapCameraDimension;
  followingTrainId?: string | null;
  followBearingEnabled?: boolean;
  onToggleFollowTrain?: (trainId: string) => void;
  onToggleFollowBearing?: () => void;
  segmentWear?: Record<string, number>;
  activeFaults?: SegmentFault[];
  onRepairFault?: (faultId: string) => void;
  onDispatchShortTurnBypass?: (faultId: string) => void;
  onBoostParallelLine?: (faultId: string) => void;
  onUpdateStation: (stationId: string, patch: Partial<MetroStation>) => void;
  onUpgradeStationTurnback?: (
    stationId: string,
    targetType: TurnbackTrackType
  ) => boolean;
  onUpgradeStationTransferType?: (
    stationId: string,
    targetType: TransferType
  ) => boolean;
  onToggleStationPsd?: (stationId: string) => boolean;
  onOpenInteriorEditor?: (stationId: string) => void;
  onToggleThroughService?: (
    stationId: string,
    lineAId: string,
    lineBId: string
  ) => void;
  onUpgradeLineStationsPlatformLength?: (
    lineId: string,
    targetCars: PlatformLengthCars
  ) => void;
  onRegenerateCandidates: (stationId: string) => void;
  onEnsureCandidates: (stationId: string) => void;
  onDeleteStation: (stationId: string) => void;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onUpgradeLineSignaling?: (
    lineId: string,
    targetSignaling: SignalingSystemType
  ) => boolean;
  onSetLineStandard?: (
    lineId: string,
    rollingStockType: LineRollingStockType,
    defaultSpeedKmh: DesignSpeedKmh,
    applyToExistingSegments?: boolean
  ) => boolean;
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
    status: SegmentOperationStatus,
    opts?: { onlyReady?: boolean }
  ) => void;
  onCreateOpeningPhase?: (
    lineId: string,
    sectionIndex: number,
    startStationId: string,
    endStationId: string,
    name?: string
  ) => { ok: boolean; reason?: string };
  onOpenOpeningPhase?: (
    lineId: string,
    phaseId: string
  ) => { ok: boolean; reason?: string };
  onDeleteOpeningPhase?: (lineId: string, phaseId: string) => void;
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
  onUpdateDepot?: (depotId: string, patch: Partial<MetroDepot>) => void;
  onConnectDepotToStation?: (depotId: string, stationId: string) => boolean;
  onDisconnectDepot?: (depotId: string) => void;
  onDeleteDepot?: (depotId: string) => void;
  onUpdateSubstation?: (
    substationId: string,
    patch: Partial<MetroSubstation>
  ) => void;
  onToggleSubstationLine?: (substationId: string, lineId: string) => void;
  onDeleteSubstation?: (substationId: string) => void;
  onUpdateRealism?: (patch: Partial<RealismConfig>) => void;
}

const ALIGNMENT_OPTIONS: ReadonlyArray<{ value: TrackAlignmentType; label: string }> = [
  { value: 'underground', label: '地下' },
  { value: 'elevated', label: '高架' },
  { value: 'at-grade', label: '地面' },
];

const PLATFORM_OPTIONS: ReadonlyArray<{ value: PlatformLayoutType; label: string }> = [
  { value: 'island', label: '岛式' },
  { value: 'side', label: '侧式' },
  { value: 'double-island', label: '双岛四线' },
  { value: 'stacked', label: '叠层' },
];

export const FloatingInspector: React.FC<FloatingInspectorProps> = ({
  cityPreset,
  customCity,
  economyMode = 'business',
  realism,
  selection,
  collapsed,
  onToggleCollapse,
  onClose,
  onSelectTarget,
  stations,
  depots,
  substations,
  powerGridReport,
  lines,
  odEvaluation,
  stationWaiting,
  timePeriod,
  displayTotalMinute = 440,
  trackedPassenger,
  trackedPassengerState,
  onTrackRandomPassenger,
  onSelectTrackedPassengerPlan,
  onClearTrackedPassenger,
  liveTrainTelemetry,
  cameraDimension = '2d',
  followingTrainId = null,
  followBearingEnabled = false,
  onToggleFollowTrain,
  onToggleFollowBearing,
  segmentWear,
  activeFaults,
  onRepairFault,
  onDispatchShortTurnBypass,
  onBoostParallelLine,
  onUpdateStation,
  onUpgradeStationTurnback,
  onUpgradeStationTransferType,
  onToggleStationPsd,
  onOpenInteriorEditor,
  onToggleThroughService,
  onUpgradeLineStationsPlatformLength,
  onRegenerateCandidates,
  onEnsureCandidates,
  onDeleteStation,
  onUpdateLine,
  onUpgradeLineSignaling,
  onSetLineStandard,
  onDeleteLine,
  onUpdateSegmentMeta,
  onSetSectionStatus,
  onCreateOpeningPhase,
  onOpenOpeningPhase,
  onDeleteOpeningPhase,
  onEraseSegment,
  onInsertStationAt,
  onUpdateDepot,
  onConnectDepotToStation,
  onDisconnectDepot,
  onDeleteDepot,
  onUpdateSubstation,
  onToggleSubstationLine,
  onDeleteSubstation,
  onUpdateRealism,
}) => {
  if (!selection) return null;

  const selectedStation =
    selection.kind === 'station' ? stations[selection.stationId] ?? null : null;

  const selectedDepot =
    selection.kind === 'depot' && depots ? depots[selection.depotId] ?? null : null;

  const selectedSubstation =
    selection.kind === 'substation' && substations
      ? substations[selection.substationId] ?? null
      : null;

  const selectedLine =
    selection.kind === 'segment'
      ? lines.find((l) => l.id === selection.lineId) ?? null
      : null;

  const fromStation =
    selection.kind === 'segment' ? stations[selection.fromId] ?? null : null;
  const toStation =
    selection.kind === 'segment' ? stations[selection.toId] ?? null : null;

  if (selection.kind === 'station' && !selectedStation) return null;
  if (selection.kind === 'depot' && !selectedDepot) return null;
  if (selection.kind === 'substation' && !selectedSubstation) return null;
  if (selection.kind === 'train' && !liveTrainTelemetry) return null;
  if (selection.kind === 'segment' && (!selectedLine || !fromStation || !toStation)) {
    return null;
  }

  const cityCenter = customCity?.center ?? CITY_PRESETS[cityPreset].center;

  const collapsedSummary =
    selection.kind === 'station' && selectedStation
      ? `车站属性 · ${selectedStation.name}`
      : selection.kind === 'depot' && selectedDepot
      ? `段场属性 · ${selectedDepot.name}`
      : selection.kind === 'substation' && selectedSubstation
      ? `变电所 · ${selectedSubstation.name}`
      : selection.kind === 'train' && liveTrainTelemetry
      ? `列车载客 · ${liveTrainTelemetry.lineName}`
      : selectedLine && fromStation && toStation
      ? `区间属性 · ${fromStation.name}—${toStation.name}`
      : '属性面板';

  if (collapsed) {
    return (
      <div className="fixed top-16 right-4 z-[900]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="mf-glass inline-flex h-9 items-center gap-2 rounded-full px-4 text-xs font-medium text-slate-800 transition-all hover:bg-white/95 cursor-pointer whitespace-nowrap"
        >
          <ChevronLeft className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span className="max-w-[200px] truncate">{collapsedSummary}</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="智慧属性抽屉"
      className="mf-glass mf-drawer-slide fixed top-16 right-4 z-[900] flex max-h-[calc(100vh-7.5rem)] w-[348px] flex-col rounded-2xl text-slate-800"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-900/[0.06] px-5 py-3.5">
        <h2 className="text-sm font-semibold tracking-tight text-slate-900 truncate">
          {selection.kind === 'station'
            ? '车站属性'
            : selection.kind === 'depot'
            ? '车辆段 / 停车场'
            : selection.kind === 'substation'
            ? '主变电所与牵引供电'
            : selection.kind === 'train'
            ? '列车实时载客与预告'
            : '区间与线路调度'}
        </h2>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="收起抽屉"
            aria-label="收起抽屉"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-900/[0.05] hover:text-slate-900 cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="关闭抽屉"
            aria-label="关闭抽屉"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-900/[0.05] hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
        {trackedPassenger &&
          trackedPassengerState &&
          (selection.kind !== 'station' ||
            selection.stationId !== trackedPassenger.originId) && (
            <TrackedPassengerLiveCard
              plan={trackedPassenger}
              liveState={trackedPassengerState}
              onSelectTarget={onSelectTarget}
              onTrackAnother={() =>
                onTrackRandomPassenger?.(trackedPassenger.originId)
              }
              onClear={onClearTrackedPassenger}
            />
          )}

        {selection.kind === 'train' && liveTrainTelemetry && (
          <TrainInspectorBody
            telemetry={liveTrainTelemetry}
            cameraDimension={cameraDimension}
            isFollowing={followingTrainId === liveTrainTelemetry.trainId}
            followBearingEnabled={followBearingEnabled}
            onToggleFollowTrain={onToggleFollowTrain}
            onToggleFollowBearing={onToggleFollowBearing}
            onSelectTarget={onSelectTarget}
          />
        )}

        {selection.kind === 'station' && selectedStation && (
          <StationInspectorBody
            cityPreset={cityPreset}
            customCity={customCity}
            station={selectedStation}
            stations={stations}
            depots={depots}
            powerGridReport={powerGridReport}
            lines={lines}
            realism={realism}
            odEvaluation={odEvaluation}
            allStationWaiting={stationWaiting}
            periodLabel={timePeriod?.periodLabel ?? '平峰'}
            displayTotalMinute={displayTotalMinute}
            activeFaults={activeFaults}
            trackedPassenger={trackedPassenger}
            trackedPassengerState={trackedPassengerState}
            onTrackRandomPassenger={onTrackRandomPassenger}
            onSelectTrackedPassengerPlan={onSelectTrackedPassengerPlan}
            onClearTrackedPassenger={onClearTrackedPassenger}
            stationFlow={odEvaluation.stations[selectedStation.id]}
            topOdPairs={odEvaluation.topOdPairsByStation[selectedStation.id]}
            waitingMetrics={stationWaiting[selectedStation.id]}
            onSelectTarget={onSelectTarget}
            onUpdateStation={onUpdateStation}
            onUpgradeStationTurnback={onUpgradeStationTurnback}
            onUpgradeStationTransferType={onUpgradeStationTransferType}
            onToggleStationPsd={onToggleStationPsd}
            onOpenInteriorEditor={onOpenInteriorEditor}
            onToggleThroughService={onToggleThroughService}
            onUpdateLine={onUpdateLine}
            onRegenerateCandidates={onRegenerateCandidates}
            onEnsureCandidates={onEnsureCandidates}
            onDeleteStation={onDeleteStation}
          />
        )}

        {selection.kind === 'depot' && selectedDepot && (
          <DepotInspectorBody
            depot={selectedDepot}
            cityPreset={cityPreset}
            cityCenter={cityCenter}
            customCityActive={Boolean(customCity)}
            realism={realism}
            stations={stations}
            lines={lines}
            onUpdateDepot={onUpdateDepot}
            onConnectDepotToStation={onConnectDepotToStation}
            onDisconnectDepot={onDisconnectDepot}
            onDeleteDepot={onDeleteDepot}
            onSelectTarget={onSelectTarget}
          />
        )}

        {selection.kind === 'substation' && selectedSubstation && (
          <SubstationInspectorBody
            substation={selectedSubstation}
            cityCenter={cityCenter}
            stations={stations}
            lines={lines}
            powerGridReport={powerGridReport}
            onUpdateSubstation={onUpdateSubstation}
            onToggleSubstationLine={onToggleSubstationLine}
            onDeleteSubstation={onDeleteSubstation}
          />
        )}

        {selection.kind === 'segment' &&
          selectedLine &&
          fromStation &&
          toStation && (
            <SegmentInspectorBody
              cityPreset={cityPreset}
              customCity={customCity}
              economyMode={economyMode}
              displayTotalMinute={displayTotalMinute}
              realism={realism}
              line={selectedLine}
              lines={lines}
              stations={stations}
              depots={depots}
              powerGridReport={powerGridReport}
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
              wearPercent={
                segmentWear?.[
                  undirectedSegmentKey(
                    selectedLine.id,
                    fromStation.id,
                    toStation.id
                  )
                ] ?? 0
              }
              activeFault={findActiveFaultOnSpan(
                activeFaults,
                selectedLine.id,
                fromStation.id,
                toStation.id
              )}
              activeFaults={activeFaults}
              odEvaluation={odEvaluation}
              timePeriod={timePeriod}
              onRepairFault={onRepairFault}
              onDispatchShortTurnBypass={onDispatchShortTurnBypass}
              onBoostParallelLine={onBoostParallelLine}
              onSelectTarget={onSelectTarget}
              onUpdateLine={onUpdateLine}
              onUpgradeLineSignaling={onUpgradeLineSignaling}
              onSetLineStandard={onSetLineStandard}
              onUpgradeLineStationsPlatformLength={
                onUpgradeLineStationsPlatformLength
              }
              onDeleteLine={onDeleteLine}
              onUpdateSegmentMeta={onUpdateSegmentMeta}
              onSetSectionStatus={onSetSectionStatus}
              onCreateOpeningPhase={onCreateOpeningPhase}
              onOpenOpeningPhase={onOpenOpeningPhase}
              onDeleteOpeningPhase={onDeleteOpeningPhase}
              onEraseSegment={onEraseSegment}
              onInsertStationAt={onInsertStationAt}
              onUpdateRealism={onUpdateRealism}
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

interface TrackedPassengerLiveCardProps {
  plan: TrackedPassengerPlan;
  liveState: TrackedPassengerLiveState;
  onSelectTarget?: (target: SelectionTarget) => void;
  onTrackAnother?: () => void;
  onClear?: () => void;
}

const TrackedPassengerLiveCard: React.FC<TrackedPassengerLiveCardProps> = ({
  plan,
  liveState,
  onSelectTarget,
  onTrackAnother,
  onClear,
}) => {
  const statusTone =
    liveState.status === '已抵達'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : liveState.status === '乘車中'
      ? 'border-sky-200 bg-sky-50 text-sky-700'
      : liveState.status === '換乘步行中'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-white text-slate-700';

  const satTone =
    plan.satisfactionLabel === '滿意'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : plan.satisfactionLabel === '尚可'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-rose-200 bg-rose-50 text-rose-700';

  const usedThrough = plan.legs.some((l) => l.isThroughService);

  return (
    <div className="rounded-md border border-sky-300/90 bg-sky-50/55 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span className="font-semibold text-slate-900 truncate">
            {plan.personaLabel}
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 ${
              PURPOSE_BADGE_CLASS[plan.purpose]
            }`}
          >
            {plan.purpose}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onTrackAnother && (
            <button
              type="button"
              onClick={onTrackAnother}
              title="换一位乘客"
              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              换一位
            </button>
          )}
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              title="取消追踪"
              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              结束
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 text-[11px] font-medium text-slate-800">
        <button
          type="button"
          onClick={() =>
            onSelectTarget?.({ kind: 'station', stationId: plan.originId })
          }
          className="rounded bg-white px-1.5 py-0.5 border border-slate-200 hover:border-sky-300 hover:text-sky-700 cursor-pointer"
        >
          {plan.originName}
        </button>
        {plan.transferStationNames.map((tName, idx) => (
          <React.Fragment key={`${tName}-${idx}`}>
            <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
            <span className="rounded bg-amber-50 px-1.5 py-0.5 border border-amber-200 text-amber-800 text-[10px]">
              换乘·{tName}
            </span>
          </React.Fragment>
        ))}
        {plan.transferStationNames.length === 0 && usedThrough && (
          <>
            <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 border border-emerald-200 text-emerald-700 text-[10px]">
              贯通免换乘
            </span>
          </>
        )}
        <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
        <button
          type="button"
          onClick={() =>
            onSelectTarget?.({ kind: 'station', stationId: plan.destinationId })
          }
          className="rounded bg-white px-1.5 py-0.5 border border-slate-200 hover:border-sky-300 hover:text-sky-700 cursor-pointer"
        >
          {plan.destinationName}
        </button>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${statusTone}`}
          >
            {liveState.status}
          </span>
          <span className="font-mono-tabular text-[11px] text-slate-600">
            总耗时 {plan.estimatedTotalMinutes.toFixed(1)} 分 · 余{' '}
            {liveState.remainingMinutes.toFixed(1)} 分
          </span>
        </div>
        <p className="text-[11px] leading-snug text-slate-700">
          {liveState.detailText}
        </p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
          <div
            className="h-full rounded-full bg-sky-600 transition-all duration-200"
            style={{ width: `${liveState.progressPercent}%` }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <span
          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold font-mono-tabular whitespace-nowrap ${satTone}`}
        >
          {plan.satisfactionLabel} · {plan.satisfactionScore}分
        </span>
        {plan.satisfactionReasons.map((reason) => (
          <span
            key={reason}
            className="rounded border border-slate-200 bg-white/90 px-1.5 py-0.5 text-[10px] text-slate-600"
          >
            {reason}
          </span>
        ))}
      </div>
    </div>
  );
};

interface TrainInspectorBodyProps {
  telemetry: LiveTrainTelemetry;
  cameraDimension?: MapCameraDimension;
  isFollowing?: boolean;
  followBearingEnabled?: boolean;
  onToggleFollowTrain?: (trainId: string) => void;
  onToggleFollowBearing?: () => void;
  onSelectTarget?: (target: SelectionTarget) => void;
}

const TrainInspectorBody: React.FC<TrainInspectorBodyProps> = ({
  telemetry,
  cameraDimension = '2d',
  isFollowing = false,
  followBearingEnabled = false,
  onToggleFollowTrain,
  onToggleFollowBearing,
  onSelectTarget,
}) => {
  const loadPct = Math.round(telemetry.loadFactor * 1000) / 10;
  const loadTone =
    telemetry.loadFactor >= 0.95
      ? { bar: 'bg-rose-500', text: 'text-rose-700', badge: 'border-rose-200 bg-rose-50 text-rose-700', label: '超载拥挤' }
      : telemetry.loadFactor >= 0.7
      ? { bar: 'bg-amber-500', text: 'text-amber-700', badge: 'border-amber-200 bg-amber-50 text-amber-800', label: '高峰繁忙' }
      : { bar: 'bg-emerald-500', text: 'text-emerald-700', badge: 'border-emerald-200 bg-emerald-50 text-emerald-700', label: '乘坐舒适' };

  const roleLabel =
    telemetry.serviceRole === 'express'
      ? '大站快车'
      : telemetry.serviceRole === 'short-turn'
      ? '小交路区间车'
      : '大交路全程车';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onToggleFollowTrain?.(telemetry.trainId)}
          className={`inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-all whitespace-nowrap ${
            isFollowing
              ? 'border-sky-500 bg-sky-600 text-white shadow-sm hover:bg-sky-500'
              : 'border-slate-200/90 bg-white/90 text-slate-800 shadow-2xs hover:border-sky-300 hover:bg-sky-50/70 hover:text-sky-700'
          }`}
        >
          <Crosshair className={`h-3.5 w-3.5 shrink-0 ${isFollowing ? 'animate-pulse' : ''}`} />
          {isFollowing ? '正在跟隨視角' : '自動跟隨視角'}
        </button>

        {isFollowing && (
          <button
            type="button"
            onClick={() => onToggleFollowBearing?.()}
            title={
              cameraDimension === '2.5d'
                ? '切換正北固定 / 鏡頭隨車頭方向旋轉'
                : '切換旋轉偏好（2.5D 視角下即時生效）'
            }
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              followBearingEnabled
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                : 'border-slate-200 bg-white/90 text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Navigation
              className={`h-3 w-3 shrink-0 transition-transform ${
                followBearingEnabled ? 'rotate-45 text-indigo-600' : 'text-slate-500'
              }`}
            />
            {followBearingEnabled ? '車頭旋轉' : '正北固定'}
          </button>
        )}
      </div>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="inline-block h-3 w-3 rounded-xs shrink-0"
              style={{ backgroundColor: telemetry.lineColor }}
            />
            <span className="text-sm font-semibold text-slate-900 truncate">
              {telemetry.lineName}
            </span>
          </div>
          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 whitespace-nowrap shrink-0">
            {telemetry.formationCode} · {roleLabel}
          </span>
        </div>

        <InfoRow
          label="当前运行状态"
          value={
            <span className="font-medium text-slate-800">
              {telemetry.isDwelling
                ? `停靠中：${telemetry.currentStationName ?? telemetry.toStationName}`
                : `${telemetry.fromStationName} → ${telemetry.toStationName}`}
            </span>
          }
        />
        <InfoRow
          label="开往终点站"
          value={
            <span className="inline-flex items-center gap-1 font-medium text-slate-900">
              <Navigation className="h-3 w-3 text-sky-600" />
              {telemetry.terminusName}
            </span>
          }
        />
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <TrainFront className="h-3.5 w-3.5 text-sky-600" />
            实时车厢载客量
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${loadTone.badge}`}
          >
            {loadTone.label}
          </span>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono-tabular text-base font-semibold text-slate-900">
              {formatPax(telemetry.onboardPax)}{' '}
              <span className="text-xs font-normal text-slate-500">
                / {formatPax(telemetry.capacityPax)} 人
              </span>
            </span>
            <span className={`font-mono-tabular text-xs font-semibold ${loadTone.text}`}>
              满载率 {loadPct.toFixed(1)}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all duration-200 ${loadTone.bar}`}
              style={{ width: `${Math.min(100, loadPct)}%` }}
            />
          </div>
        </div>

        <div className="rounded-md border border-indigo-200 bg-indigo-50/60 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-indigo-950">
              即将下一站下车预告
            </span>
            <span className="font-mono-tabular text-[10px] text-indigo-700">
              {telemetry.isDwelling
                ? '正在本站上下客'
                : `约 ${telemetry.etaNextMinutes.toFixed(1)} 分到站`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                onSelectTarget?.({
                  kind: 'station',
                  stationId: telemetry.nextStationId,
                })
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-900 hover:underline cursor-pointer truncate"
            >
              <MapPin className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
              {telemetry.nextStationName}
            </button>
            <span className="font-mono-tabular text-xs font-semibold text-indigo-700 whitespace-nowrap shrink-0">
              预计下车约 {formatPax(telemetry.alightingNextPax)} 人
            </span>
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">
            车内乘客主要终点分布
          </span>
          <span className="text-[10px] text-slate-500">点击站点跳转</span>
        </div>
        <div className="space-y-1.5">
          {telemetry.downstreamDestinations.map((dest) => (
            <button
              key={dest.stationId}
              type="button"
              onClick={() =>
                onSelectTarget?.({
                  kind: 'station',
                  stationId: dest.stationId,
                })
              }
              className="flex w-full items-center justify-between gap-2 rounded border border-slate-200/80 bg-white px-2.5 py-1.5 text-[11px] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40 cursor-pointer"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate font-medium text-slate-900">
                  {dest.stationName}
                </span>
                <span
                  className={`rounded border px-1 py-0.2 text-[9px] font-medium whitespace-nowrap shrink-0 ${
                    PURPOSE_BADGE_CLASS[dest.purpose]
                  }`}
                >
                  {dest.purpose}
                </span>
              </div>
              <span className="font-mono-tabular font-semibold text-slate-800 whitespace-nowrap shrink-0">
                {formatPax(dest.paxCount)} 人 · {dest.sharePercent.toFixed(0)}%
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};

interface StationInspectorBodyProps {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  station: MetroStation;
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  powerGridReport?: NetworkPowerGridReport;
  lines: MetroLine[];
  realism?: RealismConfig;
  odEvaluation: NetworkOdEvaluation;
  allStationWaiting: Record<string, StationWaitingMetrics>;
  periodLabel: SimPeriodLabel;
  displayTotalMinute: number;
  activeFaults?: SegmentFault[];
  trackedPassenger?: TrackedPassengerPlan | null;
  trackedPassengerState?: TrackedPassengerLiveState | null;
  onTrackRandomPassenger?: (
    originStationId: string,
    preferredDestId?: string
  ) => void;
  onSelectTrackedPassengerPlan?: (plan: TrackedPassengerPlan) => void;
  onClearTrackedPassenger?: () => void;
  stationFlow?: StationOdFlow;
  topOdPairs?: StationOdPairFlow[];
  waitingMetrics?: StationWaitingMetrics;
  onSelectTarget?: (target: SelectionTarget) => void;
  onUpdateStation: (stationId: string, patch: Partial<MetroStation>) => void;
  onUpgradeStationTurnback?: (
    stationId: string,
    targetType: TurnbackTrackType
  ) => boolean;
  onUpgradeStationTransferType?: (
    stationId: string,
    targetType: TransferType
  ) => boolean;
  onToggleStationPsd?: (stationId: string) => boolean;
  onOpenInteriorEditor?: (stationId: string) => void;
  onToggleThroughService?: (
    stationId: string,
    lineAId: string,
    lineBId: string
  ) => void;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onRegenerateCandidates: (stationId: string) => void;
  onEnsureCandidates: (stationId: string) => void;
  onDeleteStation: (stationId: string) => void;
}

const PLATFORM_LENGTH_OPTIONS: ReadonlyArray<{
  cars: PlatformLengthCars;
  label: string;
  costHint: string;
}> = [
  { cars: 4, label: '4节', costHint: '0.85x' },
  { cars: 6, label: '6节', costHint: '1.0x' },
  { cars: 8, label: '8节', costHint: '1.25x' },
];

const FORMATION_OPTIONS: TrainFormationCode[] = ['4B', '6B', '8A'];

const StationInspectorBody: React.FC<StationInspectorBodyProps> = ({
  cityPreset,
  customCity,
  station,
  stations,
  depots,
  powerGridReport,
  lines,
  realism,
  odEvaluation,
  allStationWaiting,
  periodLabel,
  displayTotalMinute,
  activeFaults,
  trackedPassenger,
  trackedPassengerState,
  onTrackRandomPassenger,
  onSelectTrackedPassengerPlan,
  onClearTrackedPassenger,
  stationFlow,
  topOdPairs,
  waitingMetrics,
  onSelectTarget,
  onUpdateStation,
  onUpgradeStationTurnback,
  onUpgradeStationTransferType,
  onToggleStationPsd,
  onOpenInteriorEditor,
  onToggleThroughService,
  onUpdateLine,
  onRegenerateCandidates,
  onEnsureCandidates,
  onDeleteStation,
}) => {
  const platformLengthCars = getStationPlatformLengthCars(station);
  const turnbackType = getStationTurnbackType(station);
  const transferType = getStationTransferType(station);
  const formationLimitEnabled = realism?.formationPlatformLimit !== false;
  const servingLines = lines.filter((l) =>
    getLineSections(l).some((sec) => sec.includes(station.id))
  );
  const primarySignaling = servingLines[0]
    ? resolveLineSignaling(servingLines[0])
    : 'fixed-block';
  const terminalTurnaroundMin = computeTerminalTurnaroundMinutes(
    station,
    primarySignaling,
    false
  );
  const operationalServingLines = servingLines.filter((l) =>
    isStationOperationalOnLine(l, station.id, stations)
  );
  const topDestinations = React.useMemo(
    () =>
      computeStationTopDestinations(
        station.id,
        stations,
        odEvaluation,
        periodLabel,
        5
      ),
    [odEvaluation, periodLabel, station.id, stations]
  );
  const sampledPassengers = React.useMemo(
    () =>
      operationalServingLines.length > 0 && topDestinations.length > 0
        ? buildStationSampledPassengers({
            originId: station.id,
            lines,
            stations,
            odEvaluation,
            stationWaiting: allStationWaiting,
            currentSimTotalMinute: displayTotalMinute,
            periodLabel,
            activeFaults,
          })
        : [],
    // 僅隨站點、路網結構與時段變動抽樣，避免隨模擬分鐘跳動刷新列表
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [station.id, odEvaluation, periodLabel, operationalServingLines.length]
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
        {onOpenInteriorEditor && (
          <div className="rounded-xl border border-slate-200/90 bg-gradient-to-r from-slate-50 to-sky-50/60 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-900">
                  站內空間與月台佈局
                </div>
                <div className="truncate font-mono-tabular text-[10px] text-slate-500">
                  {station.interiorMetrics
                    ? `${station.interiorMetrics.detectedLayoutLabel} · 容量 ${station.interiorMetrics.capacityBonusFactor.toFixed(2)}× · 步行 ${station.interiorMetrics.estimatedTransferMinutes.toFixed(1)}分`
                    : 'B1 站廳 / B2 站台 / 扶梯與閘機自由設計'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenInteriorEditor(station.id)}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-slate-900 px-3 text-[11px] font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>編輯站內月台</span>
              </button>
            </div>
          </div>
        )}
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
            站体敷设方式与埋深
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

          {station.alignment === 'underground' ? (
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 whitespace-nowrap">
                地下主体埋深
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-0.5">
                {UNDERGROUND_DEPTH_TIERS.map((depthVal) => {
                  const curDepth = getStationLineDepthMeters(
                    station,
                    servingLines[0]?.id,
                    station.alignment
                  );
                  const active = curDepth === depthVal;
                  return (
                    <button
                      key={depthVal}
                      type="button"
                      onClick={() => {
                        const nextLineDepths = { ...(station.lineDepthsMeters ?? {}) };
                        if (servingLines[0]) {
                          nextLineDepths[servingLines[0].id] = depthVal;
                        }
                        onUpdateStation(station.id, {
                          depthMeters: depthVal,
                          ...(servingLines[0] ? { lineDepthsMeters: nextLineDepths } : {}),
                        });
                      }}
                      className={`font-mono-tabular h-6 rounded px-2 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {depthVal}m
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <span>站台高程标高</span>
              <span className="font-mono-tabular font-medium text-slate-700">
                {station.alignment === 'elevated' ? '+9m 高架站台' : '0m 地面站台'}
              </span>
            </div>
          )}

          {servingLines.length >= 2 && (
            <div className="mt-2 rounded-md border border-slate-200/90 bg-slate-50/75 p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold text-slate-700">各线垂直埋深分布</span>
                <span className="text-slate-400">可点击切层</span>
              </div>
              <div className="space-y-1">
                {servingLines.map((ln) => {
                  const lnDepth = getStationLineDepthMeters(
                    station,
                    ln.id,
                    station.alignment
                  );
                  return (
                    <div
                      key={`depth-${ln.id}`}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="h-2 w-2 rounded-xs shrink-0"
                          style={{ backgroundColor: ln.color }}
                        />
                        <span className="truncate font-medium text-slate-700">
                          {ln.name}
                        </span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {UNDERGROUND_DEPTH_TIERS.map((d) => (
                          <button
                            key={`${ln.id}-${d}`}
                            type="button"
                            onClick={() =>
                              onUpdateStation(station.id, {
                                lineDepthsMeters: {
                                  ...(station.lineDepthsMeters ?? {}),
                                  [ln.id]: d,
                                },
                              })
                            }
                            className={`font-mono-tabular rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                              lnDepth === d
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {d}m
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {(() => {
                let worstDiff: ReturnType<typeof computeDepthDiffTransferPenalty> | null =
                  null;
                for (let i = 0; i < servingLines.length; i += 1) {
                  for (let j = i + 1; j < servingLines.length; j += 1) {
                    const diff = computeDepthDiffTransferPenalty(
                      station,
                      servingLines[i].id,
                      servingLines[j].id
                    );
                    if (!worstDiff || diff.depthGapMeters > worstDiff.depthGapMeters) {
                      worstDiff = diff;
                    }
                  }
                }
                if (!worstDiff || worstDiff.extraWalkMinutes <= 0) return null;
                return (
                  <p className="font-mono-tabular text-[10px] leading-snug text-amber-700">
                    {worstDiff.isDeepLongPassage
                      ? `长通道换乘提示：两线埋深差 ${worstDiff.depthGapMeters}m，步行换乘额外 +${worstDiff.extraWalkMinutes.toFixed(
                          1
                        )} 分钟`
                      : `立体换乘高差 ${worstDiff.depthGapMeters}m（步行 +${worstDiff.extraWalkMinutes.toFixed(
                          1
                        )} 分钟）`}
                  </p>
                );
              })()}
            </div>
          )}
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            站台型式
          </span>
          <div className="grid grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {PLATFORM_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { platformType: opt.value })
                }
                className={`h-7 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  station.platformType === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {station.platformType === 'double-island' && (
            <p className="mt-1 text-[10px] leading-snug text-emerald-700">
              双岛四线越行站：大站快车可无阻越行待避慢车，大幅减少共轨混跑延误。
            </p>
          )}
        </div>

        <div className="rounded-md border border-slate-200/90 bg-slate-50/75 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
              <ShieldCheck
                className={`h-3.5 w-3.5 shrink-0 ${
                  station.hasPlatformScreenDoors
                    ? 'text-emerald-600'
                    : 'text-slate-400'
                }`}
              />
              <span>安全屏蔽门 (PSD)</span>
            </span>
            <button
              type="button"
              onClick={() => {
                if (onToggleStationPsd) {
                  onToggleStationPsd(station.id);
                } else {
                  onUpdateStation(station.id, {
                    hasPlatformScreenDoors: !station.hasPlatformScreenDoors,
                  });
                }
              }}
              className={`h-6 rounded px-2 text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                station.hasPlatformScreenDoors
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'border border-sky-200 bg-white text-sky-700 hover:bg-sky-50'
              }`}
            >
              {station.hasPlatformScreenDoors
                ? '已安装 · 点击拆除'
                : `加装 +¥${PSD_UPGRADE_COST_YI.toFixed(2)}亿`}
            </button>
          </div>
          <p className="text-[10px] leading-snug text-slate-500">
            {station.hasPlatformScreenDoors
              ? '已启用安全门防护：乘降更快速 (-5s/站)，且相邻两站均装 PSD 可免疫轨行区异物侵入急停故障。'
              : '未装屏蔽门：存在乘客物品或异物跌落轨行区引发急停限速 (35 km/h) 的运营隐患。'}
          </p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">
              站台有效长度（编组上限）
            </span>
            <span className="text-[10px] text-slate-400">
              {formationLimitEnabled ? '限制最大编组' : '限制已关闭'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {PLATFORM_LENGTH_OPTIONS.map((opt) => (
              <button
                key={opt.cars}
                type="button"
                onClick={() =>
                  onUpdateStation(station.id, { platformLengthCars: opt.cars })
                }
                className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  platformLengthCars === opt.cars
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label} ({opt.costHint})
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">
              折返线 / 渡线配置
            </span>
            <span className="font-mono-tabular text-[10px] text-sky-700">
              端头折返 {terminalTurnaroundMin.toFixed(1)}分 · 最小{' '}
              {(primarySignaling === 'fao'
                ? TURNBACK_SPECS[turnbackType].faoMinHeadwayMinutes
                : TURNBACK_SPECS[turnbackType].minHeadwayMinutes
              ).toFixed(1)}
              分
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {(['single-crossover', 'double-reversing'] as TurnbackTrackType[]).map(
              (tbType) => {
                const spec = TURNBACK_SPECS[tbType];
                const active = turnbackType === tbType;
                return (
                  <button
                    key={tbType}
                    type="button"
                    onClick={() => {
                      if (onUpgradeStationTurnback) {
                        onUpgradeStationTurnback(station.id, tbType);
                      } else {
                        onUpdateStation(station.id, { turnbackType: tbType });
                      }
                    }}
                    className={`h-7 rounded px-1.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {spec.label}
                    {tbType === 'double-reversing' && !active
                      ? ` (+¥${spec.upgradeCostYi.toFixed(1)}亿)`
                      : ''}
                  </button>
                );
              }
            )}
          </div>
          <p className="mt-1 text-[10px] text-slate-400">
            {TURNBACK_SPECS[turnbackType].description}
          </p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">
              换乘衔接型态
            </span>
            <span className="font-mono-tabular text-[10px] text-sky-700">
              换乘耗时 {TRANSFER_TYPE_SPECS[transferType].transferPenaltyMin.toFixed(1)} 分
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {(
              ['cross-platform', 'passage', 'out-of-station'] as TransferType[]
            ).map((tType) => {
              const spec = TRANSFER_TYPE_SPECS[tType];
              const active = transferType === tType;
              return (
                <button
                  key={tType}
                  type="button"
                  onClick={() => {
                    if (onUpgradeStationTransferType) {
                      onUpgradeStationTransferType(station.id, tType);
                    } else {
                      onUpdateStation(station.id, { transferType: tType });
                    }
                  }}
                  title={spec.description}
                  className={`h-7 rounded px-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {spec.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[10px] text-slate-400">
            {TRANSFER_TYPE_SPECS[transferType].description}
          </p>
        </div>

        {(() => {
          const stationCost = estimateStationConstructionDetail(
            station.alignment,
            station.platformType,
            platformLengthCars,
            formationLimitEnabled,
            transferType,
            {
              position: station.position,
              cityPreset,
              customCityCenter: customCity?.center ?? null,
              todLevel: station.todState?.level,
            }
          );
          return (
            <div className="space-y-1">
              <InfoRow
                label="站体建站造价"
                value={
                  <span className="font-mono-tabular font-semibold text-amber-700">
                    ¥ {stationCost.totalYi.toFixed(2)} 亿元
                  </span>
                }
              />
              {stationCost.demolitionSurchargeYi > 0 && (
                <div className="flex items-center justify-between text-[10px] text-slate-500">
                  <span>{stationCost.demolitionLabel}</span>
                  <span className="font-mono-tabular text-amber-700">
                    征地拆迁 +¥{stationCost.demolitionSurchargeYi.toFixed(2)}亿
                  </span>
                </div>
              )}
            </div>
          );
        })()}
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
              const sectionTimings = computeLineSectionTimings(
                line,
                stations,
                lines,
                realism,
                depots,
                periodLabel,
                activeFaults,
                powerGridReport
              );
              const timing = computeLineOperationTiming(
                line,
                stations,
                lines,
                realism,
                depots,
                periodLabel,
                activeFaults,
                powerGridReport
              );
              const scheduleTags = getLineScheduleTags(line, lines, stations);
              const totalFleet = sectionTimings.reduce(
                (acc, t) => acc + t.fleetCount,
                0
              );
              const cycleMinutes = timing?.cycleMinutes ?? 18;
              const currentHeadway =
                timing?.headwayMinutes ?? line.operationPlan?.headwayMinutes ?? 6;
              const fleetCount = timing?.fleetCount ?? 2;
              const fleetCap = timing?.fleetCap ?? 40;
              const minHeadwayLimit = timing?.minHeadwayLimitMin ?? 4.0;

              const setQuickHeadway = (targetMin: number) => {
                const clampedMin = Math.max(minHeadwayLimit, targetMin);
                const nextFleet = Math.max(
                  1,
                  Math.min(fleetCap, Math.round(cycleMinutes / clampedMin))
                );
                onUpdateLine(line.id, {
                  operationPlan: {
                    ...line.operationPlan,
                    headwayMinutes: clampedMin,
                    fleetCount: nextFleet,
                    trainFormation: line.operationPlan?.trainFormation ?? '6B',
                  },
                });
              };

              const addOneTrain = () => {
                const nextFleet = Math.min(fleetCap, fleetCount + 1);
                const nextHeadway = Math.max(
                  minHeadwayLimit,
                  Number((cycleMinutes / nextFleet).toFixed(1))
                );
                onUpdateLine(line.id, {
                  operationPlan: {
                    ...line.operationPlan,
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
                        {currentHeadway}分/班 · 共{totalFleet}列
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-amber-700 shrink-0">
                        在建/预留（暂未通车）
                      </span>
                    )}
                  </div>
                  {isOperationalHere && scheduleTags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-4.5">
                      {scheduleTags.map((tag) => (
                        <span
                          key={tag}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                            tag.includes('快车')
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-sky-200 bg-sky-50 text-sky-700'
                          }`}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {isOperationalHere && timing && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <div className="grid flex-1 grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-0.5">
                          {[1.5, 3, 5, 8].map((min) => {
                            const active = Math.abs(currentHeadway - min) < 0.4;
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
                          onClick={addOneTrain}
                          title="加开 1 列列车加密运力"
                          className="h-7 rounded-md border border-sky-200 bg-sky-50 px-2 text-[11px] font-medium text-sky-700 transition-colors hover:bg-sky-100 whitespace-nowrap cursor-pointer"
                        >
                          +1列
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono-tabular">
                        <span>
                          配车 {fleetCount}/{fleetCap} 列
                          {(timing.connectedDepotCount ?? 0) === 0
                            ? '（无车辆段限4列）'
                            : ''}
                        </span>
                        <span>折返极值 ≥{minHeadwayLimit.toFixed(1)}分</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {operationalServingLines.length >= 2 && (
          <div className="mt-3 rounded-md border border-sky-200/80 bg-sky-50/55 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-900">
                跨线贯通运营（Through-Service）
              </span>
              <span className="font-mono-tabular text-[10px] text-sky-700">
                免站内换乘 · 0.6分
              </span>
            </div>
            <div className="space-y-1.5">
              {operationalServingLines.flatMap((lineA, i) =>
                operationalServingLines.slice(i + 1).map((lineB) => {
                  const enabled = isThroughServiceEnabledAtStation(
                    station,
                    lineA.id,
                    lineB.id
                  );
                  return (
                    <div
                      key={`${lineA.id}::${lineB.id}`}
                      className="flex items-center justify-between gap-2 rounded border border-slate-200/90 bg-white px-2 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-medium text-slate-800">
                        <span
                          className="h-2 w-2 rounded-xs shrink-0"
                          style={{ backgroundColor: lineA.color }}
                        />
                        <span className="truncate">{lineA.name}</span>
                        <span className="text-slate-400">⇄</span>
                        <span
                          className="h-2 w-2 rounded-xs shrink-0"
                          style={{ backgroundColor: lineB.color }}
                        />
                        <span className="truncate">{lineB.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onToggleThroughService?.(station.id, lineA.id, lineB.id)
                        }
                        className={`h-6 rounded px-2 text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          enabled
                            ? 'bg-sky-600 text-white hover:bg-sky-500'
                            : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {enabled ? '已贯通直通' : '开启贯通'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
            <p className="text-[10px] leading-snug text-slate-500">
              列车直接跨线开行，消除二次候车阻力并提升 5km 以上长途 OD 吸引力。
            </p>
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

        {topDestinations.length > 0 ? (
          <div className="mt-2 rounded-md border border-indigo-200/80 bg-indigo-50/50 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-900">
                即时目的地排行 Top 5
              </span>
              <span className="text-[10px] text-indigo-700">
                地图已高亮 OD 流向弧线
              </span>
            </div>
            <div className="space-y-1.5">
              {topDestinations.map((dest, idx) => (
                <div
                  key={dest.destinationId}
                  className="flex items-center justify-between gap-1.5 rounded bg-white/95 px-2 py-1.5 text-[11px] border border-indigo-100"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectTarget?.({
                        kind: 'station',
                        stationId: dest.destinationId,
                      })
                    }
                    className="flex items-center gap-1.5 min-w-0 text-left hover:text-indigo-700 cursor-pointer"
                  >
                    <span className="font-mono-tabular text-[10px] font-semibold text-indigo-600 w-4 shrink-0">
                      #{idx + 1}
                    </span>
                    <span className="truncate font-medium text-slate-800">
                      {dest.destinationName}
                    </span>
                    <span
                      className={`rounded border px-1 py-0.2 text-[9px] font-medium whitespace-nowrap shrink-0 ${
                        PURPOSE_BADGE_CLASS[dest.purpose]
                      }`}
                    >
                      {dest.purpose}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono-tabular text-[10px] font-semibold text-indigo-700 whitespace-nowrap">
                      {dest.sharePercent.toFixed(1)}% · {formatPax(dest.outboundTrips)}
                    </span>
                    {onTrackRandomPassenger && (
                      <button
                        type="button"
                        onClick={() =>
                          onTrackRandomPassenger(station.id, dest.destinationId)
                        }
                        title={`追踪前往 ${dest.destinationName} 的乘客`}
                        className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] font-medium text-sky-700 hover:bg-sky-100 cursor-pointer whitespace-nowrap"
                      >
                        追踪
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          topOdPairs &&
          topOdPairs.length > 0 && (
            <div className="mt-2 rounded-md border border-indigo-200/80 bg-indigo-50/50 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-800">主要 OD 客流联系</span>
                <span className="text-[10px] text-indigo-700">双向日均人次</span>
              </div>
              <div className="space-y-1">
                {topOdPairs.slice(0, 4).map((pair) => {
                  const partner = stations[pair.partnerStationId];
                  if (!partner) return null;
                  return (
                    <button
                      key={pair.partnerStationId}
                      type="button"
                      onClick={() =>
                        onSelectTarget?.({
                          kind: 'station',
                          stationId: partner.id,
                        })
                      }
                      className="flex w-full items-center justify-between rounded bg-white/90 px-2 py-1 text-[11px] text-slate-700 transition-colors hover:bg-indigo-100/70 hover:text-indigo-900 cursor-pointer"
                    >
                      <span className="truncate font-medium">⇄ {partner.name}</span>
                      <span className="font-mono-tabular font-semibold text-indigo-700 shrink-0">
                        {formatPax(pair.totalTrips)} 人次
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )
        )}

        {operationalServingLines.length > 0 && topDestinations.length > 0 && (
          <div className="mt-2 rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
                <Users className="h-3.5 w-3.5 text-sky-600" />
                个别乘客行程追踪
              </span>
              {onTrackRandomPassenger && (
                <button
                  type="button"
                  onClick={() => onTrackRandomPassenger(station.id)}
                  className="inline-flex h-6 items-center gap-1 rounded bg-sky-600 px-2 text-[10px] font-medium text-white hover:bg-sky-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Crosshair className="h-3 w-3" />
                  随机追踪一位乘客
                </button>
              )}
            </div>

            {trackedPassenger &&
              trackedPassenger.originId === station.id &&
              trackedPassengerState && (
                <TrackedPassengerLiveCard
                  plan={trackedPassenger}
                  liveState={trackedPassengerState}
                  onSelectTarget={onSelectTarget}
                  onTrackAnother={() => onTrackRandomPassenger?.(station.id)}
                  onClear={onClearTrackedPassenger}
                />
              )}

            {sampledPassengers.length > 0 && (
              <div className="space-y-1">
                <span className="block text-[10px] text-slate-500">
                  站台抽样候车乘客（点击追踪实时动态）：
                </span>
                {sampledPassengers.map((pax) => {
                  const isActive =
                    trackedPassenger?.originId === pax.originId &&
                    trackedPassenger?.destinationId === pax.destinationId &&
                    trackedPassenger?.personaLabel === pax.personaLabel;
                  return (
                    <button
                      key={pax.id}
                      type="button"
                      onClick={() =>
                        onSelectTrackedPassengerPlan
                          ? onSelectTrackedPassengerPlan(pax)
                          : onTrackRandomPassenger?.(station.id, pax.destinationId)
                      }
                      className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
                        isActive
                          ? 'border-sky-300 bg-sky-50 text-sky-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50/40'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate font-medium">
                          {pax.personaLabel}
                        </span>
                        <span className="text-slate-400">→</span>
                        <span className="truncate text-slate-800">
                          {pax.destinationName}
                        </span>
                      </div>
                      <span
                        className={`rounded border px-1 py-0.2 text-[9px] font-medium whitespace-nowrap shrink-0 ${
                          PURPOSE_BADGE_CLASS[pax.purpose]
                        }`}
                      >
                        {pax.purpose}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">周边覆盖与 TOD 繁荣度</span>
          <span className="text-[11px] text-slate-500">
            {isNamingLoading ? '地理反查中…' : '实景反向地理编码'}
          </span>
        </div>

        {(() => {
          const todEnabled = realism?.todGrowthEnabled !== false;
          const opCount = operationalServingLines.length;
          const todState = getStationTodState(station, opCount);
          const todInfo = getStationTodMultiplier(station, todEnabled, opCount);
          const nextTier =
            todState.level < 5
              ? TOD_LEVEL_SPECS[(todState.level + 1) as 2 | 3 | 4 | 5]
              : null;
          return (
            <div className="rounded-md border border-amber-200/90 bg-amber-50/60 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-900">
                  Lv.{todInfo.level} · {todInfo.spec.label}
                </span>
                <span className="font-mono-tabular text-[11px] font-semibold text-amber-700">
                  客流吸引力 {todInfo.catchmentMultiplier.toFixed(2)}x
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-100">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, todState.score))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-600 font-mono-tabular">
                <span>
                  成長積分 {todState.score.toFixed(0)}/100
                  {nextTier ? `（距 Lv.${nextTier.level} 需 ${nextTier.minScore}）` : '（已達極核）'}
                </span>
                <span>通車 {todState.activeDays.toFixed(1)} 日</span>
              </div>
              <p className="text-[10px] leading-snug text-slate-500">
                {!todEnabled
                  ? 'TOD 成長已在開局參數中關閉；當前僅維持基礎片區客流。'
                  : opCount === 0
                  ? '接通營運線路並保持準點發車，周邊地塊會隨時間自然繁榮擴張。'
                  : opCount === 1
                  ? '單線持續準點運營可育至 Lv.3；引入多線換乘或跨線直通可突破 Lv.4–5。'
                  : '換乘樞紐成長加速中；避免區間長期超載可更快養出區域商業極核。'}
              </p>
            </div>
          );
        })()}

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
        {stationFlow?.elevatedNoiseImpact && (
          <p className="rounded border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[10px] leading-snug text-amber-800">
            高架景观与噪音微影响：在低繁荣/居住区采用高架敷设，周边吸客效率 -6%（随 TOD 商圈繁华度提升可逐步消化）。
          </p>
        )}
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

const HEADWAY_PRESETS = [1.5, 2, 3, 5, 8, 12];

interface SegmentInspectorBodyProps {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  economyMode?: EconomyMode;
  displayTotalMinute?: number;
  realism?: RealismConfig;
  line: MetroLine;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  powerGridReport?: NetworkPowerGridReport;
  fromStation: MetroStation;
  toStation: MetroStation;
  sectionIndex: number;
  segmentIndex: number;
  segmentFlow?: SegmentOdFlow;
  wearPercent?: number;
  activeFault?: SegmentFault | null;
  activeFaults?: SegmentFault[];
  odEvaluation: NetworkOdEvaluation;
  timePeriod?: TimePeriodInfo;
  onRepairFault?: (faultId: string) => void;
  onDispatchShortTurnBypass?: (faultId: string) => void;
  onBoostParallelLine?: (faultId: string) => void;
  onSelectTarget?: (target: SelectionTarget) => void;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
  onUpgradeLineSignaling?: (
    lineId: string,
    targetSignaling: SignalingSystemType
  ) => boolean;
  onSetLineStandard?: (
    lineId: string,
    rollingStockType: LineRollingStockType,
    defaultSpeedKmh: DesignSpeedKmh,
    applyToExistingSegments?: boolean
  ) => boolean;
  onUpgradeLineStationsPlatformLength?: (
    lineId: string,
    targetCars: PlatformLengthCars
  ) => void;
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
    status: SegmentOperationStatus,
    opts?: { onlyReady?: boolean }
  ) => void;
  onCreateOpeningPhase?: (
    lineId: string,
    sectionIndex: number,
    startStationId: string,
    endStationId: string,
    name?: string
  ) => { ok: boolean; reason?: string };
  onOpenOpeningPhase?: (
    lineId: string,
    phaseId: string
  ) => { ok: boolean; reason?: string };
  onDeleteOpeningPhase?: (lineId: string, phaseId: string) => void;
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
  onUpdateRealism?: (patch: Partial<RealismConfig>) => void;
}

const SegmentInspectorBody: React.FC<SegmentInspectorBodyProps> = ({
  cityPreset,
  customCity,
  economyMode = 'business',
  displayTotalMinute = 440,
  realism,
  line,
  lines,
  stations,
  depots,
  powerGridReport,
  fromStation,
  toStation,
  sectionIndex,
  segmentIndex,
  segmentFlow,
  wearPercent = 0,
  activeFault = null,
  activeFaults,
  odEvaluation,
  timePeriod,
  onRepairFault,
  onDispatchShortTurnBypass,
  onBoostParallelLine,
  onSelectTarget,
  onUpdateLine,
  onUpgradeLineSignaling,
  onSetLineStandard,
  onUpgradeLineStationsPlatformLength,
  onDeleteLine,
  onUpdateSegmentMeta,
  onSetSectionStatus,
  onCreateOpeningPhase,
  onOpenOpeningPhase,
  onDeleteOpeningPhase,
  onEraseSegment,
  onInsertStationAt,
  onUpdateRealism,
}) => {
  const segMeta = resolveOrientedSegmentMeta(
    line.segmentMeta,
    fromStation.id,
    toStation.id
  );
  const waypoints = segMeta.waypoints ?? [];
  const sections = getLineSections(line);
  const currentSection = sections[sectionIndex] ?? [];
  const operational = isSegmentEffectivelyOperational(
    line,
    segMeta,
    fromStation.id,
    toStation.id
  );
  const segmentPhaseLock = canOpenSegmentIndividually(
    line,
    fromStation.id,
    toStation.id
  );
  const [phaseStartId, setPhaseStartId] = React.useState<string>(
    currentSection[0] ?? fromStation.id
  );
  const [phaseEndId, setPhaseEndId] = React.useState<string>(
    currentSection[currentSection.length - 1] ?? toStation.id
  );
  const [phaseNameInput, setPhaseNameInput] = React.useState<string>('');
  const [phaseFeedback, setPhaseFeedback] = React.useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  React.useEffect(() => {
    setPhaseStartId((prev) =>
      currentSection.includes(prev) ? prev : currentSection[0] ?? fromStation.id
    );
    setPhaseEndId((prev) =>
      currentSection.includes(prev)
        ? prev
        : currentSection[currentSection.length - 1] ?? toStation.id
    );
  }, [line.id, sectionIndex, currentSection, fromStation.id, toStation.id]);

  const lineStandard = resolveLineSpeedAndStock(line);
  const maxTodLevel = Math.max(
    fromStation.todState?.level ?? 1,
    toStation.todState?.level ?? 1
  ) as TodLevel;

  const costDetail = estimateSegmentConstructionCost(
    fromStation.position,
    toStation.position,
    segMeta.alignment,
    cityPreset,
    waypoints,
    {
      waterCrossingPenalty: realism?.waterCrossingPenalty ?? true,
      customCityActive: Boolean(customCity),
      customCityCenter: customCity?.center ?? null,
      todLevel: maxTodLevel,
      designSpeedKmh: segMeta.designSpeedKmh || lineStandard.defaultSpeedKmh,
      rollingStockType: lineStandard.rollingStockType,
      crossesWaterOverride: segMeta.crossesWater,
    }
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

        {(() => {
          const scheduleTags = getLineScheduleTags(line, lines, stations);
          if (scheduleTags.length === 0) return null;
          return (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {scheduleTags.map((tag) => (
                <span
                  key={tag}
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                    tag.includes('快车')
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-sky-200 bg-sky-50 text-sky-700'
                  }`}
                >
                  {tag}
                </span>
              ))}
            </div>
          );
        })()}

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
          label="估算造价 / 工期"
          value={
            <span className="font-mono-tabular font-semibold text-amber-700">
              ¥ {costDetail.totalYi.toFixed(2)} 亿 · 约 {costDetail.constructionDays} 天
            </span>
          }
        />

        <div className="flex flex-wrap items-center justify-end gap-1.5 text-[11px] text-slate-500">
          {costDetail.crossesWater && (
            <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
              {segMeta.alignment === 'underground'
                ? '水下盾构'
                : segMeta.alignment === 'elevated'
                ? '过江桥梁'
                : '跨水桥涵'}{' '}
              +¥{costDetail.waterSurchargeYi.toFixed(2)}亿
            </span>
          )}
          {costDetail.demolitionSurchargeYi > 0.01 && (
            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
              征地拆迁 +¥{costDetail.demolitionSurchargeYi.toFixed(2)}亿
            </span>
          )}
          <span className="font-mono-tabular">
            综合单价：{costDetail.unitRateYi.toFixed(1)} 亿元 / km
          </span>
        </div>

        {costDetail.hasSharpBend && (
          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 leading-relaxed">
            急弯限速警示：曲线半径{' '}
            <span className="font-mono-tabular font-semibold">
              R{costDetail.minRadiusMeters}m
            </span>{' '}
            &lt; 规范{' '}
            <span className="font-mono-tabular">
              R{costDetail.requiredRadiusMeters}m
            </span>
            ，实际限速{' '}
            <span className="font-mono-tabular font-semibold">
              {costDetail.effectiveSpeedKmh} km/h
            </span>
            （工程加价 +{Math.round(costDetail.sharpBendSurchargeRate * 100)}%，日常磨耗与养护费同步提高；建议拉宽弯道控制点）。
          </div>
        )}
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-3.5">
        {(() => {
          const readyToOpen = isSegmentReadyToOpen(segMeta);
          const isTimedBuild =
            !operational &&
            !readyToOpen &&
            typeof segMeta.constructionStartTotalMinute === 'number' &&
            typeof segMeta.constructionDurationMinutes === 'number' &&
            segMeta.constructionDurationMinutes > 0;
          const elapsedMin = isTimedBuild
            ? Math.max(
                0,
                displayTotalMinute - (segMeta.constructionStartTotalMinute ?? displayTotalMinute)
              )
            : 0;
          const totalDurMin = segMeta.constructionDurationMinutes ?? 1;
          const pct = isTimedBuild
            ? Math.max(0, Math.min(99, Math.round((elapsedMin / totalDurMin) * 100)))
            : 0;
          const remainingMin = Math.max(1, totalDurMin - elapsedMin);
          const lockedByUnopenedPhase = !segmentPhaseLock.allowed;
          const lockedPhaseName = segmentPhaseLock.phase?.name ?? '分段开通区间';
          const blockInstantPromote =
            lockedByUnopenedPhase ||
            (isBudgetConstrainedMode(economyMode) &&
              !readyToOpen &&
              !operational);
          let readyCountInSection = 0;
          for (let i = 0; i < currentSection.length - 1; i += 1) {
            const sA = currentSection[i];
            const sB = currentSection[i + 1];
            const m = resolveOrientedSegmentMeta(line.segmentMeta, sA, sB);
            if (
              isSegmentReadyToOpen(m) &&
              canOpenSegmentIndividually(line, sA, sB).allowed
            ) {
              readyCountInSection += 1;
            }
          }
          const sectionPhases = (line.openingPhases ?? []).filter(
            (p) => p.sectionIndex === sectionIndex
          );
          const uniqueSectionStations = Array.from(new Set(currentSection));

          return (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-500">运营状态</span>
                <span
                  className={`text-[11px] font-medium ${
                    operational
                      ? 'text-emerald-700'
                      : lockedByUnopenedPhase
                      ? 'text-indigo-700'
                      : readyToOpen
                      ? 'text-sky-700'
                      : 'text-amber-700'
                  }`}
                >
                  {operational
                    ? '正式通车运营'
                    : lockedByUnopenedPhase
                    ? '分段锁定（未整段开通）'
                    : readyToOpen
                    ? '完工待开通（未载客）'
                    : isTimedBuild
                    ? `围挡施工中 (${pct}%)`
                    : '在建 / 预留（虚线）'}
                </span>
              </div>

              {lockedByUnopenedPhase && segmentPhaseLock.phase && (
                <div className="mb-2 rounded-md border border-indigo-200 bg-indigo-50/85 p-2.5 text-[10px] leading-relaxed text-indigo-900">
                  此区间属于分段开通区间「
                  <span className="font-semibold">{lockedPhaseName}</span>
                  」。整段所有车站与中间轨道全部完工前，禁止单段提前开通、载客或计入票务收入。
                </div>
              )}

              {readyToOpen && !lockedByUnopenedPhase && (
                <div className="mb-2 rounded-md border border-sky-200 bg-sky-50/80 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-sky-900">
                    工程已完工 · 等待手动验收开通
                  </div>
                  <p className="text-[10px] leading-relaxed text-sky-800">
                    未开通前不发车、不载客、不计票务与商业收入，仅产生必要待命与巡检维护费。
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                        status: 'operational',
                      })
                    }
                    className="inline-flex h-7 w-full items-center justify-center rounded bg-emerald-600 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500 cursor-pointer whitespace-nowrap"
                  >
                    开通此区间正式运营
                  </button>
                </div>
              )}

              {isTimedBuild && (
                <div className="mb-2 rounded-md border border-amber-200/90 bg-amber-50/75 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-amber-900">
                      施工围挡进度 {pct}%
                    </span>
                    <span className="font-mono-tabular text-[10px] text-amber-800">
                      距完工待验约{' '}
                      {remainingMin >= 60
                        ? `${(remainingMin / 60).toFixed(1)} 模拟小时`
                        : `${remainingMin} 模拟分钟`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-100">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all duration-200"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  {!isBudgetConstrainedMode(economyMode) ? (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                          status: 'ready-to-open',
                        })
                      }
                      className="inline-flex h-7 w-full items-center justify-center rounded bg-sky-600 text-[11px] font-semibold text-white transition-colors hover:bg-sky-500 cursor-pointer whitespace-nowrap"
                    >
                      立即完工（待手动开通）
                    </button>
                  ) : (
                    <p className="text-[10px] text-amber-700">
                      竣工后将进入「完工待开通」，由您主动决定何时通车。
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
                <button
                  type="button"
                  disabled={blockInstantPromote}
                  title={
                    lockedByUnopenedPhase
                      ? `属于未开通分段区间「${lockedPhaseName}」，须待整段完工后在下方手动确认开通`
                      : blockInstantPromote
                      ? '须先完工验收进入「待开通」后再开启运营'
                      : '将区间切换为正式运营通车'
                  }
                  onClick={() =>
                    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                      status: 'operational',
                    })
                  }
                  className={`h-7 rounded text-[11px] font-medium transition-colors ${
                    operational
                      ? 'bg-white text-emerald-700 shadow-xs cursor-pointer'
                      : blockInstantPromote
                      ? 'text-slate-400 cursor-not-allowed'
                      : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                  }`}
                >
                  正式运营
                </button>
                <button
                  type="button"
                  disabled={isBudgetConstrainedMode(economyMode) && isTimedBuild}
                  onClick={() =>
                    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                      status: 'ready-to-open',
                    })
                  }
                  className={`h-7 rounded text-[11px] font-medium transition-colors ${
                    readyToOpen
                      ? 'bg-sky-600 text-white shadow-xs cursor-pointer'
                      : isBudgetConstrainedMode(economyMode) && isTimedBuild
                      ? 'text-slate-400 cursor-not-allowed'
                      : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                  }`}
                >
                  待开通
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                      status: 'under-construction',
                    })
                  }
                  className={`h-7 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    !operational && !readyToOpen
                      ? 'bg-amber-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isTimedBuild ? '暂停预留' : '在建/预留'}
                </button>
              </div>
              {currentSection.length >= 3 && (
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {readyCountInSection > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSetSectionStatus(line.id, sectionIndex, 'operational', {
                          onlyReady: true,
                        })
                      }
                      className="h-6 rounded border border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 cursor-pointer"
                    >
                      开通未锁定待验 ({readyCountInSection})
                    </button>
                  ) : !isBudgetConstrainedMode(economyMode) &&
                    !lockedByUnopenedPhase ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSetSectionStatus(line.id, sectionIndex, 'operational')
                      }
                      className="h-6 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
                    >
                      整段正式开通
                    </button>
                  ) : (
                    <span className="flex h-6 items-center justify-center rounded border border-dashed border-slate-200 text-[10px] text-slate-400">
                      {lockedByUnopenedPhase ? '由分段区间管控' : '无待开通区间'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onSetSectionStatus(line.id, sectionIndex, 'ready-to-open')
                    }
                    className="h-6 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
                  >
                    整段暂缓停运
                  </button>
                </div>
              )}

              {onCreateOpeningPhase && uniqueSectionStations.length >= 2 && (
                <div className="mt-2.5 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-800">
                      分段开通区间（整段完工解锁）
                    </span>
                    <span className="text-[10px] text-slate-500">
                      已划定 {sectionPhases.length} 段
                    </span>
                  </div>

                  {sectionPhases.length > 0 && (
                    <div className="space-y-1.5">
                      {sectionPhases.map((phase) => {
                        const evalRes = evaluateOpeningPhaseStatus(
                          line,
                          phase,
                          stations
                        );
                        const ratio =
                          evalRes.totalSegments > 0
                            ? Math.round(
                                (evalRes.completedSegments /
                                  evalRes.totalSegments) *
                                  100
                              )
                            : 0;
                        const firstName =
                          stations[phase.stationIds[0]]?.name ??
                          phase.stationIds[0];
                        const lastName =
                          stations[
                            phase.stationIds[phase.stationIds.length - 1]
                          ]?.name ??
                          phase.stationIds[phase.stationIds.length - 1];
                        return (
                          <div
                            key={phase.id}
                            className={`rounded border p-2 space-y-1.5 ${
                              evalRes.isFullyOpen
                                ? 'border-emerald-200 bg-emerald-50/60'
                                : evalRes.isReadyToOpen
                                ? 'border-sky-300 bg-sky-50/75'
                                : 'border-amber-200 bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <div className="min-w-0">
                                <div className="truncate text-[11px] font-semibold text-slate-800">
                                  {phase.name}
                                </div>
                                <div className="truncate text-[10px] text-slate-500">
                                  {firstName} → {lastName}（
                                  {phase.stationIds.length} 站 ·{' '}
                                  {evalRes.totalSegments} 段）
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                                  evalRes.isFullyOpen
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : evalRes.isReadyToOpen
                                    ? 'bg-sky-100 text-sky-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {evalRes.isFullyOpen
                                  ? '已开通运营'
                                  : evalRes.isReadyToOpen
                                  ? '整段完工待开'
                                  : `施工中 ${evalRes.completedSegments}/${evalRes.totalSegments}`}
                              </span>
                            </div>

                            {!evalRes.isFullyOpen && (
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                                <div
                                  className={`h-full rounded-full transition-all duration-200 ${
                                    evalRes.isReadyToOpen
                                      ? 'bg-sky-500'
                                      : 'bg-amber-500'
                                  }`}
                                  style={{ width: `${Math.max(4, ratio)}%` }}
                                />
                              </div>
                            )}

                            <div className="flex items-center gap-1.5">
                              {evalRes.isFullyOpen ? (
                                <span className="flex-1 text-[10px] font-medium text-emerald-700">
                                  已正式通车并计入客流与营收
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!evalRes.isReadyToOpen}
                                  onClick={() => {
                                    if (!onOpenOpeningPhase) return;
                                    const res = onOpenOpeningPhase(
                                      line.id,
                                      phase.id
                                    );
                                    setPhaseFeedback(
                                      res.ok
                                        ? {
                                            ok: true,
                                            text: `已手动确认开通「${phase.name}」`,
                                          }
                                        : {
                                            ok: false,
                                            text: res.reason ?? '尚未满足开通条件',
                                          }
                                    );
                                  }}
                                  className={`h-6 flex-1 rounded text-[10px] font-semibold transition-colors whitespace-nowrap ${
                                    evalRes.isReadyToOpen
                                      ? 'bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer'
                                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                  }`}
                                >
                                  {evalRes.isReadyToOpen
                                    ? '手动确认开通整段'
                                    : evalRes.missingSegments > 0
                                    ? `缺轨道 ${evalRes.missingSegments} 段（锁定）`
                                    : `未整段完工（剩 ${evalRes.underConstructionSegments} 段）`}
                                </button>
                              )}
                              {onDeleteOpeningPhase && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDeleteOpeningPhase(line.id, phase.id)
                                  }
                                  className="h-6 rounded border border-slate-200 bg-white px-2 text-[10px] text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                >
                                  移除
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-slate-200/80 pt-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={phaseStartId}
                        onChange={(e) => setPhaseStartId(e.target.value)}
                        className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[10px] text-slate-700"
                        aria-label="分段起点站"
                      >
                        {uniqueSectionStations.map((stId) => (
                          <option key={stId} value={stId}>
                            起：{stations[stId]?.name ?? stId}
                          </option>
                        ))}
                      </select>
                      <select
                        value={phaseEndId}
                        onChange={(e) => setPhaseEndId(e.target.value)}
                        className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[10px] text-slate-700"
                        aria-label="分段终点站"
                      >
                        {uniqueSectionStations.map((stId) => (
                          <option key={stId} value={stId}>
                            终：{stations[stId]?.name ?? stId}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={phaseNameInput}
                        onChange={(e) => setPhaseNameInput(e.target.value)}
                        placeholder="区间名称（如：一期首通段，可选）"
                        className="h-6 flex-1 min-w-0 rounded border border-slate-200 bg-white px-2 text-[10px] text-slate-700 placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const res = onCreateOpeningPhase(
                            line.id,
                            sectionIndex,
                            phaseStartId,
                            phaseEndId,
                            phaseNameInput
                          );
                          if (res.ok) {
                            setPhaseNameInput('');
                            setPhaseFeedback({
                              ok: true,
                              text: '已建立分段开通区间（已锁定待整段完工后手动开通）',
                            });
                          } else {
                            setPhaseFeedback({
                              ok: false,
                              text: res.reason ?? '无法建立分段开通区间',
                            });
                          }
                        }}
                        className="h-6 shrink-0 rounded bg-slate-800 px-2.5 text-[10px] font-semibold text-white transition-colors hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        划定区间
                      </button>
                    </div>
                    {phaseFeedback && (
                      <div
                        className={`text-[10px] leading-snug ${
                          phaseFeedback.ok
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                        }`}
                      >
                        {phaseFeedback.text}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {!operational && !isTimedBuild && !readyToOpen && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-amber-700">
                  虚线预留规划 · 暂不发车、不计入 OD 客流与票务收入，仅保留极低现场待命维护费。
                </p>
              )}
            </div>
          );
        })()}

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            敷设方式
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {ALIGNMENT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                title={TRACK_ALIGNMENT_SPECS[opt.value].description}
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
          {segMeta.alignment === 'elevated' && (
            <p className="mt-1 text-[10px] leading-snug text-amber-700">
              高架敷设造价约地下一半、工期更快，但在低繁荣/居住区有轻微景观与噪音微扣分。
            </p>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">
              区间设计时速 (km/h)
            </span>
            <span className="font-mono-tabular text-[10px] text-slate-400">
              规范最小半径 R{costDetail.requiredRadiusMeters}m
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {LINE_SPEED_OPTIONS.map((speed) => (
              <button
                key={speed}
                type="button"
                onClick={() =>
                  onUpdateSegmentMeta(line.id, fromStation.id, toStation.id, {
                    designSpeedKmh: speed,
                  })
                }
                className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                  costDetail.designSpeedKmh === speed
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
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500">
              全线制式与速度等级
            </span>
            <span className="font-mono-tabular text-[11px] font-medium text-sky-700">
              {lineStandard.rollingStockType}型 · {lineStandard.defaultSpeedKmh} km/h
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {LINE_STANDARD_PRESETS.map((preset) => {
              const active =
                lineStandard.rollingStockType === preset.rollingStockType &&
                lineStandard.defaultSpeedKmh === preset.speedKmh;
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.summary}
                  onClick={() => {
                    if (onSetLineStandard) {
                      onSetLineStandard(
                        line.id,
                        preset.rollingStockType,
                        preset.speedKmh,
                        true
                      );
                    }
                  }}
                  className={`h-7 rounded border px-2 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-sky-500 bg-sky-50 text-sky-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset.shortLabel} km/h
                </button>
              );
            })}
          </div>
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

        {operational && (
          <InfoRow
            label="轨面磨耗状态"
            value={
              <span
                className={`font-mono-tabular font-semibold ${
                  wearPercent >= 70
                    ? 'text-rose-700'
                    : wearPercent >= 40
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              >
                {Math.round(wearPercent)}%（{wearPercent >= 70 ? '待大修' : wearPercent >= 40 ? '中等磨损' : '良好'}）
              </span>
            }
          />
        )}

        {activeFault && (() => {
          const bypass = findShortTurnBypassForFault(
            activeFault,
            lines,
            stations,
            odEvaluation
          );
          const parallel = findParallelLineForFault(
            activeFault,
            lines,
            stations
          );
          const isCritical =
            activeFault.type === 'single-track-block' ||
            activeFault.type === 'track-intrusion';
          return (
            <div
              className={`rounded-md border p-2.5 space-y-2 ${
                isCritical
                  ? 'border-rose-300 bg-rose-50/90 text-rose-950'
                  : 'border-amber-300 bg-amber-50/90 text-amber-950'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 shrink-0" />
                  <span>{activeFault.title}</span>
                </span>
                <span className="font-mono-tabular text-[11px] font-medium">
                  抢修 ¥{activeFault.repairCostYi.toFixed(2)}亿
                </span>
              </div>
              <p className="text-[11px] leading-snug opacity-90">
                {activeFault.description}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {onRepairFault && (
                  <button
                    type="button"
                    onClick={() => onRepairFault(activeFault.id)}
                    className={`inline-flex h-7 items-center gap-1 rounded px-2.5 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0 ${
                      isCritical
                        ? 'bg-rose-600 hover:bg-rose-500'
                        : 'bg-amber-600 hover:bg-amber-500'
                    }`}
                  >
                    派员抢修
                  </button>
                )}
                {bypass && onDispatchShortTurnBypass && (
                  <button
                    type="button"
                    onClick={() => onDispatchShortTurnBypass(activeFault.id)}
                    className="inline-flex h-7 items-center rounded border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    一键小交路绕行
                  </button>
                )}
                {parallel && onBoostParallelLine && (
                  <button
                    type="button"
                    onClick={() => onBoostParallelLine(activeFault.id)}
                    className="inline-flex h-7 items-center rounded border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    加密{parallel.lineName}
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {(() => {
          const opRuns = getLineOperationalRuns(line, stations);
          const matchingRun =
            opRuns.find((run) => {
              for (let i = 0; i < run.length - 1; i += 1) {
                if (
                  (run[i] === fromStation.id && run[i + 1] === toStation.id) ||
                  (run[i] === toStation.id && run[i + 1] === fromStation.id)
                ) {
                  return true;
                }
              }
              return false;
            }) ??
            opRuns[0] ??
            [];
          const matchingRunIndex = Math.max(0, opRuns.indexOf(matchingRun));

          const activePeriodLabel = timePeriod?.periodLabel ?? '平峰';
          const sectionTimings = computeLineSectionTimings(
            line,
            stations,
            lines,
            realism,
            depots,
            activePeriodLabel,
            activeFaults,
            powerGridReport
          );
          const runTimings = sectionTimings.filter(
            (t) => t.sectionRunIndex === matchingRunIndex
          );
          const normalRunTiming =
            runTimings.find((t) => (t.serviceRole ?? 'normal') === 'normal') ??
            computeLineOperationTiming(
              line,
              stations,
              lines,
              realism,
              depots,
              activePeriodLabel,
              activeFaults,
              powerGridReport
            );
          const formationLimitEnabled =
            realism?.formationPlatformLimit !== false;
          const runFormationInfo = resolveEffectiveRunFormation(
            line,
            matchingRun,
            stations,
            formationLimitEnabled
          );
          const expressRunTiming = runTimings.find(
            (t) => t.serviceRole === 'express'
          );
          const shortRunTiming = runTimings.find(
            (t) => t.serviceRole === 'short-turn'
          );

          const depotCapacityInfo = computeLineDepotCapacity(
            line.id,
            new Set(getLineUniqueStationIds(line)),
            depots
          );
          const headwayLimitInfo = getRunMinHeadwayLimit(
            matchingRun,
            stations,
            line
          );
          const currentSignaling = resolveLineSignaling(line);
          const signalingSpec = SIGNALING_SPECS[currentSignaling];
          const minHeadwayLimitMin =
            normalRunTiming?.minHeadwayLimitMin ??
            headwayLimitInfo.minHeadwayLimitMin;
          const signalingMinHeadwayMin =
            normalRunTiming?.signalingMinHeadwayMin ??
            headwayLimitInfo.signalingMinHeadwayMin;
          const turnbackMinHeadwayMin =
            normalRunTiming?.turnbackMinHeadwayMin ??
            headwayLimitInfo.turnbackMinHeadwayMin;
          const bottleneckSource =
            normalRunTiming?.bottleneckSource ??
            headwayLimitInfo.bottleneckSource;
          const linePower = powerGridReport?.lines[line.id];
          const fleetCap = normalRunTiming?.fleetCap ?? depotCapacityInfo.fleetCap;

          const fleetCount =
            runTimings.reduce((s, t) => s + t.fleetCount, 0) ||
            (normalRunTiming?.fleetCount ?? 2);
          const currentHeadway =
            normalRunTiming?.headwayMinutes ??
            line.operationPlan?.headwayMinutes ??
            6;
          const cycleMinutes = normalRunTiming?.cycleMinutes ?? 18;
          const hourlyCapacity =
            runTimings.reduce((s, t) => s + t.hourlyCapacity, 0) ||
            (normalRunTiming?.hourlyCapacity ?? 14400);

          const applyFleet = (nextFleetRaw: number) => {
            const nextFleet = Math.max(1, Math.min(40, nextFleetRaw));
            const nextHeadway = Math.max(
              1.5,
              Number((cycleMinutes / nextFleet).toFixed(1))
            );
            onUpdateLine(line.id, {
              operationPlan: {
                ...line.operationPlan,
                headwayMinutes: nextHeadway,
                fleetCount: nextFleet,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
              },
            });
          };

          const uniqueRunStationIds = isSectionLoop(matchingRun)
            ? matchingRun.slice(0, -1)
            : matchingRun;
          const shortTurnPlan = line.operationPlan?.shortTurn;
          const shortTurnEnabled = Boolean(shortTurnPlan?.enabled);
          const resolvedShortTurn = resolveShortTurnForRun(matchingRun, line);
          const suggestedShortTurn = suggestDefaultShortTurnEndpoints(
            matchingRun,
            lines,
            stations
          );
          const shortStartId =
            shortTurnPlan?.startStationId &&
            uniqueRunStationIds.includes(shortTurnPlan.startStationId)
              ? shortTurnPlan.startStationId
              : suggestedShortTurn?.startStationId ?? uniqueRunStationIds[0] ?? '';
          const shortEndId =
            shortTurnPlan?.endStationId &&
            uniqueRunStationIds.includes(shortTurnPlan.endStationId)
              ? shortTurnPlan.endStationId
              : suggestedShortTurn?.endStationId ??
                uniqueRunStationIds[Math.max(0, uniqueRunStationIds.length - 2)] ??
                '';
          const shortRatio: ShortTurnRatio = shortTurnPlan?.ratio ?? '1:1';

          const expressEnabled = Boolean(line.operationPlan?.expressMode);
          const lineIdsByStation = computeOperationalLineIdsByStation(
            lines,
            stations
          );
          const expressInfo = resolveExpressStopsForRun(
            matchingRun,
            lines,
            stations,
            lineIdsByStation
          );
          const expressStopNames = uniqueRunStationIds
            .filter((sid) => expressInfo.expressStopIds.has(sid))
            .map((sid) => stations[sid]?.name ?? sid);

          const updateShortTurn = (patch: {
            enabled?: boolean;
            startStationId?: string;
            endStationId?: string;
            ratio?: ShortTurnRatio;
          }) => {
            const nextEnabled = patch.enabled ?? shortTurnEnabled;
            const nextStart = patch.startStationId ?? shortStartId;
            const nextEnd = patch.endStationId ?? shortEndId;
            const nextRatio = patch.ratio ?? shortRatio;
            onUpdateLine(line.id, {
              operationPlan: {
                ...line.operationPlan,
                headwayMinutes: line.operationPlan?.headwayMinutes ?? 6,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
                shortTurn: {
                  enabled: nextEnabled,
                  startStationId: nextStart,
                  endStationId: nextEnd,
                  ratio: nextRatio,
                },
              },
            });
          };

          const toggleExpressMode = (nextExpress: boolean) => {
            onUpdateLine(line.id, {
              operationPlan: {
                ...line.operationPlan,
                headwayMinutes: line.operationPlan?.headwayMinutes ?? 6,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
                expressMode: nextExpress,
              },
            });
          };

          const coreEffectiveHeadway = (() => {
            if (!shortRunTiming || !normalRunTiming) return null;
            let tph =
              60 / Math.max(1.5, normalRunTiming.headwayMinutes) +
              60 / Math.max(1.2, shortRunTiming.headwayMinutes);
            if (expressRunTiming) {
              tph += 60 / Math.max(2, expressRunTiming.headwayMinutes);
            }
            return Number((60 / Math.max(1, tph)).toFixed(1));
          })();

          const peakHeadwayVal = resolveLineHeadwayForPeriod(line, '早高峰');
          const offPeakHeadwayVal = resolveLineHeadwayForPeriod(line, '平峰');

          const applyPeakHeadway = (targetMin: number) => {
            const clamped = Math.max(minHeadwayLimitMin, Math.min(20, targetMin));
            const nextFleet = Math.max(
              1,
              Math.min(fleetCap, Math.round(cycleMinutes / clamped))
            );
            onUpdateLine(line.id, {
              operationPlan: {
                ...line.operationPlan,
                headwayMinutes: line.operationPlan?.headwayMinutes ?? offPeakHeadwayVal,
                peakHeadwayMinutes: clamped,
                offPeakHeadwayMinutes: offPeakHeadwayVal,
                fleetCount: nextFleet,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
              },
            });
          };

          const applyOffPeakHeadway = (targetMin: number) => {
            const clamped = Math.max(minHeadwayLimitMin, Math.min(20, targetMin));
            const nextFleet = Math.max(
              1,
              Math.min(fleetCap, Math.round(cycleMinutes / clamped))
            );
            onUpdateLine(line.id, {
              operationPlan: {
                ...line.operationPlan,
                headwayMinutes: clamped,
                peakHeadwayMinutes: peakHeadwayVal,
                offPeakHeadwayMinutes: clamped,
                fleetCount: nextFleet,
                trainFormation: line.operationPlan?.trainFormation ?? '6B',
              },
            });
          };

          return (
            <div className="pt-2 space-y-3 border-t border-slate-200/70">
              {/* 信号闭塞制式选择与升级 */}
              <div className="rounded-md border border-slate-200/90 bg-slate-50/75 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    信号闭塞制式
                  </span>
                  <span className="font-mono-tabular text-[11px] font-medium text-sky-700">
                    {signalingSpec.shortLabel}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {SIGNALING_UPGRADE_ORDER.map((sigType) => {
                    const spec = SIGNALING_SPECS[sigType];
                    const active = currentSignaling === sigType;
                    const deltaCost = Math.max(
                      0,
                      spec.upgradeCostYi - signalingSpec.upgradeCostYi
                    );
                    return (
                      <button
                        key={sigType}
                        type="button"
                        title={spec.description}
                        onClick={() => {
                          if (onUpgradeLineSignaling) {
                            onUpgradeLineSignaling(line.id, sigType);
                          } else {
                            onUpdateLine(line.id, {
                              operationPlan: {
                                ...line.operationPlan,
                                trainFormation:
                                  line.operationPlan?.trainFormation ?? '6B',
                                headwayMinutes:
                                  line.operationPlan?.headwayMinutes ?? 6,
                                signalingSystem: sigType,
                              },
                            });
                          }
                        }}
                        className={`h-7 rounded border px-2 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'border-sky-500 bg-sky-50 text-sky-900 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {spec.label.replace(' 移动闭塞', '').replace(' 全自动无人驾驶', ' 无人驾驶')}
                        {!active && deltaCost > 0
                          ? ` (+¥${deltaCost.toFixed(1)}亿)`
                          : ''}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                  <span className="truncate">{signalingSpec.description}</span>
                </div>
                {currentSignaling === 'fao' && (
                  <div className="rounded border border-emerald-200 bg-emerald-50/80 px-2 py-1 text-[10px] font-medium text-emerald-800">
                    FAO 自动控制：司乘人力成本降至 42% · 端头自动换端 -0.45 分
                  </div>
                )}
              </div>

              {/* 牵引供电负荷监视 */}
              {linePower && (
                <div
                  className={`rounded-md border p-2.5 space-y-1.5 ${
                    linePower.status === 'overloaded'
                      ? 'border-rose-300 bg-rose-50/80'
                      : linePower.status === 'tight'
                      ? 'border-amber-300 bg-amber-50/80'
                      : 'border-slate-200/90 bg-slate-50/75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      <Zap
                        className={`h-3.5 w-3.5 shrink-0 ${
                          linePower.status === 'overloaded'
                            ? 'text-rose-600'
                            : linePower.status === 'tight'
                            ? 'text-amber-600'
                            : 'text-teal-600'
                        }`}
                      />
                      <span>牵引供电负荷</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold font-mono-tabular whitespace-nowrap ${
                        linePower.status === 'overloaded'
                          ? 'border-rose-300 bg-white text-rose-700'
                          : linePower.status === 'tight'
                          ? 'border-amber-300 bg-white text-amber-800'
                          : 'border-teal-200 bg-white text-teal-700'
                      }`}
                    >
                      {linePower.status !== 'normal' && (
                        <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                      )}
                      {linePower.status === 'overloaded'
                        ? `超载 ${linePower.loadPercent}%`
                        : linePower.status === 'tight'
                        ? `电力吃紧 ${linePower.loadPercent}%`
                        : `充裕 ${linePower.loadPercent}%`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-600 font-mono-tabular">
                    <span>
                      实时耗电 {linePower.demandMw.toFixed(1)} MW / 配额{' '}
                      {linePower.allocatedCapacityMw.toFixed(1)} MW
                    </span>
                    <span>
                      {linePower.usingMunicipalFallback
                        ? '市政馈线直供'
                        : `主变电所×${linePower.servedBySubstationIds.length}`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        linePower.status === 'overloaded'
                          ? 'bg-rose-500'
                          : linePower.status === 'tight'
                          ? 'bg-amber-500'
                          : 'bg-teal-600'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(4, linePower.loadPercent))}%`,
                      }}
                    />
                  </div>
                  {linePower.status === 'overloaded' && (
                    <p className="text-[10px] leading-snug text-rose-800">
                      {powerGridReport?.penaltyActive
                        ? `已触发牵引降功率限速（当前输出 ${Math.round(
                            linePower.tractionSpeedFactor * 100
                          )}% 速度），请使用底部「主变电所 (6)」增建供电所。`
                        : '供电负荷已超 100%（当前模式已关闭牵引降速惩罚）。'}
                    </p>
                  )}
                  {linePower.status === 'tight' && (
                    <p className="text-[10px] leading-snug text-amber-800">
                      电力吃紧（≥90%）：继续增开密发列车或提速将引发供电超载。
                    </p>
                  )}
                  {!isBudgetConstrainedMode(economyMode) && onUpdateRealism && (
                    <label className="mt-1 flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[10px] text-slate-600 cursor-pointer select-none">
                      <span>启用供电超载降功率限速</span>
                      <input
                        type="checkbox"
                        checked={realism?.powerGridPenalty !== false}
                        onChange={(e) =>
                          onUpdateRealism({ powerGridPenalty: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-sky-600 cursor-pointer"
                      />
                    </label>
                  )}
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-500">
                    高峰发车间隔（07:30–09:30 / 17:30–19:30）
                  </span>
                  <span className="font-mono-tabular font-medium text-amber-700">
                    {peakHeadwayVal.toFixed(1)} 分钟
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
                  {HEADWAY_PRESETS.map((min) => {
                    const active = Math.abs(peakHeadwayVal - min) < 0.4;
                    return (
                      <button
                        key={`peak-${min}`}
                        type="button"
                        onClick={() => applyPeakHeadway(min)}
                        className={`font-mono-tabular h-7 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-50 text-amber-900 shadow-xs'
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
                  <span className="font-medium text-slate-500">
                    平峰/低谷间隔（当前：{activePeriodLabel} {currentHeadway.toFixed(1)}分）
                  </span>
                  <span className="font-mono-tabular font-medium text-sky-700">
                    {offPeakHeadwayVal.toFixed(1)} 分钟
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
                  {HEADWAY_PRESETS.map((min) => {
                    const active = Math.abs(offPeakHeadwayVal - min) < 0.4;
                    return (
                      <button
                        key={`off-${min}`}
                        type="button"
                        onClick={() => applyOffPeakHeadway(min)}
                        className={`font-mono-tabular h-7 rounded text-[11px] font-medium transition-colors cursor-pointer ${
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
                    断面运力 {formatPax(hourlyCapacity)} 人/h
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
                    {fleetCount} / {fleetCap} 列
                    <span className="ml-1.5 font-normal text-slate-500">
                      （周转 {Math.round(cycleMinutes)} 分）
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => applyFleet(fleetCount + 1)}
                    aria-label="增加配车"
                    className="inline-flex h-7 w-8 items-center justify-center rounded text-slate-600 transition-colors hover:bg-white hover:text-slate-900 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-1.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono-tabular">
                    <span>
                      车辆段接驳：{depotCapacityInfo.connectedDepotCount} 座（上限{' '}
                      {fleetCap} 列）
                    </span>
                    <span>
                      综合极值：≥{minHeadwayLimitMin.toFixed(1)} 分/班
                    </span>
                  </div>

                  {/* 信号 vs 终起点折返能力瓶颈拆解 */}
                  <div className="rounded border border-slate-200/80 bg-slate-50 px-2 py-1.5 space-y-0.5 text-[10px]">
                    <div className="flex items-center justify-between font-mono-tabular text-slate-700">
                      <span>信号最小：{signalingMinHeadwayMin.toFixed(1)} 分</span>
                      <span>终端折返：{turnbackMinHeadwayMin.toFixed(1)} 分</span>
                    </div>
                    {normalRunTiming?.startTurnaroundMin !== undefined && (
                      <div className="flex items-center justify-between text-slate-500 font-mono-tabular">
                        <span>
                          首站折返 {normalRunTiming.startTurnaroundMin.toFixed(1)}分 · 末站{' '}
                          {(normalRunTiming.endTurnaroundMin ?? normalRunTiming.startTurnaroundMin).toFixed(1)}分
                        </span>
                        <span
                          className={
                            bottleneckSource === 'both'
                              ? 'text-emerald-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {bottleneckSource === 'signaling'
                            ? '瓶颈：信号闭塞'
                            : bottleneckSource === 'turnback'
                            ? '瓶颈：端头折返线'
                            : '信号/折返匹配'}
                        </span>
                      </div>
                    )}
                  </div>

                  {depotCapacityInfo.connectedDepotCount === 0 && (
                    <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-800 leading-relaxed">
                      本线尚未接驳车辆段/停车场，最多仅能临时存车{' '}
                      <span className="font-mono-tabular font-semibold">
                        {BASE_NO_DEPOT_FLEET_CAP}
                      </span>{' '}
                      列。请在底部选择「建车辆段 (5)」修筑场段并拉出入段线接入正线。
                    </div>
                  )}

                  {headwayLimitInfo.limitingStationId &&
                    bottleneckSource === 'turnback' && (
                      <div className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] text-slate-600">
                        <span className="truncate">
                          受「
                          {stations[headwayLimitInfo.limitingStationId]?.name ??
                            '端头站'}
                          」单渡线折返限制（≥{turnbackMinHeadwayMin.toFixed(1)}分）
                        </span>
                        {onSelectTarget && (
                          <button
                            type="button"
                            onClick={() =>
                              onSelectTarget({
                                kind: 'station',
                                stationId: headwayLimitInfo.limitingStationId!,
                              })
                            }
                            className="shrink-0 font-medium text-sky-700 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            升级双折返
                          </button>
                        )}
                      </div>
                    )}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-500">列车编组</span>
                  <span className="font-mono-tabular text-[11px] text-slate-600">
                    定员 {runFormationInfo.effectiveSpec.capacityPax} 人/列
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
                  {FORMATION_OPTIONS.map((code) => {
                    const spec = FORMATION_SPECS[code];
                    const active = runFormationInfo.requestedSpec.code === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() =>
                          onUpdateLine(line.id, {
                            operationPlan: {
                              ...line.operationPlan,
                              headwayMinutes:
                                line.operationPlan?.headwayMinutes ?? 6,
                              trainFormation: code,
                            },
                          })
                        }
                        className={`font-mono-tabular h-7 rounded text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {spec.code} ({spec.capacityPax}人)
                      </button>
                    );
                  })}
                </div>
                {runFormationInfo.isCapped && (
                  <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800 space-y-1.5">
                    <div>
                      受 {runFormationInfo.bottleneckStationIds.length}{' '}
                      座车站站台长度（最低 {runFormationInfo.minPlatformCars}{' '}
                      节）限制，当前实际按{' '}
                      <span className="font-mono-tabular font-semibold">
                        {runFormationInfo.effectiveSpec.code}
                      </span>{' '}
                      开行。
                    </div>
                    {onUpgradeLineStationsPlatformLength && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpgradeLineStationsPlatformLength(
                            line.id,
                            runFormationInfo.requestedSpec.cars
                          )
                        }
                        className="w-full rounded border border-amber-300 bg-white py-1 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-100 cursor-pointer"
                      >
                        全线站台一键扩容至{' '}
                        {runFormationInfo.requestedSpec.cars} 节
                      </button>
                    )}
                  </div>
                )}
              </div>

              {operational && uniqueRunStationIds.length >= 2 && (
                <div className="pt-2.5 space-y-3 border-t border-slate-200/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      大小交路与快慢车调度
                    </span>
                    <span className="text-[11px] text-slate-500">
                      运力精细编排
                    </span>
                  </div>

                  {/* 1. 大小交路（区间车） */}
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-2.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                      <div>
                        <div className="text-xs font-medium text-slate-800">
                          大小交路（区间折返车）
                        </div>
                        <div className="text-[10px] text-slate-500">
                          加密市区核心段发车，以更少配车缓解站台拥挤
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={shortTurnEnabled}
                        disabled={uniqueRunStationIds.length < 3}
                        onChange={(e) =>
                          updateShortTurn({
                            enabled: e.target.checked,
                            startStationId: shortStartId,
                            endStationId: shortEndId,
                            ratio: shortRatio,
                          })
                        }
                        className="h-4 w-4 accent-sky-600 cursor-pointer shrink-0"
                      />
                    </label>

                    {uniqueRunStationIds.length < 3 && (
                      <p className="text-[10px] text-slate-500">
                        需至少 3 座连续运营站方可设置小交路折返区间。
                      </p>
                    )}

                    {shortTurnEnabled && uniqueRunStationIds.length >= 3 && (
                      <div className="space-y-2 pt-1 border-t border-slate-200/70">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="mb-1 block text-[10px] font-medium text-slate-500">
                              折返起点站
                            </label>
                            <select
                              value={shortStartId}
                              onChange={(e) =>
                                updateShortTurn({
                                  startStationId: e.target.value,
                                })
                              }
                              className="h-7 w-full rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-800 focus:border-sky-500 focus:outline-none"
                            >
                              {uniqueRunStationIds.map((sid) => (
                                <option key={sid} value={sid}>
                                  {stations[sid]?.name ?? sid}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-medium text-slate-500">
                              折返终点站
                            </label>
                            <select
                              value={shortEndId}
                              onChange={(e) =>
                                updateShortTurn({
                                  endStationId: e.target.value,
                                })
                              }
                              className="h-7 w-full rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-800 focus:border-sky-500 focus:outline-none"
                            >
                              {uniqueRunStationIds.map((sid) => (
                                <option key={sid} value={sid}>
                                  {stations[sid]?.name ?? sid}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                            <span>大小交路发车比例（大 : 小）</span>
                            <span className="font-mono-tabular text-sky-700">
                              {SHORT_TURN_RATIO_META[shortRatio].label}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1 rounded border border-slate-200 bg-white p-0.5">
                            {(['1:1', '2:1', '1:2'] as ShortTurnRatio[]).map(
                              (ratioOpt) => (
                                <button
                                  key={ratioOpt}
                                  type="button"
                                  onClick={() =>
                                    updateShortTurn({ ratio: ratioOpt })
                                  }
                                  className={`font-mono-tabular h-6 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                                    shortRatio === ratioOpt
                                      ? 'bg-sky-600 text-white'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {ratioOpt}
                                </button>
                              )
                            )}
                          </div>
                        </div>

                        {resolvedShortTurn && shortRunTiming ? (
                          <div className="font-mono-tabular text-[10px] text-sky-800 bg-sky-50 border border-sky-200/80 rounded px-2 py-1 leading-relaxed">
                            大交路 {normalRunTiming?.fleetCount ?? 1}列（
                            {normalRunTiming?.headwayMinutes ?? 6}分/班） · 小交路{' '}
                            {shortRunTiming.fleetCount}列（核心段综合{' '}
                            {coreEffectiveHeadway ?? shortRunTiming.headwayMinutes}
                            分/班）
                          </div>
                        ) : (
                          <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200/80 rounded px-2 py-1 leading-relaxed">
                            请选择两个不同车站且小于全线首末跨度的中间折返区间。
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2. 大站快车（快慢车越行模式） */}
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                    <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                      <div>
                        <div className="text-xs font-medium text-slate-800">
                          大站快车（快慢车混跑越行）
                        </div>
                        <div className="text-[10px] text-slate-500">
                          快车越过普通小站，仅停换乘站、大型枢纽与首末站
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={expressEnabled}
                        disabled={uniqueRunStationIds.length < 3}
                        onChange={(e) => toggleExpressMode(e.target.checked)}
                        className="h-4 w-4 accent-amber-600 cursor-pointer shrink-0"
                      />
                    </label>

                    {expressEnabled && (
                      <div className="pt-1 border-t border-slate-200/70 space-y-1.5">
                        {expressInfo.isEffective ? (
                          (() => {
                            const overtakeQuality =
                              computeExpressOvertakeQuality(
                                matchingRun,
                                expressInfo.skippedStationIds,
                                stations
                              );
                            return (
                              <>
                                <div className="flex items-center justify-between text-[10px]">
                                  <span className="font-medium text-amber-800">
                                    停靠 {expressStopNames.length}/
                                    {uniqueRunStationIds.length} 站（越行{' '}
                                    {expressInfo.skippedStationIds.length} 站）
                                  </span>
                                  {expressRunTiming && (
                                    <span className="font-mono-tabular text-amber-700">
                                      快车 {expressRunTiming.fleetCount}列 ·{' '}
                                      {expressRunTiming.headwayMinutes}分/班
                                    </span>
                                  )}
                                </div>
                                <div
                                  className={`rounded border px-2 py-1 text-[10px] leading-snug ${
                                    overtakeQuality.hasDoubleIslandOvertake
                                      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800'
                                      : 'border-amber-200 bg-amber-50/80 text-amber-800'
                                  }`}
                                >
                                  {overtakeQuality.hasDoubleIslandOvertake ? (
                                    <>
                                      双岛四线越行站已生效（{overtakeQuality.doubleIslandCount} 座）：快车高速无阻越行，提速显著。
                                    </>
                                  ) : (
                                    <>
                                      共轨混跑等待慢车，越行提速受限；建议将所越普通站改建为「双岛四线」越行站。
                                    </>
                                  )}
                                </div>
                                <p className="text-[10px] text-slate-600 leading-relaxed">
                                  快车停站：{expressStopNames.join(' → ')}
                                </p>
                              </>
                            );
                          })()
                        ) : (
                          <p className="text-[10px] text-amber-700 leading-relaxed">
                            当前区段站距较短或全为枢纽/换乘站，需包含至少 1 座普通中间站方可实现越行提速。
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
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

interface DepotInspectorBodyProps {
  depot: MetroDepot;
  cityPreset: CityPresetId;
  cityCenter: GeoPoint;
  customCityActive: boolean;
  realism?: RealismConfig;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  onUpdateDepot?: (depotId: string, patch: Partial<MetroDepot>) => void;
  onConnectDepotToStation?: (depotId: string, stationId: string) => boolean;
  onDisconnectDepot?: (depotId: string) => void;
  onDeleteDepot?: (depotId: string) => void;
  onSelectTarget?: (target: SelectionTarget) => void;
}

const DepotInspectorBody: React.FC<DepotInspectorBodyProps> = ({
  depot,
  cityPreset,
  cityCenter,
  customCityActive,
  realism,
  stations,
  lines,
  onUpdateDepot,
  onConnectDepotToStation,
  onDisconnectDepot,
  onDeleteDepot,
  onSelectTarget,
}) => {
  const stationList = Object.values(stations);
  const nearestStation = React.useMemo(() => {
    let best: MetroStation | null = null;
    let bestDist = Infinity;
    for (const st of stationList) {
      const d = haversineDistanceMeters(depot.position, st.position);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    return best;
  }, [depot.position, stationList]);

  const [targetStationId, setTargetStationId] = React.useState<string>(
    depot.connectedStationId ?? nearestStation?.id ?? ''
  );

  React.useEffect(() => {
    if (depot.connectedStationId) {
      setTargetStationId(depot.connectedStationId);
    } else if (!targetStationId || !stations[targetStationId]) {
      setTargetStationId(nearestStation?.id ?? '');
    }
  }, [depot.connectedStationId, depot.id, nearestStation, stations, targetStationId]);

  const costInfo = estimateDepotConstructionCostYi(
    depot.position,
    cityCenter,
    depot.tier,
    depot.crossesWater
  );
  const spec = DEPOT_SPECS[depot.tier];
  const connectedStation = depot.connectedStationId
    ? stations[depot.connectedStationId] ?? null
    : null;
  const connectedLine = connectedStation
    ? lines.find((l) => l.id === depot.connectedLineId) ??
      lines.find((l) => getLineUniqueStationIds(l).includes(connectedStation.id)) ??
      null
    : null;

  const leadLengthMeters = connectedStation
    ? polylineLengthMeters(
        sampleSegmentCurve(
          depot.position,
          connectedStation.position,
          depot.leadWaypoints
        )
      )
    : 0;

  const previewLeadCost =
    !connectedStation && targetStationId && stations[targetStationId]
      ? estimateDepotLeadTrackCost(
          depot.position,
          stations[targetStationId].position,
          cityPreset,
          undefined,
          {
            waterCrossingPenalty: realism?.waterCrossingPenalty ?? true,
            customCityActive,
          }
        )
      : null;

  return (
    <>
      <section className="space-y-3.5">
        <div>
          <label
            htmlFor="depot-name-input"
            className="mb-1.5 block text-xs font-medium text-slate-500"
          >
            场段名称
          </label>
          <input
            id="depot-name-input"
            type="text"
            value={depot.name}
            maxLength={28}
            onChange={(e) =>
              onUpdateDepot?.(depot.id, { name: e.target.value })
            }
            className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            场段规模与配车容量
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {(['stabling-yard', 'depot'] as DepotTier[]).map((tierOpt) => {
              const tSpec = DEPOT_SPECS[tierOpt];
              const active = depot.tier === tierOpt;
              return (
                <button
                  key={tierOpt}
                  type="button"
                  onClick={() => onUpdateDepot?.(depot.id, { tier: tierOpt })}
                  className={`h-7 rounded px-1.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tSpec.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <InfoRow
          label="用地环带地价"
          value={
            <span className="font-mono-tabular text-slate-700">
              {costInfo.landZoneLabel}（距市心 {costInfo.distFromCenterKm} km）
            </span>
          }
        />
        <InfoRow
          label="场段建设造价"
          value={
            <span className="font-mono-tabular font-semibold text-amber-700">
              ¥ {costInfo.totalYi.toFixed(2)} 亿元
            </span>
          }
        />
        <InfoRow
          label="夜间整备维护"
          value={
            <span className="font-mono-tabular font-medium text-rose-600">
              -{spec.dailyOpWan.toFixed(2)} 万元 / 日
            </span>
          }
        />
        <InfoRow
          label="新增配车上限"
          value={
            <span className="font-mono-tabular font-semibold text-emerald-700">
              +{spec.capacityTrains} 列列车
            </span>
          }
        />
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900">
            出入段联络线接驳
          </span>
          <span
            className={`text-[11px] font-medium ${
              connectedStation ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {connectedStation ? '已接驳正线' : '未接驳正线'}
          </span>
        </div>

        {connectedStation ? (
          <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50/80 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">接轨车站</span>
              <button
                type="button"
                onClick={() =>
                  onSelectTarget?.({
                    kind: 'station',
                    stationId: connectedStation.id,
                  })
                }
                className="font-medium text-sky-700 hover:underline cursor-pointer"
              >
                {connectedStation.name}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">服务线路</span>
              {connectedLine ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-xs"
                    style={{ backgroundColor: connectedLine.color }}
                  />
                  {connectedLine.name}
                </span>
              ) : (
                <span className="text-slate-400">待通车</span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">出入段线长</span>
              <span className="font-mono-tabular text-slate-800">
                {formatTrackLengthMeters(leadLengthMeters)}
                {depot.crossesWater ? '（跨水系）' : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onDisconnectDepot?.(depot.id)}
              className="mt-1 inline-flex h-7 w-full items-center justify-center rounded border border-amber-200 bg-white text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-50 cursor-pointer"
            >
              拆除出入段线（改接其他站）
            </button>
          </div>
        ) : stationList.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
            请先在地图上建造至少一座车站，再修筑出入段线接驳正线。
          </p>
        ) : (
          <div className="space-y-2 rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-3">
            <label className="block text-[11px] text-slate-600">
              选择接轨车站（或切至画笔工具从本段场自由拉线）：
            </label>
            <select
              value={targetStationId}
              onChange={(e) => setTargetStationId(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
            >
              {stationList.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}（
                  {(
                    haversineDistanceMeters(depot.position, st.position) / 1000
                  ).toFixed(2)}{' '}
                  km）
                </option>
              ))}
            </select>
            {previewLeadCost && (
              <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono-tabular">
                <span>联络线约 {formatTrackLengthMeters(previewLeadCost.meters)}</span>
                <span className="font-semibold text-amber-700">
                  ¥ {previewLeadCost.totalYi.toFixed(2)} 亿
                </span>
              </div>
            )}
            <button
              type="button"
              disabled={!targetStationId}
              onClick={() => {
                if (targetStationId) {
                  onConnectDepotToStation?.(depot.id, targetStationId);
                }
              }}
              className="inline-flex h-8 w-full items-center justify-center rounded-md bg-sky-600 text-xs font-medium text-white transition-colors hover:bg-sky-700 disabled:opacity-40 cursor-pointer"
            >
              修筑出入段线接驳正线
            </button>
          </div>
        )}
      </section>

      <div className="border-t border-slate-200/80 pt-4">
        <button
          type="button"
          onClick={() => onDeleteDepot?.(depot.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          拆除车辆段 / 停车场
        </button>
      </div>
    </>
  );
};

interface SubstationInspectorBodyProps {
  substation: MetroSubstation;
  cityCenter: GeoPoint;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  powerGridReport?: NetworkPowerGridReport;
  onUpdateSubstation?: (
    substationId: string,
    patch: Partial<MetroSubstation>
  ) => void;
  onToggleSubstationLine?: (substationId: string, lineId: string) => void;
  onDeleteSubstation?: (substationId: string) => void;
}

const SubstationInspectorBody: React.FC<SubstationInspectorBodyProps> = ({
  substation,
  cityCenter,
  lines,
  powerGridReport,
  onUpdateSubstation,
  onToggleSubstationLine,
  onDeleteSubstation,
}) => {
  const spec = SUBSTATION_SPECS[substation.tier];
  const loadInfo = powerGridReport?.substations[substation.id];
  const costInfo = estimateSubstationConstructionCostYi(
    substation.position,
    cityCenter,
    substation.tier
  );
  const explicitIds = substation.connectedLineIds ?? [];
  const isManualAssign = explicitIds.length > 0;
  const servedSet = new Set(loadInfo?.servedLineIds ?? explicitIds);
  const autoMatchedSet = new Set(loadInfo?.autoMatchedLineIds ?? []);
  const loadPercent = loadInfo?.loadPercent ?? 0;
  const status = loadInfo?.status ?? 'normal';

  return (
    <>
      <section className="space-y-3.5">
        <div>
          <label
            htmlFor="substation-name-input"
            className="mb-1.5 block text-xs font-medium text-slate-500"
          >
            变电所名称
          </label>
          <input
            id="substation-name-input"
            type="text"
            value={substation.name}
            maxLength={28}
            onChange={(e) =>
              onUpdateSubstation?.(substation.id, { name: e.target.value })
            }
            className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-500">
            变电所容量等级
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-1">
            {(['standard', 'heavy'] as SubstationTier[]).map((tierOpt) => {
              const tSpec = SUBSTATION_SPECS[tierOpt];
              const active = substation.tier === tierOpt;
              return (
                <button
                  key={tierOpt}
                  type="button"
                  onClick={() =>
                    onUpdateSubstation?.(substation.id, { tier: tierOpt })
                  }
                  className={`h-7 rounded px-1.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tSpec.label.split(' ')[0]} · {tSpec.capacityMw} MW
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`rounded-md border p-3 space-y-2 ${
            status === 'overloaded'
              ? 'border-rose-300 bg-rose-50/75'
              : status === 'tight'
              ? 'border-amber-300 bg-amber-50/75'
              : 'border-slate-200 bg-slate-50/75'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Zap
                className={`h-3.5 w-3.5 shrink-0 ${
                  status === 'overloaded'
                    ? 'text-rose-600'
                    : status === 'tight'
                    ? 'text-amber-600'
                    : 'text-teal-600'
                }`}
              />
              <span>实时供电负载</span>
            </span>
            <span
              className={`font-mono-tabular text-xs font-semibold ${
                status === 'overloaded'
                  ? 'text-rose-700'
                  : status === 'tight'
                  ? 'text-amber-800'
                  : 'text-teal-700'
              }`}
            >
              {(loadInfo?.loadMw ?? 0).toFixed(1)} / {spec.capacityMw} MW (
              {loadPercent}%)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                status === 'overloaded'
                  ? 'bg-rose-500'
                  : status === 'tight'
                  ? 'bg-amber-500'
                  : 'bg-teal-600'
              }`}
              style={{ width: `${Math.min(100, Math.max(4, loadPercent))}%` }}
            />
          </div>
          <p className="text-[10px] leading-snug text-slate-500">
            供电半径 {spec.coverageRadiusKm} km ·{' '}
            {status === 'overloaded'
              ? '负荷超限：所供线路将触发牵引降功率限速，建议扩容至 90 MW 或增设变电所分担。'
              : status === 'tight'
              ? '负荷接近上限（≥90%）：请留意后续密发或新增配车的供电余量。'
              : '运行裕度充足，可稳定支撑高密度追踪发车。'}
          </p>
        </div>

        <InfoRow
          label="建设投资造价"
          value={
            <span className="font-mono-tabular font-semibold text-amber-700">
              ¥ {costInfo.totalYi.toFixed(2)} 亿元
            </span>
          }
        />
        <InfoRow
          label="每日供电运维"
          value={
            <span className="font-mono-tabular font-medium text-rose-600">
              -{spec.dailyOpWan.toFixed(2)} 万元 / 日
            </span>
          }
        />
      </section>

      <section className="border-t border-slate-200/80 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">
            供电接入线路
          </span>
          {isManualAssign ? (
            <button
              type="button"
              onClick={() =>
                onUpdateSubstation?.(substation.id, { connectedLineIds: [] })
              }
              className="text-[10px] font-medium text-sky-700 hover:underline cursor-pointer"
            >
              切回自动就近覆盖
            </button>
          ) : (
            <span className="text-[10px] text-slate-500">
              半径 {spec.coverageRadiusKm}km 自动匹配
            </span>
          )}
        </div>

        {lines.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
            暂无建成线路。建成轨道线路后可在此指定或自动接入供电。
          </p>
        ) : (
          <div className="space-y-1.5">
            {lines.map((line) => {
              const isServed = servedSet.has(line.id);
              const inRadius = autoMatchedSet.has(line.id);
              return (
                <div
                  key={line.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200/90 bg-white px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: line.color }}
                    />
                    <span className="truncate font-medium text-slate-800">
                      {line.name}
                    </span>
                    {inRadius && (
                      <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] text-slate-500 whitespace-nowrap">
                        覆盖圈内
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onToggleSubstationLine?.(substation.id, line.id)
                    }
                    className={`h-6 rounded px-2 text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isServed
                        ? 'bg-teal-600 text-white hover:bg-teal-500'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {isServed ? '供电中' : '接入供电'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="border-t border-slate-200/80 pt-4">
        <button
          type="button"
          onClick={() => onDeleteSubstation?.(substation.id)}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          拆除主变电所
        </button>
      </div>
    </>
  );
};
