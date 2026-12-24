import type {
  GeoPoint,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  RealismConfig,
  SegmentFault,
  SignalingSystemType,
} from '../types/metro';
import {
  computeOperationalLineIdsByStation,
  type DispatchServiceRole,
  resolveExpressStopsForRun,
  resolveShortTurnForRun,
  splitFleetForDispatch,
} from './dispatchSchedules';
import { resolveEffectiveRunFormation } from './formationSpecs';
import {
  analyzeSegmentCurveGeometry,
  polylineLengthMeters,
  samplePolylinePointAndBearing,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  getLineUniqueStationIds,
  isSectionLoop,
  resolveLineSegmentMeta,
} from './lineSections';
import {
  computeExpressOvertakeQuality,
  computeLineDepotCapacity,
  computeTerminalTurnaroundMinutes,
  getRollingStockSpec,
  getRunMinHeadwayLimit,
  getStationTransferType,
  PSD_DWELL_SAVING_MIN,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
  TRANSFER_TYPE_SPECS,
} from './lineStandards';
import type { NetworkOdEvaluation } from './odFlowEngine';
import {
  computeNetworkPowerGrid,
  type NetworkPowerGridReport,
  type PowerLoadStatus,
} from './powerGridEngine';

export type SimPeriodLabel = '早高峰' | '晚高峰' | '平峰' | '低谷' | '夜間檢修';

export interface TimePeriodInfo {
  minutesOfDay: number;
  hhmm: string;
  periodLabel: SimPeriodLabel;
  demandMultiplier: number;
  isPeak: boolean;
  isMaintenanceWindow: boolean;
}

export interface LineSegmentSchedule {
  fromId: string;
  toId: string;
  fromPos: GeoPoint;
  toPos: GeoPoint;
  curvePoints: GeoPoint[];
  rideMinutes: number;
  dwellAtEndMinutes: number;
}

export interface LineOperationTiming {
  lineId: string;
  sectionRunIndex: number;
  serviceRole?: DispatchServiceRole;
  stopStationIds?: string[];
  oneWayMinutes: number;
  cycleMinutes: number;
  headwayMinutes: number;
  fleetCount: number;
  hourlyCapacity: number;
  legs: LineSegmentSchedule[];
  minHeadwayLimitMin?: number;
  signalingMinHeadwayMin?: number;
  turnbackMinHeadwayMin?: number;
  bottleneckSource?: 'signaling' | 'turnback' | 'both';
  signalingSystem?: SignalingSystemType;
  startTurnaroundMin?: number;
  endTurnaroundMin?: number;
  hasDoubleIslandOvertake?: boolean;
  expressSpeedFactor?: number;
  powerLoadPercent?: number;
  powerStatus?: PowerLoadStatus;
  tractionSpeedFactor?: number;
  limitingStationId?: string | null;
  fleetCap?: number;
  connectedDepotCount?: number;
  cappedByDepot?: boolean;
  cappedByTurnback?: boolean;
}

export interface SimulatedTrainSample {
  trainId: string;
  lineId: string;
  color: string;
  position: GeoPoint;
  bearingDeg: number;
  isDwelling: boolean;
  serviceRole?: DispatchServiceRole;
  /** 所屬區間起訖站與區間進度（0~1），用於真實軌道視圖精準貼軌取樣 */
  fromId?: string;
  toId?: string;
  legProgress?: number;
}

export type StationCrowdingStatus = 'normal' | 'busy' | 'overloaded';

export interface StationWaitingMetrics {
  waitingPax: number;
  crowdingRatio: number;
  status: StationCrowdingStatus;
}

const DWELL_MIN = 0.55; // 中间站停靠约 33 秒
const PEAK_HOUR_SHARE = 0.13;

export function formatSimClockHHMM(simMinutes: number): string {
  const normalized = ((Math.floor(simMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function findActiveFaultOnSpan(
  activeFaults: SegmentFault[] | undefined,
  lineId: string,
  a: string,
  b: string
): SegmentFault | undefined {
  if (!activeFaults || activeFaults.length === 0) return undefined;
  return activeFaults.find(
    (f) =>
      f.lineId === lineId &&
      ((f.fromId === a && f.toId === b) || (f.fromId === b && f.toId === a))
  );
}

export function resolveLineHeadwayForPeriod(
  line: MetroLine,
  periodLabel: SimPeriodLabel = '平峰'
): number {
  const base = line.operationPlan?.headwayMinutes ?? 6;
  if (periodLabel === '早高峰' || periodLabel === '晚高峰') {
    return line.operationPlan?.peakHeadwayMinutes ?? base;
  }
  return line.operationPlan?.offPeakHeadwayMinutes ?? base;
}

/**
 * 依据模拟时刻返回早晚高峰 / 平峰 / 夜間檢修客流波动系数
 * - 23:30–05:30 為夜間停運檢修窗口（列車入庫保養，demandMultiplier = 0）
 * - 開啟早晚高峰潮汐大客流時：早高峰最高 1.85x / 晚高峰最高 1.75x / 平峰 0.85–0.98x
 * - 關閉時：白天營運時段維持 1.0x 均衡客流
 */
export function getTimePeriodInfo(
  simMinutes: number,
  peakTideFlow = true
): TimePeriodInfo {
  const minutesOfDay = ((simMinutes % 1440) + 1440) % 1440;
  const hhmm = formatSimClockHHMM(minutesOfDay);

  // 夜間停運檢修窗口：23:30 (1410) - 05:30 (330)
  if (minutesOfDay >= 1410 || minutesOfDay < 330) {
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '夜間檢修',
      demandMultiplier: 0,
      isPeak: false,
      isMaintenanceWindow: true,
    };
  }

  if (!peakTideFlow) {
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '平峰',
      demandMultiplier: 1.0,
      isPeak: false,
      isMaintenanceWindow: false,
    };
  }

  // 早高峰 07:30 (450) - 09:30 (570)
  if (minutesOfDay >= 450 && minutesOfDay <= 570) {
    const progress = (minutesOfDay - 450) / 120;
    const bell = Math.sin(progress * Math.PI);
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '早高峰',
      demandMultiplier: Number((1.35 + 0.5 * bell).toFixed(2)),
      isPeak: true,
      isMaintenanceWindow: false,
    };
  }

  // 晚高峰 17:30 (1050) - 19:30 (1170)
  if (minutesOfDay >= 1050 && minutesOfDay <= 1170) {
    const progress = (minutesOfDay - 1050) / 120;
    const bell = Math.sin(progress * Math.PI);
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '晚高峰',
      demandMultiplier: Number((1.3 + 0.45 * bell).toFixed(2)),
      isPeak: true,
      isMaintenanceWindow: false,
    };
  }

  // 日间平峰 09:30–17:30 或 19:30–21:30
  if (
    (minutesOfDay > 570 && minutesOfDay < 1050) ||
    (minutesOfDay > 1170 && minutesOfDay <= 1290)
  ) {
    const isEveningShoulder = minutesOfDay > 1170;
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '平峰',
      demandMultiplier: isEveningShoulder ? 0.85 : 0.98,
      isPeak: false,
      isMaintenanceWindow: false,
    };
  }

  // 早间出车过渡 (05:30-07:30)
  if (minutesOfDay >= 330 && minutesOfDay < 450) {
    const ramp = (minutesOfDay - 330) / 120;
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '低谷',
      demandMultiplier: Number((0.45 + 0.65 * ramp).toFixed(2)),
      isPeak: false,
      isMaintenanceWindow: false,
    };
  }

  // 晚间收车过渡 (21:30-23:30)
  return {
    minutesOfDay,
    hhmm,
    periodLabel: '低谷',
    demandMultiplier: 0.42,
    isPeak: false,
    isMaintenanceWindow: false,
  };
}

function buildCycleLegs(
  line: MetroLine,
  validIds: string[],
  stations: Record<string, MetroStation>,
  speedFactor: number,
  signalingSystem: SignalingSystemType,
  powerSpeedFactor: number,
  stopSet?: Set<string>,
  activeFaults?: SegmentFault[],
  mixedFrictionPerSkipMin = 0
): {
  legs: LineSegmentSchedule[];
  oneWayMinutes: number;
  cycleMinutes: number;
  faultCapacityFactor: number;
  startTurnaroundMin: number;
  endTurnaroundMin: number;
} | null {
  if (validIds.length < 2) return null;

  const isLoop = isSectionLoop(validIds);
  const startTurnaroundMin = computeTerminalTurnaroundMinutes(
    stations[validIds[0]],
    signalingSystem,
    isLoop
  );
  const endTurnaroundMin = computeTerminalTurnaroundMinutes(
    stations[validIds[validIds.length - 1]],
    signalingSystem,
    isLoop
  );

  const forwardLegs: LineSegmentSchedule[] = [];
  let oneWayMinutes = startTurnaroundMin;
  let faultCapacityFactor = 1.0;

  for (let i = 0; i < validIds.length - 1; i += 1) {
    const fromId = validIds[i];
    const toId = validIds[i + 1];
    const stA = stations[fromId];
    const stB = stations[toId];
    if (!stA || !stB) continue;
    const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
    const curvePoints = sampleSegmentCurve(
      stA.position,
      stB.position,
      meta.waypoints
    );
    const distMeters = polylineLengthMeters(curvePoints);
    let speedKmh = analyzeSegmentCurveGeometry(
      stA.position,
      stB.position,
      meta.waypoints,
      meta.designSpeedKmh ?? 80
    ).effectiveSpeedKmh;

    const fault = findActiveFaultOnSpan(activeFaults, line.id, fromId, toId);
    let faultExtraMin = 0;
    if (fault) {
      if (fault.type === 'signal-degrade') {
        speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 45);
      } else if (fault.type === 'single-track-block') {
        speedKmh = Math.min(speedKmh, 50);
        faultExtraMin = 2.6;
        faultCapacityFactor = Math.min(
          faultCapacityFactor,
          fault.capacityFactor ?? 0.45
        );
      } else if (fault.type === 'track-intrusion') {
        speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 35);
        faultExtraMin = 3.1;
        faultCapacityFactor = Math.min(
          faultCapacityFactor,
          fault.capacityFactor ?? 0.55
        );
      }
    }

    const effectiveMPerMin =
      (speedKmh * speedFactor * powerSpeedFactor * 1000) / 60;
    const rideMinutes =
      Math.max(0.35, distMeters / Math.max(200, effectiveMPerMin)) +
      faultExtraMin;
    const isLast = i === validIds.length - 2;
    const psdSaving = stB.hasPlatformScreenDoors ? PSD_DWELL_SAVING_MIN : 0;
    const dwellAtEndMinutes = isLast
      ? endTurnaroundMin
      : !stopSet || stopSet.has(toId)
      ? Math.max(0.35, DWELL_MIN - psdSaving)
      : mixedFrictionPerSkipMin;

    forwardLegs.push({
      fromId,
      toId,
      fromPos: stA.position,
      toPos: stB.position,
      curvePoints,
      rideMinutes,
      dwellAtEndMinutes,
    });
    oneWayMinutes += rideMinutes + dwellAtEndMinutes;
  }

  const reverseLegs: LineSegmentSchedule[] = [];
  for (let i = validIds.length - 1; i > 0; i -= 1) {
    const fromId = validIds[i];
    const toId = validIds[i - 1];
    const stA = stations[fromId];
    const stB = stations[toId];
    if (!stA || !stB) continue;
    const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
    const curvePoints = sampleSegmentCurve(
      stA.position,
      stB.position,
      meta.waypoints
    );
    const distMeters = polylineLengthMeters(curvePoints);
    let speedKmh = analyzeSegmentCurveGeometry(
      stA.position,
      stB.position,
      meta.waypoints,
      meta.designSpeedKmh ?? 80
    ).effectiveSpeedKmh;

    const fault = findActiveFaultOnSpan(activeFaults, line.id, fromId, toId);
    let faultExtraMin = 0;
    if (fault) {
      if (fault.type === 'signal-degrade') {
        speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 45);
      } else if (fault.type === 'single-track-block') {
        speedKmh = Math.min(speedKmh, 50);
        faultExtraMin = 2.6;
      } else if (fault.type === 'track-intrusion') {
        speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 35);
        faultExtraMin = 3.1;
      }
    }

    const effectiveMPerMin =
      (speedKmh * speedFactor * powerSpeedFactor * 1000) / 60;
    const rideMinutes =
      Math.max(0.35, distMeters / Math.max(200, effectiveMPerMin)) +
      faultExtraMin;
    const isLast = i === 1;
    const psdSaving = stB.hasPlatformScreenDoors ? PSD_DWELL_SAVING_MIN : 0;
    const dwellAtEndMinutes = isLast
      ? startTurnaroundMin
      : !stopSet || stopSet.has(toId)
      ? Math.max(0.35, DWELL_MIN - psdSaving)
      : mixedFrictionPerSkipMin;

    reverseLegs.push({
      fromId,
      toId,
      fromPos: stA.position,
      toPos: stB.position,
      curvePoints,
      rideMinutes,
      dwellAtEndMinutes,
    });
  }

  const legs = [...forwardLegs, ...reverseLegs];
  if (legs.length === 0) return null;

  const cycleMinutes = legs.reduce(
    (sum, leg) => sum + leg.rideMinutes + leg.dwellAtEndMinutes,
    0
  );

  return {
    legs,
    oneWayMinutes,
    cycleMinutes,
    faultCapacityFactor,
    startTurnaroundMin,
    endTurnaroundMin,
  };
}

function computeRunOperationTimings(
  line: MetroLine,
  validIds: string[],
  stations: Record<string, MetroStation>,
  sectionRunIndex: number,
  totalRuns: number,
  allLines: MetroLine[],
  lineIdsByStation: Record<string, Set<string>>,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  periodLabel: SimPeriodLabel = '平峰',
  activeFaults?: SegmentFault[],
  powerReport?: NetworkPowerGridReport
): LineOperationTiming[] {
  const signalingSystem = resolveLineSignaling(line);
  const linePower = powerReport?.lines[line.id];
  const powerSpeedFactor = linePower?.tractionSpeedFactor ?? 1.0;

  const normalSchedule = buildCycleLegs(
    line,
    validIds,
    stations,
    0.56,
    signalingSystem,
    powerSpeedFactor,
    undefined,
    activeFaults
  );
  if (!normalSchedule) return [];

  const formationInfo = resolveEffectiveRunFormation(
    line,
    validIds,
    stations,
    realism?.formationPlatformLimit !== false
  );
  const { rollingStockType } = resolveLineSpeedAndStock(line);
  const stockCapFactor = getRollingStockSpec(rollingStockType).capacityMultiplier;
  const trainCapacityPax = Math.round(
    formationInfo.effectiveSpec.capacityPax * stockCapFactor
  );

  const turnbackLimit = getRunMinHeadwayLimit(validIds, stations, line);
  const depotCapInfo = computeLineDepotCapacity(
    line.id,
    new Set(getLineUniqueStationIds(line)),
    depots
  );
  const effectiveFleetCap = depots ? depotCapInfo.fleetCap : 40;

  const rawHeadway = resolveLineHeadwayForPeriod(line, periodLabel);
  const peakHw = resolveLineHeadwayForPeriod(line, '早高峰');
  const offPeakHw = resolveLineHeadwayForPeriod(line, '平峰');
  const isPeakPeriod = periodLabel === '早高峰' || periodLabel === '晚高峰';

  const constrainedHeadway = Math.max(turnbackLimit.minHeadwayLimitMin, rawHeadway);
  const cappedByTurnback = rawHeadway < turnbackLimit.minHeadwayLimitMin;

  const requestedFleet = line.operationPlan?.fleetCount;
  const idealFleetFromHeadway = Math.max(
    2,
    Math.round(normalSchedule.cycleMinutes / Math.max(1.5, constrainedHeadway))
  );

  let rawBaseFleet = idealFleetFromHeadway;
  if (totalRuns === 1 && requestedFleet && requestedFleet >= 1) {
    if (isPeakPeriod || Math.abs(peakHw - offPeakHw) < 0.25) {
      rawBaseFleet = Math.max(1, Math.min(40, Math.round(requestedFleet)));
    } else {
      const scaled = Math.round(
        requestedFleet * (Math.max(1.5, peakHw) / Math.max(1.5, offPeakHw))
      );
      rawBaseFleet = Math.max(1, Math.min(40, scaled));
    }
  }

  const baseFleetCount = Math.min(effectiveFleetCap, rawBaseFleet);
  const cappedByDepot = depots ? rawBaseFleet > effectiveFleetCap : false;

  const shortTurn = resolveShortTurnForRun(validIds, line);
  const expressInfo = line.operationPlan?.expressMode
    ? resolveExpressStopsForRun(validIds, allLines, stations, lineIdsByStation)
    : null;
  const hasEffectiveExpress = Boolean(expressInfo?.isEffective);
  const overtakeQuality =
    hasEffectiveExpress && expressInfo
      ? computeExpressOvertakeQuality(
          validIds,
          expressInfo.skippedStationIds,
          stations
        )
      : null;

  const split = splitFleetForDispatch(
    baseFleetCount,
    shortTurn,
    hasEffectiveExpress
  );

  const result: LineOperationTiming[] = [];
  const hasSplitModes = Boolean(shortTurn) || hasEffectiveExpress;

  const localEffectiveHeadway = Math.max(
    turnbackLimit.minHeadwayLimitMin,
    Number((normalSchedule.cycleMinutes / split.mainLocalFleet).toFixed(1))
  );
  const reportedLocalHeadway =
    !hasSplitModes && totalRuns === 1 && !requestedFleet && !cappedByDepot
      ? constrainedHeadway
      : localEffectiveHeadway;

  const capFactor = normalSchedule.faultCapacityFactor;

  result.push({
    lineId: line.id,
    sectionRunIndex,
    serviceRole: 'normal',
    stopStationIds: Array.from(new Set(validIds)),
    oneWayMinutes: normalSchedule.oneWayMinutes,
    cycleMinutes: normalSchedule.cycleMinutes,
    headwayMinutes: reportedLocalHeadway,
    fleetCount: split.mainLocalFleet,
    hourlyCapacity: Math.round(
      (60 / reportedLocalHeadway) * trainCapacityPax * capFactor
    ),
    legs: normalSchedule.legs,
    minHeadwayLimitMin: turnbackLimit.minHeadwayLimitMin,
    signalingMinHeadwayMin: turnbackLimit.signalingMinHeadwayMin,
    turnbackMinHeadwayMin: turnbackLimit.turnbackMinHeadwayMin,
    bottleneckSource: turnbackLimit.bottleneckSource,
    signalingSystem,
    startTurnaroundMin: normalSchedule.startTurnaroundMin,
    endTurnaroundMin: normalSchedule.endTurnaroundMin,
    hasDoubleIslandOvertake: overtakeQuality?.hasDoubleIslandOvertake,
    expressSpeedFactor: overtakeQuality?.expressSpeedFactor,
    powerLoadPercent: linePower?.loadPercent,
    powerStatus: linePower?.status,
    tractionSpeedFactor: powerSpeedFactor,
    limitingStationId: turnbackLimit.limitingStationId,
    fleetCap: effectiveFleetCap,
    connectedDepotCount: depotCapInfo.connectedDepotCount,
    cappedByDepot,
    cappedByTurnback,
  });

  if (hasEffectiveExpress && expressInfo && split.expressFleet > 0) {
    const expSpeed = overtakeQuality?.expressSpeedFactor ?? 0.66;
    const expFriction = overtakeQuality?.mixedTrafficFrictionPerSkipMin ?? 0;
    const expressSchedule = buildCycleLegs(
      line,
      validIds,
      stations,
      expSpeed,
      signalingSystem,
      powerSpeedFactor,
      expressInfo.expressStopIds,
      activeFaults,
      expFriction
    );
    if (expressSchedule) {
      const expressHeadway = Math.max(
        turnbackLimit.minHeadwayLimitMin,
        Number((expressSchedule.cycleMinutes / split.expressFleet).toFixed(1))
      );
      result.push({
        lineId: line.id,
        sectionRunIndex,
        serviceRole: 'express',
        stopStationIds: Array.from(expressInfo.expressStopIds),
        oneWayMinutes: expressSchedule.oneWayMinutes,
        cycleMinutes: expressSchedule.cycleMinutes,
        headwayMinutes: expressHeadway,
        fleetCount: split.expressFleet,
        hourlyCapacity: Math.round(
          (60 / expressHeadway) *
            trainCapacityPax *
            expressSchedule.faultCapacityFactor
        ),
        legs: expressSchedule.legs,
        hasDoubleIslandOvertake: overtakeQuality?.hasDoubleIslandOvertake,
        expressSpeedFactor: expSpeed,
      });
    }
  }

  if (shortTurn && split.shortFleet > 0) {
    const shortSchedule = buildCycleLegs(
      line,
      shortTurn.shortRunIds,
      stations,
      0.56,
      signalingSystem,
      powerSpeedFactor,
      undefined,
      activeFaults
    );
    if (shortSchedule) {
      const shortHeadway = Math.max(
        1.5,
        Number((shortSchedule.cycleMinutes / split.shortFleet).toFixed(1))
      );
      result.push({
        lineId: line.id,
        sectionRunIndex,
        serviceRole: 'short-turn',
        stopStationIds: Array.from(new Set(shortTurn.shortRunIds)),
        oneWayMinutes: shortSchedule.oneWayMinutes,
        cycleMinutes: shortSchedule.cycleMinutes,
        headwayMinutes: shortHeadway,
        fleetCount: split.shortFleet,
        hourlyCapacity: Math.round(
          (60 / shortHeadway) *
            trainCapacityPax *
            shortSchedule.faultCapacityFactor
        ),
        legs: shortSchedule.legs,
      });
    }
  }

  return result;
}

/**
 * 返回线路下所有「正式运营中」独立子区段及大小交路/大站快车的发车排班方案
 */
export function computeLineSectionTimings(
  line: MetroLine,
  stations: Record<string, MetroStation>,
  allLines?: MetroLine[],
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  periodLabel: SimPeriodLabel = '平峰',
  activeFaults?: SegmentFault[],
  powerReport?: NetworkPowerGridReport
): LineOperationTiming[] {
  const opRuns = getLineOperationalRuns(line, stations);
  if (opRuns.length === 0) return [];
  const networkLines = allLines && allLines.length > 0 ? allLines : [line];
  const lineIdsByStation = computeOperationalLineIdsByStation(
    networkLines,
    stations
  );
  const timings: LineOperationTiming[] = [];
  opRuns.forEach((runIds, idx) => {
    const runTimings = computeRunOperationTimings(
      line,
      runIds,
      stations,
      idx,
      opRuns.length,
      networkLines,
      lineIdsByStation,
      realism,
      depots,
      periodLabel,
      activeFaults,
      powerReport
    );
    timings.push(...runTimings);
  });
  return timings;
}

/**
 * 汇总单条线路（含多段独立运营区段与大小交路/快慢车调度）的综合运营参数
 */
export function computeLineOperationTiming(
  line: MetroLine,
  stations: Record<string, MetroStation>,
  allLines?: MetroLine[],
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  periodLabel: SimPeriodLabel = '平峰',
  activeFaults?: SegmentFault[],
  powerReport?: NetworkPowerGridReport
): LineOperationTiming | null {
  const timings = computeLineSectionTimings(
    line,
    stations,
    allLines,
    realism,
    depots,
    periodLabel,
    activeFaults,
    powerReport
  );
  if (timings.length === 0) return null;
  if (timings.length === 1) return timings[0];

  const normalTimings = timings.filter(
    (t) => (t.serviceRole ?? 'normal') === 'normal'
  );
  const primarySectionTimings = timings.filter((t) => t.sectionRunIndex === 0);
  const effectiveHeadwayTph = primarySectionTimings.reduce(
    (sum, t) => sum + 60 / Math.max(1.2, t.headwayMinutes),
    0
  );
  const headwayMinutes = Math.max(
    1.2,
    Number((60 / Math.max(1, effectiveHeadwayTph)).toFixed(1))
  );

  const oneWayMinutes = normalTimings.reduce((s, t) => s + t.oneWayMinutes, 0);
  const cycleMinutes = normalTimings.reduce((s, t) => s + t.cycleMinutes, 0);
  const fleetCount = timings.reduce((s, t) => s + t.fleetCount, 0);
  const hourlyCapacity = primarySectionTimings.reduce(
    (s, t) => s + t.hourlyCapacity,
    0
  );

  return {
    lineId: line.id,
    sectionRunIndex: 0,
    serviceRole: 'normal',
    oneWayMinutes,
    cycleMinutes,
    headwayMinutes,
    fleetCount,
    hourlyCapacity,
    legs: timings.flatMap((t) => t.legs),
    minHeadwayLimitMin: primarySectionTimings[0]?.minHeadwayLimitMin,
    signalingMinHeadwayMin: primarySectionTimings[0]?.signalingMinHeadwayMin,
    turnbackMinHeadwayMin: primarySectionTimings[0]?.turnbackMinHeadwayMin,
    bottleneckSource: primarySectionTimings[0]?.bottleneckSource,
    signalingSystem: primarySectionTimings[0]?.signalingSystem,
    startTurnaroundMin: primarySectionTimings[0]?.startTurnaroundMin,
    endTurnaroundMin: primarySectionTimings[0]?.endTurnaroundMin,
    hasDoubleIslandOvertake: primarySectionTimings[0]?.hasDoubleIslandOvertake,
    expressSpeedFactor: primarySectionTimings[0]?.expressSpeedFactor,
    powerLoadPercent: primarySectionTimings[0]?.powerLoadPercent,
    powerStatus: primarySectionTimings[0]?.powerStatus,
    tractionSpeedFactor: primarySectionTimings[0]?.tractionSpeedFactor,
    limitingStationId: primarySectionTimings[0]?.limitingStationId,
    fleetCap: primarySectionTimings[0]?.fleetCap,
    connectedDepotCount: primarySectionTimings[0]?.connectedDepotCount,
    cappedByDepot: timings.some((t) => t.cappedByDepot),
    cappedByTurnback: timings.some((t) => t.cappedByTurnback),
  };
}

/**
 * 采样指定模拟时刻下全网各条线路独立运营区段上的向量小列车实时位置与朝向
 * - 夜間檢修窗口（23:30–05:30）全網列車回庫停運，返回空陣列
 */
export function sampleTrainsOnNetwork(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  simMinutes: number,
  depots?: Record<string, MetroDepot>,
  peakTideFlow = true,
  activeFaults?: SegmentFault[],
  substations?: Record<string, MetroSubstation>,
  realism?: Partial<RealismConfig>
): SimulatedTrainSample[] {
  const period = getTimePeriodInfo(simMinutes, peakTideFlow);
  if (period.isMaintenanceWindow) {
    return [];
  }

  const powerReport = substations
    ? computeNetworkPowerGrid(
        lines,
        stations,
        substations,
        realism,
        depots,
        period.periodLabel
      )
    : undefined;

  const samples: SimulatedTrainSample[] = [];

  for (const line of lines) {
    const timings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots,
      period.periodLabel,
      activeFaults,
      powerReport
    );
    for (const timing of timings) {
      if (timing.cycleMinutes <= 0) continue;
      const role = timing.serviceRole ?? 'normal';
      const rolePhaseShift =
        role === 'express' ? 0.37 : role === 'short-turn' ? 0.19 : 0;

      for (let k = 0; k < timing.fleetCount; k += 1) {
        const offset =
          ((k + rolePhaseShift) / timing.fleetCount) * timing.cycleMinutes;
        let phase =
          (((simMinutes + offset) % timing.cycleMinutes) + timing.cycleMinutes) %
          timing.cycleMinutes;

        for (const leg of timing.legs) {
          const legTotal = leg.rideMinutes + leg.dwellAtEndMinutes;
          if (phase <= legTotal) {
            if (phase <= leg.rideMinutes) {
              const t = phase / Math.max(0.01, leg.rideMinutes);
              const sampled = samplePolylinePointAndBearing(leg.curvePoints, t);
              samples.push({
                trainId: `${line.id}-r${timing.sectionRunIndex}-${role}-t${k}`,
                lineId: line.id,
                color: line.color,
                position: sampled.position,
                bearingDeg: sampled.bearingDeg,
                isDwelling: false,
                serviceRole: role,
                fromId: leg.fromId,
                toId: leg.toId,
                legProgress: t,
              });
            } else {
              const endSample = samplePolylinePointAndBearing(leg.curvePoints, 1);
              samples.push({
                trainId: `${line.id}-r${timing.sectionRunIndex}-${role}-t${k}`,
                lineId: line.id,
                color: line.color,
                position: leg.toPos,
                bearingDeg: endSample.bearingDeg,
                isDwelling: true,
                serviceRole: role,
                fromId: leg.fromId,
                toId: leg.toId,
                legProgress: 1,
              });
            }
            break;
          }
          phase -= legTotal;
        }
      }
    }
  }

  return samples;
}

export function getStationComfortCapacity(
  station: MetroStation | undefined,
  distinctLineCount: number
): number {
  const baseCap = 160 + Math.max(0, distinctLineCount - 1) * 70;
  const interiorFactor = station?.interiorMetrics?.capacityBonusFactor ?? 1;
  if (distinctLineCount < 2) return Math.round(baseCap * interiorFactor);
  const factor =
    TRANSFER_TYPE_SPECS[getStationTransferType(station)].crowdingCapacityFactor;
  return Math.round(baseCap * factor * interiorFactor);
}

/**
 * 计算各站点实时候车人数与站台拥挤度（受 OD 客流、早晚高峰系数、时刻表间隔与设备故障影响）
 */
export function computeStationWaitingMetrics(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  simMinutes: number,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  activeFaults?: SegmentFault[],
  substations?: Record<string, MetroSubstation>
): Record<string, StationWaitingMetrics> {
  const peakTideEnabled = realism?.peakTideFlow !== false;
  const period = getTimePeriodInfo(simMinutes, peakTideEnabled);

  if (period.isMaintenanceWindow) {
    const idle: Record<string, StationWaitingMetrics> = {};
    for (const st of Object.values(stations)) {
      idle[st.id] = { waitingPax: 0, crowdingRatio: 0, status: 'normal' };
    }
    return idle;
  }

  const powerReport = substations
    ? computeNetworkPowerGrid(
        lines,
        stations,
        substations,
        realism,
        depots,
        period.periodLabel
      )
    : undefined;

  const servingTimingsByStation: Record<string, LineOperationTiming[]> = {};

  for (const line of lines) {
    const runTimings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots,
      period.periodLabel,
      activeFaults,
      powerReport
    );
    for (const timing of runTimings) {
      const stopStations = new Set<string>(timing.stopStationIds ?? []);
      if (stopStations.size === 0) {
        for (const leg of timing.legs) {
          stopStations.add(leg.fromId);
          stopStations.add(leg.toId);
        }
      }
      for (const sid of stopStations) {
        if (!servingTimingsByStation[sid]) servingTimingsByStation[sid] = [];
        servingTimingsByStation[sid].push(timing);
      }
    }
  }

  const faultedStationPenalty = new Map<string, number>();
  if (activeFaults) {
    for (const f of activeFaults) {
      const mult =
        f.type === 'single-track-block'
          ? 1.38
          : f.type === 'track-intrusion'
          ? 1.44
          : 1.15;
      faultedStationPenalty.set(
        f.fromId,
        Math.max(faultedStationPenalty.get(f.fromId) ?? 1, mult)
      );
      faultedStationPenalty.set(
        f.toId,
        Math.max(faultedStationPenalty.get(f.toId) ?? 1, mult)
      );
    }
  }

  const out: Record<string, StationWaitingMetrics> = {};
  for (const st of Object.values(stations)) {
    const od = odEvaluation.stations[st.id];
    const timings = servingTimingsByStation[st.id] ?? [];

    if (!od || timings.length === 0) {
      out[st.id] = { waitingPax: 0, crowdingRatio: 0, status: 'normal' };
      continue;
    }

    // 每分钟到站候车人数（进站 + 换乘乘降）
    const totalDepartingDemand = od.dailyBoardings + od.transferVolume;
    const peakHourRatePerMin =
      (totalDepartingDemand * PEAK_HOUR_SHARE) / 60;
    const currentArrivalPerMin =
      peakHourRatePerMin * (period.demandMultiplier / 1.85);

    // 综合等效发车间隔（小交路高频折返或快车停靠会显著压缩核心站候车间隔）
    const trainsPerHourSum = timings.reduce(
      (sum, t) => sum + 60 / Math.max(1.2, t.headwayMinutes),
      0
    );
    const combinedHeadwayMin = 60 / Math.max(1, trainsPerHourSum);

    const faultMult = faultedStationPenalty.get(st.id) ?? 1;
    const throughputCap = st.interiorMetrics?.entryThroughputPerMin;
    const bottleneckBacklog =
      typeof throughputCap === 'number' && currentArrivalPerMin > throughputCap
        ? (currentArrivalPerMin - throughputCap) * Math.max(2, combinedHeadwayMin * 0.9)
        : 0;
    const bottleneckPenaltyMult =
      typeof throughputCap === 'number' && throughputCap < 40
        ? Math.min(2.1, 40 / Math.max(8, throughputCap))
        : 1;
    const rawWaiting =
      (currentArrivalPerMin * combinedHeadwayMin * 0.85 * faultMult + bottleneckBacklog) *
      bottleneckPenaltyMult;
    const waitingPax = Math.round(rawWaiting);

    // 站台舒适候车阈值按独立服务线路数与换乘型态计算
    const distinctLineCount = new Set(timings.map((t) => t.lineId)).size;
    const comfortCapacity = Math.max(40, getStationComfortCapacity(st, distinctLineCount));
    const crowdingRatio = waitingPax / comfortCapacity;

    const status: StationCrowdingStatus =
      crowdingRatio >= 0.9
        ? 'overloaded'
        : crowdingRatio >= 0.62
        ? 'busy'
        : 'normal';

    out[st.id] = {
      waitingPax,
      crowdingRatio,
      status,
    };
  }

  return out;
}

