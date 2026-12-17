import type {
  CityPresetId,
  DepotTier,
  DesignSpeedKmh,
  GeoPoint,
  LineRollingStockType,
  MetroDepot,
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  RealismConfig,
  TrackAlignmentType,
  TransferType,
} from '../types/metro';
import {
  getStationPlatformCostFactor,
  getStationPlatformLengthCars,
  type PlatformLengthCars,
  resolveEffectiveRunFormation,
} from './formationSpecs';
import {
  analyzeSegmentCurveGeometry,
  estimateSegmentCostYi,
  haversineDistanceMeters,
  polylineLengthMeters,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  getLineSections,
  isSegmentOperational,
  resolveLineSegmentMeta,
} from './lineSections';
import {
  DEPOT_SPECS,
  getRollingStockSpec,
  getSpeedCostMultiplier,
  normalizeDesignSpeed,
  resolveLineSpeedAndStock,
  TRANSFER_TYPE_SPECS,
} from './lineStandards';
import { type NetworkOdEvaluation, undirectedSegmentKey } from './odFlowEngine';
import {
  computeLineSectionTimings,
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
  underground: 1.2, // 穿江盾构/沉管隧道造价加成 +120% (2.2x)
  elevated: 0.65, // 跨河公铁大桥造价加成 +65% (1.65x)
  'at-grade': 0.35, // 跨水系堤坝桥涵加成 +35%
};

/** 基准建设工期（天 / 公里） */
const CONSTRUCTION_DAYS_PER_KM: Record<TrackAlignmentType, number> = {
  underground: 92,
  elevated: 48,
  'at-grade': 28,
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
  guangzhou: [
    // 珠江前航道
    [
      { lat: 23.128, lng: 113.19 },
      { lat: 23.112, lng: 113.245 },
      { lat: 23.112, lng: 113.285 },
      { lat: 23.115, lng: 113.32 },
      { lat: 23.105, lng: 113.365 },
      { lat: 23.092, lng: 113.43 },
    ],
    // 珠江后航道
    [
      { lat: 23.095, lng: 113.23 },
      { lat: 23.072, lng: 113.265 },
      { lat: 23.058, lng: 113.315 },
      { lat: 23.068, lng: 113.37 },
    ],
  ],
  shenzhen: [
    // 深圳河—深圳湾边界水系
    [
      { lat: 22.548, lng: 114.15 },
      { lat: 22.531, lng: 114.11 },
      { lat: 22.515, lng: 114.065 },
      { lat: 22.505, lng: 114.01 },
      { lat: 22.495, lng: 113.945 },
    ],
    // 茅洲河—前海湾水系
    [
      { lat: 22.79, lng: 113.86 },
      { lat: 22.74, lng: 113.81 },
      { lat: 22.53, lng: 113.885 },
    ],
  ],
  chengdu: [
    // 锦江（府河—南河）
    [
      { lat: 30.71, lng: 104.01 },
      { lat: 30.678, lng: 104.055 },
      { lat: 30.654, lng: 104.088 },
      { lat: 30.625, lng: 104.09 },
      { lat: 30.57, lng: 104.075 },
      { lat: 30.5, lng: 104.06 },
    ],
    // 沙河
    [
      { lat: 30.705, lng: 104.09 },
      { lat: 30.668, lng: 104.122 },
      { lat: 30.625, lng: 104.115 },
    ],
  ],
  chongqing: [
    // 长江重庆段
    [
      { lat: 29.42, lng: 106.47 },
      { lat: 29.495, lng: 106.515 },
      { lat: 29.546, lng: 106.556 },
      { lat: 29.566, lng: 106.59 },
      { lat: 29.602, lng: 106.64 },
      { lat: 29.64, lng: 106.71 },
    ],
    // 嘉陵江重庆段
    [
      { lat: 29.68, lng: 106.42 },
      { lat: 29.605, lng: 106.465 },
      { lat: 29.566, lng: 106.515 },
      { lat: 29.568, lng: 106.565 },
      { lat: 29.566, lng: 106.59 },
    ],
  ],
  hangzhou: [
    // 钱塘江
    [
      { lat: 30.15, lng: 120.08 },
      { lat: 30.195, lng: 120.145 },
      { lat: 30.228, lng: 120.195 },
      { lat: 30.258, lng: 120.245 },
      { lat: 30.295, lng: 120.305 },
      { lat: 30.33, lng: 120.38 },
    ],
    // 京杭大运河杭州段
    [
      { lat: 30.38, lng: 120.13 },
      { lat: 30.32, lng: 120.145 },
      { lat: 30.28, lng: 120.17 },
      { lat: 30.268, lng: 120.21 },
    ],
  ],
  wuhan: [
    // 长江武汉段
    [
      { lat: 30.46, lng: 114.21 },
      { lat: 30.525, lng: 114.265 },
      { lat: 30.562, lng: 114.296 },
      { lat: 30.596, lng: 114.325 },
      { lat: 30.642, lng: 114.375 },
      { lat: 30.68, lng: 114.44 },
    ],
    // 汉江武汉段
    [
      { lat: 30.605, lng: 114.12 },
      { lat: 30.585, lng: 114.21 },
      { lat: 30.57, lng: 114.265 },
      { lat: 30.562, lng: 114.296 },
    ],
  ],
  nanjing: [
    // 长江南京段
    [
      { lat: 31.95, lng: 118.61 },
      { lat: 32.025, lng: 118.675 },
      { lat: 32.072, lng: 118.715 },
      { lat: 32.115, lng: 118.765 },
      { lat: 32.155, lng: 118.845 },
      { lat: 32.175, lng: 118.95 },
    ],
    // 秦淮河—外秦淮河水系
    [
      { lat: 32.068, lng: 118.732 },
      { lat: 32.045, lng: 118.748 },
      { lat: 32.02, lng: 118.762 },
      { lat: 32.008, lng: 118.795 },
      { lat: 31.98, lng: 118.82 },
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
  cityPreset: CityPresetId,
  waypoints?: GeoPoint[]
): boolean {
  const waterways = CITY_WATERWAYS[cityPreset] ?? [];
  const curvePts = sampleSegmentCurve(from, to, waypoints);
  for (const river of waterways) {
    for (let j = 0; j < curvePts.length - 1; j += 1) {
      for (let i = 0; i < river.length - 1; i += 1) {
        if (
          segmentsIntersect(
            curvePts[j],
            curvePts[j + 1],
            river[i],
            river[i + 1]
          )
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface SegmentBuildCostDetail {
  meters: number;
  baseYi: number;
  waterSurchargeYi: number;
  sharpBendSurchargeYi: number;
  totalYi: number;
  unitRateYi: number;
  crossesWater: boolean;
  surchargeRate: number;
  sharpBendSurchargeRate: number;
  designSpeedKmh: DesignSpeedKmh;
  effectiveSpeedKmh: number;
  minRadiusMeters: number;
  requiredRadiusMeters: number;
  hasSharpBend: boolean;
  constructionDays: number;
}

export function estimateSegmentConstructionCost(
  from: GeoPoint,
  to: GeoPoint,
  alignment: TrackAlignmentType,
  cityPreset: CityPresetId,
  waypoints?: GeoPoint[],
  options?: {
    waterCrossingPenalty?: boolean;
    customCityActive?: boolean;
    designSpeedKmh?: number;
    rollingStockType?: LineRollingStockType;
    crossesWaterOverride?: boolean;
  }
): SegmentBuildCostDetail {
  const curvePts = sampleSegmentCurve(from, to, waypoints);
  const meters =
    curvePts.length > 2
      ? polylineLengthMeters(curvePts)
      : haversineDistanceMeters(from, to);

  const designSpeedKmh = normalizeDesignSpeed(options?.designSpeedKmh ?? 80);
  const speedMult = getSpeedCostMultiplier(designSpeedKmh);
  const stockSpec = getRollingStockSpec(options?.rollingStockType);

  const { totalYi: rawBaseYi, unitRateYi: rawUnitRateYi } = estimateSegmentCostYi(
    meters,
    alignment
  );
  const baseYi = rawBaseYi * speedMult * stockSpec.costMultiplier;
  const unitRateYi = rawUnitRateYi * speedMult * stockSpec.costMultiplier;

  const curveAnalysis = analyzeSegmentCurveGeometry(
    from,
    to,
    waypoints,
    designSpeedKmh
  );
  const sharpBendSurchargeYi = baseYi * curveAnalysis.sharpBendSurchargeRate;

  const heuristicWater = options?.customCityActive
    ? false
    : detectWaterwayCrossing(from, to, cityPreset, waypoints);
  const crossesWater = Boolean(options?.crossesWaterOverride || heuristicWater);
  const penaltyEnabled = options?.waterCrossingPenalty !== false;
  const surchargeRate =
    crossesWater && penaltyEnabled ? WATER_SURCHARGE_RATE[alignment] : 0;
  const waterSurchargeYi = baseYi * surchargeRate;
  const totalYi = baseYi + waterSurchargeYi + sharpBendSurchargeYi;

  const km = Math.max(0.15, meters / 1000);
  const waterCycleFactor = crossesWater ? 1.8 : 1.0;
  const bendCycleFactor = 1 + curveAnalysis.sharpBendSurchargeRate * 0.8;
  const speedCycleFactor = 0.85 + (speedMult - 1) * 0.55;
  const constructionDays = Math.max(
    18,
    Math.round(
      km *
        CONSTRUCTION_DAYS_PER_KM[alignment] *
        waterCycleFactor *
        bendCycleFactor *
        speedCycleFactor
    )
  );

  return {
    meters,
    baseYi,
    waterSurchargeYi,
    sharpBendSurchargeYi,
    totalYi,
    unitRateYi:
      unitRateYi * (1 + surchargeRate + curveAnalysis.sharpBendSurchargeRate),
    crossesWater,
    surchargeRate,
    sharpBendSurchargeRate: curveAnalysis.sharpBendSurchargeRate,
    designSpeedKmh,
    effectiveSpeedKmh: curveAnalysis.effectiveSpeedKmh,
    minRadiusMeters: curveAnalysis.minRadiusMeters,
    requiredRadiusMeters: curveAnalysis.requiredRadiusMeters,
    hasSharpBend: curveAnalysis.hasSharpBend,
    constructionDays,
  };
}

export function estimateDepotConstructionCostYi(
  position: GeoPoint,
  cityCenter: GeoPoint,
  tier: DepotTier,
  crossesWater = false
): {
  totalYi: number;
  landZoneLabel: string;
  landMultiplier: number;
  distFromCenterKm: number;
} {
  const spec = DEPOT_SPECS[tier];
  const distKm = haversineDistanceMeters(position, cityCenter) / 1000;
  let landMultiplier = 1.0;
  let landZoneLabel = '近郊中环地价';
  if (distKm < 4.2) {
    landMultiplier = 1.48;
    landZoneLabel = '核心区高地价 (+48%)';
  } else if (distKm > 10.5) {
    landMultiplier = 0.58;
    landZoneLabel = '远郊低地价 (-42%)';
  }
  const waterFactor = crossesWater ? 1.15 : 1.0;
  return {
    totalYi: Number((spec.baseCostYi * landMultiplier * waterFactor).toFixed(2)),
    landZoneLabel,
    landMultiplier,
    distFromCenterKm: Number(distKm.toFixed(1)),
  };
}

export function estimateDepotLeadTrackCost(
  depotPos: GeoPoint,
  stationPos: GeoPoint,
  cityPreset: CityPresetId,
  waypoints?: GeoPoint[],
  options?: {
    waterCrossingPenalty?: boolean;
    customCityActive?: boolean;
    crossesWaterOverride?: boolean;
  }
): SegmentBuildCostDetail {
  const detail = estimateSegmentConstructionCost(
    depotPos,
    stationPos,
    'at-grade',
    cityPreset,
    waypoints,
    {
      ...options,
      designSpeedKmh: 80,
      rollingStockType: 'B',
    }
  );
  // 出入段联络线多为单线或浅埋出入段，造价按正线 65% 计
  const factor = 0.65;
  return {
    ...detail,
    baseYi: detail.baseYi * factor,
    waterSurchargeYi: detail.waterSurchargeYi * factor,
    sharpBendSurchargeYi: detail.sharpBendSurchargeYi * factor,
    totalYi: detail.totalYi * factor,
    unitRateYi: detail.unitRateYi * factor,
  };
}

export function estimateStationConstructionCostYi(
  alignment: TrackAlignmentType,
  platformType: PlatformLayoutType,
  platformLengthCars: PlatformLengthCars = 6,
  formationPlatformLimit = true,
  transferType: TransferType = 'passage'
): number {
  const base = STATION_BASE_COST_YI[alignment];
  const mult = PLATFORM_COST_MULTIPLIER[platformType];
  const carFactor = getStationPlatformCostFactor(
    platformLengthCars,
    formationPlatformLimit
  );
  const transferOffset = TRANSFER_TYPE_SPECS[transferType].costOffsetYi;
  return Number(Math.max(0.5, base * mult * carFactor + transferOffset).toFixed(2));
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
  /** 每日车辆段/停车场夜间收车整备维护费 (万元/日) */
  dailyDepotOpWan: number;
  /** 每日运营总支出 (万元/日) */
  dailyTotalExpenseWan: number;
  /** 每日运营净收支 (万元/日) */
  dailyNetWan: number;
  totalTrackKm: number;
  undergroundKm: number;
  elevatedKm: number;
  atGradeKm: number;
  totalActiveTrains: number;
  totalDepotCount: number;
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
  odEvaluation: NetworkOdEvaluation,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>
): DailyFinanceReport {
  let totalTrackKm = 0;
  let undergroundKm = 0;
  let elevatedKm = 0;
  let atGradeKm = 0;
  let dailyTrackMaintWan = 0;
  let totalPassengerKm = 0;
  let totalActiveTrains = 0;
  let totalWeightedTrains = 0;

  const formationLimitEnabled = realism?.formationPlatformLimit !== false;
  const operationalStationIds = new Set<string>();

  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    const { rollingStockType } = resolveLineSpeedAndStock(line);
    const stockOpFactor = getRollingStockSpec(rollingStockType).dailyOpMultiplier;
    const sectionTimings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots
    );
    for (const timing of sectionTimings) {
      totalActiveTrains += timing.fleetCount;
      const runIds = opRuns[timing.sectionRunIndex] ?? [];
      const formation = resolveEffectiveRunFormation(
        line,
        runIds,
        stations,
        formationLimitEnabled
      );
      totalWeightedTrains +=
        timing.fleetCount *
        formation.effectiveSpec.trainOpCostFactor *
        stockOpFactor;
    }

    for (const runIds of opRuns) {
      for (const sid of runIds) {
        operationalStationIds.add(sid);
      }
    }

    for (const sec of getLineSections(line)) {
      for (let i = 0; i < sec.length - 1; i += 1) {
        const fromId = sec[i];
        const toId = sec[i + 1];
        const stA = stations[fromId];
        const stB = stations[toId];
        if (!stA || !stB) continue;

        const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
        // 在建/预留区间不产生日常维护支出
        if (!isSegmentOperational(meta)) continue;

        const km =
          polylineLengthMeters(
            sampleSegmentCurve(stA.position, stB.position, meta.waypoints)
          ) / 1000;
        const align = meta.alignment ?? 'underground';

        totalTrackKm += km;
        if (align === 'underground') undergroundKm += km;
        else if (align === 'elevated') elevatedKm += km;
        else atGradeKm += km;

        const segSpeedFactor =
          meta.designSpeedKmh >= 160
            ? 1.28
            : meta.designSpeedKmh >= 120
            ? 1.15
            : meta.designSpeedKmh >= 100
            ? 1.07
            : 1.0;

        dailyTrackMaintWan += km * TRACK_MAINT_WAN_PER_KM_DAY[align] * segSpeedFactor;

        const uKey = undirectedSegmentKey(line.id, fromId, toId);
        const segFlow = odEvaluation.segments[uKey]?.dailySectionFlow ?? 0;
        totalPassengerKm += segFlow * km;
      }
    }
  }

  let dailyStationOpWan = 0;
  for (const st of Object.values(stations)) {
    if (!operationalStationIds.has(st.id)) continue;
    const base = STATION_OP_WAN_PER_DAY[st.alignment];
    const mult = STATION_OP_PLATFORM_FACTOR[st.platformType];
    const carFactor = getStationPlatformCostFactor(
      getStationPlatformLengthCars(st),
      formationLimitEnabled
    );
    dailyStationOpWan += base * mult * carFactor;
  }

  let dailyDepotOpWan = 0;
  const depotList = depots ? Object.values(depots) : [];
  for (const depot of depotList) {
    dailyDepotOpWan += DEPOT_SPECS[depot.tier].dailyOpWan;
  }

  const dailyTrainOpWan = totalWeightedTrains * TRAIN_DISPATCH_WAN_PER_DAY;
  const dailyRidership = odEvaluation.totalDailyRidership;
  const avgTripKm =
    dailyRidership > 0 ? totalPassengerKm / dailyRidership : 0;
  const avgFareYuan = dailyRidership > 0 ? tieredFareYuan(avgTripKm) : 0;
  const dailyTicketRevenueWan = (dailyRidership * avgFareYuan) / 10000;

  const dailyTotalExpenseWan =
    dailyTrackMaintWan + dailyStationOpWan + dailyTrainOpWan + dailyDepotOpWan;
  const dailyNetWan = dailyTicketRevenueWan - dailyTotalExpenseWan;

  return {
    dailyRidership,
    avgTripKm,
    avgFareYuan,
    dailyTicketRevenueWan,
    dailyTrackMaintWan,
    dailyStationOpWan,
    dailyTrainOpWan,
    dailyDepotOpWan,
    dailyTotalExpenseWan,
    dailyNetWan,
    totalTrackKm,
    undergroundKm,
    elevatedKm,
    atGradeKm,
    totalActiveTrains,
    totalDepotCount: depotList.length,
  };
}

/**
 * 计算单模拟分钟的实时净资金增量 (亿元)
 */
export function computeMinuteNetDeltaYi(
  report: DailyFinanceReport,
  simMinuteOfDay: number,
  peakTideFlow = true
): number {
  const period = getTimePeriodInfo(simMinuteOfDay, peakTideFlow);
  const minuteRevWan = peakTideFlow
    ? (report.dailyTicketRevenueWan *
        (period.demandMultiplier / MEAN_24H_MULTIPLIER)) /
      1440
    : report.dailyTicketRevenueWan / 1440;
  const minuteExpWan = report.dailyTotalExpenseWan / 1440;
  const netWan = minuteRevWan - minuteExpWan;
  return netWan / 10000; // 1 亿元 = 10000 万元
}
