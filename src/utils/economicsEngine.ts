import type {
  CityPresetId,
  DepotTier,
  DesignSpeedKmh,
  GeoPoint,
  LineRollingStockType,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  PlatformLayoutType,
  RealismConfig,
  SegmentFault,
  SubstationTier,
  TodLevel,
  TrackAlignmentType,
  TransferType,
} from '../types/metro';
import { CITY_PRESETS } from '../data/defaultBlueprint';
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
  PSD_DAILY_OP_WAN,
  PSD_UPGRADE_COST_YI,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
  SIGNALING_SPECS,
  SUBSTATION_SPECS,
  TRANSFER_TYPE_SPECS,
} from './lineStandards';
import { type NetworkOdEvaluation, undirectedSegmentKey } from './odFlowEngine';
import {
  computeLineSectionTimings,
  getTimePeriodInfo,
} from './trainSimulation';

export const INITIAL_BUSINESS_FUNDS_YI = 40.0;

/**
 * 營運現金流遊戲化結算倍率：
 * 讓即時資金變動在 1x–4x 遊玩節奏下清晰可見（同時保持票務收入與維護成本比例完全一致）。
 */
export const OPERATING_CASHFLOW_SCALE = 60;

/** 維運成本遊戲化平衡係數（避免初期固定開銷壓垮擴建動力） */
const OPERATING_UPKEEP_BALANCE = 0.55;

/** 票務＋商業／廣告收益成網門檻（超過 5 座營運站後顯著轉盈） */
const NETWORK_PROFIT_STATION_THRESHOLD = 5;

const STATION_BASE_COST_YI: Record<TrackAlignmentType, number> = {
  underground: 3.2,
  elevated: 1.4,
  'at-grade': 0.85,
};

const PLATFORM_COST_MULTIPLIER: Record<PlatformLayoutType, number> = {
  side: 1.0,
  island: 1.2,
  'double-island': 1.55,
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
  'double-island': 1.18,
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

export interface CoreDemolitionProfile {
  distFromCenterKm: number;
  stationRate: number;
  segmentRate: number;
  label: string;
}

export function estimateCoreDemolitionProfile(
  position: GeoPoint,
  cityPreset: CityPresetId,
  customCityCenter?: GeoPoint | null,
  todLevel?: TodLevel,
  alignment: TrackAlignmentType = 'underground'
): CoreDemolitionProfile {
  const center = customCityCenter ?? CITY_PRESETS[cityPreset].center;
  const distKm = haversineDistanceMeters(position, center) / 1000;
  const level = todLevel ?? 1;

  let stationRate = 0;
  let label = '外围待开发片区';

  if (distKm < 3.6 || level >= 4) {
    const todBoost = level >= 5 ? 0.22 : level >= 4 ? 0.14 : 0;
    const alignBase =
      alignment === 'underground' ? 0.48 : alignment === 'elevated' ? 0.36 : 0.28;
    stationRate = Number((alignBase + todBoost).toFixed(2));
    label = `核心商圈高拆迁 (+${Math.round(stationRate * 100)}%)`;
  } else if (distKm < 7.5 || level === 3) {
    const todBoost = level >= 3 ? 0.08 : 0;
    const alignBase =
      alignment === 'underground' ? 0.22 : alignment === 'elevated' ? 0.16 : 0.12;
    stationRate = Number((alignBase + todBoost).toFixed(2));
    label = `成熟建成区征地 (+${Math.round(stationRate * 100)}%)`;
  }

  const segmentScale =
    alignment === 'underground'
      ? 0.42
      : alignment === 'elevated'
      ? 0.54
      : 0.68;

  return {
    distFromCenterKm: Number(distKm.toFixed(1)),
    stationRate,
    segmentRate: Number((stationRate * segmentScale).toFixed(3)),
    label,
  };
}

export function validateSegmentAlignmentAtArea(
  fromPos: GeoPoint,
  toPos: GeoPoint,
  alignment: TrackAlignmentType,
  cityPreset: CityPresetId,
  options?: {
    customCityCenter?: GeoPoint | null;
    fromStation?: MetroStation | null;
    toStation?: MetroStation | null;
    waypoints?: GeoPoint[];
  }
): { ok: true } | { ok: false; reason: string } {
  if (alignment !== 'at-grade') return { ok: true };

  const center = options?.customCityCenter ?? CITY_PRESETS[cityPreset].center;
  const pts = sampleSegmentCurve(fromPos, toPos, options?.waypoints, 6);
  let minDistKm = Infinity;
  for (const pt of pts) {
    const dKm = haversineDistanceMeters(pt, center) / 1000;
    if (dKm < minDistKm) minDistKm = dKm;
  }

  const fromTod = options?.fromStation?.todState?.level ?? 1;
  const toTod = options?.toStation?.todState?.level ?? 1;

  if (minDistKm < 3.6 || fromTod >= 4 || toTod >= 4) {
    return {
      ok: false,
      reason:
        '地面线不可直接穿过城市核心商圈与主干道密集区，请改用「地下盾构」或「高架桥梁」',
    };
  }

  return { ok: true };
}

export interface SegmentBuildCostDetail {
  meters: number;
  baseYi: number;
  waterSurchargeYi: number;
  sharpBendSurchargeYi: number;
  demolitionSurchargeYi: number;
  totalYi: number;
  unitRateYi: number;
  crossesWater: boolean;
  surchargeRate: number;
  sharpBendSurchargeRate: number;
  demolitionRate: number;
  demolitionLabel: string;
  designSpeedKmh: DesignSpeedKmh;
  effectiveSpeedKmh: number;
  minRadiusMeters: number;
  requiredRadiusMeters: number;
  hasSharpBend: boolean;
  constructionDays: number;
  constructionDurationMinutes: number;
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
    customCityCenter?: GeoPoint | null;
    todLevel?: TodLevel;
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

  const midCurvePt = curvePts[Math.floor(curvePts.length / 2)] ?? {
    lat: (from.lat + to.lat) * 0.5,
    lng: (from.lng + to.lng) * 0.5,
  };
  const demoProfile = estimateCoreDemolitionProfile(
    midCurvePt,
    cityPreset,
    options?.customCityCenter,
    options?.todLevel,
    alignment
  );
  const demolitionSurchargeYi = baseYi * demoProfile.segmentRate;

  const heuristicWater = options?.customCityActive
    ? false
    : detectWaterwayCrossing(from, to, cityPreset, waypoints);
  const crossesWater = Boolean(options?.crossesWaterOverride || heuristicWater);
  const penaltyEnabled = options?.waterCrossingPenalty !== false;
  const surchargeRate =
    crossesWater && penaltyEnabled ? WATER_SURCHARGE_RATE[alignment] : 0;
  const waterSurchargeYi = baseYi * surchargeRate;
  const totalYi =
    baseYi + waterSurchargeYi + sharpBendSurchargeYi + demolitionSurchargeYi;

  const km = Math.max(0.15, meters / 1000);
  const waterCycleFactor = crossesWater ? 1.8 : 1.0;
  const bendCycleFactor = 1 + curveAnalysis.sharpBendSurchargeRate * 0.8;
  const speedCycleFactor = 0.85 + (speedMult - 1) * 0.55;
  const demolitionCycleFactor = 1 + demoProfile.segmentRate * 0.45;
  const constructionDays = Math.max(
    18,
    Math.round(
      km *
        CONSTRUCTION_DAYS_PER_KM[alignment] *
        waterCycleFactor *
        bendCycleFactor *
        speedCycleFactor *
        demolitionCycleFactor
    )
  );
  const constructionDurationMinutes = Math.max(
    40,
    Math.round(constructionDays * 1.35)
  );

  return {
    meters,
    baseYi,
    waterSurchargeYi,
    sharpBendSurchargeYi,
    demolitionSurchargeYi,
    totalYi,
    unitRateYi:
      unitRateYi *
      (1 +
        surchargeRate +
        curveAnalysis.sharpBendSurchargeRate +
        demoProfile.segmentRate),
    crossesWater,
    surchargeRate,
    sharpBendSurchargeRate: curveAnalysis.sharpBendSurchargeRate,
    demolitionRate: demoProfile.segmentRate,
    demolitionLabel: demoProfile.label,
    designSpeedKmh,
    effectiveSpeedKmh: curveAnalysis.effectiveSpeedKmh,
    minRadiusMeters: curveAnalysis.minRadiusMeters,
    requiredRadiusMeters: curveAnalysis.requiredRadiusMeters,
    hasSharpBend: curveAnalysis.hasSharpBend,
    constructionDays,
    constructionDurationMinutes,
  };
}

export function estimateSubstationConstructionCostYi(
  position: GeoPoint,
  cityCenter: GeoPoint,
  tier: SubstationTier
): {
  totalYi: number;
  landZoneLabel: string;
  distFromCenterKm: number;
} {
  const spec = SUBSTATION_SPECS[tier];
  const distKm = haversineDistanceMeters(position, cityCenter) / 1000;
  let landMultiplier = 1.0;
  let landZoneLabel = '常规城区用地';
  if (distKm < 4.0) {
    landMultiplier = 1.26;
    landZoneLabel = '核心区地下变电站 (+26%)';
  } else if (distKm > 10.5) {
    landMultiplier = 0.82;
    landZoneLabel = '外围低成本用地 (-18%)';
  }
  return {
    totalYi: Number((spec.baseCostYi * landMultiplier).toFixed(2)),
    landZoneLabel,
    distFromCenterKm: Number(distKm.toFixed(1)),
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

export interface StationBuildCostDetail {
  baseYi: number;
  demolitionSurchargeYi: number;
  transferOffsetYi: number;
  totalYi: number;
  demolitionRate: number;
  demolitionLabel: string;
}

export function estimateStationConstructionDetail(
  alignment: TrackAlignmentType,
  platformType: PlatformLayoutType,
  platformLengthCars: PlatformLengthCars = 6,
  formationPlatformLimit = true,
  transferType: TransferType = 'passage',
  areaContext?: {
    position: GeoPoint;
    cityPreset: CityPresetId;
    customCityCenter?: GeoPoint | null;
    todLevel?: TodLevel;
  }
): StationBuildCostDetail {
  const base = STATION_BASE_COST_YI[alignment];
  const mult = PLATFORM_COST_MULTIPLIER[platformType];
  const carFactor = getStationPlatformCostFactor(
    platformLengthCars,
    formationPlatformLimit
  );
  const baseYi = base * mult * carFactor;
  const transferOffsetYi = TRANSFER_TYPE_SPECS[transferType].costOffsetYi;
  const demo = areaContext
    ? estimateCoreDemolitionProfile(
        areaContext.position,
        areaContext.cityPreset,
        areaContext.customCityCenter,
        areaContext.todLevel,
        alignment
      )
    : {
        distFromCenterKm: 10,
        stationRate: 0,
        segmentRate: 0,
        label: '标准建站地块',
      };
  const demolitionSurchargeYi = baseYi * demo.stationRate;
  const totalYi = Number(
    Math.max(0.5, baseYi + demolitionSurchargeYi + transferOffsetYi).toFixed(2)
  );
  return {
    baseYi: Number(baseYi.toFixed(2)),
    demolitionSurchargeYi: Number(demolitionSurchargeYi.toFixed(2)),
    transferOffsetYi: Number(transferOffsetYi.toFixed(2)),
    totalYi,
    demolitionRate: demo.stationRate,
    demolitionLabel: demo.label,
  };
}

export function estimateStationConstructionCostYi(
  alignment: TrackAlignmentType,
  platformType: PlatformLayoutType,
  platformLengthCars: PlatformLengthCars = 6,
  formationPlatformLimit = true,
  transferType: TransferType = 'passage',
  areaContext?: {
    position: GeoPoint;
    cityPreset: CityPresetId;
    customCityCenter?: GeoPoint | null;
    todLevel?: TodLevel;
  }
): number {
  return estimateStationConstructionDetail(
    alignment,
    platformType,
    platformLengthCars,
    formationPlatformLimit,
    transferType,
    areaContext
  ).totalYi;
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
  /** 每日主变电所供电运维费 (万元/日) */
  dailySubstationOpWan: number;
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
  totalSubstationCount: number;
}

/** 24小时加权平均客流倍率（用于按模拟分钟平滑累计票务收入，保证全天积分等于日票务总收入） */
const MEAN_24H_TIDE_MULTIPLIER = (() => {
  let sum = 0;
  for (let m = 0; m < 1440; m += 1) {
    sum += getTimePeriodInfo(m, true).demandMultiplier;
  }
  return sum / 1440;
})();

const MEAN_24H_FLAT_MULTIPLIER = (() => {
  let sum = 0;
  for (let m = 0; m < 1440; m += 1) {
    sum += getTimePeriodInfo(m, false).demandMultiplier;
  }
  return sum / 1440;
})();

export function estimateNetworkNightMaintenanceCostYi(
  totalTrackKm: number,
  avgWear: number
): number {
  const base = 0.04 + totalTrackKm * 0.003 + (avgWear / 100) * Math.max(1, totalTrackKm) * 0.004;
  return Number(Math.max(0.05, Math.min(0.65, base)).toFixed(2));
}

export function computeDailyFinanceReport(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  realism?: Partial<RealismConfig>,
  depots?: Record<string, MetroDepot>,
  activeFaults?: SegmentFault[],
  substations?: Record<string, MetroSubstation>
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
    const signalingSystem = resolveLineSignaling(line);
    const driverCostFactor = SIGNALING_SPECS[signalingSystem].driverCostMultiplier;
    const peakTimings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots,
      '早高峰',
      activeFaults
    );
    const offPeakTimings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots,
      '平峰',
      activeFaults
    );

    let peakLineWeighted = 0;
    for (const timing of peakTimings) {
      totalActiveTrains += timing.fleetCount;
      const runIds = opRuns[timing.sectionRunIndex] ?? [];
      const formation = resolveEffectiveRunFormation(
        line,
        runIds,
        stations,
        formationLimitEnabled
      );
      peakLineWeighted +=
        timing.fleetCount *
        formation.effectiveSpec.trainOpCostFactor *
        stockOpFactor *
        driverCostFactor;
    }

    let offPeakLineWeighted = 0;
    for (const timing of offPeakTimings) {
      const runIds = opRuns[timing.sectionRunIndex] ?? [];
      const formation = resolveEffectiveRunFormation(
        line,
        runIds,
        stations,
        formationLimitEnabled
      );
      offPeakLineWeighted +=
        timing.fleetCount *
        formation.effectiveSpec.trainOpCostFactor *
        stockOpFactor *
        driverCostFactor;
    }

    // 每日營運 18 小時中，早晚高峰合計 4 小時、平峰/低谷合計 14 小時
    totalWeightedTrains +=
      (4 / 18) * peakLineWeighted + (14 / 18) * offPeakLineWeighted;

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
        const curveInfo = analyzeSegmentCurveGeometry(
          stA.position,
          stB.position,
          meta.waypoints,
          meta.designSpeedKmh ?? 80
        );
        const sharpBendMaintFactor = curveInfo.hasSharpBend
          ? 1 + curveInfo.sharpBendSurchargeRate * 1.4
          : 1.0;

        dailyTrackMaintWan +=
          km *
          TRACK_MAINT_WAN_PER_KM_DAY[align] *
          segSpeedFactor *
          sharpBendMaintFactor;

        const uKey = undirectedSegmentKey(line.id, fromId, toId);
        const segFlow = odEvaluation.segments[uKey]?.dailySectionFlow ?? 0;
        totalPassengerKm += segFlow * km;
      }
    }
  }

  let dailyStationOpWan = 0;
  for (const st of Object.values(stations)) {
    if (!operationalStationIds.has(st.id)) continue;
    if (
      typeof st.interiorMetrics?.estimatedDailyMaintWan === 'number' &&
      st.interiorMetrics.estimatedDailyMaintWan > 0
    ) {
      dailyStationOpWan += st.interiorMetrics.estimatedDailyMaintWan;
      continue;
    }
    const base = STATION_OP_WAN_PER_DAY[st.alignment];
    const mult = STATION_OP_PLATFORM_FACTOR[st.platformType];
    const carFactor = getStationPlatformCostFactor(
      getStationPlatformLengthCars(st),
      formationLimitEnabled
    );
    const psdOp = st.hasPlatformScreenDoors ? PSD_DAILY_OP_WAN : 0;
    dailyStationOpWan += base * mult * carFactor + psdOp;
  }

  let dailyDepotOpWan = 0;
  const depotList = depots ? Object.values(depots) : [];
  for (const depot of depotList) {
    dailyDepotOpWan += DEPOT_SPECS[depot.tier].dailyOpWan;
  }

  let dailySubstationOpWan = 0;
  const substationList = substations ? Object.values(substations) : [];
  for (const sub of substationList) {
    dailySubstationOpWan += SUBSTATION_SPECS[sub.tier].dailyOpWan;
  }

  const opStationCount = operationalStationIds.size;
  const isProfitableNetwork = opStationCount > NETWORK_PROFIT_STATION_THRESHOLD;

  const upkeepFactor = OPERATING_CASHFLOW_SCALE * OPERATING_UPKEEP_BALANCE;
  const dailyTrainOpWan =
    totalWeightedTrains * TRAIN_DISPATCH_WAN_PER_DAY * upkeepFactor;
  const scaledTrackMaintWan = dailyTrackMaintWan * upkeepFactor;
  const scaledStationOpWan = dailyStationOpWan * upkeepFactor;
  const scaledDepotOpWan = dailyDepotOpWan * upkeepFactor;
  const scaledSubstationOpWan = dailySubstationOpWan * upkeepFactor;

  const dailyTotalExpenseWan =
    scaledTrackMaintWan +
    scaledStationOpWan +
    dailyTrainOpWan +
    scaledDepotOpWan +
    scaledSubstationOpWan;

  const dailyRidership = odEvaluation.totalDailyRidership;
  const avgTripKm =
    dailyRidership > 0 ? totalPassengerKm / dailyRidership : 0;
  const avgFareYuan = dailyRidership > 0 ? tieredFareYuan(avgTripKm) : 0;

  // 超過 5 座營運車站後啟用「成網商業／廣告與 TOD 效益」，並保證至少達到 1.18x 營運損益平衡
  const revenueBalanceMult = isProfitableNetwork
    ? 2.85 + Math.min(0.85, (opStationCount - 6) * 0.1)
    : 1.6;
  const rawRevenueWan =
    ((dailyRidership * avgFareYuan) / 10000) *
    OPERATING_CASHFLOW_SCALE *
    revenueBalanceMult;
  const networkSubsidyFloorWan =
    isProfitableNetwork && dailyTotalExpenseWan > 0
      ? dailyTotalExpenseWan * 1.18
      : 0;
  const dailyTicketRevenueWan = Math.max(rawRevenueWan, networkSubsidyFloorWan);

  const dailyNetWan = dailyTicketRevenueWan - dailyTotalExpenseWan;

  return {
    dailyRidership,
    avgTripKm,
    avgFareYuan,
    dailyTicketRevenueWan,
    dailyTrackMaintWan: scaledTrackMaintWan,
    dailyStationOpWan: scaledStationOpWan,
    dailyTrainOpWan,
    dailyDepotOpWan: scaledDepotOpWan,
    dailySubstationOpWan: scaledSubstationOpWan,
    dailyTotalExpenseWan,
    dailyNetWan,
    totalTrackKm,
    undergroundKm,
    elevatedKm,
    atGradeKm,
    totalActiveTrains,
    totalDepotCount: depotList.length,
    totalSubstationCount: substationList.length,
  };
}

export interface LiveCashflowWaveInfo {
  /** 當前營運現金流波段標籤（如：早高峰湧入、離峰回落、大型活動日、夜間檢修） */
  tag: string;
  /** 當下收入動態倍率（含時段潮汐、日別景氣／天氣與列車到站波浪） */
  revenueMultiplier: number;
  /** 當下支出動態倍率（尖峰牽引功耗微升） */
  expenseMultiplier: number;
  /** 是否為明顯獲利波峰 / 回落 / 虧損 */
  mood: 'surge' | 'steady' | 'dip';
}

function deterministicDayWave01(simDay: number): number {
  const n = Math.sin(simDay * 12.9898 + 4.1414) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * 計算當下（特定模擬日＋時刻）的動態現金流起伏係數：
 * 1. 放大早／晚高峰與離峰／深夜落差，讓資金曲線有真實漲跌節奏；
 * 2. 疊加「列車批次到站進閘」微幅正弦脈動（避免單一小時內數值死板平直）；
 * 3. 加入週末、雨天淡日與大型活動爆量日的跨日波動（長期平均仍接近 1.0x）。
 */
export function getLiveCashflowWaveInfo(
  simDay: number,
  simMinuteOfDay: number,
  peakTideFlow = true
): LiveCashflowWaveInfo {
  const day = Math.max(1, Math.floor(simDay));
  const min = ((simMinuteOfDay % 1440) + 1440) % 1440;
  const period = getTimePeriodInfo(min, peakTideFlow);

  if (period.isMaintenanceWindow) {
    return {
      tag: '夜間檢修',
      revenueMultiplier: 0,
      expenseMultiplier: 0.72,
      mood: 'dip',
    };
  }

  const meanMult = peakTideFlow
    ? MEAN_24H_TIDE_MULTIPLIER
    : MEAN_24H_FLAT_MULTIPLIER;
  const baseRatio = period.demandMultiplier / Math.max(0.01, meanMult);
  // 放大尖離峰潮汐曲線，讓高峰賺錢明顯加速、離峰自然回落
  const tideFactor = Math.pow(Math.max(0.18, baseRatio), peakTideFlow ? 1.42 : 1.08);

  // 列車批次到站／出閘人潮的平滑微幅脈動（±28% 以內）
  const pulse =
    1 +
    0.19 * Math.sin(min * 0.165 + day * 1.7) +
    0.11 * Math.sin(min * 0.052 + day * 3.1 + 1.2);

  // 跨日節奏：工作日、週末與隨機天氣／活動日起伏（0.60x ~ 1.48x，長期均質 ≈ 1.02x）
  const weekday = (day - 1) % 7; // 0-4 平日, 5-6 週末
  const isWeekend = weekday >= 5;
  const rng = deterministicDayWave01(day);

  let dayFactor = 1.0;
  let dayTag = '';
  if (rng > 0.82) {
    dayFactor = 1.42;
    dayTag = '活動爆量';
  } else if (rng < 0.18) {
    dayFactor = 0.62;
    dayTag = '雨天淡日';
  } else if (isWeekend) {
    dayFactor = 0.92 + (rng - 0.5) * 0.28;
    dayTag = '週末客流';
  } else {
    dayFactor = 0.96 + (rng - 0.5) * 0.3;
  }

  const revenueMultiplier = Math.max(0.16, tideFactor * pulse * dayFactor);
  const expenseMultiplier =
    0.86 + Math.min(0.42, Math.max(0, baseRatio - 0.7) * 0.32);

  const mood: LiveCashflowWaveInfo['mood'] =
    revenueMultiplier >= 1.35 ? 'surge' : revenueMultiplier <= 0.72 ? 'dip' : 'steady';

  const periodTag = period.periodLabel;
  const tag = dayTag ? `${periodTag} · ${dayTag}` : periodTag;

  return {
    tag,
    revenueMultiplier,
    expenseMultiplier,
    mood,
  };
}

/**
 * 計算當下瞬時淨現金流（換算為「萬元／日」等效速率，供 HUD 即時跳色與顯示）
 */
export function computeInstantNetRateWanPerDay(
  report: DailyFinanceReport,
  simMinuteOfDay: number,
  peakTideFlow = true,
  simDay = 1
): { netWanPerDay: number; wave: LiveCashflowWaveInfo } {
  const wave = getLiveCashflowWaveInfo(simDay, simMinuteOfDay, peakTideFlow);
  if (wave.revenueMultiplier === 0) {
    const nightExpPerDay =
      report.dailyTrackMaintWan +
      report.dailyDepotOpWan +
      report.dailyStationOpWan * 0.35;
    return { netWanPerDay: -nightExpPerDay, wave };
  }
  const revPerDay = report.dailyTicketRevenueWan * wave.revenueMultiplier;
  const expPerDay = report.dailyTotalExpenseWan * wave.expenseMultiplier;
  return { netWanPerDay: revPerDay - expPerDay, wave };
}

/**
 * 计算单模拟分钟的实时净资金增量 (亿元)
 * - 夜間停運檢修窗口（23:30–05:30）無票務進帳與列車牽引功耗，僅保留基礎設施待機維護費
 * - 日間疊加尖離峰潮汐放大、跨日活動/雨天波動與批次進閘脈動，讓資金曲線呈現真實起伏
 */
export function computeMinuteNetDeltaYi(
  report: DailyFinanceReport,
  simMinuteOfDay: number,
  peakTideFlow = true,
  simDay = 1
): number {
  const { netWanPerDay } = computeInstantNetRateWanPerDay(
    report,
    simMinuteOfDay,
    peakTideFlow,
    simDay
  );
  return netWanPerDay / 1440 / 10000; // 1 亿元 = 10000 万元
}
