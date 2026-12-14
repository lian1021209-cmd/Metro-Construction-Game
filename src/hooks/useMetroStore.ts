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
  SelectionTarget,
  TileBasemapId,
} from '../types/metro';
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
  const forward = segmentMeta[segmentKey(fromId, toId)];
  if (forward) return forward;
  const reverse = segmentMeta[segmentKey(toId, fromId)];
  if (reverse) {
    return {
      ...reverse,
      waypoints: reverse.waypoints ? [...reverse.waypoints].reverse() : undefined,
    };
  }
  return { alignment: 'underground', designSpeedKmh: 80 };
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

      const referenced = new Set<string>();
      for (const line of next) {
        for (const sid of line.stationIds) referenced.add(sid);
      }
      setStations((prevStations) => {
        const cleaned: Record<string, MetroStation> = {};
        for (const [id, st] of Object.entries(prevStations)) {
          if (referenced.has(id)) cleaned[id] = st;
        }
        return cleaned;
      });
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
      insertOnSegment?: { lineId: string; segmentIndex: number }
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
          segmentMeta: {},
        };
        targetLineId = createdAutoLine.id;
      }

      const targetLine =
        createdAutoLine ?? lines.find((l) => l.id === targetLineId)!;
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
        const prevId = targetLine.stationIds[idx];
        const nextId = targetLine.stationIds[idx + 1];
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
      } else if (targetLine.stationIds.length > 0) {
        const prevLastId =
          targetLine.stationIds[targetLine.stationIds.length - 1];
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
        : targetLine.stationIds.length + 1;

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
          const nextIds = [...line.stationIds];
          const nextMeta = { ...line.segmentMeta };

          if (insertOnSegment) {
            const idx = insertOnSegment.segmentIndex;
            const prevId = nextIds[idx];
            const nextId = nextIds[idx + 1];
            nextIds.splice(idx + 1, 0, stationId);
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
                ...(firstWps.length > 0 ? { waypoints: firstWps } : {}),
              };
              nextMeta[segmentKey(stationId, nextId)] = {
                alignment: inherited.alignment,
                designSpeedKmh: inherited.designSpeedKmh,
                ...(secondWps.length > 0 ? { waypoints: secondWps } : {}),
              };
            }
          } else {
            const prevLast = nextIds[nextIds.length - 1];
            nextIds.push(stationId);
            if (prevLast) {
              nextMeta[segmentKey(prevLast, stationId)] = {
                alignment: 'underground',
                designSpeedKmh: 80,
              };
            }
          }

          return {
            ...line,
            stationIds: nextIds,
            segmentMeta: nextMeta,
          };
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

  const moveStation = useCallback(
    (stationId: string, rawPos: GeoPoint) => {
      const nextPos = snapToGrid ? snapGeoPoint(rawPos) : roundGeoPoint(rawPos);
      const currentSnap = stationsRef.current[stationId];
      if (!currentSnap) return;

      let netDeltaCostYi = 0;
      let anyCrossWater = false;
      for (const line of linesRef.current) {
        for (let i = 0; i < line.stationIds.length; i += 1) {
          if (line.stationIds[i] !== stationId) continue;
          const prevId = line.stationIds[i - 1];
          const nextId = line.stationIds[i + 1];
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
        if (!line.stationIds.includes(stationId)) return line;
        const nextIds: string[] = [];
        const nextMeta: Record<string, SegmentMeta> = { ...line.segmentMeta };

        for (let i = 0; i < line.stationIds.length; i += 1) {
          const curr = line.stationIds[i];
          if (curr === stationId) {
            const prevId = line.stationIds[i - 1];
            const nextId = line.stationIds[i + 1];
            if (prevId) delete nextMeta[segmentKey(prevId, curr)];
            if (nextId) delete nextMeta[segmentKey(curr, nextId)];
            if (prevId && nextId && prevId !== nextId) {
              nextMeta[segmentKey(prevId, nextId)] = {
                alignment: 'underground',
                designSpeedKmh: 80,
              };
            }
          } else {
            nextIds.push(curr);
          }
        }

        return {
          ...line,
          stationIds: nextIds,
          segmentMeta: nextMeta,
        };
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
  }, [cityPreset, resetEconomyLedger]);

  const clearNetwork = useCallback(() => {
    setStations({});
    setLines([]);
    setActiveLineId(null);
    setSelection(null);
    resetEconomyLedger();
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
    moveStation,
    updateStation,
    regenerateStationCandidates,
    ensureStationCandidates,
    deleteStation,
    updateSegmentMeta,
    resetToStarter,
    clearNetwork,
  };
}
