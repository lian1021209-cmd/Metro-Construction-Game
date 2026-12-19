import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Box,
  DoorOpen,
  Eraser,
  Footprints,
  GitBranch,
  GitFork,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  MousePointer2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Spline,
  Square,
  SquareDashed,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  EconomyMode,
  FreeformStationLayout,
  MetroLine,
  MetroStation,
  StationFloorId,
  StationInteriorMetrics,
} from '../types/metro';
import {
  buildFreeformTemplate,
  cloneFreeformLayout,
  evaluateFreeformStation,
  getInitialFreeformLayout,
  inferPlatformTypeFromFreeform,
  normalizeFreeformExitLabels,
  type FreeformTemplateId,
} from '../utils/stationInteriorFreeform';
import type { StationCutawayMode } from '../utils/station3dBuilder';
import {
  StationInterior3DEditor,
  type SelectedStationEntity,
  type Station3DTool,
} from './StationInterior3DEditor';
import { StationInterior2DSvgView } from './StationInterior2DSvgView';

interface StationInteriorEditorModalProps {
  station: MetroStation;
  servingLines: MetroLine[];
  fundsYi: number;
  economyMode: EconomyMode;
  onClose: () => void;
  onApply: (
    stationId: string,
    patch: Partial<MetroStation>,
    metrics: StationInteriorMetrics,
    netCostDeltaYi: number
  ) => boolean;
}

const TEMPLATE_OPTIONS: Array<{ id: FreeformTemplateId; label: string }> = [
  { id: 'island', label: '標準島式' },
  { id: 'side', label: '側式雙台' },
  { id: 'double-island', label: '雙島四線' },
  { id: 'y-hub', label: 'Y 型斜角' },
  { id: 'cross-transfer', label: '十字換乘' },
];

const FLOOR_LABELS: Record<StationFloorId, { short: string; name: string; depth: string }> = {
  B1: { short: 'B1', name: '站廳層', depth: '0m' },
  B2: { short: 'B2', name: '站台層', depth: '-6m' },
  B3: { short: 'B3', name: '換乘層', depth: '-12m' },
};

const TOOL_GROUPS: Array<{
  label: string;
  items: Array<{
    id: Station3DTool;
    label: string;
    hint: string;
    icon: React.FC<{ className?: string }>;
  }>;
}> = [
  {
    label: '操作',
    items: [
      { id: 'select', label: '選取', hint: '點擊物件調整角度、長度或刪除', icon: MousePointer2 },
      { id: 'delete', label: '刪除', hint: '點擊任意 3D 構件直接移除', icon: Eraser },
    ],
  },
  {
    label: '自由地板',
    items: [
      { id: 'slab-concourse', label: '站廳', hint: '逐點拉出任意多邊形站廳地板', icon: Square },
      { id: 'slab-paid', label: '付費區', hint: '標記閘機內付費區地板', icon: SquareDashed },
      { id: 'slab-platform', label: '站台', hint: '自由拉出弧形、斜角或 Y 型站台', icon: Layers },
    ],
  },
  {
    label: '軌道與道岔',
    items: [
      { id: 'track', label: '樣條軌', hint: '自由點擊控制點拉出連續曲線軌道', icon: Spline },
      { id: 'switch-single', label: '單渡線', hint: '移至兩軌之間自動貼合 S 型單渡線', icon: GitBranch },
      { id: 'switch-scissors', label: '剪刀線', hint: '移至兩軌之間自動貼合 X 型剪刀渡線', icon: GitFork },
      { id: 'switch-turnout', label: '道岔', hint: '在相鄰軌道間拉出分叉聯絡線', icon: GitBranch },
    ],
  },
  {
    label: '立體設施',
    items: [
      { id: 'escalator', label: '電扶梯', hint: '跨層傾斜電扶梯（Q/E 微調角度）', icon: ArrowDownUp },
      { id: 'stairs', label: '樓梯', hint: '跨層混凝土階梯', icon: Footprints },
      { id: 'elevator', label: '垂梯', hint: '玻璃電梯井道', icon: Box },
      { id: 'gate', label: '閘機', hint: '兩點拉出任意角度閘機陣列', icon: LayoutGrid },
      { id: 'exit', label: '出入口', hint: '放置 A/B/C/D 地面出入口', icon: DoorOpen },
      { id: 'psd', label: '屏蔽門', hint: '兩點拉出帶路線色燈帶屏蔽門', icon: ShieldCheck },
      { id: 'wall', label: '牆體', hint: '兩點拉出清水混凝土隔牆', icon: Square },
    ],
  },
];

export const StationInteriorEditorModal: React.FC<StationInteriorEditorModalProps> = ({
  station,
  servingLines,
  fundsYi,
  economyMode,
  onClose,
  onApply,
}) => {
  const initialLayout = useMemo<FreeformStationLayout>(
    () => getInitialFreeformLayout(station, servingLines),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [station.id]
  );

  const baselineCostYi = useMemo(
    () => evaluateFreeformStation(initialLayout, station).estimatedBuildCostYi,
    [initialLayout, station]
  );

  const [layout, setLayout] = useState<FreeformStationLayout>(() =>
    cloneFreeformLayout(initialLayout)
  );
  const [history, setHistory] = useState<FreeformStationLayout[]>([]);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [activeFloor, setActiveFloor] = useState<StationFloorId>('B2');
  const [cutawayMode, setCutawayMode] = useState<StationCutawayMode>('all');
  const [activeTool, setActiveTool] = useState<Station3DTool>('select');
  const [toolRotation, setToolRotation] = useState<number>(0);
  const [selectedLineId, setSelectedLineId] = useState<string>(
    servingLines[0]?.id ?? 'line-a'
  );
  const [selectedEntity, setSelectedEntity] = useState<SelectedStationEntity | null>(null);
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [inlineToast, setInlineToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setInlineToast(msg);
    window.setTimeout(() => {
      setInlineToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const floorOrder = useMemo<StationFloorId[]>(
    () => (layout.hasB3 ? ['B1', 'B2', 'B3'] : ['B1', 'B2']),
    [layout.hasB3]
  );

  const metrics = useMemo(
    () => evaluateFreeformStation(layout, station),
    [layout, station]
  );

  const netCostDeltaYi = useMemo(
    () => Number(Math.max(0, metrics.estimatedBuildCostYi - baselineCostYi).toFixed(2)),
    [metrics.estimatedBuildCostYi, baselineCostYi]
  );
  const enforceBudget = economyMode === 'business';
  const overBudget = enforceBudget && netCostDeltaYi > fundsYi + 0.005;

  const commitLayout = useCallback(
    (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => {
      setLayout((prev) => {
        setHistory((h) => [...h.slice(-24), cloneFreeformLayout(prev)]);
        return normalizeFreeformExitLabels(updater(prev));
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const last = h[h.length - 1];
      setLayout(last);
      return h.slice(0, -1);
    });
  }, []);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedEntity) return;
    commitLayout((prev) => ({
      ...prev,
      slabs:
        selectedEntity.type === 'slab'
          ? prev.slabs.filter((x) => x.id !== selectedEntity.id)
          : prev.slabs,
      tracks:
        selectedEntity.type === 'track'
          ? prev.tracks.filter((x) => x.id !== selectedEntity.id)
          : prev.tracks,
      switches:
        selectedEntity.type === 'switch'
          ? prev.switches.filter((x) => x.id !== selectedEntity.id)
          : selectedEntity.type === 'track'
          ? prev.switches.filter(
              (x) => x.trackAId !== selectedEntity.id && x.trackBId !== selectedEntity.id
            )
          : prev.switches,
      fixtures:
        selectedEntity.type === 'fixture'
          ? prev.fixtures.filter((x) => x.id !== selectedEntity.id)
          : prev.fixtures,
    }));
    setSelectedEntity(null);
  }, [commitLayout, selectedEntity]);

  // Global keyboard shortcuts: Q/E/R rotate (Shift = 15° snap), Delete removes, Ctrl+Z undoes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const step = e.shiftKey ? 15 : 1;
      if (e.key === 'q' || e.key === 'Q') {
        if (selectedEntity?.type === 'fixture') {
          setLayout((prev) => ({
            ...prev,
            fixtures: prev.fixtures.map((f) =>
              f.id === selectedEntity.id
                ? { ...f, rotation: (f.rotation - step + 360) % 360 }
                : f
            ),
          }));
        } else {
          setToolRotation((r) => (r - step + 360) % 360);
        }
      } else if (e.key === 'e' || e.key === 'E' || e.key === 'r' || e.key === 'R') {
        const rotStep = e.key === 'r' || e.key === 'R' ? (e.shiftKey ? 45 : 15) : step;
        if (selectedEntity?.type === 'fixture') {
          setLayout((prev) => ({
            ...prev,
            fixtures: prev.fixtures.map((f) =>
              f.id === selectedEntity.id
                ? { ...f, rotation: (f.rotation + rotStep) % 360 }
                : f
            ),
          }));
        } else {
          setToolRotation((r) => (r + rotStep) % 360);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEntity) {
        e.preventDefault();
        handleDeleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'Escape') {
        if (selectedEntity) setSelectedEntity(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDeleteSelected, handleUndo, onClose, selectedEntity]);

  const handleApplyTemplate = (tplId: FreeformTemplateId) => {
    setHistory((h) => [...h.slice(-24), cloneFreeformLayout(layout)]);
    const next = buildFreeformTemplate(
      tplId,
      servingLines.map((l) => l.id),
      Boolean(station.hasPlatformScreenDoors)
    );
    setLayout(next);
    setSelectedEntity(null);
    if (tplId === 'y-hub' || tplId === 'cross-transfer') {
      setActiveFloor('B2');
    }
    showToast(`已套用「${TEMPLATE_OPTIONS.find((t) => t.id === tplId)?.label}」3D 模板`);
  };

  const handleToggleB3 = () => {
    commitLayout((prev) => {
      if (prev.hasB3) {
        if (activeFloor === 'B3') setActiveFloor('B2');
        return {
          ...prev,
          hasB3: false,
          slabs: prev.slabs.filter((s) => s.floor !== 'B3'),
          tracks: prev.tracks.filter((t) => t.floor !== 'B3'),
          switches: prev.switches.filter((sw) => sw.floor !== 'B3'),
          fixtures: prev.fixtures.filter((f) => f.floor !== 'B3'),
        };
      }
      return { ...prev, hasB3: true };
    });
  };

  const handleClearFloor = () => {
    commitLayout((prev) => ({
      ...prev,
      slabs: prev.slabs.filter((s) => s.floor !== activeFloor),
      tracks: prev.tracks.filter((t) => t.floor !== activeFloor),
      switches: prev.switches.filter((sw) => sw.floor !== activeFloor),
      fixtures: prev.fixtures.filter((f) => f.floor !== activeFloor),
    }));
    setSelectedEntity(null);
  };

  const handleSave = () => {
    if (overBudget) {
      showToast(`經費不足：擴建需額外 ¥${netCostDeltaYi.toFixed(2)} 億，目前可用 ¥${fundsYi.toFixed(2)} 億`);
      return;
    }
    const normalized = normalizeFreeformExitLabels(layout);
    const finalMetrics = evaluateFreeformStation(normalized, station);
    const inferredPlatform = inferPlatformTypeFromFreeform(finalMetrics);
    const patch: Partial<MetroStation> = {
      interiorLayout: {
        floors: station.interiorLayout?.floors ?? {},
        hasB3: normalized.hasB3,
        freeform: normalized,
      },
      interiorMetrics: finalMetrics,
      ...(inferredPlatform ? { platformType: inferredPlatform } : {}),
      ...(finalMetrics.hasFullPsdCoverage ? { hasPlatformScreenDoors: true } : {}),
    };
    const ok = onApply(station.id, patch, finalMetrics, netCostDeltaYi);
    if (ok) onClose();
  };

  const selectedFixture =
    selectedEntity?.type === 'fixture'
      ? layout.fixtures.find((f) => f.id === selectedEntity.id) ?? null
      : null;
  const selectedTrack =
    selectedEntity?.type === 'track'
      ? layout.tracks.find((t) => t.id === selectedEntity.id) ?? null
      : null;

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
      className="fixed inset-0 z-[1200] flex flex-col bg-[#eaeef2]"
      role="dialog"
      aria-modal="true"
      aria-label={`${station.name} 3D 站內工程設計器`}
    >
      {/* 頂部實色極簡工程列（絕不在 WebGL 上使用 backdrop-blur） */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Box className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold text-slate-900">
                {station.name} · 3D 站內設計器
              </h2>
              <span className="shrink-0 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 whitespace-nowrap">
                {metrics.detectedLayoutLabel}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
              <span className="whitespace-nowrap">無限延伸 3D 畫布 · 1:1 公尺比例</span>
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

        {/* 3D 建模（預設） / 2D 藍圖（輔助） */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-full border border-slate-300 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '3d'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              <span>3D 建模</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '2d'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              <span>2D 藍圖</span>
            </button>
          </div>

          <div className="hidden items-center gap-1 rounded-full border border-slate-200 bg-slate-50 p-1 xl:flex">
            {TEMPLATE_OPTIONS.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleApplyTemplate(tpl.id)}
                className="h-6 rounded-full px-2 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-900 hover:text-white whitespace-nowrap cursor-pointer"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* 可用資金狀態 */}
          <div
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold md:flex whitespace-nowrap ${
              !enforceBudget
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : overBudget
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {enforceBudget ? (
              <span>
                資金 ¥{Math.max(0, fundsYi).toFixed(2)} 億
                {netCostDeltaYi > 0 && ` · 本次 +¥${netCostDeltaYi.toFixed(2)} 億`}
              </span>
            ) : (
              <span>無限資金自由建造</span>
            )}
          </div>

          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            title="復原 (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClearFloor}
            title={`清空 ${activeFloor}`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={overBudget}
            className="flex h-8 items-center gap-1.5 rounded-full bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:bg-rose-400 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{overBudget ? '經費不足' : '套用並回寫'}</span>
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

      {/* 主工作區 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左側極簡控制欄 */}
        <aside className="flex w-48 shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-200 bg-white p-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                操作樓層平面
              </span>
              <button
                type="button"
                onClick={handleToggleB3}
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                {layout.hasB3 ? '移除 B3' : '新增 B3'}
              </button>
            </div>
            <div className="space-y-1.5">
              {floorOrder.map((fid) => {
                const active = activeFloor === fid;
                return (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setActiveFloor(fid)}
                    className={`flex w-full items-center justify-between rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-mono-tabular text-xs font-bold">
                        {FLOOR_LABELS[fid].short} · {FLOOR_LABELS[fid].name}
                      </div>
                      <div className={`text-[10px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                        高程 {FLOOR_LABELS[fid].depth}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 剖面顯示模式 */}
          <div>
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              剖面透視
            </div>
            <div className="grid grid-cols-1 gap-1">
              {(
                [
                  { id: 'all', label: '全部樓層剖面' },
                  { id: 'ghost-upper', label: '上層半透明透視' },
                  { id: 'single', label: `僅鎖定 ${activeFloor}` },
                ] as Array<{ id: StationCutawayMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCutawayMode(m.id)}
                  className={`h-7 rounded-lg border px-2 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                    cutawayMode === m.id
                      ? 'border-sky-500 bg-sky-50 text-sky-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* 自由角度旋轉微調（0°–360°） */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700">放置角度</span>
              <span className="font-mono-tabular font-bold text-slate-900">
                {selectedFixture ? Math.round(selectedFixture.rotation) : toolRotation}°
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={selectedFixture ? selectedFixture.rotation : toolRotation}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (selectedFixture) {
                  setLayout((prev) => ({
                    ...prev,
                    fixtures: prev.fixtures.map((f) =>
                      f.id === selectedFixture.id ? { ...f, rotation: val } : f
                    ),
                  }));
                } else {
                  setToolRotation(val);
                }
              }}
              className="w-full accent-slate-900"
            />
            <div className="mt-1 flex justify-between gap-1">
              {[0, 30, 45, 90].map((deg) => (
                <button
                  key={deg}
                  type="button"
                  onClick={() => {
                    if (selectedFixture) {
                      setLayout((prev) => ({
                        ...prev,
                        fixtures: prev.fixtures.map((f) =>
                          f.id === selectedFixture.id ? { ...f, rotation: deg } : f
                        ),
                      }));
                    } else {
                      setToolRotation(deg);
                    }
                  }}
                  className="flex-1 rounded border border-slate-200 bg-white py-0.5 font-mono-tabular text-[10px] text-slate-600 hover:bg-slate-900 hover:text-white cursor-pointer"
                >
                  {deg}°
                </button>
              ))}
            </div>
          </div>

          {/* 軌道／屏蔽門對應線路 */}
          <div className="rounded-xl border border-slate-200 bg-white p-2.5">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              軌道對應線路
            </div>
            <div className="space-y-1">
              {(servingLines.length > 0
                ? servingLines
                : [{ id: 'line-a', name: '預留主線', color: '#0284c7' }]
              ).map((ln) => (
                <button
                  key={ln.id}
                  type="button"
                  onClick={() => setSelectedLineId(ln.id)}
                  className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                    selectedLineId === ln.id
                      ? 'border-slate-900 bg-slate-50 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: ln.color }}
                  />
                  <span className="truncate">{ln.name}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setResetCameraSignal((n) => n + 1)}
            className="mt-auto flex h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重置 3D 視角</span>
          </button>

          <div className="text-[10px] leading-relaxed text-slate-400">
            左鍵旋轉／點擊操作 · 右鍵平移 · 滾輪縮放 · Q/E 微調 1°（Shift 15°）
          </div>
        </aside>

        {/* 中央全螢幕 3D 直接編輯器 / 2D 藍圖 */}
        <main className="relative min-w-0 flex-1 overflow-hidden">
          {viewMode === '3d' ? (
            <StationInterior3DEditor
              layout={layout}
              activeFloor={activeFloor}
              servingLines={servingLines}
              cutawayMode={cutawayMode}
              activeTool={activeTool}
              selectedLineId={selectedLineId}
              toolRotation={toolRotation}
              selectedEntity={selectedEntity}
              enforceBudget={enforceBudget}
              availableBudgetYi={fundsYi}
              baselineCostYi={baselineCostYi}
              currentCostYi={metrics.estimatedBuildCostYi}
              resetCameraSignal={resetCameraSignal}
              onSelectEntity={setSelectedEntity}
              onCommitLayout={commitLayout}
              onNotify={showToast}
            />
          ) : (
            <StationInterior2DSvgView
              layout={layout}
              activeFloor={activeFloor}
              servingLines={servingLines}
              selectedId={selectedEntity?.id ?? null}
              onSelect={(id, type) => setSelectedEntity({ id, type })}
            />
          )}

          {/* 輕量提示 */}
          {inlineToast && (
            <div className="pointer-events-none absolute bottom-20 left-1/2 z-30 -translate-x-1/2 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-[11px] font-semibold text-slate-800 shadow-lg">
              {inlineToast}
            </div>
          )}

          {/* 底部實色浮動工具列 */}
          {viewMode === '3d' && (
            <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[96%] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border border-slate-300 bg-white px-2.5 py-1.5 shadow-lg">
              {TOOL_GROUPS.map((grp, gIdx) => (
                <React.Fragment key={grp.label}>
                  {gIdx > 0 && <span className="mx-0.5 h-6 w-px shrink-0 bg-slate-200" />}
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTool(item.id)}
                        title={item.hint}
                        className={`flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? item.id === 'delete'
                              ? 'bg-rose-600 text-white'
                              : 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
          )}
        </main>

        {/* 右側屬性與即時成本評估欄 */}
        <aside className="flex w-60 shrink-0 flex-col gap-3 overflow-y-auto border-l border-slate-200 bg-white p-3.5">
          {/* 選中物件屬性編輯 */}
          {selectedEntity && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-sky-900">
                  已選取：
                  {selectedEntity.type === 'slab'
                    ? '樓板多邊形'
                    : selectedEntity.type === 'track'
                    ? '樣條軌道'
                    : selectedEntity.type === 'switch'
                    ? '渡線／道岔'
                    : '站內設施'}
                </span>
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 hover:bg-rose-100 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  刪除
                </button>
              </div>

              {selectedFixture &&
                (selectedFixture.kind === 'wall' ||
                  selectedFixture.kind === 'psd' ||
                  selectedFixture.kind === 'gate') && (
                  <div>
                    <div className="flex justify-between text-[10px] text-slate-600">
                      <span>構件長度</span>
                      <span className="font-mono-tabular font-semibold">
                        {(selectedFixture.length ?? 10).toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={64}
                      step={0.5}
                      value={selectedFixture.length ?? 10}
                      onChange={(e) => {
                        const len = Number(e.target.value);
                        setLayout((prev) => ({
                          ...prev,
                          fixtures: prev.fixtures.map((f) =>
                            f.id === selectedFixture.id ? { ...f, length: len } : f
                          ),
                        }));
                      }}
                      className="w-full accent-sky-600"
                    />
                  </div>
                )}

              {selectedTrack && (
                <div className="space-y-1.5 text-[10px]">
                  <label className="flex items-center justify-between text-slate-700">
                    <span>起點拱形洞門</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTrack.hasStartPortal)}
                      onChange={(e) => {
                        setLayout((prev) => ({
                          ...prev,
                          tracks: prev.tracks.map((t) =>
                            t.id === selectedTrack.id
                              ? { ...t, hasStartPortal: e.target.checked }
                              : t
                          ),
                        }));
                      }}
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-700">
                    <span>終點拱形洞門</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTrack.hasEndPortal)}
                      onChange={(e) => {
                        setLayout((prev) => ({
                          ...prev,
                          tracks: prev.tracks.map((t) =>
                            t.id === selectedTrack.id
                              ? { ...t, hasEndPortal: e.target.checked }
                              : t
                          ),
                        }));
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              即時幾何與營運評估
            </h3>
            <p className="mt-0.5 text-[10px] text-slate-500">
              依實際 3D 面積、軌長與道岔數量精算
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2">
              <div className="text-[10px] text-slate-500">通行容量倍率</div>
              <div
                className={`font-mono-tabular mt-0.5 text-base font-bold ${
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
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2">
              <div className="text-[10px] text-slate-500">換乘／進站時間</div>
              <div className="font-mono-tabular mt-0.5 text-base font-bold text-slate-900">
                {metrics.estimatedTransferMinutes.toFixed(1)}
                <span className="ml-0.5 text-[10px] font-normal text-slate-500">分</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2">
              <div className="text-[10px] text-slate-500">土建造價估值</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-bold text-slate-900">
                ¥{metrics.estimatedBuildCostYi.toFixed(2)} 億
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2">
              <div className="text-[10px] text-slate-500">每日維護費</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-bold text-slate-900">
                ¥{metrics.estimatedDailyMaintWan.toFixed(1)} 萬
              </div>
            </div>
          </div>

          {pairBreakdownEntries.length > 0 && (
            <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-2.5 space-y-1">
              <div className="text-[10px] font-semibold text-sky-800">換乘步行距離換算</div>
              {pairBreakdownEntries.map((entry) => (
                <div key={entry.key} className="flex items-center justify-between text-[11px]">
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

          <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-1 text-[11px]">
            {[
              { label: '總樓板面積', val: `${metrics.totalAreaSqm ?? metrics.totalAreaCells * 16} m²` },
              { label: '軌道總長度', val: `${metrics.trackLengthMeters ?? 0} m` },
              { label: '渡線與道岔', val: `${metrics.switchCount ?? 0} 組` },
              { label: '電扶梯 / 樓梯', val: `${metrics.escalatorCount} / ${metrics.stairsCount}` },
              { label: '玻璃垂梯', val: `${metrics.elevatorCount} 部` },
              { label: '閘機陣列', val: `${metrics.gateCount} 組` },
              { label: '地面出入口', val: `${metrics.exitCount} 口` },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-slate-600">
                <span>{row.label}</span>
                <span className="font-mono-tabular font-semibold text-slate-900">{row.val}</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
