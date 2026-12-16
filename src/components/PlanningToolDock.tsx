import React from 'react';
import {
  Eraser,
  MapPin,
  MousePointer2,
  PenTool,
  Plus,
} from 'lucide-react';
import type {
  EditorToolMode,
  MetroLine,
  SegmentOperationStatus,
} from '../types/metro';
import {
  getLineSections,
  getLineUniqueStationIds,
  isLineHasLoop,
} from '../utils/lineSections';

interface PlanningToolDockProps {
  toolMode: EditorToolMode;
  onChangeToolMode: (mode: EditorToolMode) => void;
  lines: MetroLine[];
  activeLineId: string | null;
  onSelectActiveLine: (lineId: string) => void;
  onAddLine: () => void;
  brushBuildStatus: SegmentOperationStatus;
  onChangeBrushBuildStatus: (status: SegmentOperationStatus) => void;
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
    hint: '选中站点/区间、拖拽站点移位或调整弯道（快捷键 1）',
    icon: MousePointer2,
  },
  {
    mode: 'build-station',
    label: '建造站点',
    shortcut: '2',
    hint: '点击地图任意位置放置未通车独立站（快捷键 2）',
    icon: MapPin,
  },
  {
    mode: 'draw-line',
    label: '画笔连线',
    shortcut: '3',
    hint: '拖曳或点击站点串联区间，支持多段独立运营与贯通合并（快捷键 3）',
    icon: PenTool,
  },
  {
    mode: 'erase',
    label: '拆线橡皮擦',
    shortcut: '4',
    hint: '点击区间仅拆除连线保留站点（中段拆断自动分段），或点击删站（快捷键 4）',
    icon: Eraser,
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
}) => {
  const activeLine = lines.find((l) => l.id === activeLineId) ?? lines[0] ?? null;
  const isLoop = activeLine ? isLineHasLoop(activeLine) : false;

  return (
    <div
      role="toolbar"
      aria-label="路网规划工具栏"
      className="fixed bottom-4 left-1/2 z-[880] flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/94 p-1 text-xs text-slate-800 shadow-lg backdrop-blur-md"
    >
      <div className="flex items-center gap-1">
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
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 font-medium transition-colors whitespace-nowrap cursor-pointer ${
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

      {toolMode === 'draw-line' && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 pr-1">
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
                className="h-7 max-w-[128px] rounded border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-800 focus:border-sky-500 focus:outline-none cursor-pointer"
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
              {isLoop && (
                <span className="text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                  已成环
                </span>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              拖曳连线自动建 1号线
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
              className={`h-6 rounded px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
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
              className={`h-6 rounded px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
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
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            新线
          </button>
        </div>
      )}
    </div>
  );
};

