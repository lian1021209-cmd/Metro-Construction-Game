import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { FinanceModal } from './components/FinanceModal';
import { FloatingInspector } from './components/FloatingInspector';
import { LeafletBlueprintMap } from './components/LeafletBlueprintMap';
import { OnboardingGuide } from './components/OnboardingGuide';
import { SaveShareModal } from './components/SaveShareModal';
import { TopToolbar } from './components/TopToolbar';
import { BASEMAP_SOURCES } from './data/defaultBlueprint';
import { useMetroStore } from './hooks/useMetroStore';
import { useSimClock } from './hooks/useSimClock';
import { useViewport } from './hooks/useViewport';
import type { CityPresetId } from './types/metro';
import { exportCleanBlueprintPng } from './utils/exportBlueprintPng';
import { computeStationWaitingMetrics } from './utils/trainSimulation';

export default function App() {
  const {
    cityPreset,
    switchCityPreset,
    basemapId,
    setBasemapId,
    stations,
    lines,
    activeLineId,
    setActiveLineId,
    economyMode,
    setEconomyMode,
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
    layerVisibility,
    toggleLayerVisibility,
    odEvaluation,
    addLine,
    updateLine,
    deleteLine,
    addOrInsertStation,
    moveStation,
    updateStation,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    resetToStarter,
    clearNetwork,
  } = useMetroStore();

  const {
    viewport,
    mapRef,
    attachMap,
    syncFromMap,
    zoomIn,
    zoomOut,
    flyToCity,
  } = useViewport(cityPreset);

  const { simSpeed, setSimSpeed, simMinutesRef, displayMinute, timePeriod } =
    useSimClock();

  const [financeModalOpen, setFinanceModalOpen] = useState(false);
  const [saveShareModalOpen, setSaveShareModalOpen] = useState(false);
  const [screenshotMode, setScreenshotMode] = useState(false);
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
    accrueOperatingMinute(displayMinute, timePeriod.hhmm);
  }, [accrueOperatingMinute, displayMinute, timePeriod.hhmm]);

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

  const stationWaiting = useMemo(
    () =>
      computeStationWaitingMetrics(lines, stations, odEvaluation, displayMinute),
    [displayMinute, lines, odEvaluation, stations]
  );

  const isGcj02 = basemapId === 'amap-dark';

  const handleSelectCity = (targetCity: CityPresetId) => {
    switchCityPreset(targetCity);
    flyToCity(targetCity, isGcj02);
  };

  const handleResetStarter = () => {
    resetToStarter();
    flyToCity(cityPreset, isGcj02);
  };

  const handleLoadSlot = (slotId: string) => {
    const snap = loadSaveSlot(slotId);
    if (snap) {
      flyToCity(snap.cityPreset, snap.basemapId === 'amap-dark');
      setStatusToast('已读取本地存档并恢复路网进度');
    }
  };

  const handleImportJson = (rawText: string) => {
    const res = importBlueprintJson(rawText);
    if (res.ok && res.snapshot) {
      flyToCity(res.snapshot.cityPreset, res.snapshot.basemapId === 'amap-dark');
      setStatusToast('已成功导入共享 JSON 蓝图');
    }
    return { ok: res.ok, error: res.error };
  };

  const handleExportScreenshot = async () => {
    const map = mapRef.current;
    if (!map || screenshotMode) return;

    setFinanceModalOpen(false);
    setSaveShareModalOpen(false);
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
        basemapMeta,
        lines,
        stations,
        layerVisibility,
      });

      await new Promise<void>((resolve) => window.setTimeout(resolve, 250));

      if (result.usedTileFallback && basemapId === 'amap-dark') {
        setStatusToast(
          `已导出 ${result.fileName}（高德图砖受跨域限制，已使用深色蓝图网格导出；切换 Esri / Carto 底图可带路网导出）`
        );
      } else {
        setStatusToast(`已导出高清蓝图截图：${result.fileName}`);
      }
    } catch {
      setStatusToast('蓝图截图导出失败，请稍后重试');
    } finally {
      setScreenshotMode(false);
    }
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0f172a] text-slate-100">
      {!screenshotMode && (
        <TopToolbar
          cityPreset={cityPreset}
          onSelectCity={handleSelectCity}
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
          onResetView={() => flyToCity(cityPreset, isGcj02)}
          onResetStarter={handleResetStarter}
          onClearNetwork={clearNetwork}
          simSpeed={simSpeed}
          onSelectSimSpeed={setSimSpeed}
          timePeriod={timePeriod}
          economyMode={economyMode}
          onChangeEconomyMode={setEconomyMode}
          fundsYi={fundsYi}
          dailyNetWan={dailyFinance.dailyNetWan}
          onOpenFinanceModal={() => setFinanceModalOpen(true)}
          onOpenSaveShareModal={() => setSaveShareModalOpen(true)}
          onExportScreenshot={() => void handleExportScreenshot()}
          isExportingScreenshot={screenshotMode}
        />
      )}

      {!screenshotMode && budgetAlert && (
        <div
          role="alert"
          className="fixed top-16 left-1/2 z-[950] flex max-w-lg -translate-x-1/2 items-center gap-2.5 rounded-lg border border-rose-500/50 bg-[#1e1526]/95 px-4 py-2.5 text-xs text-rose-200 shadow-2xl backdrop-blur-md"
        >
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span className="leading-relaxed">{budgetAlert}</span>
          <button
            type="button"
            onClick={dismissBudgetAlert}
            aria-label="关闭资金提示"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!screenshotMode && statusToast && !budgetAlert && (
        <div
          role="status"
          className="fixed top-16 left-1/2 z-[950] flex max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-[#10212b]/95 px-4 py-2 text-xs text-emerald-200 shadow-2xl backdrop-blur-md"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="leading-relaxed">{statusToast}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            aria-label="关闭提示"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-emerald-300 hover:bg-emerald-500/20 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <main className="h-full w-full">
        <LeafletBlueprintMap
          cityPreset={cityPreset}
          basemapId={basemapId}
          onChangeBasemap={setBasemapId}
          initialCenter={viewport.center}
          initialZoom={viewport.zoom}
          zoomLevel={viewport.zoom}
          onAttachMap={attachMap}
          onSyncFromMap={syncFromMap}
          stations={stations}
          lines={lines}
          activeLineId={activeLineId}
          selection={selection}
          onSelect={selectTarget}
          onAddOrInsertStation={addOrInsertStation}
          onMoveStation={moveStation}
          onDeleteStation={deleteStation}
          layerVisibility={layerVisibility}
          simSpeed={simSpeed}
          simMinutesRef={simMinutesRef}
          stationWaiting={stationWaiting}
          hideUiForScreenshot={screenshotMode}
        />
      </main>

      {!screenshotMode && (
        <FloatingInspector
          cityPreset={cityPreset}
          selection={selection}
          collapsed={inspectorCollapsed}
          onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
          onClose={() => selectTarget(null)}
          stations={stations}
          lines={lines}
          odEvaluation={odEvaluation}
          stationWaiting={stationWaiting}
          onUpdateStation={updateStation}
          onRegenerateCandidates={regenerateStationCandidates}
          onEnsureCandidates={ensureStationCandidates}
          onDeleteStation={deleteStation}
          onUpdateLine={updateLine}
          onDeleteLine={deleteLine}
          onUpdateSegmentMeta={updateSegmentMeta}
          onInsertStationAt={addOrInsertStation}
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

      <OnboardingGuide
        visible={!screenshotMode && !onboardingDismissed}
        shiftLeft={Boolean(selection) && !inspectorCollapsed}
        onDismiss={handleDismissOnboarding}
      />
    </div>
  );
}
