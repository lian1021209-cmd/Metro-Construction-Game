import type {
  GeoPoint,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  SegmentMeta,
} from '../types/metro';
import { sampleSegmentCurve } from './geometry';
import {
  getLineSections,
  resolveLineSegmentMeta,
  syncLineWithSections,
} from './lineSections';

export type ReplayOrderMode = 'build-order' | 'custom';

export interface BuildTimelineOptions {
  mode?: ReplayOrderMode;
  customOrderIds?: string[];
  reversedEventIds?: string[];
}

export type BuildEventKind =
  | 'station'
  | 'segment'
  | 'section-open'
  | 'depot'
  | 'substation';

export interface BuildTimelineEvent {
  id: string;
  kind: BuildEventKind;
  buildIndex: number;
  builtAt: number;
  label: string;
  sublabel?: string;
  color: string;
  stationId?: string;
  depotId?: string;
  substationId?: string;
  lineId?: string;
  fromId?: string;
  toId?: string;
  metaKey?: string;
  isOperationalSegment?: boolean;
  sectionIndex?: number;
  /** 是否為主要里程碑（新線路首段 / 轉正開通 / 車輛段 / 主變電所），用於進度條刻度 */
  isMilestone?: boolean;
}

export interface BuildTimeline {
  events: BuildTimelineEvent[];
  totalSteps: number;
  minBuiltAt: number;
  maxBuiltAt: number;
  hasSyntheticStamps: boolean;
}

export interface ReplayGrowingSegment {
  key: string;
  lineId: string;
  color: string;
  fromPos: GeoPoint;
  toPos: GeoPoint;
  waypoints?: GeoPoint[];
  progress: number; // 0..1
  isPlanned: boolean;
  isOpeningFlash?: boolean;
}

export interface ReplayGhostSegment {
  key: string;
  color: string;
  fromPos: GeoPoint;
  toPos: GeoPoint;
  waypoints?: GeoPoint[];
}

export interface ReplayContinuousLine {
  key: string;
  lineId: string;
  color: string;
  points: GeoPoint[];
}

export interface ReplayOverlayState {
  active: boolean;
  showFutureGhost: boolean;
  progress: number;
  continuousLines: ReplayContinuousLine[];
  ghostLines: ReplayContinuousLine[];
  growingSegments: ReplayGrowingSegment[];
  ghostSegments: ReplayGhostSegment[];
  ghostStations: Array<{ id: string; position: GeoPoint; name: string }>;
}

export interface ReplayNetworkProjection {
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  depots: Record<string, MetroDepot>;
  substations: Record<string, MetroSubstation>;
  overlay: ReplayOverlayState;
  currentEvent: BuildTimelineEvent | null;
  displayTotalMinute: number;
  completedStepCount: number;
}

const KIND_PRIORITY: Record<BuildEventKind, number> = {
  station: 0,
  segment: 1,
  'section-open': 2,
  depot: 3,
  substation: 4,
};

function makePairKey(lineId: string, a: string, b: string): string {
  return a < b ? `${lineId}:${a}<->${b}` : `${lineId}:${b}<->${a}`;
}

/**
 * 統一將線段方向調整為「由左至右、若左右相近則由上至下」：
 * - 左側優先（lng 較小為起點）
 * - 上側優先（lng 相近時 lat 較大為起點）
 * 若起終點對調，同步反轉 waypoints 保持曲線一致。
 */
function orientLeftTopFirst(
  fromPos: GeoPoint,
  toPos: GeoPoint,
  waypoints?: GeoPoint[]
): { fromPos: GeoPoint; toPos: GeoPoint; waypoints?: GeoPoint[] } {
  const dLng = fromPos.lng - toPos.lng;
  const shouldSwap =
    Math.abs(dLng) > 1e-5 ? dLng > 0 : fromPos.lat < toPos.lat;
  if (!shouldSwap) {
    return { fromPos, toPos, waypoints };
  }
  return {
    fromPos: toPos,
    toPos: fromPos,
    waypoints: waypoints ? [...waypoints].reverse() : undefined,
  };
}

function appendUniqueGeoPoint(out: GeoPoint[], pt: GeoPoint): void {
  if (out.length === 0) {
    out.push(pt);
    return;
  }
  const prev = out[out.length - 1];
  if (Math.hypot(prev.lat - pt.lat, prev.lng - pt.lng) > 1e-9) {
    out.push(pt);
  }
}

function sliceGeoPolylineByFraction(
  pts: GeoPoint[],
  fraction: number
): GeoPoint[] {
  if (pts.length < 2) return pts;
  const clamped = Math.max(0, Math.min(1, fraction));
  if (clamped >= 1) return pts;
  if (clamped <= 0) return [pts[0]];

  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const avgLatRad = ((pts[i].lat + pts[i + 1].lat) * 0.5 * Math.PI) / 180;
    const cosLat = Math.max(0.2, Math.cos(avgLatRad));
    const len = Math.hypot(
      (pts[i + 1].lng - pts[i].lng) * cosLat,
      pts[i + 1].lat - pts[i].lat
    );
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen <= 1e-12) return [pts[0]];

  const targetLen = totalLen * clamped;
  let accum = 0;
  const sliced: GeoPoint[] = [pts[0]];
  for (let i = 0; i < segLens.length; i += 1) {
    const segLen = segLens[i];
    if (accum + segLen >= targetLen) {
      const localT = segLen > 1e-12 ? (targetLen - accum) / segLen : 0;
      const tip: GeoPoint = {
        lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * localT,
        lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * localT,
      };
      appendUniqueGeoPoint(sliced, tip);
      return sliced;
    }
    appendUniqueGeoPoint(sliced, pts[i + 1]);
    accum += segLen;
  }
  return sliced;
}

function buildSectionGeoPoints(
  line: MetroLine,
  section: string[],
  stations: Record<string, MetroStation>,
  stepsPerSpan = 18
): GeoPoint[] {
  const out: GeoPoint[] = [];
  for (let i = 0; i < section.length - 1; i += 1) {
    const fromId = section[i];
    const toId = section[i + 1];
    const stA = stations[fromId];
    const stB = stations[toId];
    if (!stA || !stB) continue;
    const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
    const curve = sampleSegmentCurve(
      stA.position,
      stB.position,
      meta.waypoints,
      stepsPerSpan
    );
    for (const pt of curve) {
      appendUniqueGeoPoint(out, pt);
    }
  }
  return out;
}

export function getMaxBuildIndex(
  stations: Record<string, MetroStation>,
  lines: MetroLine[],
  depots: Record<string, MetroDepot>,
  substations: Record<string, MetroSubstation>
): number {
  let maxIdx = 0;
  for (const st of Object.values(stations)) {
    if (typeof st.buildIndex === 'number' && Number.isFinite(st.buildIndex)) {
      maxIdx = Math.max(maxIdx, st.buildIndex);
    }
  }
  for (const dp of Object.values(depots)) {
    if (typeof dp.buildIndex === 'number' && Number.isFinite(dp.buildIndex)) {
      maxIdx = Math.max(maxIdx, dp.buildIndex);
    }
  }
  for (const sub of Object.values(substations)) {
    if (typeof sub.buildIndex === 'number' && Number.isFinite(sub.buildIndex)) {
      maxIdx = Math.max(maxIdx, sub.buildIndex);
    }
  }
  for (const line of lines) {
    for (const meta of Object.values(line.segmentMeta)) {
      if (typeof meta.buildIndex === 'number' && Number.isFinite(meta.buildIndex)) {
        maxIdx = Math.max(maxIdx, meta.buildIndex);
      }
      if (
        typeof meta.openedBuildIndex === 'number' &&
        Number.isFinite(meta.openedBuildIndex)
      ) {
        maxIdx = Math.max(maxIdx, meta.openedBuildIndex);
      }
    }
  }
  return maxIdx;
}

export function formatReplaySimTime(totalMinutes: number): string {
  const safe = Math.max(0, Math.floor(totalMinutes));
  const day = Math.floor(safe / 1440) + 1;
  const mod = safe % 1440;
  const hh = String(Math.floor(mod / 60)).padStart(2, '0');
  const mm = String(mod % 60).padStart(2, '0');
  return `D${day} ${hh}:${mm}`;
}

/**
 * 依據實際建造序號與時間戳建構完整建造事件時間軸；
 * 若遇到舊存檔、預設示範路網或匯入藍圖缺少時間戳，會自動依既有陣列順序補齊預設時間軸。
 */
export function buildTimelineEvents(
  stations: Record<string, MetroStation>,
  lines: MetroLine[],
  depots: Record<string, MetroDepot>,
  substations: Record<string, MetroSubstation>,
  fallbackCurrentMinute = 440,
  options?: BuildTimelineOptions
): BuildTimeline {
  const rawEvents: BuildTimelineEvent[] = [];
  const stationAdded = new Set<string>();
  const pairAdded = new Set<string>();
  let hasSyntheticStamps = false;

  const orderMode: ReplayOrderMode = options?.mode ?? 'build-order';

  // 為缺乏時間戳的實體準備合理的合成基線
  let syntheticIdx = 1;
  const BASE_SYNTH_MINUTE = Math.max(
    440,
    fallbackCurrentMinute - 120
  );
  const nextSynthStamp = () => {
    const idx = syntheticIdx;
    syntheticIdx += 1;
    hasSyntheticStamps = true;
    return {
      buildIndex: idx,
      builtAt: BASE_SYNTH_MINUTE + idx * 12,
    };
  };

  // 先檢查既有最大／最小時間戳，讓缺乏時間戳的預設既有路段排在新建造路段之前
  const existingMaxIdx = getMaxBuildIndex(stations, lines, depots, substations);
  const hasAnyRealStamp = existingMaxIdx > 0;
  let existingMinIdx = Infinity;
  let existingMinAt = Infinity;
  if (hasAnyRealStamp) {
    for (const line of lines) {
      for (const sec of getLineSections(line)) {
        for (let i = 0; i < sec.length - 1; i += 1) {
          const meta = resolveLineSegmentMeta(line.segmentMeta, sec[i], sec[i + 1]);
          if (typeof meta.buildIndex === 'number' && Number.isFinite(meta.buildIndex)) {
            if (meta.buildIndex < existingMinIdx) {
              existingMinIdx = meta.buildIndex;
              existingMinAt =
                typeof meta.builtAt === 'number' ? meta.builtAt : BASE_SYNTH_MINUTE;
            }
          }
        }
      }
    }
  }
  if (!Number.isFinite(existingMinIdx)) existingMinIdx = 1;
  if (!Number.isFinite(existingMinAt)) existingMinAt = BASE_SYNTH_MINUTE;

  if (hasAnyRealStamp) {
    syntheticIdx = 1;
  }

  // 依照線路順序先收集預設順序表
  const orderedStationIds: string[] = [];
  const seenInLine = new Set<string>();
  for (const line of lines) {
    for (const sec of getLineSections(line)) {
      for (const sid of sec) {
        if (stations[sid] && !seenInLine.has(sid)) {
          seenInLine.add(sid);
          orderedStationIds.push(sid);
        }
      }
    }
  }
  for (const sid of Object.keys(stations)) {
    if (!seenInLine.has(sid)) {
      seenInLine.add(sid);
      orderedStationIds.push(sid);
    }
  }

  const synthStationStamp = new Map<string, { buildIndex: number; builtAt: number }>();
  const synthSegStamp = new Map<string, { buildIndex: number; builtAt: number }>();
  const synthDepotStamp = new Map<string, { buildIndex: number; builtAt: number }>();
  const synthSubStamp = new Map<string, { buildIndex: number; builtAt: number }>();

  // 取得一條線路區段陣列的連通推進順序（從最左／最上端點沿線連續推進，避免中途跳段）
  const orderSectionPairsContinuously = (
    line: MetroLine,
    sec: string[]
  ): Array<{ fromId: string; toId: string; pk: string }> => {
    const out: Array<{ fromId: string; toId: string; pk: string }> = [];
    if (sec.length < 2) return out;
    const first = stations[sec[0]];
    const last = stations[sec[sec.length - 1]];
    let orderedSec = sec;
    if (first && last) {
      const dLng = first.position.lng - last.position.lng;
      const shouldReverse =
        Math.abs(dLng) > 1e-5 ? dLng > 0 : first.position.lat < last.position.lat;
      if (shouldReverse) orderedSec = [...sec].reverse();
    }
    for (let i = 0; i < orderedSec.length - 1; i += 1) {
      const fromId = orderedSec[i];
      const toId = orderedSec[i + 1];
      if (!stations[fromId] || !stations[toId]) continue;
      out.push({ fromId, toId, pk: makePairKey(line.id, fromId, toId) });
    }
    return out;
  };

  // 若完全無時間戳，依線路順序沿各區段連續配發序號（從左／上端點一路推進到另一端）
  if (!hasAnyRealStamp) {
    for (const line of lines) {
      for (const sec of getLineSections(line)) {
        const pairs = orderSectionPairsContinuously(line, sec);
        for (const item of pairs) {
          if (synthSegStamp.has(item.pk)) continue;
          synthSegStamp.set(item.pk, nextSynthStamp());
        }
      }
    }
  } else {
    // 對於缺乏時間戳的預設既有區段（例如初始範本線），排在所有玩家新建造區段之前，且沿各線連續推進
    const missingPairs: string[] = [];
    for (const line of lines) {
      for (const sec of getLineSections(line)) {
        const pairs = orderSectionPairsContinuously(line, sec);
        for (const item of pairs) {
          const meta = resolveLineSegmentMeta(line.segmentMeta, item.fromId, item.toId);
          if (
            typeof meta.buildIndex !== 'number' &&
            !synthSegStamp.has(item.pk) &&
            !missingPairs.includes(item.pk)
          ) {
            missingPairs.push(item.pk);
          }
        }
      }
    }
    const baseMissingIdx = existingMinIdx - missingPairs.length;
    const baseMissingAt = Math.max(0, existingMinAt - missingPairs.length * 10);
    missingPairs.forEach((pk, idx) => {
      hasSyntheticStamps = true;
      synthSegStamp.set(pk, {
        buildIndex: baseMissingIdx + idx,
        builtAt: baseMissingAt + idx * 10,
      });
    });
  }

  // 回放僅保留線路區間與通車事件，不含獨立站點／車輛段／變電所事件
  void stationAdded;
  void synthStationStamp;
  void synthDepotStamp;
  void synthSubStamp;

  // 1. 回放模式僅呈現線路生長，不產生獨立車站事件
  // 2. 區間連線與開通分段事件
  for (const line of lines) {
    const sections = getLineSections(line);
    let lineFirstSeg = true;
    for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
      const sec = sections[sIdx];
      for (let i = 0; i < sec.length - 1; i += 1) {
        const fromId = sec[i];
        const toId = sec[i + 1];
        const stA = stations[fromId];
        const stB = stations[toId];
        if (!stA || !stB) continue;
        const pk = makePairKey(line.id, fromId, toId);
        if (pairAdded.has(pk)) continue;
        pairAdded.add(pk);

        const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
        const directKey = `${fromId}->${toId}`;
        const revKey = `${toId}->${fromId}`;
        const metaKey = line.segmentMeta[directKey]
          ? directKey
          : line.segmentMeta[revKey]
          ? revKey
          : directKey;

        const isOp = meta.status !== 'under-construction' && meta.status !== 'ready-to-open';
        const stamp =
          typeof meta.buildIndex === 'number'
            ? {
                buildIndex: meta.buildIndex,
                builtAt:
                  typeof meta.builtAt === 'number' ? meta.builtAt : BASE_SYNTH_MINUTE,
              }
            : synthSegStamp.get(pk) ?? { buildIndex: 1, builtAt: BASE_SYNTH_MINUTE };

        rawEvents.push({
          id: `ev-seg-${line.id}-${fromId}-${toId}`,
          kind: 'segment',
          buildIndex: stamp.buildIndex,
          builtAt: stamp.builtAt,
          label: `${line.name} ${stA.name}—${stB.name}`,
          sublabel: isOp ? '區間連線' : '規劃預留',
          color: line.color,
          lineId: line.id,
          fromId,
          toId,
          metaKey,
          isOperationalSegment: isOp,
          sectionIndex: sIdx,
          isMilestone: lineFirstSeg,
        });
        lineFirstSeg = false;

        // 回放為單一連續純線條，不額外產生重複的「正式通車」分段閃爍事件
      }
    }
  }

  const getEventAnchor = (ev: BuildTimelineEvent): { lng: number; lat: number } => {
    if (ev.fromId && ev.toId) {
      const a = stations[ev.fromId];
      const b = stations[ev.toId];
      if (a && b) {
        return {
          lng: (a.position.lng + b.position.lng) * 0.5,
          lat: (a.position.lat + b.position.lat) * 0.5,
        };
      }
    }
    return { lng: 0, lat: 0 };
  };

  // 嚴格依真實建造先後排序：例如「一號線建完 -> 二號線 -> 一號線延伸」
  // 絕不把後期才延伸的區間往前合併到原本路線裡
  rawEvents.sort((a, b) => {
    if (a.buildIndex !== b.buildIndex) return a.buildIndex - b.buildIndex;
    if (a.builtAt !== b.builtAt) return a.builtAt - b.builtAt;
    const pDiff = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
    if (pDiff !== 0) return pDiff;
    const anchorA = getEventAnchor(a);
    const anchorB = getEventAnchor(b);
    const dLng = anchorA.lng - anchorB.lng;
    if (Math.abs(dLng) > 1e-5) return dLng;
    const dLat = anchorB.lat - anchorA.lat;
    if (Math.abs(dLat) > 1e-5) return dLat;
    return a.id.localeCompare(b.id);
  });

  // 僅針對「同一時刻、同一條線」的並列批次，沿已建端點連續往外串接，保留跨線真實先後順序
  const buildOrderEvents: BuildTimelineEvent[] = [];
  const builtNodesByLine = new Map<string, Set<string>>();
  let cursor = 0;
  while (cursor < rawEvents.length) {
    const first = rawEvents[cursor];
    let end = cursor + 1;
    while (
      end < rawEvents.length &&
      rawEvents[end].buildIndex === first.buildIndex &&
      rawEvents[end].builtAt === first.builtAt &&
      rawEvents[end].lineId === first.lineId
    ) {
      end += 1;
    }
    const batch = rawEvents.slice(cursor, end);
    cursor = end;

    if (batch.length <= 1 || !first.lineId) {
      for (const ev of batch) {
        buildOrderEvents.push(ev);
        if (ev.lineId) {
          const ns = builtNodesByLine.get(ev.lineId) ?? new Set<string>();
          if (ev.fromId) ns.add(ev.fromId);
          if (ev.toId) ns.add(ev.toId);
          builtNodesByLine.set(ev.lineId, ns);
        }
      }
      continue;
    }

    const ns = builtNodesByLine.get(first.lineId) ?? new Set<string>();
    const remaining = [...batch];
    while (remaining.length > 0) {
      let pickIdx = remaining.findIndex(
        (e) =>
          (e.fromId && ns.has(e.fromId)) ||
          (e.toId && ns.has(e.toId))
      );
      if (pickIdx < 0) pickIdx = 0;
      const [picked] = remaining.splice(pickIdx, 1);
      buildOrderEvents.push(picked);
      if (picked.fromId) ns.add(picked.fromId);
      if (picked.toId) ns.add(picked.toId);
    }
    builtNodesByLine.set(first.lineId, ns);
  }

  let finalEvents = buildOrderEvents;
  if (orderMode === 'custom' && options?.customOrderIds && options.customOrderIds.length > 0) {
    const rankMap = new Map<string, number>();
    options.customOrderIds.forEach((id, idx) => {
      if (!rankMap.has(id)) rankMap.set(id, idx);
    });
    const defaultIndexMap = new Map<string, number>();
    buildOrderEvents.forEach((ev, idx) => defaultIndexMap.set(ev.id, idx));
    finalEvents = [...buildOrderEvents].sort((a, b) => {
      const ra = rankMap.get(a.id);
      const rb = rankMap.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return (defaultIndexMap.get(a.id) ?? 0) - (defaultIndexMap.get(b.id) ?? 0);
    });
  }

  const minBuiltAt =
    finalEvents.length > 0 ? finalEvents[0].builtAt : fallbackCurrentMinute;
  const maxBuiltAt =
    finalEvents.length > 0
      ? finalEvents[finalEvents.length - 1].builtAt
      : fallbackCurrentMinute;

  return {
    events: finalEvents,
    totalSteps: finalEvents.length,
    minBuiltAt,
    maxBuiltAt,
    hasSyntheticStamps,
  };
}

/**
 * 將一組已建成的無向邊重組為盡可能長的連續區段陣列，
 * 以便地圖線路繪製、環線偵測與列車模擬無縫運作。
 */
function groupEdgesIntoSections(
  edges: Array<{ fromId: string; toId: string }>
): string[][] {
  if (edges.length === 0) return [];
  const adj = new Map<string, number[]>();
  edges.forEach((e, idx) => {
    const a = adj.get(e.fromId) ?? [];
    a.push(idx);
    adj.set(e.fromId, a);
    const b = adj.get(e.toId) ?? [];
    b.push(idx);
    adj.set(e.toId, b);
  });

  const used = new Set<number>();
  const sections: string[][] = [];

  const traceFrom = (startNode: string, firstEdgeIdx: number): string[] => {
    const path: string[] = [startNode];
    let cur = startNode;
    let edgeIdx: number | undefined = firstEdgeIdx;

    while (edgeIdx !== undefined && !used.has(edgeIdx)) {
      used.add(edgeIdx);
      const edge = edges[edgeIdx];
      const next = edge.fromId === cur ? edge.toId : edge.fromId;
      path.push(next);
      cur = next;
      if (cur === startNode) break;
      const nextCandidates = (adj.get(cur) ?? []).filter((i) => !used.has(i));
      edgeIdx = nextCandidates[0];
    }
    return path;
  };

  // 先從度數為 1 的端點出發
  for (const [node, edgeIndices] of adj.entries()) {
    const avail = edgeIndices.filter((i) => !used.has(i));
    if (avail.length === 1) {
      sections.push(traceFrom(node, avail[0]));
    }
  }

  // 再處理閉合環線或剩餘度數 >= 2 的連通分量
  for (let i = 0; i < edges.length; i += 1) {
    if (used.has(i)) continue;
    sections.push(traceFrom(edges[i].fromId, i));
  }

  return sections;
}

/**
 * 計算指定時間軸進度（0..totalSteps 的連續浮點數）所對應的路網快照與生長動畫狀態。
 */
export function projectNetworkAtReplayStep(
  base: {
    stations: Record<string, MetroStation>;
    lines: MetroLine[];
    depots: Record<string, MetroDepot>;
    substations: Record<string, MetroSubstation>;
  },
  timeline: BuildTimeline,
  progressFloat: number,
  options: { showFutureGhost: boolean; reversedEventIds?: string[] }
): ReplayNetworkProjection {
  const total = timeline.totalSteps;
  const clamped = Math.max(0, Math.min(total, progressFloat));
  const completedCount = Math.floor(clamped);
  const partialFrac = clamped - completedCount;

  const builtStations: Record<string, MetroStation> = {};
  const builtDepots: Record<string, MetroDepot> = {};
  const builtSubstations: Record<string, MetroSubstation> = {};
  const builtEdgesByLine = new Map<
    string,
    Array<{ fromId: string; toId: string; isOpened: boolean; meta: SegmentMeta; key: string }>
  >();
  const builtPairSet = new Set<string>();
  const openedPairSet = new Set<string>();
  const growingSegments: ReplayGrowingSegment[] = [];

  // 先把已完成事件納入
  for (let i = 0; i < completedCount; i += 1) {
    const ev = timeline.events[i];
    if (ev.kind === 'station' && ev.stationId) {
      const st = base.stations[ev.stationId];
      if (st) builtStations[st.id] = st;
    } else if (ev.kind === 'depot' && ev.depotId) {
      const dp = base.depots[ev.depotId];
      if (dp) builtDepots[dp.id] = dp;
    } else if (ev.kind === 'substation' && ev.substationId) {
      const sub = base.substations[ev.substationId];
      if (sub) builtSubstations[sub.id] = sub;
    } else if (
      ev.kind === 'segment' &&
      ev.lineId &&
      ev.fromId &&
      ev.toId
    ) {
      const line = base.lines.find((l) => l.id === ev.lineId);
      const stA = base.stations[ev.fromId];
      const stB = base.stations[ev.toId];
      if (!line || !stA || !stB) continue;
      // 確保端點車站已可見，避免懸空線段
      builtStations[stA.id] = stA;
      builtStations[stB.id] = stB;
      const pk = makePairKey(line.id, ev.fromId, ev.toId);
      builtPairSet.add(pk);
      const meta = resolveLineSegmentMeta(line.segmentMeta, ev.fromId, ev.toId);
      const hasLaterOpen = timeline.events.some(
        (other) =>
          other.kind === 'section-open' &&
          other.lineId === ev.lineId &&
          other.fromId &&
          other.toId &&
          makePairKey(line.id, other.fromId, other.toId) === pk
      );
      const isOpened = hasLaterOpen
        ? openedPairSet.has(pk)
        : meta.status !== 'under-construction' && meta.status !== 'ready-to-open';
      const arr = builtEdgesByLine.get(line.id) ?? [];
      arr.push({
        fromId: ev.fromId,
        toId: ev.toId,
        isOpened,
        meta,
        key: `${ev.fromId}->${ev.toId}`,
      });
      builtEdgesByLine.set(line.id, arr);
    } else if (
      ev.kind === 'section-open' &&
      ev.lineId &&
      ev.fromId &&
      ev.toId
    ) {
      const pk = makePairKey(ev.lineId, ev.fromId, ev.toId);
      openedPairSet.add(pk);
      const arr = builtEdgesByLine.get(ev.lineId);
      if (arr) {
        const hit = arr.find(
          (e) => makePairKey(ev.lineId!, e.fromId, e.toId) === pk
        );
        if (hit) hit.isOpened = true;
      }
    }
  }

  // 處理目前正在「生長中」的那一筆事件（0 < partialFrac < 1）
  const activeEvent =
    completedCount < total ? timeline.events[completedCount] : null;
  if (activeEvent && partialFrac > 0.02) {
    if (activeEvent.kind === 'station' && activeEvent.stationId && partialFrac >= 0.12) {
      const st = base.stations[activeEvent.stationId];
      if (st) builtStations[st.id] = st;
    } else if (activeEvent.kind === 'depot' && activeEvent.depotId && partialFrac >= 0.15) {
      const dp = base.depots[activeEvent.depotId];
      if (dp) builtDepots[dp.id] = dp;
    } else if (
      activeEvent.kind === 'substation' &&
      activeEvent.substationId &&
      partialFrac >= 0.15
    ) {
      const sub = base.substations[activeEvent.substationId];
      if (sub) builtSubstations[sub.id] = sub;
    } else if (
      activeEvent.kind === 'segment' &&
      activeEvent.lineId &&
      activeEvent.fromId &&
      activeEvent.toId
    ) {
      const line = base.lines.find((l) => l.id === activeEvent.lineId);
      const stA = base.stations[activeEvent.fromId];
      const stB = base.stations[activeEvent.toId];
      if (line && stA && stB) {
        builtStations[stA.id] = stA;
        builtStations[stB.id] = stB;
        const meta = resolveLineSegmentMeta(
          line.segmentMeta,
          activeEvent.fromId,
          activeEvent.toId
        );
        const oriented = orientLeftTopFirst(
          stA.position,
          stB.position,
          meta.waypoints
        );
        growingSegments.push({
          key: `grow-${activeEvent.id}`,
          lineId: line.id,
          color: line.color,
          fromPos: oriented.fromPos,
          toPos: oriented.toPos,
          waypoints: oriented.waypoints,
          progress: partialFrac,
          isPlanned: !activeEvent.isOperationalSegment,
        });
      }
    } else if (
      activeEvent.kind === 'section-open' &&
      activeEvent.lineId &&
      activeEvent.fromId &&
      activeEvent.toId
    ) {
      const line = base.lines.find((l) => l.id === activeEvent.lineId);
      const stA = base.stations[activeEvent.fromId];
      const stB = base.stations[activeEvent.toId];
      if (line && stA && stB) {
        const meta = resolveLineSegmentMeta(
          line.segmentMeta,
          activeEvent.fromId,
          activeEvent.toId
        );
        const oriented = orientLeftTopFirst(
          stA.position,
          stB.position,
          meta.waypoints
        );
        growingSegments.push({
          key: `open-${activeEvent.id}`,
          lineId: line.id,
          color: line.color,
          fromPos: oriented.fromPos,
          toPos: oriented.toPos,
          waypoints: oriented.waypoints,
          progress: partialFrac,
          isPlanned: false,
          isOpeningFlash: true,
        });
      }
    }
  }

  // 重組已建成的線路與分段 Meta
  const builtLines: MetroLine[] = [];
  for (const baseLine of base.lines) {
    const edges = builtEdgesByLine.get(baseLine.id);
    if (!edges || edges.length === 0) continue;
    const sections = groupEdgesIntoSections(edges);
    const nextMeta: Record<string, SegmentMeta> = {};
    for (const e of edges) {
      const metaCopy: SegmentMeta = { ...e.meta };
      if (e.isOpened) {
        delete metaCopy.status;
        delete metaCopy.constructionStartTotalMinute;
        delete metaCopy.constructionDurationMinutes;
      } else {
        metaCopy.status = 'under-construction';
      }
      nextMeta[e.key] = metaCopy;
    }
    builtLines.push(syncLineWithSections(baseLine, sections, nextMeta));
  }

  // 若車輛段的接駁車站尚未建成，暫時隱藏出入段接駁線
  for (const [dpId, dp] of Object.entries(builtDepots)) {
    if (dp.connectedStationId && !builtStations[dp.connectedStationId]) {
      builtDepots[dpId] = { ...dp, connectedStationId: null };
    }
  }

  // 建立單一連續無分段的回放線路（將已完成區段與生長中的區間合併為同一條 GeoPoint[]）
  const reversedEventSet = new Set(options.reversedEventIds ?? []);
  const continuousLines: ReplayContinuousLine[] = [];
  const activeSeg =
    activeEvent &&
    partialFrac > 0.005 &&
    activeEvent.kind === 'segment' &&
    activeEvent.lineId &&
    activeEvent.fromId &&
    activeEvent.toId
      ? {
          eventId: activeEvent.id,
          lineId: activeEvent.lineId,
          fromId: activeEvent.fromId,
          toId: activeEvent.toId,
          frac: partialFrac,
          reversed: reversedEventSet.has(activeEvent.id),
        }
      : null;

  for (const baseLine of base.lines) {
    const edges = builtEdgesByLine.get(baseLine.id) ?? [];
    const sections = groupEdgesIntoSections(edges);
    const isGrowingOnThisLine = Boolean(
      activeSeg && activeSeg.lineId === baseLine.id
    );
    let attachedGrowing = false;

    const sectionObjs = sections.map((sec, sIdx) => ({
      sec,
      sIdx,
      pts: buildSectionGeoPoints(baseLine, sec, base.stations, 18),
    }));

    if (isGrowingOnThisLine && activeSeg) {
      const stA = base.stations[activeSeg.fromId];
      const stB = base.stations[activeSeg.toId];
      if (stA && stB) {
        // 優先接續在既有區段的頭尾端點上，確保「線路延伸一定從延伸的那端開始接」且全程是同一條不中斷的 polyline
        for (const sObj of sectionObjs) {
          if (sObj.sec.length < 2) continue;
          const headId = sObj.sec[0];
          const tailId = sObj.sec[sObj.sec.length - 1];

          let startId: string | null = null;
          let endId: string | null = null;
          let attachSide: 'head' | 'tail' | null = null;

          if (tailId === activeSeg.fromId) {
            startId = activeSeg.fromId;
            endId = activeSeg.toId;
            attachSide = 'tail';
          } else if (tailId === activeSeg.toId) {
            startId = activeSeg.toId;
            endId = activeSeg.fromId;
            attachSide = 'tail';
          } else if (headId === activeSeg.fromId) {
            startId = activeSeg.fromId;
            endId = activeSeg.toId;
            attachSide = 'head';
          } else if (headId === activeSeg.toId) {
            startId = activeSeg.toId;
            endId = activeSeg.fromId;
            attachSide = 'head';
          }

          if (startId && endId && attachSide) {
            const startSt = base.stations[startId];
            const endSt = base.stations[endId];
            const meta = resolveLineSegmentMeta(
              baseLine.segmentMeta,
              startId,
              endId
            );
            const fullCurve = sampleSegmentCurve(
              startSt.position,
              endSt.position,
              meta.waypoints,
              24
            );
            const sliced = sliceGeoPolylineByFraction(fullCurve, activeSeg.frac);
            if (sliced.length >= 2) {
              if (attachSide === 'tail') {
                for (const pt of sliced) {
                  appendUniqueGeoPoint(sObj.pts, pt);
                }
              } else {
                const prefix = [...sliced].reverse();
                const merged: GeoPoint[] = [];
                for (const pt of prefix) appendUniqueGeoPoint(merged, pt);
                for (const pt of sObj.pts) appendUniqueGeoPoint(merged, pt);
                sObj.pts = merged;
              }
              attachedGrowing = true;
              break;
            }
          }
        }
      }
    }

    for (const sObj of sectionObjs) {
      if (sObj.pts.length >= 2) {
        continuousLines.push({
          key: `cl-${baseLine.id}-${sObj.sIdx}`,
          lineId: baseLine.id,
          color: baseLine.color,
          points: sObj.pts,
        });
      }
    }

    // 若生長中的區間是支線分岔或全新獨立起點
    if (isGrowingOnThisLine && activeSeg && !attachedGrowing) {
      const stA = base.stations[activeSeg.fromId];
      const stB = base.stations[activeSeg.toId];
      if (stA && stB) {
        const builtNodeIds = new Set<string>();
        for (const sObj of sectionObjs) {
          for (const sid of sObj.sec) builtNodeIds.add(sid);
        }
        let growFromId = activeSeg.fromId;
        let growToId = activeSeg.toId;
        if (builtNodeIds.has(activeSeg.toId) && !builtNodeIds.has(activeSeg.fromId)) {
          growFromId = activeSeg.toId;
          growToId = activeSeg.fromId;
        } else if (
          !builtNodeIds.has(activeSeg.fromId) &&
          !builtNodeIds.has(activeSeg.toId)
        ) {
          const dLng = stA.position.lng - stB.position.lng;
          const shouldSwap =
            Math.abs(dLng) > 1e-5 ? dLng > 0 : stA.position.lat < stB.position.lat;
          if (shouldSwap) {
            growFromId = activeSeg.toId;
            growToId = activeSeg.fromId;
          }
          // 僅在尚未接上既有線路時套用使用者指定起訖反轉
          if (activeSeg.reversed) {
            const tmp = growFromId;
            growFromId = growToId;
            growToId = tmp;
          }
        }
        const startSt = base.stations[growFromId];
        const endSt = base.stations[growToId];
        const meta = resolveLineSegmentMeta(
          baseLine.segmentMeta,
          growFromId,
          growToId
        );
        const fullCurve = sampleSegmentCurve(
          startSt.position,
          endSt.position,
          meta.waypoints,
          24
        );
        const sliced = sliceGeoPolylineByFraction(fullCurve, activeSeg.frac);
        if (sliced.length >= 2) {
          continuousLines.push({
            key: `cl-grow-${baseLine.id}-${activeSeg.fromId}-${activeSeg.toId}`,
            lineId: baseLine.id,
            color: baseLine.color,
            points: sliced,
          });
        }
      }
    }
  }

  // 尚未建成的底線預覽：同樣將整條線路拼接為單一連續細實線（無分段、無虛線、無站點圓點）
  const ghostLines: ReplayContinuousLine[] = [];
  if (options.showFutureGhost) {
    for (const line of base.lines) {
      const sections = getLineSections(line);
      for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
        const pts = buildSectionGeoPoints(line, sections[sIdx], base.stations, 18);
        if (pts.length >= 2) {
          ghostLines.push({
            key: `gl-${line.id}-${sIdx}`,
            lineId: line.id,
            color: line.color,
            points: pts,
          });
        }
      }
    }
  }

  const currentEvent =
    completedCount > 0 && (partialFrac === 0 || completedCount >= total)
      ? timeline.events[completedCount - 1]
      : activeEvent ?? timeline.events[Math.max(0, total - 1)] ?? null;

  const displayTotalMinute = currentEvent
    ? currentEvent.builtAt
    : timeline.minBuiltAt;

  return {
    stations: builtStations,
    lines: builtLines,
    depots: base.depots,
    substations: base.substations,
    overlay: {
      active: true,
      showFutureGhost: options.showFutureGhost,
      progress: clamped,
      continuousLines,
      ghostLines,
      growingSegments: [],
      ghostSegments: [],
      ghostStations: [],
    },
    currentEvent,
    displayTotalMinute,
    completedStepCount: Math.min(total, completedCount + (partialFrac >= 0.99 ? 1 : 0)),
  };
}
