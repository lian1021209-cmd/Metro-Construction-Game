import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, Navigation, X } from 'lucide-react';
import { AchievementsModal } from './components/AchievementsModal';
import { AdminModeModal, type AdminSessionState } from './components/AdminModeModal';
import { AnnualReportModal } from './components/AnnualReportModal';
import { BuildReplayBar, type ReplaySpeed } from './components/BuildReplayBar';
import {
  CityMissionBar,
  CityMissionSummaryContent,
} from './components/CityMissionBar';
import { FeedbackModal } from './components/FeedbackModal';
import { FinanceModal } from './components/FinanceModal';
import { FloatingInspector } from './components/FloatingInspector';
import { LeafletBlueprintMap } from './components/LeafletBlueprintMap';
import { OperationGradeModal } from './components/OperationGradeModal';
import { PlanningToolDock } from './components/PlanningToolDock';
import { SaveShareModal } from './components/SaveShareModal';
import { SettingsModal } from './components/SettingsModal';
import { StartScreen } from './components/StartScreen';
import { StationInteriorEditorModal } from './components/StationInteriorEditorModal';
import { TopToolbar } from './components/TopToolbar';
import { BASEMAP_SOURCES, CITY_PRESETS } from './data/defaultBlueprint';
import { useCityMissions } from './hooks/useCityMissions';
import { useMetroStore } from './hooks/useMetroStore';
import { useSimClock } from './hooks/useSimClock';
import { useViewport } from './hooks/useViewport';
import type {
  CityPresetId,
  CustomCityLocation,
  DepotTier,
  EconomyMode,
  EditorToolMode,
  GeoPoint,
  MapCameraDimension,
  RealismConfig,
  SegmentFault,
  SegmentOperationStatus,
  SubstationTier,
  TrackAlignmentType,
  TrackRenderMode,
  TrackedPassengerPlan,
} from './types/metro';
import { ACHIEVEMENT_SPECS } from './utils/achievementsAndReports';
import {
  buildTimelineEvents,
  projectNetworkAtReplayStep,
  type ReplayOrderMode,
} from './utils/buildTimeline';
import {
  computeInstantNetRateWanPerDay,
  isBudgetConstrainedMode,
} from './utils/economicsEngine';
import { exportCleanBlueprintPng } from './utils/exportBlueprintPng';
import { getLineSections, getLineUniqueStationIds } from './utils/lineSections';
import { evaluateOperationGrade } from './utils/operationGrade';
import {
  computeLiveTrainTelemetry,
  evaluateTrackedPassengerLiveState,
  sampleTrackedPassengerPlan,
} from './utils/passengerTracking';
import { computeStationWaitingMetrics } from './utils/trainSimulation';
import {
  applyAppThemeToDocument,
  loadSavedReducedMotion,
  loadSavedThemeId,
  saveReducedMotion,
  saveThemeId,
  type AppThemeId,
} from './utils/themeRegistry';

export default function App() {
  const {
    cityPreset,
    customCity,
    switchCityPreset,
    startNewSession,
    basemapId,
    setBasemapId,
    stations,
    depots,
    substations,
    powerGridReport,
    lines,
    activeLineId,
    setActiveLineId,
    economyMode,
    setEconomyMode,
    realism,
    setRealism,
    fundsYi,
    constructionLedger,
    budgetAlert,
    dismissBudgetAlert,
    dailyFinance,
    accrueOperatingMinute,
    lastAutoSavedAt,
    saveSlots,
    createSaveSlot,
    overwriteSaveSlot,
    loadSaveSlot,
    deleteSaveSlot,
    exportBlueprintSnapshot,
    importBlueprintJson,
    selection,
    selectTarget,
    inspectorCollapsed,
    setInspectorCollapsed,
    snapToGrid,
    setSnapToGrid,
    instantBuild,
    setInstantBuild,
    advanceSegmentConstruction,
    completeAllActiveConstruction,
    mapViewMode,
    setMapViewMode,
    layerVisibility,
    toggleLayerVisibility,
    odEvaluation,
    addLine,
    updateLine,
    setLineStandard,
    upgradeLineSignaling,
    deleteLine,
    addOrInsertStation,
    placeStandaloneStation,
    placeDepot,
    moveDepot,
    updateDepot,
    connectDepotToStation,
    disconnectDepot,
    deleteDepot,
    placeSubstation,
    moveSubstation,
    updateSubstation,
    toggleSubstationLine,
    deleteSubstation,
    toggleStationPsd,
    upgradeStationTurnback,
    upgradeStationTransferType,
    toggleStationThroughService,
    connectStationsOnLine,
    eraseSegment,
    setSectionOperationStatus,
    createOpeningPhase,
    deleteOpeningPhase,
    openOpeningPhase,
    moveStation,
    updateStation,
    upgradeLineStationsPlatformLength,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    grantFundsYi,
    adminSetFundsYi,
    adminMaxOutAllLines,
    adminMaxOutAllStations,
    spendOperationFundsYi,
    runtimeFaults,
    syncRuntimeFaults,
    syncRuntimeFinanceSignals,
    networkEpoch,
    resetToStarter,
    clearNetwork,
  } = useMetroStore();

  const {
    viewport,
    mapRef,
    attachMap,
    attachVectorMap,
    setActiveCameraDimension,
    vectorCanvasGetterRef,
    attachVectorCanvas,
    syncFromMap,
    zoomIn,
    zoomOut,
    panToLocation,
    flyToCity,
    flyToLocation,
  } = useViewport(cityPreset);

  const {
    simSpeed,
    setSimSpeed,
    simMinutesRef,
    displayTotalMinute,
    displayMinute,
    simDay,
    timePeriod,
    resetClock,
    skipNightMaintenance,
    advanceMinutes,
    jumpToMinuteOfDay,
  } = useSimClock(realism.peakTideFlow);

  const [startScreenOpen, setStartScreenOpen] = useState(true);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [themeId, setThemeId] = useState<AppThemeId>(() => loadSavedThemeId());
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    loadSavedReducedMotion()
  );
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminSession, setAdminSession] = useState<AdminSessionState | null>(null);
  const [financeModalOpen, setFinanceModalOpen] = useState(false);
  const [gradeModalOpen, setGradeModalOpen] = useState(false);
  const [achievementsModalOpen, setAchievementsModalOpen] = useState(false);
  const [annualReportModalOpen, setAnnualReportModalOpen] = useState(false);
  const [saveShareModalOpen, setSaveShareModalOpen] = useState(false);
  const [screenshotMode, setScreenshotMode] = useState(false);
  const [toolMode, setToolMode] = useState<EditorToolMode>('select');
  const [depotBuildTier, setDepotBuildTier] = useState<DepotTier>('depot');
  const [substationBuildTier, setSubstationBuildTier] =
    useState<SubstationTier>('standard');
  const [brushBuildStatus, setBrushBuildStatus] =
    useState<SegmentOperationStatus>('operational');
  const [brushAlignment, setBrushAlignment] =
    useState<TrackAlignmentType>('underground');
  const [cameraDimension, setCameraDimension] =
    useState<MapCameraDimension>('2d');
  const [trackRenderMode, setTrackRenderMode] =
    useState<TrackRenderMode>('simple');
  const [reset25dCameraSignal, setReset25dCameraSignal] = useState(0);
  const [trackedPassenger, setTrackedPassenger] =
    useState<TrackedPassengerPlan | null>(null);
  const [followingTrainId, setFollowingTrainId] = useState<string | null>(null);
  const [followBearingEnabled, setFollowBearingEnabled] = useState(false);
  const [editingInteriorStationId, setEditingInteriorStationId] = useState<
    string | null
  >(null);
  const [replayMode, setReplayMode] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayProgress, setReplayProgress] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(4);
  const [replayShowFutureGhost, setReplayShowFutureGhost] = useState(true);
  const [replayShowTrains, setReplayShowTrains] = useState(false);
  const [replayOrderMode, setReplayOrderMode] =
    useState<ReplayOrderMode>('build-order');
  const [replayCustomOrderIds, setReplayCustomOrderIds] = useState<string[]>([]);
  const [replayReversedEventIds, setReplayReversedEventIds] = useState<string[]>([]);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  useEffect(() => {
    setActiveCameraDimension(cameraDimension);
  }, [cameraDimension, setActiveCameraDimension]);

  useEffect(() => {
    applyAppThemeToDocument(themeId, reducedMotion);
    saveThemeId(themeId);
    saveReducedMotion(reducedMotion);
  }, [themeId, reducedMotion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setAdminModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (customCity) {
      flyToLocation(customCity.center, 12, false);
    }
    // 仅在首次挂载还原自定义城市草稿视角
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    accrueOperatingMinute(
      displayMinute,
      timePeriod.hhmm,
      simDay,
      displayTotalMinute
    );
  }, [accrueOperatingMinute, displayMinute, displayTotalMinute, simDay, timePeriod.hhmm]);

  useEffect(() => {
    const completed = advanceSegmentConstruction(displayTotalMinute);
    if (completed.length > 0) {
      const summary =
        completed.length <= 2
          ? completed.join('、')
          : `${completed.slice(0, 2).join('、')} 等 ${completed.length} 个区间`;
      setStatusToast(`${summary} 已竣工，请选中区间或区段手动开通运营`);
    }
  }, [advanceSegmentConstruction, displayTotalMinute]);

  const handleToggleInstantBuild = () => {
    if (isBudgetConstrainedMode(economyMode)) return;
    const next = !instantBuild;
    setInstantBuild(next);
    if (next) {
      const promoted = completeAllActiveConstruction();
      setStatusToast(
        promoted > 0
          ? `已开启「瞬间完工」，${promoted} 个区间已转入「完工待开通」（须手动开通）`
          : '已开启「瞬间完工」：新绘区间将跳过工期，仍须手动开通'
      );
    } else {
      setStatusToast('已切换为「真实工期」施工进度模式');
    }
  };

  useEffect(() => {
    if (!budgetAlert) return;
    const timer = window.setTimeout(() => {
      dismissBudgetAlert();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [budgetAlert, dismissBudgetAlert]);

  useEffect(() => {
    if (!statusToast) return;
    const timer = window.setTimeout(() => {
      setStatusToast(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [statusToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '1') setToolMode('select');
      else if (e.key === '2') setToolMode('build-station');
      else if (e.key === '3') setToolMode('draw-line');
      else if (e.key === '4') setToolMode('erase');
      else if (e.key === '5') setToolMode('build-depot');
      else if (e.key === '6') setToolMode('build-substation');
      else if (e.key === 'v' || e.key === 'V') {
        setCameraDimension((prev) => (prev === '2d' ? '2.5d' : '2d'));
      } else if (e.key === 't' || e.key === 'T') {
        setTrackRenderMode((prev) =>
          prev === 'simple' ? 'schematic' : 'simple'
        );
      } else if (e.key === 'Escape') {
        if (replayMode) {
          setReplayMode(false);
          setReplayPlaying(false);
          return;
        }
        if (followingTrainId) {
          setFollowingTrainId(null);
          return;
        }
        setToolMode((curr) => {
          if (curr !== 'select') return 'select';
          selectTarget(null);
          return curr;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [followingTrainId, replayMode, selectTarget]);

  const currentCityLabel = customCity
    ? customCity.name
    : CITY_PRESETS[cityPreset].name;

  const baseStationWaiting = useMemo(
    () =>
      computeStationWaitingMetrics(
        lines,
        stations,
        odEvaluation,
        displayMinute,
        realism,
        depots,
        runtimeFaults,
        substations
      ),
    [
      depots,
      displayMinute,
      lines,
      odEvaluation,
      realism,
      runtimeFaults,
      stations,
      substations,
    ]
  );

  const baseGradeReport = useMemo(
    () =>
      evaluateOperationGrade({
        lines,
        stations,
        odEvaluation,
        dailyFinance,
        stationWaiting: baseStationWaiting,
        cityPreset,
        isCustomCity: Boolean(customCity),
      }),
    [baseStationWaiting, cityPreset, customCity, dailyFinance, lines, odEvaluation, stations]
  );

  const {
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
  } = useCityMissions({
    cityPreset,
    cityLabel: currentCityLabel,
    isCustomCity: Boolean(customCity),
    networkEpoch,
    lines,
    stations,
    depots,
    realism,
    odEvaluation,
    dailyFinance,
    operationGradeReport: baseGradeReport,
    baseStationWaiting,
    displayTotalMinute,
    simSpeed,
    economyMode,
    onGrantFundsYi: grantFundsYi,
    onSpendOperationFundsYi: spendOperationFundsYi,
    onUpdateLine: updateLine,
  });

  useEffect(() => {
    syncRuntimeFaults(activeFaults);
  }, [activeFaults, syncRuntimeFaults]);

  useEffect(() => {
    const punctDim = baseGradeReport.dimensions.find((d) => d.id === 'punctuality');
    syncRuntimeFinanceSignals({
      avgSegmentWear,
      punctualityScore: punctDim?.score ?? 82,
    });
  }, [avgSegmentWear, baseGradeReport.dimensions, syncRuntimeFinanceSignals]);

  const operationGradeReport = useMemo(
    () =>
      evaluateOperationGrade({
        lines,
        stations,
        odEvaluation,
        dailyFinance,
        stationWaiting: effectiveStationWaiting,
        cityPreset,
        isCustomCity: Boolean(customCity),
        cityReputation: gameplayState.cityReputation ?? 78,
      }),
    [
      cityPreset,
      customCity,
      dailyFinance,
      effectiveStationWaiting,
      gameplayState.cityReputation,
      lines,
      odEvaluation,
      stations,
    ]
  );

  useEffect(() => {
    setTrackedPassenger(null);
    setReplayMode(false);
    setReplayPlaying(false);
  }, [networkEpoch]);

  const replayBaseTimeline = useMemo(() => {
    if (!replayMode) return null;
    return buildTimelineEvents(
      stations,
      lines,
      depots,
      substations,
      displayTotalMinute,
      { mode: 'build-order' }
    );
    // 進入回放後固定參考當前總分鐘基線，避免時鐘滴答重算整個時間軸
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayMode, stations, lines, depots, substations]);

  const replayTimeline = useMemo(() => {
    if (!replayMode || !replayBaseTimeline) return null;
    if (replayOrderMode === 'build-order') {
      return replayBaseTimeline;
    }
    return buildTimelineEvents(
      stations,
      lines,
      depots,
      substations,
      displayTotalMinute,
      {
        mode: 'custom',
        customOrderIds: replayCustomOrderIds,
        reversedEventIds: replayReversedEventIds,
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    depots,
    lines,
    replayBaseTimeline,
    replayCustomOrderIds,
    replayMode,
    replayOrderMode,
    replayReversedEventIds,
    stations,
    substations,
  ]);

  const replayProjection = useMemo(() => {
    if (!replayMode || !replayTimeline) return null;
    return projectNetworkAtReplayStep(
      { stations, lines, depots, substations },
      replayTimeline,
      replayProgress,
      {
        showFutureGhost: replayShowFutureGhost,
        reversedEventIds:
          replayOrderMode === 'custom' ? replayReversedEventIds : undefined,
      }
    );
  }, [
    depots,
    lines,
    replayMode,
    replayOrderMode,
    replayProgress,
    replayReversedEventIds,
    replayShowFutureGhost,
    replayTimeline,
    stations,
    substations,
  ]);

  const handleChangeReplayOrderMode = useCallback(
    (nextMode: ReplayOrderMode) => {
      if (nextMode === 'custom' && replayBaseTimeline) {
        const baseIds = replayBaseTimeline.events.map((ev) => ev.id);
        setReplayCustomOrderIds((prev) => {
          const validPrev = prev.filter((id) => baseIds.includes(id));
          const missing = baseIds.filter((id) => !validPrev.includes(id));
          return [...validPrev, ...missing];
        });
      }
      setReplayOrderMode(nextMode);
      setReplayProgress(0);
      setReplayPlaying(true);
    },
    [replayBaseTimeline]
  );

  const handleMoveCustomReplayItem = useCallback(
    (eventId: string, delta: -1 | 1) => {
      if (!replayTimeline) return;
      const ordered = replayTimeline.events.map((ev) => ev.id);
      const idx = ordered.indexOf(eventId);
      const targetIdx = idx + delta;
      if (idx < 0 || targetIdx < 0 || targetIdx >= ordered.length) return;
      const next = [...ordered];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      setReplayCustomOrderIds(next);
    },
    [replayTimeline]
  );

  const handleToggleReverseReplayEvent = useCallback((eventId: string) => {
    setReplayReversedEventIds((prev) =>
      prev.includes(eventId)
        ? prev.filter((id) => id !== eventId)
        : [...prev, eventId]
    );
  }, []);

  const handleResetCustomReplayOrder = useCallback(() => {
    if (replayBaseTimeline) {
      setReplayCustomOrderIds(replayBaseTimeline.events.map((ev) => ev.id));
    } else {
      setReplayCustomOrderIds([]);
    }
    setReplayReversedEventIds([]);
    setReplayProgress(0);
  }, [replayBaseTimeline]);

  useEffect(() => {
    if (!replayMode || !replayPlaying || !replayTimeline) return;
    const totalSteps = replayTimeline.totalSteps;
    if (totalSteps === 0) {
      setReplayPlaying(false);
      return;
    }
    let lastMs = performance.now();
    let rafId = 0;
    const tick = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      // 1x 約 1.5s 一節點，4x / 12x / 24x 逐級加速
      const stepDelta = dtSec * replaySpeed * 0.65;
      setReplayProgress((prev) => {
        const next = prev + stepDelta;
        if (next >= totalSteps) {
          setReplayPlaying(false);
          return totalSteps;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [replayMode, replayPlaying, replaySpeed, replayTimeline]);

  const handleToggleReplayMode = useCallback(() => {
    if (replayMode) {
      setReplayMode(false);
      setReplayPlaying(false);
      return;
    }
    const checkTimeline = buildTimelineEvents(
      stations,
      lines,
      depots,
      substations,
      displayTotalMinute
    );
    if (checkTimeline.totalSteps === 0) {
      setStatusToast('目前尚無可回放的車站或線路，請先建造路網後再開啟回放');
      return;
    }
    setFollowingTrainId(null);
    selectTarget(null);
    setToolMode('select');
    setReplayShowTrains(false);
    setReplayProgress(0);
    setReplayPlaying(true);
    setReplayMode(true);
    if (checkTimeline.hasSyntheticStamps) {
      setStatusToast('已依現有路網順序補齊預設時間軸並開始回放');
    }
  }, [depots, displayTotalMinute, lines, replayMode, selectTarget, stations, substations]);

  const trackedPassengerState = useMemo(() => {
    if (!trackedPassenger) return null;
    if (!stations[trackedPassenger.originId] || !stations[trackedPassenger.destinationId]) {
      return null;
    }
    return evaluateTrackedPassengerLiveState(
      trackedPassenger,
      displayTotalMinute,
      stations,
      lines
    );
  }, [displayTotalMinute, lines, stations, trackedPassenger]);

  const liveTrainTelemetry = useMemo(() => {
    if (selection?.kind !== 'train') return null;
    return computeLiveTrainTelemetry({
      trainId: selection.trainId,
      lines,
      stations,
      odEvaluation,
      simMinutes: displayMinute,
      realism,
      depots,
      activeFaults,
    });
  }, [
    activeFaults,
    depots,
    displayMinute,
    lines,
    odEvaluation,
    realism,
    selection,
    stations,
  ]);

  const followingTrainTelemetry = useMemo(() => {
    if (!followingTrainId) return null;
    if (liveTrainTelemetry?.trainId === followingTrainId) {
      return liveTrainTelemetry;
    }
    return computeLiveTrainTelemetry({
      trainId: followingTrainId,
      lines,
      stations,
      odEvaluation,
      simMinutes: displayMinute,
      realism,
      depots,
      activeFaults,
    });
  }, [
    activeFaults,
    depots,
    displayMinute,
    followingTrainId,
    lines,
    liveTrainTelemetry,
    odEvaluation,
    realism,
    stations,
  ]);

  const handleToggleFollowTrain = useCallback((trainId: string) => {
    setFollowingTrainId((prev) => (prev === trainId ? null : trainId));
  }, []);

  const handleToggleFollowBearing = useCallback(() => {
    setFollowBearingEnabled((prev) => !prev);
  }, []);

  const handleCancelFollowTrain = useCallback((reason: 'manual' | 'missing') => {
    setFollowingTrainId((prev) => {
      if (!prev) return null;
      if (reason === 'missing') {
        setStatusToast('被跟隨的列車已離線或返回車輛段，已自動結束跟隨視角');
      }
      return null;
    });
  }, []);

  useEffect(() => {
    if (followingTrainId && !followingTrainTelemetry) {
      setFollowingTrainId(null);
      setStatusToast('被跟隨的列車已離線或返回車輛段，已自動結束跟隨視角');
    }
  }, [followingTrainId, followingTrainTelemetry]);

  const followTrainBadgeLabel = useMemo(() => {
    if (!followingTrainTelemetry) return '';
    const match = /-t(\d+)$/.exec(followingTrainTelemetry.trainId);
    const num = match ? String(Number(match[1]) + 1).padStart(2, '0') : '01';
    return `${num} 號車`;
  }, [followingTrainTelemetry]);

  const handleTrackRandomPassenger = (
    originStationId: string,
    preferredDestId?: string
  ) => {
    const plan = sampleTrackedPassengerPlan({
      originId: originStationId,
      preferredDestId,
      lines,
      stations,
      odEvaluation,
      stationWaiting: effectiveStationWaiting,
      currentSimTotalMinute: displayTotalMinute,
      periodLabel: timePeriod.periodLabel,
      activeFaults,
    });
    if (!plan) {
      setStatusToast('当前站点暂无可通达的运营目的地客流，请先连通更多运营区间');
      return;
    }
    setTrackedPassenger(plan);
  };

  const handleSelectTrackedPassengerPlan = (plan: TrackedPassengerPlan) => {
    setTrackedPassenger({
      ...plan,
      spawnTotalMinute: displayTotalMinute,
    });
  };

  const handleSelectCity = (targetCity: CityPresetId) => {
    switchCityPreset(targetCity);
    resetClock();
    flyToCity(targetCity, false);
  };

  const handleStartSession = (opts: {
    cityPreset: CityPresetId;
    customCity?: CustomCityLocation | null;
    economyMode: EconomyMode;
    realism: RealismConfig;
    blankCanvas?: boolean;
  }) => {
    startNewSession(opts);
    resetClock();
    if (opts.customCity) {
      flyToLocation(opts.customCity.center, 12, false);
    } else {
      flyToCity(opts.cityPreset, false);
    }
    setStartScreenOpen(false);
  };

  const handleResetStarter = () => {
    resetToStarter();
    resetClock();
    flyToCity(cityPreset, false);
  };

  const handleClearNetwork = () => {
    clearNetwork();
    resetClock();
  };

  const handleEraseSegment = (
    lineId: string,
    sectionIndex: number,
    segmentIndex: number
  ) => {
    const didSplit = eraseSegment(lineId, sectionIndex, segmentIndex);
    if (didSplit) {
      setStatusToast('已将该区段拆分为两段独立区段继续运营');
    }
    return didSplit;
  };

  const handleFocusGeoPoint = (pt: GeoPoint) => {
    panToLocation(pt);
  };

  const handleFocusEventStation = (stationId: string) => {
    const st = stations[stationId];
    if (!st) return;
    panToLocation(st.position);
    selectTarget({ kind: 'station', stationId });
  };

  const handleFocusFaultSegment = (fault: SegmentFault) => {
    const stA = stations[fault.fromId];
    const stB = stations[fault.toId];
    if (stA && stB) {
      panToLocation({
        lat: (stA.position.lat + stB.position.lat) / 2,
        lng: (stA.position.lng + stB.position.lng) / 2,
      });
    }
    const line = lines.find((l) => l.id === fault.lineId);
    if (!line) return;
    const sections = getLineSections(line);
    for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
      const sec = sections[sIdx];
      for (let i = 0; i < sec.length - 1; i += 1) {
        if (
          (sec[i] === fault.fromId && sec[i + 1] === fault.toId) ||
          (sec[i] === fault.toId && sec[i + 1] === fault.fromId)
        ) {
          selectTarget({
            kind: 'segment',
            lineId: fault.lineId,
            fromId: sec[i],
            toId: sec[i + 1],
            sectionIndex: sIdx,
            segmentIndex: i,
          });
          return;
        }
      }
    }
  };

  const handleLoadSlot = (slotId: string) => {
    const snap = loadSaveSlot(slotId);
    if (snap) {
      resetClock();
      if (snap.customCity) {
        flyToLocation(snap.customCity.center, 12, false);
      } else {
        flyToCity(snap.cityPreset, false);
      }
      setStartScreenOpen(false);
      setStatusToast('已读取本地存档并恢复路网进度');
    }
  };

  const handleImportJson = (rawText: string) => {
    const res = importBlueprintJson(rawText);
    if (res.ok && res.snapshot) {
      resetClock();
      if (res.snapshot.customCity) {
        flyToLocation(res.snapshot.customCity.center, 12, false);
      } else {
        flyToCity(res.snapshot.cityPreset, false);
      }
      setStartScreenOpen(false);
      setStatusToast('已成功导入共享 JSON 蓝图');
    }
    return { ok: res.ok, error: res.error };
  };

  const handleExportScreenshot = async () => {
    const map = mapRef.current;
    if (!map || screenshotMode) return;

    setFinanceModalOpen(false);
    setGradeModalOpen(false);
    setAchievementsModalOpen(false);
    setAnnualReportModalOpen(false);
    setSaveShareModalOpen(false);
    setFeedbackModalOpen(false);
    setScreenshotMode(true);

    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      const basemapMeta =
        BASEMAP_SOURCES.find((b) => b.id === basemapId) ?? BASEMAP_SOURCES[0];
      const result = await exportCleanBlueprintPng({
        map,
        cityPreset,
        customCity,
        basemapMeta,
        lines,
        stations,
        depots,
        layerVisibility,
        getVectorCanvas: vectorCanvasGetterRef.current ?? undefined,
      });

      await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
      setStatusToast(`已导出高清蓝图截图：${result.fileName}`);
    } catch {
      setStatusToast('蓝图截图导出失败，请稍后重试');
    } finally {
      setScreenshotMode(false);
    }
  };

  const handleChangeEconomyMode = useCallback(
    (target: EconomyMode) => {
      if (target === economyMode) return;
      const changed = setEconomyMode(target);
      if (changed) {
        setStatusToast('已永久切换至沙盒模式（无法改回其他模式）');
      } else {
        setStatusToast(
          economyMode === 'sandbox'
            ? '沙盒模式已永久锁定，无法改回其他模式'
            : '当前模式已锁定，仅可单向切换为沙盒模式'
        );
      }
    },
    [economyMode, setEconomyMode]
  );

  const liveCashflow = useMemo(
    () =>
      computeInstantNetRateWanPerDay(
        dailyFinance,
        displayMinute,
        realism.peakTideFlow,
        simDay
      ),
    [dailyFinance, displayMinute, realism.peakTideFlow, simDay]
  );

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-white text-slate-900">
      {!screenshotMode && (
        <TopToolbar
          cityPreset={cityPreset}
          customCity={customCity}
          onSelectCity={handleSelectCity}
          onOpenStartScreen={() => setStartScreenOpen(true)}
          basemapId={basemapId}
          onSelectBasemap={setBasemapId}
          lines={lines}
          activeLineId={activeLineId}
          stationCount={Object.keys(stations).length}
          onSelectActiveLine={(lineId) => setActiveLineId(lineId || null)}
          onAddLine={addLine}
          layerVisibility={layerVisibility}
          onToggleLayer={toggleLayerVisibility}
          snapToGrid={snapToGrid}
          onToggleSnapToGrid={() => setSnapToGrid((v) => !v)}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onResetView={() =>
            customCity
              ? flyToLocation(customCity.center, 12, false)
              : flyToCity(cityPreset, false)
          }
          onResetStarter={handleResetStarter}
          onClearNetwork={handleClearNetwork}
          simSpeed={simSpeed}
          onSelectSimSpeed={setSimSpeed}
          simDay={simDay}
          timePeriod={timePeriod}
          onSkipNightMaintenance={skipNightMaintenance}
          economyMode={economyMode}
          onChangeEconomyMode={handleChangeEconomyMode}
          fundsYi={fundsYi}
          dailyNetWan={dailyFinance.dailyNetWan}
          liveNetWanPerDay={liveCashflow.netWanPerDay}
          liveWaveTag={liveCashflow.wave.tag}
          insolvencyRisk={dailyFinance.insolvencyRisk}
          runwayDays={dailyFinance.runwayDays}
          totalDailyRidership={odEvaluation.totalDailyRidership}
          operationGrade={operationGradeReport.grade}
          operationGradeScore={operationGradeReport.overallScore}
          unlockedBadgeCount={unlockedAchievements.length}
          totalBadgeCount={ACHIEVEMENT_SPECS.length}
          onOpenFinanceModal={() => setFinanceModalOpen(true)}
          onOpenGradeModal={() => setGradeModalOpen(true)}
          onOpenAchievementsModal={() => setAchievementsModalOpen(true)}
          onOpenAnnualReportModal={() => setAnnualReportModalOpen(true)}
          onOpenSaveShareModal={() => setSaveShareModalOpen(true)}
          onOpenFeedbackModal={() => setFeedbackModalOpen(true)}
          onOpenSettingsModal={() => setSettingsModalOpen(true)}
          onOpenAdminModal={() => setAdminModalOpen(true)}
          adminModeActive={Boolean(adminSession)}
          onExportScreenshot={() => void handleExportScreenshot()}
          isExportingScreenshot={screenshotMode}
          isReplayMode={replayMode}
          onToggleReplayMode={handleToggleReplayMode}
          missionSummaryContent={
            <CityMissionSummaryContent
              stage={gameplayState.stage}
              simDay={simDay}
              operationScore={gameplayState.operationScore}
              cityReputation={gameplayState.cityReputation ?? 78}
              economyMode={economyMode}
              missionEvaluations={missionEvaluations}
              claimedMissionIds={claimedMissionIds}
              todayHealthStatus={todayHealthStatus}
              onFocusGeoPoint={handleFocusGeoPoint}
            />
          }
        >
          <CityMissionBar
            timePeriod={timePeriod}
            economyMode={economyMode}
            activeEvent={gameplayState.activeEvent}
            activeFaults={activeFaults}
            avgSegmentWear={avgSegmentWear}
            nightMaintenanceCostYi={nightMaintenanceCostYi}
            lines={lines}
            stations={stations}
            odEvaluation={odEvaluation}
            displayTotalMinute={displayTotalMinute}
            effectiveStationWaiting={effectiveStationWaiting}
            onFocusEventStation={handleFocusEventStation}
            onFocusFaultSegment={handleFocusFaultSegment}
            onRepairFault={repairSegmentFault}
            onDispatchShortTurnBypass={dispatchShortTurnBypass}
            onBoostParallelLine={boostParallelLine}
            onExecuteNightMaintenance={executeNightMaintenance}
            onSkipNightMaintenance={skipNightMaintenance}
          />
        </TopToolbar>
      )}

      {!screenshotMode && followingTrainTelemetry && (
        <div
          role="status"
          aria-live="polite"
          className="mf-glass mf-fade-up fixed top-16 left-1/2 z-[940] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full py-1 pl-3 pr-1.5 text-xs text-slate-800"
        >
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-full animate-pulse"
            style={{ backgroundColor: followingTrainTelemetry.lineColor }}
          />
          <span className="truncate whitespace-nowrap font-medium">
            正在跟隨：{followingTrainTelemetry.lineName} {followTrainBadgeLabel}{' '}
            <span className="text-slate-400">·</span> 下一站{' '}
            <strong className="font-semibold text-slate-900">
              {followingTrainTelemetry.nextStationName}
            </strong>
          </span>
          <button
            type="button"
            onClick={handleToggleFollowBearing}
            title={
              cameraDimension === '2.5d'
                ? '切換正北固定 / 鏡頭隨車頭方向旋轉'
                : '切換旋轉偏好（2.5D 視角下即時生效）'
            }
            className={`inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
              followBearingEnabled
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                : 'border-slate-200 bg-white/80 text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Navigation
              className={`h-3 w-3 shrink-0 transition-transform ${
                followBearingEnabled ? 'rotate-45 text-indigo-600' : 'text-slate-500'
              }`}
            />
            {followBearingEnabled ? '車頭旋轉' : '正北'}
          </button>
          <button
            type="button"
            onClick={() => setFollowingTrainId(null)}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-slate-900 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            <Crosshair className="h-3 w-3 shrink-0" />
            結束跟隨
          </button>
        </div>
      )}

      {!screenshotMode && budgetAlert && (
        <div
          role="alert"
          className={`mf-glass fixed left-1/2 z-[950] flex max-w-lg -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs text-rose-800 ${
            followingTrainTelemetry ? 'top-[108px]' : 'top-16'
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
          <span className="truncate">{budgetAlert}</span>
          <button
            type="button"
            onClick={dismissBudgetAlert}
            aria-label="关闭资金提示"
            className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-rose-500 hover:bg-rose-50 cursor-pointer shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {!screenshotMode && gameplayNotice && !budgetAlert && (
        <div
          role="status"
          className={`mf-glass fixed left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs ${
            followingTrainTelemetry ? 'top-[108px]' : 'top-16'
          } ${
            gameplayNotice.tone === 'success'
              ? 'text-emerald-800'
              : gameplayNotice.tone === 'danger'
              ? 'text-rose-800'
              : 'text-amber-900'
          }`}
        >
          {gameplayNotice.tone === 'success' ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle
              className={`h-3.5 w-3.5 shrink-0 ${
                gameplayNotice.tone === 'danger'
                  ? 'text-rose-600'
                  : 'text-amber-600'
              }`}
            />
          )}
          <span className="truncate">{gameplayNotice.text}</span>
          <button
            type="button"
            onClick={dismissGameplayNotice}
            aria-label="关闭委托与事件提示"
            className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {!screenshotMode && statusToast && !budgetAlert && !gameplayNotice && (
        <div
          role="status"
          className={`mf-glass fixed left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs text-emerald-800 ${
            followingTrainTelemetry ? 'top-[108px]' : 'top-16'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">{statusToast}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            aria-label="关闭提示"
            className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-emerald-500 hover:bg-emerald-50 cursor-pointer shrink-0"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      <main className={`h-full w-full ${startScreenOpen ? 'mf-ambient-map' : ''}`}>
        <LeafletBlueprintMap
          cityPreset={cityPreset}
          customCity={customCity}
          realism={realism}
          basemapId={basemapId}
          onChangeBasemap={setBasemapId}
          themeId={themeId}
          initialCenter={viewport.center}
          initialZoom={viewport.zoom}
          zoomLevel={viewport.zoom}
          cameraDimension={cameraDimension}
          trackRenderMode={trackRenderMode}
          reset25dCameraSignal={reset25dCameraSignal}
          onAttachMap={attachMap}
          onAttachVectorMap={attachVectorMap}
          onAttachVectorCanvas={attachVectorCanvas}
          onSyncFromMap={syncFromMap}
          stations={replayProjection ? replayProjection.stations : stations}
          depots={replayProjection ? replayProjection.depots : depots}
          substations={
            replayProjection ? replayProjection.substations : substations
          }
          powerGridReport={powerGridReport}
          lines={replayProjection ? replayProjection.lines : lines}
          activeLineId={replayMode ? null : activeLineId}
          toolMode={replayMode ? 'select' : toolMode}
          depotBuildTier={depotBuildTier}
          substationBuildTier={substationBuildTier}
          brushBuildStatus={brushBuildStatus}
          brushAlignment={brushAlignment}
          instantBuild={!isBudgetConstrainedMode(economyMode) && instantBuild}
          displayTotalMinute={displayTotalMinute}
          selection={replayMode ? null : selection}
          onSelect={replayMode ? () => {} : selectTarget}
          onAddOrInsertStation={addOrInsertStation}
          onPlaceStandaloneStation={placeStandaloneStation}
          onPlaceDepot={placeDepot}
          onMoveDepot={moveDepot}
          onDeleteDepot={deleteDepot}
          onConnectDepotToStation={connectDepotToStation}
          onPlaceSubstation={placeSubstation}
          onMoveSubstation={moveSubstation}
          onDeleteSubstation={deleteSubstation}
          onConnectStations={connectStationsOnLine}
          onEraseSegment={handleEraseSegment}
          onToolFeedback={setStatusToast}
          onMoveStation={moveStation}
          onDeleteStation={deleteStation}
          onUpdateSegmentMeta={updateSegmentMeta}
          layerVisibility={layerVisibility}
          mapViewMode={mapViewMode}
          odEvaluation={odEvaluation}
          simSpeed={replayMode ? (replayShowTrains ? Math.max(1, simSpeed) as 1 | 2 | 4 : 0) : simSpeed}
          simMinutesRef={simMinutesRef}
          stationWaiting={effectiveStationWaiting}
          activeFaults={replayMode ? [] : activeFaults}
          trackedPassenger={replayMode ? null : trackedPassenger}
          trackedPassengerState={replayMode ? null : trackedPassengerState}
          followingTrainId={replayMode ? null : followingTrainId}
          followBearingEnabled={followBearingEnabled}
          onCancelFollowTrain={handleCancelFollowTrain}
          replayOverlay={replayProjection?.overlay ?? null}
          hideTrains={replayMode && !replayShowTrains}
          hideUiForScreenshot={screenshotMode}
        />
      </main>

      {!screenshotMode && replayMode && replayTimeline && replayProjection && (
        <BuildReplayBar
          timeline={replayTimeline}
          progress={replayProgress}
          isPlaying={replayPlaying}
          speed={replaySpeed}
          showFutureGhost={replayShowFutureGhost}
          showTrains={replayShowTrains}
          orderMode={replayOrderMode}
          reversedEventIds={replayReversedEventIds}
          currentEvent={replayProjection.currentEvent}
          displayTotalMinute={replayProjection.displayTotalMinute}
          completedStepCount={replayProjection.completedStepCount}
          onTogglePlay={() => setReplayPlaying((p) => !p)}
          onScrub={(val) => {
            setReplayPlaying(false);
            setReplayProgress(val);
          }}
          onChangeSpeed={setReplaySpeed}
          onToggleFutureGhost={() => setReplayShowFutureGhost((v) => !v)}
          onToggleShowTrains={() => setReplayShowTrains((v) => !v)}
          onChangeOrderMode={handleChangeReplayOrderMode}
          onMoveCustomItem={handleMoveCustomReplayItem}
          onToggleReverseEvent={handleToggleReverseReplayEvent}
          onResetCustomOrder={handleResetCustomReplayOrder}
          onRestart={() => {
            setReplayProgress(0);
            setReplayPlaying(true);
          }}
          onExit={() => {
            setReplayMode(false);
            setReplayPlaying(false);
          }}
        />
      )}

      {!screenshotMode && !replayMode && (
        <PlanningToolDock
          toolMode={toolMode}
          onChangeToolMode={setToolMode}
          mapViewMode={mapViewMode}
          onChangeMapViewMode={setMapViewMode}
          lines={lines}
          activeLineId={activeLineId}
          onSelectActiveLine={(lineId) => setActiveLineId(lineId || null)}
          onAddLine={addLine}
          onSelectLineStandard={setLineStandard}
          depotBuildTier={depotBuildTier}
          onChangeDepotBuildTier={setDepotBuildTier}
          substationBuildTier={substationBuildTier}
          onChangeSubstationBuildTier={setSubstationBuildTier}
          brushBuildStatus={brushBuildStatus}
          onChangeBrushBuildStatus={setBrushBuildStatus}
          brushAlignment={brushAlignment}
          onChangeBrushAlignment={setBrushAlignment}
          economyMode={economyMode}
          instantBuild={!isBudgetConstrainedMode(economyMode) && instantBuild}
          onToggleInstantBuild={handleToggleInstantBuild}
          cameraDimension={cameraDimension}
          onChangeCameraDimension={setCameraDimension}
          trackRenderMode={trackRenderMode}
          onChangeTrackRenderMode={setTrackRenderMode}
          onReset25dCamera={() => setReset25dCameraSignal((n) => n + 1)}
        />
      )}

      {!screenshotMode && !replayMode && (
        <FloatingInspector
          cityPreset={cityPreset}
          customCity={customCity}
          economyMode={economyMode}
          realism={realism}
          selection={selection}
          collapsed={inspectorCollapsed}
          onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
          onClose={() => selectTarget(null)}
          onSelectTarget={selectTarget}
          stations={stations}
          depots={depots}
          substations={substations}
          powerGridReport={powerGridReport}
          lines={lines}
          odEvaluation={odEvaluation}
          stationWaiting={effectiveStationWaiting}
          timePeriod={timePeriod}
          displayTotalMinute={displayTotalMinute}
          trackedPassenger={trackedPassenger}
          trackedPassengerState={trackedPassengerState}
          onTrackRandomPassenger={handleTrackRandomPassenger}
          onSelectTrackedPassengerPlan={handleSelectTrackedPassengerPlan}
          onClearTrackedPassenger={() => setTrackedPassenger(null)}
          liveTrainTelemetry={liveTrainTelemetry}
          cameraDimension={cameraDimension}
          followingTrainId={followingTrainId}
          followBearingEnabled={followBearingEnabled}
          onToggleFollowTrain={handleToggleFollowTrain}
          onToggleFollowBearing={handleToggleFollowBearing}
          segmentWear={segmentWear}
          activeFaults={activeFaults}
          onRepairFault={repairSegmentFault}
          onDispatchShortTurnBypass={dispatchShortTurnBypass}
          onBoostParallelLine={boostParallelLine}
          onUpdateStation={updateStation}
          onToggleStationPsd={toggleStationPsd}
          onOpenInteriorEditor={(stationId) =>
            setEditingInteriorStationId(stationId)
          }
          onUpgradeStationTurnback={upgradeStationTurnback}
          onUpgradeStationTransferType={upgradeStationTransferType}
          onToggleThroughService={toggleStationThroughService}
          onUpgradeLineStationsPlatformLength={
            upgradeLineStationsPlatformLength
          }
          onRegenerateCandidates={regenerateStationCandidates}
          onEnsureCandidates={ensureStationCandidates}
          onDeleteStation={deleteStation}
          onUpdateLine={updateLine}
          onSetLineStandard={setLineStandard}
          onUpgradeLineSignaling={upgradeLineSignaling}
          onDeleteLine={deleteLine}
          onUpdateSegmentMeta={updateSegmentMeta}
          onSetSectionStatus={setSectionOperationStatus}
          onCreateOpeningPhase={(lineId, sectionIndex, startId, endId, name) => {
            const res = createOpeningPhase(
              lineId,
              sectionIndex,
              startId,
              endId,
              name
            );
            if (res.ok) {
              setStatusToast(
                '已划定分段开通区间：整段全部完工后方可手动确认开通'
              );
            } else if (res.reason) {
              setStatusToast(res.reason);
            }
            return res;
          }}
          onOpenOpeningPhase={(lineId, phaseId) => {
            const res = openOpeningPhase(lineId, phaseId);
            if (res.ok) {
              setStatusToast('已手动确认开通整段区间，列车与客流已正式接入');
            } else if (res.reason) {
              setStatusToast(res.reason);
            }
            return res;
          }}
          onDeleteOpeningPhase={(lineId, phaseId) => {
            deleteOpeningPhase(lineId, phaseId);
            setStatusToast('已移除分段开通区间定义（未开通轨道仍保持待开通状态）');
          }}
          onEraseSegment={handleEraseSegment}
          onInsertStationAt={addOrInsertStation}
          onUpdateDepot={updateDepot}
          onConnectDepotToStation={connectDepotToStation}
          onDisconnectDepot={disconnectDepot}
          onDeleteDepot={deleteDepot}
          onUpdateSubstation={updateSubstation}
          onToggleSubstationLine={toggleSubstationLine}
          onDeleteSubstation={deleteSubstation}
          onUpdateRealism={(patch) =>
            setRealism((prev) => ({ ...prev, ...patch }))
          }
        />
      )}

      {!screenshotMode && (
        <FinanceModal
          open={financeModalOpen}
          onClose={() => setFinanceModalOpen(false)}
          economyMode={economyMode}
          onChangeEconomyMode={handleChangeEconomyMode}
          fundsYi={fundsYi}
          dailyFinance={dailyFinance}
          constructionLedger={constructionLedger}
        />
      )}

      {!screenshotMode && (
        <OperationGradeModal
          open={gradeModalOpen}
          onClose={() => setGradeModalOpen(false)}
          cityLabel={currentCityLabel}
          gradeReport={operationGradeReport}
          cityReputation={gameplayState.cityReputation ?? 78}
          operationScore={gameplayState.operationScore}
          odEvaluation={odEvaluation}
          dailyFinance={dailyFinance}
          stations={stations}
          lines={lines}
          completedMissionsCount={gameplayState.completedCount}
          totalBonusEarnedYi={gameplayState.totalBonusEarnedYi}
          onFocusStation={handleFocusEventStation}
        />
      )}

      {!screenshotMode && (
        <AchievementsModal
          open={achievementsModalOpen}
          onClose={() => setAchievementsModalOpen(false)}
          cityLabel={currentCityLabel}
          unlockedRecords={unlockedAchievements}
          noOverloadStreakDays={noOverloadStreakDays}
          cityReputation={gameplayState.cityReputation ?? 78}
        />
      )}

      {!screenshotMode && !startScreenOpen && (
        <AnnualReportModal
          open={annualReportModalOpen || Boolean(pendingAnnualReport)}
          onClose={() => {
            setAnnualReportModalOpen(false);
            dismissAnnualReport();
          }}
          pendingReport={pendingAnnualReport}
          currentYearSummary={currentYearSummary}
          completedReports={completedAnnualReports}
        />
      )}

      {!screenshotMode && (
        <SaveShareModal
          open={saveShareModalOpen}
          onClose={() => setSaveShareModalOpen(false)}
          lastAutoSavedAt={lastAutoSavedAt}
          saveSlots={saveSlots}
          onCreateSlot={(name) => {
            createSaveSlot(name);
          }}
          onOverwriteSlot={overwriteSaveSlot}
          onLoadSlot={handleLoadSlot}
          onDeleteSlot={deleteSaveSlot}
          exportSnapshot={exportBlueprintSnapshot}
          onImportJson={handleImportJson}
        />
      )}

      {!screenshotMode && (
        <StartScreen
          open={startScreenOpen}
          onClose={() => setStartScreenOpen(false)}
          currentCityPreset={cityPreset}
          currentCustomCity={customCity}
          currentEconomyMode={economyMode}
          currentRealism={realism}
          existingLineCount={lines.length}
          existingStationCount={Object.keys(stations).length}
          onPreviewLocation={(center) => flyToLocation(center, 12, false)}
          onStartSession={handleStartSession}
          onOpenSaveShareModal={() => setSaveShareModalOpen(true)}
          onOpenFeedbackModal={() => setFeedbackModalOpen(true)}
          onOpenSettingsModal={() => setSettingsModalOpen(true)}
          onSecretTriggerAdmin={() => setAdminModalOpen(true)}
        />
      )}

      {!screenshotMode && (
        <SettingsModal
          open={settingsModalOpen}
          onClose={() => setSettingsModalOpen(false)}
          themeId={themeId}
          onSelectTheme={setThemeId}
          basemapId={basemapId}
          onSelectBasemap={setBasemapId}
          reducedMotion={reducedMotion}
          onToggleReducedMotion={() => setReducedMotion((v) => !v)}
          snapToGrid={snapToGrid}
          onToggleSnapToGrid={() => setSnapToGrid((v) => !v)}
          layerVisibility={layerVisibility}
          onToggleLayer={toggleLayerVisibility}
          adminModeActive={Boolean(adminSession)}
          onOpenAdminModal={() => setAdminModalOpen(true)}
        />
      )}

      {!screenshotMode && (
        <FeedbackModal
          open={feedbackModalOpen}
          onClose={() => setFeedbackModalOpen(false)}
          cityLabel={currentCityLabel}
          exportSnapshot={exportBlueprintSnapshot}
          onImportJson={handleImportJson}
        />
      )}

      {!screenshotMode && (
        <AdminModeModal
          open={adminModalOpen}
          onClose={() => setAdminModalOpen(false)}
          session={adminSession}
          onSessionChange={(next) => {
            if (!next && simSpeed > 4) setSimSpeed(4);
            setAdminSession(next);
          }}
          economyMode={economyMode}
          fundsYi={fundsYi}
          onGrantFundsYi={grantFundsYi}
          onSetFundsYi={adminSetFundsYi}
          onCompleteAllConstruction={completeAllActiveConstruction}
          onMaxOutAllLines={adminMaxOutAllLines}
          onMaxOutAllStations={adminMaxOutAllStations}
          activeFaults={activeFaults}
          onRepairFault={repairSegmentFault}
          simSpeed={simSpeed}
          onSelectSimSpeed={setSimSpeed}
          simDay={simDay}
          simClockLabel={timePeriod.hhmm}
          onAdvanceMinutes={advanceMinutes}
          onJumpToMinuteOfDay={jumpToMinuteOfDay}
          onNotify={setStatusToast}
        />
      )}

      {!screenshotMode &&
        editingInteriorStationId &&
        stations[editingInteriorStationId] && (
          <StationInteriorEditorModal
            station={stations[editingInteriorStationId]}
            servingLines={lines.filter((ln) =>
              getLineUniqueStationIds(ln).includes(editingInteriorStationId)
            )}
            fundsYi={fundsYi}
            economyMode={economyMode}
            onClose={() => setEditingInteriorStationId(null)}
            onApply={(stationId, patch, metrics, netCostDeltaYi) => {
              if (isBudgetConstrainedMode(economyMode) && netCostDeltaYi > 0.005) {
                const paid = spendOperationFundsYi(
                  netCostDeltaYi,
                  `站內 3D 改擴建（${stations[stationId]?.name ?? ''}）`
                );
                if (!paid) return false;
              }
              updateStation(stationId, patch, { skipConstructionCharge: true });
              setStatusToast(
                `已套用「${stations[stationId]?.name ?? ''}」3D 設計（${metrics.detectedLayoutLabel} · 容量 ${metrics.capacityBonusFactor.toFixed(2)}×${
                  isBudgetConstrainedMode(economyMode) && netCostDeltaYi > 0.005
                    ? ` · 扣款 ¥${(
                        economyMode === 'extreme' ? netCostDeltaYi * 1.35 : netCostDeltaYi
                      ).toFixed(2)} 億`
                    : ''
                }）`
              );
              return true;
            }}
          />
        )}

    </div>
  );
}
