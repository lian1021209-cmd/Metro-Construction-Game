import type { GeoPoint, MetroLine, MetroStation } from '../types/metro';
import {
  polylineLengthMeters,
  samplePolylinePointAndBearing,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  resolveLineSegmentMeta,
} from './lineSections';
import type { NetworkOdEvaluation } from './odFlowEngine';

export interface TimePeriodInfo {
  minutesOfDay: number;
  hhmm: string;
  periodLabel: '早高峰' | '晚高峰' | '平峰' | '低谷';
  demandMultiplier: number;
  isPeak: boolean;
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
  oneWayMinutes: number;
  cycleMinutes: number;
  headwayMinutes: number;
  fleetCount: number;
  hourlyCapacity: number;
  legs: LineSegmentSchedule[];
}

export interface SimulatedTrainSample {
  trainId: string;
  lineId: string;
  color: string;
  position: GeoPoint;
  bearingDeg: number;
  isDwelling: boolean;
}

export type StationCrowdingStatus = 'normal' | 'busy' | 'overloaded';

export interface StationWaitingMetrics {
  waitingPax: number;
  crowdingRatio: number;
  status: StationCrowdingStatus;
}

const DWELL_MIN = 0.55; // 中间站停靠约 33 秒
const TERMINAL_TURN_MIN = 1.2; // 首末站折返约 72 秒
const TRAIN_CAPACITY_PAX = 1440;
const PEAK_HOUR_SHARE = 0.13;

export function formatSimClockHHMM(simMinutes: number): string {
  const normalized = ((Math.floor(simMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * 依据模拟时刻返回早晚高峰 / 平峰客流波动系数
 * - 早高峰 07:30–09:30：最高 1.85x
 * - 晚高峰 17:30–19:30：最高 1.75x
 * - 日间平峰：0.85x–1.05x
 * - 早晚低谷：0.25x–0.65x
 */
export function getTimePeriodInfo(simMinutes: number): TimePeriodInfo {
  const minutesOfDay = ((simMinutes % 1440) + 1440) % 1440;
  const hhmm = formatSimClockHHMM(minutesOfDay);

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
    };
  }

  // 早间出车过渡 (06:00-07:30)
  if (minutesOfDay >= 360 && minutesOfDay < 450) {
    const ramp = (minutesOfDay - 360) / 90;
    return {
      minutesOfDay,
      hhmm,
      periodLabel: '低谷',
      demandMultiplier: Number((0.45 + 0.65 * ramp).toFixed(2)),
      isPeak: false,
    };
  }

  return {
    minutesOfDay,
    hhmm,
    periodLabel: '低谷',
    demandMultiplier: minutesOfDay >= 1290 || minutesOfDay < 330 ? 0.25 : 0.45,
    isPeak: false,
  };
}

function computeRunOperationTiming(
  line: MetroLine,
  validIds: string[],
  stations: Record<string, MetroStation>,
  sectionRunIndex: number,
  totalRuns: number
): LineOperationTiming | null {
  if (validIds.length < 2) return null;

  const forwardLegs: LineSegmentSchedule[] = [];
  let oneWayMinutes = TERMINAL_TURN_MIN;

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
    const speedKmh = meta.designSpeedKmh ?? 80;
    const effectiveMPerMin = (speedKmh * 0.56 * 1000) / 60;
    const rideMinutes = Math.max(
      0.45,
      distMeters / Math.max(200, effectiveMPerMin)
    );
    const isLast = i === validIds.length - 2;
    const dwellAtEndMinutes = isLast ? TERMINAL_TURN_MIN : DWELL_MIN;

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
    const speedKmh = meta.designSpeedKmh ?? 80;
    const effectiveMPerMin = (speedKmh * 0.56 * 1000) / 60;
    const rideMinutes = Math.max(
      0.45,
      distMeters / Math.max(200, effectiveMPerMin)
    );
    const isLast = i === 1;
    const dwellAtEndMinutes = isLast ? TERMINAL_TURN_MIN : DWELL_MIN;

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

  const rawHeadway = line.operationPlan?.headwayMinutes ?? 6;
  const requestedFleet = line.operationPlan?.fleetCount;

  const fleetCount =
    totalRuns === 1 && requestedFleet && requestedFleet >= 1
      ? Math.max(1, Math.min(40, Math.round(requestedFleet)))
      : Math.max(2, Math.min(40, Math.round(cycleMinutes / Math.max(1.5, rawHeadway))));

  const effectiveHeadway = Math.max(
    1.5,
    Number((cycleMinutes / fleetCount).toFixed(1))
  );
  const hourlyCapacity = Math.round((60 / effectiveHeadway) * TRAIN_CAPACITY_PAX);

  return {
    lineId: line.id,
    sectionRunIndex,
    oneWayMinutes,
    cycleMinutes,
    headwayMinutes:
      totalRuns === 1 && requestedFleet ? effectiveHeadway : rawHeadway,
    fleetCount,
    hourlyCapacity,
    legs,
  };
}

/**
 * 返回线路下所有「正式运营中」独立子区段的发车排班方案
 */
export function computeLineSectionTimings(
  line: MetroLine,
  stations: Record<string, MetroStation>
): LineOperationTiming[] {
  const opRuns = getLineOperationalRuns(line, stations);
  if (opRuns.length === 0) return [];
  const timings: LineOperationTiming[] = [];
  opRuns.forEach((runIds, idx) => {
    const t = computeRunOperationTiming(line, runIds, stations, idx, opRuns.length);
    if (t) timings.push(t);
  });
  return timings;
}

/**
 * 汇总单条线路（含多段独立运营区段）的综合运营参数（供悬浮属性栏调度使用）
 */
export function computeLineOperationTiming(
  line: MetroLine,
  stations: Record<string, MetroStation>
): LineOperationTiming | null {
  const timings = computeLineSectionTimings(line, stations);
  if (timings.length === 0) return null;
  if (timings.length === 1) return timings[0];

  const oneWayMinutes = timings.reduce((s, t) => s + t.oneWayMinutes, 0);
  const cycleMinutes = timings.reduce((s, t) => s + t.cycleMinutes, 0);
  const fleetCount = timings.reduce((s, t) => s + t.fleetCount, 0);
  const headwayMinutes = timings[0].headwayMinutes;
  const hourlyCapacity = Math.round((60 / Math.max(1.5, headwayMinutes)) * TRAIN_CAPACITY_PAX);

  return {
    lineId: line.id,
    sectionRunIndex: 0,
    oneWayMinutes,
    cycleMinutes,
    headwayMinutes,
    fleetCount,
    hourlyCapacity,
    legs: timings.flatMap((t) => t.legs),
  };
}

/**
 * 采样指定模拟时刻下全网各条线路独立运营区段上的向量小列车实时位置与朝向
 */
export function sampleTrainsOnNetwork(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  simMinutes: number
): SimulatedTrainSample[] {
  const samples: SimulatedTrainSample[] = [];

  for (const line of lines) {
    const timings = computeLineSectionTimings(line, stations);
    for (const timing of timings) {
      if (timing.cycleMinutes <= 0) continue;

      for (let k = 0; k < timing.fleetCount; k += 1) {
        const offset = (k / timing.fleetCount) * timing.cycleMinutes;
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
                trainId: `${line.id}-r${timing.sectionRunIndex}-t${k}`,
                lineId: line.id,
                color: line.color,
                position: sampled.position,
                bearingDeg: sampled.bearingDeg,
                isDwelling: false,
              });
            } else {
              const endSample = samplePolylinePointAndBearing(leg.curvePoints, 1);
              samples.push({
                trainId: `${line.id}-r${timing.sectionRunIndex}-t${k}`,
                lineId: line.id,
                color: line.color,
                position: leg.toPos,
                bearingDeg: endSample.bearingDeg,
                isDwelling: true,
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

/**
 * 计算各站点实时候车人数与站台拥挤度（受 OD 客流、早晚高峰系数与线路发车间隔/运力影响）
 */
export function computeStationWaitingMetrics(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  simMinutes: number
): Record<string, StationWaitingMetrics> {
  const period = getTimePeriodInfo(simMinutes);
  const servingTimingsByStation: Record<string, LineOperationTiming[]> = {};

  for (const line of lines) {
    const runTimings = computeLineSectionTimings(line, stations);
    for (const timing of runTimings) {
      const runStations = new Set<string>();
      for (const leg of timing.legs) {
        runStations.add(leg.fromId);
        runStations.add(leg.toId);
      }
      for (const sid of runStations) {
        if (!servingTimingsByStation[sid]) servingTimingsByStation[sid] = [];
        servingTimingsByStation[sid].push(timing);
      }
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

    // 综合等效发车间隔（多条线路服务时分担候车间隔，运力越大单波积压越小）
    const trainsPerHourSum = timings.reduce(
      (sum, t) => sum + 60 / Math.max(1.5, t.headwayMinutes),
      0
    );
    const combinedHeadwayMin = 60 / Math.max(1, trainsPerHourSum);

    // 站台每波平均集结候车人数（含轻微滞留放大）
    const rawWaiting = currentArrivalPerMin * combinedHeadwayMin * 0.85;
    const waitingPax = Math.round(rawWaiting);

    // 站台舒适候车阈值（单线约 180 人/波，换乘大站随线数略宽裕）
    const comfortCapacity = 160 + (timings.length - 1) * 70;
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
