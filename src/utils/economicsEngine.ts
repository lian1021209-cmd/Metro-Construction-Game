import type {
  CityPresetId,
  GeoPoint,
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  TrackAlignmentType,
} from '../types/metro';
import { estimateSegmentCostYi, haversineDistanceMeters } from './geometry';
import { type NetworkOdEvaluation, undirectedSegmentKey } from './odFlowEngine';
import {
  computeLineOperationTiming,
  getTimePeriodInfo,
} from './trainSimulation';

export const INITIAL_BUSINESS_FUNDS_YI = 40.0;

const STATION_BASE_COST_YI: Record<TrackAlignmentType, number> = {
  underground: 3.2,
  elevated: 1.4,
  'at-grade': 0.85,
};

const PLATFORM_COST_MULTIPLIER: Record<PlatformLayoutType, number> = {
  side: 1.0,
  island: 1.2,
  stacked: 1.65,
};

const WATER_SURCHARGE_RATE: Record<TrackAlignmentType, number> = {
  underground: 0.45, // 穿江盾构隧道加成 +45%
  elevated: 0.35, // 跨河大桥加成 +35%
  'at-grade': 0.25, // 跨水系堤坝桥涵加成 +25%
};

/** 每日轨道维护费基准 (万元 / km·日) */
const TRACK_MAINT_WAN_PER_KM_DAY: Record<TrackAlignmentType, number> = {
  underground: 0.22,
  elevated: 0.12,
  'at-grade': 0.07,
};

/** 每日车站运营费基准 (万元 / 站·日) */
const STATION_OP_WAN_PER_DAY: Record<TrackAlignmentType, number> = {
  underground: 0.28,
  elevated: 0.16,
  'at-grade': 0.1,
};

const STATION_OP_PLATFORM_FACTOR: Record<PlatformLayoutType, number> = {
  side: 0.9,
  island: 1.0,
  stacked: 1.25,
};

/** 列车日均出车与牵引能耗成本 (万元 / 列·日) */
const TRAIN_DISPATCH_WAN_PER_DAY = 0.22;

/**
 * 城市主要水系简化中心线 (WGS-84)，用于精准识别跨江隧道/跨河桥梁建设成本加成
 */
const CITY_WATERWAYS: Record<CityPresetId, GeoPoint[][]> = {
  shanghai: [
    // 黄浦江
    [
      { lat: 31.015, lng: 121.455 },
      { lat: 31.08, lng: 121.462 },
      { lat: 31.148, lng: 121.468 },
      { lat: 31.185, lng: 121.468 },
      { lat: 31.208, lng: 121.498 },
      { lat: 31.226, lng: 121.497 },
      { lat: 31.242, lng: 121.495 },
      { lat: 31.255, lng: 121.52 },
      { lat: 31.275, lng: 121.555 },
      { lat: 31.32, lng: 121.575 },
      { lat: 31.385, lng: 121.525 },
      { lat: 31.415, lng: 121.505 },
    ],
    // 苏州河
    [
      { lat: 31.222, lng: 121.35 },
      { lat: 31.235, lng: 121.4 },
      { lat: 31.243, lng: 121.44 },
      { lat: 31.244, lng: 121.468 },
      { lat: 31.244, lng: 121.493 },
    ],
  ],
  beijing: [
    // 永定河
    [
      { lat: 39.96, lng: 116.12 },
      { lat: 39.905, lng: 116.165 },
      { lat: 39.855, lng: 116.195 },
      { lat: 39.78, lng: 116.215 },
      { lat: 39.68, lng: 116.23 },
    ],
    // 昆玉河—护城河—通惠河水系轴线
    [
      { lat: 39.99, lng: 116.28 },
      { lat: 39.94, lng: 116.305 },
      { lat: 39.907, lng: 116.352 },
      { lat: 39.905, lng: 116.435 },
      { lat: 39.906, lng: 116.56 },
      { lat: 39.905, lng: 116.68 },
    ],
    // 温榆河—北运河
    [
      { lat: 40.06, lng: 116.58 },
      { lat: 39.995, lng: 116.62 },
      { lat: 39.94, lng: 116.665 },
      { lat: 39.88, lng: 116.71 },
    ],
  ],
};

function ccw(a: GeoPoint, b: GeoPoint, c: GeoPoint): number {
  return (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
}

function segmentsIntersect(
  a1: GeoPoint,
  a2: GeoPoint,
  b1: GeoPoint,
  b2: GeoPoint
): boolean {
  const minAx = Math.min(a1.lng, a2.lng);
  const maxAx = Math.max(a1.lng, a2.lng);
  const minAy = Math.min(a1.lat, a2.lat);
  const maxAy = Math.max(a1.lat, a2.lat);

  const minBx = Math.min(b1.lng, b2.lng);
  const maxBx = Math.max(b1.lng, b2.lng);
  const minBy = Math.min(b1.lat, b2.lat);
  const maxBy = Math.max(b1.lat, b2.lat);

  if (maxAx < minBx || maxBx < minAx || maxAy < minBy || maxBy < minAy) {
    return false;
  }

  const d1 = ccw(a1, a2, b1);
  const d2 = ccw(a1, a2, b2);
  const d3 = ccw(b1, b2, a1);
  const d4 = ccw(b1, b2, a2);

  return (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  );
}

export function detectWaterwayCrossing(
  from: GeoPoint,
  to: GeoPoint,
  cityPreset: CityPresetId
): boolean {
  const waterways = CITY_WATERWAYS[cityPreset] ?? [];
  for (const river of waterways) {
    for (let i = 0; i < river.length - 1; i += 1) {
      if (segmentsIntersect(from, to, river[i], river[i + 1])) {
        return true;
      }
    }
  }
  return false;
}

export interface SegmentBuildCostDetail {
  meters: number;
  baseYi: number;
  waterSurchargeYi: number;
  totalYi: number;
  unitRateYi: number;
  crossesWater: boolean;
  surchargeRate: number;
}

export function estimateSegmentConstructionCost(
  from: GeoPoint,
  to: GeoPoint,
  alignment: TrackAlignmentType,
  cityPreset: CityPresetId
): SegmentBuildCostDetail {
  const meters = haversineDistanceMeters(from, to);
  const { totalYi: baseYi, unitRateYi } = estimateSegmentCostYi(meters, alignment);
  const crossesWater = detectWaterwayCrossing(from, to, cityPreset);
  const surchargeRate = crossesWater ? WATER_SURCHARGE_RATE[alignment] : 0;
  const waterSurchargeYi = baseYi * surchargeRate;
  return {
    meters,
    baseYi,
    waterSurchargeYi,
    totalYi: baseYi + waterSurchargeYi,
    unitRateYi: unitRateYi * (1 + surchargeRate),
    crossesWater,
    surchargeRate,
  };
}

export function estimateStationConstructionCostYi(
  alignment: TrackAlignmentType,
  platformType: PlatformLayoutType
): number {
  const base = STATION_BASE_COST_YI[alignment];
  const mult = PLATFORM_COST_MULTIPLIER[platformType];
  return Number((base * mult).toFixed(2));
}

/**
 * 中国大陆地铁里程阶梯票价模型 (元/人次)
 */
export function tieredFareYuan(tripKm: number): number {
  if (tripKm <= 6) return 3;
  if (tripKm <= 12) return 4;
  if (tripKm <= 22) return 5;
  if (tripKm <= 32) return 6;
  return 7;
}

export interface DailyFinanceReport {
  dailyRidership: number;
  avgTripKm: number;
  avgFareYuan: number;
  /** 每日票务总收入 (万元/日) */
  dailyTicketRevenueWan: number;
  /** 每日轨道维护支出 (万元/日) */
  dailyTrackMaintWan: number;
  /** 每日车站运营支出 (万元/日) */
  dailyStationOpWan: number;
  /** 每日列车出车支出 (万元/日) */
  dailyTrainOpWan: number;
  /** 每日运营总支出 (万元/日) */
  dailyTotalExpenseWan: number;
  /** 每日运营净收支 (万元/日) */
  dailyNetWan: number;
  totalTrackKm: number;
  undergroundKm: number;
  elevatedKm: number;
  atGradeKm: number;
  totalActiveTrains: number;
}

/** 24小时加权平均客流倍率（用于按模拟分钟平滑累计票务收入，保证全天积分等于日票务总收入） */
const MEAN_24H_MULTIPLIER = (() => {
  let sum = 0;
  for (let m = 0; m < 1440; m += 1) {
    sum += getTimePeriodInfo(m).demandMultiplier;
  }
  return sum / 1440;
})();

export function computeDailyFinanceReport(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation
): DailyFinanceReport {
  let totalTrackKm = 0;
  let undergroundKm = 0;
  let elevatedKm = 0;
  let atGradeKm = 0;
  let dailyTrackMaintWan = 0;
  let totalPassengerKm = 0;
  let totalActiveTrains = 0;

  for (const line of lines) {
    const timing = computeLineOperationTiming(line, stations);
    if (timing) {
      totalActiveTrains += timing.fleetCount;
    }

    for (let i = 0; i < line.stationIds.length - 1; i += 1) {
      const fromId = line.stationIds[i];
      const toId = line.stationIds[i + 1];
      const stA = stations[fromId];
      const stB = stations[toId];
      if (!stA || !stB) continue;

      const km = haversineDistanceMeters(stA.position, stB.position) / 1000;
      const meta =
        line.segmentMeta[`${fromId}->${toId}`] ??
        line.segmentMeta[`${toId}->${fromId}`];
      const align = meta?.alignment ?? 'underground';

      totalTrackKm += km;
      if (align === 'underground') undergroundKm += km;
      else if (align === 'elevated') elevatedKm += km;
      else atGradeKm += km;

      dailyTrackMaintWan += km * TRACK_MAINT_WAN_PER_KM_DAY[align];

      const uKey = undirectedSegmentKey(line.id, fromId, toId);
      const segFlow = odEvaluation.segments[uKey]?.dailySectionFlow ?? 0;
      totalPassengerKm += segFlow * km;
    }
  }

  let dailyStationOpWan = 0;
  for (const st of Object.values(stations)) {
    const base = STATION_OP_WAN_PER_DAY[st.alignment];
    const mult = STATION_OP_PLATFORM_FACTOR[st.platformType];
    dailyStationOpWan += base * mult;
  }

  const dailyTrainOpWan = totalActiveTrains * TRAIN_DISPATCH_WAN_PER_DAY;
  const dailyRidership = odEvaluation.totalDailyRidership;
  const avgTripKm =
    dailyRidership > 0 ? totalPassengerKm / dailyRidership : 0;
  const avgFareYuan = dailyRidership > 0 ? tieredFareYuan(avgTripKm) : 0;
  const dailyTicketRevenueWan = (dailyRidership * avgFareYuan) / 10000;

  const dailyTotalExpenseWan =
    dailyTrackMaintWan + dailyStationOpWan + dailyTrainOpWan;
  const dailyNetWan = dailyTicketRevenueWan - dailyTotalExpenseWan;

  return {
    dailyRidership,
    avgTripKm,
    avgFareYuan,
    dailyTicketRevenueWan,
    dailyTrackMaintWan,
    dailyStationOpWan,
    dailyTrainOpWan,
    dailyTotalExpenseWan,
    dailyNetWan,
    totalTrackKm,
    undergroundKm,
    elevatedKm,
    atGradeKm,
    totalActiveTrains,
  };
}

/**
 * 计算单模拟分钟的实时净资金增量 (亿元)
 */
export function computeMinuteNetDeltaYi(
  report: DailyFinanceReport,
  simMinuteOfDay: number
): number {
  const period = getTimePeriodInfo(simMinuteOfDay);
  const minuteRevWan =
    (report.dailyTicketRevenueWan *
      (period.demandMultiplier / MEAN_24H_MULTIPLIER)) /
    1440;
  const minuteExpWan = report.dailyTotalExpenseWan / 1440;
  const netWan = minuteRevWan - minuteExpWan;
  return netWan / 10000; // 1 亿元 = 10000 万元
}
