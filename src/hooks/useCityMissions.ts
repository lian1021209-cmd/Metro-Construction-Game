import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CityGameplayState,
  CityPresetId,
  EconomyMode,
  GameplayNotice,
  MetroDepot,
  MetroLine,
  MetroStation,
  RealismConfig,
  SimSpeed,
} from '../types/metro';
import {
  applySurgeEventToStationWaiting,
  createInitialCityGameplayState,
  evaluateMissions,
  generateStageMissions,
  pickRandomSurgeEvent,
  pickZonePairMission,
} from '../utils/cityMissionsEngine';
import type { DailyFinanceReport } from '../utils/economicsEngine';
import type { NetworkOdEvaluation } from '../utils/odFlowEngine';
import type { StationWaitingMetrics } from '../utils/trainSimulation';

const MISSIONS_STORAGE_KEY = 'metroforge_city_missions_v1';

interface StoredGameplayPayload {
  state: CityGameplayState;
  claimedMissionIds: string[];
}

function loadStoredGameplay(
  cityPreset: CityPresetId
): StoredGameplayPayload | null {
  try {
    const raw = window.localStorage.getItem(MISSIONS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGameplayPayload;
    if (
      parsed?.state &&
      parsed.state.cityPreset === cityPreset &&
      Array.isArray(parsed.state.missions) &&
      typeof parsed.state.stage === 'number'
    ) {
      return {
        state: parsed.state,
        claimedMissionIds: Array.isArray(parsed.claimedMissionIds)
          ? parsed.claimedMissionIds
          : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

interface UseCityMissionsArgs {
  cityPreset: CityPresetId;
  isCustomCity?: boolean;
  networkEpoch: number;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  realism?: Partial<RealismConfig>;
  odEvaluation: NetworkOdEvaluation;
  dailyFinance: DailyFinanceReport;
  baseStationWaiting: Record<string, StationWaitingMetrics>;
  displayTotalMinute: number;
  simSpeed: SimSpeed;
  economyMode: EconomyMode;
  onGrantFundsYi: (amountYi: number) => void;
}

export function useCityMissions({
  cityPreset,
  isCustomCity = false,
  networkEpoch,
  lines,
  stations,
  depots,
  realism,
  odEvaluation,
  dailyFinance,
  baseStationWaiting,
  displayTotalMinute,
  simSpeed,
  economyMode,
  onGrantFundsYi,
}: UseCityMissionsArgs) {
  const [gameplayState, setGameplayState] = useState<CityGameplayState>(() => {
    const stored = loadStoredGameplay(cityPreset);
    if (stored && !isCustomCity) {
      return {
        ...stored.state,
        cityReputation: stored.state.cityReputation ?? 78,
        lastEvaluatedDay: Math.floor(displayTotalMinute / 1440) + 1,
        nextEventTriggerTotalMinute:
          stored.state.activeEvent ||
          stored.state.nextEventTriggerTotalMinute > displayTotalMinute
            ? stored.state.nextEventTriggerTotalMinute
            : displayTotalMinute + 200,
      };
    }
    return createInitialCityGameplayState(
      cityPreset,
      lines,
      stations,
      odEvaluation,
      displayTotalMinute,
      isCustomCity
    );
  });

  const [claimedMissionIds, setClaimedMissionIds] = useState<string[]>(() => {
    const stored = loadStoredGameplay(cityPreset);
    return stored && !isCustomCity ? stored.claimedMissionIds : [];
  });

  const [gameplayNotice, setGameplayNotice] = useState<GameplayNotice | null>(
    null
  );

  const prevEpochRef = useRef(networkEpoch);
  const prevCityRef = useRef(cityPreset);
  const lastProcessedMinuteRef = useRef<number>(displayTotalMinute);
  const stageAdvanceTimerRef = useRef<number | null>(null);

  const linesRef = useRef(lines);
  linesRef.current = lines;
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const odEvalRef = useRef(odEvaluation);
  odEvalRef.current = odEvaluation;
  const dailyFinanceRef = useRef(dailyFinance);
  dailyFinanceRef.current = dailyFinance;
  const economyModeRef = useRef(economyMode);
  economyModeRef.current = economyMode;
  const onGrantFundsRef = useRef(onGrantFundsYi);
  onGrantFundsRef.current = onGrantFundsYi;
  const claimedIdsRef = useRef<string[]>(claimedMissionIds);
  claimedIdsRef.current = claimedMissionIds;

  const pushNotice = useCallback(
    (tone: GameplayNotice['tone'], text: string) => {
      setGameplayNotice({
        id: `gn-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        tone,
        text,
      });
    },
    []
  );

  const dismissGameplayNotice = useCallback(() => {
    setGameplayNotice(null);
  }, []);

  useEffect(() => {
    if (!gameplayNotice) return;
    const timer = window.setTimeout(() => {
      setGameplayNotice(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [gameplayNotice]);

  // 城市切换或重置路网时重建委托进度
  useEffect(() => {
    if (
      prevCityRef.current === cityPreset &&
      prevEpochRef.current === networkEpoch
    ) {
      return;
    }
    prevCityRef.current = cityPreset;
    prevEpochRef.current = networkEpoch;
    if (stageAdvanceTimerRef.current !== null) {
      window.clearTimeout(stageAdvanceTimerRef.current);
      stageAdvanceTimerRef.current = null;
    }
    lastProcessedMinuteRef.current = displayTotalMinute;
    setClaimedMissionIds([]);
    setGameplayNotice(null);
    setGameplayState(
      createInitialCityGameplayState(
        cityPreset,
        linesRef.current,
        stationsRef.current,
        odEvalRef.current,
        displayTotalMinute,
        isCustomCity
      )
    );
  }, [cityPreset, displayTotalMinute, isCustomCity, networkEpoch]);

  // 持久化当前委托与评分进度
  useEffect(() => {
    try {
      const payload: StoredGameplayPayload = {
        state: gameplayState,
        claimedMissionIds,
      };
      window.localStorage.setItem(MISSIONS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // 静默忽略浏览器存储受限环境
    }
  }, [claimedMissionIds, gameplayState]);

  // 叠加突发客流事件后的站台候车状态（供地图过载红圈与右侧面板实时显示）
  const effectiveStationWaiting = useMemo(
    () =>
      applySurgeEventToStationWaiting(
        baseStationWaiting,
        gameplayState.activeEvent,
        lines,
        stations,
        depots,
        realism
      ),
    [baseStationWaiting, depots, gameplayState.activeEvent, lines, realism, stations]
  );

  const effectiveWaitingRef = useRef(effectiveStationWaiting);
  effectiveWaitingRef.current = effectiveStationWaiting;

  // 评估当前阶段所有委托完成进度
  const missionEvaluations = useMemo(
    () =>
      evaluateMissions(
        gameplayState.missions,
        lines,
        stations,
        odEvaluation,
        gameplayState.stableProfitStreakDays
      ),
    [
      gameplayState.missions,
      gameplayState.stableProfitStreakDays,
      lines,
      odEvaluation,
      stations,
    ]
  );

  // 自动领取已完成委托奖励并解锁下一阶段
  useEffect(() => {
    if (missionEvaluations.length === 0) return;

    const claimedSet = new Set(claimedMissionIds);
    const newlyCompleted = missionEvaluations.filter(
      (ev) => ev.completed && !claimedSet.has(ev.mission.id)
    );

    if (newlyCompleted.length > 0) {
      let addFunds = 0;
      let addScore = 0;
      let addRep = 0;
      const newIds: string[] = [];

      for (const ev of newlyCompleted) {
        newIds.push(ev.mission.id);
        addFunds += ev.mission.rewardYi;
        addScore += ev.mission.scoreBonus;
        addRep += ev.mission.reputationBonus ?? 3;
      }

      if (addFunds > 0) {
        onGrantFundsRef.current(addFunds);
      }

      setClaimedMissionIds((prev) => [...prev, ...newIds]);
      setGameplayState((prev) => ({
        ...prev,
        operationScore: Math.max(0, Math.min(100, prev.operationScore + addScore)),
        cityReputation: Math.max(
          0,
          Math.min(100, (prev.cityReputation ?? 78) + addRep)
        ),
        completedCount: prev.completedCount + newlyCompleted.length,
        totalBonusEarnedYi: Number(
          (prev.totalBonusEarnedYi + addFunds).toFixed(2)
        ),
      }));

      const firstTitle = newlyCompleted[0].mission.title;
      const rewardText =
        economyModeRef.current === 'business'
          ? `专款奖励 +¥${addFunds.toFixed(2)} 亿元 · 城市声望 +${addRep}`
          : `运营评分 +${addScore} · 城市声望 +${addRep}`;
      pushNotice(
        'success',
        newlyCompleted.length > 1
          ? `本阶段 ${newlyCompleted.length} 项城市委托已达成！${rewardText}`
          : `城市委托「${firstTitle}」已完成！${rewardText}`
      );
    }

    const updatedClaimed = new Set([
      ...claimedMissionIds,
      ...newlyCompleted.map((e) => e.mission.id),
    ]);
    const allStageDone = missionEvaluations.every((ev) =>
      updatedClaimed.has(ev.mission.id)
    );

    if (allStageDone && stageAdvanceTimerRef.current === null) {
      const finishedStage = gameplayState.stage;
      const currentDay = Math.floor(displayTotalMinute / 1440) + 1;
      stageAdvanceTimerRef.current = window.setTimeout(() => {
        stageAdvanceTimerRef.current = null;
        const nextStage = finishedStage + 1;
        const nextMissions = generateStageMissions(
          cityPreset,
          nextStage,
          linesRef.current,
          stationsRef.current,
          odEvalRef.current,
          isCustomCity,
          currentDay
        );
        setClaimedMissionIds([]);
        setGameplayState((prev) => ({
          ...prev,
          stage: nextStage,
          missions: nextMissions,
          stableProfitStreakDays: 0,
        }));
        pushNotice(
          'success',
          `第 ${nextStage} 阶段城市委托已发布，请查看顶部任务栏`
        );
      }, 1600);
    }
  }, [
    cityPreset,
    claimedMissionIds,
    gameplayState.stage,
    isCustomCity,
    missionEvaluations,
    pushNotice,
  ]);

  // 随模拟分钟推进：跨日稳健经营考核 + 随机突发客流事件触发与疏散结算
  useEffect(() => {
    const prevMinute = lastProcessedMinuteRef.current;
    lastProcessedMinuteRef.current = displayTotalMinute;
    const deltaMins = displayTotalMinute - prevMinute;
    if (deltaMins <= 0 || deltaMins > 180 || simSpeed === 0) return;

    const currentDay = Math.floor(displayTotalMinute / 1440) + 1;
    let pendingNotice: {
      tone: GameplayNotice['tone'];
      text: string;
    } | null = null;
    let pendingBonusYi = 0;

    setGameplayState((prev) => {
      let next = { ...prev };

      // 1. 跨日考核：正收益且全网站台无爆满 + 检查限时委托是否逾期
      if (currentDay > prev.lastEvaluatedDay) {
        const hasOverload = Object.values(effectiveWaitingRef.current).some(
          (w) => w.status === 'overloaded'
        );
        const dayProfit = dailyFinanceRef.current.dailyNetWan > 0;
        if (dayProfit && !hasOverload) {
          next.stableProfitStreakDays = Math.min(
            3,
            prev.stableProfitStreakDays + 1
          );
        } else {
          next.stableProfitStreakDays = 0;
        }
        next.lastEvaluatedDay = currentDay;

        const claimedSet = new Set(claimedIdsRef.current);
        let expiredMissionTitle: string | null = null;
        const refreshedMissions = prev.missions.map((m) => {
          if (
            m.deadlineDay &&
            currentDay > m.deadlineDay &&
            !claimedSet.has(m.id)
          ) {
            expiredMissionTitle = m.title;
            const exclude = new Set<string>();
            if (m.zoneA && m.zoneB) {
              exclude.add(`${m.zoneA.id}::${m.zoneB.id}`);
            }
            const replacement =
              !isCustomCity && m.kind === 'connect_zones'
                ? pickZonePairMission(
                    cityPreset,
                    prev.stage,
                    linesRef.current,
                    stationsRef.current,
                    exclude,
                    currentDay
                  ) ??
                  pickZonePairMission(
                    cityPreset,
                    prev.stage,
                    linesRef.current,
                    stationsRef.current,
                    new Set(),
                    currentDay
                  )
                : null;
            return (
              replacement ?? {
                ...m,
                deadlineDay: currentDay + 3,
                subtitle: `已宽限延期至第 ${currentDay + 3} 日前达成`,
              }
            );
          }
          return m;
        });

        if (expiredMissionTitle) {
          next.missions = refreshedMissions;
          next.cityReputation = Math.max(0, (next.cityReputation ?? 78) - 3);
          pendingNotice = {
            tone: 'warning',
            text: `限时委托「${expiredMissionTitle}」已逾期（城市声望 -3），已重新发布新走廊目标`,
          };
        }
      }

      // 2. 进行中的突发事件跟踪与结束结算
      if (prev.activeEvent) {
        const evt = { ...prev.activeEvent };
        if (!stationsRef.current[evt.stationId]) {
          next.activeEvent = null;
        } else {
          const stWaiting = effectiveWaitingRef.current[evt.stationId];
          if (stWaiting?.status === 'overloaded') {
            evt.overloadedMinutes += deltaMins;
          }

          if (
            economyModeRef.current !== 'sandbox' &&
            evt.overloadedMinutes >= 45 &&
            !evt.severePenaltyApplied
          ) {
            evt.severePenaltyApplied = true;
            next.operationScore = Math.max(0, next.operationScore - 6);
            next.cityReputation = Math.max(
              0,
              (next.cityReputation ?? 78) - 5
            );
            pendingNotice = {
              tone: 'danger',
              text: `「${evt.stationName}」站台长期严重超载！运营评分 -6 · 城市声望 -5，请加密发车、加开小交路或启用快车`,
            };
          }

          const elapsed = displayTotalMinute - evt.startedTotalMinute;
          if (elapsed >= evt.durationMinutes) {
            if (evt.overloadedMinutes < 45) {
              pendingBonusYi = evt.bonusYi;
              next.operationScore = Math.min(
                100,
                next.operationScore + evt.scoreBonus
              );
              next.cityReputation = Math.min(
                100,
                (next.cityReputation ?? 78) + 3
              );
              next.totalBonusEarnedYi = Number(
                (next.totalBonusEarnedYi + evt.bonusYi).toFixed(2)
              );
              pendingNotice = {
                tone: 'success',
                text: `「${evt.title}」疏散成功！奖励 +¥${evt.bonusYi.toFixed(
                  2
                )} 亿元 · 运营评分 +${evt.scoreBonus} · 声望 +3`,
              };
            } else {
              pendingNotice = {
                tone: 'warning',
                text: `「${evt.title}」已结束，但「${evt.stationName}」累计超载 ${Math.round(
                  evt.overloadedMinutes
                )} 分钟，未获得疏散奖金`,
              };
            }
            next.activeEvent = null;
            next.nextEventTriggerTotalMinute =
              displayTotalMinute +
              2 * 1440 +
              Math.floor(Math.random() * 840) +
              180;
          } else {
            next.activeEvent = evt;
          }
        }
      } else if (
        economyModeRef.current !== 'sandbox' &&
        displayTotalMinute >= prev.nextEventTriggerTotalMinute
      ) {
        const spawned = pickRandomSurgeEvent(
          linesRef.current,
          stationsRef.current,
          displayTotalMinute
        );
        if (spawned) {
          next.activeEvent = spawned;
          pendingNotice = {
            tone: 'warning',
            text: `突发客流：${spawned.title} — ${spawned.description}`,
          };
        } else {
          next.nextEventTriggerTotalMinute = displayTotalMinute + 180;
        }
      }

      return next;
    });

    if (pendingBonusYi > 0) {
      onGrantFundsRef.current(pendingBonusYi);
    }
    if (pendingNotice) {
      const notice = pendingNotice as {
        tone: GameplayNotice['tone'];
        text: string;
      };
      pushNotice(notice.tone, notice.text);
    }
  }, [displayTotalMinute, pushNotice, simSpeed]);

  useEffect(() => {
    return () => {
      if (stageAdvanceTimerRef.current !== null) {
        window.clearTimeout(stageAdvanceTimerRef.current);
      }
    };
  }, []);

  const todayHealthStatus = useMemo(() => {
    const hasOverload = Object.values(effectiveStationWaiting).some(
      (w) => w.status === 'overloaded'
    );
    const positiveNet = dailyFinance.dailyNetWan > 0;
    return { positiveNet, hasOverload };
  }, [dailyFinance.dailyNetWan, effectiveStationWaiting]);

  return {
    gameplayState,
    claimedMissionIds,
    missionEvaluations,
    effectiveStationWaiting,
    gameplayNotice,
    dismissGameplayNotice,
    todayHealthStatus,
  };
}
