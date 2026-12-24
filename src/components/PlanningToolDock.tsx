import React from 'react';
import {
  Activity,
  Compass,
  Eraser,
  GitBranch,
  Map as MapIcon,
  MapPin,
  MousePointer2,
  PenTool,
  Plus,
  Warehouse,
  Zap,
} from 'lucide-react';
import type {
  DepotTier,
  DesignSpeedKmh,
  EconomyMode,
  EditorToolMode,
  LineRollingStockType,
  MapCameraDimension,
  MapViewMode,
  MetroLine,
  SegmentOperationStatus,
  SubstationTier,
  TrackAlignmentType,
  TrackRenderMode,
} from '../types/metro';
import { isBudgetConstrainedMode } from '../utils/economicsEngine';
import {
  getLineSections,
  getLineUniqueStationIds,
  isLineHasLoop,
} from '../utils/lineSections';
import {
  LINE_STANDARD_PRESETS,
  resolveLineSpeedAndStock,
  SUBSTATION_SPECS,
  TRACK_ALIGNMENT_SPECS,
} from '../utils/lineStandards';

interface PlanningToolDockProps {
  toolMode: EditorToolMode;
  onChangeToolMode: (mode: EditorToolMode) => void;
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  lines: MetroLine[];
  activeLineId: string | null;
  onSelectActiveLine: (lineId: string) => void;
  onAddLine: () => void;
  brushBuildStatus: SegmentOperationStatus;
  onChangeBrushBuildStatus: (status: SegmentOperationStatus) => void;
  brushAlignment?: TrackAlignmentType;
  onChangeBrushAlignment?: (alignment: TrackAlignmentType) => void;
  economyMode?: EconomyMode;
  instantBuild?: boolean;
  onToggleInstantBuild?: () => void;
  depotBuildTier?: DepotTier;
  onChangeDepotBuildTier?: (tier: DepotTier) => void;
  substationBuildTier?: SubstationTier;
  onChangeSubstationBuildTier?: (tier: SubstationTier) => void;
  onSelectLineStandard?: (
    lineId: string,
    rollingStockType: LineRollingStockType,
    speedKmh: DesignSpeedKmh
  ) => void;
  cameraDimension?: MapCameraDimension;
  onChangeCameraDimension?: (dimension: MapCameraDimension) => void;
  onReset25dCamera?: () => void;
  trackRenderMode?: TrackRenderMode;
  onChangeTrackRenderMode?: (mode: TrackRenderMode) => void;
}

const TOOL_ITEMS: ReadonlyArray<{
  mode: EditorToolMode;
  tooltip: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    mode: 'select',
    tooltip: '选取与拖拽 (1)',
    icon: MousePointer2,
  },
  {
    mode: 'build-station',
    tooltip: '建造车站 (2)',
    icon: MapPin,
  },
  {
    mode: 'draw-line',
    tooltip: '画笔连线 (3)',
    icon: PenTool,
  },
  {
    mode: 'erase',
    tooltip: '拆线橡皮擦 (4)',
    icon: Eraser,
  },
  {
    mode: 'build-depot',
    tooltip: '建造车辆段 (5)',
    icon: Warehouse,
  },
  {
    mode: 'build-substation',
    tooltip: '建造主变电所 (6)',
    icon: Zap,
  },
];

const VIEW_ITEMS: ReadonlyArray<{
  mode: MapViewMode;
  tooltip: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    mode: 'standard',
    tooltip: '标准路网视图',
    icon: MapIcon,
  },
  {
    mode: 'congestion',
    tooltip: '断面拥挤热力图',
    icon: Activity,
  },
  {
    mode: 'od-flow',
    tooltip: '全网 OD 流向视图',
    icon: GitBranch,
  },
];

export const PlanningToolDock: React.FC<PlanningToolDockProps> = ({
  toolMode,
  onChangeToolMode,
  mapViewMode,
  onChangeMapViewMode,
  lines,
  activeLineId,
  onSelectActiveLine,
  onAddLine,
  brushBuildStatus,
  onChangeBrushBuildStatus,
  brushAlignment = 'underground',
  onChangeBrushAlignment,
  economyMode = 'business',
  instantBuild = false,
  onToggleInstantBuild,
  depotBuildTier = 'depot',
  onChangeDepotBuildTier,
  substationBuildTier = 'standard',
  onChangeSubstationBuildTier,
  onSelectLineStandard,
  cameraDimension = '2d',
  onChangeCameraDimension,
  onReset25dCamera,
  trackRenderMode = 'simple',
  onChangeTrackRenderMode,
}) => {
  const activeLine = lines.find((l) => l.id === activeLineId) ?? lines[0] ?? null;
  const isLoop = activeLine ? isLineHasLoop(activeLine) : false;
  const activeStandard = activeLine
    ? resolveLineSpeedAndStock(activeLine)
    : {
        rollingStockType: 'B' as LineRollingStockType,
        defaultSpeedKmh: 80 as DesignSpeedKmh,
      };
  const activePresetId = `${activeStandard.rollingStockType}-${activeStandard.defaultSpeedKmh}`;

  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[880] flex -translate-x-1/2 flex-col items-center gap-2 max-w-[96vw]">
      {/* 上下文极简二级胶囊（仅在画笔、建段或建变电所模式下展开） */}
      {toolMode === 'build-depot' && onChangeDepotBuildTier && (
        <div className="mf-fade-up mf-glass pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-slate-700">
          <button
            type="button"
            onClick={() => onChangeDepotBuildTier('depot')}
            className={`h-6 rounded-full px-2.5 font-medium transition-colors whitespace-nowrap cursor-pointer ${
              depotBuildTier === 'depot'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            综合车辆段 +22列
          </button>
          <button
            type="button"
            onClick={() => onChangeDepotBuildTier('stabling-yard')}
            className={`h-6 rounded-full px-2.5 font-medium transition-colors whitespace-nowrap cursor-pointer ${
              depotBuildTier === 'stabling-yard'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            停车场 +10列
          </button>
        </div>
      )}

      {toolMode === 'build-substation' && onChangeSubstationBuildTier && (
        <div className="mf-fade-up mf-glass pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-slate-700">
          {(['standard', 'heavy'] as SubstationTier[]).map((tierOpt) => {
            const spec = SUBSTATION_SPECS[tierOpt];
            const active = substationBuildTier === tierOpt;
            return (
              <button
                key={tierOpt}
                type="button"
                onClick={() => onChangeSubstationBuildTier(tierOpt)}
                className={`h-6 rounded-full px-2.5 font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {spec.label} · {spec.capacityMw} MW
              </button>
            );
          })}
        </div>
      )}

      {toolMode === 'draw-line' && (
        <div className="mf-fade-up mf-glass pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[11px] text-slate-800">
          {activeLine ? (
            <>
              <span
                className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: activeLine.color }}
              />
              <select
                aria-label="画笔当前绘制线路"
                value={activeLine.id}
                onChange={(e) => onSelectActiveLine(e.target.value)}
                className="h-6 max-w-[120px] rounded-full bg-transparent px-1 font-medium text-slate-900 focus:outline-none cursor-pointer"
              >
                {lines.map((line) => {
                  const uniqCount = getLineUniqueStationIds(line).length;
                  const secCount = getLineSections(line).length;
                  return (
                    <option key={line.id} value={line.id}>
                      {line.name} ({uniqCount}站{secCount > 1 ? `·${secCount}段` : ''})
                    </option>
                  );
                })}
              </select>

              {onSelectLineStandard && (
                <select
                  aria-label="线路制式与设计时速"
                  value={
                    LINE_STANDARD_PRESETS.some((p) => p.id === activePresetId)
                      ? activePresetId
                      : 'custom'
                  }
                  onChange={(e) => {
                    const preset = LINE_STANDARD_PRESETS.find(
                      (p) => p.id === e.target.value
                    );
                    if (preset) {
                      onSelectLineStandard(
                        activeLine.id,
                        preset.rollingStockType,
                        preset.speedKmh
                      );
                    }
                  }}
                  className="h-6 rounded-full border border-slate-900/[0.08] bg-white/80 px-2 font-medium text-slate-800 focus:outline-none cursor-pointer"
                >
                  {LINE_STANDARD_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shortLabel} km/h
                    </option>
                  ))}
                  {!LINE_STANDARD_PRESETS.some((p) => p.id === activePresetId) && (
                    <option value="custom">
                      {activeStandard.rollingStockType}型 {activeStandard.defaultSpeedKmh} km/h
                    </option>
                  )}
                </select>
              )}

              {isLoop && (
                <span className="text-[10px] font-medium text-emerald-700 whitespace-nowrap">
                  已成环
                </span>
              )}
            </>
          ) : (
            <span className="px-1 text-slate-500 whitespace-nowrap">
              拖曳或点站建 1号线
            </span>
          )}

          <span className="h-3.5 w-px bg-slate-900/[0.08]" aria-hidden="true" />

          {onChangeBrushAlignment && (
            <>
              <div
                className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.04] p-0.5"
                role="group"
                aria-label="区间敷设方式"
              >
                {(['underground', 'elevated', 'at-grade'] as TrackAlignmentType[]).map(
                  (align) => {
                    const spec = TRACK_ALIGNMENT_SPECS[align];
                    const active = brushAlignment === align;
                    return (
                      <button
                        key={align}
                        type="button"
                        title={spec.description}
                        onClick={() => onChangeBrushAlignment(align)}
                        className={`h-5 rounded-full px-2 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {spec.shortLabel}
                      </button>
                    );
                  }
                )}
              </div>

              <span className="h-3.5 w-px bg-slate-900/[0.08]" aria-hidden="true" />
            </>
          )}

          <div className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.04] p-0.5">
            <button
              type="button"
              onClick={() => onChangeBrushBuildStatus('operational')}
              className={`h-5 rounded-full px-2 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                brushBuildStatus === 'operational'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {!isBudgetConstrainedMode(economyMode) && instantBuild ? '完工待开' : '按期施工'}
            </button>
            <button
              type="button"
              onClick={() => onChangeBrushBuildStatus('under-construction')}
              className={`h-5 rounded-full px-2 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                brushBuildStatus === 'under-construction'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              预留规划
            </button>
          </div>

          {!isBudgetConstrainedMode(economyMode) && onToggleInstantBuild && (
            <button
              type="button"
              onClick={onToggleInstantBuild}
              aria-pressed={instantBuild}
              title="跳过施工工期（完工后仍须手动选择区间开通运营）"
              className={`h-6 rounded-full px-2.5 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                instantBuild
                  ? 'bg-sky-600 text-white shadow-xs hover:bg-sky-500'
                  : 'border border-slate-900/[0.1] bg-white/80 text-slate-700 hover:bg-white'
              }`}
            >
              {instantBuild ? '瞬间完工:开' : '瞬间完工'}
            </button>
          )}

          <button
            type="button"
            onClick={onAddLine}
            title="新建线路"
            className="inline-flex h-6 items-center gap-1 rounded-full bg-slate-900 px-2.5 text-[10px] font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            <span>新线</span>
          </button>
        </div>
      )}

      {/* 极简线型图标悬浮工具岛（Hover 显示简短提示） */}
      <div
        role="toolbar"
        aria-label="路网规划工具岛"
        className="mf-glass pointer-events-auto flex items-center gap-1 rounded-full p-1.5"
      >
        {TOOL_ITEMS.map(({ mode, tooltip, icon: Icon }) => {
          const active = toolMode === mode;
          const isErase = mode === 'erase';
          return (
            <div key={mode} className="group relative">
              <button
                type="button"
                aria-label={tooltip}
                aria-pressed={active}
                onClick={() => onChangeToolMode(mode)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  active
                    ? isErase
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-900/[0.06] hover:text-slate-950'
                }`}
              >
                <Icon className="h-[18px] w-[18px] stroke-[1.75]" />
              </button>
              <span
                role="tooltip"
                className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 translate-y-1 rounded-full bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-md backdrop-blur-sm transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 whitespace-nowrap"
              >
                {tooltip}
              </span>
            </div>
          );
        })}

        <span
          className="mx-0.5 h-5 w-px bg-slate-900/[0.09] shrink-0"
          aria-hidden="true"
        />

        {VIEW_ITEMS.map(({ mode, tooltip, icon: Icon }) => {
          const active = mapViewMode === mode;
          return (
            <div key={mode} className="group relative">
              <button
                type="button"
                aria-label={tooltip}
                aria-pressed={active}
                onClick={() => onChangeMapViewMode(mode)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  active
                    ? mode === 'congestion'
                      ? 'bg-amber-600 text-white shadow-sm'
                      : mode === 'od-flow'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-900/[0.06] hover:text-slate-950'
                }`}
              >
                <Icon className="h-[18px] w-[18px] stroke-[1.75]" />
              </button>
              <span
                role="tooltip"
                className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 translate-y-1 rounded-full bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-md backdrop-blur-sm transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 whitespace-nowrap"
              >
                {tooltip}
              </span>
            </div>
          );
        })}

        {onChangeCameraDimension && (
          <>
            <span
              className="mx-0.5 h-5 w-px bg-slate-900/[0.09] shrink-0"
              aria-hidden="true"
            />
            <div
              role="group"
              aria-label="地图维度切换"
              className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.05] p-1"
            >
              {(['2d', '2.5d'] as MapCameraDimension[]).map((dim) => {
                const active = cameraDimension === dim;
                const label = dim === '2d' ? '2D' : '2.5D';
                const tooltip =
                  dim === '2d'
                    ? '2D 垂直俯视规划视角 (V)'
                    : '2.5D 立体建筑倾斜视角 · 右键拖曳旋转 (V)';
                return (
                  <div key={dim} className="group relative">
                    <button
                      type="button"
                      aria-label={tooltip}
                      aria-pressed={active}
                      onClick={() => onChangeCameraDimension(dim)}
                      className={`inline-flex h-8 items-center justify-center rounded-full px-2.5 text-[11px] font-semibold tracking-tight transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                        active
                          ? dim === '2.5d'
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {label}
                    </button>
                    <span
                      role="tooltip"
                      className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 translate-y-1 rounded-full bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-md backdrop-blur-sm transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 whitespace-nowrap"
                    >
                      {tooltip}
                    </span>
                  </div>
                );
              })}
            </div>

            {cameraDimension === '2.5d' && onReset25dCamera && (
              <div className="group relative">
                <button
                  type="button"
                  aria-label="指北回正视角"
                  onClick={onReset25dCamera}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-950 cursor-pointer shrink-0"
                >
                  <Compass className="h-[17px] w-[17px] stroke-[1.75]" />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 translate-y-1 rounded-full bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-md backdrop-blur-sm transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 whitespace-nowrap"
                >
                  指北回正
                </span>
              </div>
            )}
          </>
        )}
        {onChangeTrackRenderMode && (
          <>
            <span
              className="mx-0.5 h-5 w-px bg-slate-900/[0.09] shrink-0"
              aria-hidden="true"
            />
            <div
              role="group"
              aria-label="軌道繪製樣式切換"
              className="flex items-center gap-0.5 rounded-full bg-slate-900/[0.05] p-1"
            >
              {(['simple', 'schematic'] as TrackRenderMode[]).map((mode) => {
                const active = trackRenderMode === mode;
                const label = mode === 'simple' ? '簡約' : '軌道';
                const tooltip =
                  mode === 'simple'
                    ? '簡約單線視圖 (T)'
                    : '真實雙線軌道與車站股道視圖 (T)';
                return (
                  <div key={mode} className="group relative">
                    <button
                      type="button"
                      aria-label={tooltip}
                      aria-pressed={active}
                      onClick={() => onChangeTrackRenderMode(mode)}
                      className={`inline-flex h-8 items-center justify-center rounded-full px-2.5 text-[11px] font-semibold tracking-tight transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                        active
                          ? mode === 'schematic'
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {label}
                    </button>
                    <span
                      role="tooltip"
                      className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 translate-y-1 rounded-full bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-md backdrop-blur-sm transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 whitespace-nowrap"
                    >
                      {tooltip}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
