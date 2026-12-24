import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHINA_METRO_PALETTE,
  CITY_PRESETS,
  DEFAULT_REALISM_CONFIG,
  normalizeBasemapId,
} from '../data/defaultBlueprint';
import type {
  CityPresetId,
  ConstructionExpenseEntry,
  CustomCityLocation,
  DepotTier,
  DesignSpeedKmh,
  EconomyMode,
  GeoPoint,
  LayerVisibility,
  LineRollingStockType,
  MapViewMode,
  MetroBlueprintSnapshot,
  MetroDepot,
  MetroExtensionHooks,
  MetroLine,
  MetroSaveSlot,
  MetroStation,
  MetroSubstation,
  OpeningPhase,
  RealismConfig,
  SegmentFault,
  SegmentMeta,
  SegmentOperationStatus,
  SelectionTarget,
  SignalingSystemType,
  SubstationTier,
  TileBasemapId,
  TodLevel,
  TrackAlignmentType,
  TransferType,
  TurnbackTrackType,
} from '../types/metro';
import {
  getTimePeriodInfo,
  resolveLineHeadwayForPeriod,
  type SimPeriodLabel,
} from '../utils/trainSimulation';
import { computeOperationalLineIdsByStation } from '../utils/dispatchSchedules';
import { stepStationTodGrowth } from '../utils/todProsperity';
import {
  canOpenSegmentIndividually,
  evaluateOpeningPhaseStatus,
  getLineOperationalRuns,
  getLineSections,
  getLineUniqueStationIds,
  isSectionLoop,
  resolveLineSegmentMeta,
  syncLineWithSections,
} from '../utils/lineSections';
import {
  assignDepthForLineAtStation,
  canonicalThroughServicePair,
  computeLineDepotCapacity,
  DEPOT_SPECS,
  getRunMinHeadwayLimit,
  getStationTransferType,
  normalizeDesignSpeed,
  PSD_UPGRADE_COST_YI,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
  SIGNALING_SPECS,
  SUBSTATION_SPECS,
  TRACK_ALIGNMENT_SPECS,
  TRANSFER_TYPE_SPECS,
  TURNBACK_SPECS,
} from '../utils/lineStandards';
import {
  loadSaveSlots,
  parseAndValidateBlueprintJson,
  persistSaveSlots,
} from '../utils/blueprintShare';
import {
  canSwitchEconomyMode,
  computeDailyFinanceReport,
  computeMinuteNetDeltaYi,
  estimateDepotConstructionCostYi,
  estimateDepotLeadTrackCost,
  estimateSegmentConstructionCost,
  estimateStationConstructionCostYi,
  estimateSubstationConstructionCostYi,
  EXTREME_BUILD_COST_MULT,
  getInitialFundsForMode,
  INITIAL_BUSINESS_FUNDS_YI,
  isBudgetConstrainedMode,
  validateSegmentAlignmentAtArea,
} from '../utils/economicsEngine';
import { getStationPlatformLengthCars } from '../utils/formationSpecs';
import { roundGeoPoint, snapGeoPoint } from '../utils/geometry';
import { evaluateOdNetworkFlow } from '../utils/odFlowEngine';
import {
  computeNetworkPowerGrid,
  findAutoMatchedLineIdsForSubstation,
} from '../utils/powerGridEngine';
import { getMaxBuildIndex } from '../utils/buildTimeline';
import {
  getCachedStationNameCandidates,
  resolveLocalizedStationNames,
} from '../utils/stationNaming';

const STORAGE_KEY = 'metroforge_geo_draft_v2';

interface PersistedDraft {
  cityPreset: CityPresetId;
  customCity?: CustomCityLocation | null;
  basemapId: TileBasemapId;
  stations: Record<string, MetroStation>;
  depots?: Record<string, MetroDepot>;
  substations?: Record<string, MetroSubstation>;
  lines: MetroLine[];
  activeLineId: string | null;
  economyMode?: EconomyMode;
  realism?: RealismConfig;
  fundsYi?: number;
  constructionLedger?: ConstructionExpenseEntry[];
}

function loadDraft(): PersistedDraft | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedDraft;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.stations &&
      Array.isArray(parsed.lines)
    ) {
      for (const st of Object.values(parsed.stations)) {
        if (
          typeof st?.position?.lat !== 'number' ||
          typeof st?.position?.lng !== 'number'
        ) {
          return null;
        }
      }
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function formatLineStationCode(line: MetroLine, indexOneBased: number): string {
  const numMatch = line.name.match(/\d+/);
  const linePrefix = numMatch ? numMatch[0].padStart(2, '0') : 'L0';
  return `${linePrefix}-${String(indexOneBased).padStart(2, '0')}`;
}

export function segmentKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

export function resolveOrientedSegmentMeta(
  segmentMeta: Record<string, SegmentMeta>,
  fromId: string,
  toId: string
): SegmentMeta {
  return resolveLineSegmentMeta(segmentMeta, fromId, toId);
}

function splitWaypointsAtStation(
  fromPos: GeoPoint,
  toPos: GeoPoint,
  waypoints: GeoPoint[] | undefined,
  insertPos: GeoPoint
): { firstWaypoints: GeoPoint[]; secondWaypoints: GeoPoint[] } {
  if (!waypoints || waypoints.length === 0) {
    return { firstWaypoints: [], secondWaypoints: [] };
  }
  const ctrl = [fromPos, ...waypoints, toPos];
  let bestSpan = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < ctrl.length - 1; i += 1) {
    const a = ctrl[i];
    const b = ctrl[i + 1];
    const vx = b.lng - a.lng;
    const vy = b.lat - a.lat;
    const wx = insertPos.lng - a.lng;
    const wy = insertPos.lat - a.lat;
    const lenSq = vx * vx + vy * vy;
    const proj = lenSq > 1e-12 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
    const px = a.lng + proj * vx;
    const py = a.lat + proj * vy;
    const dx = insertPos.lng - px;
    const dy = insertPos.lat - py;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestSpan = i;
    }
  }
  return {
    firstWaypoints: waypoints.slice(0, bestSpan),
    secondWaypoints: waypoints.slice(bestSpan),
  };
}

export function useMetroStore(extensionHooks?: MetroExtensionHooks) {
  const [cityPreset, setCityPreset] = useState<CityPresetId>(() => {
    const saved = loadDraft()?.cityPreset;
    return saved && saved in CITY_PRESETS ? saved : 'shanghai';
  });

  const [basemapId, setBasemapId] = useState<TileBasemapId>(() => {
    try {
      const terrainApplied =
        window.localStorage.getItem('metroforge_osm_terrain_v2') === '1';
      if (!terrainApplied) {
        window.localStorage.setItem('metroforge_osm_terrain_v2', '1');
        return 'osm-standard';
      }
    } catch {
      // 静默忽略浏览器存储受限环境
    }
    const saved = loadDraft()?.basemapId;
    return saved ? normalizeBasemapId(saved) : 'osm-standard';
  });

  const [stations, setStations] = useState<Record<string, MetroStation>>(() => {
    const draft = loadDraft();
    if (draft) return draft.stations;
    return CITY_PRESETS.shanghai.stations;
  });

  const [depots, setDepots] = useState<Record<string, MetroDepot>>(() => {
    const draft = loadDraft();
    if (draft) return draft.depots ?? {};
    return CITY_PRESETS.shanghai.depots ?? {};
  });

  const [substations, setSubstations] = useState<Record<string, MetroSubstation>>(
    () => {
      const draft = loadDraft();
      if (draft) return draft.substations ?? {};
      return {};
    }
  );

  const [lines, setLines] = useState<MetroLine[]>(() => {
    const draft = loadDraft();
    if (draft) return draft.lines;
    return CITY_PRESETS.shanghai.lines;
  });

  const [activeLineId, setActiveLineId] = useState<string | null>(() => {
    const draft = loadDraft();
    if (draft) {
      return draft.activeLineId ?? draft.lines[0]?.id ?? null;
    }
    return CITY_PRESETS.shanghai.lines[0]?.id ?? null;
  });

  const [customCity, setCustomCity] = useState<CustomCityLocation | null>(() => {
    const saved = loadDraft()?.customCity;
    if (
      saved &&
      typeof saved.name === 'string' &&
      typeof saved.center?.lat === 'number' &&
      typeof saved.center?.lng === 'number'
    ) {
      return saved;
    }
    return null;
  });

  const [economyMode, setEconomyModeRaw] = useState<EconomyMode>(() => {
    return loadDraft()?.economyMode ?? 'business';
  });

  const [realism, setRealism] = useState<RealismConfig>(() => {
    const saved = loadDraft()?.realism;
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_REALISM_CONFIG };
    return {
      waterCrossingPenalty:
        typeof saved.waterCrossingPenalty === 'boolean'
          ? saved.waterCrossingPenalty
          : DEFAULT_REALISM_CONFIG.waterCrossingPenalty,
      peakTideFlow:
        typeof saved.peakTideFlow === 'boolean'
          ? saved.peakTideFlow
          : DEFAULT_REALISM_CONFIG.peakTideFlow,
      formationPlatformLimit:
        typeof saved.formationPlatformLimit === 'boolean'
          ? saved.formationPlatformLimit
          : DEFAULT_REALISM_CONFIG.formationPlatformLimit,
      todGrowthEnabled:
        typeof saved.todGrowthEnabled === 'boolean'
          ? saved.todGrowthEnabled
          : DEFAULT_REALISM_CONFIG.todGrowthEnabled,
      powerGridPenalty:
        typeof saved.powerGridPenalty === 'boolean'
          ? saved.powerGridPenalty
          : DEFAULT_REALISM_CONFIG.powerGridPenalty,
    };
  });

  const [fundsYi, setFundsYi] = useState<number>(() => {
    const saved = loadDraft()?.fundsYi;
    return typeof saved === 'number' && Number.isFinite(saved)
      ? saved
      : INITIAL_BUSINESS_FUNDS_YI;
  });

  const [constructionLedger, setConstructionLedger] = useState<
    ConstructionExpenseEntry[]
  >(() => {
    const saved = loadDraft()?.constructionLedger;
    return Array.isArray(saved) ? saved : [];
  });

  const [budgetAlert, setBudgetAlert] = useState<string | null>(null);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number>(() => Date.now());
  const [saveSlots, setSaveSlots] = useState<MetroSaveSlot[]>(() =>
    loadSaveSlots()
  );
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState<boolean>(false);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(false);
  const [instantBuild, setInstantBuildState] = useState<boolean>(false);
  const [networkEpoch, setNetworkEpoch] = useState<number>(0);
  const [todSimDay, setTodSimDay] = useState<number>(1);
  const [runtimePeriodLabel, setRuntimePeriodLabel] =
    useState<SimPeriodLabel>('早高峰');
  const [runtimeFaults, setRuntimeFaults] = useState<SegmentFault[]>([]);
  const [runtimeFinanceSignals, setRuntimeFinanceSignals] = useState<{
    avgSegmentWear: number;
    punctualityScore: number;
  }>({ avgSegmentWear: 12, punctualityScore: 82 });

  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const depotsRef = useRef(depots);
  depotsRef.current = depots;
  const substationsRef = useRef(substations);
  substationsRef.current = substations;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const cityPresetRef = useRef(cityPreset);
  cityPresetRef.current = cityPreset;
  const customCityRef = useRef(customCity);
  customCityRef.current = customCity;
  const basemapIdRef = useRef(basemapId);
  basemapIdRef.current = basemapId;
  const activeLineIdRef = useRef(activeLineId);
  activeLineIdRef.current = activeLineId;
  const economyModeRef = useRef(economyMode);
  economyModeRef.current = economyMode;
  const setEconomyMode = useCallback((target: EconomyMode): boolean => {
    const current = economyModeRef.current;
    if (!canSwitchEconomyMode(current, target)) {
      return false;
    }
    economyModeRef.current = target;
    setEconomyModeRaw(target);
    return true;
  }, []);
  const instantBuildRef = useRef(instantBuild);
  instantBuildRef.current = isBudgetConstrainedMode(economyMode) ? false : instantBuild;
  const realismRef = useRef(realism);
  realismRef.current = realism;
  const fundsYiRef = useRef(fundsYi);
  fundsYiRef.current = fundsYi;
  const constructionLedgerRef = useRef(constructionLedger);
  constructionLedgerRef.current = constructionLedger;
  const simTimeHHMMRef = useRef<string>('08:00');
  const currentSimTotalMinuteRef = useRef<number>(440);
  const lastSimMinuteRef = useRef<number | null>(null);
  const todAccumMinsRef = useRef<number>(0);
  const namingSeqRef = useRef<Record<string, number>>({});
  const buildSeqRef = useRef<number>(0);

  const nextBuildStamp = useCallback((explicitMinute?: number) => {
    const existingMax = getMaxBuildIndex(
      stationsRef.current,
      linesRef.current,
      depotsRef.current,
      substationsRef.current
    );
    const nextIdx = Math.max(buildSeqRef.current, existingMax) + 1;
    buildSeqRef.current = nextIdx;
    const builtAt =
      typeof explicitMinute === 'number' && Number.isFinite(explicitMinute)
        ? explicitMinute
        : currentSimTotalMinuteRef.current;
    return { buildIndex: nextIdx, builtAt };
  }, []);

  const setInstantBuild = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    if (isBudgetConstrainedMode(economyModeRef.current)) {
      setInstantBuildState(false);
      instantBuildRef.current = false;
      return;
    }
    setInstantBuildState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      instantBuildRef.current = resolved;
      return resolved;
    });
  }, []);

  useEffect(() => {
    if (isBudgetConstrainedMode(economyMode) && instantBuild) {
      setInstantBuildState(false);
      instantBuildRef.current = false;
    }
  }, [economyMode, instantBuild]);

  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('standard');

  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>({
    graticule: false,
    districts: true,
    todGlow: true,
  });

  useEffect(() => {
    try {
      const payload: PersistedDraft = {
        cityPreset,
        customCity,
        basemapId,
        stations,
        depots,
        substations,
        lines,
        activeLineId,
        economyMode,
        realism,
        fundsYi,
        constructionLedger,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      setLastAutoSavedAt(Date.now());
    } catch {
      // 静默忽略浏览器存储受限环境
    }
  }, [
    activeLineId,
    basemapId,
    cityPreset,
    constructionLedger,
    customCity,
    depots,
    economyMode,
    fundsYi,
    lines,
    realism,
    stations,
    substations,
  ]);

  const dismissBudgetAlert = useCallback(() => {
    setBudgetAlert(null);
  }, []);

  const trySpendConstruction = useCallback(
    (
      amountYi: number,
      label: string,
      category: ConstructionExpenseEntry['category']
    ): boolean => {
      const rawSpend = Math.max(0, amountYi);
      if (rawSpend <= 0.001) return true;

      const modeNow = economyModeRef.current;
      const spend = Math.max(
        0,
        Number(
          (modeNow === 'extreme' ? rawSpend * EXTREME_BUILD_COST_MULT : rawSpend).toFixed(3)
        )
      );

      if (isBudgetConstrainedMode(modeNow)) {
        const available = fundsYiRef.current;
        if (available < spend) {
          setBudgetAlert(
            `资金不足：${label}需 ¥${spend.toFixed(2)} 亿元${
              modeNow === 'extreme' ? '（含极限模式 +35% 造价）' : ''
            }，当前可用 ¥${Math.max(
              0,
              available
            ).toFixed(2)} 亿元（可单向转为沙盒模式继续施工）`
          );
          return false;
        }
        const nextFunds = available - spend;
        fundsYiRef.current = nextFunds;
        setFundsYi(nextFunds);
      }

      setBudgetAlert(null);
      const entry: ConstructionExpenseEntry = {
        id: `exp-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        label,
        category,
        amountYi: Number(spend.toFixed(2)),
        simTimeHHMM: simTimeHHMMRef.current,
      };
      setConstructionLedger((prev) => [entry, ...prev].slice(0, 20));
      return true;
    },
    []
  );

  const selectTarget = useCallback((target: SelectionTarget) => {
    setSelection(target);
    if (target) {
      setInspectorCollapsed(false);
    }
  }, []);

  const addLine = useCallback(() => {
    setLines((prev) => {
      const nextNumber = prev.length + 1;
      const paletteItem =
        CHINA_METRO_PALETTE[(nextNumber - 1) % CHINA_METRO_PALETTE.length];
      const newLine: MetroLine = {
        id: `line-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        name: `${nextNumber}号线`,
        color: paletteItem.color,
        stationIds: [],
        segmentMeta: {},
      };
      setActiveLineId(newLine.id);
      return [...prev, newLine];
    });
  }, []);

  const updateLine = useCallback((lineId: string, patch: Partial<MetroLine>) => {
    const targetLine = linesRef.current.find((l) => l.id === lineId);
    if (!targetLine) return;

    let sanitizedPatch = patch;
    if (patch.operationPlan && economyModeRef.current !== 'sandbox') {
      const nextOp = { ...patch.operationPlan };
      const mergedLine: MetroLine = { ...targetLine, operationPlan: nextOp };
      const opRuns = getLineOperationalRuns(mergedLine, stationsRef.current);

      if (opRuns.length > 0) {
        // 1. 信号闭塞制式 & 折返线最小间隔检验
        let strictestMin = 1.5;
        let limitingName = '';
        let bottleneckSource: 'signaling' | 'turnback' | 'both' = 'signaling';
        let sigLabel = SIGNALING_SPECS[resolveLineSignaling(mergedLine)].label;
        for (const runIds of opRuns) {
          const lim = getRunMinHeadwayLimit(runIds, stationsRef.current, mergedLine);
          if (lim.minHeadwayLimitMin >= strictestMin) {
            strictestMin = lim.minHeadwayLimitMin;
            bottleneckSource = lim.bottleneckSource;
            sigLabel = SIGNALING_SPECS[lim.signalingSystem].label;
            limitingName = lim.limitingStationId
              ? stationsRef.current[lim.limitingStationId]?.name ?? ''
              : '';
          }
        }
        const reasonDesc =
          bottleneckSource === 'signaling'
            ? `当前「${sigLabel}」最小追踪间隔为 ${strictestMin.toFixed(1)} 分钟，请升级至更高阶移动闭塞/FAO`
            : bottleneckSource === 'both'
            ? `当前信号制式（${sigLabel}）与端头站「${limitingName || '折返站'}」共同限制最小间隔为 ${strictestMin.toFixed(1)} 分钟`
            : `「${limitingName || '折返端站'}」为站前单渡线，最小折返间隔受限于 ${strictestMin.toFixed(1)} 分钟；升级「站后双折返线」可压缩间隔`;

        let clampedMsg: string | null = null;
        if (
          typeof nextOp.headwayMinutes === 'number' &&
          nextOp.headwayMinutes < strictestMin
        ) {
          nextOp.headwayMinutes = strictestMin;
          clampedMsg = reasonDesc;
        }
        if (
          typeof nextOp.peakHeadwayMinutes === 'number' &&
          nextOp.peakHeadwayMinutes < strictestMin
        ) {
          nextOp.peakHeadwayMinutes = strictestMin;
          clampedMsg = reasonDesc;
        }
        if (
          typeof nextOp.offPeakHeadwayMinutes === 'number' &&
          nextOp.offPeakHeadwayMinutes < strictestMin
        ) {
          nextOp.offPeakHeadwayMinutes = strictestMin;
          clampedMsg = clampedMsg ?? reasonDesc;
        }
        if (clampedMsg) {
          setBudgetAlert(clampedMsg);
        }

        // 2. 车辆段配车上限检验
        const capInfo = computeLineDepotCapacity(
          lineId,
          new Set(getLineUniqueStationIds(mergedLine)),
          depotsRef.current
        );
        if (
          typeof nextOp.fleetCount === 'number' &&
          nextOp.fleetCount > capInfo.fleetCap
        ) {
          nextOp.fleetCount = capInfo.fleetCap;
          setBudgetAlert(
            `${targetLine.name}当前配车上限为 ${capInfo.fleetCap} 列（已接驳 ${capInfo.connectedDepotCount} 座车辆段）；使用「建车辆段」工具在郊区建段并拉线接驳正线即可大幅扩容。`
          );
        }
      }
      sanitizedPatch = { ...patch, operationPlan: nextOp };
    }

    setLines((prev) =>
      prev.map((line) =>
        line.id === lineId ? { ...line, ...sanitizedPatch } : line
      )
    );
  }, []);

  const setLineStandard = useCallback(
    (
      lineId: string,
      rollingStockType: LineRollingStockType,
      defaultSpeedKmh: DesignSpeedKmh,
      applyToExistingSegments = true
    ): boolean => {
      const targetLine = linesRef.current.find((l) => l.id === lineId);
      if (!targetLine) return false;

      const prevStandard = resolveLineSpeedAndStock(targetLine);
      const speed = normalizeDesignSpeed(defaultSpeedKmh);
      let upgradeDeltaYi = 0;

      if (applyToExistingSegments) {
        const costOptsBase = {
          waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
          customCityActive: Boolean(customCityRef.current),
        };
        for (const sec of getLineSections(targetLine)) {
          for (let i = 0; i < sec.length - 1; i += 1) {
            const fromId = sec[i];
            const toId = sec[i + 1];
            const stA = stationsRef.current[fromId];
            const stB = stationsRef.current[toId];
            if (!stA || !stB) continue;
            const meta = resolveOrientedSegmentMeta(
              targetLine.segmentMeta,
              fromId,
              toId
            );
            const oldCost = estimateSegmentConstructionCost(
              stA.position,
              stB.position,
              meta.alignment,
              cityPresetRef.current,
              meta.waypoints,
              {
                ...costOptsBase,
                designSpeedKmh: meta.designSpeedKmh ?? prevStandard.defaultSpeedKmh,
                rollingStockType: prevStandard.rollingStockType,
                crossesWaterOverride: meta.crossesWater,
              }
            );
            const newCost = estimateSegmentConstructionCost(
              stA.position,
              stB.position,
              meta.alignment,
              cityPresetRef.current,
              meta.waypoints,
              {
                ...costOptsBase,
                designSpeedKmh: speed,
                rollingStockType,
                crossesWaterOverride: meta.crossesWater,
              }
            );
            upgradeDeltaYi += Math.max(0, newCost.totalYi - oldCost.totalYi);
          }
        }
      }

      if (upgradeDeltaYi > 0.02) {
        if (
          !trySpendConstruction(
            upgradeDeltaYi,
            `${targetLine.name} 提速/制式改造（${rollingStockType}型 ${speed}km/h）`,
            'upgrade'
          )
        ) {
          return false;
        }
      }

      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const nextMeta = { ...line.segmentMeta };
          if (applyToExistingSegments) {
            for (const sec of getLineSections(line)) {
              for (let i = 0; i < sec.length - 1; i += 1) {
                const fromId = sec[i];
                const toId = sec[i + 1];
                const key = segmentKey(fromId, toId);
                const revKey = segmentKey(toId, fromId);
                const existing = resolveOrientedSegmentMeta(nextMeta, fromId, toId);
                delete nextMeta[revKey];
                nextMeta[key] = {
                  ...existing,
                  designSpeedKmh: speed,
                };
              }
            }
          }
          return {
            ...line,
            segmentMeta: nextMeta,
            operationPlan: {
              headwayMinutes: line.operationPlan?.headwayMinutes ?? 6,
              trainFormation:
                rollingStockType === 'D' || rollingStockType === 'A'
                  ? line.operationPlan?.trainFormation || '6B'
                  : line.operationPlan?.trainFormation || '6B',
              ...line.operationPlan,
              rollingStockType,
              defaultSpeedKmh: speed,
            },
          };
        })
      );

      return true;
    },
    [trySpendConstruction]
  );

  const deleteLine = useCallback((lineId: string) => {
    setLines((prev) => {
      const next = prev.filter((l) => l.id !== lineId);
      setActiveLineId((curr) => (curr === lineId ? next[0]?.id ?? null : curr));
      return next;
    });

    setStations((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [sid, st] of Object.entries(next)) {
        if (!st.throughServicePairs?.length) continue;
        const filtered = st.throughServicePairs.filter(
          (p) => p.lineAId !== lineId && p.lineBId !== lineId
        );
        if (filtered.length !== st.throughServicePairs.length) {
          changed = true;
          next[sid] = {
            ...st,
            throughServicePairs: filtered.length > 0 ? filtered : undefined,
          };
        }
      }
      return changed ? next : prev;
    });

    setSubstations((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [sId, sub] of Object.entries(next)) {
        if (!sub.connectedLineIds?.length) continue;
        const filtered = sub.connectedLineIds.filter((lid) => lid !== lineId);
        if (filtered.length !== sub.connectedLineIds.length) {
          changed = true;
          next[sId] = {
            ...sub,
            connectedLineIds: filtered.length > 0 ? filtered : undefined,
          };
        }
      }
      return changed ? next : prev;
    });

    setSelection((prevSel) => {
      if (
        (prevSel?.kind === 'segment' || prevSel?.kind === 'train') &&
        prevSel.lineId === lineId
      ) {
        return null;
      }
      return prevSel;
    });
  }, []);

  const upgradeLineSignaling = useCallback(
    (lineId: string, targetSignaling: SignalingSystemType): boolean => {
      const targetLine = linesRef.current.find((l) => l.id === lineId);
      if (!targetLine) return false;
      const curSignaling = resolveLineSignaling(targetLine);
      if (curSignaling === targetSignaling) return true;

      const deltaCost = Math.max(
        0,
        SIGNALING_SPECS[targetSignaling].upgradeCostYi -
          SIGNALING_SPECS[curSignaling].upgradeCostYi
      );
      if (deltaCost > 0.01) {
        if (
          !trySpendConstruction(
            deltaCost,
            `${targetLine.name} 升级${SIGNALING_SPECS[targetSignaling].label}`,
            'upgrade'
          )
        ) {
          return false;
        }
      }

      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          return {
            ...line,
            operationPlan: {
              headwayMinutes: line.operationPlan?.headwayMinutes ?? 6,
              trainFormation: line.operationPlan?.trainFormation || '6B',
              ...line.operationPlan,
              signalingSystem: targetSignaling,
            },
          };
        })
      );
      return true;
    },
    [trySpendConstruction]
  );

  const fetchAndApplyStationNaming = useCallback(
    async (
      stationId: string,
      position: GeoPoint,
      opts: {
        seed: number;
        excludeNames?: string[];
        applyPrimaryName: boolean;
      }
    ) => {
      const seq = (namingSeqRef.current[stationId] ?? 0) + 1;
      namingSeqRef.current[stationId] = seq;

      const existingNames = Object.values(stationsRef.current)
        .filter((s) => s.id !== stationId)
        .map((s) => s.name);

      const cached = getCachedStationNameCandidates(position, {
        existingNames,
        excludeNames: opts.excludeNames,
        seed: opts.seed,
      });

      if (cached) {
        setStations((prev) => {
          const current = prev[stationId];
          if (!current) return prev;
          const shouldApply =
            opts.applyPrimaryName &&
            !current.namingContext?.manuallyEdited &&
            cached.candidates.length > 0;
          return {
            ...prev,
            [stationId]: {
              ...current,
              name: shouldApply ? cached.candidates[0] : current.name,
              namingContext: {
                ...current.namingContext,
                districtName:
                  cached.districtName ?? current.namingContext?.districtName,
                nearbyContext: cached.nearbyContext,
                candidates: cached.candidates,
                regenSeed: opts.seed,
                autoGenerated: shouldApply
                  ? true
                  : current.namingContext?.autoGenerated,
                isLoading: false,
              },
            },
          };
        });
        return;
      }

      setStations((prev) => {
        const current = prev[stationId];
        if (!current) return prev;
        return {
          ...prev,
          [stationId]: {
            ...current,
            namingContext: {
              ...current.namingContext,
              isLoading: true,
            },
          },
        };
      });

      const result = await resolveLocalizedStationNames(position, {
        existingNames,
        excludeNames: opts.excludeNames,
        seed: opts.seed,
      });

      if (namingSeqRef.current[stationId] !== seq) {
        return;
      }

      setStations((prev) => {
        const current = prev[stationId];
        if (!current) return prev;
        const shouldApply =
          opts.applyPrimaryName &&
          !current.namingContext?.manuallyEdited &&
          result.candidates.length > 0;
        return {
          ...prev,
          [stationId]: {
            ...current,
            name: shouldApply ? result.candidates[0] : current.name,
            namingContext: {
              ...current.namingContext,
              districtName:
                result.districtName ?? current.namingContext?.districtName,
              nearbyContext:
                result.nearbyContext ?? '周边无具体道路地标（支持手动命名）',
              candidates: result.candidates,
              regenSeed: opts.seed,
              autoGenerated: shouldApply
                ? true
                : current.namingContext?.autoGenerated,
              isLoading: false,
            },
          },
        };
      });
    },
    []
  );

  const addOrInsertStation = useCallback(
    (
      rawGeoPos: GeoPoint,
      insertOnSegment?: {
        lineId: string;
        sectionIndex?: number;
        segmentIndex: number;
      }
    ) => {
      const pos = snapToGrid ? snapGeoPoint(rawGeoPos) : roundGeoPoint(rawGeoPos);

      const stationId = `st-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`;

      let targetLineId = insertOnSegment?.lineId ?? activeLineId;
      let createdAutoLine: MetroLine | null = null;

      if (!targetLineId || !lines.some((l) => l.id === targetLineId)) {
        const nextIdx = lines.length + 1;
        const palette =
          CHINA_METRO_PALETTE[(nextIdx - 1) % CHINA_METRO_PALETTE.length];
        createdAutoLine = {
          id: `line-${Date.now().toString(36)}`,
          name: `${nextIdx}号线`,
          color: palette.color,
          stationIds: [],
          sections: [],
          segmentMeta: {},
        };
        targetLineId = createdAutoLine.id;
      }

      const targetLine =
        createdAutoLine ?? lines.find((l) => l.id === targetLineId)!;
      const targetSections = getLineSections(targetLine);
      const targetSecIndex = insertOnSegment
        ? insertOnSegment.sectionIndex ?? 0
        : Math.max(0, targetSections.length - 1);
      const targetSec = targetSections[targetSecIndex] ?? [];

      const stationCostYi = estimateStationConstructionCostYi(
        'underground',
        'island',
        6,
        realismRef.current.formationPlatformLimit,
        'passage',
        {
          position: pos,
          cityPreset: cityPresetRef.current,
          customCityCenter: customCityRef.current?.center ?? null,
        }
      );
      let segCostDeltaYi = 0;
      let crossesWater = false;
      let segCountAdded = 0;

      const costOpts = {
        waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
        customCityActive: Boolean(customCityRef.current),
        customCityCenter: customCityRef.current?.center ?? null,
      };

      let splitResult: {
        firstWaypoints: GeoPoint[];
        secondWaypoints: GeoPoint[];
      } | null = null;

      if (insertOnSegment) {
        const idx = insertOnSegment.segmentIndex;
        const prevId = targetSec[idx];
        const nextId = targetSec[idx + 1];
        const prevSt = prevId ? stationsRef.current[prevId] : undefined;
        const nextSt = nextId ? stationsRef.current[nextId] : undefined;
        if (prevId && nextId && prevSt && nextSt) {
          const inherited = resolveOrientedSegmentMeta(
            targetLine.segmentMeta,
            prevId,
            nextId
          );
          splitResult = splitWaypointsAtStation(
            prevSt.position,
            nextSt.position,
            inherited.waypoints,
            pos
          );
          const oldCost = estimateSegmentConstructionCost(
            prevSt.position,
            nextSt.position,
            inherited.alignment,
            cityPresetRef.current,
            inherited.waypoints,
            costOpts
          );
          const firstHalf = estimateSegmentConstructionCost(
            prevSt.position,
            pos,
            inherited.alignment,
            cityPresetRef.current,
            splitResult.firstWaypoints,
            costOpts
          );
          const secondHalf = estimateSegmentConstructionCost(
            pos,
            nextSt.position,
            inherited.alignment,
            cityPresetRef.current,
            splitResult.secondWaypoints,
            costOpts
          );
          segCostDeltaYi = Math.max(
            0,
            firstHalf.totalYi + secondHalf.totalYi - oldCost.totalYi
          );
          crossesWater = firstHalf.crossesWater || secondHalf.crossesWater;
          segCountAdded = 1;
        }
      } else if (targetSec.length > 0) {
        const prevLastId = targetSec[targetSec.length - 1];
        const prevSt = prevLastId ? stationsRef.current[prevLastId] : undefined;
        if (prevSt) {
          const segDetail = estimateSegmentConstructionCost(
            prevSt.position,
            pos,
            'underground',
            cityPresetRef.current,
            undefined,
            costOpts
          );
          segCostDeltaYi = segDetail.totalYi;
          crossesWater = segDetail.crossesWater;
          segCountAdded = 1;
        }
      }

      const totalBuildCostYi = stationCostYi + segCostDeltaYi;
      const buildLabel = insertOnSegment
        ? crossesWater
          ? `${targetLine.name} 跨水系插站扩建`
          : `${targetLine.name} 区间插站工程`
        : segCountAdded > 0
        ? crossesWater
          ? `${targetLine.name} 跨水系隧道与车站`
          : `${targetLine.name} 延伸区间与车站`
        : `${targetLine.name} 新建首座车站`;

      if (!trySpendConstruction(totalBuildCostYi, buildLabel, 'station')) {
        return;
      }

      const nextStationOrder = insertOnSegment
        ? insertOnSegment.segmentIndex + 2
        : targetSec.length + 1;

      const existingNames = Object.values(stations).map((s) => s.name);
      const cached = getCachedStationNameCandidates(pos, { existingNames });

      const stStamp = nextBuildStamp();
      const segStamp =
        insertOnSegment || targetSec.length > 0 ? nextBuildStamp() : null;
      const segStamp2 = insertOnSegment ? nextBuildStamp() : null;

      const baseStation: MetroStation = {
        id: stationId,
        name: cached?.candidates[0] ?? '定位命名中',
        code: formatLineStationCode(targetLine, nextStationOrder),
        position: pos,
        alignment: 'underground',
        platformType: 'island',
        depthMeters: -14,
        lineDepthsMeters: { [targetLineId]: -14 },
        buildIndex: stStamp.buildIndex,
        builtAt: stStamp.builtAt,
        namingContext: {
          districtName: cached?.districtName,
          nearbyContext: cached?.nearbyContext,
          candidates: cached?.candidates ?? [],
          regenSeed: 0,
          autoGenerated: true,
          isLoading: !cached,
          manuallyEdited: false,
        },
      };

      if (extensionHooks?.generateStationName) {
        baseStation.name = extensionHooks.generateStationName(
          baseStation,
          cached?.districtName
        );
      }

      setStations((prev) => ({
        ...prev,
        [stationId]: baseStation,
      }));

      setLines((prev) => {
        const list = createdAutoLine ? [...prev, createdAutoLine] : prev;
        return list.map((line) => {
          if (line.id !== targetLineId) return line;
          const nextSections = getLineSections(line).map((s) => [...s]);
          const nextMeta = { ...line.segmentMeta };

          if (insertOnSegment) {
            const sIdx = insertOnSegment.sectionIndex ?? 0;
            const sec = nextSections[sIdx];
            if (sec) {
              const idx = insertOnSegment.segmentIndex;
              const prevId = sec[idx];
              const nextId = sec[idx + 1];
              sec.splice(idx + 1, 0, stationId);
              if (prevId && nextId) {
                const inherited = resolveOrientedSegmentMeta(
                  nextMeta,
                  prevId,
                  nextId
                );
                delete nextMeta[segmentKey(prevId, nextId)];
                delete nextMeta[segmentKey(nextId, prevId)];
                const firstWps = splitResult?.firstWaypoints ?? [];
                const secondWps = splitResult?.secondWaypoints ?? [];
                nextMeta[segmentKey(prevId, stationId)] = {
                  alignment: inherited.alignment,
                  designSpeedKmh: inherited.designSpeedKmh,
                  ...(inherited.status === 'under-construction' ||
                  inherited.status === 'ready-to-open'
                    ? { status: inherited.status }
                    : {}),
                  ...(firstWps.length > 0 ? { waypoints: firstWps } : {}),
                  ...(segStamp
                    ? { buildIndex: segStamp.buildIndex, builtAt: segStamp.builtAt }
                    : {}),
                };
                nextMeta[segmentKey(stationId, nextId)] = {
                  alignment: inherited.alignment,
                  designSpeedKmh: inherited.designSpeedKmh,
                  ...(inherited.status === 'under-construction' ||
                  inherited.status === 'ready-to-open'
                    ? { status: inherited.status }
                    : {}),
                  ...(secondWps.length > 0 ? { waypoints: secondWps } : {}),
                  ...(segStamp2
                    ? { buildIndex: segStamp2.buildIndex, builtAt: segStamp2.builtAt }
                    : {}),
                };
              }
            }
            return syncLineWithSections(line, nextSections, nextMeta);
          }

          if (nextSections.length === 0) {
            const baseSingle =
              line.stationIds.length === 1
                ? [line.stationIds[0], stationId]
                : [stationId];
            if (baseSingle.length >= 2) {
              const firstSegStamp = segStamp ?? nextBuildStamp();
              nextMeta[segmentKey(baseSingle[0], baseSingle[1])] = {
                alignment: 'underground',
                designSpeedKmh: 80,
                status: 'ready-to-open',
                buildIndex: firstSegStamp.buildIndex,
                builtAt: firstSegStamp.builtAt,
              };
              return syncLineWithSections(line, [baseSingle], nextMeta);
            }
            return {
              ...line,
              stationIds: baseSingle,
              sections: [],
              segmentMeta: nextMeta,
            };
          }

          const lastSec = nextSections[nextSections.length - 1];
          const prevLast = lastSec[lastSec.length - 1];
          lastSec.push(stationId);
          if (prevLast) {
            nextMeta[segmentKey(prevLast, stationId)] = {
              alignment: 'underground',
              designSpeedKmh: 80,
              status: 'ready-to-open',
              ...(segStamp
                ? { buildIndex: segStamp.buildIndex, builtAt: segStamp.builtAt }
                : {}),
            };
          }
          return syncLineWithSections(line, nextSections, nextMeta);
        });
      });

      if (createdAutoLine) {
        setActiveLineId(createdAutoLine.id);
      } else if (insertOnSegment) {
        setActiveLineId(insertOnSegment.lineId);
      }

      setSelection({ kind: 'station', stationId });
      setInspectorCollapsed(false);

      if (!cached) {
        void fetchAndApplyStationNaming(stationId, pos, {
          seed: 0,
          applyPrimaryName: !extensionHooks?.generateStationName,
        });
      }
    },
    [
      activeLineId,
      extensionHooks,
      fetchAndApplyStationNaming,
      lines,
      nextBuildStamp,
      snapToGrid,
      stations,
      trySpendConstruction,
    ]
  );

  /**
   * 独立建站：在地图任意位置放置尚未接入线路的规划车站
   */
  const placeStandaloneStation = useCallback(
    (rawGeoPos: GeoPoint): string | null => {
      const pos = snapToGrid ? snapGeoPoint(rawGeoPos) : roundGeoPoint(rawGeoPos);
      const stationCostYi = estimateStationConstructionCostYi(
        'underground',
        'island',
        6,
        realismRef.current.formationPlatformLimit,
        'passage',
        {
          position: pos,
          cityPreset: cityPresetRef.current,
          customCityCenter: customCityRef.current?.center ?? null,
        }
      );

      if (!trySpendConstruction(stationCostYi, '新建独立车站', 'station')) {
        return null;
      }

      const stationId = `st-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`;
      const existingList = Object.values(stationsRef.current);
      const existingNames = existingList.map((s) => s.name);
      const cached = getCachedStationNameCandidates(pos, { existingNames });
      const codeNum = String(existingList.length + 1).padStart(2, '0');

      const stStamp = nextBuildStamp();
      const baseStation: MetroStation = {
        id: stationId,
        name: cached?.candidates[0] ?? '定位命名中',
        code: `ST-${codeNum}`,
        position: pos,
        alignment: 'underground',
        platformType: 'island',
        depthMeters: -14,
        buildIndex: stStamp.buildIndex,
        builtAt: stStamp.builtAt,
        namingContext: {
          districtName: cached?.districtName,
          nearbyContext: cached?.nearbyContext,
          candidates: cached?.candidates ?? [],
          regenSeed: 0,
          autoGenerated: true,
          isLoading: !cached,
          manuallyEdited: false,
        },
      };

      if (extensionHooks?.generateStationName) {
        baseStation.name = extensionHooks.generateStationName(
          baseStation,
          cached?.districtName
        );
      }

      setStations((prev) => ({
        ...prev,
        [stationId]: baseStation,
      }));
      setSelection({ kind: 'station', stationId });

      if (!cached) {
        void fetchAndApplyStationNaming(stationId, pos, {
          seed: 0,
          applyPrimaryName: !extensionHooks?.generateStationName,
        });
      }

      return stationId;
    },
    [extensionHooks, fetchAndApplyStationNaming, nextBuildStamp, snapToGrid, trySpendConstruction]
  );

  /**
   * 画笔连线：支持单线多段独立建段、无级自由走线弯点、敷设方式选择、真实施工工期、端点延伸、闭合成环与跨线换乘
   */
  const connectStationsOnLine = useCallback(
    (
      requestedLineId: string | null,
      fromStationId: string,
      toStationId: string,
      defaultStatus: SegmentOperationStatus = 'operational',
      routeOpts?: {
        waypoints?: GeoPoint[];
        crossesWaterOverride?: boolean;
        alignment?: TrackAlignmentType;
        instantBuild?: boolean;
        simTotalMinute?: number;
      }
    ): {
      ok: boolean;
      connectedEndStationId?: string;
      closedLoop?: boolean;
      mergedSections?: boolean;
      createdNewSection?: boolean;
      startedConstruction?: boolean;
      constructionDays?: number;
      alignmentUsed?: TrackAlignmentType;
      lineId?: string;
      message?: string;
    } => {
      if (fromStationId === toStationId) {
        return { ok: false };
      }

      const stFrom = stationsRef.current[fromStationId];
      const stTo = stationsRef.current[toStationId];
      if (!stFrom || !stTo) {
        return { ok: false, message: '未找到目标车站' };
      }

      const currentLines = linesRef.current;
      let targetLine =
        (requestedLineId
          ? currentLines.find((l) => l.id === requestedLineId)
          : undefined) ??
        (activeLineIdRef.current
          ? currentLines.find((l) => l.id === activeLineIdRef.current)
          : undefined);

      let createdAutoLine: MetroLine | null = null;
      if (!targetLine) {
        const nextIdx = currentLines.length + 1;
        const palette =
          CHINA_METRO_PALETTE[(nextIdx - 1) % CHINA_METRO_PALETTE.length];
        createdAutoLine = {
          id: `line-${Date.now().toString(36)}`,
          name: `${nextIdx}号线`,
          color: palette.color,
          stationIds: [],
          sections: [],
          segmentMeta: {},
        };
        targetLine = createdAutoLine;
      }

      const sections = getLineSections(targetLine);

      // 检查两站是否已经直接相连
      for (const sec of sections) {
        for (let i = 0; i < sec.length - 1; i += 1) {
          if (
            (sec[i] === fromStationId && sec[i + 1] === toStationId) ||
            (sec[i] === toStationId && sec[i + 1] === fromStationId)
          ) {
            return {
              ok: false,
              message: `「${stFrom.name}」与「${stTo.name}」在${targetLine.name}已直接相连`,
            };
          }
        }
      }

      const locateInSections = (sid: string) => {
        for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
          const sec = sections[sIdx];
          if (!sec.includes(sid)) continue;
          if (isSectionLoop(sec)) {
            return {
              sectionIndex: sIdx,
              role: 'loop' as const,
            };
          }
          if (sec[0] === sid) {
            return { sectionIndex: sIdx, role: 'head' as const };
          }
          if (sec[sec.length - 1] === sid) {
            return { sectionIndex: sIdx, role: 'tail' as const };
          }
          return { sectionIndex: sIdx, role: 'interior' as const };
        }
        return null;
      };

      const locFrom = locateInSections(fromStationId);
      const locTo = locateInSections(toStationId);

      if (locFrom?.role === 'loop' || locFrom?.role === 'interior') {
        return {
          ok: false,
          message: `「${stFrom.name}」已在${targetLine.name}的${
            locFrom.role === 'loop' ? '闭合环线' : '区段中段'
          }，请从开放端点连线或新建独立区段`,
        };
      }
      if (locTo?.role === 'loop' || locTo?.role === 'interior') {
        return {
          ok: false,
          message: `「${stTo.name}」已在${targetLine.name}的${
            locTo.role === 'loop' ? '闭合环线' : '区段中段'
          }，请从开放端点连线或新建独立区段`,
        };
      }

      let nextSections = sections.map((s) => [...s]);
      let segFromId = fromStationId;
      let segToId = toStationId;
      let closedLoop = false;
      let mergedSections = false;
      let createdNewSection = false;
      let connectedEndStationId = toStationId;

      if (!locFrom && !locTo) {
        // 情况1：两点均不在当前线路任意区段中 -> 为该线路创建新的独立区段
        nextSections.push([fromStationId, toStationId]);
        createdNewSection = sections.length > 0;
        connectedEndStationId = toStationId;
      } else if (locFrom && !locTo) {
        // 情况2：起点为某区段端点，终点为未接入本线的站点 -> 延伸该区段
        const sec = nextSections[locFrom.sectionIndex];
        if (locFrom.role === 'tail') {
          sec.push(toStationId);
          segFromId = fromStationId;
          segToId = toStationId;
        } else {
          sec.unshift(toStationId);
          segFromId = toStationId;
          segToId = fromStationId;
        }
        connectedEndStationId = toStationId;
      } else if (!locFrom && locTo) {
        // 情况3：起点未接入本线，终点为某区段端点 -> 反向延伸
        const sec = nextSections[locTo.sectionIndex];
        if (locTo.role === 'tail') {
          sec.push(fromStationId);
          segFromId = toStationId;
          segToId = fromStationId;
        } else {
          sec.unshift(fromStationId);
          segFromId = fromStationId;
          segToId = toStationId;
        }
        connectedEndStationId = fromStationId;
      } else if (locFrom && locTo) {
        if (locFrom.sectionIndex === locTo.sectionIndex) {
          // 情况4：同一区段首尾相接 -> 闭合成环线
          const sec = nextSections[locFrom.sectionIndex];
          if (sec.length < 3) {
            return {
              ok: false,
              message: '同一区段至少连接 3 座车站后才可闭合成环线',
            };
          }
          const headId = sec[0];
          const tailId = sec[sec.length - 1];
          sec.push(headId);
          segFromId = tailId;
          segToId = headId;
          closedLoop = true;
          connectedEndStationId = toStationId;
        } else {
          // 情况5：不同独立区段的端点相接 -> 贯通合并为同一条连续区段！
          const idxA = locFrom.sectionIndex;
          const idxB = locTo.sectionIndex;
          const secA = nextSections[idxA];
          const secB = nextSections[idxB];
          const setB = new Set(secB);
          if (secA.some((id) => setB.has(id))) {
            return {
              ok: false,
              message: `两段区段存在共用换乘节点，暂不支持直接交叉合并`,
            };
          }

          let merged: string[];
          if (locFrom.role === 'tail' && locTo.role === 'head') {
            merged = [...secA, ...secB];
            segFromId = fromStationId;
            segToId = toStationId;
          } else if (locFrom.role === 'tail' && locTo.role === 'tail') {
            merged = [...secA, ...[...secB].reverse()];
            segFromId = fromStationId;
            segToId = toStationId;
          } else if (locFrom.role === 'head' && locTo.role === 'tail') {
            merged = [...secB, ...secA];
            segFromId = toStationId;
            segToId = fromStationId;
          } else {
            // head <-> head
            merged = [...[...secA].reverse(), ...secB];
            segFromId = fromStationId;
            segToId = toStationId;
          }

          const keepIdx = Math.min(idxA, idxB);
          const dropIdx = Math.max(idxA, idxB);
          nextSections[keepIdx] = merged;
          nextSections = nextSections.filter((_, i) => i !== dropIdx);
          mergedSections = true;
          connectedEndStationId = toStationId;
        }
      }

      // 将画笔点击顺序 (fromStationId -> toStationId) 的控制点对齐至最终存储方向 (segFromId -> segToId)
      const rawWps = routeOpts?.waypoints ?? [];
      const orientedWaypoints =
        rawWps.length > 0
          ? segFromId === fromStationId
            ? rawWps.map((p) => roundGeoPoint(p))
            : [...rawWps].reverse().map((p) => roundGeoPoint(p))
          : undefined;

      const alignmentUsed: TrackAlignmentType =
        routeOpts?.alignment ?? 'underground';
      const { defaultSpeedKmh, rollingStockType } =
        resolveLineSpeedAndStock(targetLine);
      const costStA = stationsRef.current[segFromId]!;
      const costStB = stationsRef.current[segToId]!;

      const alignmentValidation = validateSegmentAlignmentAtArea(
        costStA.position,
        costStB.position,
        alignmentUsed,
        cityPresetRef.current,
        {
          customCityCenter: customCityRef.current?.center ?? null,
          fromStation: costStA,
          toStation: costStB,
          waypoints: orientedWaypoints,
        }
      );
      if (!alignmentValidation.ok) {
        setBudgetAlert(alignmentValidation.reason);
        return {
          ok: false,
          message: alignmentValidation.reason,
        };
      }

      const maxTodLevel = Math.max(
        costStA.todState?.level ?? 1,
        costStB.todState?.level ?? 1
      ) as TodLevel;
      const segDetail = estimateSegmentConstructionCost(
        costStA.position,
        costStB.position,
        alignmentUsed,
        cityPresetRef.current,
        orientedWaypoints,
        {
          waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
          customCityActive: Boolean(customCityRef.current),
          customCityCenter: customCityRef.current?.center ?? null,
          todLevel: maxTodLevel,
          designSpeedKmh: defaultSpeedKmh,
          rollingStockType,
          crossesWaterOverride: routeOpts?.crossesWaterOverride,
        }
      );

      const alignLabel = TRACK_ALIGNMENT_SPECS[alignmentUsed].shortLabel;
      const label = segDetail.crossesWater
        ? `${targetLine.name} 跨水${alignLabel}区间（${costStA.name}—${costStB.name}）`
        : mergedSections
        ? `${targetLine.name} ${alignLabel}贯通合并（${costStA.name}—${costStB.name}）`
        : `${targetLine.name} 新建${alignLabel}区间（${costStA.name}—${costStB.name}）`;

      if (!trySpendConstruction(segDetail.totalYi, label, 'segment')) {
        return { ok: false };
      }

      const effectiveInstantBuild =
        !isBudgetConstrainedMode(economyModeRef.current) &&
        Boolean(routeOpts?.instantBuild ?? instantBuildRef.current);
      const isManualReserved = defaultStatus === 'under-construction';
      const startsTimedConstruction =
        defaultStatus === 'operational' && !effectiveInstantBuild;
      const startTotalMinute =
        routeOpts?.simTotalMinute ?? currentSimTotalMinuteRef.current;

      const finalLineId = targetLine.id;
      setStations((prev) => {
        const sA = prev[fromStationId];
        const sB = prev[toStationId];
        if (!sA && !sB) return prev;
        const next = { ...prev };
        if (sA) {
          const nextMap = assignDepthForLineAtStation(sA, finalLineId, alignmentUsed);
          next[fromStationId] = {
            ...sA,
            depthMeters: sA.depthMeters ?? nextMap[finalLineId],
            lineDepthsMeters: nextMap,
          };
        }
        if (sB) {
          const nextMap = assignDepthForLineAtStation(sB, finalLineId, alignmentUsed);
          next[toStationId] = {
            ...sB,
            depthMeters: sB.depthMeters ?? nextMap[finalLineId],
            lineDepthsMeters: nextMap,
          };
        }
        return next;
      });

      const segStamp = nextBuildStamp(startTotalMinute);
      setLines((prev) => {
        const list = createdAutoLine ? [...prev, createdAutoLine] : prev;
        return list.map((line) => {
          if (line.id !== finalLineId) return line;
          const nextMeta = { ...line.segmentMeta };
          nextMeta[segmentKey(segFromId, segToId)] = {
            alignment: alignmentUsed,
            designSpeedKmh: defaultSpeedKmh,
            buildIndex: segStamp.buildIndex,
            builtAt: segStamp.builtAt,
            ...(orientedWaypoints && orientedWaypoints.length > 0
              ? { waypoints: orientedWaypoints }
              : {}),
            ...(segDetail.crossesWater ? { crossesWater: true } : {}),
            ...(isManualReserved
              ? { status: 'under-construction' }
              : startsTimedConstruction
              ? {
                  status: 'under-construction',
                  constructionStartTotalMinute: startTotalMinute,
                  constructionDurationMinutes: segDetail.constructionDurationMinutes,
                }
              : {
                  // 嚴禁建好一段就自動開通：即使瞬間完工，也預設進入「完工待開通」等待玩家手動開通
                  status: 'ready-to-open',
                }),
          };
          return syncLineWithSections(line, nextSections, nextMeta);
        });
      });

      if (createdAutoLine) {
        setActiveLineId(createdAutoLine.id);
      }

      return {
        ok: true,
        lineId: finalLineId,
        closedLoop,
        mergedSections,
        createdNewSection,
        startedConstruction: startsTimedConstruction,
        constructionDays: segDetail.constructionDays,
        alignmentUsed,
        connectedEndStationId,
      };
    },
    [nextBuildStamp, trySpendConstruction]
  );

  /**
   * 建造车辆段 / 停车场（按城市圈层地价自动计算郊区低地价折扣）
   */
  const placeDepot = useCallback(
    (
      rawGeoPos: GeoPoint,
      tier: DepotTier = 'depot',
      crossesWater = false
    ): string | null => {
      const pos = snapToGrid ? snapGeoPoint(rawGeoPos) : roundGeoPoint(rawGeoPos);
      const cityCenter =
        customCityRef.current?.center ?? CITY_PRESETS[cityPresetRef.current].center;
      const costInfo = estimateDepotConstructionCostYi(
        pos,
        cityCenter,
        tier,
        crossesWater
      );
      const spec = DEPOT_SPECS[tier];
      const existingList = Object.values(depotsRef.current);
      const labelNum = existingList.length + 1;
      const cached = getCachedStationNameCandidates(pos, { existingNames: [] });
      const baseName = cached?.candidates[0]
        ? `${cached.candidates[0]}${spec.label}`
        : `${labelNum}号${spec.label}`;

      if (
        !trySpendConstruction(
          costInfo.totalYi,
          `新建${spec.label}「${baseName}」（${costInfo.landZoneLabel}）`,
          'depot'
        )
      ) {
        return null;
      }

      const depotId = `depot-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`;

      const depotStamp = nextBuildStamp();
      const newDepot: MetroDepot = {
        id: depotId,
        name: baseName,
        position: pos,
        tier,
        connectedStationId: null,
        connectedLineId: activeLineIdRef.current ?? null,
        buildIndex: depotStamp.buildIndex,
        builtAt: depotStamp.builtAt,
      };

      setDepots((prev) => ({
        ...prev,
        [depotId]: newDepot,
      }));
      setSelection({ kind: 'depot', depotId });
      setInspectorCollapsed(false);
      return depotId;
    },
    [nextBuildStamp, snapToGrid, trySpendConstruction]
  );

  const moveDepot = useCallback(
    (depotId: string, rawPos: GeoPoint) => {
      const nextPos = snapToGrid ? snapGeoPoint(rawPos) : roundGeoPoint(rawPos);
      const current = depotsRef.current[depotId];
      if (!current) return;

      const cityCenter =
        customCityRef.current?.center ?? CITY_PRESETS[cityPresetRef.current].center;
      const oldCost = estimateDepotConstructionCostYi(
        current.position,
        cityCenter,
        current.tier
      );
      const newCost = estimateDepotConstructionCostYi(
        nextPos,
        cityCenter,
        current.tier
      );
      const delta = newCost.totalYi - oldCost.totalYi;
      if (delta > 0.05) {
        if (
          !trySpendConstruction(
            delta,
            `迁移车辆段「${current.name}」至${newCost.landZoneLabel}`,
            'depot'
          )
        ) {
          setDepots((prev) => ({ ...prev }));
          return;
        }
      }

      setDepots((prev) => {
        const cur = prev[depotId];
        if (!cur) return prev;
        return {
          ...prev,
          [depotId]: {
            ...cur,
            position: nextPos,
          },
        };
      });
    },
    [snapToGrid, trySpendConstruction]
  );

  const updateDepot = useCallback(
    (depotId: string, patch: Partial<MetroDepot>) => {
      const current = depotsRef.current[depotId];
      if (!current) return;

      if (patch.tier && patch.tier !== current.tier) {
        const cityCenter =
          customCityRef.current?.center ??
          CITY_PRESETS[cityPresetRef.current].center;
        const oldCost = estimateDepotConstructionCostYi(
          current.position,
          cityCenter,
          current.tier
        );
        const newCost = estimateDepotConstructionCostYi(
          current.position,
          cityCenter,
          patch.tier
        );
        const delta = newCost.totalYi - oldCost.totalYi;
        if (delta > 0.02) {
          if (
            !trySpendConstruction(
              delta,
              `扩建「${current.name}」为${DEPOT_SPECS[patch.tier].label}`,
              'depot'
            )
          ) {
            return;
          }
        }
      }

      setDepots((prev) => {
        const cur = prev[depotId];
        if (!cur) return prev;
        return {
          ...prev,
          [depotId]: {
            ...cur,
            ...patch,
          },
        };
      });
    },
    [trySpendConstruction]
  );

  const connectDepotToStation = useCallback(
    (
      depotId: string,
      stationId: string,
      waypoints?: GeoPoint[],
      crossesWaterOverride?: boolean
    ): boolean => {
      const depot = depotsRef.current[depotId];
      const st = stationsRef.current[stationId];
      if (!depot || !st) return false;

      const leadCost = estimateDepotLeadTrackCost(
        depot.position,
        st.position,
        cityPresetRef.current,
        waypoints,
        {
          waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
          customCityActive: Boolean(customCityRef.current),
          crossesWaterOverride,
        }
      );

      if (
        !trySpendConstruction(
          leadCost.totalYi,
          `修筑出入段线：${depot.name} → ${st.name}`,
          'depot'
        )
      ) {
        return false;
      }

      // 自动判定该站所属线路
      const servingLine =
        linesRef.current.find(
          (l) =>
            l.id === activeLineIdRef.current &&
            getLineUniqueStationIds(l).includes(stationId)
        ) ??
        linesRef.current.find((l) =>
          getLineUniqueStationIds(l).includes(stationId)
        );

      const cleanWps =
        waypoints && waypoints.length > 0
          ? waypoints.map((p) => roundGeoPoint(p))
          : undefined;

      setDepots((prev) => {
        const cur = prev[depotId];
        if (!cur) return prev;
        return {
          ...prev,
          [depotId]: {
            ...cur,
            connectedStationId: stationId,
            connectedLineId: servingLine?.id ?? cur.connectedLineId ?? null,
            leadWaypoints: cleanWps,
            crossesWater: leadCost.crossesWater || undefined,
          },
        };
      });
      return true;
    },
    [trySpendConstruction]
  );

  const disconnectDepot = useCallback((depotId: string) => {
    setDepots((prev) => {
      const cur = prev[depotId];
      if (!cur) return prev;
      return {
        ...prev,
        [depotId]: {
          ...cur,
          connectedStationId: null,
          leadWaypoints: undefined,
          crossesWater: undefined,
        },
      };
    });
  }, []);

  const deleteDepot = useCallback((depotId: string) => {
    setDepots((prev) => {
      const copy = { ...prev };
      delete copy[depotId];
      return copy;
    });
    setSelection((prevSel) => {
      if (prevSel?.kind === 'depot' && prevSel.depotId === depotId) return null;
      return prevSel;
    });
  }, []);

  /**
   * 建造主变电所（110kV 标准所 45MW / 220kV 枢纽所 90MW）并自动关联周边运营线路
   */
  const placeSubstation = useCallback(
    (
      rawGeoPos: GeoPoint,
      tier: SubstationTier = 'standard'
    ): string | null => {
      const pos = snapToGrid ? snapGeoPoint(rawGeoPos) : roundGeoPoint(rawGeoPos);
      const cityCenter =
        customCityRef.current?.center ?? CITY_PRESETS[cityPresetRef.current].center;
      const costInfo = estimateSubstationConstructionCostYi(pos, cityCenter, tier);
      const spec = SUBSTATION_SPECS[tier];
      const existingList = Object.values(substationsRef.current);
      const cached = getCachedStationNameCandidates(pos, { existingNames: [] });
      const baseName = cached?.candidates[0]
        ? `${cached.candidates[0]}主变电所`
        : `${existingList.length + 1}号主变电所`;

      if (
        !trySpendConstruction(
          costInfo.totalYi,
          `新建「${baseName}」（${spec.capacityMw} MW · ${costInfo.landZoneLabel}）`,
          'substation'
        )
      ) {
        return null;
      }

      const substationId = `sub-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 5)}`;
      const autoLines = findAutoMatchedLineIdsForSubstation(
        pos,
        spec.coverageRadiusKm,
        linesRef.current,
        stationsRef.current
      );

      const subStamp = nextBuildStamp();
      const newSub: MetroSubstation = {
        id: substationId,
        name: baseName,
        position: pos,
        tier,
        buildIndex: subStamp.buildIndex,
        builtAt: subStamp.builtAt,
        ...(autoLines.length > 0 ? { connectedLineIds: autoLines } : {}),
      };

      setSubstations((prev) => ({
        ...prev,
        [substationId]: newSub,
      }));
      setSelection({ kind: 'substation', substationId });
      setInspectorCollapsed(false);
      return substationId;
    },
    [nextBuildStamp, snapToGrid, trySpendConstruction]
  );

  const moveSubstation = useCallback(
    (substationId: string, rawPos: GeoPoint) => {
      const nextPos = snapToGrid ? snapGeoPoint(rawPos) : roundGeoPoint(rawPos);
      const current = substationsRef.current[substationId];
      if (!current) return;

      const cityCenter =
        customCityRef.current?.center ?? CITY_PRESETS[cityPresetRef.current].center;
      const oldCost = estimateSubstationConstructionCostYi(
        current.position,
        cityCenter,
        current.tier
      );
      const newCost = estimateSubstationConstructionCostYi(
        nextPos,
        cityCenter,
        current.tier
      );
      const delta = newCost.totalYi - oldCost.totalYi;
      if (delta > 0.05) {
        if (
          !trySpendConstruction(
            delta,
            `迁移主变电所「${current.name}」至${newCost.landZoneLabel}`,
            'substation'
          )
        ) {
          setSubstations((prev) => ({ ...prev }));
          return;
        }
      }

      setSubstations((prev) => {
        const cur = prev[substationId];
        if (!cur) return prev;
        return {
          ...prev,
          [substationId]: {
            ...cur,
            position: nextPos,
          },
        };
      });
    },
    [snapToGrid, trySpendConstruction]
  );

  const updateSubstation = useCallback(
    (substationId: string, patch: Partial<MetroSubstation>) => {
      const current = substationsRef.current[substationId];
      if (!current) return;

      if (patch.tier && patch.tier !== current.tier) {
        const cityCenter =
          customCityRef.current?.center ??
          CITY_PRESETS[cityPresetRef.current].center;
        const oldCost = estimateSubstationConstructionCostYi(
          current.position,
          cityCenter,
          current.tier
        );
        const newCost = estimateSubstationConstructionCostYi(
          current.position,
          cityCenter,
          patch.tier
        );
        const delta = newCost.totalYi - oldCost.totalYi;
        if (delta > 0.02) {
          if (
            !trySpendConstruction(
              delta,
              `增容改造「${current.name}」至 ${SUBSTATION_SPECS[patch.tier].capacityMw} MW`,
              'substation'
            )
          ) {
            return;
          }
        }
      }

      setSubstations((prev) => {
        const cur = prev[substationId];
        if (!cur) return prev;
        return {
          ...prev,
          [substationId]: {
            ...cur,
            ...patch,
          },
        };
      });
    },
    [trySpendConstruction]
  );

  const toggleSubstationLine = useCallback(
    (substationId: string, lineId: string) => {
      setSubstations((prev) => {
        const cur = prev[substationId];
        if (!cur) return prev;
        const spec = SUBSTATION_SPECS[cur.tier];
        const autoMatched = findAutoMatchedLineIdsForSubstation(
          cur.position,
          spec.coverageRadiusKm,
          linesRef.current,
          stationsRef.current
        );
        const baseList =
          cur.connectedLineIds && cur.connectedLineIds.length > 0
            ? cur.connectedLineIds
            : autoMatched;
        const exists = baseList.includes(lineId);
        const nextList = exists
          ? baseList.filter((id) => id !== lineId)
          : [...baseList, lineId];
        return {
          ...prev,
          [substationId]: {
            ...cur,
            connectedLineIds: nextList,
          },
        };
      });
    },
    []
  );

  const deleteSubstation = useCallback((substationId: string) => {
    setSubstations((prev) => {
      const copy = { ...prev };
      delete copy[substationId];
      return copy;
    });
    setSelection((prevSel) => {
      if (prevSel?.kind === 'substation' && prevSel.substationId === substationId) {
        return null;
      }
      return prevSel;
    });
  }, []);

  const upgradeStationTurnback = useCallback(
    (stationId: string, targetType: TurnbackTrackType): boolean => {
      const st = stationsRef.current[stationId];
      if (!st) return false;
      const curType: TurnbackTrackType = st.turnbackType ?? 'single-crossover';
      if (curType === targetType) return true;

      const deltaCost = Math.max(
        0,
        TURNBACK_SPECS[targetType].upgradeCostYi -
          TURNBACK_SPECS[curType].upgradeCostYi
      );
      if (deltaCost > 0.01) {
        if (
          !trySpendConstruction(
            deltaCost,
            `「${st.name}」增设${TURNBACK_SPECS[targetType].label}`,
            'upgrade'
          )
        ) {
          return false;
        }
      }

      setStations((prev) => {
        const cur = prev[stationId];
        if (!cur) return prev;
        return {
          ...prev,
          [stationId]: {
            ...cur,
            turnbackType: targetType,
          },
        };
      });
      return true;
    },
    [trySpendConstruction]
  );

  const upgradeStationTransferType = useCallback(
    (stationId: string, targetType: TransferType): boolean => {
      const st = stationsRef.current[stationId];
      if (!st) return false;
      const curType = getStationTransferType(st);
      if (curType === targetType) return true;

      const deltaCost = Math.max(
        0,
        TRANSFER_TYPE_SPECS[targetType].costOffsetYi -
          TRANSFER_TYPE_SPECS[curType].costOffsetYi
      );
      if (deltaCost > 0.01) {
        if (
          !trySpendConstruction(
            deltaCost,
            `「${st.name}」改造为${TRANSFER_TYPE_SPECS[targetType].label}`,
            'upgrade'
          )
        ) {
          return false;
        }
      }

      setStations((prev) => {
        const cur = prev[stationId];
        if (!cur) return prev;
        return {
          ...prev,
          [stationId]: {
            ...cur,
            transferType: targetType,
          },
        };
      });
      return true;
    },
    [trySpendConstruction]
  );

  const toggleStationPsd = useCallback(
    (stationId: string): boolean => {
      const st = stationsRef.current[stationId];
      if (!st) return false;
      const nextValue = !st.hasPlatformScreenDoors;
      if (nextValue) {
        if (
          !trySpendConstruction(
            PSD_UPGRADE_COST_YI,
            `「${st.name}」加装安全屏蔽门 (PSD)`,
            'upgrade'
          )
        ) {
          return false;
        }
      }
      setStations((prev) => {
        const cur = prev[stationId];
        if (!cur) return prev;
        return {
          ...prev,
          [stationId]: {
            ...cur,
            hasPlatformScreenDoors: nextValue ? true : undefined,
          },
        };
      });
      return true;
    },
    [trySpendConstruction]
  );

  const toggleStationThroughService = useCallback(
    (stationId: string, lineAId: string, lineBId: string) => {
      if (lineAId === lineBId) return;
      const pair = canonicalThroughServicePair(lineAId, lineBId);
      setStations((prev) => {
        const cur = prev[stationId];
        if (!cur) return prev;
        const existing = cur.throughServicePairs ?? [];
        const exists = existing.some(
          (p) =>
            (p.lineAId === pair.lineAId && p.lineBId === pair.lineBId) ||
            (p.lineAId === pair.lineBId && p.lineBId === pair.lineAId)
        );
        const nextPairs = exists
          ? existing.filter(
              (p) =>
                !(
                  (p.lineAId === pair.lineAId && p.lineBId === pair.lineBId) ||
                  (p.lineAId === pair.lineBId && p.lineBId === pair.lineAId)
                )
            )
          : [...existing, pair];
        return {
          ...prev,
          [stationId]: {
            ...cur,
            throughServicePairs: nextPairs.length > 0 ? nextPairs : undefined,
          },
        };
      });
    },
    []
  );

  /**
   * 单独拆除指定区段的某一段区间（保留所有车站；若从区段中间拆断，自动在该线路内部拆分为两段继续各自独立运营）
   */
  const eraseSegment = useCallback(
    (lineId: string, sectionIndex: number, segmentIndex: number) => {
      let splitFeedback = false;
      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const sections = getLineSections(line).map((s) => [...s]);
          const targetSec = sections[sectionIndex];
          if (
            !targetSec ||
            segmentIndex < 0 ||
            segmentIndex >= targetSec.length - 1
          ) {
            return line;
          }

          const fromId = targetSec[segmentIndex];
          const toId = targetSec[segmentIndex + 1];
          const nextMeta: Record<string, SegmentMeta> = { ...line.segmentMeta };
          delete nextMeta[segmentKey(fromId, toId)];
          delete nextMeta[segmentKey(toId, fromId)];

          if (isSectionLoop(targetSec)) {
            // 环线拆掉某段后展开为单条开放区段
            const core = targetSec.slice(0, -1);
            const n = core.length;
            const rotated: string[] = [];
            for (let step = 0; step < n; step += 1) {
              rotated.push(core[(segmentIndex + 1 + step) % n]);
            }
            sections[sectionIndex] = rotated;
            return syncLineWithSections(line, sections, nextMeta);
          }

          const leftIds = targetSec.slice(0, segmentIndex + 1);
          const rightIds = targetSec.slice(segmentIndex + 1);
          const replacements: string[][] = [];
          if (leftIds.length >= 2) replacements.push(leftIds);
          if (rightIds.length >= 2) replacements.push(rightIds);
          if (replacements.length === 2) {
            splitFeedback = true;
          }

          sections.splice(sectionIndex, 1, ...replacements);
          return syncLineWithSections(line, sections, nextMeta);
        })
      );

      setSelection((prevSel) => {
        if (prevSel?.kind === 'segment' && prevSel.lineId === lineId) {
          return null;
        }
        return prevSel;
      });

      return splitFeedback;
    },
    []
  );

  /**
   * 一键切换整段区段的运营状态（正式运营 <-> 待开通/在建）
   * 若某个区间属于「尚未手动开通的分段开通区间」，严禁在此绕过整段验收直接开通。
   */
  const setSectionOperationStatus = useCallback(
    (
      lineId: string,
      sectionIndex: number,
      status: SegmentOperationStatus,
      opts?: { onlyReady?: boolean }
    ) => {
      let skippedLocked = 0;
      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const sections = getLineSections(line);
          const targetSec = sections[sectionIndex];
          if (!targetSec) return line;
          const nextMeta = { ...line.segmentMeta };
          for (let i = 0; i < targetSec.length - 1; i += 1) {
            const fromId = targetSec[i];
            const toId = targetSec[i + 1];
            const existing = resolveOrientedSegmentMeta(nextMeta, fromId, toId);
            if (status === 'operational') {
              const lockCheck = canOpenSegmentIndividually(line, fromId, toId);
              if (!lockCheck.allowed) {
                skippedLocked += 1;
                continue;
              }
            }
            if (
              opts?.onlyReady &&
              status === 'operational' &&
              existing.status !== 'ready-to-open'
            ) {
              continue;
            }
            delete nextMeta[segmentKey(toId, fromId)];
            const updated: SegmentMeta = {
              ...existing,
              status,
            };
            if (updated.status === 'operational') {
              if (
                existing.status === 'under-construction' ||
                existing.status === 'ready-to-open'
              ) {
                const openStamp = nextBuildStamp();
                updated.openedBuildIndex = openStamp.buildIndex;
                updated.openedAt = openStamp.builtAt;
              }
              delete updated.status;
              delete updated.constructionStartTotalMinute;
              delete updated.constructionDurationMinutes;
            } else {
              delete updated.constructionStartTotalMinute;
              delete updated.constructionDurationMinutes;
            }
            nextMeta[segmentKey(fromId, toId)] = updated;
          }
          return {
            ...line,
            segmentMeta: nextMeta,
          };
        })
      );
      if (status === 'operational' && skippedLocked > 0) {
        setBudgetAlert(
          `有 ${skippedLocked} 个区间属于尚未开通的「分段开通区间」，须待该整段全部完工后手动确认开通`
        );
      }
    },
    [nextBuildStamp]
  );

  /**
   * 玩家主动划定「分段开通区间」（包含多个连续车站与中间所有轨道）。
   * 若范围内已有站点或轨道，会自动将未开通区间维持在「待开通/在建」，绝不自动开通。
   */
  const createOpeningPhase = useCallback(
    (
      lineId: string,
      sectionIndex: number,
      startStationId: string,
      endStationId: string,
      customName?: string
    ): { ok: boolean; reason?: string; phaseId?: string } => {
      const targetLine = linesRef.current.find((l) => l.id === lineId);
      if (!targetLine) return { ok: false, reason: '找不到指定线路' };
      const sections = getLineSections(targetLine);
      const sec = sections[sectionIndex];
      if (!sec || sec.length < 2) {
        return { ok: false, reason: '指定区段无效或不足 2 座车站' };
      }
      const idxA = sec.indexOf(startStationId);
      const idxB = sec.indexOf(endStationId);
      if (idxA < 0 || idxB < 0 || idxA === idxB) {
        return { ok: false, reason: '请选择两座不同的连续车站作为起终点' };
      }
      const lo = Math.min(idxA, idxB);
      const hi = Math.max(idxA, idxB);
      const slice = sec.slice(lo, hi + 1);
      if (slice.length < 2) {
        return { ok: false, reason: '分段开通区间至少须包含 2 座车站' };
      }

      // 防止与已存在的未开通分段区间重叠，避免歧义锁定
      const slicePairs = new Set<string>();
      for (let i = 0; i < slice.length - 1; i += 1) {
        slicePairs.add(`${slice[i]}|${slice[i + 1]}`);
        slicePairs.add(`${slice[i + 1]}|${slice[i]}`);
      }
      const existingPhases = targetLine.openingPhases ?? [];
      for (const ep of existingPhases) {
        if (ep.opened) continue;
        for (let i = 0; i < ep.stationIds.length - 1; i += 1) {
          if (slicePairs.has(`${ep.stationIds[i]}|${ep.stationIds[i + 1]}`)) {
            return {
              ok: false,
              reason: `所选范围与未开通区间「${ep.name}」重叠，请先调整范围或移除旧区间`,
            };
          }
        }
      }

      const stStartName = stationsRef.current[slice[0]]?.name ?? slice[0];
      const stEndName =
        stationsRef.current[slice[slice.length - 1]]?.name ??
        slice[slice.length - 1];
      const phaseId = `phase-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      const name =
        customName?.trim() || `${stStartName}—${stEndName}（${slice.length}站）`;
      const newPhase: OpeningPhase = {
        id: phaseId,
        name: name.slice(0, 40),
        sectionIndex,
        stationIds: slice,
        opened: false,
      };

      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const nextMeta = { ...line.segmentMeta };
          // 将该新建未开通分段区间内尚未正式运营或全部区间明确锁定为未开通（在建保持在建，已完工/未指定转为待开通）
          for (let i = 0; i < slice.length - 1; i += 1) {
            const fromId = slice[i];
            const toId = slice[i + 1];
            const existing = resolveOrientedSegmentMeta(nextMeta, fromId, toId);
            if (existing.status === 'under-construction') continue;
            delete nextMeta[segmentKey(toId, fromId)];
            nextMeta[segmentKey(fromId, toId)] = {
              ...existing,
              status: 'ready-to-open',
            };
          }
          return {
            ...line,
            segmentMeta: nextMeta,
            openingPhases: [...(line.openingPhases ?? []), newPhase],
          };
        })
      );

      return { ok: true, phaseId };
    },
    []
  );

  /**
   * 删除分段开通区间定义（不会自动开通任何未开通轨道）
   */
  const deleteOpeningPhase = useCallback((lineId: string, phaseId: string) => {
    setLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;
        const nextPhases = (line.openingPhases ?? []).filter(
          (p) => p.id !== phaseId
        );
        return {
          ...line,
          openingPhases: nextPhases.length > 0 ? nextPhases : undefined,
        };
      })
    );
  }, []);

  /**
   * 手动确认整段开通：只有当该分段区间内 100% 车站与全部中间轨道均已完工时才允许开通。
   */
  const openOpeningPhase = useCallback(
    (lineId: string, phaseId: string): { ok: boolean; reason?: string } => {
      const targetLine = linesRef.current.find((l) => l.id === lineId);
      if (!targetLine) return { ok: false, reason: '找不到指定线路' };
      const phase = (targetLine.openingPhases ?? []).find(
        (p) => p.id === phaseId
      );
      if (!phase) return { ok: false, reason: '找不到指定分段开通区间' };
      if (phase.opened) {
        return { ok: false, reason: `「${phase.name}」已经正式开通运营` };
      }

      const evalResult = evaluateOpeningPhaseStatus(
        targetLine,
        phase,
        stationsRef.current
      );
      if (!evalResult.isReadyToOpen) {
        const msg =
          evalResult.missingStations.length > 0 || evalResult.missingSegments > 0
            ? `「${phase.name}」尚有缺失车站或轨道（缺 ${evalResult.missingSegments} 段），无法提前开通`
            : `「${phase.name}」尚未整段完工（已完成 ${evalResult.completedSegments}/${evalResult.totalSegments} 段，仍有 ${evalResult.underConstructionSegments} 段施工中），严禁提前开通载客`;
        setBudgetAlert(msg);
        return { ok: false, reason: msg };
      }

      const openStamp = nextBuildStamp();
      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const nextMeta = { ...line.segmentMeta };
          for (let i = 0; i < phase.stationIds.length - 1; i += 1) {
            const fromId = phase.stationIds[i];
            const toId = phase.stationIds[i + 1];
            const existing = resolveOrientedSegmentMeta(nextMeta, fromId, toId);
            delete nextMeta[segmentKey(toId, fromId)];
            const updated: SegmentMeta = {
              ...existing,
              openedBuildIndex: existing.openedBuildIndex ?? openStamp.buildIndex,
              openedAt: existing.openedAt ?? openStamp.builtAt,
            };
            delete updated.status;
            delete updated.constructionStartTotalMinute;
            delete updated.constructionDurationMinutes;
            nextMeta[segmentKey(fromId, toId)] = updated;
          }
          const nextPhases = (line.openingPhases ?? []).map((p) =>
            p.id === phaseId
              ? { ...p, opened: true, openedAt: openStamp.builtAt }
              : p
          );
          return {
            ...line,
            segmentMeta: nextMeta,
            openingPhases: nextPhases,
          };
        })
      );

      return { ok: true };
    },
    [nextBuildStamp]
  );

  const moveStation = useCallback(
    (stationId: string, rawPos: GeoPoint) => {
      const nextPos = snapToGrid ? snapGeoPoint(rawPos) : roundGeoPoint(rawPos);
      const currentSnap = stationsRef.current[stationId];
      if (!currentSnap) return;

      let netDeltaCostYi = 0;
      let anyCrossWater = false;
      const costOpts = {
        waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
        customCityActive: Boolean(customCityRef.current),
        customCityCenter: customCityRef.current?.center ?? null,
      };
      for (const line of linesRef.current) {
        for (const sec of getLineSections(line)) {
          for (let i = 0; i < sec.length; i += 1) {
            if (sec[i] !== stationId) continue;
            const prevId = sec[i - 1];
            const nextId = sec[i + 1];
            if (prevId && stationsRef.current[prevId]) {
              const meta = resolveOrientedSegmentMeta(
                line.segmentMeta,
                prevId,
                stationId
              );
              const oldSeg = estimateSegmentConstructionCost(
                stationsRef.current[prevId].position,
                currentSnap.position,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints,
                costOpts
              );
              const newSeg = estimateSegmentConstructionCost(
                stationsRef.current[prevId].position,
                nextPos,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints,
                costOpts
              );
              netDeltaCostYi += newSeg.totalYi - oldSeg.totalYi;
              if (newSeg.crossesWater && !oldSeg.crossesWater) {
                anyCrossWater = true;
              }
            }
            if (nextId && stationsRef.current[nextId]) {
              const meta = resolveOrientedSegmentMeta(
                line.segmentMeta,
                stationId,
                nextId
              );
              const oldSeg = estimateSegmentConstructionCost(
                currentSnap.position,
                stationsRef.current[nextId].position,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints,
                costOpts
              );
              const newSeg = estimateSegmentConstructionCost(
                nextPos,
                stationsRef.current[nextId].position,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints,
                costOpts
              );
              netDeltaCostYi += newSeg.totalYi - oldSeg.totalYi;
              if (newSeg.crossesWater && !oldSeg.crossesWater) {
                anyCrossWater = true;
              }
            }
          }
        }
      }

      if (netDeltaCostYi > 0.02) {
        const moveLabel = anyCrossWater
          ? `改线迁移「${currentSnap.name}」（含跨水系段）`
          : `调整站位「${currentSnap.name}」延长区间`;
        if (!trySpendConstruction(netDeltaCostYi, moveLabel, 'segment')) {
          setStations((prev) => ({ ...prev }));
          return;
        }
      }

      setStations((prev) => {
        const current = prev[stationId];
        if (!current) return prev;
        return {
          ...prev,
          [stationId]: {
            ...current,
            position: nextPos,
            namingContext: {
              ...current.namingContext,
              regenSeed: 0,
              isLoading: true,
            },
          },
        };
      });

      const shouldAutoUpdateName =
        !currentSnap.namingContext?.manuallyEdited &&
        Boolean(currentSnap.namingContext?.autoGenerated);

      void fetchAndApplyStationNaming(stationId, nextPos, {
        seed: 0,
        applyPrimaryName: shouldAutoUpdateName,
      });
    },
    [fetchAndApplyStationNaming, snapToGrid, trySpendConstruction]
  );

  const regenerateStationCandidates = useCallback(
    (stationId: string) => {
      const current = stationsRef.current[stationId];
      if (!current) return;

      const nextSeed = (current.namingContext?.regenSeed ?? 0) + 1;
      const prevCandidates = current.namingContext?.candidates ?? [];
      const excludeNames = Array.from(
        new Set([...prevCandidates, current.name].filter(Boolean))
      );

      void fetchAndApplyStationNaming(stationId, current.position, {
        seed: nextSeed,
        excludeNames,
        applyPrimaryName: false,
      });
    },
    [fetchAndApplyStationNaming]
  );

  const ensureStationCandidates = useCallback(
    (stationId: string) => {
      const current = stationsRef.current[stationId];
      if (!current) return;
      if (current.namingContext?.isLoading) return;
      if (current.namingContext?.candidates?.length) return;

      void fetchAndApplyStationNaming(stationId, current.position, {
        seed: current.namingContext?.regenSeed ?? 0,
        applyPrimaryName: false,
      });
    },
    [fetchAndApplyStationNaming]
  );

  const updateStation = useCallback(
    (
      stationId: string,
      patch: Partial<MetroStation>,
      opts?: { skipConstructionCharge?: boolean }
    ) => {
      const currentSnap = stationsRef.current[stationId];
      if (!currentSnap) return;

      if (
        !opts?.skipConstructionCharge &&
        (patch.alignment !== undefined ||
          patch.platformType !== undefined ||
          patch.platformLengthCars !== undefined ||
          patch.transferType !== undefined)
      ) {
        const formationLimit = realismRef.current.formationPlatformLimit;
        const areaContext = {
          position: currentSnap.position,
          cityPreset: cityPresetRef.current,
          customCityCenter: customCityRef.current?.center ?? null,
          todLevel: currentSnap.todState?.level,
        };
        const oldCost = estimateStationConstructionCostYi(
          currentSnap.alignment,
          currentSnap.platformType,
          getStationPlatformLengthCars(currentSnap),
          formationLimit,
          getStationTransferType(currentSnap),
          areaContext
        );
        const newCost = estimateStationConstructionCostYi(
          patch.alignment ?? currentSnap.alignment,
          patch.platformType ?? currentSnap.platformType,
          patch.platformLengthCars ?? getStationPlatformLengthCars(currentSnap),
          formationLimit,
          patch.transferType ?? getStationTransferType(currentSnap),
          areaContext
        );
        const delta = newCost - oldCost;
        if (delta > 0.005) {
          if (
            !trySpendConstruction(
              delta,
              `站体改造「${currentSnap.name}」`,
              'upgrade'
            )
          ) {
            return;
          }
        }
      }

      setStations((prev) => {
        const current = prev[stationId];
        if (!current) return prev;
        const nextNamingContext =
          patch.namingContext ??
          ('name' in patch
            ? {
                ...current.namingContext,
                manuallyEdited: true,
                autoGenerated: false,
              }
            : current.namingContext);
        let nextDepthMeters = patch.depthMeters ?? current.depthMeters;
        if (patch.alignment !== undefined && patch.depthMeters === undefined) {
          if (patch.alignment === 'elevated') nextDepthMeters = 9;
          else if (patch.alignment === 'at-grade') nextDepthMeters = 0;
          else if (
            typeof nextDepthMeters !== 'number' ||
            nextDepthMeters >= 0
          ) {
            nextDepthMeters = -14;
          }
        }
        return {
          ...prev,
          [stationId]: {
            ...current,
            ...patch,
            ...(nextDepthMeters !== undefined ? { depthMeters: nextDepthMeters } : {}),
            namingContext: nextNamingContext,
          },
        };
      });
    },
    [trySpendConstruction]
  );

  const upgradeLineStationsPlatformLength = useCallback(
    (lineId: string, targetCars: 4 | 6 | 8): boolean => {
      const targetLine = linesRef.current.find((l) => l.id === lineId);
      if (!targetLine) return false;
      const formationLimit = realismRef.current.formationPlatformLimit;
      const stationIds = getLineUniqueStationIds(targetLine);
      let totalDeltaYi = 0;
      const toUpgrade: string[] = [];

      for (const sid of stationIds) {
        const st = stationsRef.current[sid];
        if (!st) continue;
        const curCars = getStationPlatformLengthCars(st);
        if (curCars >= targetCars) continue;
        toUpgrade.push(sid);
        const areaContext = {
          position: st.position,
          cityPreset: cityPresetRef.current,
          customCityCenter: customCityRef.current?.center ?? null,
          todLevel: st.todState?.level,
        };
        const oldCost = estimateStationConstructionCostYi(
          st.alignment,
          st.platformType,
          curCars,
          formationLimit,
          getStationTransferType(st),
          areaContext
        );
        const newCost = estimateStationConstructionCostYi(
          st.alignment,
          st.platformType,
          targetCars,
          formationLimit,
          getStationTransferType(st),
          areaContext
        );
        totalDeltaYi += Math.max(0, newCost - oldCost);
      }

      if (toUpgrade.length === 0) return true;
      if (
        !trySpendConstruction(
          totalDeltaYi,
          `${targetLine.name} 全线站台扩容至 ${targetCars} 节`,
          'upgrade'
        )
      ) {
        return false;
      }

      const upgradeSet = new Set(toUpgrade);
      setStations((prev) => {
        const next = { ...prev };
        for (const sid of upgradeSet) {
          if (next[sid]) {
            next[sid] = { ...next[sid], platformLengthCars: targetCars };
          }
        }
        return next;
      });
      return true;
    },
    [trySpendConstruction]
  );

  const deleteStation = useCallback((stationId: string) => {
    setLines((prevLines) =>
      prevLines.map((line) => {
        const sections = getLineSections(line);
        if (!sections.some((sec) => sec.includes(stationId))) {
          return line;
        }
        const nextMeta: Record<string, SegmentMeta> = { ...line.segmentMeta };
        const nextSections: string[][] = [];

        for (const sec of sections) {
          if (!sec.includes(stationId)) {
            nextSections.push(sec);
            continue;
          }
          const filtered: string[] = [];
          for (let i = 0; i < sec.length; i += 1) {
            const curr = sec[i];
            if (curr === stationId) {
              const prevId = sec[i - 1];
              const nextId = sec[i + 1];
              if (prevId) {
                delete nextMeta[segmentKey(prevId, curr)];
                delete nextMeta[segmentKey(curr, prevId)];
              }
              if (nextId) {
                delete nextMeta[segmentKey(curr, nextId)];
                delete nextMeta[segmentKey(nextId, curr)];
              }
              if (prevId && nextId && prevId !== nextId) {
                nextMeta[segmentKey(prevId, nextId)] = {
                  alignment: 'underground',
                  designSpeedKmh: 80,
                };
              }
            } else {
              filtered.push(curr);
            }
          }
          if (filtered.length >= 2) {
            nextSections.push(filtered);
          }
        }

        return syncLineWithSections(line, nextSections, nextMeta);
      })
    );

    setStations((prev) => {
      const copy = { ...prev };
      delete copy[stationId];
      return copy;
    });

    setDepots((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [dId, dp] of Object.entries(next)) {
        if (dp.connectedStationId === stationId) {
          next[dId] = { ...dp, connectedStationId: null, leadWaypoints: undefined };
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setSelection((prevSel) => {
      if (!prevSel) return null;
      if (prevSel.kind === 'station' && prevSel.stationId === stationId) {
        return null;
      }
      if (
        prevSel.kind === 'segment' &&
        (prevSel.fromId === stationId || prevSel.toId === stationId)
      ) {
        return null;
      }
      return prevSel;
    });
  }, []);

  const updateSegmentMeta = useCallback(
    (
      lineId: string,
      fromId: string,
      toId: string,
      patch: Partial<SegmentMeta>
    ) => {
      const key = segmentKey(fromId, toId);
      const revKey = segmentKey(toId, fromId);
      if (patch.status === 'operational') {
        const targetLineForPhase = linesRef.current.find((l) => l.id === lineId);
        const lockCheck = canOpenSegmentIndividually(
          targetLineForPhase,
          fromId,
          toId
        );
        if (!lockCheck.allowed && lockCheck.phase) {
          setBudgetAlert(
            `此区间属于分段开通区间「${lockCheck.phase.name}」，整段未全部完工前禁止单段开通，请于整段完工后手动确认开通`
          );
          return;
        }
      }
      if (
        patch.alignment !== undefined ||
        patch.waypoints !== undefined ||
        patch.designSpeedKmh !== undefined
      ) {
        const targetLine = linesRef.current.find((l) => l.id === lineId);
        const stFrom = stationsRef.current[fromId];
        const stTo = stationsRef.current[toId];
        const prevMeta = targetLine
          ? resolveOrientedSegmentMeta(targetLine.segmentMeta, fromId, toId)
          : { alignment: 'underground' as const, designSpeedKmh: 80 };
        const nextAlignment = patch.alignment ?? prevMeta.alignment;
        const nextWaypoints =
          'waypoints' in patch ? patch.waypoints : prevMeta.waypoints;
        const nextSpeed = patch.designSpeedKmh ?? prevMeta.designSpeedKmh;
        const { rollingStockType } = resolveLineSpeedAndStock(targetLine);

        if (stFrom && stTo) {
          if (patch.alignment !== undefined && nextAlignment === 'at-grade') {
            const alignCheck = validateSegmentAlignmentAtArea(
              stFrom.position,
              stTo.position,
              nextAlignment,
              cityPresetRef.current,
              {
                customCityCenter: customCityRef.current?.center ?? null,
                fromStation: stFrom,
                toStation: stTo,
                waypoints: nextWaypoints,
              }
            );
            if (!alignCheck.ok) {
              setBudgetAlert(alignCheck.reason);
              return;
            }
          }

          const costOptsBase = {
            waterCrossingPenalty: realismRef.current.waterCrossingPenalty,
            customCityActive: Boolean(customCityRef.current),
            customCityCenter: customCityRef.current?.center ?? null,
            todLevel: Math.max(
              stFrom.todState?.level ?? 1,
              stTo.todState?.level ?? 1
            ) as TodLevel,
            rollingStockType,
            crossesWaterOverride: patch.crossesWater ?? prevMeta.crossesWater,
          };
          const oldCost = estimateSegmentConstructionCost(
            stFrom.position,
            stTo.position,
            prevMeta.alignment,
            cityPresetRef.current,
            prevMeta.waypoints,
            {
              ...costOptsBase,
              designSpeedKmh: prevMeta.designSpeedKmh,
            }
          );
          const newCost = estimateSegmentConstructionCost(
            stFrom.position,
            stTo.position,
            nextAlignment,
            cityPresetRef.current,
            nextWaypoints,
            {
              ...costOptsBase,
              designSpeedKmh: nextSpeed,
            }
          );
          const delta = newCost.totalYi - oldCost.totalYi;
          if (delta > 0.02) {
            const label = newCost.crossesWater
              ? `跨水系区间改建（${stFrom.name}—${stTo.name}）`
              : patch.designSpeedKmh !== undefined &&
                patch.designSpeedKmh !== prevMeta.designSpeedKmh
              ? `区间提速改造 ${nextSpeed}km/h（${stFrom.name}—${stTo.name}）`
              : patch.alignment !== undefined && patch.alignment !== prevMeta.alignment
              ? `区间敷设改造（${stFrom.name}—${stTo.name}）`
              : `区间弯道改线（${stFrom.name}—${stTo.name}）`;
            if (!trySpendConstruction(delta, label, 'upgrade')) {
              return;
            }
          }
        }
      }

      setLines((prev) =>
        prev.map((line) => {
          if (line.id !== lineId) return line;
          const prevMeta = resolveOrientedSegmentMeta(
            line.segmentMeta,
            fromId,
            toId
          );
          const nextSegmentMeta = { ...line.segmentMeta };
          delete nextSegmentMeta[revKey];
          const merged: SegmentMeta = {
            ...prevMeta,
            ...patch,
          };
          if (!merged.waypoints || merged.waypoints.length === 0) {
            delete merged.waypoints;
          }
          if (merged.status === 'operational') {
            if (
              prevMeta.status === 'under-construction' ||
              prevMeta.status === 'ready-to-open'
            ) {
              const openStamp = nextBuildStamp();
              merged.openedBuildIndex = openStamp.buildIndex;
              merged.openedAt = openStamp.builtAt;
            }
            delete merged.status;
            delete merged.constructionStartTotalMinute;
            delete merged.constructionDurationMinutes;
          } else if (
            merged.status === 'ready-to-open' ||
            (patch.status === 'under-construction' &&
              patch.constructionDurationMinutes === undefined)
          ) {
            delete merged.constructionStartTotalMinute;
            delete merged.constructionDurationMinutes;
          }
          nextSegmentMeta[key] = merged;
          return {
            ...line,
            segmentMeta: nextSegmentMeta,
          };
        })
      );
    },
    [trySpendConstruction]
  );

  const toggleLayerVisibility = useCallback((key: keyof LayerVisibility) => {
    setLayerVisibility((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const grantFundsYi = useCallback((amountYi: number) => {
    if (!Number.isFinite(amountYi) || amountYi <= 0) return;
    if (!isBudgetConstrainedMode(economyModeRef.current)) return;
    const nextFunds = fundsYiRef.current + amountYi;
    fundsYiRef.current = nextFunds;
    setFundsYi(nextFunds);
  }, []);

  const adminSetFundsYi = useCallback((targetYi: number) => {
    if (!Number.isFinite(targetYi) || targetYi < 0 || targetYi > 1e8) return;
    fundsYiRef.current = targetYi;
    setFundsYi(targetYi);
  }, []);

  const adminMaxOutAllLines = useCallback((): number => {
    let count = 0;
    setLines((prev) =>
      prev.map((line) => {
        count += 1;
        const nextMeta: Record<string, SegmentMeta> = {};
        for (const [k, meta] of Object.entries(line.segmentMeta)) {
          nextMeta[k] = { ...meta, designSpeedKmh: 160 };
        }
        return {
          ...line,
          segmentMeta: nextMeta,
          operationPlan: {
            headwayMinutes: line.operationPlan?.headwayMinutes ?? 2.5,
            peakHeadwayMinutes: 2,
            offPeakHeadwayMinutes: 4,
            fleetCount: line.operationPlan?.fleetCount ?? 20,
            trainFormation: '8A',
            rollingStockType: 'A',
            defaultSpeedKmh: 160,
            signalingSystem: 'fao',
            ...(line.operationPlan?.shortTurn ? { shortTurn: line.operationPlan.shortTurn } : {}),
            ...(line.operationPlan?.expressMode !== undefined
              ? { expressMode: line.operationPlan.expressMode }
              : {}),
          },
        };
      })
    );
    return count;
  }, []);

  const adminMaxOutAllStations = useCallback((): number => {
    let count = 0;
    setStations((prev) => {
      const next: Record<string, MetroStation> = {};
      for (const [id, st] of Object.entries(prev)) {
        count += 1;
        next[id] = {
          ...st,
          hasPlatformScreenDoors: true,
          platformLengthCars: 8,
          turnbackType: 'double-reversing',
          todState: {
            level: 5,
            score: 100,
            activeDays: Math.max(st.todState?.activeDays ?? 0, 365),
          },
        };
      }
      return next;
    });
    return count;
  }, []);

  const spendOperationFundsYi = useCallback(
    (amountYi: number, label: string): boolean => {
      return trySpendConstruction(amountYi, label, 'upgrade');
    },
    [trySpendConstruction]
  );

  const syncRuntimeFaults = useCallback((faults: SegmentFault[]) => {
    setRuntimeFaults((prev) => {
      if (
        prev.length === faults.length &&
        prev.every((f, idx) => f.id === faults[idx]?.id)
      ) {
        return prev;
      }
      return faults;
    });
  }, []);

  const syncRuntimeFinanceSignals = useCallback(
    (signals: { avgSegmentWear: number; punctualityScore: number }) => {
      const nextWear = Math.round(signals.avgSegmentWear * 10) / 10;
      const nextPunct = Math.round(signals.punctualityScore);
      setRuntimeFinanceSignals((prev) =>
        Math.abs(prev.avgSegmentWear - nextWear) < 0.2 &&
        prev.punctualityScore === nextPunct
          ? prev
          : { avgSegmentWear: nextWear, punctualityScore: nextPunct }
      );
    },
    []
  );

  const resetEconomyLedger = useCallback((modeOverride?: EconomyMode) => {
    const startFunds = getInitialFundsForMode(modeOverride ?? economyModeRef.current);
    todAccumMinsRef.current = 0;
    fundsYiRef.current = startFunds;
    setFundsYi(startFunds);
    setConstructionLedger([]);
    setBudgetAlert(null);
  }, []);

  const switchCityPreset = useCallback(
    (targetCity: CityPresetId) => {
      const preset = CITY_PRESETS[targetCity];
      setCustomCity(null);
      setCityPreset(targetCity);
      setStations(preset.stations);
      setDepots(preset.depots ?? {});
      setSubstations({});
      setLines(preset.lines);
      setActiveLineId(preset.lines[0]?.id ?? null);
      setSelection(null);
      setTodSimDay(1);
      resetEconomyLedger();
      setNetworkEpoch((n) => n + 1);
    },
    [resetEconomyLedger]
  );

  const startNewSession = useCallback(
    (opts: {
      cityPreset: CityPresetId;
      customCity?: CustomCityLocation | null;
      economyMode: EconomyMode;
      realism: RealismConfig;
      blankCanvas?: boolean;
    }) => {
      const nextCustom = opts.customCity ?? null;
      const preset = CITY_PRESETS[opts.cityPreset];
      const useBlank = Boolean(opts.blankCanvas || nextCustom);

      const nextRealism: RealismConfig =
        opts.economyMode === 'extreme'
          ? {
              waterCrossingPenalty: true,
              peakTideFlow: true,
              formationPlatformLimit: true,
              todGrowthEnabled: true,
              powerGridPenalty: true,
            }
          : opts.realism;

      setCityPreset(opts.cityPreset);
      setCustomCity(nextCustom);
      setEconomyModeRaw(opts.economyMode);
      economyModeRef.current = opts.economyMode;
      setRealism(nextRealism);
      realismRef.current = nextRealism;

      if (useBlank) {
        setStations({});
        setDepots({});
        setSubstations({});
        setLines([]);
        setActiveLineId(null);
      } else {
        setStations(preset.stations);
        setDepots(preset.depots ?? {});
        setSubstations({});
        setLines(preset.lines);
        setActiveLineId(preset.lines[0]?.id ?? null);
      }
      setSelection(null);
      setTodSimDay(1);
      resetEconomyLedger(opts.economyMode);
      setNetworkEpoch((n) => n + 1);
    },
    [resetEconomyLedger]
  );

  const resetToStarter = useCallback(() => {
    const preset = CITY_PRESETS[cityPreset];
    setCustomCity(null);
    setStations(preset.stations);
    setDepots(preset.depots ?? {});
    setSubstations({});
    setLines(preset.lines);
    setActiveLineId(preset.lines[0]?.id ?? null);
    setSelection(null);
    setTodSimDay(1);
    resetEconomyLedger();
    setNetworkEpoch((n) => n + 1);
  }, [cityPreset, resetEconomyLedger]);

  const clearNetwork = useCallback(() => {
    setStations({});
    setDepots({});
    setSubstations({});
    setLines([]);
    setActiveLineId(null);
    setSelection(null);
    setTodSimDay(1);
    resetEconomyLedger();
    setNetworkEpoch((n) => n + 1);
  }, [resetEconomyLedger]);

  const powerGridReport = useMemo(
    () =>
      computeNetworkPowerGrid(
        lines,
        stations,
        substations,
        realism,
        depots,
        runtimePeriodLabel
      ),
    [depots, lines, realism, runtimePeriodLabel, stations, substations]
  );

  const odEvaluation = useMemo(
    () =>
      evaluateOdNetworkFlow(lines, stations, cityPreset, {
        customCityCenter: customCity?.center ?? null,
        realism,
        simDay: todSimDay,
        depots,
        substations,
        powerReport: powerGridReport,
        timePeriodLabel: runtimePeriodLabel,
        activeFaults: runtimeFaults,
      }),
    [
      cityPreset,
      customCity,
      depots,
      lines,
      powerGridReport,
      realism,
      runtimeFaults,
      runtimePeriodLabel,
      stations,
      substations,
      todSimDay,
    ]
  );
  const odEvalRef = useRef(odEvaluation);
  odEvalRef.current = odEvaluation;

  const dailyFinance = useMemo(
    () =>
      computeDailyFinanceReport(
        lines,
        stations,
        odEvaluation,
        realism,
        depots,
        runtimeFaults,
        substations,
        economyMode,
        {
          powerReport: powerGridReport,
          avgSegmentWear: runtimeFinanceSignals.avgSegmentWear,
          punctualityScore: runtimeFinanceSignals.punctualityScore,
          currentFundsYi: fundsYi,
        }
      ),
    [
      depots,
      economyMode,
      fundsYi,
      lines,
      odEvaluation,
      powerGridReport,
      realism,
      runtimeFaults,
      runtimeFinanceSignals.avgSegmentWear,
      runtimeFinanceSignals.punctualityScore,
      stations,
      substations,
    ]
  );
  const dailyFinanceRef = useRef(dailyFinance);
  dailyFinanceRef.current = dailyFinance;

  const accrueOperatingMinute = useCallback(
    (simMinuteOfDay: number, hhmm: string, simDay = 1, simTotalMinute?: number) => {
      simTimeHHMMRef.current = hhmm;
      currentSimTotalMinuteRef.current =
        typeof simTotalMinute === 'number'
          ? simTotalMinute
          : Math.max(0, simDay - 1) * 1440 + simMinuteOfDay;
      setTodSimDay((prev) => (prev === simDay ? prev : simDay));
      const peakTide = realismRef.current.peakTideFlow;
      const periodInfo = getTimePeriodInfo(simMinuteOfDay, peakTide);
      setRuntimePeriodLabel((prev) =>
        prev === periodInfo.periodLabel ? prev : periodInfo.periodLabel
      );

      const prevMin = lastSimMinuteRef.current;
      lastSimMinuteRef.current = simMinuteOfDay;
      if (prevMin === null || prevMin === simMinuteOfDay) return;

      const deltaMins = (simMinuteOfDay - prevMin + 1440) % 1440;
      if (deltaMins <= 0 || deltaMins > 60) return;

      let totalDeltaYi = 0;
      for (let step = 0; step < deltaMins; step += 1) {
        const minuteSample = (prevMin + step + 1) % 1440;
        totalDeltaYi += computeMinuteNetDeltaYi(
          dailyFinanceRef.current,
          minuteSample,
          peakTide,
          simDay
        );
      }

      if (isBudgetConstrainedMode(economyModeRef.current) && totalDeltaYi !== 0) {
        const nextFunds = fundsYiRef.current + totalDeltaYi;
        fundsYiRef.current = nextFunds;
        setFundsYi(nextFunds);
      }

      if (realismRef.current.todGrowthEnabled) {
        todAccumMinsRef.current += deltaMins;
        if (todAccumMinsRef.current >= 24) {
          const deltaSimDays = todAccumMinsRef.current / 1440;
          todAccumMinsRef.current = 0;

          const curLines = linesRef.current;
          const curStations = stationsRef.current;
          const curEval = odEvalRef.current;
          const opLinesByStation = computeOperationalLineIdsByStation(
            curLines,
            curStations
          );

          // 彙總每站相鄰區段最高滿載率與平均發車間隔
          const lineById = new Map(curLines.map((l) => [l.id, l]));
          const overloadedStationIds = new Set<string>();
          for (const [segKey, segFlow] of Object.entries(curEval.segments)) {
            if (segFlow.loadFactor >= 0.92) {
              const pairPart = segKey.split('::')[1];
              if (pairPart) {
                const [idA, idB] = pairPart.split('<->');
                if (idA) overloadedStationIds.add(idA);
                if (idB) overloadedStationIds.add(idB);
              }
            }
          }

          setStations((prev) => {
            let anyChanged = false;
            const next = { ...prev };
            for (const [sid, st] of Object.entries(prev)) {
              const servingIds = opLinesByStation[sid];
              const distinctLineCount = servingIds?.size ?? 0;
              if (distinctLineCount <= 0) continue;

              let hwSum = 0;
              let hwCount = 0;
              for (const lid of servingIds) {
                const line = lineById.get(lid);
                hwSum += line ? resolveLineHeadwayForPeriod(line, '平峰') : 6;
                hwCount += 1;
              }
              const avgHeadwayMin = hwCount > 0 ? hwSum / hwCount : 6;
              const updatedTod = stepStationTodGrowth(st, {
                isOperational: true,
                distinctLineCount,
                hasThroughService: (st.throughServicePairs?.length ?? 0) > 0,
                isOverloaded: overloadedStationIds.has(sid),
                avgHeadwayMin,
                deltaSimDays,
                todEnabled: true,
              });
              if (updatedTod) {
                anyChanged = true;
                next[sid] = {
                  ...st,
                  todState: updatedTod,
                };
              }
            }
            return anyChanged ? next : prev;
          });
        }
      }
    },
    []
  );

  const advanceSegmentConstruction = useCallback(
    (simTotalMinute: number): string[] => {
      const completedLabels: string[] = [];
      let anyPromoted = false;
      const nextLines = linesRef.current.map((line) => {
        let lineChanged = false;
        const nextMeta: Record<string, SegmentMeta> = { ...line.segmentMeta };
        for (const [k, meta] of Object.entries(line.segmentMeta)) {
          if (
            meta.status === 'under-construction' &&
            typeof meta.constructionStartTotalMinute === 'number' &&
            typeof meta.constructionDurationMinutes === 'number' &&
            simTotalMinute - meta.constructionStartTotalMinute >=
              meta.constructionDurationMinutes
          ) {
            lineChanged = true;
            anyPromoted = true;
            const cleaned: SegmentMeta = { ...meta };
            // 竣工後進入「完工待開通」，嚴禁自動通車載客與提前計收票款
            cleaned.status = 'ready-to-open';
            delete cleaned.constructionStartTotalMinute;
            delete cleaned.constructionDurationMinutes;
            nextMeta[k] = cleaned;

            const [idA, idB] = k.split('->');
            const nameA = idA ? stationsRef.current[idA]?.name ?? idA : '';
            const nameB = idB ? stationsRef.current[idB]?.name ?? idB : '';
            completedLabels.push(
              nameA && nameB ? `「${line.name}」${nameA}—${nameB}` : line.name
            );
          }
        }
        return lineChanged ? { ...line, segmentMeta: nextMeta } : line;
      });

      if (anyPromoted) {
        setLines(nextLines);
      }
      return completedLabels;
    },
    []
  );

  const completeAllActiveConstruction = useCallback((): number => {
    let count = 0;
    setLines((prev) =>
      prev.map((line) => {
        let changed = false;
        const nextMeta = { ...line.segmentMeta };
        for (const [k, meta] of Object.entries(line.segmentMeta)) {
          if (
            meta.status === 'under-construction' &&
            typeof meta.constructionDurationMinutes === 'number'
          ) {
            changed = true;
            count += 1;
            const cleaned: SegmentMeta = { ...meta };
            // 瞬間完工亦僅推進至「完工待開通」，由玩家主動決定何時開通
            cleaned.status = 'ready-to-open';
            delete cleaned.constructionStartTotalMinute;
            delete cleaned.constructionDurationMinutes;
            nextMeta[k] = cleaned;
          }
        }
        return changed ? { ...line, segmentMeta: nextMeta } : line;
      })
    );
    return count;
  }, []);

  const exportBlueprintSnapshot = useCallback((): MetroBlueprintSnapshot => {
    return {
      cityPreset: cityPresetRef.current,
      customCity: customCityRef.current,
      basemapId: basemapIdRef.current,
      stations: stationsRef.current,
      depots: depotsRef.current,
      substations: substationsRef.current,
      lines: linesRef.current,
      activeLineId: activeLineIdRef.current,
      economyMode: economyModeRef.current,
      realism: realismRef.current,
      fundsYi: fundsYiRef.current,
      constructionLedger: constructionLedgerRef.current,
    };
  }, []);

  const applySnapshot = useCallback((snapshot: MetroBlueprintSnapshot) => {
    setCityPreset(snapshot.cityPreset);
    setCustomCity(snapshot.customCity ?? null);
    customCityRef.current = snapshot.customCity ?? null;
    setBasemapId(normalizeBasemapId(snapshot.basemapId));
    setStations(snapshot.stations);
    setDepots(snapshot.depots ?? {});
    setSubstations(snapshot.substations ?? {});
    setLines(snapshot.lines);
    setActiveLineId(snapshot.activeLineId ?? snapshot.lines[0]?.id ?? null);
    setSelection(null);
    setBudgetAlert(null);
    todAccumMinsRef.current = 0;
    buildSeqRef.current = 0;
    setTodSimDay(1);

    const nextMode = snapshot.economyMode ?? 'business';
    const nextRealism = snapshot.realism ?? { ...DEFAULT_REALISM_CONFIG };
    const nextFunds =
      typeof snapshot.fundsYi === 'number' && Number.isFinite(snapshot.fundsYi)
        ? snapshot.fundsYi
        : INITIAL_BUSINESS_FUNDS_YI;
    const nextLedger = Array.isArray(snapshot.constructionLedger)
      ? snapshot.constructionLedger
      : [];

    economyModeRef.current = nextMode;
    realismRef.current = nextRealism;
    fundsYiRef.current = nextFunds;
    setEconomyModeRaw(nextMode);
    setRealism(nextRealism);
    setFundsYi(nextFunds);
    setConstructionLedger(nextLedger);
    setNetworkEpoch((n) => n + 1);
  }, []);

  const createSaveSlot = useCallback(
    (rawName?: string): MetroSaveSlot => {
      const snap = exportBlueprintSnapshot();
      const cityLabel = CITY_PRESETS[snap.cityPreset].name;
      const trimmed = rawName?.trim() ?? '';
      const defaultName = `${cityLabel}规划 ${new Date().toLocaleTimeString(
        'zh-CN',
        { hour: '2-digit', minute: '2-digit' }
      )}`;
      const newSlot: MetroSaveSlot = {
        id: `slot-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        name: (trimmed || defaultName).slice(0, 32),
        cityPreset: snap.cityPreset,
        basemapId: snap.basemapId,
        savedAt: Date.now(),
        lineCount: snap.lines.length,
        stationCount: Object.keys(snap.stations).length,
        snapshot: JSON.parse(JSON.stringify(snap)) as MetroBlueprintSnapshot,
      };
      setSaveSlots((prev) => {
        const next = [newSlot, ...prev].slice(0, 24);
        persistSaveSlots(next);
        return next;
      });
      return newSlot;
    },
    [exportBlueprintSnapshot]
  );

  const overwriteSaveSlot = useCallback(
    (slotId: string) => {
      const snap = exportBlueprintSnapshot();
      setSaveSlots((prev) => {
        const next = prev.map((slot) =>
          slot.id === slotId
            ? {
                ...slot,
                cityPreset: snap.cityPreset,
                basemapId: snap.basemapId,
                savedAt: Date.now(),
                lineCount: snap.lines.length,
                stationCount: Object.keys(snap.stations).length,
                snapshot: JSON.parse(
                  JSON.stringify(snap)
                ) as MetroBlueprintSnapshot,
              }
            : slot
        );
        persistSaveSlots(next);
        return next;
      });
    },
    [exportBlueprintSnapshot]
  );

  const loadSaveSlot = useCallback(
    (slotId: string): MetroBlueprintSnapshot | null => {
      const found = saveSlots.find((s) => s.id === slotId);
      if (!found) return null;
      const cloned = JSON.parse(
        JSON.stringify(found.snapshot)
      ) as MetroBlueprintSnapshot;
      applySnapshot(cloned);
      return cloned;
    },
    [applySnapshot, saveSlots]
  );

  const deleteSaveSlot = useCallback((slotId: string) => {
    setSaveSlots((prev) => {
      const next = prev.filter((s) => s.id !== slotId);
      persistSaveSlots(next);
      return next;
    });
  }, []);

  const importBlueprintJson = useCallback(
    (
      rawText: string
    ): {
      ok: boolean;
      error?: string;
      snapshot?: MetroBlueprintSnapshot;
    } => {
      const parsed = parseAndValidateBlueprintJson(
        rawText,
        basemapIdRef.current
      );
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }
      applySnapshot(parsed.snapshot);
      return { ok: true, snapshot: parsed.snapshot };
    },
    [applySnapshot]
  );

  return {
    cityPreset,
    customCity,
    switchCityPreset,
    startNewSession,
    basemapId,
    setBasemapId,
    stations,
    depots,
    substations,
    powerGridReport,
    lines,
    activeLineId,
    setActiveLineId,
    economyMode,
    setEconomyMode,
    realism,
    setRealism,
    fundsYi,
    constructionLedger,
    budgetAlert,
    dismissBudgetAlert,
    dailyFinance,
    accrueOperatingMinute,
    lastAutoSavedAt,
    saveSlots,
    createSaveSlot,
    overwriteSaveSlot,
    loadSaveSlot,
    deleteSaveSlot,
    exportBlueprintSnapshot,
    importBlueprintJson,
    selection,
    selectTarget,
    inspectorCollapsed,
    setInspectorCollapsed,
    snapToGrid,
    setSnapToGrid,
    instantBuild,
    setInstantBuild,
    advanceSegmentConstruction,
    completeAllActiveConstruction,
    mapViewMode,
    setMapViewMode,
    layerVisibility,
    toggleLayerVisibility,
    odEvaluation,
    addLine,
    updateLine,
    upgradeLineSignaling,
    setLineStandard,
    deleteLine,
    addOrInsertStation,
    placeStandaloneStation,
    placeDepot,
    moveDepot,
    updateDepot,
    connectDepotToStation,
    disconnectDepot,
    deleteDepot,
    placeSubstation,
    moveSubstation,
    updateSubstation,
    toggleSubstationLine,
    deleteSubstation,
    upgradeStationTurnback,
    upgradeStationTransferType,
    toggleStationPsd,
    toggleStationThroughService,
    connectStationsOnLine,
    eraseSegment,
    setSectionOperationStatus,
    createOpeningPhase,
    deleteOpeningPhase,
    openOpeningPhase,
    moveStation,
    updateStation,
    upgradeLineStationsPlatformLength,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    grantFundsYi,
    adminSetFundsYi,
    adminMaxOutAllLines,
    adminMaxOutAllStations,
    spendOperationFundsYi,
    runtimeFaults,
    syncRuntimeFaults,
    syncRuntimeFinanceSignals,
    networkEpoch,
    resetToStarter,
    clearNetwork,
  };
}
