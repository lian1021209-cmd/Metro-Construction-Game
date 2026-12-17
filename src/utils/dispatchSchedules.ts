import type {
  MetroLine,
  MetroStation,
  ShortTurnRatio,
} from '../types/metro';
import { getLineOperationalRuns, isSectionLoop } from './lineSections';

export type DispatchServiceRole = 'normal' | 'short-turn' | 'express';

export interface ResolvedShortTurnRun {
  startStationId: string;
  endStationId: string;
  shortRunIds: string[];
  ratio: ShortTurnRatio;
  /** 小交路运力/发车权重占总配车比例 (0~1) */
  shortFleetShare: number;
  /** 覆盖的无向区间集合 (`minId<->maxId`) */
  coveredPairKeys: Set<string>;
}

export interface ResolvedExpressRun {
  expressStopIds: Set<string>;
  orderedStopIndices: number[];
  skippedStationIds: string[];
  /** 至少跳过 1 座中间站且保留至少 2 座停靠站时才真正生效 */
  isEffective: boolean;
}

export interface FleetDispatchSplit {
  mainLocalFleet: number;
  expressFleet: number;
  shortFleet: number;
  totalFleet: number;
}

export const SHORT_TURN_RATIO_META: Record<
  ShortTurnRatio,
  { label: string; shortShare: number; mainWeight: number; shortWeight: number }
> = {
  '1:1': { label: '1:1（均衡加密）', shortShare: 0.5, mainWeight: 1, shortWeight: 1 },
  '2:1': { label: '2:1（大交路为主）', shortShare: 1 / 3, mainWeight: 2, shortWeight: 1 },
  '1:2': { label: '1:2（主攻核心段）', shortShare: 2 / 3, mainWeight: 1, shortWeight: 2 },
};

const MAJOR_HUB_REGEX =
  /(?:火车站|高铁站|动车站|南站|北站|西站|东站|枢纽|机场|虹桥|白云|宝安|双流|天府|江北|萧山|航站楼|人民广场|陆家嘴|世纪大道|国贸|金融|CBD|市民中心|会展中心|体育西|珠江新城|春熙|解放碑|武林|五一广场|徐家汇|静安寺|中关村|王府井|西单|城市中心|市政府|中央公园|客运|交通中心|广场)/;

export function makeUndirectedPairKey(a: string, b: string): string {
  return a < b ? `${a}<->${b}` : `${b}<->${a}`;
}

export function isMajorHubStation(station: MetroStation | undefined): boolean {
  if (!station) return false;
  if (station.platformType === 'stacked') return true;
  const text = `${station.name} ${station.namingContext?.nearbyContext ?? ''}`;
  return MAJOR_HUB_REGEX.test(text);
}

export function computeOperationalLineIdsByStation(
  allLines: MetroLine[],
  stations: Record<string, MetroStation>
): Record<string, Set<string>> {
  const map: Record<string, Set<string>> = {};
  for (const line of allLines) {
    const opRuns = getLineOperationalRuns(line, stations);
    for (const runIds of opRuns) {
      for (const sid of runIds) {
        if (!stations[sid]) continue;
        if (!map[sid]) map[sid] = new Set<string>();
        map[sid].add(line.id);
      }
    }
  }
  return map;
}

export function resolveShortTurnForRun(
  runIds: string[],
  line: MetroLine
): ResolvedShortTurnRun | null {
  const plan = line.operationPlan?.shortTurn;
  if (!plan?.enabled) return null;
  const { startStationId, endStationId } = plan;
  if (!startStationId || !endStationId || startStationId === endStationId) {
    return null;
  }

  let shortRunIds: string[] = [];

  if (isSectionLoop(runIds)) {
    const core = runIds.slice(0, -1);
    if (core.length < 4) return null;
    const iA = core.indexOf(startStationId);
    const iB = core.indexOf(endStationId);
    if (iA < 0 || iB < 0) return null;

    const forwardSteps = (iB - iA + core.length) % core.length;
    const backwardSteps = (iA - iB + core.length) % core.length;

    if (forwardSteps <= backwardSteps) {
      if (forwardSteps < 1 || forwardSteps >= core.length) return null;
      for (let k = 0; k <= forwardSteps; k += 1) {
        shortRunIds.push(core[(iA + k) % core.length]);
      }
    } else {
      if (backwardSteps < 1 || backwardSteps >= core.length) return null;
      for (let k = 0; k <= backwardSteps; k += 1) {
        shortRunIds.push(core[(iB + k) % core.length]);
      }
    }
  } else {
    if (runIds.length < 3) return null;
    const iA = runIds.indexOf(startStationId);
    const iB = runIds.indexOf(endStationId);
    if (iA < 0 || iB < 0) return null;
    const minIdx = Math.min(iA, iB);
    const maxIdx = Math.max(iA, iB);
    // 必须严格短于完整运营区段，才是有效小交路
    if (maxIdx - minIdx < 1) return null;
    if (minIdx === 0 && maxIdx === runIds.length - 1) return null;
    shortRunIds = runIds.slice(minIdx, maxIdx + 1);
  }

  if (shortRunIds.length < 2) return null;

  const coveredPairKeys = new Set<string>();
  for (let i = 0; i < shortRunIds.length - 1; i += 1) {
    coveredPairKeys.add(
      makeUndirectedPairKey(shortRunIds[i], shortRunIds[i + 1])
    );
  }

  const ratio: ShortTurnRatio =
    plan.ratio === '2:1' || plan.ratio === '1:2' ? plan.ratio : '1:1';
  const shortFleetShare = SHORT_TURN_RATIO_META[ratio].shortShare;

  return {
    startStationId: shortRunIds[0],
    endStationId: shortRunIds[shortRunIds.length - 1],
    shortRunIds,
    ratio,
    shortFleetShare,
    coveredPairKeys,
  };
}

/**
 * 为尚未设置折返站的线路自动推荐一个合理的市区高客流小交路起讫区间
 */
export function suggestDefaultShortTurnEndpoints(
  runIds: string[],
  allLines: MetroLine[],
  stations: Record<string, MetroStation>
): { startStationId: string; endStationId: string } | null {
  const isLoop = isSectionLoop(runIds);
  const uniqueIds = isLoop ? runIds.slice(0, -1) : runIds;
  if (uniqueIds.length < 3) return null;

  const lineIdsByStation = computeOperationalLineIdsByStation(allLines, stations);
  const stationScore = (sid: string): number => {
    const transfers = lineIdsByStation[sid]?.size ?? 1;
    const hubBonus = isMajorHubStation(stations[sid]) ? 2 : 0;
    return transfers * 2 + hubBonus;
  };

  if (uniqueIds.length === 3) {
    const leftScore = stationScore(uniqueIds[0]) + stationScore(uniqueIds[1]);
    const rightScore = stationScore(uniqueIds[1]) + stationScore(uniqueIds[2]);
    return leftScore >= rightScore
      ? { startStationId: uniqueIds[0], endStationId: uniqueIds[1] }
      : { startStationId: uniqueIds[1], endStationId: uniqueIds[2] };
  }

  // 在长度 >= 4 的线路上，优先选取约占全长 50%~65% 且覆盖换乘站/枢纽站最多的子区间
  const minSpan = 2;
  const maxSpan = Math.max(minSpan, uniqueIds.length - 2);
  let bestPair = {
    startStationId: uniqueIds[1],
    endStationId: uniqueIds[uniqueIds.length - 2],
  };
  let bestScore = -1;

  for (let i = 0; i < uniqueIds.length - minSpan; i += 1) {
    for (
      let j = i + minSpan;
      j < uniqueIds.length && j - i <= maxSpan;
      j += 1
    ) {
      if (i === 0 && j === uniqueIds.length - 1) continue;
      let score = 0;
      for (let k = i; k <= j; k += 1) {
        score += stationScore(uniqueIds[k]);
      }
      // 略微偏好居中的区间
      const centerDist = Math.abs(
        (i + j) / 2 - (uniqueIds.length - 1) / 2
      );
      score -= centerDist * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestPair = {
          startStationId: uniqueIds[i],
          endStationId: uniqueIds[j],
        };
      }
    }
  }

  return bestPair;
}

export function resolveExpressStopsForRun(
  runIds: string[],
  allLines: MetroLine[],
  stations: Record<string, MetroStation>,
  precomputedLineIdsByStation?: Record<string, Set<string>>
): ResolvedExpressRun {
  const isLoop = isSectionLoop(runIds);
  const uniqueIds = isLoop ? runIds.slice(0, -1) : runIds;

  if (uniqueIds.length < 3) {
    return {
      expressStopIds: new Set(uniqueIds),
      orderedStopIndices: runIds.map((_, idx) => idx),
      skippedStationIds: [],
      isEffective: false,
    };
  }

  const lineIdsByStation =
    precomputedLineIdsByStation ??
    computeOperationalLineIdsByStation(allLines, stations);

  const anchorIds = new Set<string>();
  if (isLoop) {
    anchorIds.add(uniqueIds[0]);
    anchorIds.add(uniqueIds[Math.floor(uniqueIds.length / 2)]);
  } else {
    anchorIds.add(runIds[0]);
    anchorIds.add(runIds[runIds.length - 1]);
  }

  const expressStopIds = new Set<string>();
  for (const sid of uniqueIds) {
    const isAnchor = anchorIds.has(sid);
    const isInterchange = (lineIdsByStation[sid]?.size ?? 0) >= 2;
    const isHub = isMajorHubStation(stations[sid]);
    if (isAnchor || isInterchange || isHub) {
      expressStopIds.add(sid);
    }
  }

  const orderedStopIndices: number[] = [];
  for (let i = 0; i < runIds.length; i += 1) {
    if (expressStopIds.has(runIds[i])) {
      orderedStopIndices.push(i);
    }
  }

  const skippedStationIds = uniqueIds.filter((sid) => !expressStopIds.has(sid));
  const isEffective =
    expressStopIds.size >= 2 && skippedStationIds.length >= 1;

  return {
    expressStopIds,
    orderedStopIndices,
    skippedStationIds,
    isEffective,
  };
}

/**
 * 将区段总配车分配给大交路普通车、大站快车与小交路区间车：
 * - 始终保证普通慢车至少有 1 列（避免非枢纽小站断服）
 * - 开启小交路时按比例将核心运力拨给短区间，从而以同等/更少配车显著加密核心段发车间隔
 */
export function splitFleetForDispatch(
  baseTotalFleet: number,
  shortTurn: ResolvedShortTurnRun | null,
  expressEffective: boolean
): FleetDispatchSplit {
  const safeBase = Math.max(1, Math.min(40, Math.round(baseTotalFleet)));

  let mainFleet = safeBase;
  let shortFleet = 0;

  if (shortTurn) {
    if (safeBase < 2) {
      mainFleet = 1;
      shortFleet = 1;
    } else {
      shortFleet = Math.max(
        1,
        Math.min(safeBase - 1, Math.round(safeBase * shortTurn.shortFleetShare))
      );
      mainFleet = Math.max(1, safeBase - shortFleet);
    }
  }

  let mainLocalFleet = mainFleet;
  let expressFleet = 0;

  if (expressEffective) {
    if (mainFleet < 2) {
      mainLocalFleet = 1;
      expressFleet = 1;
    } else {
      expressFleet = Math.max(
        1,
        Math.min(mainFleet - 1, Math.round(mainFleet * 0.35))
      );
      mainLocalFleet = mainFleet - expressFleet;
    }
  }

  return {
    mainLocalFleet,
    expressFleet,
    shortFleet,
    totalFleet: mainLocalFleet + expressFleet + shortFleet,
  };
}

export function getLineScheduleTags(
  line: MetroLine,
  allLines: MetroLine[],
  stations: Record<string, MetroStation>
): string[] {
  const tags: string[] = [];
  const opRuns = getLineOperationalRuns(line, stations);

  const activeShortTurn = opRuns.some(
    (run) => resolveShortTurnForRun(run, line) !== null
  );
  if (activeShortTurn && line.operationPlan?.shortTurn) {
    tags.push(`大小交路 ${line.operationPlan.shortTurn.ratio}`);
  }

  if (line.operationPlan?.expressMode) {
    const precomputed = computeOperationalLineIdsByStation(allLines, stations);
    const hasEffectiveExpress = opRuns.some(
      (run) =>
        resolveExpressStopsForRun(run, allLines, stations, precomputed)
          .isEffective
    );
    tags.push(hasEffectiveExpress ? '含大站快车' : '快车待越行');
  }

  return tags;
}
