import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Compass,
  FolderKanban,
  Grid,
  Layers,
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
  EconomyMode,
  LayerVisibility,
  MetroLine,
  SimSpeed,
  TileBasemapId,
} from '../types/metro';
import type { TimePeriodInfo } from '../utils/trainSimulation';

interface TopToolbarProps {
  cityPreset: CityPresetId;
  onSelectCity: (cityId: CityPresetId) => void;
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
  timePeriod: TimePeriodInfo;
  economyMode: EconomyMode;
  onChangeEconomyMode: (mode: EconomyMode) => void;
  fundsYi: number;
  dailyNetWan: number;
  onOpenFinanceModal: () => void;
  onOpenSaveShareModal: () => void;
  onExportScreenshot: () => void;
  isExportingScreenshot: boolean;
}

const SPEED_OPTIONS: ReadonlyArray<{ value: SimSpeed; label: string }> = [
  { value: 0, label: '暂停' },
  { value: 1, label: '1x' },
  { value: 2, label: '2x' },
  { value: 4, label: '4x' },
];

const OVERLAY_LABELS: ReadonlyArray<{ key: keyof LayerVisibility; label: string }> = [
  { key: 'districts', label: '预留分区边界容器' },
  { key: 'graticule', label: '经纬坐标网格' },
];

export const TopToolbar: React.FC<TopToolbarProps> = ({
  cityPreset,
  onSelectCity,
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
  timePeriod,
  economyMode,
  onChangeEconomyMode,
  fundsYi,
  dailyNetWan,
  onOpenFinanceModal,
  onOpenSaveShareModal,
  onExportScreenshot,
  isExportingScreenshot,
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
    <header className="pointer-events-none fixed top-3 left-3 right-3 z-[900] flex flex-wrap items-center justify-between gap-3">
      {/* 左侧：品牌、城市切换、当前编辑线路与新增线路 */}
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-700/80 bg-[#131d31]/95 px-3.5 py-2 shadow-lg backdrop-blur-sm">
        <span className="text-sm font-semibold tracking-wide text-slate-100 whitespace-nowrap shrink-0">
          MetroForge
        </span>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <div className="flex items-center gap-1 rounded-md bg-[#0f172a] p-0.5">
          {(Object.keys(CITY_PRESETS) as CityPresetId[]).map((cid) => (
            <button
              key={cid}
              type="button"
              onClick={() => onSelectCity(cid)}
              className={`h-7 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                cityPreset === cid
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {CITY_PRESETS[cid].name}
            </button>
          ))}
        </div>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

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
            className="h-8 rounded-md border border-slate-700 bg-[#0f172a] px-2.5 text-xs font-medium text-slate-100 focus:border-sky-400 focus:outline-none disabled:opacity-50"
          >
            {lines.length === 0 ? (
              <option value="">暂无线路</option>
            ) : (
              lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}（{line.stationIds.length}站）
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={onAddLine}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-500 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            新增线路
          </button>
        </div>

        <span className="hidden xl:inline-block h-4 w-px bg-slate-700" aria-hidden="true" />

        <div className="hidden xl:flex items-center gap-2 text-xs text-slate-400 whitespace-nowrap shrink-0">
          <span className="font-mono-tabular">{lines.length} 条线路</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">{stationCount} 座车站</span>
        </div>
      </div>

      {/* 中间：极简模拟时间与倍速控制器 */}
      <div
        aria-label="模拟时间控制器"
        className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-slate-700/80 bg-[#131d31]/95 px-3 py-1.5 shadow-lg backdrop-blur-sm"
      >
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="font-mono-tabular text-sm font-semibold tracking-tight text-slate-100">
            {timePeriod.hhmm}
          </span>
          <span
            title={`当前时段客流系数：${timePeriod.demandMultiplier.toFixed(2)}x`}
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
              timePeriod.isPeak
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            {timePeriod.periodLabel} · {timePeriod.demandMultiplier.toFixed(1)}x
          </span>
        </div>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <div className="flex items-center gap-0.5 rounded-md bg-[#0f172a] p-0.5">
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
                      ? 'bg-slate-600 text-white'
                      : 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.value === 0 && <Pause className="h-3 w-3" />}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <div className="flex items-center gap-0.5 rounded-md bg-[#0f172a] p-0.5">
          <button
            type="button"
            onClick={() => onChangeEconomyMode('business')}
            aria-pressed={economyMode === 'business'}
            title="经营模式：新建工程受当前可用资金限制"
            className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              economyMode === 'business'
                ? 'bg-slate-700 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            经营
          </button>
          <button
            type="button"
            onClick={() => onChangeEconomyMode('sandbox')}
            aria-pressed={economyMode === 'sandbox'}
            title="沙盒模式：无限资金自由画线"
            className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              economyMode === 'sandbox'
                ? 'bg-amber-400 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            沙盒
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenFinanceModal}
          title="查看票务收入、运维支出与近期建设明细"
          className="inline-flex h-8 items-center gap-2 rounded-md border border-slate-700/80 bg-[#0f172a] px-2.5 text-xs transition-colors hover:border-sky-400/60 hover:bg-slate-800 whitespace-nowrap cursor-pointer"
        >
          <Wallet className="h-3.5 w-3.5 text-amber-300 shrink-0" />
          <span className="font-mono-tabular font-semibold text-slate-100">
            {economyMode === 'sandbox'
              ? '无限资金'
              : `¥${fundsYi.toFixed(2)}亿`}
          </span>
          <span
            className={`font-mono-tabular text-[11px] font-medium ${
              dailyNetWan >= 0 ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {dailyNetWan >= 0 ? '+' : ''}
            {dailyNetWan.toFixed(1)}万/日
          </span>
        </button>
      </div>

      {/* 右侧：坐标吸附、底图/图层选择、缩放与重置 */}
      <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#131d31]/95 px-2.5 py-1.5 shadow-lg backdrop-blur-sm">
        <button
          type="button"
          onClick={onToggleSnapToGrid}
          aria-pressed={snapToGrid}
          title="开启后新建与拖动站点按约 50 米网格对齐"
          className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            snapToGrid
              ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
              : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100 border border-transparent'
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
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            底图与图层
          </button>

          {layersOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-lg border border-slate-700 bg-[#131d31] p-3.5 shadow-xl space-y-3.5">
              <div>
                <div className="mb-2 text-xs font-semibold text-slate-200">
                  开源底图图砖来源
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
                            ? 'border-sky-500/60 bg-sky-500/15 text-slate-100'
                            : 'border-slate-800 bg-[#0f172a]/70 text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <div className="text-xs font-medium">{src.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {src.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-800 pt-3">
                <div className="mb-2 text-xs font-semibold text-slate-200">
                  叠加图层开关
                </div>
                <div className="space-y-2">
                  {OVERLAY_LABELS.map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 text-xs text-slate-300 cursor-pointer hover:text-slate-100"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={layerVisibility[key]}
                        onChange={() => onToggleLayer(key)}
                        className="h-3.5 w-3.5 accent-sky-400 cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="缩小地图"
            title="缩小"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="放大地图"
            title="放大"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onResetView}
            aria-label="回到城市中心"
            title="回到城市中心"
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5" />
            居中
          </button>
        </div>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenSaveShareModal}
          title="本地存档槽位与 JSON 蓝图导入/导出"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#0f172a] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/60 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderKanban className="h-3.5 w-3.5 text-sky-400" />
          存档/分享
        </button>

        <button
          type="button"
          disabled={isExportingScreenshot}
          onClick={onExportScreenshot}
          title="隐藏四周 UI 并导出高清 PNG 蓝图截图"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#0f172a] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400/60 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5 text-emerald-400" />
          {isExportingScreenshot ? '导出中…' : '导出截图'}
        </button>

        <span className="h-4 w-px bg-slate-700" aria-hidden="true" />

        <button
          type="button"
          onClick={onResetStarter}
          title="恢复示例线网"
          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          示例
        </button>

        <button
          type="button"
          onClick={onClearNetwork}
          title="清空全部线路与站点"
          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-rose-300/90 transition-colors hover:bg-rose-500/15 hover:text-rose-200 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清空
        </button>
      </div>
    </header>
  );
};
