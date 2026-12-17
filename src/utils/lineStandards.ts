import type {
  DepotTier,
  DesignSpeedKmh,
  LineRollingStockType,
  MetroDepot,
  MetroLine,
  MetroStation,
  ThroughServicePair,
  TrackAlignmentType,
  TransferType,
  TurnbackTrackType,
} from '../types/metro';

export const LINE_SPEED_OPTIONS: DesignSpeedKmh[] = [80, 100, 120, 160];

export interface LineStandardPreset {
  id: string;
  label: string;
  shortLabel: string;
  rollingStockType: LineRollingStockType;
  speedKmh: DesignSpeedKmh;
  summary: string;
}

export const LINE_STANDARD_PRESETS: LineStandardPreset[] = [
  {
    id: 'B-80',
    label: '市区普线 · B型车 80 km/h',
    shortLabel: 'B型 80',
    rollingStockType: 'B',
    speedKmh: 80,
    summary: '转弯灵活（≥300m），造价最低，适合老城街巷加密',
  },
  {
    id: 'A-80',
    label: '市区骨干 · A型车 80 km/h',
    shortLabel: 'A型 80',
    rollingStockType: 'A',
    speedKmh: 80,
    summary: '宽体大运量（+12%），适合高负荷市区主干廊道',
  },
  {
    id: 'A-100',
    label: '都市快线 · A型车 100 km/h',
    shortLabel: 'A型 100',
    rollingStockType: 'A',
    speedKmh: 100,
    summary: '兼顾穿城速度与半径（≥500m），适合跨区骨干',
  },
  {
    id: 'A-120',
    label: '市域快线 · A型车 120 km/h',
    shortLabel: 'A型 120',
    rollingStockType: 'A',
    speedKmh: 120,
    summary: '高速贯通新城与核心区（≥750m），显著缩短长途耗时',
  },
  {
    id: 'D-160',
    label: '市域快轨 · D型车 160 km/h',
    shortLabel: 'D型 160',
    rollingStockType: 'D',
    speedKmh: 160,
    summary: '高运力快轨（+18%），半径≥1300m，远郊长距离强吸客',
  },
];

export const ROLLING_STOCK_SPECS: Record<
  LineRollingStockType,
  {
    label: string;
    capacityMultiplier: number;
    costMultiplier: number;
    dailyOpMultiplier: number;
  }
> = {
  B: {
    label: 'B型车',
    capacityMultiplier: 1.0,
    costMultiplier: 1.0,
    dailyOpMultiplier: 1.0,
  },
  A: {
    label: 'A型车',
    capacityMultiplier: 1.12,
    costMultiplier: 1.08,
    dailyOpMultiplier: 1.1,
  },
  D: {
    label: '市域D型',
    capacityMultiplier: 1.18,
    costMultiplier: 1.18,
    dailyOpMultiplier: 1.24,
  },
};

export const SPEED_STANDARDS: Record<
  DesignSpeedKmh,
  {
    label: string;
    minRadiusMeters: number;
    costMultiplier: number;
    dailyTrackOpMultiplier: number;
    longDistanceAttractionBoost: number;
  }
> = {
  80: {
    label: '80 km/h',
    minRadiusMeters: 300,
    costMultiplier: 1.0,
    dailyTrackOpMultiplier: 1.0,
    longDistanceAttractionBoost: 1.0,
  },
  100: {
    label: '100 km/h',
    minRadiusMeters: 500,
    costMultiplier: 1.16,
    dailyTrackOpMultiplier: 1.08,
    longDistanceAttractionBoost: 1.12,
  },
  120: {
    label: '120 km/h',
    minRadiusMeters: 750,
    costMultiplier: 1.34,
    dailyTrackOpMultiplier: 1.16,
    longDistanceAttractionBoost: 1.26,
  },
  160: {
    label: '160 km/h',
    minRadiusMeters: 1300,
    costMultiplier: 1.62,
    dailyTrackOpMultiplier: 1.32,
    longDistanceAttractionBoost: 1.46,
  },
};

export const BASE_NO_DEPOT_FLEET_CAP = 4;

export const DEPOT_SPECS: Record<
  DepotTier,
  {
    label: string;
    shortLabel: string;
    baseCostYi: number;
    capacityTrains: number;
    dailyOpWan: number;
  }
> = {
  'stabling-yard': {
    label: '停车场',
    shortLabel: '停车场 (+10列)',
    baseCostYi: 4.5,
    capacityTrains: 10,
    dailyOpWan: 0.45,
  },
  depot: {
    label: '综合车辆段',
    shortLabel: '车辆段 (+22列)',
    baseCostYi: 9.2,
    capacityTrains: 22,
    dailyOpWan: 0.85,
  },
};

export const TURNBACK_SPECS: Record<
  TurnbackTrackType,
  {
    label: string;
    shortLabel: string;
    minHeadwayMinutes: number;
    upgradeCostYi: number;
    description: string;
  }
> = {
  'single-crossover': {
    label: '站前单渡线',
    shortLabel: '单渡线 · ≥4分',
    minHeadwayMinutes: 4.0,
    upgradeCostYi: 0,
    description: '标准站前交叉渡线折返，最小行车间隔 4.0 分钟',
  },
  'double-reversing': {
    label: '站后双折返线',
    shortLabel: '双折返 · ≥2分',
    minHeadwayMinutes: 2.0,
    upgradeCostYi: 0.8,
    description: '独立站后双线尽端折返，支持 2.0 分钟高密度发车',
  },
};

export const TRANSFER_TYPE_SPECS: Record<
  TransferType,
  {
    label: string;
    shortLabel: string;
    transferPenaltyMin: number;
    costOffsetYi: number;
    crowdingCapacityFactor: number;
    description: string;
  }
> = {
  'cross-platform': {
    label: '同台换乘',
    shortLabel: '同台 · 1.6分',
    transferPenaltyMin: 1.6,
    costOffsetYi: 1.4,
    crowdingCapacityFactor: 1.25,
    description: '平行同台跨线换乘，阻力最低且增大站台疏散容量 (+¥1.4亿)',
  },
  passage: {
    label: '通道换乘',
    shortLabel: '通道 · 4.5分',
    transferPenaltyMin: 4.5,
    costOffsetYi: 0,
    crowdingCapacityFactor: 1.0,
    description: '标准地下换乘通道与节点楼梯，造价与体验均衡',
  },
  'out-of-station': {
    label: '出站换乘',
    shortLabel: '出站 · 7.8分',
    transferPenaltyMin: 7.8,
    costOffsetYi: -0.5,
    crowdingCapacityFactor: 1.08,
    description: '出闸街面步行换乘，建造成本更低但换乘阻抗高',
  },
};

export const TRACK_ALIGNMENT_SPECS: Record<
  TrackAlignmentType,
  {
    label: string;
    shortLabel: string;
    defaultDepthMeters: number;
    description: string;
  }
> = {
  underground: {
    label: '地下盾构',
    shortLabel: '盾构',
    defaultDepthMeters: -14,
    description: '全地下盾构敷设，不占地面且噪音零影响，造价与工期较高',
  },
  elevated: {
    label: '高架桥梁',
    shortLabel: '高架',
    defaultDepthMeters: 9,
    description: '高架桥墩敷设，造价约地下一半且施工更快，低繁荣区有轻微景观/噪音影响',
  },
  'at-grade': {
    label: '地面线路',
    shortLabel: '地面',
    defaultDepthMeters: 0,
    description: '地面封闭路基，造价与工期最低，不可直接穿过核心商圈与主干道密集区',
  },
};

export const UNDERGROUND_DEPTH_TIERS = [-14, -22, -32] as const;

export function getStationTransferType(
  station?: MetroStation | null
): TransferType {
  return station?.transferType ?? 'passage';
}

export function getStationLineDepthMeters(
  station?: MetroStation | null,
  lineId?: string | null,
  fallbackAlignment?: TrackAlignmentType
): number {
  if (!station) {
    return TRACK_ALIGNMENT_SPECS[fallbackAlignment ?? 'underground'].defaultDepthMeters;
  }
  if (lineId && station.lineDepthsMeters && typeof station.lineDepthsMeters[lineId] === 'number') {
    return station.lineDepthsMeters[lineId];
  }
  if (typeof station.depthMeters === 'number') {
    return station.depthMeters;
  }
  return TRACK_ALIGNMENT_SPECS[station.alignment ?? fallbackAlignment ?? 'underground'].defaultDepthMeters;
}

export function computeDepthDiffTransferPenalty(
  station: MetroStation | undefined | null,
  lineAId: string,
  lineBId: string
): {
  depthA: number;
  depthB: number;
  depthGapMeters: number;
  extraWalkMinutes: number;
  isDeepLongPassage: boolean;
} {
  const depthA = getStationLineDepthMeters(station, lineAId);
  const depthB = getStationLineDepthMeters(station, lineBId);
  const depthGapMeters = Math.abs(depthA - depthB);
  let extraWalkMinutes = 0;
  if (depthGapMeters >= 24) extraWalkMinutes = 2.6;
  else if (depthGapMeters >= 16) extraWalkMinutes = 1.9;
  else if (depthGapMeters >= 11) extraWalkMinutes = 1.2;
  else if (depthGapMeters >= 7) extraWalkMinutes = 0.6;

  return {
    depthA,
    depthB,
    depthGapMeters,
    extraWalkMinutes,
    isDeepLongPassage: depthGapMeters >= 12,
  };
}

export function computeStationEffectiveTransferPenaltyMin(
  station: MetroStation | undefined | null,
  lineAId: string,
  lineBId: string
): number {
  const base = TRANSFER_TYPE_SPECS[getStationTransferType(station)].transferPenaltyMin;
  const depthDiff = computeDepthDiffTransferPenalty(station, lineAId, lineBId);
  return Number((base + depthDiff.extraWalkMinutes).toFixed(1));
}

export function assignDepthForLineAtStation(
  station: MetroStation,
  lineId: string,
  alignment: TrackAlignmentType
): Record<string, number> {
  const currentMap = { ...(station.lineDepthsMeters ?? {}) };
  if (typeof currentMap[lineId] === 'number') {
    return currentMap;
  }
  if (alignment === 'elevated') {
    currentMap[lineId] = 9;
    return currentMap;
  }
  if (alignment === 'at-grade') {
    currentMap[lineId] = 0;
    return currentMap;
  }
  const usedDepths = new Set<number>(Object.values(currentMap));
  if (typeof station.depthMeters === 'number' && station.depthMeters < 0) {
    usedDepths.add(station.depthMeters);
  }
  const candidates = [-14, -22, -32, -38];
  const picked = candidates.find((d) => !usedDepths.has(d)) ?? -32;
  currentMap[lineId] = picked;
  return currentMap;
}

export function canonicalThroughServicePair(
  lineAId: string,
  lineBId: string
): ThroughServicePair {
  return lineAId < lineBId
    ? { lineAId, lineBId }
    : { lineAId: lineBId, lineBId: lineAId };
}

export function isThroughServiceEnabledAtStation(
  station: MetroStation | undefined | null,
  lineAId: string,
  lineBId: string
): boolean {
  if (!station?.throughServicePairs?.length || lineAId === lineBId) {
    return false;
  }
  return station.throughServicePairs.some(
    (p) =>
      (p.lineAId === lineAId && p.lineBId === lineBId) ||
      (p.lineAId === lineBId && p.lineBId === lineAId)
  );
}

export function normalizeDesignSpeed(speed?: number | null): DesignSpeedKmh {
  if (speed === 160 || (speed && speed >= 145)) return 160;
  if (speed === 120 || (speed && speed >= 110)) return 120;
  if (speed === 100 || (speed && speed >= 90)) return 100;
  return 80;
}

export function resolveLineSpeedAndStock(line?: MetroLine | null): {
  rollingStockType: LineRollingStockType;
  defaultSpeedKmh: DesignSpeedKmh;
} {
  const fromPlan = line?.operationPlan?.defaultSpeedKmh;
  let speed = fromPlan ? normalizeDesignSpeed(fromPlan) : null;
  if (!speed && line) {
    const segValues = Object.values(line.segmentMeta);
    if (segValues.length > 0) {
      const avg =
        segValues.reduce((acc, s) => acc + (s.designSpeedKmh || 80), 0) /
        segValues.length;
      speed = normalizeDesignSpeed(avg);
    }
  }
  const finalSpeed: DesignSpeedKmh = speed ?? 80;

  let stock = line?.operationPlan?.rollingStockType;
  if (!stock) {
    if (finalSpeed >= 160) stock = 'D';
    else if (finalSpeed >= 100 || line?.operationPlan?.trainFormation === '8A')
      stock = 'A';
    else stock = 'B';
  }

  return {
    rollingStockType: stock,
    defaultSpeedKmh: finalSpeed,
  };
}

export function getMinRadiusForSpeed(speedKmh: number): number {
  return SPEED_STANDARDS[normalizeDesignSpeed(speedKmh)].minRadiusMeters;
}

export function getSpeedCostMultiplier(speedKmh: number): number {
  return SPEED_STANDARDS[normalizeDesignSpeed(speedKmh)].costMultiplier;
}

export function getRollingStockSpec(stock?: LineRollingStockType) {
  return ROLLING_STOCK_SPECS[stock ?? 'B'];
}

export function getStationTurnbackType(
  station?: MetroStation | null
): TurnbackTrackType {
  return station?.turnbackType ?? 'single-crossover';
}

export function getStationMinTurnbackHeadway(
  station?: MetroStation | null
): number {
  return TURNBACK_SPECS[getStationTurnbackType(station)].minHeadwayMinutes;
}

/**
 * 计算某个独立区段（或开启了小交路后的终端）的最小折返发车间隔限制
 * - 若为闭环区段，无需端头站折返，天然支持 2.0 分钟极限间隔
 * - 否则受两端折返站（及小交路折返站）中较为受限一端的折返线能力约束
 */
export function getRunMinHeadwayLimit(
  runStationIds: string[],
  stations: Record<string, MetroStation>,
  line?: MetroLine | null
): {
  minHeadwayLimitMin: number;
  limitingStationId: string | null;
  limitingTurnbackType: TurnbackTrackType | null;
  isLoop: boolean;
} {
  if (runStationIds.length < 2) {
    return {
      minHeadwayLimitMin: 4.0,
      limitingStationId: null,
      limitingTurnbackType: null,
      isLoop: false,
    };
  }
  const isLoop =
    runStationIds.length >= 3 &&
    runStationIds[0] === runStationIds[runStationIds.length - 1];
  if (isLoop) {
    return {
      minHeadwayLimitMin: 2.0,
      limitingStationId: null,
      limitingTurnbackType: null,
      isLoop: true,
    };
  }

  const terminalIds = new Set<string>([
    runStationIds[0],
    runStationIds[runStationIds.length - 1],
  ]);

  const shortTurn = line?.operationPlan?.shortTurn;
  if (
    shortTurn?.enabled &&
    runStationIds.includes(shortTurn.startStationId) &&
    runStationIds.includes(shortTurn.endStationId)
  ) {
    terminalIds.add(shortTurn.startStationId);
    terminalIds.add(shortTurn.endStationId);
  }

  let worstMin = 2.0;
  let worstStationId: string | null = null;
  let worstType: TurnbackTrackType | null = null;

  for (const stId of terminalIds) {
    const st = stations[stId];
    const tb = getStationTurnbackType(st);
    const minH = TURNBACK_SPECS[tb].minHeadwayMinutes;
    if (minH >= worstMin) {
      worstMin = minH;
      worstStationId = stId;
      worstType = tb;
    }
  }

  return {
    minHeadwayLimitMin: worstMin,
    limitingStationId: worstStationId,
    limitingTurnbackType: worstType,
    isLoop: false,
  };
}

/**
 * 统计指定线路在全网已接驳车辆段提供的总配车上限
 * 未接驳任何车辆段时，仅允许基础临时存车上限 4 列
 */
export function computeLineDepotCapacity(
  lineId: string,
  lineStationIds: Set<string>,
  depots?: Record<string, MetroDepot>
): {
  connectedDepotCount: number;
  connectedDepots: MetroDepot[];
  depotCapacityTrains: number;
  fleetCap: number;
} {
  if (!depots) {
    return {
      connectedDepotCount: 0,
      connectedDepots: [],
      depotCapacityTrains: 0,
      fleetCap: BASE_NO_DEPOT_FLEET_CAP,
    };
  }

  const connectedDepots: MetroDepot[] = [];
  let depotCap = 0;

  for (const depot of Object.values(depots)) {
    if (!depot.connectedStationId) continue;
    const matchesLine =
      depot.connectedLineId === lineId ||
      (!depot.connectedLineId && lineStationIds.has(depot.connectedStationId)) ||
      lineStationIds.has(depot.connectedStationId);

    if (matchesLine) {
      connectedDepots.push(depot);
      depotCap += DEPOT_SPECS[depot.tier].capacityTrains;
    }
  }

  return {
    connectedDepotCount: connectedDepots.length,
    connectedDepots,
    depotCapacityTrains: depotCap,
    fleetCap: Math.min(40, BASE_NO_DEPOT_FLEET_CAP + depotCap),
  };
}
