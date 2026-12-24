import type {
  CityPresetId,
  GeoPoint,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  RealismConfig,
  SegmentFault,
} from '../types/metro';
import { CITY_PRESETS } from '../data/defaultBlueprint';
import {
  computeOperationalLineIdsByStation,
  makeUndirectedPairKey,
  resolveExpressStopsForRun,
  resolveShortTurnForRun,
  splitFleetForDispatch,
} from './dispatchSchedules';
import { resolveEffectiveRunFormation } from './formationSpecs';
import {
  analyzeSegmentCurveGeometry,
  haversineDistanceMeters,
  polylineLengthMeters,
  sampleSegmentCurve,
} from './geometry';
import {
  getLineOperationalRuns,
  getLineUniqueStationIds,
  isSectionLoop,
  resolveLineSegmentMeta,
} from './lineSections';
import {
  computeExpressOvertakeQuality,
  computeLineDepotCapacity,
  computeStationEffectiveTransferPenaltyMin,
  computeTerminalTurnaroundMinutes,
  getRollingStockSpec,
  getRunMinHeadwayLimit,
  isThroughServiceEnabledAtStation,
  PSD_DWELL_SAVING_MIN,
  resolveLineSignaling,
  resolveLineSpeedAndStock,
} from './lineStandards';
import {
  computeNetworkPowerGrid,
  type NetworkPowerGridReport,
} from './powerGridEngine';
import { getStationTodMultiplier } from './todProsperity';
import {
  findActiveFaultOnSpan,
  resolveLineHeadwayForPeriod,
  type SimPeriodLabel,
} from './trainSimulation';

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
  /** 高架桥经过低繁荣/居住区产生的景观与噪音微弱负面影响 */
  elevatedNoiseImpact?: boolean;
  /** 站內瓶頸與設施品質造成的實收進站 / 排隊流失 / 漏票逃票 / 留存率 */
  servedBoardings?: number;
  queueLossPax?: number;
  fareLeakagePax?: number;
  retentionRate?: number;
  facilityQualityScore?: number;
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

export interface StationOdPairFlow {
  partnerStationId: string;
  outboundTrips: number;
  inboundTrips: number;
  totalTrips: number;
}

export interface NetworkOdEvaluation {
  stations: Record<string, StationOdFlow>;
  /** key: `${lineId}::${sortedA}<->${sortedB}` */
  segments: Record<string, SegmentOdFlow>;
  /** 各站點前幾大 OD 客流聯繫去向（依雙向總人次降序） */
  topOdPairsByStation: Record<string, StationOdPairFlow[]>;
  totalDailyRidership: number;
  connectedStationCount: number;
  avgCommuteMinutes: number;
  avgTransfersPerTrip: number;
  throughServiceTrips: number;
  transferStationCount: number;
  /** 全網人流品質彙總（留存率 / 排隊流失 / 漏票人次 / 平均設施品質） */
  networkRetentionRate?: number;
  totalQueueLossPax?: number;
  totalFareLeakagePax?: number;
  avgFacilityQuality?: number;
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
const THROUGH_SERVICE_PENALTY_MIN = 0.6;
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
  cityPreset: CityPresetId,
  customCityCenter?: GeoPoint | null
): StationLandUseProfile {
  const cityCenter = customCityCenter ?? CITY_PRESETS[cityPreset].center;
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
  expressSpanKeys?: string[];
  transferStationId?: string;
  isThroughService?: boolean;
  speedKmh?: number;
}

interface DijkstraPrev {
  prevNode: string | null;
  segmentKey?: string;
  expressSpanKeys?: string[];
  transferStationId?: string;
  isThroughService?: boolean;
  edgeMaxSpeedKmh?: number;
}

function surfaceTravelMinutes(directMeters: number): number {
  const walkMin = (directMeters * 1.24) / 75; // 4.5 km/h 步行 + 路网绕行
  const busMin = 6.5 + (directMeters * 1.28) / 270; // 16.2 km/h 地面公交 + 候车步行
  return Math.min(walkMin, busMin);
}

export interface EvaluateOdNetworkOptions {
  customCityCenter?: GeoPoint | null;
  realism?: Partial<RealismConfig>;
  simDay?: number;
  depots?: Record<string, MetroDepot>;
  substations?: Record<string, MetroSubstation>;
  powerReport?: NetworkPowerGridReport;
  timePeriodLabel?: SimPeriodLabel;
  activeFaults?: SegmentFault[];
}

/**
 * 计算全网写实 OD 客流与区间断面分配
 */
export function evaluateOdNetworkFlow(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  cityPreset: CityPresetId,
  opts?: EvaluateOdNetworkOptions
): NetworkOdEvaluation {
  const todEnabled = opts?.realism?.todGrowthEnabled !== false;
  const formationLimitEnabled = opts?.realism?.formationPlatformLimit !== false;
  const simDay = Math.max(1, opts?.simDay ?? 1);
  const rawPeriodLabel = opts?.timePeriodLabel ?? '平峰';
  const effectivePeriod: SimPeriodLabel =
    rawPeriodLabel === '夜間檢修' ? '平峰' : rawPeriodLabel;
  const activeFaults = opts?.activeFaults;
  const powerReport =
    opts?.powerReport ??
    (opts?.substations
      ? computeNetworkPowerGrid(
          lines,
          stations,
          opts.substations,
          opts.realism,
          opts.depots,
          effectivePeriod
        )
      : undefined);

  const lineIdsByStation = computeOperationalLineIdsByStation(lines, stations);
  const stationFlows: Record<string, StationOdFlow> = {};
  const landUseById: Record<string, StationLandUseProfile> = {};

  const simDayBonus = Math.min(0.12, Math.max(0, simDay - 1) * 0.012);

  const cityCenter = opts?.customCityCenter ?? CITY_PRESETS[cityPreset].center;
  const elevatedStationIds = new Set<string>();
  const nonElevatedStationIds = new Set<string>();
  for (const line of lines) {
    for (const runIds of getLineOperationalRuns(line, stations)) {
      for (let i = 0; i < runIds.length - 1; i += 1) {
        const a = runIds[i];
        const b = runIds[i + 1];
        const meta = resolveLineSegmentMeta(line.segmentMeta, a, b);
        if (meta.alignment === 'elevated') {
          elevatedStationIds.add(a);
          elevatedStationIds.add(b);
        } else {
          nonElevatedStationIds.add(a);
          nonElevatedStationIds.add(b);
        }
      }
    }
  }

  for (const st of Object.values(stations)) {
    const profile = inferStationLandUse(
      st,
      cityPreset,
      opts?.customCityCenter
    );
    const servingCount = lineIdsByStation[st.id]?.size ?? 0;
    const todInfo = getStationTodMultiplier(st, todEnabled, servingCount);
    const todMultiplier =
      todEnabled && servingCount > 0
        ? todInfo.catchmentMultiplier + simDayBonus
        : 1;

    const distKm = haversineDistanceMeters(st.position, cityCenter) / 1000;
    const isPredominantlyElevated =
      st.alignment === 'elevated' ||
      (elevatedStationIds.has(st.id) && !nonElevatedStationIds.has(st.id));
    const elevatedNoiseImpact =
      servingCount > 0 &&
      isPredominantlyElevated &&
      (todInfo.level <= 2 || profile.primaryType === 'residential' || distKm > 4.2);
    const elevatedNoiseFactor = elevatedNoiseImpact ? 0.94 : 1.0;

    // 隨 TOD 等級成熟，車站周邊商業/文教活力同步抬升
    const boostBiz = todInfo.commercialSynergyBoost;
    const nextWeights =
      boostBiz > 0
        ? (() => {
            const b = profile.weights.business + boostBiz;
            const c = profile.weights.civic + boostBiz * 0.45;
            const r = profile.weights.residential;
            const h = profile.weights.hub;
            const sum = r + b + h + c;
            return {
              residential: r / sum,
              business: b / sum,
              hub: h / sum,
              civic: c / sum,
            };
          })()
        : profile.weights;

    const effectiveProfile: StationLandUseProfile = {
      ...profile,
      weights: nextWeights,
      catchmentPop:
        Math.round((profile.catchmentPop * todMultiplier * elevatedNoiseFactor) / 100) *
        100,
    };
    landUseById[st.id] = effectiveProfile;
    stationFlows[st.id] = {
      stationId: st.id,
      dailyBoardings: 0,
      dailyAlightings: 0,
      transferVolume: 0,
      transferShare: 0,
      landUse: effectiveProfile,
      elevatedNoiseImpact: elevatedNoiseImpact || undefined,
    };
  }

  // 构建状态图：节点为 `${stationId}::${lineId}`（仅纳入正式运营中的连续区段，跳过在建/预留区间）
  const adj = new Map<string, GraphEdge[]>();
  const linesAtStation = new Map<string, string[]>();
  const connectedStations = new Set<string>();
  let activeLineCount = 0;
  const segmentHeadways: Record<string, number> = {};
  const segmentTrainsPerHour: Record<string, number> = {};
  const segmentCapacityPax: Record<string, number> = {};
  const segmentFaultCapFactor: Record<string, number> = {};
  const segmentFlowsAccum: Record<string, number> = {};

  const ensureAdj = (node: string): GraphEdge[] => {
    let list = adj.get(node);
    if (!list) {
      list = [];
      adj.set(node, list);
    }
    return list;
  };

  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    if (opRuns.length === 0) continue;
    activeLineCount += 1;

    const rawHeadway = resolveLineHeadwayForPeriod(line, effectivePeriod);
    const peakHw = resolveLineHeadwayForPeriod(line, '早高峰');
    const offPeakHw = resolveLineHeadwayForPeriod(line, '平峰');
    const isPeakPeriod =
      effectivePeriod === '早高峰' || effectivePeriod === '晚高峰';
    const requestedFleet = line.operationPlan?.fleetCount;
    const { rollingStockType } = resolveLineSpeedAndStock(line);
    const stockCapFactor = getRollingStockSpec(rollingStockType).capacityMultiplier;
    const depotCapInfo = computeLineDepotCapacity(
      line.id,
      new Set(getLineUniqueStationIds(line)),
      opts?.depots
    );
    const effectiveFleetCap = opts?.depots ? depotCapInfo.fleetCap : 40;

    for (const runIds of opRuns) {
      const formationInfo = resolveEffectiveRunFormation(
        line,
        runIds,
        stations,
        formationLimitEnabled
      );
      const runCapacityPax = Math.round(
        formationInfo.effectiveSpec.capacityPax * stockCapFactor
      );
      const turnbackLimit = getRunMinHeadwayLimit(runIds, stations, line);
      const constrainedHeadway = Math.max(
        turnbackLimit.minHeadwayLimitMin,
        rawHeadway
      );

      for (const sid of runIds) {
        if (!stations[sid]) continue;
        connectedStations.add(sid);
        const list = linesAtStation.get(sid) ?? [];
        if (!list.includes(line.id)) list.push(line.id);
        linesAtStation.set(sid, list);
      }

      const isLoop = isSectionLoop(runIds);
      const signalingSystem = resolveLineSignaling(line);
      const powerSpeedFactor =
        powerReport?.lines[line.id]?.tractionSpeedFactor ?? 1.0;
      const startTurnMin = computeTerminalTurnaroundMinutes(
        stations[runIds[0]],
        signalingSystem,
        isLoop
      );
      const endTurnMin = computeTerminalTurnaroundMinutes(
        stations[runIds[runIds.length - 1]],
        signalingSystem,
        isLoop
      );

      const segDistMeters: number[] = [];
      const segSpeedKmh: number[] = [];
      const segFaultDelayMin: number[] = [];
      let oneWayRunMin = startTurnMin;
      for (let i = 0; i < runIds.length - 1; i += 1) {
        const fromId = runIds[i];
        const toId = runIds[i + 1];
        const stA = stations[fromId];
        const stB = stations[toId];
        if (!stA || !stB) {
          segDistMeters.push(0);
          segSpeedKmh.push(80);
          segFaultDelayMin.push(0);
          continue;
        }
        const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
        const distMeters = polylineLengthMeters(
          sampleSegmentCurve(stA.position, stB.position, meta.waypoints)
        );
        let speedKmh = analyzeSegmentCurveGeometry(
          stA.position,
          stB.position,
          meta.waypoints,
          meta.designSpeedKmh ?? 80
        ).effectiveSpeedKmh;

        const fault = findActiveFaultOnSpan(activeFaults, line.id, fromId, toId);
        let extraDelay = 0;
        if (fault) {
          if (fault.type === 'signal-degrade') {
            speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 45);
          } else if (fault.type === 'single-track-block') {
            speedKmh = Math.min(speedKmh, 50);
            extraDelay = 3.2;
          } else if (fault.type === 'track-intrusion') {
            speedKmh = Math.min(speedKmh, fault.speedCapKmh ?? 35);
            extraDelay = 3.6;
          }
        }

        segDistMeters.push(distMeters);
        segSpeedKmh.push(speedKmh * powerSpeedFactor);
        segFaultDelayMin.push(extraDelay);
        const effMPerMin = (speedKmh * powerSpeedFactor * 0.56 * 1000) / 60;
        const rideOnly =
          Math.max(0.35, distMeters / Math.max(200, effMPerMin)) + extraDelay;
        const psdSaving = stB.hasPlatformScreenDoors ? PSD_DWELL_SAVING_MIN : 0;
        const dwell =
          i === runIds.length - 2
            ? endTurnMin
            : Math.max(0.35, 0.55 - psdSaving);
        oneWayRunMin += rideOnly + dwell;
      }
      const normalCycleMin = Math.max(4, oneWayRunMin * 2);
      const idealFleet = Math.max(
        2,
        Math.round(normalCycleMin / Math.max(1.5, constrainedHeadway))
      );
      let rawFleet = idealFleet;
      if (opRuns.length === 1 && requestedFleet && requestedFleet >= 1) {
        if (isPeakPeriod || Math.abs(peakHw - offPeakHw) < 0.25) {
          rawFleet = Math.max(1, Math.min(40, Math.round(requestedFleet)));
        } else {
          rawFleet = Math.max(
            1,
            Math.min(
              40,
              Math.round(
                requestedFleet * (Math.max(1.5, peakHw) / Math.max(1.5, offPeakHw))
              )
            )
          );
        }
      }
      const baseFleet = Math.min(effectiveFleetCap, rawFleet);

      const shortTurn = resolveShortTurnForRun(runIds, line);
      const expressInfo = line.operationPlan?.expressMode
        ? resolveExpressStopsForRun(runIds, lines, stations, lineIdsByStation)
        : null;
      const hasEffectiveExpress = Boolean(expressInfo?.isEffective);
      const overtakeQuality =
        hasEffectiveExpress && expressInfo
          ? computeExpressOvertakeQuality(
              runIds,
              expressInfo.skippedStationIds,
              stations
            )
          : null;
      const expSpeedFactor = overtakeQuality?.expressSpeedFactor ?? 0.66;
      const expMixedFriction =
        overtakeQuality?.mixedTrafficFrictionPerSkipMin ?? 0;

      const split = splitFleetForDispatch(
        baseFleet,
        shortTurn,
        hasEffectiveExpress
      );

      const hasSplit = Boolean(shortTurn) || hasEffectiveExpress;
      const cappedByDepot = opts?.depots ? rawFleet > effectiveFleetCap : false;
      const localHeadway =
        !hasSplit && opRuns.length === 1 && !requestedFleet && !cappedByDepot
          ? constrainedHeadway
          : Math.max(
              turnbackLimit.minHeadwayLimitMin,
              normalCycleMin / Math.max(1, split.mainLocalFleet)
            );

      let expressHeadway = Infinity;
      if (hasEffectiveExpress && expressInfo && split.expressFleet > 0) {
        let expOneWay = startTurnMin;
        for (let i = 0; i < runIds.length - 1; i += 1) {
          const effExpMPerMin = (segSpeedKmh[i] * expSpeedFactor * 1000) / 60;
          const rideOnly =
            Math.max(0.35, segDistMeters[i] / Math.max(200, effExpMPerMin)) +
            segFaultDelayMin[i];
          const isLast = i === runIds.length - 2;
          const psdSaving = stations[runIds[i + 1]]?.hasPlatformScreenDoors
            ? PSD_DWELL_SAVING_MIN
            : 0;
          const dwell = isLast
            ? endTurnMin
            : expressInfo.expressStopIds.has(runIds[i + 1])
            ? Math.max(0.35, 0.55 - psdSaving)
            : expMixedFriction;
          expOneWay += rideOnly + dwell;
        }
        expressHeadway = Math.max(
          turnbackLimit.minHeadwayLimitMin,
          (expOneWay * 2) / split.expressFleet
        );
      }

      let shortHeadway = Infinity;
      if (shortTurn && split.shortFleet > 0) {
        let shortOneWay = startTurnMin;
        for (let i = 0; i < runIds.length - 1; i += 1) {
          const pairKey = makeUndirectedPairKey(runIds[i], runIds[i + 1]);
          if (!shortTurn.coveredPairKeys.has(pairKey)) continue;
          const effMPerMin = (segSpeedKmh[i] * 0.56 * 1000) / 60;
          const rideOnly =
            Math.max(0.35, segDistMeters[i] / Math.max(200, effMPerMin)) +
            segFaultDelayMin[i];
          shortOneWay += rideOnly + 0.55;
        }
        shortHeadway = Math.max(
          1.2,
          (shortOneWay * 2) / Math.max(1, split.shortFleet)
        );
      }

      for (let i = 0; i < runIds.length - 1; i += 1) {
        const fromId = runIds[i];
        const toId = runIds[i + 1];
        const stA = stations[fromId];
        const stB = stations[toId];
        if (!stA || !stB) continue;

        const distMeters = segDistMeters[i];
        const speedKmh = segSpeedKmh[i];
        const effectiveSpeedMPerMin = (speedKmh * 0.56 * 1000) / 60;
        const psdSaving = stB.hasPlatformScreenDoors ? PSD_DWELL_SAVING_MIN : 0;
        const baseRideMin =
          distMeters / Math.max(200, effectiveSpeedMPerMin) +
          Math.max(0.35, DWELL_SECONDS_PER_STOP / 60 - psdSaving) +
          segFaultDelayMin[i];

        const uKey = undirectedSegmentKey(line.id, fromId, toId);
        const spanFault = findActiveFaultOnSpan(
          activeFaults,
          line.id,
          fromId,
          toId
        );
        if (
          spanFault?.type === 'single-track-block' ||
          spanFault?.type === 'track-intrusion'
        ) {
          segmentFaultCapFactor[uKey] = spanFault.capacityFactor ?? 0.45;
        }
        const pairKey = makeUndirectedPairKey(fromId, toId);
        const coveredByShortTurn = Boolean(
          shortTurn?.coveredPairKeys.has(pairKey)
        );

        let totalTph = 60 / Math.max(1.5, localHeadway);
        if (Number.isFinite(expressHeadway)) {
          totalTph += 60 / Math.max(1.5, expressHeadway);
        }
        if (coveredByShortTurn && Number.isFinite(shortHeadway)) {
          totalTph += 60 / Math.max(1.2, shortHeadway);
        }

        segmentTrainsPerHour[uKey] = totalTph;
        segmentCapacityPax[uKey] = runCapacityPax;
        segmentHeadways[uKey] = Math.max(
          1.2,
          Number((60 / Math.max(1, totalTph)).toFixed(1))
        );
        segmentFlowsAccum[uKey] = 0;

        // 小交路高频加密略微降低核心段候车阻抗，引导高密市区段短途客流更愿选乘地铁
        const rideCost = coveredByShortTurn
          ? Math.max(0.3, baseRideMin - 0.35)
          : baseRideMin;

        const nodeA = `${fromId}::${line.id}`;
        const nodeB = `${toId}::${line.id}`;

        ensureAdj(nodeA).push({
          toNode: nodeB,
          costMin: rideCost,
          segmentKey: uKey,
          speedKmh,
        });
        ensureAdj(nodeB).push({
          toNode: nodeA,
          costMin: rideCost,
          segmentKey: uKey,
          speedKmh,
        });
      }

      // 大站快车越行图：仅在换乘站、大型枢纽与首末站间建立高速直达越行边
      if (hasEffectiveExpress && expressInfo && Number.isFinite(expressHeadway)) {
        const expBoardWaitMin = Math.min(
          2.2,
          Math.max(0.7, expressHeadway * 0.16)
        );
        for (const stopIdx of expressInfo.orderedStopIndices) {
          const sid = runIds[stopIdx];
          if (!stations[sid]) continue;
          const localNode = `${sid}::${line.id}`;
          const expNode = `${sid}::${line.id}::exp`;
          ensureAdj(localNode).push({
            toNode: expNode,
            costMin: expBoardWaitMin,
          });
          ensureAdj(expNode).push({
            toNode: localNode,
            costMin: 0,
          });
        }

        for (let m = 0; m < expressInfo.orderedStopIndices.length - 1; m += 1) {
          const idxA = expressInfo.orderedStopIndices[m];
          const idxB = expressInfo.orderedStopIndices[m + 1];
          const stopA = runIds[idxA];
          const stopB = runIds[idxB];
          if (!stations[stopA] || !stations[stopB] || stopA === stopB) continue;

          const spanKeys: string[] = [];
          let expRideMin = DWELL_SECONDS_PER_STOP / 60;
          let minSpanSpeed = 160;
          for (let k = idxA; k < idxB; k += 1) {
            const kFrom = runIds[k];
            const kTo = runIds[k + 1];
            spanKeys.push(undirectedSegmentKey(line.id, kFrom, kTo));
            if (segSpeedKmh[k] < minSpanSpeed) {
              minSpanSpeed = segSpeedKmh[k];
            }
            const expSpeedMPerMin =
              (segSpeedKmh[k] * expSpeedFactor * 1000) / 60;
            expRideMin +=
              segDistMeters[k] / Math.max(200, expSpeedMPerMin) +
              segFaultDelayMin[k] +
              (k > idxA ? expMixedFriction : 0);
          }

          const expNodeA = `${stopA}::${line.id}::exp`;
          const expNodeB = `${stopB}::${line.id}::exp`;
          ensureAdj(expNodeA).push({
            toNode: expNodeB,
            costMin: expRideMin,
            expressSpanKeys: spanKeys,
            speedKmh: minSpanSpeed,
          });
          ensureAdj(expNodeB).push({
            toNode: expNodeA,
            costMin: expRideMin,
            expressSpanKeys: spanKeys,
            speedKmh: minSpanSpeed,
          });
        }
      }
    }
  }

  // 换乘站跨线连接边（依换乘类型、立体埋深差与跨线贯通运营动态赋权）
  let transferStationCount = 0;
  for (const [sid, lineIds] of linesAtStation.entries()) {
    if (lineIds.length < 2) continue;
    transferStationCount += 1;
    const st = stations[sid];
    for (let i = 0; i < lineIds.length; i += 1) {
      for (let j = i + 1; j < lineIds.length; j += 1) {
        const lineAId = lineIds[i];
        const lineBId = lineIds[j];
        const isThrough = isThroughServiceEnabledAtStation(
          st,
          lineAId,
          lineBId
        );
        const transferPenalty = computeStationEffectiveTransferPenaltyMin(
          st,
          lineAId,
          lineBId
        );
        const edgeCost = isThrough
          ? THROUGH_SERVICE_PENALTY_MIN
          : transferPenalty;
        const nodeA = `${sid}::${lineAId}`;
        const nodeB = `${sid}::${lineBId}`;
        ensureAdj(nodeA).push({
          toNode: nodeB,
          costMin: edgeCost,
          transferStationId: isThrough ? undefined : sid,
          isThroughService: isThrough,
        });
        ensureAdj(nodeB).push({
          toNode: nodeA,
          costMin: edgeCost,
          transferStationId: isThrough ? undefined : sid,
          isThroughService: isThrough,
        });
      }
    }
  }

  const connectedCount = connectedStations.size;
  if (connectedCount < 2) {
    return {
      stations: stationFlows,
      segments: {},
      topOdPairsByStation: {},
      totalDailyRidership: 0,
      connectedStationCount: connectedCount,
      avgCommuteMinutes: 0,
      avgTransfersPerTrip: 0,
      throughServiceTrips: 0,
      transferStationCount,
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
      transferStationCount * 0.14 + Math.max(0, activeLineCount - 1) * 0.08
    );
  const networkFactor = sizeFactor * transferBonus;

  const connectedList = Array.from(connectedStations);
  let totalDailyRidership = 0;
  let tripWeightedMinutes = 0;
  let totalTransfersWeighted = 0;
  let throughServiceTrips = 0;
  const pairFlowMap = new Map<
    string,
    Map<string, { outbound: number; inbound: number }>
  >();
  const ensurePairEntry = (sid: string, partnerId: string) => {
    let sub = pairFlowMap.get(sid);
    if (!sub) {
      sub = new Map();
      pairFlowMap.set(sid, sub);
    }
    let rec = sub.get(partnerId);
    if (!rec) {
      rec = { outbound: 0, inbound: 0 };
      sub.set(partnerId, rec);
    }
    return rec;
  };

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
            expressSpanKeys: edge.expressSpanKeys,
            transferStationId: edge.transferStationId,
            isThroughService: edge.isThroughService,
            edgeMaxSpeedKmh: edge.speedKmh,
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

      // 回溯统计路径最高设计时速与是否利用跨线贯通运营
      let pathPeakSpeed = 80;
      let usedThroughService = false;
      let traceCursor: string | null = bestDestNode;
      while (traceCursor) {
        const step = prev.get(traceCursor);
        if (!step) break;
        if (step.edgeMaxSpeedKmh && step.edgeMaxSpeedKmh > pathPeakSpeed) {
          pathPeakSpeed = step.edgeMaxSpeedKmh;
        }
        if (step.isThroughService) {
          usedThroughService = true;
        }
        traceCursor = step.prevNode;
      }

      const timeSaved = surfaceMin - bestMetroMin;
      const advantageRatio = timeSaved / Math.max(4, surfaceMin);
      const speedShareBoost =
        directMeters >= 5500
          ? pathPeakSpeed >= 150
            ? 1.24
            : pathPeakSpeed >= 115
            ? 1.14
            : pathPeakSpeed >= 95
            ? 1.07
            : 1.0
          : 1.0;
      const throughShareBoost =
        usedThroughService && directMeters >= 5000 ? 1.12 : 1.0;
      const modeShareCap = usedThroughService ? 0.86 : 0.84;
      const modeShare = Math.min(
        modeShareCap,
        (0.06 + 0.9 * advantageRatio) * speedShareBoost * throughShareBoost
      );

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
      const speedDecayRelax =
        pathPeakSpeed >= 150
          ? 0.72
          : pathPeakSpeed >= 115
          ? 0.84
          : pathPeakSpeed >= 95
          ? 0.92
          : 1.0;
      const decay = Math.exp(-0.065 * speedDecayRelax * Math.max(0, distKm - 1.5));
      const gravity = ramp * decay;

      // 潮汐高峰方向权重偏移：早高峰住宅→商办/枢纽增强，晚高峰反向回流增强
      let tidalDirFactor = 1.0;
      if (opts?.realism?.peakTideFlow !== false) {
        if (rawPeriodLabel === '早高峰') {
          const inboundScore =
            luO.weights.residential * (luD.weights.business + luD.weights.hub);
          const reverseScore =
            (luO.weights.business + luO.weights.hub) * luD.weights.residential;
          tidalDirFactor = Math.max(
            0.72,
            Math.min(1.36, 1 + 0.56 * inboundScore - 0.34 * reverseScore)
          );
        } else if (rawPeriodLabel === '晚高峰') {
          const returnScore =
            (luO.weights.business + luO.weights.hub) * luD.weights.residential;
          const reverseScore =
            luO.weights.residential * (luD.weights.business + luD.weights.hub);
          tidalDirFactor = Math.max(
            0.74,
            Math.min(1.34, 1 + 0.54 * returnScore - 0.32 * reverseScore)
          );
        }
      }

      // 套用站體設施留存率（出入口、閘機、電扶梯、導視、屏蔽門、客服、消防安全）
      const originMetrics = originStation.interiorMetrics;
      const destMetrics = destStation.interiorMetrics;
      const originRet = originMetrics?.estimatedRetentionRate ?? 1.0;
      const destRet = destMetrics?.estimatedRetentionRate ?? 1.0;
      const pairRetentionFactor = Math.max(0.68, Math.min(1.08, (originRet + destRet) / 2));

      // 進站瓶頸縮放（若 3D/2D 編輯中刪光閘機、出入口或電扶梯，會即時損失實際可進站客流）
      const originThroughputFactor =
        typeof originMetrics?.entryThroughputPerMin === 'number'
          ? Math.max(0.28, Math.min(1.0, originMetrics.entryThroughputPerMin / 85))
          : 1.0;
      const destEgressFactor =
        typeof destMetrics?.entryThroughputPerMin === 'number'
          ? Math.max(0.45, Math.min(1.0, destMetrics.entryThroughputPerMin / 65))
          : 1.0;

      const rawTrips =
        BASE_OD_SCALE *
        emitPower *
        attractPower *
        synergy *
        gravity *
        modeShare *
        networkFactor *
        tidalDirFactor *
        pairRetentionFactor *
        originThroughputFactor *
        destEgressFactor;

      if (rawTrips < 1) continue;

      // 沿最短路回溯，分配区间断面客流（含快车跨越的多区间）与换乘站客流
      let cursor: string | null = bestDestNode;
      let tripTransfers = 0;
      while (cursor) {
        const step = prev.get(cursor);
        if (!step) break;
        if (step.segmentKey) {
          segmentFlowsAccum[step.segmentKey] =
            (segmentFlowsAccum[step.segmentKey] ?? 0) + rawTrips;
        }
        if (step.expressSpanKeys) {
          for (const spanKey of step.expressSpanKeys) {
            segmentFlowsAccum[spanKey] =
              (segmentFlowsAccum[spanKey] ?? 0) + rawTrips;
          }
        }
        if (step.transferStationId && stationFlows[step.transferStationId]) {
          stationFlows[step.transferStationId].transferVolume += rawTrips;
          tripTransfers += 1;
        }
        cursor = step.prevNode;
      }

      stationFlows[originId].dailyBoardings += rawTrips;
      stationFlows[destId].dailyAlightings += rawTrips;
      ensurePairEntry(originId, destId).outbound += rawTrips;
      ensurePairEntry(destId, originId).inbound += rawTrips;
      totalDailyRidership += rawTrips;
      tripWeightedMinutes += bestMetroMin * rawTrips;
      totalTransfersWeighted += tripTransfers * rawTrips;
      if (usedThroughService) {
        throughServiceTrips += rawTrips;
      }
    }
  }

  // 取整并计算换乘占比、排隊流失、漏票逃票與設施品質
  let totalQueueLossPax = 0;
  let totalFareLeakagePax = 0;
  let qualitySum = 0;
  let qualityCount = 0;
  let retentionWeightedSum = 0;
  let retentionWeightTotal = 0;
  const connectedSet = new Set(connectedList);

  for (const flow of Object.values(stationFlows)) {
    flow.dailyBoardings = Math.round(flow.dailyBoardings);
    flow.dailyAlightings = Math.round(flow.dailyAlightings);
    flow.transferVolume = Math.round(flow.transferVolume);
    const denom = flow.dailyBoardings + flow.transferVolume;
    flow.transferShare = denom > 0 ? flow.transferVolume / denom : 0;

    const st = stations[flow.stationId];
    const im = st?.interiorMetrics;
    const throughputPerMin = im?.entryThroughputPerMin;
    const leakageRate = im?.estimatedFareLeakageRate ?? 0.018;
    const retentionRate = im?.estimatedRetentionRate ?? 1.0;
    const qualityScore = im?.facilityQualityScore ?? (st?.hasPlatformScreenDoors ? 78 : 66);

    // 若站點高峰小時每分鐘需求超過站內瓶頸容量，產生排隊流失人次
    let queueLoss = 0;
    if (typeof throughputPerMin === 'number' && flow.dailyBoardings > 0) {
      const peakArrivalPerMin = (flow.dailyBoardings * PEAK_HOUR_SHARE) / 60;
      if (peakArrivalPerMin > throughputPerMin) {
        const overflowRatio = Math.min(0.45, (peakArrivalPerMin - throughputPerMin) / Math.max(10, peakArrivalPerMin));
        queueLoss = Math.round(flow.dailyBoardings * overflowRatio * 0.55);
      }
    }
    const served = Math.max(0, flow.dailyBoardings - queueLoss);
    const leakage = Math.round(served * leakageRate);

    flow.servedBoardings = served;
    flow.queueLossPax = queueLoss;
    flow.fareLeakagePax = leakage;
    flow.retentionRate = Number(retentionRate.toFixed(3));
    flow.facilityQualityScore = qualityScore;

    totalQueueLossPax += queueLoss;
    totalFareLeakagePax += leakage;
    if (connectedSet.has(flow.stationId)) {
      qualitySum += qualityScore;
      qualityCount += 1;
      const w = Math.max(1, flow.dailyBoardings);
      retentionWeightedSum += retentionRate * w;
      retentionWeightTotal += w;
    }
  }

  // 若存在站內瓶頸流失，按比例折減全網有效完成客流（保持與各站 servedBoardings 一致）
  const effectiveTotalRidership = Math.max(
    0,
    Math.round(totalDailyRidership) - totalQueueLossPax
  );

  // 汇总区间日均断面与高峰小时满载率（计入大小交路、快慢车与故障限流）
  const segments: Record<string, SegmentOdFlow> = {};
  const servedScale =
    totalDailyRidership > 0 ? effectiveTotalRidership / totalDailyRidership : 1;
  for (const [uKey, rawFlow] of Object.entries(segmentFlowsAccum)) {
    const dailySectionFlow = Math.round(rawFlow * servedScale);
    const headwayMinutes = segmentHeadways[uKey] ?? 6;
    const peakHourFlow = Math.round(
      dailySectionFlow * PEAK_HOUR_SHARE * PEAK_DIRECTION_SHARE
    );
    const trainsPerHour =
      segmentTrainsPerHour[uKey] ?? 60 / Math.max(1.2, headwayMinutes);
    const capPax = segmentCapacityPax[uKey] ?? TRAIN_CAPACITY_PAX;
    const faultCap = segmentFaultCapFactor[uKey] ?? 1;
    const hourlyCapacity = trainsPerHour * capPax * faultCap;
    const loadFactor = hourlyCapacity > 0 ? peakHourFlow / hourlyCapacity : 0;

    segments[uKey] = {
      dailySectionFlow,
      peakHourFlow,
      loadFactor,
      headwayMinutes,
    };
  }

  const avgCommuteMinutes =
    totalDailyRidership > 0
      ? Number((tripWeightedMinutes / totalDailyRidership).toFixed(1))
      : 0;
  const avgTransfersPerTrip =
    totalDailyRidership > 0
      ? Number((totalTransfersWeighted / totalDailyRidership).toFixed(2))
      : 0;

  const topOdPairsByStation: Record<string, StationOdPairFlow[]> = {};
  for (const [sid, partners] of pairFlowMap.entries()) {
    const ranked: StationOdPairFlow[] = [];
    for (const [partnerId, rec] of partners.entries()) {
      const outboundTrips = Math.round(rec.outbound);
      const inboundTrips = Math.round(rec.inbound);
      const totalTrips = outboundTrips + inboundTrips;
      if (totalTrips <= 0) continue;
      ranked.push({
        partnerStationId: partnerId,
        outboundTrips,
        inboundTrips,
        totalTrips,
      });
    }
    ranked.sort((a, b) => b.totalTrips - a.totalTrips);
    if (ranked.length > 0) {
      topOdPairsByStation[sid] = ranked.slice(0, 10);
    }
  }

  return {
    stations: stationFlows,
    segments,
    topOdPairsByStation,
    totalDailyRidership: effectiveTotalRidership,
    connectedStationCount: connectedCount,
    avgCommuteMinutes,
    avgTransfersPerTrip,
    throughServiceTrips: Math.round(throughServiceTrips),
    transferStationCount,
    networkRetentionRate:
      retentionWeightTotal > 0
        ? Number((retentionWeightedSum / retentionWeightTotal).toFixed(3))
        : 1.0,
    totalQueueLossPax,
    totalFareLeakagePax,
    avgFacilityQuality:
      qualityCount > 0 ? Math.round(qualitySum / qualityCount) : 70,
  };
}
