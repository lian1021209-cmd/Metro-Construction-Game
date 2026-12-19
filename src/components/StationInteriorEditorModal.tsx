import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Box,
  DoorOpen,
  Eraser,
  Eye,
  EyeOff,
  Footprints,
  Layers,
  LayoutGrid,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  ShieldCheck,
  Square,
  SquareDashed,
  Trash2,
  TrainFront,
  Undo2,
  X,
} from 'lucide-react';
import type {
  MetroLine,
  MetroStation,
  StationFloorId,
  StationInteriorCell,
  StationInteriorLayout,
  StationInteriorMetrics,
  StationInteriorTileKind,
} from '../types/metro';
import {
  buildStationInteriorTemplate,
  cellKey,
  evaluateStationInterior,
  getInitialStationInteriorLayout,
  inferPlatformLayoutType,
  INTERIOR_CELL_METERS,
  INTERIOR_GRID_COLS,
  INTERIOR_GRID_ROWS,
  INTERIOR_TILE_META,
  makeEmptyFloor,
  normalizeExitLabels,
  type StationInteriorTemplateId,
} from '../utils/stationInterior';

import {
  StationInterior3DView,
  type StationCutawayMode,
} from './StationInterior3DView';

type BrushTool = StationInteriorTileKind | 'erase';

interface StationInteriorEditorModalProps {
  station: MetroStation;
  servingLines: MetroLine[];
  onClose: () => void;
  onApply: (
    stationId: string,
    patch: Partial<MetroStation>,
    metrics: StationInteriorMetrics
  ) => void;
}

const TEMPLATE_OPTIONS: Array<{
  id: StationInteriorTemplateId;
  label: string;
}> = [
  { id: 'island', label: '標準島式' },
  { id: 'side', label: '側式雙台' },
  { id: 'double-island', label: '雙島四線' },
  { id: 'cross-transfer', label: '十字換乘' },
];

const FLOOR_LABELS: Record<StationFloorId, { short: string; name: string }> = {
  B1: { short: 'B1', name: '站廳層' },
  B2: { short: 'B2', name: '站台層' },
  B3: { short: 'B3', name: '換乘層' },
};

const BRUSH_ITEMS: Array<{
  id: BrushTool;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'floor', label: '站廳地板', icon: Square },
  { id: 'paid-floor', label: '付費站台', icon: SquareDashed },
  { id: 'track', label: '軌道槽位', icon: TrainFront },
  { id: 'escalator', label: '電扶梯', icon: ArrowDownUp },
  { id: 'stairs', label: '樓梯', icon: Footprints },
  { id: 'elevator', label: '垂梯', icon: Layers },
  { id: 'gate', label: '閘機組', icon: LayoutGrid },
  { id: 'exit', label: '出入口', icon: DoorOpen },
  { id: 'psd', label: '屏蔽門', icon: ShieldCheck },
  { id: 'wall', label: '牆體', icon: Square },
  { id: 'erase', label: '橡皮擦', icon: Eraser },
];

function cloneLayout(layout: StationInteriorLayout): StationInteriorLayout {
  const floors: StationInteriorLayout['floors'] = {};
  for (const fid of ['B1', 'B2', 'B3'] as StationFloorId[]) {
    const fl = layout.floors[fid];
    if (!fl) continue;
    floors[fid] = {
      cols: fl.cols,
      rows: fl.rows,
      cells: Object.fromEntries(
        Object.entries(fl.cells).map(([k, v]) => [k, { ...v }])
      ),
    };
  }
  return { floors, hasB3: Boolean(layout.hasB3) };
}

function renderCellVisual(
  cell: StationInteriorCell,
  lineColorMap: Map<string, string>,
  ghost = false
): React.ReactNode {
  const rot = cell.rotation ?? 0;
  const opacityClass = ghost ? 'opacity-28 pointer-events-none' : '';

  if (cell.kind === 'floor') {
    return (
      <div
        className={`h-full w-full rounded-[2px] bg-slate-100/95 border border-slate-200/70 ${opacityClass}`}
      />
    );
  }

  if (cell.kind === 'paid-floor') {
    return (
      <div
        className={`h-full w-full rounded-[2px] bg-sky-50/95 border border-sky-200/80 ${opacityClass}`}
      />
    );
  }

  if (cell.kind === 'wall') {
    return (
      <div
        className={`h-full w-full rounded-[2px] bg-slate-700/90 border border-slate-800/80 ${opacityClass}`}
      />
    );
  }

  if (cell.kind === 'track') {
    const color =
      (cell.lineId ? lineColorMap.get(cell.lineId) : undefined) ?? '#334155';
    return (
      <div
        className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[2px] bg-slate-200/65 ${opacityClass}`}
      >
        <div
          className="flex h-full w-full items-center justify-center"
          style={{ transform: `rotate(${rot}deg)` }}
        >
          {/* 枕木紋理 */}
          <div className="flex h-full w-full items-center justify-evenly px-[1px]">
            <span className="h-[68%] w-[2px] rounded-full bg-slate-400/55" />
            <span className="h-[68%] w-[2px] rounded-full bg-slate-400/55" />
            <span className="h-[68%] w-[2px] rounded-full bg-slate-400/55" />
          </div>
          {/* 雙軌條 + 線路色 */}
          <span
            className="absolute inset-x-0 top-[24%] h-[2.5px]"
            style={{ backgroundColor: color }}
          />
          <span
            className="absolute inset-x-0 bottom-[24%] h-[2.5px]"
            style={{ backgroundColor: color }}
          />
          {/* 行車方向箭頭 */}
          <svg
            viewBox="0 0 12 12"
            className="relative z-10 h-3 w-3 shrink-0"
            fill="none"
          >
            <path
              d="M2.5 6H9.5M9.5 6L6.8 3.3M9.5 6L6.8 8.7"
              stroke={ghost ? '#64748b' : '#ffffff'}
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
    );
  }

  if (cell.kind === 'escalator') {
    return (
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-[3px] border border-teal-300/90 bg-teal-50/95 ${opacityClass}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4 w-4 text-teal-700"
          style={{ transform: `rotate(${rot}deg)` }}
          fill="none"
        >
          <path
            d="M4 17H8L16 7H20M6 12H11M11 8L15 8M17 11L19 9L17 7"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  if (cell.kind === 'stairs') {
    return (
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-[3px] border border-amber-300/90 bg-amber-50/95 ${opacityClass}`}
      >
        <div
          className="flex h-[72%] w-[72%] flex-col justify-between"
          style={{ transform: `rotate(${rot}deg)` }}
        >
          <span className="h-[2px] w-full rounded bg-amber-700/80" />
          <span className="h-[2px] w-full rounded bg-amber-700/80" />
          <span className="h-[2px] w-full rounded bg-amber-700/80" />
          <span className="h-[2px] w-full rounded bg-amber-700/80" />
        </div>
      </div>
    );
  }

  if (cell.kind === 'elevator') {
    return (
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-[3px] border border-indigo-300/90 bg-indigo-50/95 ${opacityClass}`}
      >
        <span className="font-mono-tabular text-[9px] font-bold tracking-tight text-indigo-700">
          LIFT
        </span>
      </div>
    );
  }

  if (cell.kind === 'gate') {
    return (
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-[2px] bg-sky-100/85 ${opacityClass}`}
      >
        <div
          className="flex h-[70%] w-[76%] items-center justify-evenly"
          style={{ transform: `rotate(${rot}deg)` }}
        >
          <span className="h-[2.5px] w-full rounded-full bg-rose-500/85" />
          <span className="mx-[1px] h-[6px] w-[2px] shrink-0 rounded bg-slate-700" />
          <span className="h-[2.5px] w-full rounded-full bg-emerald-500/85" />
        </div>
      </div>
    );
  }

  if (cell.kind === 'exit') {
    return (
      <div
        className={`flex h-full w-full items-center justify-center rounded-[4px] border border-emerald-500/90 bg-emerald-600 text-[11px] font-bold text-white shadow-xs ${opacityClass}`}
      >
        {cell.exitLabel ?? 'A'}
      </div>
    );
  }

  if (cell.kind === 'psd') {
    const isVert = rot === 90 || rot === 270;
    return (
      <div
        className={`flex h-full w-full items-center justify-center rounded-[2px] bg-emerald-50/75 ${opacityClass}`}
      >
        <span
          className={`rounded-full bg-emerald-500/90 ${
            isVert ? 'h-[88%] w-[3.5px]' : 'h-[3.5px] w-[88%]'
          }`}
        />
      </div>
    );
  }

  return null;
}

export const StationInteriorEditorModal: React.FC<
  StationInteriorEditorModalProps
> = ({ station, servingLines, onClose, onApply }) => {
  const [layout, setLayout] = useState<StationInteriorLayout>(() =>
    cloneLayout(getInitialStationInteriorLayout(station, servingLines))
  );
  const [history, setHistory] = useState<StationInteriorLayout[]>([]);
  const [activeFloor, setActiveFloor] = useState<StationFloorId>('B2');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [cutawayMode, setCutawayMode] = useState<StationCutawayMode>('all');
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [showGhost, setShowGhost] = useState(true);
  const [activeBrush, setActiveBrush] = useState<BrushTool>('paid-floor');
  const [brushRotation, setBrushRotation] = useState<0 | 90 | 180 | 270>(0);
  const [selectedLineId, setSelectedLineId] = useState<string>(
    servingLines[0]?.id ?? 'line-a'
  );
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(
    null
  );
  const [rectAnchor, setRectAnchor] = useState<{ x: number; y: number } | null>(
    null
  );
  const isPaintingRef = useRef(false);
  const paintModeRef = useRef<'paint' | 'erase'>('paint');

  const lineColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of servingLines) map.set(l.id, l.color);
    return map;
  }, [servingLines]);

  const floorOrder = useMemo<StationFloorId[]>(
    () => (layout.hasB3 ? ['B1', 'B2', 'B3'] : ['B1', 'B2']),
    [layout.hasB3]
  );

  const currentFloor = layout.floors[activeFloor] ?? makeEmptyFloor();
  const adjacentFloorId = useMemo<StationFloorId | null>(() => {
    if (activeFloor === 'B1') return 'B2';
    if (activeFloor === 'B2') return 'B1';
    return 'B2';
  }, [activeFloor]);
  const ghostFloor = adjacentFloorId ? layout.floors[adjacentFloorId] : undefined;

  const metrics = useMemo(
    () => evaluateStationInterior(layout, station),
    [layout, station]
  );

  const pushHistory = useCallback((prev: StationInteriorLayout) => {
    setHistory((h) => [...h.slice(-24), cloneLayout(prev)]);
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const last = h[h.length - 1];
      setLayout(last);
      return h.slice(0, -1);
    });
  }, []);

  const applySingleCell = useCallback(
    (x: number, y: number, forceErase = false) => {
      setLayout((prev) => {
        const fl = prev.floors[activeFloor] ?? makeEmptyFloor();
        const k = cellKey(x, y);
        const nextCells = { ...fl.cells };

        if (forceErase || activeBrush === 'erase') {
          if (!nextCells[k]) return prev;
          delete nextCells[k];
        } else {
          const nextCell: StationInteriorCell = {
            kind: activeBrush,
            rotation: brushRotation,
            ...(activeBrush === 'track' ? { lineId: selectedLineId } : {}),
            ...(activeBrush === 'exit' ? { exitLabel: 'A' } : {}),
          };
          nextCells[k] = nextCell;
        }

        const updated: StationInteriorLayout = {
          ...prev,
          floors: {
            ...prev.floors,
            [activeFloor]: { ...fl, cells: nextCells },
          },
        };
        return activeBrush === 'exit' || forceErase
          ? normalizeExitLabels(updated)
          : updated;
      });
    },
    [activeBrush, activeFloor, brushRotation, selectedLineId]
  );

  const applyRectFill = useCallback(
    (x0: number, y0: number, x1: number, y1: number) => {
      if (activeBrush !== 'floor' && activeBrush !== 'paid-floor') return;
      const minX = Math.min(x0, x1);
      const maxX = Math.max(x0, x1);
      const minY = Math.min(y0, y1);
      const maxY = Math.max(y0, y1);
      setLayout((prev) => {
        const fl = prev.floors[activeFloor] ?? makeEmptyFloor();
        const nextCells = { ...fl.cells };
        for (let y = minY; y <= maxY; y += 1) {
          for (let x = minX; x <= maxX; x += 1) {
            nextCells[cellKey(x, y)] = { kind: activeBrush };
          }
        }
        return {
          ...prev,
          floors: {
            ...prev.floors,
            [activeFloor]: { ...fl, cells: nextCells },
          },
        };
      });
    },
    [activeBrush, activeFloor]
  );

  useEffect(() => {
    const onPointerUp = () => {
      if (rectAnchor && hoverCell && (activeBrush === 'floor' || activeBrush === 'paid-floor')) {
        applyRectFill(rectAnchor.x, rectAnchor.y, hoverCell.x, hoverCell.y);
      }
      isPaintingRef.current = false;
      setRectAnchor(null);
    };
    window.addEventListener('mouseup', onPointerUp);
    return () => window.removeEventListener('mouseup', onPointerUp);
  }, [activeBrush, applyRectFill, hoverCell, rectAnchor]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'r' || e.key === 'R') {
        setBrushRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270));
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, onClose]);

  const handleApplyTemplate = (templateId: StationInteriorTemplateId) => {
    pushHistory(layout);
    const next = buildStationInteriorTemplate(
      templateId,
      servingLines.map((l) => l.id),
      Boolean(station.hasPlatformScreenDoors)
    );
    setLayout(next);
    if (templateId === 'cross-transfer' && activeFloor === 'B1') {
      setActiveFloor('B2');
    }
  };

  const handleToggleB3 = () => {
    pushHistory(layout);
    setLayout((prev) => {
      if (prev.hasB3) {
        if (activeFloor === 'B3') setActiveFloor('B2');
        const nextFloors = { ...prev.floors };
        delete nextFloors.B3;
        return { ...prev, hasB3: false, floors: nextFloors };
      }
      return {
        ...prev,
        hasB3: true,
        floors: {
          ...prev.floors,
          B3: prev.floors.B3 ?? makeEmptyFloor(),
        },
      };
    });
  };

  const handleClearFloor = () => {
    pushHistory(layout);
    setLayout((prev) => ({
      ...prev,
      floors: {
        ...prev.floors,
        [activeFloor]: makeEmptyFloor(currentFloor.cols, currentFloor.rows),
      },
    }));
  };

  const handleSave = () => {
    const normalized = normalizeExitLabels(layout);
    const finalMetrics = evaluateStationInterior(normalized, station);
    const inferredPlatform = inferPlatformLayoutType(finalMetrics);
    const patch: Partial<MetroStation> = {
      interiorLayout: normalized,
      interiorMetrics: finalMetrics,
      ...(inferredPlatform ? { platformType: inferredPlatform } : {}),
      ...(finalMetrics.hasFullPsdCoverage ? { hasPlatformScreenDoors: true } : {}),
    };
    onApply(station.id, patch, finalMetrics);
    onClose();
  };

  const isInRectPreview = (x: number, y: number): boolean => {
    if (!rectAnchor || !hoverCell) return false;
    return (
      x >= Math.min(rectAnchor.x, hoverCell.x) &&
      x <= Math.max(rectAnchor.x, hoverCell.x) &&
      y >= Math.min(rectAnchor.y, hoverCell.y) &&
      y <= Math.max(rectAnchor.y, hoverCell.y)
    );
  };

  const pairBreakdownEntries = useMemo(() => {
    return Object.entries(metrics.linePairTransferMinutes).map(([key, min]) => {
      const [aId, bId] = key.split('|');
      const la = servingLines.find((l) => l.id === aId);
      const lb = servingLines.find((l) => l.id === bId);
      return {
        key,
        nameA: la?.name ?? '線路 A',
        colorA: la?.color ?? '#64748b',
        nameB: lb?.name ?? '線路 B',
        colorB: lb?.color ?? '#64748b',
        minutes: min,
      };
    });
  }, [metrics.linePairTransferMinutes, servingLines]);

  return (
    <div
      className={`fixed inset-0 z-[1200] flex flex-col ${
        viewMode === '3d'
          ? 'bg-[#e8edf3]'
          : 'bg-slate-100/75 backdrop-blur-xl'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`${station.name} 站內月台設計器`}
    >
      {/* 頂部工具列 */}
      <header
        className={`flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 px-4 ${
          viewMode === '3d' ? 'bg-white' : 'mf-glass'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <LayoutGrid className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold text-slate-900">
                {station.name} · 站內月台設計器
              </h2>
              <span className="shrink-0 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 whitespace-nowrap">
                {metrics.detectedLayoutLabel}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <span className="whitespace-nowrap">網格 1 格 = {INTERIOR_CELL_METERS}m × {INTERIOR_CELL_METERS}m</span>
              {servingLines.map((ln) => (
                <span
                  key={ln.id}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-[1px] text-[10px] font-semibold text-white whitespace-nowrap"
                  style={{ backgroundColor: ln.color }}
                >
                  {ln.name}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* 2D 編輯 / 3D 建模 切換膠囊 + 預設模板 */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-full border border-slate-300/90 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '2d'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>2D 編輯</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '3d'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              <span>3D 建模</span>
            </button>
          </div>

          <div className="hidden items-center gap-1 rounded-full border border-slate-200/90 bg-white/90 p-1 xl:flex">
            <span className="px-2 text-[10px] font-semibold text-slate-400 whitespace-nowrap">
              預設模板
            </span>
            {TEMPLATE_OPTIONS.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleApplyTemplate(tpl.id)}
                className="h-6 rounded-full px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-900 hover:text-white whitespace-nowrap cursor-pointer"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            title="復原 (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClearFloor}
            title={`清空 ${activeFloor} 樓層`}
            className="flex h-8 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>清空本層</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex h-8 items-center gap-1.5 rounded-full bg-slate-900 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>套用並回寫營運</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉站內編輯器"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* 主編輯工作區 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左側：樓層切換 + 上下層陰影參考 + 線路槽位選擇 */}
        <aside
          className={`flex w-52 shrink-0 flex-col gap-3 border-r border-slate-200/80 p-3 ${
            viewMode === '3d' ? 'bg-white' : 'bg-white/75 backdrop-blur-md'
          }`}
        >
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                樓層結構
              </span>
              <button
                type="button"
                onClick={handleToggleB3}
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                {layout.hasB3 ? '移除 B3' : '新增 B3 層'}
              </button>
            </div>
            <div className="space-y-1.5">
              {floorOrder.map((fid) => {
                const active = activeFloor === fid;
                const fl = layout.floors[fid];
                const cellCount = fl ? Object.keys(fl.cells).length : 0;
                return (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setActiveFloor(fid)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition-all cursor-pointer ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                        : 'border-slate-200/90 bg-white/90 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-mono-tabular text-xs font-bold">
                        {FLOOR_LABELS[fid].short} · {FLOOR_LABELS[fid].name}
                      </div>
                      <div
                        className={`text-[10px] ${
                          active ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {cellCount} 格設施
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowGhost((v) => !v)}
            className={`flex items-center justify-between rounded-xl border px-2.5 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
              showGhost
                ? 'border-sky-200 bg-sky-50/90 text-sky-800'
                : 'border-slate-200 bg-white/80 text-slate-500'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              {showGhost ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
              參考上下層陰影
            </span>
            <span className="font-mono-tabular text-[10px]">
              {adjacentFloorId ?? '-'}
            </span>
          </button>

          {/* 筆刷旋轉 */}
          <div className="rounded-xl border border-slate-200/80 bg-white/85 p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-600">
                設施方向
              </span>
              <span className="font-mono-tabular text-[10px] text-slate-400">
                {brushRotation}°
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                setBrushRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))
              }
              className="flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 cursor-pointer"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>順時針旋轉 90° (R)</span>
            </button>
          </div>

          {/* 軌道槽位線路顏色選擇 */}
          <div className="rounded-xl border border-slate-200/80 bg-white/85 p-2.5">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-600">
              軌道對應線路
            </div>
            <div className="space-y-1">
              {(servingLines.length > 0
                ? servingLines
                : [{ id: 'line-a', name: '預留主線', color: '#475569' }]
              ).map((ln) => {
                const active = selectedLineId === ln.id;
                return (
                  <button
                    key={ln.id}
                    type="button"
                    onClick={() => {
                      setSelectedLineId(ln.id);
                      setActiveBrush('track');
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-slate-900 bg-slate-50 text-slate-900'
                        : 'border-slate-200/70 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: ln.color }}
                    />
                    <span className="truncate">{ln.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-auto rounded-xl border border-slate-200/70 bg-slate-50/90 p-2 text-[10px] leading-relaxed text-slate-500">
            左鍵點擊或拖曳擺放（地板支援拉矩形）；右鍵快速擦除；按 <kbd className="rounded border border-slate-300 bg-white px-1 font-mono">R</kbd> 旋轉方向。
          </div>
        </aside>

        {/* 中央畫布：2D 藍圖編輯器 / 3D 立體建築剖面模型 */}
        <main
          className={`relative flex min-w-0 flex-1 flex-col items-center justify-center ${
            viewMode === '3d'
              ? 'overflow-hidden bg-[#e8edf3]'
              : 'overflow-auto bg-[#f1f4f8] p-5 pb-20'
          }`}
        >
          {viewMode === '3d' ? (
            <>
              <StationInterior3DView
                layout={layout}
                activeFloor={activeFloor}
                servingLines={servingLines}
                cutawayMode={cutawayMode}
                resetCameraSignal={resetCameraSignal}
              />

              {/* 底部極簡剖面檢視控制條（實色表面避免 WebGL 上覆蓋毛玻璃） */}
              <div className="fixed bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1.5 shadow-lg">
                {(
                  [
                    { id: 'all', label: '全部樓層剖面' },
                    { id: 'ghost-upper', label: '上層半透明' },
                    { id: 'single', label: `僅顯示 ${activeFloor}` },
                  ] as Array<{ id: StationCutawayMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setCutawayMode(mode.id)}
                    className={`h-8 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      cutawayMode === mode.id
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
                <span className="mx-0.5 h-5 w-px bg-slate-200" />
                <button
                  type="button"
                  onClick={() => setResetCameraSignal((n) => n + 1)}
                  className="flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重置視角</span>
                </button>
                <span className="hidden pl-2 pr-1 text-[10px] text-slate-400 md:inline whitespace-nowrap">
                  左鍵旋轉 · 右鍵平移 · 滾輪縮放
                </span>
              </div>
            </>
          ) : (
            <>
          <div
            className="select-none rounded-2xl border border-slate-200/90 bg-white p-3 shadow-sm"
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-slate-500">
              <span className="font-semibold text-slate-700">
                {activeFloor} · {FLOOR_LABELS[activeFloor].name}
              </span>
              <span>
                {activeBrush === 'erase'
                  ? '右鍵或左鍵擦除格子'
                  : INTERIOR_TILE_META[activeBrush].hint}
              </span>
            </div>

            <div
              className="grid gap-[1px] rounded-lg border border-slate-200 bg-slate-200/70 p-[1px]"
              style={{
                gridTemplateColumns: `repeat(${INTERIOR_GRID_COLS}, minmax(26px, 34px))`,
                gridTemplateRows: `repeat(${INTERIOR_GRID_ROWS}, minmax(26px, 34px))`,
              }}
            >
              {Array.from({ length: INTERIOR_GRID_ROWS }).map((_, y) =>
                Array.from({ length: INTERIOR_GRID_COLS }).map((__, x) => {
                  const key = cellKey(x, y);
                  const cell = currentFloor.cells[key];
                  const ghostCell = showGhost ? ghostFloor?.cells[key] : undefined;
                  const rectPreview = isInRectPreview(x, y);
                  const isHovered = hoverCell?.x === x && hoverCell?.y === y;

                  return (
                    <div
                      key={key}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pushHistory(layout);
                        if (e.button === 2 || activeBrush === 'erase') {
                          isPaintingRef.current = true;
                          paintModeRef.current = 'erase';
                          applySingleCell(x, y, true);
                          return;
                        }
                        if (activeBrush === 'floor' || activeBrush === 'paid-floor') {
                          setRectAnchor({ x, y });
                          setHoverCell({ x, y });
                          return;
                        }
                        isPaintingRef.current = true;
                        paintModeRef.current = 'paint';
                        applySingleCell(x, y, false);
                      }}
                      onMouseEnter={() => {
                        setHoverCell({ x, y });
                        if (isPaintingRef.current) {
                          applySingleCell(x, y, paintModeRef.current === 'erase');
                        }
                      }}
                      className={`relative flex aspect-square cursor-crosshair items-center justify-center bg-[#f9fafb] transition-colors ${
                        rectPreview
                          ? 'ring-1 ring-inset ring-sky-500/80 bg-sky-100/70'
                          : isHovered
                          ? 'ring-1 ring-inset ring-slate-900/45'
                          : ''
                      }`}
                    >
                      {/* 上下層半透明參考陰影 */}
                      {ghostCell && !cell && (
                        <div className="absolute inset-0">
                          {renderCellVisual(ghostCell, lineColorMap, true)}
                        </div>
                      )}
                      {/* 當前層實體設施 */}
                      {cell && (
                        <div className="absolute inset-0">
                          {renderCellVisual(cell, lineColorMap, false)}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 底部懸浮設施筆刷工具列 */}
          <div className="mf-glass fixed bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-slate-200/90 px-2.5 py-1.5 shadow-lg">
            {BRUSH_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeBrush === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveBrush(item.id)}
                  title={
                    item.id === 'erase'
                      ? '擦除設施（或直接右鍵點擊）'
                      : INTERIOR_TILE_META[item.id].hint
                  }
                  className={`flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? item.id === 'erase'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </div>
            </>
          )}
        </main>

        {/* 右側：即時營運指標與造價評估 */}
        <aside
          className={`flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-l border-slate-200/80 p-3.5 ${
            viewMode === '3d' ? 'bg-white' : 'bg-white/80 backdrop-blur-md'
          }`}
        >
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              即時營運評估
            </h3>
            <p className="mt-0.5 text-[10px] text-slate-500">
              套用後直接影響本站擁擠度、換乘時間與維護費
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
              <div className="text-[10px] text-slate-500">通行容量倍率</div>
              <div
                className={`font-mono-tabular mt-0.5 text-lg font-bold ${
                  metrics.capacityBonusFactor >= 1.2
                    ? 'text-emerald-600'
                    : metrics.capacityBonusFactor < 0.95
                    ? 'text-rose-600'
                    : 'text-slate-900'
                }`}
              >
                {metrics.capacityBonusFactor.toFixed(2)}×
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
              <div className="text-[10px] text-slate-500">
                {pairBreakdownEntries.length > 0 ? '換乘步行時間' : '進站步行時間'}
              </div>
              <div className="font-mono-tabular mt-0.5 text-lg font-bold text-slate-900">
                {metrics.estimatedTransferMinutes.toFixed(1)}
                <span className="ml-0.5 text-[11px] font-normal text-slate-500">
                  分
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
              <div className="text-[10px] text-slate-500">建造估價</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-bold text-slate-900">
                ¥{metrics.estimatedBuildCostYi.toFixed(2)} 億
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
              <div className="text-[10px] text-slate-500">每日維護費</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-bold text-slate-900">
                ¥{metrics.estimatedDailyMaintWan.toFixed(1)} 萬
              </div>
            </div>
          </div>

          {pairBreakdownEntries.length > 0 && (
            <div className="rounded-xl border border-sky-100 bg-sky-50/70 p-2.5 space-y-1.5">
              <div className="text-[10px] font-semibold text-sky-800">
                各線路換乘實測距離換算
              </div>
              {pairBreakdownEntries.map((entry) => (
                <div
                  key={entry.key}
                  className="flex items-center justify-between text-[11px]"
                >
                  <span className="flex min-w-0 items-center gap-1 truncate text-slate-700">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.colorA }}
                    />
                    <span className="truncate">{entry.nameA}</span>
                    <span className="text-slate-400">↔</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.colorB }}
                    />
                    <span className="truncate">{entry.nameB}</span>
                  </span>
                  <span className="font-mono-tabular shrink-0 font-semibold text-sky-800">
                    {entry.minutes.toFixed(1)}m
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-slate-200/80 bg-white p-2.5 space-y-1.5">
            <div className="text-[10px] font-semibold text-slate-500">
              空間與設施統計
            </div>
            <div className="space-y-1 text-[11px]">
              {[
                { label: '總建築面積', val: `${metrics.totalAreaCells * 16} m²` },
                { label: '站廳 / 站台格', val: `${metrics.concourseAreaCells} / ${metrics.platformAreaCells}` },
                { label: '軌道槽位', val: `${metrics.trackCellCount} 格` },
                { label: '電扶梯 / 樓梯', val: `${metrics.escalatorCount} / ${metrics.stairsCount}` },
                { label: '無障礙垂梯', val: `${metrics.elevatorCount} 部` },
                { label: '進出站閘機', val: `${metrics.gateCount} 組` },
                { label: '地面出入口', val: `${metrics.exitCount} 口` },
                { label: '安全屏蔽門', val: `${metrics.psdCount} 格` },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between text-slate-600"
                >
                  <span>{row.label}</span>
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {row.val}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {metrics.hasFullPsdCoverage && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-2.5 py-2 text-[10px] leading-snug text-emerald-800">
              已偵測到屏蔽門完整覆蓋（≥16 格），套用後自動啟用本站 PSD 防護並消除異物侵入風險。
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
