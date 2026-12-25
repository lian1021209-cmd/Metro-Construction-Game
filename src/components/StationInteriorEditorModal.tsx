import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Box,
  Compass,
  DoorOpen,
  Eraser,
  Eye,
  EyeOff,
  Flame,
  FlipHorizontal2,
  Footprints,
  Ghost,
  GitBranch,
  GitFork,
  Layers,
  LayoutGrid,
  Lock,
  Magnet,
  Map as MapIcon,
  Mountain,
  MousePointer2,
  PanelTop,
  Plus,
  Redo2,
  RotateCcw,
  Ruler,
  Save,
  Server,
  ShieldCheck,
  Shuffle,
  Spline,
  Square,
  SquareDashed,
  Ticket,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import type {
  EconomyMode,
  FloorDisplayState,
  FreeformStationLayout,
  MetroLine,
  MetroStation,
  StationFloorId,
  StationInteriorMetrics,
  TerrainDisplayMode,
  TerrainPreset,
  TerrainStyle,
} from '../types/metro';
import {
  EXTREME_BUILD_COST_MULT,
  isBudgetConstrainedMode,
} from '../utils/economicsEngine';
import type { TrackTopologyMode, TrainFormationPreset } from '../utils/stationConstants';
import {
  applyTrackTopologyMode,
  arrayDuplicateFixture,
  B1_Y,
  B2_Y,
  B3_Y,
  buildFreeformTemplate,
  cloneFreeformLayout,
  DEFAULT_STATION_ORIGIN,
  evaluateFreeformStation,
  getInitialFreeformLayout,
  getStationOrigin,
  inferPlatformTypeFromFreeform,
  mirrorFixtureAcrossCenterline,
  normalizeFreeformExitLabels,
  type FreeformTemplateId,
} from '../utils/stationInteriorFreeform';
import { getTerrainConfig } from '../utils/stationTerrain';
import {
  StationInterior3DEditor,
  type SelectedStationEntity,
  type Station3DTool,
} from './StationInterior3DEditor';
import {
  StationContextInspector,
  type ContextInspectorState,
} from './StationContextInspector';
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
  { id: 'spanish', label: '西班牙式' },
  { id: 'triple-island', label: '三島六線' },
  { id: 'y-hub', label: 'Y 型斜角' },
  { id: 'cross-transfer', label: '十字換乘' },
];

const TOPOLOGY_OPTIONS: Array<{ id: TrackTopologyMode; label: string }> = [
  { id: 'both', label: '雙端貫通' },
  { id: 'left-in-right-out', label: '左進右出' },
  { id: 'right-in-left-out', label: '右進左出' },
  { id: 'turnback', label: '終點折返' },
  { id: 'pocket-track', label: '端頭存車' },
];

const FLOOR_LABELS: Record<StationFloorId, { short: string; name: string; depth: string }> = {
  B1: { short: 'B1', name: '站廳層', depth: `${B1_Y}m` },
  B2: { short: 'B2', name: '站台層', depth: `${B2_Y}m` },
  B3: { short: 'B3', name: '換乘層', depth: `${B3_Y}m` },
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
      { id: 'select', label: '選取', hint: '點擊物件或拖曳樓板頂點控制球（右鍵短按開參數面板）', icon: MousePointer2 },
      { id: 'measure', label: '量測', hint: '兩點 3D CAD 量測尺（距離、高差、坡度）', icon: Ruler },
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
      { id: 'track', label: '樣條軌', hint: '自由點擊控制點拉出連續曲線軌道（支援節點/切線吸附）', icon: Spline },
      { id: 'switch-single', label: '單渡線', hint: '移至兩軌之間自動貼合 S 型單渡線', icon: GitBranch },
      { id: 'switch-scissors', label: '剪刀線', hint: '移至兩軌之間自動貼合八字交叉渡線', icon: GitFork },
      { id: 'switch-turnout', label: '道岔', hint: '在相鄰軌道間拉出分叉道岔（附電動轉轍機）', icon: GitBranch },
    ],
  },
  {
    label: '立體設施',
    items: [
      { id: 'escalator', label: '電扶梯', hint: '跨層傾斜電扶梯（自動開孔並加裝玻璃護欄）', icon: ArrowDownUp },
      { id: 'stairs', label: '樓梯', hint: '跨層混凝土階梯（自動開孔並加裝護欄）', icon: Footprints },
      { id: 'elevator', label: '垂梯', hint: '玻璃電梯井道與轎廂', icon: Box },
      { id: 'gate', label: '閘機', hint: '兩點拉出任意角度閘機陣列', icon: LayoutGrid },
      { id: 'exit', label: '出入口', hint: '放置 A/B/C/D 地面出入口並自動接通站廳（最長 80m）', icon: DoorOpen },
      { id: 'psd', label: '屏蔽門', hint: '兩點拉出全高/半高屏蔽門與路線色燈帶', icon: ShieldCheck },
      { id: 'wall', label: '牆體', hint: '兩點拉出清水混凝土隔牆', icon: Square },
    ],
  },
  {
    label: '服務與機電',
    items: [
      { id: 'tvm', label: '售票機', hint: '自動售票機 TVM 陣列', icon: Ticket },
      { id: 'service-desk', label: '客服', hint: '圓弧玻璃客服中心', icon: Users },
      { id: 'signage', label: '導視牌', hint: '懸吊式路線色導視燈箱', icon: Compass },
      { id: 'ad-box', label: '廣告箱', hint: '發光廣告燈箱', icon: PanelTop },
      { id: 'equipment-room', label: '設備室', hint: '設備室／警務室', icon: Server },
      { id: 'hydrant', label: '消防栓', hint: '消防栓箱', icon: Flame },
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
  const [future, setFuture] = useState<FreeformStationLayout[]>([]);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [activeFloor, setActiveFloor] = useState<StationFloorId>('B2');
  // 預設全層合體顯示（solid）
  const [floorStates, setFloorStates] = useState<Record<StationFloorId, FloorDisplayState>>({
    B1: 'solid',
    B2: 'solid',
    B3: 'solid',
  });
  const [sandboxOverride, setSandboxOverride] = useState(false);
  const [activeTool, setActiveTool] = useState<Station3DTool>('select');
  const [toolRotation, setToolRotation] = useState<number>(0);
  const [selectedLineId, setSelectedLineId] = useState<string>(
    servingLines[0]?.id ?? 'line-a'
  );
  const [selectedEntity, setSelectedEntity] = useState<SelectedStationEntity | null>(null);
  const [nodeSnapEnabled, setNodeSnapEnabled] = useState(true);
  const [tangentSnapEnabled, setTangentSnapEnabled] = useState(true);
  const [orthoLock, setOrthoLock] = useState(false);
  const [angleStepDeg, setAngleStepDeg] = useState<number>(1);
  const [formationRuler, setFormationRuler] = useState<TrainFormationPreset>('off');
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [fitCameraSignal, setFitCameraSignal] = useState(0);
  const [terrainOverviewSignal, setTerrainOverviewSignal] = useState(0);
  const [contextState, setContextState] = useState<ContextInspectorState | null>(null);
  const [ctxBaselineCostYi, setCtxBaselineCostYi] = useState<number>(0);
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

  const origin = getStationOrigin(layout);
  const terrain = getTerrainConfig(layout);

  const metrics = useMemo(
    () => evaluateFreeformStation(layout, station),
    [layout, station]
  );

  const netCostDeltaYi = useMemo(
    () => Number(Math.max(0, metrics.estimatedBuildCostYi - baselineCostYi).toFixed(2)),
    [metrics.estimatedBuildCostYi, baselineCostYi]
  );
  const effectiveCostDeltaYi = useMemo(
    () =>
      economyMode === 'extreme'
        ? Number((netCostDeltaYi * EXTREME_BUILD_COST_MULT).toFixed(2))
        : netCostDeltaYi,
    [economyMode, netCostDeltaYi]
  );
  const enforceBudget =
    isBudgetConstrainedMode(economyMode) && (economyMode === 'extreme' || !sandboxOverride);
  const overBudget = enforceBudget && effectiveCostDeltaYi > fundsYi + 0.005;

  const commitLayout = useCallback(
    (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => {
      setHistory((h) => [...h.slice(-24), cloneFreeformLayout(layout)]);
      setFuture([]);
      setLayout((prev) => normalizeFreeformExitLabels(updater(prev)));
    },
    [layout]
  );

  const updateLayoutLive = useCallback(
    (updater: (prev: FreeformStationLayout) => FreeformStationLayout) => {
      setLayout((prev) => updater(prev));
    },
    []
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    const last = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [cloneFreeformLayout(layout), ...f.slice(0, 24)]);
    setLayout(last);
  }, [history, layout]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h.slice(-24), cloneFreeformLayout(layout)]);
    setLayout(next);
  }, [future, layout]);

  const handleContextInspect = useCallback(
    (ctx: ContextInspectorState | null) => {
      if (ctx) setCtxBaselineCostYi(metrics.estimatedBuildCostYi);
      setContextState(ctx);
    },
    [metrics.estimatedBuildCostYi]
  );

  const handleMirrorSelected = useCallback(() => {
    if (selectedEntity?.type !== 'fixture') {
      showToast('請先選取一個站內設施以鏡像複製');
      return;
    }
    const res = mirrorFixtureAcrossCenterline(layout, selectedEntity.id);
    if (res.newId) {
      commitLayout(() => res.layout);
      setSelectedEntity({ id: res.newId, type: 'fixture' });
      showToast('已沿站台中軸線鏡像複製');
    }
  }, [commitLayout, layout, selectedEntity, showToast]);

  const handleArraySelected = useCallback(() => {
    if (selectedEntity?.type !== 'fixture') {
      showToast('請先選取一個設施以線性陣列複製');
      return;
    }
    commitLayout((prev) => arrayDuplicateFixture(prev, selectedEntity.id, 3, 2.5, 0));
    showToast('已向 +X 方向陣列複製 3 組（間距 2.5m）');
  }, [commitLayout, selectedEntity, showToast]);

  const handleRotateByDelta = useCallback(
    (deltaDeg: number) => {
      if (selectedEntity?.type === 'fixture') {
        setLayout((prev) => ({
          ...prev,
          fixtures: prev.fixtures.map((f) =>
            f.id === selectedEntity.id
              ? { ...f, rotation: (Math.round(f.rotation + deltaDeg) + 360) % 360 }
              : f
          ),
        }));
      } else {
        setToolRotation((r) => (Math.round(r + deltaDeg) + 360) % 360);
      }
    },
    [selectedEntity]
  );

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const step = e.shiftKey ? 15 : angleStepDeg || 1;
      if (e.key === 'q' || e.key === 'Q') {
        handleRotateByDelta(-step);
      } else if (e.key === 'e' || e.key === 'E') {
        handleRotateByDelta(step);
      } else if (e.key === 'r' || e.key === 'R') {
        if (activeTool === 'track') return;
        handleRotateByDelta(90);
      } else if (e.key === 'f' || e.key === 'F') {
        setFitCameraSignal((n) => n + 1);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEntity) {
        e.preventDefault();
        handleDeleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y' || (e.shiftKey && (e.key === 'z' || e.key === 'Z')))) {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'Escape') {
        if (contextState) setContextState(null);
        else if (selectedEntity) setSelectedEntity(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, angleStepDeg, contextState, handleDeleteSelected, handleRedo, handleRotateByDelta, handleUndo, onClose, selectedEntity]);

  const handleApplyTemplate = (tplId: FreeformTemplateId) => {
    setHistory((h) => [...h.slice(-24), cloneFreeformLayout(layout)]);
    const next = buildFreeformTemplate(
      tplId,
      servingLines.map((l) => l.id),
      Boolean(station.hasPlatformScreenDoors)
    );
    setLayout(next);
    setFloorStates({ B1: 'solid', B2: 'solid', B3: 'solid' });
    setSelectedEntity(null);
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
      setFloorStates((fs) => ({ ...fs, B3: 'solid' }));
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
      showToast(`經費不足：擴建需額外 ¥${effectiveCostDeltaYi.toFixed(2)} 億，目前可用 ¥${fundsYi.toFixed(2)} 億`);
      return;
    }
    const normalized = normalizeFreeformExitLabels(layout);
    const finalMetrics = evaluateFreeformStation(normalized, station);
    const inferredPlatform = inferPlatformTypeFromFreeform(finalMetrics);
    const cp = finalMetrics.commitPayload;
    const nextPlatformLengthCars: 4 | 6 | 8 =
      cp?.maxTrainCars === 8 ? 8 : cp?.maxTrainCars === 4 ? 4 : 6;
    const nextTurnbackType = cp?.hasTurnbackTrack
      ? 'double-reversing'
      : cp?.hasScissorsCrossover
      ? 'single-crossover'
      : undefined;
    const patch: Partial<MetroStation> = {
      interiorLayout: {
        floors: station.interiorLayout?.floors ?? {},
        hasB3: normalized.hasB3,
        freeform: normalized,
      },
      interiorMetrics: finalMetrics,
      ...(inferredPlatform ? { platformType: inferredPlatform } : {}),
      platformLengthCars: nextPlatformLengthCars,
      hasPlatformScreenDoors: Boolean(cp?.hasFullPSD ?? finalMetrics.hasFullPsdCoverage),
      turnbackType: nextTurnbackType,
    };
    const ok = onApply(station.id, patch, finalMetrics, sandboxOverride ? 0 : netCostDeltaYi);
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
  const selectedSlab =
    selectedEntity?.type === 'slab'
      ? layout.slabs.find((s) => s.id === selectedEntity.id) ?? null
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
      {/* 頂部實色極簡工程列 */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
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
              <span className="whitespace-nowrap">無限畫布 · 單一 stationGroup 變換</span>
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

        {/* 3D 建模（預設） / 2D 藍圖（輔助） + 模板 */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-full border border-slate-300 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '3d' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              <span>3D 建模</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`flex h-7 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === '2d' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              <span>2D 藍圖</span>
            </button>
          </div>

          <div className="hidden items-center gap-1 rounded-full border border-slate-200 bg-slate-50 p-1 2xl:flex">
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

        <div className="flex shrink-0 items-center gap-1.5">
          {economyMode === 'business' && (
            <button
              type="button"
              onClick={() => setSandboxOverride((v) => !v)}
              className={`h-7 rounded-full border px-2.5 text-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                sandboxOverride
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                  : overBudget
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {sandboxOverride
                ? '沙盒無限資金（開）'
                : `資金 ¥${Math.max(0, fundsYi).toFixed(1)}億`}
            </button>
          )}
          {economyMode === 'extreme' && (
            <span
              className={`inline-flex h-7 items-center rounded-full border px-2.5 text-[10px] font-semibold whitespace-nowrap ${
                overBudget
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-rose-200 bg-rose-50/70 text-rose-700'
              }`}
            >
              極限資金 ¥{Math.max(0, fundsYi).toFixed(1)}億
            </span>
          )}
          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            title="復原 (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            title="重做 (Ctrl+Y)"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClearFloor}
            title={`清空 ${activeFloor}`}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={overBudget}
            className="flex h-8 items-center gap-1.5 rounded-full bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-rose-400 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{overBudget ? '經費不足' : '套用並回寫'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉站內編輯器"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* 主工作區 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左側：分層控制（獨立顯示/隱藏/Ghost/鎖定）+ 整站原點 + 自由旋轉 */}
        <aside className="flex w-52 shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-200 bg-white p-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                樓層分層控制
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
                const locked = activeFloor === fid;
                const mode = floorStates[fid];
                return (
                  <div
                    key={fid}
                    className={`flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 transition-colors ${
                      locked ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveFloor(fid)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                    >
                      {locked && <Lock className="h-3 w-3 shrink-0 text-sky-300" />}
                      <div className="min-w-0">
                        <div className="font-mono-tabular truncate text-[11px] font-bold">
                          {FLOOR_LABELS[fid].short} · {FLOOR_LABELS[fid].name}
                        </div>
                        <div className={`text-[9px] ${locked ? 'text-slate-300' : 'text-slate-400'}`}>
                          {FLOOR_LABELS[fid].depth}
                        </div>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        title={mode === 'ghost' ? '恢復實體顯示' : '半透明 Ghost 透視'}
                        onClick={() =>
                          setFloorStates((fs) => ({
                            ...fs,
                            [fid]: fs[fid] === 'ghost' ? 'solid' : 'ghost',
                          }))
                        }
                        className={`flex h-6 w-6 items-center justify-center rounded-md cursor-pointer ${
                          mode === 'ghost'
                            ? 'bg-sky-500 text-white'
                            : locked
                            ? 'text-slate-300 hover:bg-slate-800'
                            : 'text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        <Ghost className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title={mode === 'hidden' ? '顯示樓層' : '隱藏樓層'}
                        onClick={() =>
                          setFloorStates((fs) => ({
                            ...fs,
                            [fid]: fs[fid] === 'hidden' ? 'solid' : 'hidden',
                          }))
                        }
                        className={`flex h-6 w-6 items-center justify-center rounded-md cursor-pointer ${
                          mode === 'hidden'
                            ? 'bg-rose-500 text-white'
                            : locked
                            ? 'text-slate-300 hover:bg-slate-800'
                            : 'text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        {mode === 'hidden' ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 單一 stationGroup 原點平移與整站旋轉驗證控制 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-slate-700">整站原點與旋轉</span>
              <button
                type="button"
                onClick={() =>
                  setLayout((prev) => ({
                    ...prev,
                    stationOrigin: { ...DEFAULT_STATION_ORIGIN },
                  }))
                }
                className="text-sky-700 hover:underline cursor-pointer"
              >
                歸零
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500">
              <span>X {origin.x}m</span>
              <span>Z {origin.z}m</span>
              <span className="font-bold text-slate-800">{origin.yaw}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={origin.yaw}
              onChange={(e) => {
                const yaw = Number(e.target.value);
                setLayout((prev) => ({
                  ...prev,
                  stationOrigin: { ...getStationOrigin(prev), yaw },
                }));
              }}
              className="w-full accent-sky-600"
            />
            <div className="grid grid-cols-2 gap-1">
              <input
                type="number"
                value={origin.x}
                onChange={(e) => {
                  const x = Number(e.target.value) || 0;
                  setLayout((prev) => ({
                    ...prev,
                    stationOrigin: { ...getStationOrigin(prev), x },
                  }));
                }}
                className="w-full rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono-tabular text-[10px]"
                title="整站 X 偏移（公尺）"
              />
              <input
                type="number"
                value={origin.z}
                onChange={(e) => {
                  const z = Number(e.target.value) || 0;
                  setLayout((prev) => ({
                    ...prev,
                    stationOrigin: { ...getStationOrigin(prev), z },
                  }));
                }}
                className="w-full rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono-tabular text-[10px]"
                title="整站 Z 偏移（公尺）"
              />
            </div>
          </div>

          {/* 自由角度旋轉微調（0°–360°） */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700">構件旋轉</span>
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
              {[0, 15, 45, 90].map((deg) => (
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

          {/* 軌道對應線路 + 雙端對稱拓撲 */}
          <div className="rounded-xl border border-slate-200 bg-white p-2 space-y-2">
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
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
                    className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left text-[11px] font-medium cursor-pointer ${
                      selectedLineId === ln.id
                        ? 'border-slate-900 bg-slate-50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: ln.color }} />
                    <span className="truncate">{ln.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-1.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                對稱軌道拓撲
              </div>
              <div className="grid grid-cols-2 gap-1">
                {TOPOLOGY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const targetFloor: StationFloorId =
                        layout.tracks.some((t) => t.floor === activeFloor) ? activeFloor : 'B2';
                      commitLayout((prev) =>
                        applyTrackTopologyMode(prev, targetFloor, opt.id, selectedLineId)
                      );
                      showToast(`已切換 ${targetFloor} 拓撲：${opt.label}`);
                    }}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-900 hover:text-white cursor-pointer"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* §4.2 / §4.3 CAD 效率工具與編組標尺 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                <Magnet className="h-3 w-3" />
                CAD 吸附與標尺
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setNodeSnapEnabled((v) => !v)}
                className={`rounded border py-0.5 font-semibold cursor-pointer ${
                  nodeSnapEnabled ? 'border-cyan-500 bg-cyan-50 text-cyan-800' : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                節點
              </button>
              <button
                type="button"
                onClick={() => setTangentSnapEnabled((v) => !v)}
                className={`rounded border py-0.5 font-semibold cursor-pointer ${
                  tangentSnapEnabled ? 'border-cyan-500 bg-cyan-50 text-cyan-800' : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                切線
              </button>
              <button
                type="button"
                onClick={() => setOrthoLock((v) => !v)}
                className={`rounded border py-0.5 font-semibold cursor-pointer ${
                  orthoLock ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                正交
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {[1, 15, 45, 90].map((deg) => (
                <button
                  key={deg}
                  type="button"
                  onClick={() => setAngleStepDeg(deg)}
                  className={`rounded border py-0.5 font-mono text-[9px] font-semibold cursor-pointer ${
                    angleStepDeg === deg ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {deg}°
                </button>
              ))}
            </div>
            <div>
              <div className="mb-1 text-[10px] text-slate-500">編組長度標尺</div>
              <div className="grid grid-cols-5 gap-0.5">
                {(['off', '6B', '8B', '6A', '8A'] as TrainFormationPreset[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setFormationRuler(p)}
                    className={`rounded border py-0.5 font-mono text-[9px] font-bold cursor-pointer ${
                      formationRuler === p ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {p === 'off' ? '關' : p}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={handleMirrorSelected}
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-900 hover:text-white cursor-pointer"
              >
                <FlipHorizontal2 className="h-3 w-3" />
                鏡像
              </button>
              <button
                type="button"
                onClick={handleArraySelected}
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-900 hover:text-white cursor-pointer"
              >
                <LayoutGrid className="h-3 w-3" />
                陣列×3
              </button>
            </div>
          </div>

          {/* 2.5D 山地起伏與工程剖面（輕量沙盤感） */}
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-900">
                <Mountain className="h-3.5 w-3.5" />
                2.5D 山地剖面
              </span>
              <button
                type="button"
                onClick={() =>
                  setLayout((prev) => {
                    const cur = getTerrainConfig(prev);
                    return { ...prev, terrain: { ...cur, enabled: !cur.enabled } };
                  })
                }
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                  terrain.enabled
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-600'
                }`}
              >
                {terrain.enabled ? '開啟' : '關閉'}
              </button>
            </div>

            {terrain.enabled && (
              <>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'mountain', label: '山區' },
                      { id: 'plain', label: '平原' },
                      { id: 'basin', label: '盆地' },
                    ] as Array<{ id: TerrainPreset; label: string }>
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setLayout((prev) => ({
                          ...prev,
                          terrain: { ...getTerrainConfig(prev), preset: p.id },
                        }))
                      }
                      className={`rounded-md py-1 text-[10px] font-semibold cursor-pointer ${
                        terrain.preset === p.id
                          ? 'bg-emerald-700 text-white'
                          : 'border border-emerald-200 bg-white text-slate-600 hover:bg-emerald-100/60'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'terraced', label: '2.5D 階梯' },
                      { id: 'smooth', label: '連續坡面' },
                    ] as Array<{ id: TerrainStyle; label: string }>
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() =>
                        setLayout((prev) => ({
                          ...prev,
                          terrain: { ...getTerrainConfig(prev), style: st.id },
                        }))
                      }
                      className={`rounded-md py-0.5 text-[10px] font-semibold cursor-pointer ${
                        (terrain.style ?? 'terraced') === st.id
                          ? 'bg-emerald-800 text-white'
                          : 'border border-emerald-200 bg-white text-slate-600 hover:bg-emerald-100/60'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex items-center justify-between text-[10px] text-slate-600">
                    <span>起伏強度</span>
                    <span className="font-mono-tabular font-bold text-emerald-900">
                      {terrain.amplitude} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={36}
                    step={1}
                    value={terrain.amplitude}
                    onChange={(e) => {
                      const amplitude = Number(e.target.value);
                      setLayout((prev) => ({
                        ...prev,
                        terrain: { ...getTerrainConfig(prev), amplitude },
                      }));
                    }}
                    className="w-full accent-emerald-700"
                  />
                </div>

                {(terrain.style ?? 'terraced') === 'terraced' && (
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-slate-600">
                      <span>等高層距</span>
                      <span className="font-mono-tabular font-bold text-emerald-900">
                        {(terrain.contourStepM ?? 2.5).toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.5}
                      max={5.0}
                      step={0.5}
                      value={terrain.contourStepM ?? 2.5}
                      onChange={(e) => {
                        const contourStepM = Number(e.target.value);
                        setLayout((prev) => ({
                          ...prev,
                          terrain: { ...getTerrainConfig(prev), contourStepM },
                        }));
                      }}
                      className="w-full accent-emerald-700"
                    />
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'cutaway', label: '剖面挖空' },
                      { id: 'ghost', label: '半透明' },
                      { id: 'solid', label: '完整' },
                    ] as Array<{ id: TerrainDisplayMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setLayout((prev) => ({
                          ...prev,
                          terrain: { ...getTerrainConfig(prev), displayMode: m.id },
                        }))
                      }
                      className={`rounded-md py-0.5 text-[9px] font-semibold cursor-pointer ${
                        terrain.displayMode === m.id
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setLayout((prev) => {
                      const cur = getTerrainConfig(prev);
                      return {
                        ...prev,
                        terrain: { ...cur, seed: Math.floor(Math.random() * 9999) },
                      };
                    })
                  }
                  className="flex h-6 w-full items-center justify-center gap-1 rounded-md border border-emerald-200 bg-white text-[10px] font-medium text-emerald-800 hover:bg-emerald-100/60 cursor-pointer"
                >
                  <Shuffle className="h-3 w-3" />
                  <span>隨機重生成山勢</span>
                </button>
              </>
            )}
          </div>

          <div className="mt-auto space-y-1.5">
            {terrain.enabled && (
              <button
                type="button"
                onClick={() => setTerrainOverviewSignal((n) => n + 1)}
                className="flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                <Mountain className="h-3.5 w-3.5" />
                <span>俯瞰山勢全景</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setResetCameraSignal((n) => n + 1)}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>回到車站基準面</span>
            </button>
          </div>
        </aside>

        {/* 中央全螢幕 3D 編輯畫布 / 2D 輔助藍圖 */}
        <main className="relative min-w-0 flex-1 overflow-hidden">
          {viewMode === '3d' ? (
            <StationInterior3DEditor
              layout={layout}
              activeFloor={activeFloor}
              floorStates={floorStates}
              servingLines={servingLines}
              activeTool={activeTool}
              selectedLineId={selectedLineId}
              toolRotation={toolRotation}
              selectedEntity={selectedEntity}
              enforceBudget={enforceBudget}
              availableBudgetYi={fundsYi}
              baselineCostYi={baselineCostYi}
              currentCostYi={metrics.estimatedBuildCostYi}
              nodeSnapEnabled={nodeSnapEnabled}
              tangentSnapEnabled={tangentSnapEnabled}
              orthoLock={orthoLock}
              angleStepDeg={angleStepDeg}
              formationRuler={formationRuler}
              resetCameraSignal={resetCameraSignal}
              fitCameraSignal={fitCameraSignal}
              terrainOverviewSignal={terrainOverviewSignal}
              onRotateByDelta={handleRotateByDelta}
              onSelectEntity={setSelectedEntity}
              onContextInspect={handleContextInspect}
              onUpdateLayoutLive={updateLayoutLive}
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

          {contextState && viewMode === '3d' && (
            <StationContextInspector
              state={contextState}
              layout={layout}
              activeFloor={activeFloor}
              selectedLineId={selectedLineId}
              costDeltaWan={(metrics.estimatedBuildCostYi - ctxBaselineCostYi) * 10000}
              formationRuler={formationRuler}
              measureActive={activeTool === 'measure'}
              totalCapexYi={metrics.estimatedBuildCostYi}
              dailyOpexWan={metrics.estimatedDailyMaintWan}
              onClose={() => setContextState(null)}
              onUpdateLayoutLive={updateLayoutLive}
              onCommitLayout={commitLayout}
              onSelectEntity={setSelectedEntity}
              onSetTool={setActiveTool}
              onSetFormationRuler={setFormationRuler}
              onToggleMeasure={() => setActiveTool((t) => (t === 'measure' ? 'select' : 'measure'))}
              onFitCamera={() => setFitCameraSignal((n) => n + 1)}
              onMirrorSelected={handleMirrorSelected}
              onNotify={showToast}
            />
          )}

          {inlineToast && (
            <div className="pointer-events-none absolute bottom-20 left-1/2 z-30 -translate-x-1/2 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-[11px] font-semibold text-slate-800 shadow-lg">
              {inlineToast}
            </div>
          )}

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

        {/* 右側屬性與即時幾何成本評估 */}
        <aside className="flex w-60 shrink-0 flex-col gap-3 overflow-y-auto border-l border-slate-200 bg-white p-3.5">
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

              {selectedSlab && (
                <div className="space-y-2 text-[10px]">
                  <div>
                    <div className="flex justify-between text-slate-600">
                      <span>圓角倒角半徑</span>
                      <span className="font-mono-tabular font-semibold">
                        {(selectedSlab.cornerRadius ?? 0).toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.2}
                      value={selectedSlab.cornerRadius ?? 0}
                      onChange={(e) => {
                        const r = Number(e.target.value);
                        setLayout((prev) => ({
                          ...prev,
                          slabs: prev.slabs.map((s) =>
                            s.id === selectedSlab.id ? { ...s, cornerRadius: r } : s
                          ),
                        }));
                      }}
                      className="w-full accent-sky-600"
                    />
                  </div>
                  <label className="flex items-center justify-between text-slate-700">
                    <span>曲線平滑邊緣</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedSlab.curvedEdges)}
                      onChange={(e) => {
                        setLayout((prev) => ({
                          ...prev,
                          slabs: prev.slabs.map((s) =>
                            s.id === selectedSlab.id
                              ? { ...s, curvedEdges: e.target.checked }
                              : s
                          ),
                        }));
                      }}
                    />
                  </label>
                </div>
              )}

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
                    <span>起點端頭止衝擋</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTrack.hasStartBuffer)}
                      onChange={(e) => {
                        setLayout((prev) => ({
                          ...prev,
                          tracks: prev.tracks.map((t) =>
                            t.id === selectedTrack.id
                              ? { ...t, hasStartBuffer: e.target.checked, hasStartPortal: false }
                              : t
                          ),
                        }));
                      }}
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-700">
                    <span>終點端頭止衝擋</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTrack.hasEndBuffer)}
                      onChange={(e) => {
                        setLayout((prev) => ({
                          ...prev,
                          tracks: prev.tracks.map((t) =>
                            t.id === selectedTrack.id
                              ? { ...t, hasEndBuffer: e.target.checked, hasEndPortal: false }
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
              套用時回寫主遊戲容量、換乘時間與造價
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
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.colorA }} />
                    <span className="truncate">{entry.nameA}</span>
                    <span className="text-slate-400">↔</span>
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.colorB }} />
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
              { label: '主線軌道總長', val: `${metrics.trackLengthMeters ?? 0} m` },
              { label: '渡線道岔組／長', val: `${metrics.switchCount ?? 0} 組 / ${metrics.switchLengthMeters ?? 0} m` },
              { label: '電扶梯 / 樓梯', val: `${metrics.escalatorCount} / ${metrics.stairsCount}` },
              { label: '玻璃垂梯', val: `${metrics.elevatorCount} 部` },
              { label: '閘機陣列', val: `${metrics.gateCount} 組` },
              { label: '地面出入口', val: `${metrics.exitCount} 口` },
              { label: '屏蔽門覆蓋', val: metrics.hasFullPsdCoverage ? '完整覆蓋' : `${metrics.psdCount} 格` },
              { label: '廣告燈箱 / TVM / 客服', val: `${metrics.adBoxCount ?? 0} / ${metrics.tvmCount ?? 0} / ${metrics.serviceDeskCount ?? 0}` },
              { label: '設備室 / 消防栓', val: `${metrics.equipRoomCount ?? 0} / ${metrics.hydrantCount ?? 0}` },
              { label: '進站瓶頸吞吐', val: `${metrics.entryThroughputPerMin ?? 0} 人/分` },
              { label: '站務輔助電力', val: `${(metrics.estimatedDailyPowerMw ?? 0).toFixed(2)} MW` },
              { label: '非票務潛力', val: `¥${(metrics.estimatedDailyNonFareWan ?? 0).toFixed(1)} 萬/日` },
              { label: '站務人力', val: `¥${(metrics.estimatedDailyStaffWan ?? 0).toFixed(1)} 萬/日` },
              { label: '漏票 / 留存率', val: `${((metrics.estimatedFareLeakageRate ?? 0) * 100).toFixed(1)}% / ${((metrics.estimatedRetentionRate ?? 1) * 100).toFixed(0)}%` },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-slate-600">
                <span>{row.label}</span>
                <span className="font-mono-tabular font-semibold text-slate-900">{row.val}</span>
              </div>
            ))}
          </div>

          {terrain.enabled && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-1 text-[11px]">
              <div className="mb-0.5 text-[10px] font-bold text-emerald-900">
                山地填挖與高程工程
              </div>
              {[
                { label: '開挖土石方', val: `${(metrics.cutVolumeM3 ?? 0).toLocaleString()} m³` },
                { label: '填方路基量', val: `${(metrics.fillVolumeM3 ?? 0).toLocaleString()} m³` },
                { label: '擋土牆長度', val: `${metrics.retainingWallMeters ?? 0} m` },
                { label: '高架／基礎墩', val: `${metrics.viaductPierCount ?? 0} 座` },
                { label: '深埋出入口', val: `${metrics.deepExitCount ?? 0} 口` },
                {
                  label: '軌道最大縱坡',
                  val: `${(metrics.maxGradePermille ?? 0).toFixed(1)}‰`,
                  warn: (metrics.maxGradePermille ?? 0) >= 36,
                },
                {
                  label: '地形附加造價',
                  val: sandboxOverride
                    ? '沙盒免扣'
                    : `+¥${(metrics.terrainExtraCostYi ?? 0).toFixed(2)} 億`,
                },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between text-slate-600">
                  <span>{row.label}</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      row.warn ? 'text-amber-700' : 'text-emerald-950'
                    }`}
                  >
                    {row.val}
                  </span>
                </div>
              ))}
              {(metrics.maxGradePermille ?? 0) >= 36 && (
                <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-800">
                  已接近 40‰ 鐵道限坡，已自動以豎曲線平滑過渡
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
