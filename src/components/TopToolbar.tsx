import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  ChevronDown,
  Compass,
  FileBarChart2,
  FolderKanban,
  Grid,
  History,
  Home,
  Layers,
  MessageSquare,
  Minus,
  Pause,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Trophy,
} from 'lucide-react';
import { BASEMAP_SOURCES, CITY_PRESETS } from '../data/defaultBlueprint';
import type {
  CityPresetId,
  CustomCityLocation,
  EconomyMode,
  LayerVisibility,
  MetroLine,
  OperationGradeTier,
  SimSpeed,
  TileBasemapId,
} from '../types/metro';
import { getLineSections, getLineUniqueStationIds } from '../utils/lineSections';
import type { TimePeriodInfo } from '../utils/trainSimulation';

interface TopToolbarProps {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  onSelectCity: (cityId: CityPresetId) => void;
  onOpenStartScreen: () => void;
  basemapId: TileBasemapId;
  onSelectBasemap: (id: TileBasemapId) => void;
  lines: MetroLine[];
  activeLineId: string | null;
  stationCount: number;
  onSelectActiveLine: (lineId: string) => void;
  onAddLine: () => void;
  layerVisibility: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  snapToGrid: boolean;
  onToggleSnapToGrid: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onResetStarter: () => void;
  onClearNetwork: () => void;
  simSpeed: SimSpeed;
  onSelectSimSpeed: (speed: SimSpeed) => void;
  simDay: number;
  timePeriod: TimePeriodInfo;
  onSkipNightMaintenance?: () => void;
  economyMode: EconomyMode;
  onChangeEconomyMode: (mode: EconomyMode) => void;
  fundsYi: number;
  dailyNetWan: number;
  totalDailyRidership: number;
  operationGrade: OperationGradeTier;
  operationGradeScore: number;
  unlockedBadgeCount: number;
  totalBadgeCount: number;
  onOpenFinanceModal: () => void;
  onOpenGradeModal: () => void;
  onOpenAchievementsModal: () => void;
  onOpenAnnualReportModal: () => void;
  onOpenSaveShareModal: () => void;
  onOpenFeedbackModal: () => void;
  onExportScreenshot: () => void;
  isExportingScreenshot: boolean;
  isReplayMode?: boolean;
  onToggleReplayMode?: () => void;
  missionSummaryContent?: React.ReactNode;
  children?: React.ReactNode;
}

const SPEED_OPTIONS: ReadonlyArray<{ value: SimSpeed; label: string }> = [
  { value: 0, label: '暂停' },
  { value: 1, label: '1x' },
  { value: 2, label: '2x' },
  { value: 4, label: '4x' },
];

const OVERLAY_LABELS: ReadonlyArray<{ key: keyof LayerVisibility; label: string }> = [
  { key: 'todGlow', label: 'TOD 沿线繁荣光环' },
  { key: 'districts', label: '城市规划范围方框' },
  { key: 'graticule', label: '经纬坐标网格' },
];

function formatCompactRidership(pax: number): string {
  if (pax >= 10000) {
    return `${(pax / 10000).toFixed(1)}万`;
  }
  return `${Math.round(pax).toLocaleString('zh-CN')}`;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  cityPreset,
  customCity,
  onSelectCity,
  onOpenStartScreen,
  basemapId,
  onSelectBasemap,
  lines,
  activeLineId,
  stationCount,
  onSelectActiveLine,
  onAddLine,
  layerVisibility,
  onToggleLayer,
  snapToGrid,
  onToggleSnapToGrid,
  onZoomIn,
  onZoomOut,
  onResetView,
  onResetStarter,
  onClearNetwork,
  simSpeed,
  onSelectSimSpeed,
  simDay,
  timePeriod,
  onSkipNightMaintenance,
  economyMode,
  onChangeEconomyMode,
  fundsYi,
  dailyNetWan,
  totalDailyRidership,
  operationGrade,
  operationGradeScore,
  unlockedBadgeCount,
  totalBadgeCount,
  onOpenFinanceModal,
  onOpenGradeModal,
  onOpenAchievementsModal,
  onOpenAnnualReportModal,
  onOpenSaveShareModal,
  onOpenFeedbackModal,
  onExportScreenshot,
  isExportingScreenshot,
  isReplayMode = false,
  onToggleReplayMode,
  missionSummaryContent,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [drawerOpen]);

  const activeLine = lines.find((l) => l.id === activeLineId) ?? null;

  const gradeColor =
    operationGrade === 'S'
      ? 'text-emerald-700'
      : operationGrade === 'A'
      ? 'text-sky-700'
      : operationGrade === 'B'
      ? 'text-amber-700'
      : 'text-rose-700';

  return (
    <header className="pointer-events-none fixed top-3.5 left-4 right-4 z-[900] flex flex-col items-center gap-2">
      <div ref={drawerRef} className="pointer-events-auto relative flex flex-col items-center max-w-full">
        {/* 极简核心悬浮胶囊列 */}
        <div className="mf-glass flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-slate-800 max-w-[96vw] overflow-x-auto">
          <button
            type="button"
            onClick={onOpenStartScreen}
            title="返回主菜单"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold tracking-tight text-slate-900 transition-colors hover:bg-slate-900/[0.05] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Home className="h-3.5 w-3.5 text-sky-600 shrink-0" />
            <span>MetroForge</span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 1. 时间与时段 */}
          <button
            type="button"
            onClick={() => {
              if (timePeriod.isMaintenanceWindow && onSkipNightMaintenance) {
                onSkipNightMaintenance();
              } else {
                setDrawerOpen((o) => !o);
              }
            }}
            title={
              timePeriod.isMaintenanceWindow
                ? '夜间停运检修中（点击跳至 05:30 首班）'
                : `第 ${simDay} 日 · ${timePeriod.periodLabel}（客流 ${timePeriod.demandMultiplier.toFixed(1)}x）`
            }
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="font-mono-tabular text-[11px] text-slate-500">
              D{simDay}
            </span>
            <span className="font-mono-tabular text-xs font-semibold text-slate-900">
              {timePeriod.hhmm}
            </span>
            <span
              className={`text-[11px] font-medium ${
                timePeriod.isMaintenanceWindow
                  ? 'text-indigo-600'
                  : timePeriod.isPeak
                  ? 'text-amber-700'
                  : 'text-slate-500'
              }`}
            >
              {timePeriod.periodLabel}
            </span>
            {timePeriod.isMaintenanceWindow && onSkipNightMaintenance && (
              <Sun className="h-3 w-3 text-indigo-600 shrink-0" />
            )}
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 2. 资金 */}
          <button
            type="button"
            onClick={onOpenFinanceModal}
            title={`收支详情（日净 ${dailyNetWan >= 0 ? '+' : ''}${dailyNetWan.toFixed(1)} 万）`}
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="text-[11px] text-slate-500">资金</span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {economyMode === 'business' ? `¥${fundsYi.toFixed(1)}亿` : '无限'}
            </span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 3. 日客流 */}
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            title="点击展开城市线网与委托详情"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="text-[11px] text-slate-500">日客流</span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {formatCompactRidership(totalDailyRidership)}
            </span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 4. 营运评等 */}
          <button
            type="button"
            onClick={onOpenGradeModal}
            title="查看四维营运评等"
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="text-[11px] text-slate-500">评等</span>
            <span className={`font-mono-tabular font-semibold ${gradeColor}`}>
              {operationGrade}·{operationGradeScore}
            </span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 5. 暂停 / 倍速 */}
          <div className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.04] p-0.5 shrink-0">
            {SPEED_OPTIONS.map((opt) => {
              const active = simSpeed === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSelectSimSpeed(opt.value)}
                  aria-pressed={active}
                  className={`inline-flex h-6 items-center gap-0.5 rounded-full px-2 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? opt.value === 0
                        ? 'bg-slate-800 text-white'
                        : 'bg-sky-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.value === 0 && <Pause className="h-2.5 w-2.5" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />

          {/* 建造順序回放入口 */}
          {onToggleReplayMode && (
            <>
              <button
                type="button"
                onClick={onToggleReplayMode}
                aria-pressed={isReplayMode}
                title="建造順序回放動畫：依序重播整座路網的誕生過程"
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isReplayMode
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900'
                }`}
              >
                <History className="h-3 w-3 shrink-0" />
                <span>回放</span>
              </button>
              <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0" aria-hidden="true" />
            </>
          )}

          {/* 展开次要数据与城市设置 */}
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            aria-expanded={drawerOpen}
            title="展开城市切换、线路管理、图层、存档与委托"
            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              drawerOpen
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" />
            <span>控制</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-150 ${
                drawerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        {/* 次要功能展开浮层（点击才展开） */}
        {drawerOpen && (
          <div className="mf-fade-up mf-glass mt-2 w-[min(94vw,680px)] rounded-2xl p-4 text-xs text-slate-800 space-y-4">
            {/* 第一行：城市、线路与模式 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-slate-500">
                  当前城市（{lines.length} 线 · {stationCount} 站）
                </span>
                <select
                  aria-label="切换规划城市"
                  value={customCity ? '__custom__' : cityPreset}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') return;
                    onSelectCity(e.target.value as CityPresetId);
                  }}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white/90 px-2.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none cursor-pointer"
                >
                  {customCity && <option value="__custom__">{customCity.name}</option>}
                  {(Object.keys(CITY_PRESETS) as CityPresetId[]).map((cid) => (
                    <option key={cid} value={cid}>
                      {CITY_PRESETS[cid].name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-slate-500">
                  当前编辑线路
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: activeLine?.color ?? '#64748b' }}
                  />
                  <select
                    aria-label="当前编辑线路"
                    value={activeLineId ?? ''}
                    onChange={(e) => onSelectActiveLine(e.target.value)}
                    disabled={lines.length === 0}
                    className="h-8 flex-1 min-w-0 rounded-lg border border-slate-200 bg-white/90 px-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-50"
                  >
                    {lines.length === 0 ? (
                      <option value="">暂无线路</option>
                    ) : (
                      lines.map((line) => {
                        const uniqCount = getLineUniqueStationIds(line).length;
                        const secCount = getLineSections(line).length;
                        return (
                          <option key={line.id} value={line.id}>
                            {line.name}（{uniqCount}站{secCount > 1 ? `·${secCount}段` : ''}）
                          </option>
                        );
                      })
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={onAddLine}
                    title="新增一条地铁线路"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white hover:bg-sky-500 shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-slate-500">
                  运营模式
                </span>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
                  {(
                    [
                      { id: 'business', label: '经营' },
                      { id: 'planner', label: '规划师' },
                      { id: 'sandbox', label: '沙盒' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeEconomyMode(m.id)}
                      className={`h-7 flex-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        economyMode === m.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 第二行：底图与叠加图层 + 视口控制 */}
            <div className="grid grid-cols-1 gap-4 border-t border-slate-900/[0.06] pt-3 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Layers className="h-3.5 w-3.5 text-sky-600" />
                  <span>底图与叠加层</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BASEMAP_SOURCES.map((src) => (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => onSelectBasemap(src.id)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        basemapId === src.id
                          ? 'border-sky-300 bg-sky-50 text-sky-900'
                          : 'border-slate-200 bg-white/80 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {src.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-3 pt-1">
                  {OVERLAY_LABELS.map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={layerVisibility[key]}
                        onChange={() => onToggleLayer(key)}
                        className="h-3.5 w-3.5 accent-sky-600 cursor-pointer"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-medium text-slate-500">
                  画布控制与报表
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleSnapToGrid}
                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium cursor-pointer ${
                      snapToGrid
                        ? 'border-sky-300 bg-sky-50 text-sky-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Grid className="h-3 w-3" />
                    <span>50m吸附</span>
                  </button>
                  <button
                    type="button"
                    onClick={onZoomOut}
                    title="缩小"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={onZoomIn}
                    title="放大"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={onResetView}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Compass className="h-3 w-3" />
                    <span>居中</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenGradeModal();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Award className="h-3 w-3 text-sky-600" />
                    <span>评等</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenAchievementsModal();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Trophy className="h-3 w-3 text-amber-600" />
                    <span>
                      成就 {unlockedBadgeCount}/{totalBadgeCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenAnnualReportModal();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <FileBarChart2 className="h-3 w-3 text-sky-600" />
                    <span>年报</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 城市阶段委托摘要（嵌入展开浮层内，保持平常画布清爽） */}
            {missionSummaryContent && (
              <div className="border-t border-slate-900/[0.06] pt-3">
                {missionSummaryContent}
              </div>
            )}

            {/* 底部快捷动作 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenSaveShareModal();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-sky-300 hover:text-sky-700 cursor-pointer"
                >
                  <FolderKanban className="h-3 w-3 text-sky-600" />
                  <span>存档与分享</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenFeedbackModal();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-emerald-300 hover:text-emerald-700 cursor-pointer"
                >
                  <MessageSquare className="h-3 w-3 text-emerald-600" />
                  <span>留言箱</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingScreenshot}
                  onClick={() => {
                    setDrawerOpen(false);
                    onExportScreenshot();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-sky-300 disabled:opacity-50 cursor-pointer"
                >
                  <Camera className="h-3 w-3 text-sky-600" />
                  <span>{isExportingScreenshot ? '导出中' : '导出高清蓝图'}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onResetStarter}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>恢复示例</span>
                </button>
                <button
                  type="button"
                  onClick={onClearNetwork}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>清空</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 仅在突发故障 / 突发客流 / 夜间检修时于下方出现轻量通知条 */}
      {children}
    </header>
  );
};
