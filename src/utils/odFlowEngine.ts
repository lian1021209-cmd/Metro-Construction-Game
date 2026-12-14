import type { CityPresetId, MetroLine, MetroStation } from '../types/metro';
import { CITY_PRESETS } from '../data/defaultBlueprint';
import {
  haversineDistanceMeters,
  polylineLengthMeters,
  sampleSegmentCurve,
} from './geometry';

export type LandUseCategory = 'residential' | 'business' | 'hub' | 'civic';

export interface StationLandUseProfile {
  primaryType: LandUseCategory;
  weights: Record<LandUseCategory, number>;
  catchmentPop: number;
}

export interface StationOdFlow {
  stationId: string;
  dailyBoardings: number;
  dailyAlightings: number;
  transferVolume: number;
  /** 换乘客流占总集散客流比例 (0~1) */
  transferShare: number;
  landUse: StationLandUseProfile;
}

export interface SegmentOdFlow {
  /** 双向日均断面客流 (人次/日) */
  dailySectionFlow: number;
  /** 高峰小时单向断面客流 (人次/h) */
  peakHourFlow: number;
  /** 高峰满载率 (0~1+) */
  loadFactor: number;
  headwayMinutes: number;
}

export interface NetworkOdEvaluation {
  stations: Record<string, StationOdFlow>;
  /** key: `${lineId}::${sortedA}<->${sortedB}` */
  segments: Record<string, SegmentOdFlow>;
  totalDailyRidership: number;
  connectedStationCount: number;
}

export const LAND_USE_LABELS: Record<LandUseCategory, string> = {
  residential: '居住片区',
  business: '商办核心',
  hub: '交通枢纽',
  civic: '文教商业',
};

const BASE_OD_SCALE = 860;
const ACCESS_EGRESS_MIN = 5.5;
const INITIAL_WAIT_MIN = 3.0;
const TRANSFER_PENALTY_MIN = 4.5;
const DWELL_SECONDS_PER_STOP = 35;
const PEAK_HOUR_SHARE = 0.13;
const PEAK_DIRECTION_SHARE = 0.62;
const TRAIN_CAPACITY_PAX = 1440; // 6B/6A 编组定员参考

export function undirectedSegmentKey(
  lineId: string,
  a: string,
  b: string
): string {
  return a < b ? `${lineId}::${a}<->${b}` : `${lineId}::${b}<->${a}`;
}

export function inferStationLandUse(
  station: MetroStation,
  cityPreset: CityPresetId
): StationLandUseProfile {
  const cityCenter = CITY_PRESETS[cityPreset].center;
  const distFromCenterKm =
    haversineDistanceMeters(station.position, cityCenter) / 1000;

  // 1. 城市圈层基底权重（中心区偏商办文教，近郊/外围偏居住）
  let r = 0.24;
  let b = 0.36;
  let h = 0.06;
  let c = 0.34;

  if (distFromCenterKm > 11) {
    r = 0.64;
    b = 0.12;
    h = 0.04;
    c = 0.2;
  } else if (distFromCenterKm > 4) {
    r = 0.44;
    b = 0.24;
    h = 0.07;
    c = 0.25;
  }

  // 2. 结合站名与真实反向地理编码的周边关键词修正土地利用属性
  const text = `${station.name} ${station.namingContext?.nearbyContext ?? ''}`;

  if (
    /(?:火车站|高铁站|动车站|南站|北站|西站|东站|北京站|上海站|广州站|深圳站|成都站|重庆站|杭州站|武汉站|汉口|武昌|罗湖|沈阳站|枢纽|机场|虹桥|白云|宝安|双流|天府机场|江北机场|萧山|航站楼|码头|客运)/.test(
      text
    )
  ) {
    h += 0.55;
    b += 0.1;
  }

  if (
    /(?:国贸|金融|陆家嘴|世纪大道|建国门|西单|王府井|外滩|南京|淮海|徐家汇|中关村|张江|高科|科技|软件|珠江新城|体育西|市民中心|会展中心|天府|春熙|解放碑|观音桥|武林|钱江|光谷|江汉路|大厦|写字楼|商务|中心|CBD|广场)/.test(
      text
    )
  ) {
    b += 0.44;
  }

  if (
    /(?:大学|学院|中学|小学|学校|附中|医院|公园|植物园|动物园|体育|博物|美术|剧院|图书馆|新天地|豫园|大世界|天安门|三里屯|广州塔|世界之窗|西湖|龙翔桥|洪山|黄鹤楼|宽窄巷|商场|购物|大悦城|太古里)/.test(
      text
    )
  ) {
    c += 0.4;
  }

  if (
    /(?:新村|家园|花园|小区|公寓|别墅|胡同|弄|社区|村|镇|坊|里|苑|庭|居|城|街|路|大道)/.test(
      text
    )
  ) {
    r += 0.3;
  }

  // 3. 微小确定性空间扰动（避免同圈层相邻站点权重完全雷同）
  const hash = Math.abs(
    Math.round(station.position.lat * 1000) * 17 +
      Math.round(station.position.lng * 1000) * 31
  );
  if (hash % 3 === 0) r += 0.08;
  else if (hash % 3 === 1) b += 0.08;
  else c += 0.08;

  const total = r + b + h + c;
  const weights: Record<LandUseCategory, number> = {
    residential: r / total,
    business: b / total,
    hub: h / total,
    civic: c / total,
  };

  let primaryType: LandUseCategory = 'residential';
  let bestWeight = -1;
  for (const k of Object.keys(weights) as LandUseCategory[]) {
    if (weights[k] > bestWeight) {
      bestWeight = weights[k];
      primaryType = k;
    }
  }

  // 800m 覆盖人口/岗位基准估算
  const baseRingPop =
    distFromCenterKm <= 4
      ? 48000
      : distFromCenterKm <= 11
      ? 33000
      : Math.max(9500, 26000 - (distFromCenterKm - 11) * 650);
  const typeMultipliers: Record<LandUseCategory, number> = {
    hub: 1.18,
    business: 1.12,
    civic: 1.04,
    residential: 0.96,
  };
  const typeMultiplier = typeMultipliers[primaryType];
  const catchmentPop = Math.round(
    (baseRingPop * typeMultiplier + (hash % 9) * 450) / 100
  ) * 100;

  return {
    primaryType,
    weights,
    catchmentPop,
  };
}

interface GraphEdge {
  toNode: string;
  costMin: number;
  segmentKey?: string;
  transferStationId?: string;
}

interface DijkstraPrev {
  prevNode: string | null;
  segmentKey?: string;
  transferStationId?: string;
}

function surfaceTravelMinutes(directMeters: number): number {
  const walkMin = (directMeters * 1.24) / 75; // 4.5 km/h 步行 + 路网绕行
  const busMin = 6.5 + (directMeters * 1.28) / 270; // 16.2 km/h 地面公交 + 候车步行
  return Math.min(walkMin, busMin);
}

/**
 * 计算全网写实 OD 客流与区间断面分配
 */
export function evaluateOdNetworkFlow(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  cityPreset: CityPresetId
): NetworkOdEvaluation {
  const stationFlows: Record<string, StationOdFlow> = {};
  const landUseById: Record<string, StationLandUseProfile> = {};

  for (const st of Object.values(stations)) {
    const profile = inferStationLandUse(st, cityPreset);
    landUseById[st.id] = profile;
    stationFlows[st.id] = {
      stationId: st.id,
      dailyBoardings: 0,
      dailyAlightings: 0,
      transferVolume: 0,
      transferShare: 0,
      landUse: profile,
    };
  }

  // 构建状态图：节点为 `${stationId}::${lineId}`
  const adj = new Map<string, GraphEdge[]>();
  const linesAtStation = new Map<string, string[]>();
  const connectedStations = new Set<string>();
  const activeLines = lines.filter((l) => l.stationIds.length >= 2);
  const segmentHeadways: Record<string, number> = {};
  const segmentFlowsAccum: Record<string, number> = {};

  const ensureAdj = (node: string): GraphEdge[] => {
    let list = adj.get(node);
    if (!list) {
      list = [];
      adj.set(node, list);
    }
    return list;
  };

  for (const line of activeLines) {
    const headway = line.operationPlan?.headwayMinutes ?? 6;
    for (let i = 0; i < line.stationIds.length; i += 1) {
      const sid = line.stationIds[i];
      if (!stations[sid]) continue;
      connectedStations.add(sid);
      const list = linesAtStation.get(sid) ?? [];
      if (!list.includes(line.id)) list.push(line.id);
      linesAtStation.set(sid, list);
    }

    for (let i = 0; i < line.stationIds.length - 1; i += 1) {
      const fromId = line.stationIds[i];
      const toId = line.stationIds[i + 1];
      const stA = stations[fromId];
      const stB = stations[toId];
      if (!stA || !stB) continue;

      const forwardMeta = line.segmentMeta[`${fromId}->${toId}`];
      const reverseMeta = line.segmentMeta[`${toId}->${fromId}`];
      const meta = forwardMeta ?? reverseMeta;
      const waypoints = forwardMeta?.waypoints
        ? forwardMeta.waypoints
        : reverseMeta?.waypoints
        ? [...reverseMeta.waypoints].reverse()
        : undefined;
      const distMeters = polylineLengthMeters(
        sampleSegmentCurve(stA.position, stB.position, waypoints)
      );
      const speedKmh = meta?.designSpeedKmh ?? 80;
      const effectiveSpeedMPerMin = (speedKmh * 0.56 * 1000) / 60;
      const rideMin =
        distMeters / Math.max(200, effectiveSpeedMPerMin) +
        DWELL_SECONDS_PER_STOP / 60;

      const uKey = undirectedSegmentKey(line.id, fromId, toId);
      segmentHeadways[uKey] = headway;
      segmentFlowsAccum[uKey] = 0;

      const nodeA = `${fromId}::${line.id}`;
      const nodeB = `${toId}::${line.id}`;

      ensureAdj(nodeA).push({
        toNode: nodeB,
        costMin: rideMin,
        segmentKey: uKey,
      });
      ensureAdj(nodeB).push({
        toNode: nodeA,
        costMin: rideMin,
        segmentKey: uKey,
      });
    }
  }

  // 换乘站跨线连接边
  let transferStationCount = 0;
  for (const [sid, lineIds] of linesAtStation.entries()) {
    if (lineIds.length < 2) continue;
    transferStationCount += 1;
    for (let i = 0; i < lineIds.length; i += 1) {
      for (let j = i + 1; j < lineIds.length; j += 1) {
        const nodeA = `${sid}::${lineIds[i]}`;
        const nodeB = `${sid}::${lineIds[j]}`;
        ensureAdj(nodeA).push({
          toNode: nodeB,
          costMin: TRANSFER_PENALTY_MIN,
          transferStationId: sid,
        });
        ensureAdj(nodeB).push({
          toNode: nodeA,
          costMin: TRANSFER_PENALTY_MIN,
          transferStationId: sid,
        });
      }
    }
  }

  const connectedCount = connectedStations.size;
  if (connectedCount < 2) {
    return {
      stations: stationFlows,
      segments: {},
      totalDailyRidership: 0,
      connectedStationCount: connectedCount,
    };
  }

  // 成网规模效应系数：2~3 站初期克制（几百到一千出头），随连网站点与换乘枢纽增加自然放大
  const sizeFactor = Math.min(
    1.45,
    0.24 +
      0.08 * Math.min(connectedCount, 5) +
      0.048 * Math.max(0, connectedCount - 5)
  );
  const transferBonus =
    1 +
    Math.min(
      0.45,
      transferStationCount * 0.14 + Math.max(0, activeLines.length - 1) * 0.08
    );
  const networkFactor = sizeFactor * transferBonus;

  const connectedList = Array.from(connectedStations);
  let totalDailyRidership = 0;

  // 以每个连网站点为起点执行最短路径搜索与 OD 客流分配
  for (const originId of connectedList) {
    const originStation = stations[originId];
    const originLines = linesAtStation.get(originId) ?? [];
    if (!originStation || originLines.length === 0) continue;

    const dist = new Map<string, number>();
    const prev = new Map<string, DijkstraPrev>();
    const visited = new Set<string>();
    const queue: Array<{ node: string; cost: number }> = [];

    const initialCost = ACCESS_EGRESS_MIN + INITIAL_WAIT_MIN;
    for (const lid of originLines) {
      const startNode = `${originId}::${lid}`;
      dist.set(startNode, initialCost);
      prev.set(startNode, { prevNode: null });
      queue.push({ node: startNode, cost: initialCost });
    }

    while (queue.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < queue.length; i += 1) {
        if (queue[i].cost < queue[bestIdx].cost) bestIdx = i;
      }
      const current = queue.splice(bestIdx, 1)[0];
      if (visited.has(current.node)) continue;
      visited.add(current.node);

      const edges = adj.get(current.node) ?? [];
      for (const edge of edges) {
        if (visited.has(edge.toNode)) continue;
        const nextCost = current.cost + edge.costMin;
        const oldCost = dist.get(edge.toNode);
        if (oldCost === undefined || nextCost < oldCost) {
          dist.set(edge.toNode, nextCost);
          prev.set(edge.toNode, {
            prevNode: current.node,
            segmentKey: edge.segmentKey,
            transferStationId: edge.transferStationId,
          });
          queue.push({ node: edge.toNode, cost: nextCost });
        }
      }
    }

    const luO = landUseById[originId];
    const emitPower =
      (0.95 * luO.weights.residential +
        0.85 * luO.weights.business +
        1.15 * luO.weights.hub +
        0.8 * luO.weights.civic) *
      (luO.catchmentPop / 35000);

    for (const destId of connectedList) {
      if (destId === originId) continue;
      const destStation = stations[destId];
      const destLines = linesAtStation.get(destId) ?? [];
      if (!destStation || destLines.length === 0) continue;

      // 选取到达目的站最优线路状态
      let bestDestNode: string | null = null;
      let bestMetroMin = Infinity;
      for (const lid of destLines) {
        const candidateNode = `${destId}::${lid}`;
        const c = dist.get(candidateNode);
        if (c !== undefined && c < bestMetroMin) {
          bestMetroMin = c;
          bestDestNode = candidateNode;
        }
      }
      if (!bestDestNode || !Number.isFinite(bestMetroMin)) continue;

      const directMeters = haversineDistanceMeters(
        originStation.position,
        destStation.position
      );
      if (directMeters < 250) continue;

      const surfaceMin = surfaceTravelMinutes(directMeters);
      // 仅当地铁广义出行时间明显优于地面步行/公交时，才产生有效客流
      if (bestMetroMin >= surfaceMin) continue;

      const timeSaved = surfaceMin - bestMetroMin;
      const advantageRatio = timeSaved / Math.max(4, surfaceMin);
      const modeShare = Math.min(0.75, 0.06 + 0.9 * advantageRatio);

      const luD = landUseById[destId];
      const attractPower =
        (0.45 * luD.weights.residential +
          1.25 * luD.weights.business +
          1.15 * luD.weights.hub +
          0.95 * luD.weights.civic) *
        (luD.catchmentPop / 35000);

      const commuteMatch =
        luO.weights.residential * luD.weights.business +
        luO.weights.business * luD.weights.residential;
      const hubMatch =
        luO.weights.hub * (1 - luD.weights.hub) +
        (1 - luO.weights.hub) * luD.weights.hub;
      const civicMatch =
        luO.weights.residential * luD.weights.civic +
        luO.weights.civic * luD.weights.residential +
        luO.weights.business * luD.weights.civic +
        luO.weights.civic * luD.weights.business;
      const synergy =
        0.45 + 0.75 * commuteMatch + 0.55 * hubMatch + 0.35 * civicMatch;

      const distKm = directMeters / 1000;
      const ramp = Math.min(1, distKm / 1.4);
      const decay = Math.exp(-0.065 * Math.max(0, distKm - 1.5));
      const gravity = ramp * decay;

      const rawTrips =
        BASE_OD_SCALE *
        emitPower *
        attractPower *
        synergy *
        gravity *
        modeShare *
        networkFactor;

      if (rawTrips < 1) continue;

      // 沿最短路回溯，分配区间断面客流与换乘站客流
      let cursor: string | null = bestDestNode;
      while (cursor) {
        const step = prev.get(cursor);
        if (!step) break;
        if (step.segmentKey) {
          segmentFlowsAccum[step.segmentKey] =
            (segmentFlowsAccum[step.segmentKey] ?? 0) + rawTrips;
        }
        if (step.transferStationId && stationFlows[step.transferStationId]) {
          stationFlows[step.transferStationId].transferVolume += rawTrips;
        }
        cursor = step.prevNode;
      }

      stationFlows[originId].dailyBoardings += rawTrips;
      stationFlows[destId].dailyAlightings += rawTrips;
      totalDailyRidership += rawTrips;
    }
  }

  // 取整并计算换乘占比
  for (const flow of Object.values(stationFlows)) {
    flow.dailyBoardings = Math.round(flow.dailyBoardings);
    flow.dailyAlightings = Math.round(flow.dailyAlightings);
    flow.transferVolume = Math.round(flow.transferVolume);
    const denom = flow.dailyBoardings + flow.transferVolume;
    flow.transferShare = denom > 0 ? flow.transferVolume / denom : 0;
  }

  // 汇总区间日均断面与高峰小时满载率
  const segments: Record<string, SegmentOdFlow> = {};
  for (const [uKey, rawFlow] of Object.entries(segmentFlowsAccum)) {
    const dailySectionFlow = Math.round(rawFlow);
    const headwayMinutes = segmentHeadways[uKey] ?? 6;
    const peakHourFlow = Math.round(
      dailySectionFlow * PEAK_HOUR_SHARE * PEAK_DIRECTION_SHARE
    );
    const trainsPerHour = 60 / Math.max(2, headwayMinutes);
    const hourlyCapacity = trainsPerHour * TRAIN_CAPACITY_PAX;
    const loadFactor = hourlyCapacity > 0 ? peakHourFlow / hourlyCapacity : 0;

    segments[uKey] = {
      dailySectionFlow,
      peakHourFlow,
      loadFactor,
      headwayMinutes,
    };
  }

  return {
    stations: stationFlows,
    segments,
    totalDailyRidership: Math.round(totalDailyRidership),
    connectedStationCount: connectedCount,
  };
}
