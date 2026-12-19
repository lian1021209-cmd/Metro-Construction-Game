import type {
  DepotTier,
  DesignSpeedKmh,
  LineRollingStockType,
  MetroDepot,
  MetroLine,
  MetroStation,
  SignalingSystemType,
  SubstationTier,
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
    faoMinHeadwayMinutes: number;
    turnaroundMinutes: number;
    upgradeCostYi: number;
    description: string;
  }
> = {
  'single-crossover': {
    label: '站前单渡线',
    shortLabel: '单渡线 · ≥4分',
    minHeadwayMinutes: 4.0,
    faoMinHeadwayMinutes: 3.5,
    turnaroundMinutes: 2.3,
    upgradeCostYi: 0,
    description: '标准站前交叉渡线折返，清客换端与交叉进路耗时约 2.3 分，最小发车间隔 4.0 分钟',
  },
  'double-reversing': {
    label: '站后双折返线',
    shortLabel: '双折返 · ≥2分',
    minHeadwayMinutes: 2.0,
    faoMinHeadwayMinutes: 1.5,
    turnaroundMinutes: 1.2,
    upgradeCostYi: 0.8,
    description: '独立站后双线尽端折返，清客换端仅约 1.2 分（配合 FAO 自动折返可压缩至 1.5 分密发）',
  },
};

export const SIGNALING_SPECS: Record<
  SignalingSystemType,
  {
    label: string;
    shortLabel: string;
    minHeadwayMinutes: number;
    driverCostMultiplier: number;
    autoTurnbackSavingMin: number;
    upgradeCostYi: number;
    description: string;
  }
> = {
  'fixed-block': {
    label: '固定闭塞',
    shortLabel: '固定 · ≥4分',
    minHeadwayMinutes: 4.0,
    driverCostMultiplier: 1.0,
    autoTurnbackSavingMin: 0,
    upgradeCostYi: 0,
    description: '传统轨道电路固定区段闭塞，最小追踪间隔 4.0 分钟',
  },
  'quasi-moving': {
    label: '准移动闭塞',
    shortLabel: '准移动 · ≥3分',
    minHeadwayMinutes: 3.0,
    driverCostMultiplier: 0.94,
    autoTurnbackSavingMin: 0.1,
    upgradeCostYi: 1.1,
    description: '点式应答器/无线准移动闭塞，最小追踪间隔压缩至 3.0 分钟',
  },
  cbtc: {
    label: 'CBTC 移动闭塞',
    shortLabel: 'CBTC · ≥2分',
    minHeadwayMinutes: 2.0,
    driverCostMultiplier: 0.86,
    autoTurnbackSavingMin: 0.15,
    upgradeCostYi: 2.6,
    description: '车地双向实时通信移动闭塞，支持 2.0 分钟高密度追踪运营',
  },
  fao: {
    label: 'FAO 全自动无人驾驶',
    shortLabel: 'FAO · ≥1.5分',
    minHeadwayMinutes: 1.5,
    driverCostMultiplier: 0.42,
    autoTurnbackSavingMin: 0.45,
    upgradeCostYi: 4.5,
    description: 'GoA4 级全自动无人驾驶：追踪间隔可达 1.5 分钟、自动快速折返并大幅削减司机人力成本',
  },
};

export const SIGNALING_UPGRADE_ORDER: SignalingSystemType[] = [
  'fixed-block',
  'quasi-moving',
  'cbtc',
  'fao',
];

export const SUBSTATION_SPECS: Record<
  SubstationTier,
  {
    label: string;
    shortLabel: string;
    capacityMw: number;
    baseCostYi: number;
    dailyOpWan: number;
    coverageRadiusKm: number;
  }
> = {
  standard: {
    label: '标准主变电所 (110kV)',
    shortLabel: '45 MW',
    capacityMw: 45,
    baseCostYi: 2.4,
    dailyOpWan: 0.28,
    coverageRadiusKm: 7.5,
  },
  heavy: {
    label: '枢纽主变电所 (220kV)',
    shortLabel: '90 MW',
    capacityMw: 90,
    baseCostYi: 4.4,
    dailyOpWan: 0.5,
    coverageRadiusKm: 11.5,
  },
};

export const MUNICIPAL_GRID_ALLOWANCE_MW = 24;
export const PSD_UPGRADE_COST_YI = 0.35;
export const PSD_DAILY_OP_WAN = 0.02;
export const PSD_DWELL_SAVING_MIN = 0.08;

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
  const pairKey = lineAId < lineBId ? `${lineAId}|${lineBId}` : `${lineBId}|${lineAId}`;
  const customMin = station?.interiorMetrics?.linePairTransferMinutes?.[pairKey];
  if (typeof customMin === 'number' && Number.isFinite(customMin) && customMin > 0) {
    return Number(customMin.toFixed(1));
  }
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

export function resolveLineSignaling(
  line?: MetroLine | null
): SignalingSystemType {
  const explicit = line?.operationPlan?.signalingSystem;
  if (
    explicit === 'fixed-block' ||
    explicit === 'quasi-moving' ||
    explicit === 'cbtc' ||
    explicit === 'fao'
  ) {
    return explicit;
  }
  // 兼容旧版未显式设定信号的存档：若原计划已配置 ≤2.2 分钟高频间隔则视为已启用 CBTC
  const hw = line?.operationPlan?.headwayMinutes;
  const peakHw = line?.operationPlan?.peakHeadwayMinutes;
  if ((hw !== null && hw !== undefined && hw <= 2.2) || (peakHw !== null && peakHw !== undefined && peakHw <= 2.2)) {
    return 'cbtc';
  }
  return 'fixed-block';
}

export function computeTerminalTurnaroundMinutes(
  station: MetroStation | undefined | null,
  signalingSystem: SignalingSystemType,
  isLoop = false
): number {
  if (isLoop) return 0.55;
  const tb = getStationTurnbackType(station);
  const baseTurn = TURNBACK_SPECS[tb].turnaroundMinutes;
  const saving = SIGNALING_SPECS[signalingSystem].autoTurnbackSavingMin;
  return Number(Math.max(0.65, baseTurn - saving).toFixed(2));
}

export function getStationTurnbackType(
  station?: MetroStation | null
): TurnbackTrackType {
  return station?.turnbackType ?? 'single-crossover';
}

export function getStationMinTurnbackHeadway(
  station?: MetroStation | null,
  signalingSystem: SignalingSystemType = 'fixed-block'
): number {
  const spec = TURNBACK_SPECS[getStationTurnbackType(station)];
  return signalingSystem === 'fao'
    ? spec.faoMinHeadwayMinutes
    : spec.minHeadwayMinutes;
}

/**
 * 计算某个独立区段（或开启了小交路后的终端）的最小发车间隔限制
 * - 综合考虑【信号闭塞制式最小追踪间隔】与【终端折返线清客换端折返极限】
 * - 闭环线无需端头折返，受信号闭塞制式上限约束（CBTC 2.0 分 / FAO 1.5 分）
 */
export function getRunMinHeadwayLimit(
  runStationIds: string[],
  stations: Record<string, MetroStation>,
  line?: MetroLine | null
): {
  minHeadwayLimitMin: number;
  signalingMinHeadwayMin: number;
  turnbackMinHeadwayMin: number;
  bottleneckSource: 'signaling' | 'turnback' | 'both';
  signalingSystem: SignalingSystemType;
  limitingStationId: string | null;
  limitingTurnbackType: TurnbackTrackType | null;
  isLoop: boolean;
} {
  const signalingSystem = resolveLineSignaling(line);
  const signalingMinHeadwayMin = SIGNALING_SPECS[signalingSystem].minHeadwayMinutes;

  if (runStationIds.length < 2) {
    return {
      minHeadwayLimitMin: Math.max(4.0, signalingMinHeadwayMin),
      signalingMinHeadwayMin,
      turnbackMinHeadwayMin: 4.0,
      bottleneckSource: 'both',
      signalingSystem,
      limitingStationId: null,
      limitingTurnbackType: null,
      isLoop: false,
    };
  }
  const isLoop =
    runStationIds.length >= 3 &&
    runStationIds[0] === runStationIds[runStationIds.length - 1];
  if (isLoop) {
    const loopTurnbackFloor = signalingSystem === 'fao' ? 1.5 : 2.0;
    const finalMin = Math.max(signalingMinHeadwayMin, loopTurnbackFloor);
    return {
      minHeadwayLimitMin: finalMin,
      signalingMinHeadwayMin,
      turnbackMinHeadwayMin: loopTurnbackFloor,
      bottleneckSource: 'signaling',
      signalingSystem,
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

  let worstMin = signalingSystem === 'fao' ? 1.5 : 2.0;
  let worstStationId: string | null = null;
  let worstType: TurnbackTrackType | null = null;

  for (const stId of terminalIds) {
    const st = stations[stId];
    const tb = getStationTurnbackType(st);
    const minH = getStationMinTurnbackHeadway(st, signalingSystem);
    if (minH >= worstMin) {
      worstMin = minH;
      worstStationId = stId;
      worstType = tb;
    }
  }

  const finalMin = Math.max(signalingMinHeadwayMin, worstMin);
  const bottleneckSource: 'signaling' | 'turnback' | 'both' =
    Math.abs(signalingMinHeadwayMin - worstMin) < 0.05
      ? 'both'
      : signalingMinHeadwayMin > worstMin
      ? 'signaling'
      : 'turnback';

  return {
    minHeadwayLimitMin: finalMin,
    signalingMinHeadwayMin,
    turnbackMinHeadwayMin: worstMin,
    bottleneckSource,
    signalingSystem,
    limitingStationId: worstStationId,
    limitingTurnbackType: worstType,
    isLoop: false,
  };
}

/**
 * 评估大站快车越行条件：
 * - 若沿线被跨越站（或中间站）配有「双岛四线越行站」，快车可无阻越行慢车，跑出 0.80x 旅速
 * - 否则共轨混跑只能发挥 0.65x 旅速，并产生微弱待避阻塞延迟
 */
export function computeExpressOvertakeQuality(
  runStationIds: string[],
  skippedStationIds: string[],
  stations: Record<string, MetroStation>
): {
  hasDoubleIslandOvertake: boolean;
  doubleIslandCount: number;
  expressSpeedFactor: number;
  mixedTrafficFrictionPerSkipMin: number;
} {
  const skippedWithDoubleIsland = skippedStationIds.filter(
    (sid) => stations[sid]?.platformType === 'double-island'
  ).length;
  const anyIntermediateDoubleIsland = runStationIds
    .slice(1, -1)
    .filter((sid) => stations[sid]?.platformType === 'double-island').length;

  const doubleIslandCount = skippedWithDoubleIsland || anyIntermediateDoubleIsland;
  if (skippedWithDoubleIsland > 0) {
    return {
      hasDoubleIslandOvertake: true,
      doubleIslandCount,
      expressSpeedFactor: 0.81,
      mixedTrafficFrictionPerSkipMin: 0,
    };
  }
  if (anyIntermediateDoubleIsland > 0) {
    return {
      hasDoubleIslandOvertake: true,
      doubleIslandCount,
      expressSpeedFactor: 0.77,
      mixedTrafficFrictionPerSkipMin: 0.08,
    };
  }
  return {
    hasDoubleIslandOvertake: false,
    doubleIslandCount: 0,
    expressSpeedFactor: 0.66,
    mixedTrafficFrictionPerSkipMin: 0.22,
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
