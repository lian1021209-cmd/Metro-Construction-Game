import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHINA_METRO_PALETTE,
  CITY_PRESETS,
  normalizeBasemapId,
} from '../data/defaultBlueprint';
import type {
  CityPresetId,
  ConstructionExpenseEntry,
  EconomyMode,
  GeoPoint,
  LayerVisibility,
  MetroBlueprintSnapshot,
  MetroExtensionHooks,
  MetroLine,
  MetroSaveSlot,
  MetroStation,
  SegmentMeta,
  SegmentOperationStatus,
  SelectionTarget,
  TileBasemapId,
} from '../types/metro';
import {
  getLineSections,
  isSectionLoop,
  resolveLineSegmentMeta,
  syncLineWithSections,
} from '../utils/lineSections';
import {
  loadSaveSlots,
  parseAndValidateBlueprintJson,
  persistSaveSlots,
} from '../utils/blueprintShare';
import {
  computeDailyFinanceReport,
  computeMinuteNetDeltaYi,
  estimateSegmentConstructionCost,
  estimateStationConstructionCostYi,
  INITIAL_BUSINESS_FUNDS_YI,
} from '../utils/economicsEngine';
import { roundGeoPoint, snapGeoPoint } from '../utils/geometry';
import { evaluateOdNetworkFlow } from '../utils/odFlowEngine';
import {
  getCachedStationNameCandidates,
  resolveLocalizedStationNames,
} from '../utils/stationNaming';

const STORAGE_KEY = 'metroforge_geo_draft_v2';

interface PersistedDraft {
  cityPreset: CityPresetId;
  basemapId: TileBasemapId;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  activeLineId: string | null;
  economyMode?: EconomyMode;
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

  const [economyMode, setEconomyMode] = useState<EconomyMode>(() => {
    return loadDraft()?.economyMode ?? 'business';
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
  const [networkEpoch, setNetworkEpoch] = useState<number>(0);

  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const cityPresetRef = useRef(cityPreset);
  cityPresetRef.current = cityPreset;
  const basemapIdRef = useRef(basemapId);
  basemapIdRef.current = basemapId;
  const activeLineIdRef = useRef(activeLineId);
  activeLineIdRef.current = activeLineId;
  const economyModeRef = useRef(economyMode);
  economyModeRef.current = economyMode;
  const fundsYiRef = useRef(fundsYi);
  fundsYiRef.current = fundsYi;
  const constructionLedgerRef = useRef(constructionLedger);
  constructionLedgerRef.current = constructionLedger;
  const simTimeHHMMRef = useRef<string>('08:00');
  const lastSimMinuteRef = useRef<number | null>(null);
  const namingSeqRef = useRef<Record<string, number>>({});

  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>({
    graticule: false,
    districts: true,
  });

  useEffect(() => {
    try {
      const payload: PersistedDraft = {
        cityPreset,
        basemapId,
        stations,
        lines,
        activeLineId,
        economyMode,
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
    economyMode,
    fundsYi,
    lines,
    stations,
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
      const spend = Math.max(0, Number(amountYi.toFixed(3)));
      if (spend <= 0.001) return true;

      if (economyModeRef.current === 'business') {
        const available = fundsYiRef.current;
        if (available < spend) {
          setBudgetAlert(
            `资金不足：${label}需 ¥${spend.toFixed(2)} 亿元，当前可用 ¥${Math.max(
              0,
              available
            ).toFixed(2)} 亿元（可切换至沙盒模式继续施工）`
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
    setLines((prev) =>
      prev.map((line) => (line.id === lineId ? { ...line, ...patch } : line))
    );
  }, []);

  const deleteLine = useCallback((lineId: string) => {
    setLines((prev) => {
      const next = prev.filter((l) => l.id !== lineId);
      setActiveLineId((curr) => (curr === lineId ? next[0]?.id ?? null : curr));
      return next;
    });

    setSelection((prevSel) => {
      if (prevSel?.kind === 'segment' && prevSel.lineId === lineId) return null;
      return prevSel;
    });
  }, []);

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
        'island'
      );
      let segCostDeltaYi = 0;
      let crossesWater = false;
      let segCountAdded = 0;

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
            inherited.waypoints
          );
          const firstHalf = estimateSegmentConstructionCost(
            prevSt.position,
            pos,
            inherited.alignment,
            cityPresetRef.current,
            splitResult.firstWaypoints
          );
          const secondHalf = estimateSegmentConstructionCost(
            pos,
            nextSt.position,
            inherited.alignment,
            cityPresetRef.current,
            splitResult.secondWaypoints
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
            cityPresetRef.current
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

      const baseStation: MetroStation = {
        id: stationId,
        name: cached?.candidates[0] ?? '定位命名中',
        code: formatLineStationCode(targetLine, nextStationOrder),
        position: pos,
        alignment: 'underground',
        platformType: 'island',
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
                  ...(inherited.status === 'under-construction'
                    ? { status: 'under-construction' }
                    : {}),
                  ...(firstWps.length > 0 ? { waypoints: firstWps } : {}),
                };
                nextMeta[segmentKey(stationId, nextId)] = {
                  alignment: inherited.alignment,
                  designSpeedKmh: inherited.designSpeedKmh,
                  ...(inherited.status === 'under-construction'
                    ? { status: 'under-construction' }
                    : {}),
                  ...(secondWps.length > 0 ? { waypoints: secondWps } : {}),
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
              nextMeta[segmentKey(baseSingle[0], baseSingle[1])] = {
                alignment: 'underground',
                designSpeedKmh: 80,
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
        'island'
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

      const baseStation: MetroStation = {
        id: stationId,
        name: cached?.candidates[0] ?? '定位命名中',
        code: `ST-${codeNum}`,
        position: pos,
        alignment: 'underground',
        platformType: 'island',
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
    [extensionHooks, fetchAndApplyStationNaming, snapToGrid, trySpendConstruction]
  );

  /**
   * 画笔连线：支持单线多段独立建段、端点延伸、同段闭合成环、两段贯通合并与跨线换乘
   */
  const connectStationsOnLine = useCallback(
    (
      requestedLineId: string | null,
      fromStationId: string,
      toStationId: string,
      defaultStatus: SegmentOperationStatus = 'operational'
    ): {
      ok: boolean;
      connectedEndStationId?: string;
      closedLoop?: boolean;
      mergedSections?: boolean;
      createdNewSection?: boolean;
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

      const costStA = stationsRef.current[segFromId]!;
      const costStB = stationsRef.current[segToId]!;
      const segDetail = estimateSegmentConstructionCost(
        costStA.position,
        costStB.position,
        'underground',
        cityPresetRef.current
      );
      const label = segDetail.crossesWater
        ? `${targetLine.name} 跨水系区间（${costStA.name}—${costStB.name}）`
        : mergedSections
        ? `${targetLine.name} 贯通合并（${costStA.name}—${costStB.name}）`
        : `${targetLine.name} 新建区间（${costStA.name}—${costStB.name}）`;

      if (!trySpendConstruction(segDetail.totalYi, label, 'segment')) {
        return { ok: false };
      }

      const finalLineId = targetLine.id;
      setLines((prev) => {
        const list = createdAutoLine ? [...prev, createdAutoLine] : prev;
        return list.map((line) => {
          if (line.id !== finalLineId) return line;
          const nextMeta = { ...line.segmentMeta };
          nextMeta[segmentKey(segFromId, segToId)] = {
            alignment: 'underground',
            designSpeedKmh: 80,
            ...(defaultStatus === 'under-construction'
              ? { status: 'under-construction' }
              : {}),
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
        connectedEndStationId,
      };
    },
    [trySpendConstruction]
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
   * 一键切换整段区段的运营状态（正式运营 <-> 在建/预留）
   */
  const setSectionOperationStatus = useCallback(
    (
      lineId: string,
      sectionIndex: number,
      status: SegmentOperationStatus
    ) => {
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
            delete nextMeta[segmentKey(toId, fromId)];
            const updated: SegmentMeta = {
              ...existing,
              status,
            };
            if (updated.status === 'operational') {
              delete updated.status;
            }
            nextMeta[segmentKey(fromId, toId)] = updated;
          }
          return {
            ...line,
            segmentMeta: nextMeta,
          };
        })
      );
    },
    []
  );

  const moveStation = useCallback(
    (stationId: string, rawPos: GeoPoint) => {
      const nextPos = snapToGrid ? snapGeoPoint(rawPos) : roundGeoPoint(rawPos);
      const currentSnap = stationsRef.current[stationId];
      if (!currentSnap) return;

      let netDeltaCostYi = 0;
      let anyCrossWater = false;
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
                meta.waypoints
              );
              const newSeg = estimateSegmentConstructionCost(
                stationsRef.current[prevId].position,
                nextPos,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints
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
                meta.waypoints
              );
              const newSeg = estimateSegmentConstructionCost(
                nextPos,
                stationsRef.current[nextId].position,
                meta.alignment,
                cityPresetRef.current,
                meta.waypoints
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
    (stationId: string, patch: Partial<MetroStation>) => {
      const currentSnap = stationsRef.current[stationId];
      if (!currentSnap) return;

      if (patch.alignment !== undefined || patch.platformType !== undefined) {
        const oldCost = estimateStationConstructionCostYi(
          currentSnap.alignment,
          currentSnap.platformType
        );
        const newCost = estimateStationConstructionCostYi(
          patch.alignment ?? currentSnap.alignment,
          patch.platformType ?? currentSnap.platformType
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
        return {
          ...prev,
          [stationId]: {
            ...current,
            ...patch,
            namingContext: nextNamingContext,
          },
        };
      });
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
      if (patch.alignment !== undefined || patch.waypoints !== undefined) {
        const targetLine = linesRef.current.find((l) => l.id === lineId);
        const stFrom = stationsRef.current[fromId];
        const stTo = stationsRef.current[toId];
        const prevMeta = targetLine
          ? resolveOrientedSegmentMeta(targetLine.segmentMeta, fromId, toId)
          : { alignment: 'underground' as const, designSpeedKmh: 80 };
        const nextAlignment = patch.alignment ?? prevMeta.alignment;
        const nextWaypoints =
          'waypoints' in patch ? patch.waypoints : prevMeta.waypoints;

        if (stFrom && stTo) {
          const oldCost = estimateSegmentConstructionCost(
            stFrom.position,
            stTo.position,
            prevMeta.alignment,
            cityPresetRef.current,
            prevMeta.waypoints
          );
          const newCost = estimateSegmentConstructionCost(
            stFrom.position,
            stTo.position,
            nextAlignment,
            cityPresetRef.current,
            nextWaypoints
          );
          const delta = newCost.totalYi - oldCost.totalYi;
          if (delta > 0.02) {
            const label = newCost.crossesWater
              ? `跨水系区间改建（${stFrom.name}—${stTo.name}）`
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
            delete merged.status;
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
    if (economyModeRef.current !== 'business') return;
    const nextFunds = fundsYiRef.current + amountYi;
    fundsYiRef.current = nextFunds;
    setFundsYi(nextFunds);
  }, []);

  const resetEconomyLedger = useCallback(() => {
    fundsYiRef.current = INITIAL_BUSINESS_FUNDS_YI;
    setFundsYi(INITIAL_BUSINESS_FUNDS_YI);
    setConstructionLedger([]);
    setBudgetAlert(null);
  }, []);

  const switchCityPreset = useCallback(
    (targetCity: CityPresetId) => {
      const preset = CITY_PRESETS[targetCity];
      setCityPreset(targetCity);
      setStations(preset.stations);
      setLines(preset.lines);
      setActiveLineId(preset.lines[0]?.id ?? null);
      setSelection(null);
      resetEconomyLedger();
      setNetworkEpoch((n) => n + 1);
    },
    [resetEconomyLedger]
  );

  const resetToStarter = useCallback(() => {
    const preset = CITY_PRESETS[cityPreset];
    setStations(preset.stations);
    setLines(preset.lines);
    setActiveLineId(preset.lines[0]?.id ?? null);
    setSelection(null);
    resetEconomyLedger();
    setNetworkEpoch((n) => n + 1);
  }, [cityPreset, resetEconomyLedger]);

  const clearNetwork = useCallback(() => {
    setStations({});
    setLines([]);
    setActiveLineId(null);
    setSelection(null);
    resetEconomyLedger();
    setNetworkEpoch((n) => n + 1);
  }, [resetEconomyLedger]);

  const odEvaluation = useMemo(
    () => evaluateOdNetworkFlow(lines, stations, cityPreset),
    [cityPreset, lines, stations]
  );

  const dailyFinance = useMemo(
    () => computeDailyFinanceReport(lines, stations, odEvaluation),
    [lines, odEvaluation, stations]
  );
  const dailyFinanceRef = useRef(dailyFinance);
  dailyFinanceRef.current = dailyFinance;

  const accrueOperatingMinute = useCallback(
    (simMinuteOfDay: number, hhmm: string) => {
      simTimeHHMMRef.current = hhmm;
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
          minuteSample
        );
      }

      if (economyModeRef.current === 'business' && totalDeltaYi !== 0) {
        const nextFunds = fundsYiRef.current + totalDeltaYi;
        fundsYiRef.current = nextFunds;
        setFundsYi(nextFunds);
      }
    },
    []
  );

  const exportBlueprintSnapshot = useCallback((): MetroBlueprintSnapshot => {
    return {
      cityPreset: cityPresetRef.current,
      basemapId: basemapIdRef.current,
      stations: stationsRef.current,
      lines: linesRef.current,
      activeLineId: activeLineIdRef.current,
      economyMode: economyModeRef.current,
      fundsYi: fundsYiRef.current,
      constructionLedger: constructionLedgerRef.current,
    };
  }, []);

  const applySnapshot = useCallback((snapshot: MetroBlueprintSnapshot) => {
    setCityPreset(snapshot.cityPreset);
    setBasemapId(normalizeBasemapId(snapshot.basemapId));
    setStations(snapshot.stations);
    setLines(snapshot.lines);
    setActiveLineId(snapshot.activeLineId ?? snapshot.lines[0]?.id ?? null);
    setSelection(null);
    setBudgetAlert(null);

    const nextMode = snapshot.economyMode ?? 'business';
    const nextFunds =
      typeof snapshot.fundsYi === 'number' && Number.isFinite(snapshot.fundsYi)
        ? snapshot.fundsYi
        : INITIAL_BUSINESS_FUNDS_YI;
    const nextLedger = Array.isArray(snapshot.constructionLedger)
      ? snapshot.constructionLedger
      : [];

    economyModeRef.current = nextMode;
    fundsYiRef.current = nextFunds;
    setEconomyMode(nextMode);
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
    switchCityPreset,
    basemapId,
    setBasemapId,
    stations,
    lines,
    activeLineId,
    setActiveLineId,
    economyMode,
    setEconomyMode,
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
    layerVisibility,
    toggleLayerVisibility,
    odEvaluation,
    addLine,
    updateLine,
    deleteLine,
    addOrInsertStation,
    placeStandaloneStation,
    connectStationsOnLine,
    eraseSegment,
    setSectionOperationStatus,
    moveStation,
    updateStation,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    grantFundsYi,
    networkEpoch,
    resetToStarter,
    clearNetwork,
  };
}
