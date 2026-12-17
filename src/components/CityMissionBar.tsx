import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Flag,
} from 'lucide-react';
import type {
  ActiveSurgeEvent,
  CityMission,
  CityMissionEvaluation,
  EconomyMode,
  GeoPoint,
  OperationGradeTier,
} from '../types/metro';
import type { StationWaitingMetrics } from '../utils/trainSimulation';

interface CityMissionBarProps {
  stage: number;
  simDay: number;
  operationScore: number;
  cityReputation: number;
  operationGrade: OperationGradeTier;
  operationGradeScore: number;
  onOpenGradeModal: () => void;
  economyMode: EconomyMode;
  missionEvaluations: CityMissionEvaluation[];
  claimedMissionIds: string[];
  todayHealthStatus: { positiveNet: boolean; hasOverload: boolean };
  activeEvent: ActiveSurgeEvent | null;
  displayTotalMinute: number;
  effectiveStationWaiting: Record<string, StationWaitingMetrics>;
  onFocusGeoPoint: (pt: GeoPoint) => void;
  onFocusEventStation: (stationId: string) => void;
}

export const CityMissionBar: React.FC<CityMissionBarProps> = ({
  stage,
  simDay,
  operationScore,
  cityReputation,
  operationGrade,
  operationGradeScore,
  onOpenGradeModal,
  economyMode,
  missionEvaluations,
  claimedMissionIds,
  todayHealthStatus,
  activeEvent,
  displayTotalMinute,
  effectiveStationWaiting,
  onFocusGeoPoint,
  onFocusEventStation,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const claimedSet = new Set(claimedMissionIds);

  const handleClickMission = (mission: CityMission) => {
    if (mission.kind !== 'connect_zones' || !mission.zoneA || !mission.zoneB) {
      return;
    }
    onFocusGeoPoint(mission.zoneB.center);
  };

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

  const scoreToneClass =
    operationScore >= 80
      ? 'text-emerald-700'
      : operationScore >= 60
      ? 'text-amber-700'
      : 'text-rose-700';

  const gradeBtnTone =
    operationGrade === 'S'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
      : operationGrade === 'A'
      ? 'border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100'
      : operationGrade === 'B'
      ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100'
      : 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100';

  return (
    <div className="pointer-events-none flex flex-wrap items-start gap-2.5 lg:max-w-[calc(100vw-376px)]">
      {/* 轻量城市阶段委托栏 */}
      <section
        aria-label="城市阶段委托任务"
        className="pointer-events-auto rounded-lg border border-slate-200/90 bg-white/88 px-3 py-1.5 text-xs text-slate-800 shadow-sm backdrop-blur-md max-w-[min(94vw,690px)]"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <Flag className="h-3.5 w-3.5 text-sky-600 shrink-0" aria-hidden="true" />
            <span className="font-semibold text-slate-900">
              第 {stage} 阶段委托
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-500">
              第 {simDay} 日
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="text-[11px] text-slate-500">
              声望{' '}
              <strong className="font-mono-tabular font-semibold text-sky-700">
                {cityReputation}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="text-[11px] text-slate-500">
              评分{' '}
              <strong className={`font-mono-tabular font-semibold ${scoreToneClass}`}>
                {operationScore}
              </strong>
              /100
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenGradeModal}
            title={`查看四维营运评等（综合 ${operationGradeScore} 分）`}
            className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${gradeBtnTone}`}
          >
            <Award className="h-3 w-3 shrink-0" />
            <span>{operationGrade}级</span>
            <span className="font-mono-tabular opacity-80">
              {operationGradeScore}
            </span>
          </button>

          {collapsed && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                |
              </span>
              <span className="text-[11px] text-slate-600 truncate max-w-[260px]">
                {missionEvaluations
                  .map((ev) => `${ev.mission.title}（${ev.progressLabel}）`)
                  .join(' · ')}
              </span>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? '展开城市委托' : '收起城市委托'}
            title={collapsed ? '展开委托详情' : '收起委托栏'}
            className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {!collapsed && (
          <div className="mt-1.5 flex flex-wrap items-stretch gap-x-4 gap-y-2 border-t border-slate-200/80 pt-1.5">
            {missionEvaluations.map((ev, idx) => {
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
                  className={`min-w-[230px] flex-1 ${
                    idx > 0
                      ? 'sm:border-l sm:border-slate-200/80 sm:pl-4'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    {isZoneClickable ? (
                      <button
                        type="button"
                        onClick={() => handleClickMission(ev.mission)}
                        title="点击定位目标区域"
                        className="inline-flex items-center gap-1.5 text-left font-medium text-slate-900 hover:text-sky-700 transition-colors cursor-pointer truncate"
                      >
                        {isDone && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        )}
                        <span className="truncate">{ev.mission.title}</span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 font-medium text-slate-900 truncate">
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

                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className={`h-full transition-all duration-200 ${
                        isDone ? 'bg-emerald-600' : 'bg-sky-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="truncate">
                      {ev.mission.kind === 'stable_profit_streak'
                        ? todayHealthStatus.positiveNet &&
                          !todayHealthStatus.hasOverload
                          ? '今日达标（正收益且站台畅通）'
                          : !todayHealthStatus.positiveNet
                          ? '今日净收益为负，需提升客流或控本'
                          : '存在过载站台，请加开列车疏散'
                        : ev.mission.subtitle}
                    </span>
                    <span className="font-mono-tabular font-medium whitespace-nowrap shrink-0">
                      {!isDone && ev.mission.deadlineDay !== undefined && (
                        <span
                          className={`mr-1.5 ${
                            ev.mission.deadlineDay - simDay <= 1
                              ? 'text-rose-600'
                              : 'text-slate-600'
                          }`}
                        >
                          限余{Math.max(0, ev.mission.deadlineDay - simDay)}日
                        </span>
                      )}
                      <span className="text-amber-700">
                        {economyMode === 'business'
                          ? `奖 +¥${ev.mission.rewardYi.toFixed(1)}亿`
                          : `评分 +${ev.mission.scoreBonus}`}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 随机突发客流事件提醒与调度入口 */}
      {activeEvent && (
        <section
          aria-label="突发客流事件"
          className={`pointer-events-auto flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-xs shadow-sm backdrop-blur-md ${
            isEventOverloaded
              ? 'border-rose-300 bg-rose-50/94 text-rose-950'
              : 'border-amber-300 bg-amber-50/94 text-slate-900'
          }`}
        >
          <div className="flex items-start gap-2 max-w-[380px]">
            <AlertTriangle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                isEventOverloaded ? 'text-rose-600' : 'text-amber-600'
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-semibold">
                <span className="truncate">{activeEvent.title}</span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span className="font-mono-tabular text-[11px] font-medium whitespace-nowrap">
                  余 {eventRemainingMin} 分
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-700">
                {activeEvent.stationName} 候车{' '}
                <strong className="font-mono-tabular">
                  {eventWaiting?.waitingPax ?? 0}
                </strong>{' '}
                人（{isEventOverloaded ? '严重超载' : '疏散可控'}） · 累计超载{' '}
                <span className="font-mono-tabular">
                  {Math.round(activeEvent.overloadedMinutes)}/45
                </span>{' '}
                分 · 可加密发车/小交路/快车
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onFocusEventStation(activeEvent.stationId)}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isEventOverloaded
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-amber-600 hover:bg-amber-500'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            定位调度
          </button>
        </section>
      )}
    </div>
  );
};
