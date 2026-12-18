import type {
  GeoPoint,
  LiveTrainTelemetry,
  MetroDepot,
  MetroLine,
  MetroStation,
  PassengerItineraryLeg,
  RealismConfig,
  SegmentFault,
  StationDestinationRankItem,
  TrackedPassengerLiveState,
  TrackedPassengerPlan,
  TrainDownstreamDestination,
  TripPurpose,
} from '../types/metro';
import { resolveEffectiveRunFormation } from './formationSpecs';
import {
  analyzeSegmentCurveGeometry,
  haversineDistanceMeters,
  polylineLengthMeters,
  samplePolylinePointAndBearing,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  resolveLineSegmentMeta,
} from './lineSections';
import {
  computeDepthDiffTransferPenalty,
  computeStationEffectiveTransferPenaltyMin,
  getRollingStockSpec,
  isThroughServiceEnabledAtStation,
  resolveLineSpeedAndStock,
} from './lineStandards';
import {
  type LandUseCategory,
  type NetworkOdEvaluation,
  type StationLandUseProfile,
  undirectedSegmentKey,
} from './odFlowEngine';
import {
  computeLineSectionTimings,
  findActiveFaultOnSpan,
  getTimePeriodInfo,
  resolveLineHeadwayForPeriod,
  type SimPeriodLabel,
  type StationWaitingMetrics,
} from './trainSimulation';

const PEAK_HOUR_SHARE = 0.13;
const PEAK_DIRECTION_SHARE = 0.62;

const PURPOSE_PERSONA_POOL: Record<TripPurpose, string[]> = {
  通勤: ['園區上班族', '金融區白領', '軟體工程師', '商辦通勤客'],
  高鐵接駁: ['跨城差旅乘客', '高鐵轉乘旅客', '樞紐返程旅客', '商務出發客'],
  商業消費: ['商圈逛街訪客', '藝文展館遊客', '週末休閒市民', '餐飲聚會乘客'],
  返家: ['晚班歸家市民', '社區通勤住戶', '放學返家學生', '夜間歸途乘客'],
};

export function inferTripPurpose(
  originPrimary: LandUseCategory | undefined,
  destPrimary: LandUseCategory | undefined,
  periodLabel: SimPeriodLabel
): TripPurpose {
  if (destPrimary === 'hub' || originPrimary === 'hub') {
    return '高鐵接駁';
  }
  if (periodLabel === '晚高峰' && destPrimary === 'residential') {
    return '返家';
  }
  if (destPrimary === 'residential' && originPrimary !== 'residential') {
    return '返家';
  }
  if (destPrimary === 'business') {
    return '通勤';
  }
  if (destPrimary === 'civic') {
    return '商業消費';
  }
  if (periodLabel === '早高峰') {
    return '通勤';
  }
  return '商業消費';
}

export function computeStationTopDestinations(
  stationId: string,
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  periodLabel: SimPeriodLabel,
  limit = 5
): StationDestinationRankItem[] {
  const pairs = odEvaluation.topOdPairsByStation[stationId] ?? [];
  if (pairs.length === 0) return [];

  const originProfile: StationLandUseProfile | undefined =
    odEvaluation.stations[stationId]?.landUse;
  const stationBoardings =
    odEvaluation.stations[stationId]?.dailyBoardings ?? 0;

  const sortedByOutbound = [...pairs]
    .map((pair) => ({
      pair,
      trips: pair.outboundTrips > 0 ? pair.outboundTrips : Math.round(pair.totalTrips * 0.5),
    }))
    .filter((item) => item.trips > 0 && Boolean(stations[item.pair.partnerStationId]))
    .sort((a, b) => b.trips - a.trips);

  if (sortedByOutbound.length === 0) return [];

  const totalOutboundPool = Math.max(
    stationBoardings,
    sortedByOutbound.reduce((sum, item) => sum + item.trips, 0),
    1
  );

  return sortedByOutbound.slice(0, limit).map((item) => {
    const destId = item.pair.partnerStationId;
    const destSt = stations[destId];
    const destProfile = odEvaluation.stations[destId]?.landUse;
    const purpose = inferTripPurpose(
      originProfile?.primaryType,
      destProfile?.primaryType,
      periodLabel
    );
    const sharePercent = Math.min(
      99.9,
      Math.max(0.1, (item.trips / totalOutboundPool) * 100)
    );
    return {
      destinationId: destId,
      destinationName: destSt?.name ?? destId,
      outboundTrips: item.trips,
      sharePercent,
      purpose,
    };
  });
}

interface PathEdge {
  toNode: string;
  costMin: number;
  lineId: string;
  fromStationId: string;
  toStationId: string;
  rideMin: number;
  isTransfer?: boolean;
  transferStationId?: string;
  isThroughService?: boolean;
}

interface PathPrev {
  prevNode: string | null;
  edge?: PathEdge;
}

function findShortestMetroPath(args: {
  originId: string;
  destinationId: string;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  periodLabel: SimPeriodLabel;
  activeFaults?: SegmentFault[];
}): {
  legs: PassengerItineraryLeg[];
  totalWaitMin: number;
  totalRideMin: number;
  totalTransferMin: number;
  hasFaultOnPath: boolean;
} | null {
  const { originId, destinationId, lines, stations, periodLabel, activeFaults } =
    args;
  if (!stations[originId] || !stations[destinationId] || originId === destinationId) {
    return null;
  }

  const adj = new Map<string, PathEdge[]>();
  const ensureAdj = (node: string) => {
    let arr = adj.get(node);
    if (!arr) {
      arr = [];
      adj.set(node, arr);
    }
    return arr;
  };

  const linesAtStation = new Map<string, string[]>();
  const lineById = new Map(lines.map((l) => [l.id, l]));

  for (const line of lines) {
    const runs = getLineOperationalRuns(line, stations);
    if (runs.length === 0) continue;
    const hw = resolveLineHeadwayForPeriod(line, periodLabel);

    for (const runIds of runs) {
      for (const sid of runIds) {
        if (!stations[sid]) continue;
        const arr = linesAtStation.get(sid) ?? [];
        if (!arr.includes(line.id)) {
          arr.push(line.id);
          linesAtStation.set(sid, arr);
        }
      }

      for (let i = 0; i < runIds.length - 1; i += 1) {
        const a = runIds[i];
        const b = runIds[i + 1];
        const stA = stations[a];
        const stB = stations[b];
        if (!stA || !stB) continue;

        const meta = resolveLineSegmentMeta(line.segmentMeta, a, b);
        const curve = sampleSegmentCurve(stA.position, stB.position, meta.waypoints);
        const distM =
          curve.length > 2
            ? polylineLengthMeters(curve)
            : haversineDistanceMeters(stA.position, stB.position);
        const curveAnalysis = analyzeSegmentCurveGeometry(
          stA.position,
          stB.position,
          meta.waypoints,
          meta.designSpeedKmh
        );
        const fault = findActiveFaultOnSpan(activeFaults, line.id, a, b);
        const faultCap = fault?.speedCapKmh ?? Infinity;
        const effSpeedKmh = Math.min(curveAnalysis.effectiveSpeedKmh, faultCap);
        const speedMPerMin = (effSpeedKmh * 0.65 * 1000) / 60;
        const rideMin =
          distM / Math.max(200, speedMPerMin) +
          0.55 +
          (fault?.type === 'single-track-block'
            ? 2.4
            : fault?.type === 'track-intrusion'
            ? 2.9
            : 0);

        const nodeA = `${a}::${line.id}`;
        const nodeB = `${b}::${line.id}`;
        ensureAdj(nodeA).push({
          toNode: nodeB,
          costMin: rideMin + hw * 0.02,
          lineId: line.id,
          fromStationId: a,
          toStationId: b,
          rideMin,
        });
        ensureAdj(nodeB).push({
          toNode: nodeA,
          costMin: rideMin + hw * 0.02,
          lineId: line.id,
          fromStationId: b,
          toStationId: a,
          rideMin,
        });
      }
    }
  }

  for (const [sid, lineIds] of linesAtStation.entries()) {
    if (lineIds.length < 2) continue;
    const st = stations[sid];
    for (let i = 0; i < lineIds.length; i += 1) {
      for (let j = i + 1; j < lineIds.length; j += 1) {
        const lA = lineIds[i];
        const lB = lineIds[j];
        const isThrough = isThroughServiceEnabledAtStation(st, lA, lB);
        const penalty = computeStationEffectiveTransferPenaltyMin(st, lA, lB);
        const cost = isThrough ? 0.6 : penalty;
        ensureAdj(`${sid}::${lA}`).push({
          toNode: `${sid}::${lB}`,
          costMin: cost,
          lineId: lB,
          fromStationId: sid,
          toStationId: sid,
          rideMin: 0,
          isTransfer: true,
          transferStationId: sid,
          isThroughService: isThrough,
        });
        ensureAdj(`${sid}::${lB}`).push({
          toNode: `${sid}::${lA}`,
          costMin: cost,
          lineId: lA,
          fromStationId: sid,
          toStationId: sid,
          rideMin: 0,
          isTransfer: true,
          transferStationId: sid,
          isThroughService: isThrough,
        });
      }
    }
  }

  const originLines = linesAtStation.get(originId) ?? [];
  const destLines = linesAtStation.get(destinationId) ?? [];
  if (originLines.length === 0 || destLines.length === 0) return null;

  const dist = new Map<string, number>();
  const prev = new Map<string, PathPrev>();
  const visited = new Set<string>();
  const queue: Array<{ node: string; cost: number }> = [];

  for (const lid of originLines) {
    const startNode = `${originId}::${lid}`;
    const line = lineById.get(lid);
    const hw = line ? resolveLineHeadwayForPeriod(line, periodLabel) : 6;
    const startCost = Math.max(0.8, hw * 0.45);
    dist.set(startNode, startCost);
    prev.set(startNode, { prevNode: null });
    queue.push({ node: startNode, cost: startCost });
  }

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i].cost < queue[bestIdx].cost) bestIdx = i;
    }
    const cur = queue.splice(bestIdx, 1)[0];
    if (visited.has(cur.node)) continue;
    visited.add(cur.node);

    for (const edge of adj.get(cur.node) ?? []) {
      if (visited.has(edge.toNode)) continue;
      const nc = cur.cost + edge.costMin;
      const old = dist.get(edge.toNode);
      if (old === undefined || nc < old) {
        dist.set(edge.toNode, nc);
        prev.set(edge.toNode, { prevNode: cur.node, edge });
        queue.push({ node: edge.toNode, cost: nc });
      }
    }
  }

  let bestDestNode: string | null = null;
  let bestCost = Infinity;
  for (const lid of destLines) {
    const candidate = `${destinationId}::${lid}`;
    const c = dist.get(candidate);
    if (c !== undefined && c < bestCost) {
      bestCost = c;
      bestDestNode = candidate;
    }
  }
  if (!bestDestNode) return null;

  const edges: PathEdge[] = [];
  let cursor: string | null = bestDestNode;
  while (cursor) {
    const rec = prev.get(cursor);
    if (!rec || !rec.edge) break;
    edges.push(rec.edge);
    cursor = rec.prevNode;
  }
  edges.reverse();
  if (edges.length === 0) return null;

  // 合併連續同線區段為 PassengerItineraryLeg
  const legs: PassengerItineraryLeg[] = [];
  let hasFaultOnPath = false;

  for (const edge of edges) {
    if (edge.isTransfer) {
      const lastLeg = legs[legs.length - 1];
      if (lastLeg && edge.transferStationId) {
        const st = stations[edge.transferStationId];
        const penalty = computeStationEffectiveTransferPenaltyMin(
          st,
          lastLeg.lineId,
          edge.lineId
        );
        lastLeg.transferAfterStationId = edge.transferStationId;
        lastLeg.transferAfterStationName =
          st?.name ?? edge.transferStationId;
        lastLeg.transferWalkMinutes = edge.isThroughService ? 0.6 : penalty;
        lastLeg.isThroughService = edge.isThroughService;
      }
      continue;
    }

    if (
      findActiveFaultOnSpan(
        activeFaults,
        edge.lineId,
        edge.fromStationId,
        edge.toStationId
      )
    ) {
      hasFaultOnPath = true;
    }

    const line = lineById.get(edge.lineId);
    const hw = line ? resolveLineHeadwayForPeriod(line, periodLabel) : 6;
    const lastLeg = legs[legs.length - 1];
    if (
      lastLeg &&
      lastLeg.lineId === edge.lineId &&
      !lastLeg.transferAfterStationId
    ) {
      lastLeg.toId = edge.toStationId;
      lastLeg.toName = stations[edge.toStationId]?.name ?? edge.toStationId;
      lastLeg.stationIds.push(edge.toStationId);
      lastLeg.rideMinutes += edge.rideMin;
    } else {
      const prevTransfer = legs[legs.length - 1];
      const waitMin =
        prevTransfer?.isThroughService
          ? 0.4
          : Math.max(0.8, Math.min(5.5, hw * 0.45));
      legs.push({
        lineId: edge.lineId,
        lineName: line?.name ?? edge.lineId,
        lineColor: line?.color ?? '#0284c7',
        fromId: edge.fromStationId,
        fromName: stations[edge.fromStationId]?.name ?? edge.fromStationId,
        toId: edge.toStationId,
        toName: stations[edge.toStationId]?.name ?? edge.toStationId,
        stationIds: [edge.fromStationId, edge.toStationId],
        waitMinutes: waitMin,
        rideMinutes: edge.rideMin,
      });
    }
  }

  if (legs.length === 0) return null;

  const totalWaitMin = legs.reduce((s, l) => s + l.waitMinutes, 0);
  const totalRideMin = legs.reduce((s, l) => s + l.rideMinutes, 0);
  const totalTransferMin = legs.reduce(
    (s, l) => s + (l.transferWalkMinutes ?? 0),
    0
  );

  return {
    legs,
    totalWaitMin,
    totalRideMin,
    totalTransferMin,
    hasFaultOnPath,
  };
}

export function sampleTrackedPassengerPlan(args: {
  originId: string;
  preferredDestId?: string;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  stationWaiting: Record<string, StationWaitingMetrics>;
  currentSimTotalMinute: number;
  periodLabel: SimPeriodLabel;
  activeFaults?: SegmentFault[];
  initialPhaseProgress?: number; // 0 = 剛開始等車；>0 可預先模擬已進行中的乘客
}): TrackedPassengerPlan | null {
  const {
    originId,
    preferredDestId,
    lines,
    stations,
    odEvaluation,
    stationWaiting,
    currentSimTotalMinute,
    periodLabel,
    activeFaults,
    initialPhaseProgress = 0,
  } = args;

  const topDestinations = computeStationTopDestinations(
    originId,
    stations,
    odEvaluation,
    periodLabel,
    8
  );
  if (topDestinations.length === 0 && !preferredDestId) return null;

  let chosenDest = preferredDestId
    ? topDestinations.find((d) => d.destinationId === preferredDestId)
    : undefined;

  if (!chosenDest && preferredDestId && stations[preferredDestId]) {
    const destProfile = odEvaluation.stations[preferredDestId]?.landUse;
    const originProfile = odEvaluation.stations[originId]?.landUse;
    chosenDest = {
      destinationId: preferredDestId,
      destinationName: stations[preferredDestId].name,
      outboundTrips: 100,
      sharePercent: 10,
      purpose: inferTripPurpose(
        originProfile?.primaryType,
        destProfile?.primaryType,
        periodLabel
      ),
    };
  }

  if (!chosenDest && topDestinations.length > 0) {
    const totalWeight = topDestinations.reduce((s, d) => s + d.outboundTrips, 0);
    let r = Math.random() * Math.max(1, totalWeight);
    chosenDest = topDestinations[0];
    for (const item of topDestinations) {
      r -= item.outboundTrips;
      if (r <= 0) {
        chosenDest = item;
        break;
      }
    }
  }

  if (!chosenDest) return null;

  const path = findShortestMetroPath({
    originId,
    destinationId: chosenDest.destinationId,
    lines,
    stations,
    periodLabel,
    activeFaults,
  });
  if (!path) return null;

  const estimatedTotalMinutes = Number(
    (path.totalWaitMin + path.totalRideMin + path.totalTransferMin).toFixed(1)
  );

  let maxLoadFactor = 0;
  for (const leg of path.legs) {
    for (let i = 0; i < leg.stationIds.length - 1; i += 1) {
      const uKey = undirectedSegmentKey(
        leg.lineId,
        leg.stationIds[i],
        leg.stationIds[i + 1]
      );
      const lf = odEvaluation.segments[uKey]?.loadFactor ?? 0;
      if (lf > maxLoadFactor) maxLoadFactor = lf;
    }
  }

  const originWait = stationWaiting[originId];
  let score = 92;
  const reasons: string[] = [];

  const maxWalkMin = Math.max(
    0,
    ...path.legs.map((l) =>
      l.isThroughService ? 0 : l.transferWalkMinutes ?? 0
    )
  );
  const usedThrough = path.legs.some((l) => l.isThroughService);

  let hasDeepLongPassage = false;
  for (let i = 0; i < path.legs.length - 1; i += 1) {
    const leg = path.legs[i];
    const nextLeg = path.legs[i + 1];
    if (!leg.isThroughService && leg.transferAfterStationId) {
      const st = stations[leg.transferAfterStationId];
      if (
        computeDepthDiffTransferPenalty(st, leg.lineId, nextLeg.lineId)
          .isDeepLongPassage
      ) {
        hasDeepLongPassage = true;
      }
    }
  }

  if (maxWalkMin >= 6.5) {
    score -= 22;
    reasons.push('換乘太遠（出站步行久）');
  } else if (hasDeepLongPassage) {
    score -= 13;
    reasons.push('深埋長通道換乘');
  } else if (maxWalkMin >= 4.2) {
    score -= 11;
    reasons.push('通道換乘距離較長');
  } else if (usedThrough) {
    score += 4;
    reasons.push('跨線貫通免下車');
  } else if (maxWalkMin > 0 && maxWalkMin <= 2.2) {
    score += 3;
    reasons.push('同台快捷換乘');
  }

  if (
    odEvaluation.stations[originId]?.elevatedNoiseImpact ||
    odEvaluation.stations[chosenDest.destinationId]?.elevatedNoiseImpact
  ) {
    score -= 3;
    reasons.push('高架景觀微噪');
  }

  if (maxLoadFactor >= 0.95 || originWait?.status === 'overloaded') {
    score -= 23;
    reasons.push('車廂太擠');
  } else if (maxLoadFactor >= 0.75 || originWait?.status === 'busy') {
    score -= 9;
    reasons.push('尖峰人潮偏多');
  }

  if ((path.legs[0]?.waitMinutes ?? 0) >= 3.8) {
    score -= 10;
    reasons.push('候車時間偏長');
  }

  if (path.hasFaultOnPath) {
    score -= 14;
    reasons.push('受區間故障限速影響');
  }

  if (reasons.length === 0) {
    reasons.push(
      path.legs.length === 1 ? '一車直達順暢舒適' : '換乘銜接順暢'
    );
  }

  score = Math.max(18, Math.min(99, Math.round(score)));
  const satisfactionLabel: TrackedPassengerPlan['satisfactionLabel'] =
    score >= 80 ? '滿意' : score >= 58 ? '尚可' : '抱怨';

  const transferStationNames = path.legs
    .filter((l) => l.transferAfterStationName && !l.isThroughService)
    .map((l) => l.transferAfterStationName as string);

  const personaList = PURPOSE_PERSONA_POOL[chosenDest.purpose];
  const personaLabel =
    personaList[Math.floor(Math.random() * personaList.length)];

  const spawnOffset =
    initialPhaseProgress > 0
      ? Math.min(estimatedTotalMinutes * 0.72, estimatedTotalMinutes * initialPhaseProgress)
      : 0;

  return {
    id: `pax-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    personaLabel,
    originId,
    originName: stations[originId]?.name ?? originId,
    destinationId: chosenDest.destinationId,
    destinationName: chosenDest.destinationName,
    transferStationNames,
    purpose: chosenDest.purpose,
    legs: path.legs,
    estimatedTotalMinutes,
    spawnTotalMinute: currentSimTotalMinute - spawnOffset,
    satisfactionScore: score,
    satisfactionLabel,
    satisfactionReasons: reasons,
  };
}

export function buildStationSampledPassengers(args: {
  originId: string;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  stationWaiting: Record<string, StationWaitingMetrics>;
  currentSimTotalMinute: number;
  periodLabel: SimPeriodLabel;
  activeFaults?: SegmentFault[];
}): TrackedPassengerPlan[] {
  const topDests = computeStationTopDestinations(
    args.originId,
    args.stations,
    args.odEvaluation,
    args.periodLabel,
    3
  );
  const out: TrackedPassengerPlan[] = [];
  topDests.forEach((dest, idx) => {
    const plan = sampleTrackedPassengerPlan({
      ...args,
      preferredDestId: dest.destinationId,
      initialPhaseProgress: idx === 0 ? 0 : idx === 1 ? 0.14 : 0.34,
    });
    if (plan) out.push(plan);
  });
  return out;
}

export function evaluateTrackedPassengerLiveState(
  plan: TrackedPassengerPlan,
  currentSimTotalMinute: number,
  stations: Record<string, MetroStation>,
  lines: MetroLine[]
): TrackedPassengerLiveState {
  const elapsed = Math.max(0, currentSimTotalMinute - plan.spawnTotalMinute);
  const totalMin = Math.max(1, plan.estimatedTotalMinutes);
  const remainingMinutes = Math.max(0, Number((totalMin - elapsed).toFixed(1)));
  const progressPercent = Math.min(100, Math.round((elapsed / totalMin) * 100));
  const lineById = new Map(lines.map((l) => [l.id, l]));

  let cursor = elapsed;
  for (const leg of plan.legs) {
    if (cursor < leg.waitMinutes) {
      const waitLeft = Math.max(0.2, leg.waitMinutes - cursor);
      const st = stations[leg.fromId];
      return {
        status: '等車中',
        detailText: `於「${leg.fromName}」站台候車（預計 ${waitLeft.toFixed(
          1
        )} 分後上 ${leg.lineName}）`,
        progressPercent,
        remainingMinutes,
        currentStationId: leg.fromId,
        currentPosition: st?.position ?? { lat: 0, lng: 0 },
        activeLineName: leg.lineName,
        activeLineColor: leg.lineColor,
      };
    }
    cursor -= leg.waitMinutes;

    if (cursor < leg.rideMinutes) {
      const frac = Math.max(0, Math.min(1, cursor / Math.max(0.1, leg.rideMinutes)));
      const line = lineById.get(leg.lineId);
      const pts: GeoPoint[] = [];
      for (let i = 0; i < leg.stationIds.length - 1; i += 1) {
        const a = stations[leg.stationIds[i]];
        const b = stations[leg.stationIds[i + 1]];
        if (!a || !b) continue;
        const meta = line
          ? resolveLineSegmentMeta(line.segmentMeta, a.id, b.id)
          : undefined;
        const segCurve = sampleSegmentCurve(
          a.position,
          b.position,
          meta?.waypoints
        );
        if (i === 0) pts.push(...segCurve);
        else pts.push(...segCurve.slice(1));
      }
      const pos =
        pts.length >= 2
          ? samplePolylinePointAndBearing(pts, frac).position
          : stations[leg.fromId]?.position ?? { lat: 0, lng: 0 };

      const spanIdx = Math.min(
        Math.max(0, leg.stationIds.length - 2),
        Math.floor(frac * Math.max(1, leg.stationIds.length - 1))
      );
      const nextStopId =
        leg.stationIds[Math.min(leg.stationIds.length - 1, spanIdx + 1)];
      const nextStopName = stations[nextStopId]?.name ?? leg.toName;

      return {
        status: '乘車中',
        detailText: `搭乘 ${leg.lineName} 前往「${leg.toName}」（下站：${nextStopName}）`,
        progressPercent,
        remainingMinutes,
        currentPosition: pos,
        activeLineName: leg.lineName,
        activeLineColor: leg.lineColor,
      };
    }
    cursor -= leg.rideMinutes;

    if (leg.transferWalkMinutes && leg.transferWalkMinutes > 0) {
      if (cursor < leg.transferWalkMinutes) {
        const stId = leg.transferAfterStationId ?? leg.toId;
        const st = stations[stId];
        return {
          status: leg.isThroughService ? '乘車中' : '換乘步行中',
          detailText: leg.isThroughService
            ? `經「${leg.transferAfterStationName ?? leg.toName}」跨線直通運行中`
            : `於「${leg.transferAfterStationName ?? leg.toName}」站內換乘步行中`,
          progressPercent,
          remainingMinutes,
          currentStationId: stId,
          currentPosition: st?.position ?? { lat: 0, lng: 0 },
          activeLineName: leg.lineName,
          activeLineColor: leg.lineColor,
        };
      }
      cursor -= leg.transferWalkMinutes;
    }
  }

  const destSt = stations[plan.destinationId];
  return {
    status: '已抵達',
    detailText: `已順利抵達目的地「${plan.destinationName}」`,
    progressPercent: 100,
    remainingMinutes: 0,
    currentStationId: plan.destinationId,
    currentPosition: destSt?.position ?? { lat: 0, lng: 0 },
  };
}

export function computeLiveTrainTelemetry(args: {
  trainId: string;
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  simMinutes: number;
  realism?: Partial<RealismConfig>;
  depots?: Record<string, MetroDepot>;
  activeFaults?: SegmentFault[];
}): LiveTrainTelemetry | null {
  const {
    trainId,
    lines,
    stations,
    odEvaluation,
    simMinutes,
    realism,
    depots,
    activeFaults,
  } = args;

  const peakTide = realism?.peakTideFlow !== false;
  const period = getTimePeriodInfo(simMinutes, peakTide);
  if (period.isMaintenanceWindow) return null;

  for (const line of lines) {
    if (!trainId.startsWith(`${line.id}-r`)) continue;
    const opRuns = getLineOperationalRuns(line, stations);
    const timings = computeLineSectionTimings(
      line,
      stations,
      lines,
      realism,
      depots,
      period.periodLabel,
      activeFaults
    );
    const formationLimitEnabled = realism?.formationPlatformLimit !== false;
    const { rollingStockType } = resolveLineSpeedAndStock(line);
    const stockSpec = getRollingStockSpec(rollingStockType);

    for (const timing of timings) {
      if (timing.cycleMinutes <= 0 || timing.legs.length === 0) continue;
      const role = timing.serviceRole ?? 'normal';
      const rolePhaseShift =
        role === 'express' ? 0.37 : role === 'short-turn' ? 0.19 : 0;

      for (let k = 0; k < timing.fleetCount; k += 1) {
        const candidateId = `${line.id}-r${timing.sectionRunIndex}-${role}-t${k}`;
        if (candidateId !== trainId) continue;

        const runIds = opRuns[timing.sectionRunIndex] ?? [];
        const formInfo = resolveEffectiveRunFormation(
          line,
          runIds,
          stations,
          formationLimitEnabled
        );
        const capacityPax = Math.round(
          formInfo.effectiveSpec.capacityPax * stockSpec.capacityMultiplier
        );

        const offset =
          ((k + rolePhaseShift) / timing.fleetCount) * timing.cycleMinutes;
        let phase =
          (((simMinutes + offset) % timing.cycleMinutes) + timing.cycleMinutes) %
          timing.cycleMinutes;

        let activeLegIndex = 0;
        let isDwelling = false;
        let pos: GeoPoint = timing.legs[0].fromPos;
        let etaNextMinutes = 0.5;

        for (let lIdx = 0; lIdx < timing.legs.length; lIdx += 1) {
          const leg = timing.legs[lIdx];
          const legTotal = leg.rideMinutes + leg.dwellAtEndMinutes;
          if (phase <= legTotal) {
            activeLegIndex = lIdx;
            if (phase <= leg.rideMinutes) {
              const t = phase / Math.max(0.01, leg.rideMinutes);
              pos = samplePolylinePointAndBearing(leg.curvePoints, t).position;
              isDwelling = false;
              etaNextMinutes = Math.max(0.1, Number((leg.rideMinutes - phase).toFixed(1)));
            } else {
              pos = leg.toPos;
              isDwelling = true;
              etaNextMinutes = 0;
            }
            break;
          }
          phase -= legTotal;
        }

        const activeLeg = timing.legs[activeLegIndex];
        const nextStopIndex = isDwelling
          ? (activeLegIndex + 1) % timing.legs.length
          : activeLegIndex;
        const nextLeg = timing.legs[nextStopIndex];
        const nextStationId = nextLeg.toId;
        const nextStationName = stations[nextStationId]?.name ?? nextStationId;

        // 找出當前行車方向前方的其餘停靠站（直到折返換向或最多 8 站）
        const downstreamIds: string[] = [];
        const seenDownstream = new Set<string>();
        const startCursor = isDwelling ? activeLegIndex + 1 : activeLegIndex;
        let prevFrom = activeLeg.fromId;
        for (let step = 0; step < Math.min(10, timing.legs.length); step += 1) {
          const legCheck = timing.legs[(startCursor + step) % timing.legs.length];
          // 偵測折返端點（若折返回到前一站，表示方向已反轉）
          if (step > 0 && legCheck.toId === prevFrom) break;
          prevFrom = legCheck.fromId;
          if (!seenDownstream.has(legCheck.toId)) {
            seenDownstream.add(legCheck.toId);
            downstreamIds.push(legCheck.toId);
          }
        }
        if (downstreamIds.length === 0) {
          downstreamIds.push(nextStationId);
        }

        const terminusId = downstreamIds[downstreamIds.length - 1] ?? nextStationId;
        const terminusName = stations[terminusId]?.name ?? terminusId;

        // 依即時區間斷面客流與高峰係數推算車廂總載客量
        const uKey = undirectedSegmentKey(line.id, activeLeg.fromId, activeLeg.toId);
        const segFlow = odEvaluation.segments[uKey];
        const periodRatio = period.demandMultiplier / 1.85;
        const trainsPerHour = 60 / Math.max(1.2, timing.headwayMinutes);
        const roleShare =
          role === 'express' ? 0.34 : role === 'short-turn' ? 0.55 : 0.72;
        const hourlyDirectionalPax =
          (segFlow?.dailySectionFlow ?? 1200) *
          PEAK_HOUR_SHARE *
          PEAK_DIRECTION_SHARE *
          periodRatio *
          roleShare;
        const rawOnboard = Math.round(
          hourlyDirectionalPax / Math.max(1, trainsPerHour)
        );
        const onboardPax = Math.max(
          18,
          Math.min(Math.round(capacityPax * 1.28), rawOnboard)
        );
        const loadFactor = capacityPax > 0 ? onboardPax / capacityPax : 0;

        // 依前方各站日均出站與換乘權重分配車上乘客終點去向
        const currentOriginProfile =
          odEvaluation.stations[activeLeg.fromId]?.landUse;
        const weightedStops = downstreamIds.map((sid, idx) => {
          const stFlow = odEvaluation.stations[sid];
          const isTerminus = idx === downstreamIds.length - 1;
          const baseWeight =
            (stFlow?.dailyAlightings ?? 300) +
            (stFlow?.transferVolume ?? 0) * 0.45 +
            (isTerminus ? 650 : 120);
          return {
            sid,
            weight: Math.max(50, baseWeight),
            purpose: inferTripPurpose(
              currentOriginProfile?.primaryType,
              stFlow?.landUse.primaryType,
              period.periodLabel
            ),
          };
        });

        const totalWeight = weightedStops.reduce((s, w) => s + w.weight, 0);
        const rawDestinations: TrainDownstreamDestination[] = weightedStops.map(
          (w) => {
            const share = w.weight / Math.max(1, totalWeight);
            return {
              stationId: w.sid,
              stationName: stations[w.sid]?.name ?? w.sid,
              paxCount: Math.max(1, Math.round(onboardPax * share)),
              sharePercent: Math.max(1, Math.round(share * 1000) / 10),
              purpose: w.purpose,
            };
          }
        );

        const nextEntry = rawDestinations.find((d) => d.stationId === nextStationId);
        const alightingNextPax = isDwelling
          ? 0
          : Math.min(onboardPax, nextEntry?.paxCount ?? Math.round(onboardPax * 0.2));

        const downstreamDestinations = [...rawDestinations]
          .sort((a, b) => b.paxCount - a.paxCount)
          .slice(0, 5);

        return {
          trainId,
          lineId: line.id,
          lineName: line.name,
          lineColor: line.color,
          serviceRole: role,
          formationCode: formInfo.effectiveSpec.code,
          isDwelling,
          currentPosition: pos,
          currentStationName: isDwelling
            ? stations[activeLeg.toId]?.name ?? activeLeg.toId
            : undefined,
          fromStationName: stations[activeLeg.fromId]?.name ?? activeLeg.fromId,
          toStationName: stations[activeLeg.toId]?.name ?? activeLeg.toId,
          terminusName,
          nextStationId,
          nextStationName,
          etaNextMinutes,
          onboardPax,
          capacityPax,
          loadFactor,
          alightingNextPax,
          downstreamDestinations,
        };
      }
    }
  }

  return null;
}
