import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Compass,
  FolderKanban,
  GitBranch,
  Grid,
  Home,
  Layers,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  Minus,
  Pause,
  Plus,
  RotateCcw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { BASEMAP_SOURCES, CITY_PRESETS } from '../data/defaultBlueprint';
import type {
  CityPresetId,
  CustomCityLocation,
  EconomyMode,
  LayerVisibility,
  MapViewMode,
  MetroLine,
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
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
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
  economyMode: EconomyMode;
  onChangeEconomyMode: (mode: EconomyMode) => void;
  fundsYi: number;
  dailyNetWan: number;
  onOpenFinanceModal: () => void;
  onOpenSaveShareModal: () => void;
  onOpenFeedbackModal: () => void;
  onExportScreenshot: () => void;
  isExportingScreenshot: boolean;
  children?: React.ReactNode;
}

const SPEED_OPTIONS: ReadonlyArray<{ value: SimSpeed; label: string }> = [
  { value: 0, label: '暂停' },
  { value: 1, label: '1x' },
  { value: 2, label: '2x' },
  { value: 4, label: '4x' },
];

const OVERLAY_LABELS: ReadonlyArray<{ key: keyof LayerVisibility; label: string }> = [
  { key: 'todGlow', label: 'TOD 沿線繁榮光環' },
  { key: 'districts', label: '城市規劃範圍方框' },
  { key: 'graticule', label: '經緯座標網格' },
];

const VIEW_MODE_OPTIONS: ReadonlyArray<{
  value: MapViewMode;
  label: string;
  hint: string;
}> = [
  { value: 'standard', label: '一般', hint: '標準彩色地鐵路網規劃視圖' },
  { value: 'congestion', label: '擁擠熱力', hint: '依實時滿載率動態顯示區間擁擠熱力' },
  { value: 'od-flow', label: 'OD流向', hint: '點選任意車站顯示全網 OD 客流弧線' },
];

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
  mapViewMode,
  onChangeMapViewMode,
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
  economyMode,
  onChangeEconomyMode,
  fundsYi,
  dailyNetWan,
  onOpenFinanceModal,
  onOpenSaveShareModal,
  onOpenFeedbackModal,
  onExportScreenshot,
  isExportingScreenshot,
  children,
}) => {
  const [layersOpen, setLayersOpen] = useState(false);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layersOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        layersMenuRef.current &&
        !layersMenuRef.current.contains(e.target as Node)
      ) {
        setLayersOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [layersOpen]);

  const activeLine = lines.find((l) => l.id === activeLineId) ?? null;

  return (
    <header className="pointer-events-none fixed top-3 left-3 right-3 z-[900] flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
      {/* 左侧：品牌、城市切换、当前编辑线路与新增线路 */}
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-200/90 bg-white/88 px-3.5 py-2 shadow-sm backdrop-blur-md">
        <button
          type="button"
          onClick={onOpenStartScreen}
          title="打开主菜单（城市切换、现实度开关与自由定位）"
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm font-semibold tracking-wide text-slate-900 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Home className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span>MetroForge</span>
        </button>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="flex items-center gap-1.5">
          <label htmlFor="city-preset-select" className="sr-only">
            切换规划城市
          </label>
          <MapPin className="h-3.5 w-3.5 text-sky-600 shrink-0" aria-hidden="true" />
          <select
            id="city-preset-select"
            value={customCity ? '__custom__' : cityPreset}
            onChange={(e) => {
              if (e.target.value === '__custom__') return;
              onSelectCity(e.target.value as CityPresetId);
            }}
            className="h-8 max-w-[140px] rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none cursor-pointer"
          >
            {customCity && (
              <option value="__custom__">{customCity.name}</option>
            )}
            {(Object.keys(CITY_PRESETS) as CityPresetId[]).map((cid) => (
              <option key={cid} value={cid}>
                {CITY_PRESETS[cid].name}
              </option>
            ))}
          </select>
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="flex items-center gap-2">
          <label htmlFor="active-line-select" className="sr-only">
            当前编辑线路
          </label>
          <span
            className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: activeLine?.color ?? '#64748b' }}
            aria-hidden="true"
          />
          <select
            id="active-line-select"
            value={activeLineId ?? ''}
            onChange={(e) => onSelectActiveLine(e.target.value)}
            disabled={lines.length === 0}
            className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-50"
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
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            新增线路
          </button>
        </div>

        <span className="hidden xl:inline-block h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="hidden xl:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap shrink-0">
          <span className="font-mono-tabular">{lines.length} 条线路</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">{stationCount} 座车站</span>
        </div>
      </div>

      {/* 中间：极简模拟时间与倍速控制器 */}
      <div
        aria-label="模拟时间控制器"
        className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-slate-200/90 bg-white/88 px-3 py-1.5 shadow-sm backdrop-blur-md"
      >
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="font-mono-tabular text-[11px] font-medium text-slate-500">
            第{simDay}日
          </span>
          <span className="font-mono-tabular text-sm font-semibold tracking-tight text-slate-900">
            {timePeriod.hhmm}
          </span>
          <span
            title={`当前时段客流系数：${timePeriod.demandMultiplier.toFixed(2)}x`}
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
              timePeriod.isPeak
                ? 'bg-amber-100 text-amber-800'
                : 'bg-slate-100 text-slate-700'
            }`}
          >
            {timePeriod.periodLabel} · {timePeriod.demandMultiplier.toFixed(1)}x
          </span>
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="flex items-center gap-0.5 rounded-md border border-slate-200/70 bg-slate-100/90 p-0.5">
          {SPEED_OPTIONS.map((opt) => {
            const active = simSpeed === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onSelectSimSpeed(opt.value)}
                aria-pressed={active}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? opt.value === 0
                      ? 'bg-slate-700 text-white shadow-xs'
                      : 'bg-sky-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.value === 0 && <Pause className="h-3 w-3" />}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="flex items-center gap-0.5 rounded-md border border-slate-200/70 bg-slate-100/90 p-0.5">
          <button
            type="button"
            onClick={() => onChangeEconomyMode('business')}
            aria-pressed={economyMode === 'business'}
            title="硬核经营模式：新建工程受当前可用资金限制"
            className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              economyMode === 'business'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            经营
          </button>
          <button
            type="button"
            onClick={() => onChangeEconomyMode('planner')}
            aria-pressed={economyMode === 'planner'}
            title="城市规划师模式：无限资金自由建网，保留真实 OD 客流与城市委托"
            className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              economyMode === 'planner'
                ? 'bg-emerald-600 text-white font-semibold shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            规划师
          </button>
          <button
            type="button"
            onClick={() => onChangeEconomyMode('sandbox')}
            aria-pressed={economyMode === 'sandbox'}
            title="纯净沙盒模式：无限资金且无运营扣分压力"
            className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              economyMode === 'sandbox'
                ? 'bg-amber-500 text-white font-semibold shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            沙盒
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenFinanceModal}
          title="查看票务收入、运维支出与近期建设明细"
          className="inline-flex h-8 items-center gap-2 rounded-md border border-slate-200/90 bg-white/95 px-2.5 text-xs transition-colors hover:border-sky-400 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
        >
          <Wallet className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span className="font-mono-tabular font-semibold text-slate-900">
            {economyMode === 'business'
              ? `¥${fundsYi.toFixed(2)}亿`
              : '无限资金'}
          </span>
          <span
            className={`font-mono-tabular text-[11px] font-medium ${
              dailyNetWan >= 0 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            {dailyNetWan >= 0 ? '+' : ''}
            {dailyNetWan.toFixed(1)}万/日
          </span>
        </button>
      </div>

      {/* 右侧：图層視圖切換、坐标吸附、底图/图层选择、缩放与重置 */}
      <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-slate-200/90 bg-white/88 px-2.5 py-1.5 shadow-sm backdrop-blur-md">
        <div
          role="group"
          aria-label="圖層視圖切換"
          className="flex items-center gap-0.5 rounded-md border border-slate-200/70 bg-slate-100/90 p-0.5"
        >
          {VIEW_MODE_OPTIONS.map((opt) => {
            const active = mapViewMode === opt.value;
            const Icon =
              opt.value === 'standard'
                ? MapIcon
                : opt.value === 'congestion'
                ? Activity
                : GitBranch;
            return (
              <button
                key={opt.value}
                type="button"
                title={opt.hint}
                aria-pressed={active}
                onClick={() => onChangeMapViewMode(opt.value)}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? opt.value === 'congestion'
                      ? 'bg-amber-600 text-white font-semibold shadow-xs'
                      : opt.value === 'od-flow'
                      ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleSnapToGrid}
          aria-pressed={snapToGrid}
          title="开启后新建与拖动站点按约 50 米网格对齐"
          className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            snapToGrid
              ? 'bg-sky-50 text-sky-700 border border-sky-300'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
          }`}
        >
          <Grid className="h-3.5 w-3.5" />
          坐标吸附
        </button>

        <div className="relative" ref={layersMenuRef}>
          <button
            type="button"
            onClick={() => setLayersOpen((o) => !o)}
            aria-expanded={layersOpen}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              layersOpen
                ? 'bg-slate-100 text-slate-900'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            底图与图层
          </button>

          {layersOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-lg border border-slate-200 bg-white/95 p-3.5 text-slate-800 shadow-xl backdrop-blur-md space-y-3.5">
              <div>
                <div className="mb-2 text-xs font-semibold text-slate-900">
                  开源免费底图样式
                </div>
                <div className="space-y-1.5">
                  {BASEMAP_SOURCES.map((src) => {
                    const active = basemapId === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => onSelectBasemap(src.id)}
                        className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-sky-300 bg-sky-50/90 text-slate-900'
                            : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                        }`}
                      >
                        <div className="text-xs font-medium">{src.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {src.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3">
                <div className="mb-2 text-xs font-semibold text-slate-900">
                  叠加图层开关
                </div>
                <div className="space-y-2">
                  {OVERLAY_LABELS.map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer hover:text-slate-900"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={layerVisibility[key]}
                        onChange={() => onToggleLayer(key)}
                        className="h-3.5 w-3.5 accent-sky-600 cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="缩小地图"
            title="缩小"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="放大地图"
            title="放大"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onResetView}
            aria-label="回到城市中心"
            title="回到城市中心"
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5" />
            居中
          </button>
        </div>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenSaveShareModal}
          title="本地存档槽位与 JSON 蓝图导入/导出"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white/95 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-sky-400 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderKanban className="h-3.5 w-3.5 text-sky-600" />
          存档/分享
        </button>

        <button
          type="button"
          onClick={onOpenFeedbackModal}
          title="玩家留言箱：功能建议、Bug 回报与蓝图分享"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white/95 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-emerald-400 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
          留言箱
        </button>

        <button
          type="button"
          disabled={isExportingScreenshot}
          onClick={onExportScreenshot}
          title="隐藏四周 UI 并导出高清 PNG 蓝图截图"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white/95 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-emerald-400 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5 text-emerald-600" />
          {isExportingScreenshot ? '导出中…' : '导出截图'}
        </button>

        <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

        <button
          type="button"
          onClick={onResetStarter}
          title="恢复示例线网"
          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          示例
        </button>

        <button
          type="button"
          onClick={onClearNetwork}
          title="清空全部线路与站点"
          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 hover:text-rose-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清空
        </button>
      </div>
      </div>

      {children}
    </header>
  );
};
