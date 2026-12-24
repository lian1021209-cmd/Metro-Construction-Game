import type {
  GeoPoint,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  RealismConfig,
} from '../types/metro';
import { resolveEffectiveRunFormation } from './formationSpecs';
import {
  analyzeSegmentCurveGeometry,
  haversineDistanceMeters,
  polylineLengthMeters,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  getLineUniqueStationIds,
  resolveLineSegmentMeta,
} from './lineSections';
import {
  computeLineDepotCapacity,
  computeTerminalTurnaroundMinutes,
  getRollingStockSpec,
  getRunMinHeadwayLimit,
  MUNICIPAL_GRID_ALLOWANCE_MW,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
  SIGNALING_SPECS,
  SUBSTATION_SPECS,
} from './lineStandards';

export type PowerLoadStatus = 'normal' | 'tight' | 'overloaded';

export interface LinePowerLoadInfo {
  lineId: string;
  lineName: string;
  lineColor: string;
  demandMw: number;
  allocatedCapacityMw: number;
  loadRatio: number;
  loadPercent: number;
  status: PowerLoadStatus;
  /** 超载且开启电力限制时的牵引速度折减系数 (0.58 ~ 1.0) */
  tractionSpeedFactor: number;
  servedBySubstationIds: string[];
  usingMunicipalFallback: boolean;
  activeFleetEstimate: number;
}

export interface SubstationLoadInfo {
  substationId: string;
  substation: MetroSubstation;
  ratedMw: number;
  loadMw: number;
  loadRatio: number;
  loadPercent: number;
  status: PowerLoadStatus;
  servedLineIds: string[];
  autoMatchedLineIds: string[];
}

export interface NetworkPowerGridReport {
  totalDemandMw: number;
  totalSubstationCapacityMw: number;
  municipalLoadMw: number;
  municipalCapacityMw: number;
  municipalLoadRatio: number;
  penaltyActive: boolean;
  tightLineIds: string[];
  overloadedLineIds: string[];
  lines: Record<string, LinePowerLoadInfo>;
  substations: Record<string, SubstationLoadInfo>;
}

const SPEED_POWER_MW_PER_TRAIN: Record<number, number> = {
  80: 1.85,
  100: 2.35,
  120: 2.95,
  160: 3.85,
};

const STOCK_POWER_FACTOR: Record<string, number> = {
  B: 1.0,
  A: 1.14,
  D: 1.24,
};

function estimateLinePowerDemandMw(
  line: MetroLine,
  stations: Record<string, MetroStation>,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  periodLabel: string = '平峰'
): { demandMw: number; activeFleetEstimate: number } {
  const opRuns = getLineOperationalRuns(line, stations);
  if (opRuns.length === 0) {
    const readyStationIds = new Set<string>();
    for (const [k, meta] of Object.entries(line.segmentMeta)) {
      if (meta.status === 'ready-to-open') {
        const [a, b] = k.split('->');
        if (a) readyStationIds.add(a);
        if (b) readyStationIds.add(b);
      }
    }
    let standbyMw = 0;
    for (const sid of readyStationIds) {
      const st = stations[sid];
      if (!st) continue;
      const customMw = st.interiorMetrics?.estimatedDailyPowerMw;
      const base =
        typeof customMw === 'number' && Number.isFinite(customMw) && customMw > 0
          ? customMw
          : (st.alignment === 'underground' ? 0.34 : st.alignment === 'elevated' ? 0.24 : 0.2) +
            (st.hasPlatformScreenDoors ? 0.04 : 0);
      standbyMw += base * 0.35;
    }
    return { demandMw: Number(standbyMw.toFixed(2)), activeFleetEstimate: 0 };
  }

  const { rollingStockType, defaultSpeedKmh } = resolveLineSpeedAndStock(line);
  const signaling = resolveLineSignaling(line);
  const isPeak = periodLabel === '早高峰' || periodLabel === '晚高峰';
  const baseHw = line.operationPlan?.headwayMinutes ?? 6;
  const rawHeadway = isPeak
    ? line.operationPlan?.peakHeadwayMinutes ?? baseHw
    : line.operationPlan?.offPeakHeadwayMinutes ?? baseHw;

  const depotCapInfo = computeLineDepotCapacity(
    line.id,
    new Set(getLineUniqueStationIds(line)),
    depots
  );
  const effectiveFleetCap = depots ? depotCapInfo.fleetCap : 40;
  const formationLimitEnabled = realism?.formationPlatformLimit !== false;
  const stockPowerFactor = STOCK_POWER_FACTOR[rollingStockType] ?? 1.0;

  let totalFleet = 0;
  let totalTrainMw = 0;

  for (const runIds of opRuns) {
    const turnbackLimit = getRunMinHeadwayLimit(runIds, stations, line);
    const constrainedHeadway = Math.max(
      turnbackLimit.minHeadwayLimitMin,
      rawHeadway
    );

    let oneWayMin = computeTerminalTurnaroundMinutes(
      stations[runIds[0]],
      signaling,
      false
    );
    let weightedSpeedSum = 0;
    let totalMeters = 0;

    for (let i = 0; i < runIds.length - 1; i += 1) {
      const a = runIds[i];
      const b = runIds[i + 1];
      const stA = stations[a];
      const stB = stations[b];
      if (!stA || !stB) continue;
      const meta = resolveLineSegmentMeta(line.segmentMeta, a, b);
      const pts = sampleSegmentCurve(stA.position, stB.position, meta.waypoints);
      const distMeters = polylineLengthMeters(pts);
      const effSpeed = analyzeSegmentCurveGeometry(
        stA.position,
        stB.position,
        meta.waypoints,
        meta.designSpeedKmh ?? defaultSpeedKmh
      ).effectiveSpeedKmh;
      totalMeters += distMeters;
      weightedSpeedSum += effSpeed * distMeters;
      const mPerMin = (effSpeed * 0.56 * 1000) / 60;
      const rideMin = Math.max(0.35, distMeters / Math.max(200, mPerMin));
      const endTurn =
        i === runIds.length - 2
          ? computeTerminalTurnaroundMinutes(stB, signaling, false)
          : 0.52;
      oneWayMin += rideMin + endTurn;
    }

    const cycleMinutes = Math.max(4, oneWayMin * 2);
    const requestedFleet = line.operationPlan?.fleetCount;
    const idealFleet = Math.max(
      2,
      Math.round(cycleMinutes / Math.max(1.5, constrainedHeadway))
    );
    let rawFleet = idealFleet;
    if (opRuns.length === 1 && requestedFleet && requestedFleet >= 1) {
      const peakHw = line.operationPlan?.peakHeadwayMinutes ?? baseHw;
      const offPeakHw = line.operationPlan?.offPeakHeadwayMinutes ?? baseHw;
      if (isPeak || Math.abs(peakHw - offPeakHw) < 0.25) {
        rawFleet = Math.max(1, Math.min(40, Math.round(requestedFleet)));
      } else {
        rawFleet = Math.max(
          1,
          Math.min(
            40,
            Math.round(
              requestedFleet * (Math.max(1.5, peakHw) / Math.max(1.5, offPeakHw))
            )
          )
        );
      }
    }
    const fleet = Math.min(effectiveFleetCap, rawFleet);
    totalFleet += fleet;

    const avgLineSpeed =
      totalMeters > 0 ? weightedSpeedSum / totalMeters : defaultSpeedKmh;
    const speedKey =
      avgLineSpeed >= 140
        ? 160
        : avgLineSpeed >= 110
        ? 120
        : avgLineSpeed >= 92
        ? 100
        : 80;
    const baseTrainMw = SPEED_POWER_MW_PER_TRAIN[speedKey] ?? 1.85;

    const formationInfo = resolveEffectiveRunFormation(
      line,
      runIds,
      stations,
      formationLimitEnabled
    );
    const formationFactor =
      formationInfo.effectiveSpec.code === '8A'
        ? 1.3
        : formationInfo.effectiveSpec.code === '4B'
        ? 0.78
        : 1.0;

    // 站车信号与空调牵引峰值系数（加密发车与信号自控略增耗电）
    const freqDutyFactor = Math.min(
      1.28,
      Math.max(0.88, 1 + (6 - Math.min(8, constrainedHeadway)) * 0.045)
    );
    const signalingAuxMw = SIGNALING_SPECS[signaling].minHeadwayMinutes <= 1.5 ? 0.14 : 0.06;

    totalTrainMw +=
      fleet *
      (baseTrainMw * stockPowerFactor * formationFactor * freqDutyFactor +
        signalingAuxMw);
  }

  const opStationIdSet = new Set<string>();
  for (const runIds of opRuns) {
    for (const sid of runIds) opStationIdSet.add(sid);
  }
  let stationAuxMw = 0;
  for (const sid of getLineUniqueStationIds(line)) {
    const st = stations[sid];
    const isOpStation = opStationIdSet.has(sid);
    const auxFactor = isOpStation ? 1.0 : 0.35;
    const customMw = st?.interiorMetrics?.estimatedDailyPowerMw;
    if (typeof customMw === 'number' && Number.isFinite(customMw) && customMw > 0) {
      // 有設備室時局部穩壓降低 3% 損耗
      const stabilizer = (st?.interiorMetrics?.equipRoomCount ?? 0) > 0 ? 0.97 : 1.0;
      stationAuxMw += customMw * stabilizer * auxFactor;
    } else {
      const alignBase =
        st?.alignment === 'underground' ? 0.34 : st?.alignment === 'elevated' ? 0.24 : 0.2;
      stationAuxMw += (alignBase + (st?.hasPlatformScreenDoors ? 0.04 : 0)) * auxFactor;
    }
  }
  return {
    demandMw: Number((totalTrainMw + stationAuxMw).toFixed(2)),
    activeFleetEstimate: totalFleet,
  };
}

export function findAutoMatchedLineIdsForSubstation(
  substationPos: GeoPoint,
  coverageRadiusKm: number,
  lines: MetroLine[],
  stations: Record<string, MetroStation>
): string[] {
  const radiusMeters = coverageRadiusKm * 1000;
  const matched: string[] = [];
  for (const line of lines) {
    const uniqueSids = getLineUniqueStationIds(line);
    const hasNearby = uniqueSids.some((sid) => {
      const st = stations[sid];
      if (!st) return false;
      return haversineDistanceMeters(substationPos, st.position) <= radiusMeters;
    });
    if (hasNearby) {
      matched.push(line.id);
    }
  }
  return matched;
}

export function computeNetworkPowerGrid(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  substations: Record<string, MetroSubstation> | undefined,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  periodLabel: string = '平峰'
): NetworkPowerGridReport {
  const penaltyActive = realism?.powerGridPenalty !== false;
  const isMaintenance = periodLabel === '夜間檢修';

  const lineDemands = new Map<
    string,
    { line: MetroLine; demandMw: number; activeFleetEstimate: number }
  >();
  let totalDemandMw = 0;

  for (const line of lines) {
    let est: { demandMw: number; activeFleetEstimate: number };
    if (isMaintenance) {
      let standbyMw = 0;
      for (const sid of getLineUniqueStationIds(line)) {
        const customMw = stations[sid]?.interiorMetrics?.estimatedDailyPowerMw;
        standbyMw += (typeof customMw === 'number' && customMw > 0 ? customMw : 0.32) * 0.38;
      }
      est = {
        demandMw: Number(standbyMw.toFixed(2)),
        activeFleetEstimate: 0,
      };
    } else {
      est = estimateLinePowerDemandMw(line, stations, realism, depots, periodLabel);
    }
    lineDemands.set(line.id, { line, ...est });
    totalDemandMw += est.demandMw;
  }

  const subEntries = Object.values(substations ?? {});
  const subServedLines = new Map<string, string[]>();
  const subAutoMatched = new Map<string, string[]>();
  const substationsServingLine = new Map<string, MetroSubstation[]>();
  let totalSubstationCapacityMw = 0;

  const operationalLineIds = new Set(
    lines
      .filter((l) => getLineOperationalRuns(l, stations).length > 0)
      .map((l) => l.id)
  );

  for (const sub of subEntries) {
    const spec = SUBSTATION_SPECS[sub.tier];
    totalSubstationCapacityMw += spec.capacityMw;
    const autoMatched = findAutoMatchedLineIdsForSubstation(
      sub.position,
      spec.coverageRadiusKm,
      lines,
      stations
    );
    subAutoMatched.set(sub.id, autoMatched);

    const explicit = (sub.connectedLineIds ?? []).filter((lid) =>
      lineDemands.has(lid)
    );
    const effectiveLines =
      explicit.length > 0
        ? explicit
        : autoMatched.filter((lid) => operationalLineIds.has(lid));

    subServedLines.set(sub.id, effectiveLines);
    for (const lid of effectiveLines) {
      const list = substationsServingLine.get(lid) ?? [];
      list.push(sub);
      substationsServingLine.set(lid, list);
    }
  }

  // 将各线路的电力负荷按其接驳变电所的额定容量加权分摊到对应变电所
  const subLoadAccum = new Map<string, number>();
  for (const sub of subEntries) {
    subLoadAccum.set(sub.id, 0);
  }

  let municipalLoadMw = 0;
  const unlinkedLineIds: string[] = [];

  for (const [lineId, info] of lineDemands.entries()) {
    if (info.demandMw <= 0) continue;
    const feedingSubs = substationsServingLine.get(lineId) ?? [];
    if (feedingSubs.length === 0) {
      municipalLoadMw += info.demandMw;
      unlinkedLineIds.push(lineId);
    } else {
      const totalFedRatedMw = feedingSubs.reduce(
        (sum, s) => sum + SUBSTATION_SPECS[s.tier].capacityMw,
        0
      );
      for (const s of feedingSubs) {
        const share =
          totalFedRatedMw > 0
            ? SUBSTATION_SPECS[s.tier].capacityMw / totalFedRatedMw
            : 1 / feedingSubs.length;
        subLoadAccum.set(
          s.id,
          (subLoadAccum.get(s.id) ?? 0) + info.demandMw * share
        );
      }
    }
  }

  const substationReport: Record<string, SubstationLoadInfo> = {};
  for (const sub of subEntries) {
    const ratedMw = SUBSTATION_SPECS[sub.tier].capacityMw;
    const loadMw = Number((subLoadAccum.get(sub.id) ?? 0).toFixed(2));
    const loadRatio = ratedMw > 0 ? loadMw / ratedMw : 0;
    const status: PowerLoadStatus =
      loadRatio > 1.0 ? 'overloaded' : loadRatio >= 0.9 ? 'tight' : 'normal';
    substationReport[sub.id] = {
      substationId: sub.id,
      substation: sub,
      ratedMw,
      loadMw,
      loadRatio,
      loadPercent: Math.round(loadRatio * 100),
      status,
      servedLineIds: subServedLines.get(sub.id) ?? [],
      autoMatchedLineIds: subAutoMatched.get(sub.id) ?? [],
    };
  }

  const municipalLoadRatio =
    MUNICIPAL_GRID_ALLOWANCE_MW > 0
      ? municipalLoadMw / MUNICIPAL_GRID_ALLOWANCE_MW
      : 0;

  const lineReport: Record<string, LinePowerLoadInfo> = {};
  const tightLineIds: string[] = [];
  const overloadedLineIds: string[] = [];

  for (const [lineId, info] of lineDemands.entries()) {
    const feedingSubs = substationsServingLine.get(lineId) ?? [];
    const usingMunicipalFallback = feedingSubs.length === 0;
    let loadRatio = 0;
    let allocatedCapacityMw = MUNICIPAL_GRID_ALLOWANCE_MW;

    if (info.demandMw > 0) {
      if (usingMunicipalFallback) {
        loadRatio = municipalLoadRatio;
        const share =
          municipalLoadMw > 0 ? info.demandMw / municipalLoadMw : 1;
        allocatedCapacityMw = Number(
          (MUNICIPAL_GRID_ALLOWANCE_MW * share).toFixed(1)
        );
      } else {
        let weightedRatio = 0;
        let capSum = 0;
        const totalSubRated = feedingSubs.reduce(
          (s, sub) => s + SUBSTATION_SPECS[sub.tier].capacityMw,
          0
        );
        for (const sub of feedingSubs) {
          const sr = substationReport[sub.id];
          const rated = SUBSTATION_SPECS[sub.tier].capacityMw;
          const weight = totalSubRated > 0 ? rated / totalSubRated : 1;
          weightedRatio += (sr?.loadRatio ?? 0) * weight;
          const subDemand = Math.max(0.01, sr?.loadMw ?? 0.01);
          const lineShareInSub =
            subDemand > 0 ? (info.demandMw * weight) / subDemand : 1;
          capSum += rated * Math.min(1, lineShareInSub);
        }
        loadRatio = weightedRatio;
        allocatedCapacityMw = Number(Math.max(info.demandMw > 0 ? 1 : 0, capSum).toFixed(1));
      }
    }

    const status: PowerLoadStatus =
      loadRatio > 1.0 ? 'overloaded' : loadRatio >= 0.9 ? 'tight' : 'normal';
    if (status === 'tight') tightLineIds.push(lineId);
    if (status === 'overloaded') overloadedLineIds.push(lineId);

    const tractionSpeedFactor =
      penaltyActive && loadRatio > 1.0
        ? Math.max(0.58, Number((1 / loadRatio).toFixed(3)))
        : 1.0;

    lineReport[lineId] = {
      lineId,
      lineName: info.line.name,
      lineColor: info.line.color,
      demandMw: info.demandMw,
      allocatedCapacityMw,
      loadRatio,
      loadPercent: Math.round(loadRatio * 100),
      status,
      tractionSpeedFactor,
      servedBySubstationIds: feedingSubs.map((s) => s.id),
      usingMunicipalFallback,
      activeFleetEstimate: info.activeFleetEstimate,
    };
  }

  return {
    totalDemandMw: Number(totalDemandMw.toFixed(2)),
    totalSubstationCapacityMw,
    municipalLoadMw: Number(municipalLoadMw.toFixed(2)),
    municipalCapacityMw: MUNICIPAL_GRID_ALLOWANCE_MW,
    municipalLoadRatio,
    penaltyActive,
    tightLineIds,
    overloadedLineIds,
    lines: lineReport,
    substations: substationReport,
  };
}

export { getRollingStockSpec };
