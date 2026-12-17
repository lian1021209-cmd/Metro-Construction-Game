import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { CityMissionBar } from './components/CityMissionBar';
import { FeedbackModal } from './components/FeedbackModal';
import { FinanceModal } from './components/FinanceModal';
import { FloatingInspector } from './components/FloatingInspector';
import { LeafletBlueprintMap } from './components/LeafletBlueprintMap';
import { OnboardingGuide } from './components/OnboardingGuide';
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
  RealismConfig,
  SegmentOperationStatus,
} from './types/metro';
import { exportCleanBlueprintPng } from './utils/exportBlueprintPng';
import { evaluateOperationGrade } from './utils/operationGrade';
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
    lines,
    activeLineId,
    setActiveLineId,
    economyMode,
    setEconomyMode,
    realism,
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
    mapViewMode,
    setMapViewMode,
    layerVisibility,
    toggleLayerVisibility,
    odEvaluation,
    addLine,
    updateLine,
    setLineStandard,
    deleteLine,
    addOrInsertStation,
    placeStandaloneStation,
    placeDepot,
    moveDepot,
    updateDepot,
    connectDepotToStation,
    disconnectDepot,
    deleteDepot,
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
    networkEpoch,
    resetToStarter,
    clearNetwork,
  } = useMetroStore();

  const {
    viewport,
    mapRef,
    attachMap,
    vectorCanvasGetterRef,
    attachVectorCanvas,
    syncFromMap,
    zoomIn,
    zoomOut,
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
  } = useSimClock(realism.peakTideFlow);

  const [startScreenOpen, setStartScreenOpen] = useState(true);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [financeModalOpen, setFinanceModalOpen] = useState(false);
  const [gradeModalOpen, setGradeModalOpen] = useState(false);
  const [saveShareModalOpen, setSaveShareModalOpen] = useState(false);
  const [screenshotMode, setScreenshotMode] = useState(false);
  const [toolMode, setToolMode] = useState<EditorToolMode>('select');
  const [depotBuildTier, setDepotBuildTier] = useState<DepotTier>('depot');
  const [brushBuildStatus, setBrushBuildStatus] =
    useState<SegmentOperationStatus>('operational');
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try {
      return (
        window.localStorage.getItem('metroforge_onboarding_dismissed_v1') ===
        '1'
      );
    } catch {
      return false;
    }
  });

  const handleDismissOnboarding = () => {
    setOnboardingDismissed(true);
    try {
      window.localStorage.setItem('metroforge_onboarding_dismissed_v1', '1');
    } catch {
      // 静默忽略浏览器存储受限环境
    }
  };

  useEffect(() => {
    if (customCity) {
      flyToLocation(customCity.center, 12, false);
    }
    // 仅在首次挂载还原自定义城市草稿视角
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    accrueOperatingMinute(displayMinute, timePeriod.hhmm, simDay);
  }, [accrueOperatingMinute, displayMinute, simDay, timePeriod.hhmm]);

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
      else if (e.key === 'Escape') {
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

  const baseStationWaiting = useMemo(
    () =>
      computeStationWaitingMetrics(
        lines,
        stations,
        odEvaluation,
        displayMinute,
        realism,
        depots
      ),
    [depots, displayMinute, lines, odEvaluation, realism, stations]
  );

  const {
    gameplayState,
    claimedMissionIds,
    missionEvaluations,
    effectiveStationWaiting,
    gameplayNotice,
    dismissGameplayNotice,
    todayHealthStatus,
  } = useCityMissions({
    cityPreset,
    isCustomCity: Boolean(customCity),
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
    onGrantFundsYi: grantFundsYi,
  });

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
    mapRef.current?.panTo([pt.lat, pt.lng], { animate: true });
  };

  const handleFocusEventStation = (stationId: string) => {
    const st = stations[stationId];
    if (!st) return;
    mapRef.current?.panTo([st.position.lat, st.position.lng], { animate: true });
    selectTarget({ kind: 'station', stationId });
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

  const currentCityLabel = customCity
    ? customCity.name
    : CITY_PRESETS[cityPreset].name;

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
          mapViewMode={mapViewMode}
          onChangeMapViewMode={setMapViewMode}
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
          economyMode={economyMode}
          onChangeEconomyMode={setEconomyMode}
          fundsYi={fundsYi}
          dailyNetWan={dailyFinance.dailyNetWan}
          onOpenFinanceModal={() => setFinanceModalOpen(true)}
          onOpenSaveShareModal={() => setSaveShareModalOpen(true)}
          onOpenFeedbackModal={() => setFeedbackModalOpen(true)}
          onExportScreenshot={() => void handleExportScreenshot()}
          isExportingScreenshot={screenshotMode}
        >
          <CityMissionBar
            stage={gameplayState.stage}
            simDay={simDay}
            operationScore={gameplayState.operationScore}
            cityReputation={gameplayState.cityReputation ?? 78}
            operationGrade={operationGradeReport.grade}
            operationGradeScore={operationGradeReport.overallScore}
            onOpenGradeModal={() => setGradeModalOpen(true)}
            economyMode={economyMode}
            missionEvaluations={missionEvaluations}
            claimedMissionIds={claimedMissionIds}
            todayHealthStatus={todayHealthStatus}
            activeEvent={gameplayState.activeEvent}
            displayTotalMinute={displayTotalMinute}
            effectiveStationWaiting={effectiveStationWaiting}
            onFocusGeoPoint={handleFocusGeoPoint}
            onFocusEventStation={handleFocusEventStation}
          />
        </TopToolbar>
      )}

      {!screenshotMode && budgetAlert && (
        <div
          role="alert"
          className="fixed top-20 left-1/2 z-[950] flex max-w-lg -translate-x-1/2 items-center gap-2.5 rounded-lg border border-rose-200 bg-white/95 px-4 py-2.5 text-xs text-rose-800 shadow-lg backdrop-blur-md"
        >
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span className="leading-relaxed">{budgetAlert}</span>
          <button
            type="button"
            onClick={dismissBudgetAlert}
            aria-label="关闭资金提示"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-rose-500 hover:bg-rose-50 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!screenshotMode && gameplayNotice && !budgetAlert && (
        <div
          role="status"
          className={`fixed top-20 left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-lg border bg-white/95 px-4 py-2 text-xs shadow-lg backdrop-blur-md ${
            gameplayNotice.tone === 'success'
              ? 'border-emerald-200 text-emerald-800'
              : gameplayNotice.tone === 'danger'
              ? 'border-rose-200 text-rose-800'
              : 'border-amber-300 text-amber-900'
          }`}
        >
          {gameplayNotice.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${
                gameplayNotice.tone === 'danger'
                  ? 'text-rose-600'
                  : 'text-amber-600'
              }`}
            />
          )}
          <span className="leading-relaxed">{gameplayNotice.text}</span>
          <button
            type="button"
            onClick={dismissGameplayNotice}
            aria-label="关闭委托与事件提示"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!screenshotMode && statusToast && !budgetAlert && !gameplayNotice && (
        <div
          role="status"
          className="fixed top-20 left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-lg border border-emerald-200 bg-white/95 px-4 py-2 text-xs text-emerald-800 shadow-lg backdrop-blur-md"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span className="leading-relaxed">{statusToast}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            aria-label="关闭提示"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-emerald-500 hover:bg-emerald-50 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <main className="h-full w-full">
        <LeafletBlueprintMap
          cityPreset={cityPreset}
          customCity={customCity}
          realism={realism}
          basemapId={basemapId}
          onChangeBasemap={setBasemapId}
          initialCenter={viewport.center}
          initialZoom={viewport.zoom}
          zoomLevel={viewport.zoom}
          onAttachMap={attachMap}
          onAttachVectorCanvas={attachVectorCanvas}
          onSyncFromMap={syncFromMap}
          stations={stations}
          depots={depots}
          lines={lines}
          activeLineId={activeLineId}
          toolMode={toolMode}
          depotBuildTier={depotBuildTier}
          brushBuildStatus={brushBuildStatus}
          selection={selection}
          onSelect={selectTarget}
          onAddOrInsertStation={addOrInsertStation}
          onPlaceStandaloneStation={placeStandaloneStation}
          onPlaceDepot={placeDepot}
          onMoveDepot={moveDepot}
          onDeleteDepot={deleteDepot}
          onConnectDepotToStation={connectDepotToStation}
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
          hideUiForScreenshot={screenshotMode}
        />
      </main>

      {!screenshotMode && (
        <PlanningToolDock
          toolMode={toolMode}
          onChangeToolMode={setToolMode}
          lines={lines}
          activeLineId={activeLineId}
          onSelectActiveLine={(lineId) => setActiveLineId(lineId || null)}
          onAddLine={addLine}
          onSelectLineStandard={setLineStandard}
          depotBuildTier={depotBuildTier}
          onChangeDepotBuildTier={setDepotBuildTier}
          brushBuildStatus={brushBuildStatus}
          onChangeBrushBuildStatus={setBrushBuildStatus}
        />
      )}

      {!screenshotMode && (
        <FloatingInspector
          cityPreset={cityPreset}
          customCity={customCity}
          realism={realism}
          selection={selection}
          collapsed={inspectorCollapsed}
          onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
          onClose={() => selectTarget(null)}
          onSelectTarget={selectTarget}
          stations={stations}
          depots={depots}
          lines={lines}
          odEvaluation={odEvaluation}
          stationWaiting={effectiveStationWaiting}
          onUpdateStation={updateStation}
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
          onDeleteLine={deleteLine}
          onUpdateSegmentMeta={updateSegmentMeta}
          onSetSectionStatus={setSectionOperationStatus}
          onEraseSegment={handleEraseSegment}
          onInsertStationAt={addOrInsertStation}
          onUpdateDepot={updateDepot}
          onConnectDepotToStation={connectDepotToStation}
          onDisconnectDepot={disconnectDepot}
          onDeleteDepot={deleteDepot}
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
        />
      )}

      <OnboardingGuide
        visible={!screenshotMode && !startScreenOpen && !onboardingDismissed}
        shiftLeft={Boolean(selection) && !inspectorCollapsed}
        onDismiss={handleDismissOnboarding}
      />
    </div>
  );
}
