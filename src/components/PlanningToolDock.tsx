import React from 'react';
import {
  Eraser,
  MapPin,
  MousePointer2,
  PenTool,
  Plus,
  Warehouse,
} from 'lucide-react';
import type {
  DepotTier,
  DesignSpeedKmh,
  EditorToolMode,
  LineRollingStockType,
  MetroLine,
  SegmentOperationStatus,
} from '../types/metro';
import {
  getLineSections,
  getLineUniqueStationIds,
  isLineHasLoop,
} from '../utils/lineSections';
import {
  LINE_STANDARD_PRESETS,
  resolveLineSpeedAndStock,
} from '../utils/lineStandards';

interface PlanningToolDockProps {
  toolMode: EditorToolMode;
  onChangeToolMode: (mode: EditorToolMode) => void;
  lines: MetroLine[];
  activeLineId: string | null;
  onSelectActiveLine: (lineId: string) => void;
  onAddLine: () => void;
  brushBuildStatus: SegmentOperationStatus;
  onChangeBrushBuildStatus: (status: SegmentOperationStatus) => void;
  depotBuildTier?: DepotTier;
  onChangeDepotBuildTier?: (tier: DepotTier) => void;
  onSelectLineStandard?: (
    lineId: string,
    rollingStockType: LineRollingStockType,
    speedKmh: DesignSpeedKmh
  ) => void;
}

const TOOL_ITEMS: ReadonlyArray<{
  mode: EditorToolMode;
  label: string;
  shortcut: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    mode: 'select',
    label: '选择',
    shortcut: '1',
    hint: '选中站点/区间/车辆段、拖拽移位或调整弯道（快捷键 1）',
    icon: MousePointer2,
  },
  {
    mode: 'build-station',
    label: '建车站',
    shortcut: '2',
    hint: '点击地图任意位置放置未通车独立站（快捷键 2）',
    icon: MapPin,
  },
  {
    mode: 'draw-line',
    label: '画笔连线',
    shortcut: '3',
    hint: '拖曳直连或依次点站点连线；先点空地加弯点可无级沿街绕弯（快捷键 3）',
    icon: PenTool,
  },
  {
    mode: 'erase',
    label: '拆线橡皮擦',
    shortcut: '4',
    hint: '点击区间拆除连线（保留站点），或点击删除车站/车辆段（快捷键 4）',
    icon: Eraser,
  },
  {
    mode: 'build-depot',
    label: '建车辆段',
    shortcut: '5',
    hint: '在郊区低地价地块建造车辆段/停车场并用画笔拉线接驳正线，扩容配车上限（快捷键 5）',
    icon: Warehouse,
  },
];

export const PlanningToolDock: React.FC<PlanningToolDockProps> = ({
  toolMode,
  onChangeToolMode,
  lines,
  activeLineId,
  onSelectActiveLine,
  onAddLine,
  brushBuildStatus,
  onChangeBrushBuildStatus,
  depotBuildTier = 'depot',
  onChangeDepotBuildTier,
  onSelectLineStandard,
}) => {
  const activeLine = lines.find((l) => l.id === activeLineId) ?? lines[0] ?? null;
  const isLoop = activeLine ? isLineHasLoop(activeLine) : false;
  const activeStandard = activeLine
    ? resolveLineSpeedAndStock(activeLine)
    : { rollingStockType: 'B' as LineRollingStockType, defaultSpeedKmh: 80 as DesignSpeedKmh };
  const activePresetId = `${activeStandard.rollingStockType}-${activeStandard.defaultSpeedKmh}`;

  return (
    <div
      role="toolbar"
      aria-label="路网规划工具栏"
      className="fixed bottom-4 left-1/2 z-[880] flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/94 p-1 text-xs text-slate-800 shadow-lg backdrop-blur-md max-w-[96vw] overflow-x-auto"
    >
      <div className="flex items-center gap-1 shrink-0">
        {TOOL_ITEMS.map(({ mode, label, shortcut, hint, icon: Icon }) => {
          const active = toolMode === mode;
          const isErase = mode === 'erase';
          return (
            <button
              key={mode}
              type="button"
              title={hint}
              aria-pressed={active}
              onClick={() => onChangeToolMode(mode)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? isErase
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
              <span
                className={`font-mono-tabular text-[10px] ${
                  active ? 'text-white/80' : 'text-slate-400'
                }`}
              >
                {shortcut}
              </span>
            </button>
          );
        })}
      </div>

      {toolMode === 'build-depot' && onChangeDepotBuildTier && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 pr-1 shrink-0">
          <div
            role="group"
            aria-label="车辆段规模"
            className="flex items-center rounded border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              title="综合车辆段：扩充 +22 列配车上限，郊区建造更划算"
              onClick={() => onChangeDepotBuildTier('depot')}
              className={`h-6 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                depotBuildTier === 'depot'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              综合车辆段 +22列
            </button>
            <button
              type="button"
              title="小型停车场：造价低，扩充 +10 列配车上限"
              onClick={() => onChangeDepotBuildTier('stabling-yard')}
              className={`h-6 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                depotBuildTier === 'stabling-yard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              停车场 +10列
            </button>
          </div>
          <span className="text-[11px] text-slate-500 whitespace-nowrap">
            郊区建段省 42% 地价
          </span>
        </div>
      )}

      {toolMode === 'draw-line' && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 pr-1 shrink-0">
          {activeLine ? (
            <div className="flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                style={{ backgroundColor: activeLine.color }}
              />
              <select
                aria-label="画笔当前绘制线路"
                value={activeLine.id}
                onChange={(e) => onSelectActiveLine(e.target.value)}
                className="h-7 max-w-[122px] rounded border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-800 focus:border-sky-500 focus:outline-none cursor-pointer"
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
                  title="选择车辆制式与设计时速（80/100/120/160 km/h）"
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
                  className="h-7 rounded border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-800 focus:border-sky-500 focus:outline-none cursor-pointer"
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
                <span className="text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                  已成环
                </span>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              拖曳或点击站点建 1号线
            </span>
          )}

          <div
            role="group"
            aria-label="画笔默认区段状态"
            className="flex items-center rounded border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              title="连线后直接正式通车运营"
              onClick={() => onChangeBrushBuildStatus('operational')}
              className={`h-6 rounded px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                brushBuildStatus === 'operational'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              正式开通
            </button>
            <button
              type="button"
              title="连线先设为虚线在建/预留区段（暂不发车、不收维护费）"
              onClick={() => onChangeBrushBuildStatus('under-construction')}
              className={`h-6 rounded px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                brushBuildStatus === 'under-construction'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              在建预留
            </button>
          </div>

          <button
            type="button"
            onClick={onAddLine}
            title="新建下一条线路并用画笔绘制"
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            新线
          </button>
        </div>
      )}
    </div>
  );
};
