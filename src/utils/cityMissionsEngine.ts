import type {
  ActiveSurgeEvent,
  CityGameplayState,
  CityLandmarkZone,
  CityMission,
  CityMissionEvaluation,
  CityPresetId,
  MetroDepot,
  MetroLine,
  MetroStation,
  RandomSurgeEventType,
  RealismConfig,
} from '../types/metro';
import { haversineDistanceMeters } from './geometry';
import { getLineOperationalRuns } from './lineSections';
import type { NetworkOdEvaluation } from './odFlowEngine';
import {
  computeLineSectionTimings,
  getStationComfortCapacity,
  type StationWaitingMetrics,
} from './trainSimulation';

export const CITY_LANDMARK_ZONES: Record<CityPresetId, CityLandmarkZone[]> = {
  shanghai: [
    { id: 'sh-rmgc', name: '人民广场', center: { lat: 31.2328, lng: 121.4754 }, radiusKm: 1.8 },
    { id: 'sh-ljz', name: '陆家嘴', center: { lat: 31.2389, lng: 121.5015 }, radiusKm: 2.0 },
    { id: 'sh-xjh', name: '徐家汇', center: { lat: 31.1947, lng: 121.4384 }, radiusKm: 2.4 },
    { id: 'sh-hq', name: '虹桥枢纽', center: { lat: 31.1942, lng: 121.3204 }, radiusKm: 3.2 },
    { id: 'sh-wjc', name: '五角场', center: { lat: 31.3005, lng: 121.5146 }, radiusKm: 2.6 },
    { id: 'sh-zj', name: '张江科学城', center: { lat: 31.2039, lng: 121.5882 }, radiusKm: 3.0 },
    { id: 'sh-shz', name: '上海南站', center: { lat: 31.1544, lng: 121.4295 }, radiusKm: 2.6 },
  ],
  beijing: [
    { id: 'bj-xd', name: '西单', center: { lat: 39.9073, lng: 116.3741 }, radiusKm: 2.0 },
    { id: 'bj-gm', name: '国贸CBD', center: { lat: 39.9091, lng: 116.4619 }, radiusKm: 2.2 },
    { id: 'bj-zgc', name: '中关村', center: { lat: 39.9839, lng: 116.3164 }, radiusKm: 2.8 },
    { id: 'bj-bjn', name: '北京南站', center: { lat: 39.8651, lng: 116.3788 }, radiusKm: 2.6 },
    { id: 'bj-wj', name: '望京', center: { lat: 39.9985, lng: 116.4736 }, radiusKm: 2.8 },
    { id: 'bj-ayc', name: '奥林匹克公园', center: { lat: 40.0029, lng: 116.3917 }, radiusKm: 2.6 },
    { id: 'bj-fzx', name: '城市副中心', center: { lat: 39.9045, lng: 116.6952 }, radiusKm: 3.8 },
  ],
  guangzhou: [
    { id: 'gz-gyq', name: '公园前', center: { lat: 23.1281, lng: 113.2589 }, radiusKm: 2.0 },
    { id: 'gz-zjxc', name: '珠江新城', center: { lat: 23.122, lng: 113.3158 }, radiusKm: 2.2 },
    { id: 'gz-gzn', name: '广州南站', center: { lat: 22.9891, lng: 113.2692 }, radiusKm: 3.4 },
    { id: 'gz-pz', name: '琶洲会展', center: { lat: 23.1008, lng: 113.3627 }, radiusKm: 2.6 },
    { id: 'gz-by', name: '白云新城', center: { lat: 23.1887, lng: 113.2712 }, radiusKm: 2.8 },
    { id: 'gz-dxc', name: '大学城', center: { lat: 23.0518, lng: 113.3897 }, radiusKm: 3.2 },
  ],
  shenzhen: [
    { id: 'sz-smzx', name: '市民中心', center: { lat: 22.5464, lng: 114.0545 }, radiusKm: 2.0 },
    { id: 'sz-lh', name: '罗湖口岸', center: { lat: 22.5345, lng: 114.1121 }, radiusKm: 2.2 },
    { id: 'sz-szn', name: '深圳北站', center: { lat: 22.6097, lng: 114.0294 }, radiusKm: 3.0 },
    { id: 'sz-kjy', name: '高新科技园', center: { lat: 22.5403, lng: 113.9522 }, radiusKm: 2.6 },
    { id: 'sz-qhw', name: '前海湾', center: { lat: 22.5361, lng: 113.8981 }, radiusKm: 3.0 },
    { id: 'sz-bazx', name: '宝安中心', center: { lat: 22.5553, lng: 113.8841 }, radiusKm: 2.8 },
  ],
  chengdu: [
    { id: 'cd-tfgc', name: '天府广场', center: { lat: 30.6599, lng: 104.0639 }, radiusKm: 2.0 },
    { id: 'cd-cxl', name: '春熙路', center: { lat: 30.6592, lng: 104.0753 }, radiusKm: 2.0 },
    { id: 'cd-cdd', name: '成都东客站', center: { lat: 30.6299, lng: 104.1419 }, radiusKm: 3.0 },
    { id: 'cd-gx', name: '高新金融城', center: { lat: 30.5792, lng: 104.0672 }, radiusKm: 2.8 },
    { id: 'cd-xp', name: '犀浦枢纽', center: { lat: 30.7618, lng: 103.9634 }, radiusKm: 3.2 },
    { id: 'cd-sl', name: '双流机场', center: { lat: 30.5784, lng: 103.9547 }, radiusKm: 3.4 },
  ],
  chongqing: [
    { id: 'cq-jfb', name: '解放碑', center: { lat: 29.5601, lng: 106.5734 }, radiusKm: 2.0 },
    { id: 'cq-gyq', name: '观音桥', center: { lat: 29.5759, lng: 106.5312 }, radiusKm: 2.2 },
    { id: 'cq-cqb', name: '重庆北站', center: { lat: 29.6098, lng: 106.5495 }, radiusKm: 3.0 },
    { id: 'cq-spb', name: '沙坪坝', center: { lat: 29.5579, lng: 106.4563 }, radiusKm: 2.8 },
    { id: 'cq-np', name: '南坪商圈', center: { lat: 29.5276, lng: 106.5701 }, radiusKm: 2.6 },
    { id: 'cq-cqx', name: '重庆西站', center: { lat: 29.5008, lng: 106.4357 }, radiusKm: 3.2 },
  ],
  hangzhou: [
    { id: 'hz-wlgc', name: '武林广场', center: { lat: 30.2747, lng: 120.1596 }, radiusKm: 2.0 },
    { id: 'hz-qjxc', name: '钱江新城', center: { lat: 30.2617, lng: 120.2131 }, radiusKm: 2.4 },
    { id: 'hz-hzd', name: '杭州东站', center: { lat: 30.2912, lng: 120.2127 }, radiusKm: 3.0 },
    { id: 'hz-bj', name: '滨江高新', center: { lat: 30.2072, lng: 120.2116 }, radiusKm: 3.0 },
    { id: 'hz-wlkjc', name: '未来科技城', center: { lat: 30.2784, lng: 119.9922 }, radiusKm: 3.5 },
    { id: 'hz-xs', name: '钱江世纪城', center: { lat: 30.2367, lng: 120.2448 }, radiusKm: 3.0 },
  ],
  wuhan: [
    { id: 'wh-jhl', name: '江汉路', center: { lat: 30.5821, lng: 114.287 }, radiusKm: 2.2 },
    { id: 'wh-hk', name: '汉口火车站', center: { lat: 30.6217, lng: 114.2494 }, radiusKm: 2.6 },
    { id: 'wh-gg', name: '光谷广场', center: { lat: 30.5083, lng: 114.3929 }, radiusKm: 2.6 },
    { id: 'wh-wcz', name: '武昌火车站', center: { lat: 30.5284, lng: 114.3168 }, radiusKm: 2.6 },
    { id: 'wh-whz', name: '武汉火车站', center: { lat: 30.6069, lng: 114.4242 }, radiusKm: 3.2 },
    { id: 'wh-wjw', name: '王家湾', center: { lat: 30.5582, lng: 114.2054 }, radiusKm: 2.8 },
  ],
  nanjing: [
    { id: 'nj-xjk', name: '新街口', center: { lat: 32.0419, lng: 118.7841 }, radiusKm: 2.0 },
    { id: 'nj-njz', name: '南京站', center: { lat: 32.0869, lng: 118.7971 }, radiusKm: 2.4 },
    { id: 'nj-njn', name: '南京南站', center: { lat: 31.9693, lng: 118.7979 }, radiusKm: 3.0 },
    { id: 'nj-yt', name: '河西元通', center: { lat: 31.9953, lng: 118.7209 }, radiusKm: 2.6 },
    { id: 'nj-xxk', name: '仙林中心', center: { lat: 32.1045, lng: 118.9261 }, radiusKm: 3.2 },
    { id: 'nj-jb', name: '江北核心区', center: { lat: 32.0785, lng: 118.6788 }, radiusKm: 3.4 },
  ],
};

const RIDERSHIP_LADDER = [
  5000, 10000, 18000, 30000, 48000, 70000, 100000, 140000, 200000,
];

function buildAdjacencyMap(
  lines: MetroLine[],
  stations: Record<string, MetroStation>
): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    for (const runIds of opRuns) {
      for (let i = 0; i < runIds.length - 1; i += 1) {
        const a = runIds[i];
        const b = runIds[i + 1];
        if (!adj.has(a)) adj.set(a, new Set());
        if (!adj.has(b)) adj.set(b, new Set());
        adj.get(a)!.add(b);
        adj.get(b)!.add(a);
      }
    }
  }
  return adj;
}

export function evaluateZonePairConnectivity(
  zoneA: CityLandmarkZone,
  zoneB: CityLandmarkZone,
  lines: MetroLine[],
  stations: Record<string, MetroStation>
): { coveredA: boolean; coveredB: boolean; connected: boolean } {
  const adj = buildAdjacencyMap(lines, stations);
  const inA: string[] = [];
  const inB = new Set<string>();

  for (const st of Object.values(stations)) {
    if (!adj.has(st.id)) continue;
    const distA = haversineDistanceMeters(st.position, zoneA.center) / 1000;
    const distB = haversineDistanceMeters(st.position, zoneB.center) / 1000;
    if (distA <= zoneA.radiusKm) inA.push(st.id);
    if (distB <= zoneB.radiusKm) inB.add(st.id);
  }

  const coveredA = inA.length > 0;
  const coveredB = inB.size > 0;
  if (!coveredA || !coveredB) {
    return { coveredA, coveredB, connected: false };
  }

  const visited = new Set<string>(inA);
  const queue = [...inA];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (inB.has(cur)) {
      return { coveredA: true, coveredB: true, connected: true };
    }
    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return { coveredA, coveredB, connected: false };
}

export function computeMaxSingleLineDailyRidership(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation
): number {
  const lineCountAtStation: Record<string, number> = {};
  const operationalStationsByLine = new Map<string, Set<string>>();

  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    if (opRuns.length === 0) continue;
    const uniq = new Set(opRuns.flat());
    operationalStationsByLine.set(line.id, uniq);
    for (const sid of uniq) {
      lineCountAtStation[sid] = (lineCountAtStation[sid] ?? 0) + 1;
    }
  }

  let best = 0;
  for (const line of lines) {
    const uniq = operationalStationsByLine.get(line.id);
    if (!uniq || uniq.size < 2) continue;
    let sum = 0;
    for (const sid of uniq) {
      const flow = odEvaluation.stations[sid];
      if (!flow) continue;
      const share = 1 / Math.max(1, lineCountAtStation[sid] ?? 1);
      sum += (flow.dailyBoardings + flow.transferVolume * 0.5) * share;
    }
    best = Math.max(best, Math.round(sum));
  }
  return best;
}

export function pickZonePairMission(
  cityPreset: CityPresetId,
  stage: number,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  excludePairIds: Set<string>,
  currentDay = 1
): CityMission | null {
  const zones = CITY_LANDMARK_ZONES[cityPreset] ?? [];
  if (zones.length < 2) return null;

  const candidates: Array<{
    a: CityLandmarkZone;
    b: CityLandmarkZone;
    score: number;
    distKm: number;
  }> = [];

  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      const a = zones[i];
      const b = zones[j];
      const pairKey = `${a.id}::${b.id}`;
      if (excludePairIds.has(pairKey)) continue;

      const conn = evaluateZonePairConnectivity(a, b, lines, stations);
      if (conn.connected) continue;

      const distKm = haversineDistanceMeters(a.center, b.center) / 1000;
      let score = 0;
      // 优先挑选一端已进入既有线网或临近中心、另一端待拓展的真实规划走廊
      if (conn.coveredA !== conn.coveredB) score += 40;
      else if (conn.coveredA && conn.coveredB) score += 25;
      score += Math.max(0, 22 - Math.abs(distKm - (6 + stage * 2.5)));

      candidates.push({ a, b, score, distKm });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((x, y) => y.score - x.score);
  const chosen = candidates[0];
  const deadlineDay = currentDay + 3;
  const rewardYi = Number(
    Math.min(10.5, 4.0 + stage * 0.85 + chosen.distKm * 0.14).toFixed(2)
  );

  return {
    id: `m-zone-${stage}-${chosen.a.id}-${chosen.b.id}-d${currentDay}`,
    stage,
    kind: 'connect_zones',
    title: `3日内连通「${chosen.a.name}」与「${chosen.b.name}」`,
    subtitle: `在两片区 ${chosen.a.radiusKm}/${chosen.b.radiusKm}km 范围内设站并贯通（第 ${deadlineDay} 日前达成）`,
    rewardYi,
    scoreBonus: 5,
    reputationBonus: 5,
    deadlineDay,
    zoneA: chosen.a,
    zoneB: chosen.b,
    targetValue: 1,
  };
}

function pickLineRidershipMission(
  stage: number,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation
): CityMission {
  const currentMax = computeMaxSingleLineDailyRidership(
    lines,
    stations,
    odEvaluation
  );
  const desired = Math.max(5000, currentMax * 1.45);
  let target =
    RIDERSHIP_LADDER.find((v) => v >= desired) ??
    Math.ceil(desired / 25000) * 25000;

  // 若当前网络刚起步，阶段 1 目标控制在易达成范围
  if (stage === 1 && currentMax < 3500) {
    target = 5000;
  }

  const rewardYi = Number(
    Math.min(10.5, 3.0 + stage * 0.9 + target / 25000).toFixed(2)
  );

  return {
    id: `m-flow-${stage}-${target}`,
    stage,
    kind: 'line_ridership',
    title: `单线日客流达到 ${target.toLocaleString('zh-CN')} 人次`,
    subtitle: '加密核心走廊与换乘衔接以提升单线客运吸引力',
    rewardYi,
    scoreBonus: 4,
    reputationBonus: 4,
    targetValue: target,
  };
}

function pickCommuteTimeMission(
  stage: number,
  odEvaluation: NetworkOdEvaluation
): CityMission {
  const cur = odEvaluation.avgCommuteMinutes;
  const target =
    cur <= 0
      ? 28
      : Math.max(18, Math.min(32, Math.floor(cur - Math.max(1.8, cur * 0.08))));
  const rewardYi = Number(Math.min(9.5, 3.8 + stage * 0.8).toFixed(2));

  return {
    id: `m-commute-${stage}-${target}`,
    stage,
    kind: 'avg_commute_time',
    title: `将全网平均通勤时间压至 ${target} 分钟内`,
    subtitle: '启用同台换乘、跨线贯通或大站快车缩短长途耗时',
    rewardYi,
    scoreBonus: 5,
    reputationBonus: 4,
    targetValue: target,
  };
}

function createStableStreakMission(stage: number): CityMission {
  const rewardYi = Number(Math.min(9.0, 3.8 + stage * 0.75).toFixed(2));
  return {
    id: `m-streak-${stage}`,
    stage,
    kind: 'stable_profit_streak',
    title: '连续 3 日保持正收益且站台不爆满',
    subtitle: '维持日净收益 > 0 万元，且全网各站候车均不出现过载',
    rewardYi,
    scoreBonus: 6,
    reputationBonus: 5,
    targetValue: 3,
  };
}

export function generateStageMissions(
  cityPreset: CityPresetId,
  stage: number,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  isCustomCity = false,
  currentDay = 1
): CityMission[] {
  const list: CityMission[] = [];
  const usedPairs = new Set<string>();

  if (!isCustomCity) {
    const primaryZoneMission = pickZonePairMission(
      cityPreset,
      stage,
      lines,
      stations,
      usedPairs,
      currentDay
    );
    if (
      primaryZoneMission &&
      primaryZoneMission.zoneA &&
      primaryZoneMission.zoneB
    ) {
      usedPairs.add(
        `${primaryZoneMission.zoneA.id}::${primaryZoneMission.zoneB.id}`
      );
      list.push(primaryZoneMission);
    }
  }

  if (stage >= 2 && stage % 3 === 2) {
    list.push(pickCommuteTimeMission(stage, odEvaluation));
  } else if (stage >= 2 && stage % 3 === 0) {
    list.push(createStableStreakMission(stage));
  } else {
    list.push(pickLineRidershipMission(stage, lines, stations, odEvaluation));
  }

  if (list.length < 2) {
    if (odEvaluation.connectedStationCount >= 4) {
      list.push(pickCommuteTimeMission(stage, odEvaluation));
    } else {
      list.push(createStableStreakMission(stage));
    }
  }

  return list.slice(0, 2);
}

export function evaluateMissions(
  missions: CityMission[],
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  stableProfitStreakDays: number
): CityMissionEvaluation[] {
  const maxLineFlow = computeMaxSingleLineDailyRidership(
    lines,
    stations,
    odEvaluation
  );

  return missions.map((mission) => {
    if (mission.kind === 'connect_zones' && mission.zoneA && mission.zoneB) {
      const status = evaluateZonePairConnectivity(
        mission.zoneA,
        mission.zoneB,
        lines,
        stations
      );
      const currentValue = status.connected
        ? 1
        : status.coveredA || status.coveredB
        ? 0.5
        : 0;
      const progressLabel = status.connected
        ? '已贯通'
        : status.coveredA
        ? `${mission.zoneA.name} 已覆盖`
        : status.coveredB
        ? `${mission.zoneB.name} 已覆盖`
        : '待连接 0/2';

      return {
        mission,
        currentValue,
        targetValue: 1,
        progressLabel,
        completed: status.connected,
      };
    }

    if (mission.kind === 'line_ridership') {
      const completed = maxLineFlow >= mission.targetValue;
      return {
        mission,
        currentValue: Math.min(maxLineFlow, mission.targetValue),
        targetValue: mission.targetValue,
        progressLabel: `${maxLineFlow.toLocaleString('zh-CN')} / ${mission.targetValue.toLocaleString('zh-CN')}`,
        completed,
      };
    }

    if (mission.kind === 'avg_commute_time') {
      const avgMin = odEvaluation.avgCommuteMinutes;
      const hasFlow =
        odEvaluation.connectedStationCount >= 2 &&
        odEvaluation.totalDailyRidership > 0 &&
        avgMin > 0;
      const completed = hasFlow && avgMin <= mission.targetValue;
      const pctValue = completed
        ? 100
        : hasFlow
        ? Math.max(
            12,
            Math.min(96, Math.round((mission.targetValue / avgMin) * 100))
          )
        : 0;
      return {
        mission,
        currentValue: pctValue,
        targetValue: 100,
        progressLabel: hasFlow
          ? `${avgMin.toFixed(1)} / ≤${mission.targetValue} 分`
          : '待形成客流',
        completed,
      };
    }

    const clampedDays = Math.min(mission.targetValue, stableProfitStreakDays);
    return {
      mission,
      currentValue: clampedDays,
      targetValue: mission.targetValue,
      progressLabel: `${clampedDays} / ${mission.targetValue} 日`,
      completed: clampedDays >= mission.targetValue,
    };
  });
}

export function createInitialCityGameplayState(
  cityPreset: CityPresetId,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  currentTotalMinute: number,
  isCustomCity = false
): CityGameplayState {
  const currentDay = Math.floor(currentTotalMinute / 1440) + 1;
  return {
    cityPreset,
    stage: 1,
    missions: generateStageMissions(
      cityPreset,
      1,
      lines,
      stations,
      odEvaluation,
      isCustomCity,
      currentDay
    ),
    stableProfitStreakDays: 0,
    lastEvaluatedDay: currentDay,
    operationScore: 85,
    cityReputation: 78,
    completedCount: 0,
    totalBonusEarnedYi: 0,
    activeEvent: null,
    nextEventTriggerTotalMinute: currentTotalMinute + 200,
  };
}

/**
 * 在不修改基础候车公式的前提下，叠加当前突发客流事件对目标车站的瞬时进站冲击。
 * 加密发车间隔、加开小交路或启用大站快车（停靠该站）都会直接降低 combinedHeadwayMin，从而快速消减滞留人群。
 */
export function applySurgeEventToStationWaiting(
  baseWaiting: Record<string, StationWaitingMetrics>,
  activeEvent: ActiveSurgeEvent | null,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  depots?: Record<string, MetroDepot>,
  realism?: Partial<RealismConfig>
): Record<string, StationWaitingMetrics> {
  if (!activeEvent) return baseWaiting;
  const st = stations[activeEvent.stationId];
  const base = baseWaiting[activeEvent.stationId];
  if (!st || !base) return baseWaiting;

  const servingTimings = lines
    .flatMap((l) => computeLineSectionTimings(l, stations, lines, realism, depots))
    .filter((timing) => {
      if (timing.stopStationIds && timing.stopStationIds.length > 0) {
        return timing.stopStationIds.includes(activeEvent.stationId);
      }
      return timing.legs.some(
        (leg) =>
          leg.fromId === activeEvent.stationId ||
          leg.toId === activeEvent.stationId
      );
    });

  if (servingTimings.length === 0) return baseWaiting;

  const trainsPerHourSum = servingTimings.reduce(
    (sum, t) => sum + 60 / Math.max(1.2, t.headwayMinutes),
    0
  );
  const combinedHeadwayMin = 60 / Math.max(1, trainsPerHourSum);
  const extraWaiting = Math.round(
    activeEvent.extraBoardingPerMin * combinedHeadwayMin * 0.9
  );
  const waitingPax = base.waitingPax + extraWaiting;
  const distinctLineCount = new Set(servingTimings.map((t) => t.lineId)).size;
  const comfortCapacity = getStationComfortCapacity(st, distinctLineCount);
  const crowdingRatio = waitingPax / comfortCapacity;

  const status =
    crowdingRatio >= 0.9
      ? 'overloaded'
      : crowdingRatio >= 0.62
      ? 'busy'
      : 'normal';

  return {
    ...baseWaiting,
    [activeEvent.stationId]: {
      waitingPax,
      crowdingRatio,
      status,
    },
  };
}

function getStationLineCount(
  stationId: string,
  lines: MetroLine[],
  stations: Record<string, MetroStation>
): number {
  let count = 0;
  for (const line of lines) {
    const runs = getLineOperationalRuns(line, stations);
    if (runs.some((r) => r.includes(stationId))) {
      count += 1;
    }
  }
  return count;
}

export function pickRandomSurgeEvent(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  currentTotalMinute: number
): ActiveSurgeEvent | null {
  const connectedIds = new Set<string>();
  const terminalIds = new Set<string>();
  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    for (const run of opRuns) {
      terminalIds.add(run[0]);
      terminalIds.add(run[run.length - 1]);
      for (const sid of run) {
        if (stations[sid]) connectedIds.add(sid);
      }
    }
  }
  const connectedStations = Array.from(connectedIds)
    .map((id) => stations[id])
    .filter(Boolean);
  if (connectedStations.length < 2) return null;

  const templates: Array<{
    type: RandomSurgeEventType;
    title: string;
    makeDesc: (name: string) => string;
    durationMinutes: number;
    intensity: number;
    bonusYi: number;
    scoreBonus: number;
    pickStation: () => MetroStation;
  }> = [
    {
      type: 'concert_dispersal',
      title: '大型演唱会散场',
      makeDesc: (name) =>
        `周边大型演唱会散场，大批观众集中涌向「${name}」进站乘车`,
      durationMinutes: 150,
      intensity: 0.19,
      bonusYi: 2.2,
      scoreBonus: 4,
      pickStation: () => {
        const civic = connectedStations.filter((s) =>
          /(?:体育|广场|公园|中心|世界|剧院|大学|湖|碑|塔|新天地)/.test(
            `${s.name} ${s.namingContext?.nearbyContext ?? ''}`
          )
        );
        const pool = civic.length > 0 ? civic : connectedStations;
        return pool[Math.floor(Math.random() * pool.length)];
      },
    },
    {
      type: 'hsr_wave',
      title: '高铁枢纽晚点集中到达',
      makeDesc: (name) =>
        `多趟晚点高铁动车组集中到达换乘，导致「${name}」短时客流骤增`,
      durationMinutes: 160,
      intensity: 0.21,
      bonusYi: 2.6,
      scoreBonus: 5,
      pickStation: () => {
        const hubs = connectedStations.filter((s) =>
          /(?:火车|高铁|南站|北站|西站|东站|枢纽|口岸|罗湖|汉口|武昌|虹桥|机场)/.test(
            `${s.name} ${s.namingContext?.nearbyContext ?? ''}`
          )
        );
        if (hubs.length > 0) {
          return hubs[Math.floor(Math.random() * hubs.length)];
        }
        const terminals = connectedStations.filter((s) =>
          terminalIds.has(s.id)
        );
        const pool = terminals.length > 0 ? terminals : connectedStations;
        return pool[Math.floor(Math.random() * pool.length)];
      },
    },
    {
      type: 'extreme_weather',
      title: '暴雨导致地面交通瘫痪',
      makeDesc: (name) =>
        `强降雨致地面公交接驳瘫痪，通勤客流集中转乘涌入「${name}」`,
      durationMinutes: 180,
      intensity: 0.18,
      bonusYi: 2.4,
      scoreBonus: 5,
      pickStation: () => {
        const surfaceOrElevated = connectedStations.filter(
          (s) => s.alignment === 'elevated' || s.alignment === 'at-grade'
        );
        const pool =
          surfaceOrElevated.length > 0 ? surfaceOrElevated : connectedStations;
        return pool[Math.floor(Math.random() * pool.length)];
      },
    },
  ];

  const tpl = templates[Math.floor(Math.random() * templates.length)];
  const targetStation = tpl.pickStation();
  const servingCount = Math.max(
    1,
    getStationLineCount(targetStation.id, lines, stations)
  );
  const comfortCapacity = getStationComfortCapacity(targetStation, servingCount);
  const extraBoardingPerMin = Math.round(comfortCapacity * tpl.intensity);

  return {
    id: `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    type: tpl.type,
    title: tpl.title,
    description: tpl.makeDesc(targetStation.name),
    stationId: targetStation.id,
    stationName: targetStation.name,
    startedTotalMinute: currentTotalMinute,
    durationMinutes: tpl.durationMinutes,
    extraBoardingPerMin,
    overloadedMinutes: 0,
    severePenaltyApplied: false,
    bonusYi: tpl.bonusYi,
    scoreBonus: tpl.scoreBonus,
  };
}
