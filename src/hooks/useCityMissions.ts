import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AchievementId,
  AnnualOperationSummary,
  CityGameplayState,
  CityPresetId,
  EconomyMode,
  GameplayNotice,
  MetroDepot,
  MetroLine,
  MetroStation,
  OperationGradeReport,
  RealismConfig,
  SegmentFault,
  SimSpeed,
  UnlockedAchievementRecord,
} from '../types/metro';
import {
  evaluateNewAchievements,
  findParallelLineForFault,
  findShortTurnBypassForFault,
  pickRandomSegmentFault,
  stepSegmentWearMap,
  YEAR_DAYS,
} from '../utils/achievementsAndReports';
import {
  applySurgeEventToStationWaiting,
  createInitialCityGameplayState,
  evaluateMissions,
  generateStageMissions,
  pickRandomSurgeEvent,
  pickZonePairMission,
} from '../utils/cityMissionsEngine';
import {
  type DailyFinanceReport,
  estimateNetworkNightMaintenanceCostYi,
  isBudgetConstrainedMode,
  isExtremeMode,
} from '../utils/economicsEngine';
import {
  type NetworkOdEvaluation,
  undirectedSegmentKey,
} from '../utils/odFlowEngine';
import {
  getTimePeriodInfo,
  resolveLineHeadwayForPeriod,
  type StationWaitingMetrics,
} from '../utils/trainSimulation';

const MISSIONS_STORAGE_KEY = 'metroforge_city_missions_v1';

interface AnnualTrackerState {
  yearNumber: number;
  startDay: number;
  accumulatedRidership: number;
  accumulatedRevenueWan: number;
  accumulatedExpenseWan: number;
  busiestStationName: string;
  busiestStationDailyPax: number;
  busiestSectionLabel: string;
  busiestSectionFlow: number;
}

interface StoredGameplayPayload {
  state: CityGameplayState;
  claimedMissionIds: string[];
  segmentWear?: Record<string, number>;
  activeFaults?: SegmentFault[];
  nextFaultTriggerTotalMinute?: number;
  unlockedAchievements?: UnlockedAchievementRecord[];
  noOverloadStreakDays?: number;
  annualTracker?: AnnualTrackerState;
  completedAnnualReports?: AnnualOperationSummary[];
}

function createInitialAnnualTracker(startDay = 1): AnnualTrackerState {
  return {
    yearNumber: 1,
    startDay,
    accumulatedRidership: 0,
    accumulatedRevenueWan: 0,
    accumulatedExpenseWan: 0,
    busiestStationName: '暂无运营车站',
    busiestStationDailyPax: 0,
    busiestSectionLabel: '暂无运营断面',
    busiestSectionFlow: 0,
  };
}

function extractBusiestMetrics(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation
) {
  let busiestStationName = '暂无运营车站';
  let busiestStationDailyPax = 0;
  for (const [sid, stFlow] of Object.entries(odEvaluation.stations)) {
    const pax = stFlow.dailyBoardings + stFlow.dailyAlightings;
    if (pax > busiestStationDailyPax) {
      busiestStationDailyPax = pax;
      busiestStationName = stations[sid]?.name ?? sid;
    }
  }

  let busiestSectionLabel = '暂无运营断面';
  let busiestSectionFlow = 0;
  const lineById = new Map(lines.map((l) => [l.id, l]));
  for (const [uKey, segFlow] of Object.entries(odEvaluation.segments)) {
    if (segFlow.dailySectionFlow > busiestSectionFlow) {
      const [lineId, pairPart] = uKey.split('::');
      const [idA, idB] = (pairPart ?? '').split('<->');
      const lineName = lineById.get(lineId)?.name ?? '';
      const nameA = stations[idA]?.name ?? idA ?? '';
      const nameB = stations[idB]?.name ?? idB ?? '';
      if (nameA && nameB) {
        busiestSectionFlow = segFlow.dailySectionFlow;
        busiestSectionLabel = lineName
          ? `${lineName} · ${nameA} — ${nameB}`
          : `${nameA} — ${nameB}`;
      }
    }
  }

  return {
    busiestStationName,
    busiestStationDailyPax,
    busiestSectionLabel,
    busiestSectionFlow,
  };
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
        segmentWear: parsed.segmentWear ?? {},
        activeFaults: Array.isArray(parsed.activeFaults)
          ? parsed.activeFaults
          : [],
        nextFaultTriggerTotalMinute: parsed.nextFaultTriggerTotalMinute,
        unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
          ? parsed.unlockedAchievements
          : [],
        noOverloadStreakDays: parsed.noOverloadStreakDays ?? 0,
        annualTracker: parsed.annualTracker,
        completedAnnualReports: Array.isArray(parsed.completedAnnualReports)
          ? parsed.completedAnnualReports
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
  cityLabel: string;
  isCustomCity?: boolean;
  networkEpoch: number;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  realism?: Partial<RealismConfig>;
  odEvaluation: NetworkOdEvaluation;
  dailyFinance: DailyFinanceReport;
  operationGradeReport: OperationGradeReport;
  baseStationWaiting: Record<string, StationWaitingMetrics>;
  displayTotalMinute: number;
  simSpeed: SimSpeed;
  economyMode: EconomyMode;
  onGrantFundsYi: (amountYi: number) => void;
  onSpendOperationFundsYi: (amountYi: number, label: string) => boolean;
  onUpdateLine: (lineId: string, patch: Partial<MetroLine>) => void;
}

export function useCityMissions({
  cityPreset,
  cityLabel,
  isCustomCity = false,
  networkEpoch,
  lines,
  stations,
  depots,
  realism,
  odEvaluation,
  dailyFinance,
  operationGradeReport,
  baseStationWaiting,
  displayTotalMinute,
  simSpeed,
  economyMode,
  onGrantFundsYi,
  onSpendOperationFundsYi,
  onUpdateLine,
}: UseCityMissionsArgs) {
  const initialStored = useMemo(
    () => (isCustomCity ? null : loadStoredGameplay(cityPreset)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [gameplayState, setGameplayState] = useState<CityGameplayState>(() => {
    if (initialStored) {
      return {
        ...initialStored.state,
        cityReputation: initialStored.state.cityReputation ?? 78,
        lastEvaluatedDay: Math.floor(displayTotalMinute / 1440) + 1,
        nextEventTriggerTotalMinute:
          initialStored.state.activeEvent ||
          initialStored.state.nextEventTriggerTotalMinute > displayTotalMinute
            ? initialStored.state.nextEventTriggerTotalMinute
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

  const [claimedMissionIds, setClaimedMissionIds] = useState<string[]>(() =>
    initialStored ? initialStored.claimedMissionIds : []
  );

  const [segmentWear, setSegmentWear] = useState<Record<string, number>>(() =>
    initialStored?.segmentWear ? initialStored.segmentWear : {}
  );
  const [activeFaults, setActiveFaults] = useState<SegmentFault[]>(() =>
    initialStored?.activeFaults ? initialStored.activeFaults : []
  );
  const [nextFaultTriggerTotalMinute, setNextFaultTriggerTotalMinute] =
    useState<number>(() =>
      initialStored?.nextFaultTriggerTotalMinute &&
      initialStored.nextFaultTriggerTotalMinute > displayTotalMinute
        ? initialStored.nextFaultTriggerTotalMinute
        : displayTotalMinute + 360
    );
  const [unlockedAchievements, setUnlockedAchievements] = useState<
    UnlockedAchievementRecord[]
  >(() =>
    initialStored?.unlockedAchievements
      ? initialStored.unlockedAchievements
      : []
  );
  const [noOverloadStreakDays, setNoOverloadStreakDays] = useState<number>(
    () => initialStored?.noOverloadStreakDays ?? 0
  );
  const [annualTracker, setAnnualTracker] = useState<AnnualTrackerState>(() =>
    initialStored?.annualTracker
      ? initialStored.annualTracker
      : createInitialAnnualTracker(1)
  );
  const [completedAnnualReports, setCompletedAnnualReports] = useState<
    AnnualOperationSummary[]
  >(() =>
    initialStored?.completedAnnualReports
      ? initialStored.completedAnnualReports
      : []
  );
  const [pendingAnnualReport, setPendingAnnualReport] =
    useState<AnnualOperationSummary | null>(null);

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
  const gradeReportRef = useRef(operationGradeReport);
  gradeReportRef.current = operationGradeReport;
  const cityLabelRef = useRef(cityLabel);
  cityLabelRef.current = cityLabel;
  const realismRef = useRef(realism);
  realismRef.current = realism;
  const economyModeRef = useRef(economyMode);
  economyModeRef.current = economyMode;
  const onGrantFundsRef = useRef(onGrantFundsYi);
  onGrantFundsRef.current = onGrantFundsYi;
  const onSpendFundsRef = useRef(onSpendOperationFundsYi);
  onSpendFundsRef.current = onSpendOperationFundsYi;
  const onUpdateLineRef = useRef(onUpdateLine);
  onUpdateLineRef.current = onUpdateLine;
  const claimedIdsRef = useRef<string[]>(claimedMissionIds);
  claimedIdsRef.current = claimedMissionIds;
  const segmentWearRef = useRef(segmentWear);
  segmentWearRef.current = segmentWear;
  const activeFaultsRef = useRef(activeFaults);
  activeFaultsRef.current = activeFaults;
  const nextFaultTriggerRef = useRef(nextFaultTriggerTotalMinute);
  nextFaultTriggerRef.current = nextFaultTriggerTotalMinute;
  const unlockedRef = useRef(unlockedAchievements);
  unlockedRef.current = unlockedAchievements;
  const displayTotalMinRef = useRef(displayTotalMinute);
  displayTotalMinRef.current = displayTotalMinute;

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

  // 城市切换或重置路网时重建委托、磨耗与年度进度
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
    setSegmentWear({});
    setActiveFaults([]);
    setNextFaultTriggerTotalMinute(displayTotalMinute + 360);
    setNoOverloadStreakDays(0);
    setAnnualTracker(createInitialAnnualTracker(1));
    setCompletedAnnualReports([]);
    setPendingAnnualReport(null);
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

  // 持久化当前委托、故障磨耗、成就与年度报告
  useEffect(() => {
    try {
      const payload: StoredGameplayPayload = {
        state: gameplayState,
        claimedMissionIds,
        segmentWear,
        activeFaults,
        nextFaultTriggerTotalMinute,
        unlockedAchievements,
        noOverloadStreakDays,
        annualTracker,
        completedAnnualReports,
      };
      window.localStorage.setItem(MISSIONS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // 静默忽略浏览器存储受限环境
    }
  }, [
    activeFaults,
    annualTracker,
    claimedMissionIds,
    completedAnnualReports,
    gameplayState,
    nextFaultTriggerTotalMinute,
    noOverloadStreakDays,
    segmentWear,
    unlockedAchievements,
  ]);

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
      const rewardText = isBudgetConstrainedMode(economyModeRef.current)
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
    displayTotalMinute,
    gameplayState.stage,
    isCustomCity,
    missionEvaluations,
    pushNotice,
  ]);

  // 成就实时判定与声望奖励
  useEffect(() => {
    const unlockedSet = new Set<AchievementId>(
      unlockedAchievements.map((u) => u.id)
    );
    const newly = evaluateNewAchievements({
      lines,
      stations,
      odEvaluation,
      dailyFinance,
      gradeReport: operationGradeReport,
      noOverloadStreakDays,
      unlockedIds: unlockedSet,
    });
    if (newly.length === 0) return;

    const currentDay = Math.floor(displayTotalMinRef.current / 1440) + 1;
    const now = Date.now();
    const records: UnlockedAchievementRecord[] = newly.map((spec) => ({
      id: spec.id,
      unlockedDay: currentDay,
      unlockedAt: now,
    }));
    const repBonus = newly.reduce((sum, spec) => sum + spec.reputationBonus, 0);

    setUnlockedAchievements((prev) => [...prev, ...records]);
    setGameplayState((prev) => ({
      ...prev,
      cityReputation: Math.min(
        100,
        (prev.cityReputation ?? 78) + repBonus
      ),
    }));
    const titleStr = newly.map((s) => `「${s.title}」`).join(' ');
    pushNotice(
      'success',
      `解锁荣誉徽章 ${titleStr}！城市声望 +${repBonus}`
    );
  }, [
    dailyFinance,
    lines,
    noOverloadStreakDays,
    odEvaluation,
    operationGradeReport,
    pushNotice,
    stations,
    unlockedAchievements,
  ]);

  // 随模拟分钟推进：跨日考核、年度统计、设备磨耗、随机故障与突发客流事件
  useEffect(() => {
    const prevMinute = lastProcessedMinuteRef.current;
    lastProcessedMinuteRef.current = displayTotalMinute;
    const deltaMins = displayTotalMinute - prevMinute;
    if (deltaMins <= 0) return;

    const isJumpAcrossNight = deltaMins > 60 && deltaMins <= 420;
    if (simSpeed === 0 && !isJumpAcrossNight) return;
    if (deltaMins > 420) return;

    const activeMinuteStep =
      simSpeed > 0 && deltaMins <= 180 ? deltaMins : 0;
    const currentDay = Math.floor(displayTotalMinute / 1440) + 1;
    const modMin = ((displayTotalMinute % 1440) + 1440) % 1440;
    const periodInfo = getTimePeriodInfo(
      modMin,
      realismRef.current?.peakTideFlow !== false
    );

    let pendingNotice: {
      tone: GameplayNotice['tone'];
      text: string;
    } | null = null;
    let pendingBonusYi = 0;

    setGameplayState((prev) => {
      let next = { ...prev };

      // 1. 跨日考核：正收益且全网站台无爆满 + 检查限时委托 + 更新连胜与年度汇总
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

        setNoOverloadStreakDays((streak) => (hasOverload ? 0 : streak + 1));

        const df = dailyFinanceRef.current;
        const busiest = extractBusiestMetrics(
          linesRef.current,
          stationsRef.current,
          odEvalRef.current
        );
        const gradeNow = gradeReportRef.current;
        const badgeIdsSnapshot = unlockedRef.current.map((u) => u.id);

        setAnnualTracker((prevTrack) => {
          const nextRidership =
            prevTrack.accumulatedRidership + df.dailyRidership;
          const nextRevenue =
            prevTrack.accumulatedRevenueWan + (df.dailyTotalRevenueWan ?? df.dailyTicketRevenueWan);
          const nextExpense =
            prevTrack.accumulatedExpenseWan + df.dailyTotalExpenseWan;
          const bestStationName =
            busiest.busiestStationDailyPax >= prevTrack.busiestStationDailyPax
              ? busiest.busiestStationName
              : prevTrack.busiestStationName;
          const bestStationPax = Math.max(
            prevTrack.busiestStationDailyPax,
            busiest.busiestStationDailyPax
          );
          const bestSectionLabel =
            busiest.busiestSectionFlow >= prevTrack.busiestSectionFlow
              ? busiest.busiestSectionLabel
              : prevTrack.busiestSectionLabel;
          const bestSectionFlow = Math.max(
            prevTrack.busiestSectionFlow,
            busiest.busiestSectionFlow
          );

          const yearEndDay = prevTrack.yearNumber * YEAR_DAYS;
          if (currentDay > yearEndDay) {
            const report: AnnualOperationSummary = {
              yearNumber: prevTrack.yearNumber,
              daysCovered: YEAR_DAYS,
              cityLabel: cityLabelRef.current,
              totalTrackKm: df.totalTrackKm,
              annualRidership: nextRidership,
              avgDailyRidership: nextRidership / YEAR_DAYS,
              annualNetWan: nextRevenue - nextExpense,
              annualRevenueWan: nextRevenue,
              annualExpenseWan: nextExpense,
              busiestStationName: bestStationName,
              busiestStationDailyPax: bestStationPax,
              busiestSectionLabel: bestSectionLabel,
              busiestSectionFlow: bestSectionFlow,
              grade: gradeNow.grade,
              overallScore: gradeNow.overallScore,
              unlockedBadgeIds: badgeIdsSnapshot,
              isCompletedYear: true,
            };
            setCompletedAnnualReports((old) => [report, ...old].slice(0, 12));
            setPendingAnnualReport(report);

            return {
              yearNumber: prevTrack.yearNumber + 1,
              startDay: currentDay,
              accumulatedRidership: 0,
              accumulatedRevenueWan: 0,
              accumulatedExpenseWan: 0,
              busiestStationName: busiest.busiestStationName,
              busiestStationDailyPax: busiest.busiestStationDailyPax,
              busiestSectionLabel: busiest.busiestSectionLabel,
              busiestSectionFlow: busiest.busiestSectionFlow,
            };
          }

          return {
            ...prevTrack,
            accumulatedRidership: nextRidership,
            accumulatedRevenueWan: nextRevenue,
            accumulatedExpenseWan: nextExpense,
            busiestStationName: bestStationName,
            busiestStationDailyPax: bestStationPax,
            busiestSectionLabel: bestSectionLabel,
            busiestSectionFlow: bestSectionFlow,
          };
        });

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
      if (activeMinuteStep > 0) {
        if (prev.activeEvent) {
          const evt = { ...prev.activeEvent };
          if (!stationsRef.current[evt.stationId]) {
            next.activeEvent = null;
          } else {
            const stWaiting = effectiveWaitingRef.current[evt.stationId];
            if (stWaiting?.status === 'overloaded') {
              evt.overloadedMinutes += activeMinuteStep;
            }

            const extremeNow = isExtremeMode(economyModeRef.current);
            const overloadLimitMin = extremeNow ? 30 : 45;
            const scoreDrop = extremeNow ? 10 : 6;
            const repDrop = extremeNow ? 8 : 5;
            if (
              economyModeRef.current !== 'sandbox' &&
              evt.overloadedMinutes >= overloadLimitMin &&
              !evt.severePenaltyApplied
            ) {
              evt.severePenaltyApplied = true;
              next.operationScore = Math.max(0, next.operationScore - scoreDrop);
              next.cityReputation = Math.max(
                0,
                (next.cityReputation ?? 78) - repDrop
              );
              pendingNotice = {
                tone: 'danger',
                text: `「${evt.stationName}」站台长期严重超载！运营评分 -${scoreDrop} · 城市声望 -${repDrop}，请加密发车、加开小交路或启用快车`,
              };
            }

            const elapsed = displayTotalMinute - evt.startedTotalMinute;
            if (elapsed >= evt.durationMinutes) {
              if (evt.overloadedMinutes < overloadLimitMin) {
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
          !periodInfo.isMaintenanceWindow &&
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
      }

      return next;
    });

    // 3. 区间轨道磨耗推进 + 随机设备故障触发与超时自动恢复
    if (activeMinuteStep > 0 && !periodInfo.isMaintenanceWindow) {
      const extremeNow = isExtremeMode(economyModeRef.current);
      const nextWearMap = stepSegmentWearMap(
        segmentWearRef.current,
        linesRef.current,
        stationsRef.current,
        odEvalRef.current,
        (activeMinuteStep / 1440) * (extremeNow ? 1.45 : 1)
      );
      segmentWearRef.current = nextWearMap;
      setSegmentWear(nextWearMap);

      const curFaults = activeFaultsRef.current;
      const resolvedList = curFaults.filter(
        (f) => displayTotalMinute >= f.autoResolveTotalMinute
      );
      let remainingFaults = curFaults.filter(
        (f) => displayTotalMinute < f.autoResolveTotalMinute
      );

      if (resolvedList.length > 0 && !pendingNotice) {
        pendingNotice = {
          tone: 'success',
          text: `区间故障「${resolvedList[0].segmentLabel}」已自然抢修恢复正常行车`,
        };
      }

      if (
        economyModeRef.current !== 'sandbox' &&
        remainingFaults.length < (extremeNow ? 3 : 2) &&
        displayTotalMinute >= nextFaultTriggerRef.current
      ) {
        const newFault = pickRandomSegmentFault(
          linesRef.current,
          stationsRef.current,
          odEvalRef.current,
          nextWearMap,
          displayTotalMinute,
          remainingFaults
        );
        if (newFault) {
          remainingFaults = [...remainingFaults, newFault];
          const baseCooldown = 780 + Math.floor(Math.random() * 540);
          const cooldown = extremeNow ? Math.round(baseCooldown * 0.6) : baseCooldown;
          nextFaultTriggerRef.current = displayTotalMinute + cooldown;
          setNextFaultTriggerTotalMinute(displayTotalMinute + cooldown);
          pendingNotice = {
            tone: 'danger',
            text: `设备故障告警：${newFault.title}（${newFault.description}），可派员抢修或启用绕行`,
          };
        } else {
          const retry = displayTotalMinute + 240;
          nextFaultTriggerRef.current = retry;
          setNextFaultTriggerTotalMinute(retry);
        }
      }

      if (
        remainingFaults.length !== curFaults.length ||
        resolvedList.length > 0
      ) {
        setActiveFaults(remainingFaults);
      }
    }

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
  }, [cityPreset, displayTotalMinute, isCustomCity, pushNotice, simSpeed]);

  useEffect(() => {
    return () => {
      if (stageAdvanceTimerRef.current !== null) {
        window.clearTimeout(stageAdvanceTimerRef.current);
      }
    };
  }, []);

  const repairSegmentFault = useCallback(
    (faultId: string): boolean => {
      const target = activeFaultsRef.current.find((f) => f.id === faultId);
      if (!target) return false;
      const ok = onSpendFundsRef.current(
        target.repairCostYi,
        `派员抢修 ${target.lineName}（${target.segmentLabel}）`
      );
      if (!ok) return false;

      setActiveFaults((prev) => prev.filter((f) => f.id !== faultId));
      const uKey = undirectedSegmentKey(
        target.lineId,
        target.fromId,
        target.toId
      );
      setSegmentWear((prev) => ({
        ...prev,
        [uKey]: Math.min(prev[uKey] ?? 10, 10),
      }));
      pushNotice(
        'success',
        `已完成「${target.segmentLabel}」应急抢修，信号与区间运力已恢复`
      );
      return true;
    },
    [pushNotice]
  );

  const dispatchShortTurnBypass = useCallback(
    (faultId: string): boolean => {
      const target = activeFaultsRef.current.find((f) => f.id === faultId);
      if (!target) return false;
      const bypass = findShortTurnBypassForFault(
        target,
        linesRef.current,
        stationsRef.current,
        odEvalRef.current
      );
      if (!bypass) {
        pushNotice('warning', `${target.lineName} 当前区段暂不具备独立小交路折返条件`);
        return false;
      }
      const line = linesRef.current.find((l) => l.id === bypass.lineId);
      if (!line) return false;
      const basePeak = resolveLineHeadwayForPeriod(line, '早高峰');
      const baseOff = resolveLineHeadwayForPeriod(line, '平峰');
      onUpdateLineRef.current(line.id, {
        operationPlan: {
          ...line.operationPlan,
          headwayMinutes: line.operationPlan?.headwayMinutes ?? baseOff,
          peakHeadwayMinutes: basePeak,
          offPeakHeadwayMinutes: baseOff,
          fleetCount: line.operationPlan?.fleetCount ?? 10,
          trainFormation: line.operationPlan?.trainFormation ?? '6B',
          shortTurn: {
            enabled: true,
            startStationId: bypass.startStationId,
            endStationId: bypass.endStationId,
            ratio: '1:2',
          },
        },
      });
      pushNotice(
        'success',
        `已为 ${line.name} 启用应急小交路绕行（${bypass.label}），优先保障非故障段客流`
      );
      return true;
    },
    [pushNotice]
  );

  const boostParallelLine = useCallback(
    (faultId: string): boolean => {
      const target = activeFaultsRef.current.find((f) => f.id === faultId);
      if (!target) return false;
      const parallel = findParallelLineForFault(
        target,
        linesRef.current,
        stationsRef.current
      );
      if (!parallel) {
        pushNotice('warning', '附近暂无可分流加密的已通车平行线路');
        return false;
      }
      const pLine = linesRef.current.find((l) => l.id === parallel.lineId);
      if (!pLine) return false;
      const baseOff = resolveLineHeadwayForPeriod(pLine, '平峰');
      onUpdateLineRef.current(pLine.id, {
        operationPlan: {
          ...pLine.operationPlan,
          headwayMinutes: pLine.operationPlan?.headwayMinutes ?? baseOff,
          peakHeadwayMinutes: parallel.targetPeakHeadway,
          offPeakHeadwayMinutes: Math.max(
            2,
            Number((baseOff - 0.5).toFixed(1))
          ),
          fleetCount: Math.min(36, (pLine.operationPlan?.fleetCount ?? 10) + 3),
          trainFormation: pLine.operationPlan?.trainFormation ?? '6B',
        },
      });
      pushNotice(
        'success',
        `已加密平行线「${parallel.lineName}」高峰发车间隔至 ${parallel.targetPeakHeadway.toFixed(
          1
        )} 分钟分流客流`
      );
      return true;
    },
    [pushNotice]
  );

  const avgSegmentWear = useMemo(() => {
    const vals = Object.values(segmentWear);
    if (vals.length === 0) return 0;
    return vals.reduce((s, v) => s + v, 0) / vals.length;
  }, [segmentWear]);

  const nightMaintenanceCostYi = useMemo(
    () =>
      estimateNetworkNightMaintenanceCostYi(
        dailyFinance.totalTrackKm,
        avgSegmentWear
      ),
    [avgSegmentWear, dailyFinance.totalTrackKm]
  );

  const executeNightMaintenance = useCallback((): boolean => {
    const costYi = estimateNetworkNightMaintenanceCostYi(
      dailyFinanceRef.current.totalTrackKm,
      avgSegmentWear
    );
    const ok = onSpendFundsRef.current(costYi, '夜间停运全网轨道维护保养');
    if (!ok) return false;

    setSegmentWear({});
    setActiveFaults([]);
    setGameplayState((prev) => ({
      ...prev,
      cityReputation: Math.min(100, (prev.cityReputation ?? 78) + 2),
    }));
    pushNotice(
      'success',
      `夜间全网轨道保养完成！区间磨耗已归零且故障清空（城市声望 +2）`
    );
    return true;
  }, [avgSegmentWear, pushNotice]);

  const dismissAnnualReport = useCallback(() => {
    setPendingAnnualReport(null);
  }, []);

  const currentYearSummary = useMemo<AnnualOperationSummary>(() => {
    const currentDay = Math.floor(displayTotalMinute / 1440) + 1;
    const daysElapsed = Math.max(1, currentDay - annualTracker.startDay + 1);
    const busiest = extractBusiestMetrics(lines, stations, odEvaluation);

    const annualRidership =
      annualTracker.accumulatedRidership + dailyFinance.dailyRidership;
    const annualRevenueWan =
      annualTracker.accumulatedRevenueWan +
      (dailyFinance.dailyTotalRevenueWan ?? dailyFinance.dailyTicketRevenueWan);
    const annualExpenseWan =
      annualTracker.accumulatedExpenseWan + dailyFinance.dailyTotalExpenseWan;
    const busiestStationDailyPax = Math.max(
      annualTracker.busiestStationDailyPax,
      busiest.busiestStationDailyPax
    );
    const busiestStationName =
      busiest.busiestStationDailyPax >= annualTracker.busiestStationDailyPax
        ? busiest.busiestStationName
        : annualTracker.busiestStationName;
    const busiestSectionFlow = Math.max(
      annualTracker.busiestSectionFlow,
      busiest.busiestSectionFlow
    );
    const busiestSectionLabel =
      busiest.busiestSectionFlow >= annualTracker.busiestSectionFlow
        ? busiest.busiestSectionLabel
        : annualTracker.busiestSectionLabel;

    return {
      yearNumber: annualTracker.yearNumber,
      daysCovered: daysElapsed,
      cityLabel,
      totalTrackKm: dailyFinance.totalTrackKm,
      annualRidership,
      avgDailyRidership: annualRidership / daysElapsed,
      annualNetWan: annualRevenueWan - annualExpenseWan,
      annualRevenueWan,
      annualExpenseWan,
      busiestStationName,
      busiestStationDailyPax,
      busiestSectionLabel,
      busiestSectionFlow,
      grade: operationGradeReport.grade,
      overallScore: operationGradeReport.overallScore,
      unlockedBadgeIds: unlockedAchievements.map((u) => u.id),
      isCompletedYear: false,
    };
  }, [
    annualTracker,
    cityLabel,
    dailyFinance,
    displayTotalMinute,
    lines,
    odEvaluation,
    operationGradeReport.grade,
    operationGradeReport.overallScore,
    stations,
    unlockedAchievements,
  ]);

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
    segmentWear,
    avgSegmentWear,
    nightMaintenanceCostYi,
    activeFaults,
    repairSegmentFault,
    dispatchShortTurnBypass,
    boostParallelLine,
    executeNightMaintenance,
    unlockedAchievements,
    noOverloadStreakDays,
    completedAnnualReports,
    currentYearSummary,
    pendingAnnualReport,
    dismissAnnualReport,
  };
}
