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
  Lock,
  MessageSquare,
  Minus,
  Pause,
  Plus,
  RotateCcw,
  Settings,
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
import {
  canSwitchEconomyMode,
  isBudgetConstrainedMode,
} from '../utils/economicsEngine';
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
  liveNetWanPerDay?: number;
  liveWaveTag?: string;
  insolvencyRisk?: 'safe' | 'watch' | 'critical';
  runwayDays?: number | null;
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
  onOpenSettingsModal?: () => void;
  onOpenAdminModal?: () => void;
  adminModeActive?: boolean;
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
  liveNetWanPerDay,
  liveWaveTag,
  insolvencyRisk,
  runwayDays,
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
  onOpenSettingsModal,
  onOpenAdminModal,
  adminModeActive = false,
  onExportScreenshot,
  isExportingScreenshot,
  isReplayMode = false,
  onToggleReplayMode,
  missionSummaryContent,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmSandbox, setConfirmSandbox] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) {
      setConfirmSandbox(false);
      return;
    }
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
      ? 'text-emerald-700 dark:text-emerald-400'
      : operationGrade === 'A'
      ? 'text-sky-700 dark:text-sky-400'
      : operationGrade === 'B'
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-rose-700 dark:text-rose-400';

  return (
    <header className="pointer-events-none fixed top-3.5 left-4 right-4 z-[900] flex flex-col items-center gap-2">
      <div ref={drawerRef} className="pointer-events-auto relative flex flex-col items-center max-w-full">
        {/* 极简核心悬浮胶囊列 */}
        <div className="mf-glass flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-slate-800 max-w-[96vw] overflow-x-auto dark:text-slate-100">
          <button
            type="button"
            onClick={onOpenStartScreen}
            title="返回主菜单"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold tracking-tight text-slate-900 transition-colors hover:bg-slate-900/[0.05] whitespace-nowrap shrink-0 cursor-pointer dark:text-slate-100 dark:hover:bg-white/10"
          >
            <Home className="h-3.5 w-3.5 text-sky-600 shrink-0 dark:text-sky-400" />
            <span>MetroForge</span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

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
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer dark:hover:bg-white/10"
          >
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              D{simDay}
            </span>
            <span className="font-mono-tabular text-xs font-semibold text-slate-900 dark:text-slate-100">
              {timePeriod.hhmm}
            </span>
            <span
              className={`text-[11px] font-medium ${
                timePeriod.isMaintenanceWindow
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : timePeriod.isPeak
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {timePeriod.periodLabel}
            </span>
            {timePeriod.isMaintenanceWindow && onSkipNightMaintenance && (
              <Sun className="h-3 w-3 text-indigo-600 shrink-0 dark:text-indigo-400" />
            )}
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

          {/* 2. 资金（精确至万元实时跳动 + 当下起伏速率与潮汐色标） */}
          <button
            type="button"
            onClick={onOpenFinanceModal}
            title={`收支详情（${liveWaveTag ? `${liveWaveTag} · ` : ''}日均净 ${dailyNetWan >= 0 ? '+' : ''}${dailyNetWan.toFixed(1)} 万）`}
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer dark:hover:bg-white/10"
          >
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {economyMode === 'extreme' ? '极限' : '资金'}
            </span>
            <span
              className={`font-mono-tabular font-semibold ${
                economyMode === 'extreme'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {isBudgetConstrainedMode(economyMode)
                ? `¥${Math.abs(fundsYi) >= 1000 ? fundsYi.toFixed(2) : fundsYi.toFixed(4)}亿`
                : '无限'}
            </span>
            {isBudgetConstrainedMode(economyMode) && (() => {
              const rate = typeof liveNetWanPerDay === 'number' ? liveNetWanPerDay : dailyNetWan;
              const isPos = rate >= 0;
              return (
                <>
                  <span
                    className={`font-mono-tabular text-[10px] font-medium transition-colors duration-300 ${
                      isPos
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {isPos ? '+' : '-'}
                    {Math.abs(rate) >= 10000
                      ? `${(Math.abs(rate) / 10000).toFixed(2)}亿`
                      : Math.abs(rate) >= 100
                      ? `${Math.round(Math.abs(rate))}万`
                      : `${Math.abs(rate).toFixed(1)}万`}
                    /日
                  </span>
                  {insolvencyRisk === 'critical' && (
                    <span className="rounded bg-rose-600 px-1 py-px text-[9px] font-bold text-white">
                      {runwayDays !== null && runwayDays !== undefined ? `${runwayDays}d` : '告急'}
                    </span>
                  )}
                </>
              );
            })()}
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

          {/* 3. 日客流 */}
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            title="点击展开城市线网与委托详情"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer dark:hover:bg-white/10"
          >
            <span className="text-[11px] text-slate-500 dark:text-slate-400">日客流</span>
            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactRidership(totalDailyRidership)}
            </span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

          {/* 4. 营运评等 */}
          <button
            type="button"
            onClick={onOpenGradeModal}
            title="查看四维营运评等"
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 transition-colors hover:bg-slate-900/[0.04] whitespace-nowrap shrink-0 cursor-pointer dark:hover:bg-white/10"
          >
            <span className="text-[11px] text-slate-500 dark:text-slate-400">评等</span>
            <span className={`font-mono-tabular font-semibold ${gradeColor}`}>
              {operationGrade}·{operationGradeScore}
            </span>
          </button>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

          {/* 5. 暂停 / 倍速 */}
          <div className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.04] p-0.5 shrink-0 dark:bg-white/10">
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
                        ? 'bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {opt.value === 0 && <Pause className="h-2.5 w-2.5" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />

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
                    ? 'bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950'
                    : 'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
                }`}
              >
                <History className="h-3 w-3 shrink-0" />
                <span>回放</span>
              </button>
              <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />
            </>
          )}

          {/* 已解鎖時顯示極簡暗色徽記（不洩露快捷鍵） */}
          {adminModeActive && onOpenAdminModal && (
            <>
              <button
                type="button"
                onClick={onOpenAdminModal}
                aria-label="控制台"
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-zinc-900 px-2.5 font-mono-tabular text-[10px] font-semibold tracking-wider text-emerald-300 ring-1 ring-emerald-500/35 transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span>{simSpeed > 4 ? `${simSpeed}x` : 'SYS'}</span>
              </button>
              <span className="h-3.5 w-px bg-slate-900/[0.08] shrink-0 dark:bg-white/15" aria-hidden="true" />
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
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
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
          <div className="mf-fade-up mf-glass mt-2 w-[min(94vw,680px)] rounded-2xl p-4 text-xs text-slate-800 dark:text-slate-100 space-y-4">
            {/* 第一行：城市、线路与模式 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  当前城市（{lines.length} 线 · {stationCount} 站）
                </span>
                <select
                  aria-label="切换规划城市"
                  value={customCity ? '__custom__' : cityPreset}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') return;
                    onSelectCity(e.target.value as CityPresetId);
                  }}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white/90 px-2.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none cursor-pointer dark:border-white/15 dark:bg-slate-900/70 dark:text-slate-100"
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
                <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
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
                    className="h-8 flex-1 min-w-0 rounded-lg border border-slate-200 bg-white/90 px-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-50 dark:border-white/15 dark:bg-slate-900/70 dark:text-slate-100"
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
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Lock className="h-3 w-3 shrink-0 opacity-75" />
                    <span>运营模式</span>
                  </span>
                  <span className="text-[10px] text-slate-400 dark:text-slate-500">
                    {economyMode === 'sandbox' ? '已永久锁定' : '仅可转沙盒'}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-white/12 dark:bg-white/[0.06]">
                  {(
                    [
                      { id: 'extreme', label: '极限' },
                      { id: 'business', label: '经营' },
                      { id: 'planner', label: '规划' },
                      { id: 'sandbox', label: '沙盒' },
                    ] as const
                  ).map((m) => {
                    const isCurrent = economyMode === m.id;
                    const allowed = canSwitchEconomyMode(economyMode, m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!allowed}
                        aria-current={isCurrent ? 'true' : undefined}
                        title={
                          isCurrent
                            ? `当前模式：${m.label}`
                            : allowed
                            ? '单向切换为沙盒模式（切换后无法改回其他模式）'
                            : '模式已锁定，不可切换'
                        }
                        onClick={() => {
                          if (!allowed) return;
                          if (m.id === 'sandbox') {
                            setConfirmSandbox(true);
                          }
                        }}
                        className={`h-7 flex-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                          isCurrent
                            ? m.id === 'extreme'
                              ? 'bg-rose-600 text-white shadow-xs'
                              : m.id === 'sandbox'
                              ? 'bg-amber-500 text-white shadow-xs'
                              : 'bg-white text-slate-900 shadow-xs dark:bg-slate-100 dark:text-slate-900'
                            : allowed
                            ? 'text-amber-700 hover:bg-amber-50 hover:text-amber-800 cursor-pointer dark:text-amber-300 dark:hover:bg-amber-500/20'
                            : 'text-slate-400 opacity-50 cursor-not-allowed dark:text-slate-500'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {confirmSandbox && economyMode !== 'sandbox' && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200">
                    <span className="truncate">永久转沙盒？无法改回</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeEconomyMode('sandbox');
                          setConfirmSandbox(false);
                        }}
                        className="h-5 rounded bg-amber-600 px-2 text-[10px] font-semibold text-white hover:bg-amber-500 cursor-pointer"
                      >
                        确认
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmSandbox(false)}
                        className="h-5 rounded px-1.5 text-[10px] text-amber-800 hover:bg-amber-100 cursor-pointer dark:text-amber-200 dark:hover:bg-amber-500/20"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 第二行：底图与叠加图层 + 视口控制 */}
            <div className="grid grid-cols-1 gap-4 border-t border-slate-900/[0.06] pt-3 sm:grid-cols-2 dark:border-white/10">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Layers className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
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
                          ? 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-400/50 dark:bg-sky-500/20 dark:text-sky-200'
                          : 'border-slate-200 bg-white/80 text-slate-600 hover:text-slate-900 dark:border-white/12 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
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
                      className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer dark:text-slate-200"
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
                <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  画布控制与报表
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleSnapToGrid}
                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium cursor-pointer ${
                      snapToGrid
                        ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-400/50 dark:bg-sky-500/20 dark:text-sky-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12'
                    }`}
                  >
                    <Grid className="h-3 w-3" />
                    <span>50m吸附</span>
                  </button>
                  <button
                    type="button"
                    onClick={onZoomOut}
                    title="缩小"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={onZoomIn}
                    title="放大"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={onResetView}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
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
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
                  >
                    <Award className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                    <span>评等</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenAchievementsModal();
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
                  >
                    <Trophy className="h-3 w-3 text-amber-600 dark:text-amber-400" />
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
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/12"
                  >
                    <FileBarChart2 className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                    <span>年报</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 城市阶段委托摘要（嵌入展开浮层内，保持平常画布清爽） */}
            {missionSummaryContent && (
              <div className="border-t border-slate-900/[0.06] pt-3 dark:border-white/10">
                {missionSummaryContent}
              </div>
            )}

            {/* 底部快捷动作 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] pt-3 dark:border-white/10">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenSaveShareModal();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-sky-300 hover:text-sky-700 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:border-sky-400/50 dark:hover:text-sky-300"
                >
                  <FolderKanban className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                  <span>存档与分享</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenFeedbackModal();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-emerald-300 hover:text-emerald-700 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:border-emerald-400/50 dark:hover:text-emerald-300"
                >
                  <MessageSquare className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  <span>留言箱</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingScreenshot}
                  onClick={() => {
                    setDrawerOpen(false);
                    onExportScreenshot();
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-sky-300 disabled:opacity-50 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:border-sky-400/50"
                >
                  <Camera className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                  <span>{isExportingScreenshot ? '导出中' : '导出高清蓝图'}</span>
                </button>
                {onOpenSettingsModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenSettingsModal();
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:text-slate-900 cursor-pointer dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:border-white/30 dark:hover:text-white"
                  >
                    <Settings className="h-3 w-3 text-slate-500 dark:text-slate-300" />
                    <span>設定與風格</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onResetStarter}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>恢复示例</span>
                </button>
                <button
                  type="button"
                  onClick={onClearNetwork}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 cursor-pointer dark:text-rose-400 dark:hover:bg-rose-500/15"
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
