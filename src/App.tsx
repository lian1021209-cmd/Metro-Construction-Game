import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { AchievementsModal } from './components/AchievementsModal';
import { AnnualReportModal } from './components/AnnualReportModal';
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
import { StartScreen } from './components/StartScreen';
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
  TrackedPassengerPlan,
} from './types/metro';
import { ACHIEVEMENT_SPECS } from './utils/achievementsAndReports';
import { exportCleanBlueprintPng } from './utils/exportBlueprintPng';
import { getLineSections } from './utils/lineSections';
import { evaluateOperationGrade } from './utils/operationGrade';
import {
  computeLiveTrainTelemetry,
  evaluateTrackedPassengerLiveState,
  sampleTrackedPassengerPlan,
} from './utils/passengerTracking';
import { computeStationWaitingMetrics } from './utils/trainSimulation';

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
    moveStation,
    updateStation,
    upgradeLineStationsPlatformLength,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    grantFundsYi,
    spendOperationFundsYi,
    runtimeFaults,
    syncRuntimeFaults,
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
  } = useSimClock(realism.peakTideFlow);

  const [startScreenOpen, setStartScreenOpen] = useState(true);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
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
  const [reset25dCameraSignal, setReset25dCameraSignal] = useState(0);
  const [trackedPassenger, setTrackedPassenger] =
    useState<TrackedPassengerPlan | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  useEffect(() => {
    setActiveCameraDimension(cameraDimension);
  }, [cameraDimension, setActiveCameraDimension]);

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
      setStatusToast(`${summary} 工程竣工验收并正式通车`);
    }
  }, [advanceSegmentConstruction, displayTotalMinute]);

  const handleToggleInstantBuild = () => {
    if (economyMode === 'business') return;
    const next = !instantBuild;
    setInstantBuild(next);
    if (next) {
      const promoted = completeAllActiveConstruction();
      setStatusToast(
        promoted > 0
          ? `已开启「瞬间完工」，并同步验收开通 ${promoted} 个在建区间`
          : '已开启「瞬间完工」模式：新绘区间将即刻通车'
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
      } else if (e.key === 'Escape') {
        setToolMode((curr) => {
          if (curr !== 'select') return 'select';
          selectTarget(null);
          return curr;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectTarget]);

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
  }, [networkEpoch]);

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
          onChangeEconomyMode={setEconomyMode}
          fundsYi={fundsYi}
          dailyNetWan={dailyFinance.dailyNetWan}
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
          onExportScreenshot={() => void handleExportScreenshot()}
          isExportingScreenshot={screenshotMode}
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

      {!screenshotMode && budgetAlert && (
        <div
          role="alert"
          className="mf-glass fixed top-16 left-1/2 z-[950] flex max-w-lg -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs text-rose-800"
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
          className={`mf-glass fixed top-16 left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs ${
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
          className="mf-glass fixed top-16 left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs text-emerald-800"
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
          initialCenter={viewport.center}
          initialZoom={viewport.zoom}
          zoomLevel={viewport.zoom}
          cameraDimension={cameraDimension}
          reset25dCameraSignal={reset25dCameraSignal}
          onAttachMap={attachMap}
          onAttachVectorMap={attachVectorMap}
          onAttachVectorCanvas={attachVectorCanvas}
          onSyncFromMap={syncFromMap}
          stations={stations}
          depots={depots}
          substations={substations}
          powerGridReport={powerGridReport}
          lines={lines}
          activeLineId={activeLineId}
          toolMode={toolMode}
          depotBuildTier={depotBuildTier}
          substationBuildTier={substationBuildTier}
          brushBuildStatus={brushBuildStatus}
          brushAlignment={brushAlignment}
          instantBuild={economyMode !== 'business' && instantBuild}
          displayTotalMinute={displayTotalMinute}
          selection={selection}
          onSelect={selectTarget}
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
          simSpeed={simSpeed}
          simMinutesRef={simMinutesRef}
          stationWaiting={effectiveStationWaiting}
          activeFaults={activeFaults}
          trackedPassenger={trackedPassenger}
          trackedPassengerState={trackedPassengerState}
          hideUiForScreenshot={screenshotMode}
        />
      </main>

      {!screenshotMode && (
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
          instantBuild={economyMode !== 'business' && instantBuild}
          onToggleInstantBuild={handleToggleInstantBuild}
          cameraDimension={cameraDimension}
          onChangeCameraDimension={setCameraDimension}
          onReset25dCamera={() => setReset25dCameraSignal((n) => n + 1)}
        />
      )}

      {!screenshotMode && (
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
          segmentWear={segmentWear}
          activeFaults={activeFaults}
          onRepairFault={repairSegmentFault}
          onDispatchShortTurnBypass={dispatchShortTurnBypass}
          onBoostParallelLine={boostParallelLine}
          onUpdateStation={updateStation}
          onToggleStationPsd={toggleStationPsd}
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
          onChangeEconomyMode={setEconomyMode}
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

    </div>
  );
}
