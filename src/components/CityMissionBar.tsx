import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Flag,
  Moon,
  Sun,
  Wrench,
} from 'lucide-react';
import type {
  ActiveSurgeEvent,
  CityMission,
  CityMissionEvaluation,
  EconomyMode,
  GeoPoint,
  MetroLine,
  MetroStation,
  SegmentFault,
} from '../types/metro';
import {
  findParallelLineForFault,
  findShortTurnBypassForFault,
} from '../utils/achievementsAndReports';
import { isBudgetConstrainedMode } from '../utils/economicsEngine';
import type { NetworkOdEvaluation } from '../utils/odFlowEngine';
import type {
  StationWaitingMetrics,
  TimePeriodInfo,
} from '../utils/trainSimulation';

interface CityMissionSummaryProps {
  stage: number;
  simDay: number;
  operationScore: number;
  cityReputation: number;
  economyMode: EconomyMode;
  missionEvaluations: CityMissionEvaluation[];
  claimedMissionIds: string[];
  todayHealthStatus: { positiveNet: boolean; hasOverload: boolean };
  onFocusGeoPoint: (pt: GeoPoint) => void;
}

export const CityMissionSummaryContent: React.FC<CityMissionSummaryProps> = ({
  stage,
  simDay,
  operationScore,
  cityReputation,
  economyMode,
  missionEvaluations,
  claimedMissionIds,
  todayHealthStatus,
  onFocusGeoPoint,
}) => {
  const claimedSet = new Set(claimedMissionIds);

  const handleClickMission = (mission: CityMission) => {
    if (mission.kind !== 'connect_zones' || !mission.zoneA || !mission.zoneB) {
      return;
    }
    onFocusGeoPoint(mission.zoneB.center);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-800">
          <Flag className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span>第 {stage} 阶段城市委托</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span>
            声望{' '}
            <strong className="font-mono-tabular text-sky-700">
              {cityReputation}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            评分{' '}
            <strong className="font-mono-tabular text-slate-900">
              {operationScore}
            </strong>
            /100
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {missionEvaluations.map((ev) => {
          const isDone = ev.completed || claimedSet.has(ev.mission.id);
          const pct =
            ev.targetValue > 0
              ? Math.max(
                  0,
                  Math.min(100, (ev.currentValue / ev.targetValue) * 100)
                )
              : 0;
          const isZoneClickable = ev.mission.kind === 'connect_zones';

          return (
            <div
              key={ev.mission.id}
              className="rounded-xl border border-slate-900/[0.06] bg-white/75 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                {isZoneClickable ? (
                  <button
                    type="button"
                    onClick={() => handleClickMission(ev.mission)}
                    className="inline-flex items-center gap-1 text-left text-[11px] font-semibold text-slate-900 hover:text-sky-700 cursor-pointer truncate"
                  >
                    {isDone && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span className="truncate">{ev.mission.title}</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-900 truncate">
                    {isDone && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span className="truncate">{ev.mission.title}</span>
                  </div>
                )}

                <span
                  className={`font-mono-tabular text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    isDone ? 'text-emerald-700' : 'text-sky-700'
                  }`}
                >
                  {isDone ? '已完成' : ev.progressLabel}
                </span>
              </div>

              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80">
                <div
                  className={`h-full transition-all duration-200 ${
                    isDone ? 'bg-emerald-600' : 'bg-sky-600'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                <span className="truncate">
                  {ev.mission.kind === 'stable_profit_streak'
                    ? todayHealthStatus.positiveNet &&
                      !todayHealthStatus.hasOverload
                      ? '今日达标'
                      : !todayHealthStatus.positiveNet
                      ? '今日净收益为负'
                      : '存在过载站台'
                    : ev.mission.subtitle}
                </span>
                <span className="font-mono-tabular whitespace-nowrap shrink-0 text-amber-700">
                  {!isDone &&
                    ev.mission.deadlineDay !== undefined &&
                    `余${Math.max(0, ev.mission.deadlineDay - simDay)}日 · `}
                  {isBudgetConstrainedMode(economyMode)
                    ? `+¥${ev.mission.rewardYi.toFixed(1)}亿`
                    : `+${ev.mission.scoreBonus}分`}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface CityMissionBarProps {
  timePeriod: TimePeriodInfo;
  economyMode: EconomyMode;
  activeEvent: ActiveSurgeEvent | null;
  activeFaults: SegmentFault[];
  avgSegmentWear: number;
  nightMaintenanceCostYi: number;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  displayTotalMinute: number;
  effectiveStationWaiting: Record<string, StationWaitingMetrics>;
  onFocusEventStation: (stationId: string) => void;
  onFocusFaultSegment: (fault: SegmentFault) => void;
  onRepairFault: (faultId: string) => void;
  onDispatchShortTurnBypass: (faultId: string) => void;
  onBoostParallelLine: (faultId: string) => void;
  onExecuteNightMaintenance: () => void;
  onSkipNightMaintenance: () => void;
}

export const CityMissionBar: React.FC<CityMissionBarProps> = ({
  timePeriod,
  economyMode,
  activeEvent,
  activeFaults,
  avgSegmentWear,
  nightMaintenanceCostYi,
  lines,
  stations,
  odEvaluation,
  displayTotalMinute,
  effectiveStationWaiting,
  onFocusEventStation,
  onFocusFaultSegment,
  onRepairFault,
  onDispatchShortTurnBypass,
  onBoostParallelLine,
  onExecuteNightMaintenance,
  onSkipNightMaintenance,
}) => {
  if (
    !timePeriod.isMaintenanceWindow &&
    activeFaults.length === 0 &&
    !activeEvent
  ) {
    return null;
  }

  const eventWaiting = activeEvent
    ? effectiveStationWaiting[activeEvent.stationId]
    : undefined;
  const eventRemainingMin = activeEvent
    ? Math.max(
        0,
        activeEvent.durationMinutes -
          (displayTotalMinute - activeEvent.startedTotalMinute)
      )
    : 0;
  const isEventOverloaded = eventWaiting?.status === 'overloaded';

  return (
    <div className="pointer-events-none flex flex-col items-center gap-1.5 max-w-[94vw]">
      {timePeriod.isMaintenanceWindow && (
        <section
          aria-label="夜间停运检修窗口"
          className="mf-glass pointer-events-auto flex flex-wrap items-center gap-3 rounded-full px-4 py-1.5 text-xs text-slate-900"
        >
          <div className="flex items-center gap-2">
            <Moon className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            <span className="font-medium text-indigo-950">
              夜间停运检修 · 平均磨耗{' '}
              <strong className="font-mono-tabular">
                {Math.round(avgSegmentWear)}%
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onExecuteNightMaintenance}
              className="inline-flex h-6 items-center gap-1 rounded-full bg-indigo-600 px-2.5 text-[11px] font-medium text-white hover:bg-indigo-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="h-3 w-3" />
              <span>
                全网保养
                {isBudgetConstrainedMode(economyMode)
                  ? ` ¥${nightMaintenanceCostYi.toFixed(2)}亿`
                  : ''}
              </span>
            </button>
            <button
              type="button"
              onClick={onSkipNightMaintenance}
              className="inline-flex h-6 items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sun className="h-3 w-3" />
              <span>跳至 05:30</span>
            </button>
          </div>
        </section>
      )}

      {activeFaults.map((fault) => {
        const remMin = Math.max(
          0,
          fault.autoResolveTotalMinute - displayTotalMinute
        );
        const bypass = findShortTurnBypassForFault(
          fault,
          lines,
          stations,
          odEvaluation
        );
        const parallel = findParallelLineForFault(fault, lines, stations);
        const isCritical =
          fault.type === 'single-track-block' ||
          fault.type === 'track-intrusion';

        return (
          <section
            key={fault.id}
            aria-label={`设备故障：${fault.title}`}
            className="mf-glass pointer-events-auto flex flex-wrap items-center gap-2.5 rounded-full px-4 py-1.5 text-xs text-slate-900"
          >
            <Wrench
              className={`h-3.5 w-3.5 shrink-0 ${
                isCritical ? 'text-rose-600' : 'text-amber-600'
              }`}
            />
            <span className="font-medium truncate max-w-[260px]">
              {fault.lineName} · {fault.title}（{fault.segmentLabel} · 余 {remMin} 分）
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onRepairFault(fault.id)}
                className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-white whitespace-nowrap shrink-0 cursor-pointer ${
                  isCritical
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                }`}
              >
                抢修
                {isBudgetConstrainedMode(economyMode)
                  ? ` ¥${fault.repairCostYi.toFixed(2)}亿`
                  : ''}
              </button>
              {bypass && (
                <button
                  type="button"
                  onClick={() => onDispatchShortTurnBypass(fault.id)}
                  className="inline-flex h-6 items-center rounded-full border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  小交路绕行
                </button>
              )}
              {parallel && (
                <button
                  type="button"
                  onClick={() => onBoostParallelLine(fault.id)}
                  className="inline-flex h-6 items-center rounded-full border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  加密{parallel.lineName}
                </button>
              )}
              <button
                type="button"
                onClick={() => onFocusFaultSegment(fault)}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 text-[11px] text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Crosshair className="h-3 w-3" />
                <span>定位</span>
              </button>
            </div>
          </section>
        );
      })}

      {activeEvent && (
        <section
          aria-label="突发客流事件"
          className="mf-glass pointer-events-auto flex flex-wrap items-center gap-2.5 rounded-full px-4 py-1.5 text-xs text-slate-900"
        >
          <AlertTriangle
            className={`h-3.5 w-3.5 shrink-0 ${
              isEventOverloaded ? 'text-rose-600' : 'text-amber-600'
            }`}
          />
          <span className="font-medium truncate max-w-[320px]">
            {activeEvent.title} · {activeEvent.stationName} 候车{' '}
            <strong className="font-mono-tabular">
              {eventWaiting?.waitingPax ?? 0}
            </strong>{' '}
            人（余 {eventRemainingMin} 分）
          </span>
          <button
            type="button"
            onClick={() => onFocusEventStation(activeEvent.stationId)}
            className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-white whitespace-nowrap shrink-0 cursor-pointer ${
              isEventOverloaded
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-amber-600 hover:bg-amber-500'
            }`}
          >
            <Crosshair className="h-3 w-3" />
            <span>定位调度</span>
          </button>
        </section>
      )}
    </div>
  );
};
