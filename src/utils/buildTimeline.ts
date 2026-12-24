import type {
  GeoPoint,
  MetroDepot,
  MetroLine,
  MetroStation,
  MetroSubstation,
  SegmentMeta,
} from '../types/metro';
import {
  getLineSections,
  resolveLineSegmentMeta,
  syncLineWithSections,
} from './lineSections';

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

export interface ReplayOverlayState {
  active: boolean;
  showFutureGhost: boolean;
  progress: number;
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
  fallbackCurrentMinute = 440
): BuildTimeline {
  const rawEvents: BuildTimelineEvent[] = [];
  const stationAdded = new Set<string>();
  const pairAdded = new Set<string>();
  let hasSyntheticStamps = false;

  // 為缺乏時間戳的實體準備合理的合成基線（以現有線路 -> 分段 -> 車站順序遞增，展現自然的生長節奏）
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

  // 先檢查既有最大時間戳，讓需要補齊的舊物件不會壓過已有時間戳
  const existingMaxIdx = getMaxBuildIndex(stations, lines, depots, substations);
  const hasAnyRealStamp = existingMaxIdx > 0;

  if (hasAnyRealStamp) {
    syntheticIdx = 1;
  }

  // 依照線路與區段順序先收集預設順序表，確保舊存檔回放呈現優雅的沿線推進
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

  // 若完全無時間戳，沿線交替配發「建站 -> 連線」序號，讓動畫呈現邊建邊連的自然感
  if (!hasAnyRealStamp) {
    const placedSt = new Set<string>();
    for (const line of lines) {
      const sections = getLineSections(line);
      for (const sec of sections) {
        for (let i = 0; i < sec.length; i += 1) {
          const sid = sec[i];
          if (stations[sid] && !placedSt.has(sid)) {
            placedSt.add(sid);
            synthStationStamp.set(sid, nextSynthStamp());
          }
          if (i > 0) {
            const fromId = sec[i - 1];
            const toId = sec[i];
            const pk = makePairKey(line.id, fromId, toId);
            if (stations[fromId] && stations[toId] && !synthSegStamp.has(pk)) {
              synthSegStamp.set(pk, nextSynthStamp());
            }
          }
        }
      }
    }
    for (const sid of orderedStationIds) {
      if (!placedSt.has(sid)) {
        placedSt.add(sid);
        synthStationStamp.set(sid, nextSynthStamp());
      }
    }
    for (const dp of Object.values(depots)) {
      synthDepotStamp.set(dp.id, nextSynthStamp());
    }
    for (const sub of Object.values(substations)) {
      synthSubStamp.set(sub.id, nextSynthStamp());
    }
  } else {
    let tailIdx = existingMaxIdx + 1;
    const ensureTail = () => {
      const idx = tailIdx;
      tailIdx += 1;
      hasSyntheticStamps = true;
      return {
        buildIndex: idx,
        builtAt: Math.max(fallbackCurrentMinute, BASE_SYNTH_MINUTE + idx * 10),
      };
    };
    for (const sid of orderedStationIds) {
      if (typeof stations[sid].buildIndex !== 'number') {
        synthStationStamp.set(sid, {
          buildIndex: Math.max(0.1, syntheticIdx * 0.001),
          builtAt: BASE_SYNTH_MINUTE + syntheticIdx,
        });
        syntheticIdx += 1;
        hasSyntheticStamps = true;
      }
    }
    for (const line of lines) {
      for (const sec of getLineSections(line)) {
        for (let i = 0; i < sec.length - 1; i += 1) {
          const fromId = sec[i];
          const toId = sec[i + 1];
          const pk = makePairKey(line.id, fromId, toId);
          const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
          if (typeof meta.buildIndex !== 'number' && !synthSegStamp.has(pk)) {
            synthSegStamp.set(pk, ensureTail());
          }
        }
      }
    }
    for (const dp of Object.values(depots)) {
      if (typeof dp.buildIndex !== 'number') {
        synthDepotStamp.set(dp.id, ensureTail());
      }
    }
    for (const sub of Object.values(substations)) {
      if (typeof sub.buildIndex !== 'number') {
        synthSubStamp.set(sub.id, ensureTail());
      }
    }
  }

  // 1. 車站建造事件
  for (const sid of orderedStationIds) {
    const st = stations[sid];
    if (!st || stationAdded.has(sid)) continue;
    stationAdded.add(sid);
    const stamp =
      typeof st.buildIndex === 'number'
        ? {
            buildIndex: st.buildIndex,
            builtAt: typeof st.builtAt === 'number' ? st.builtAt : BASE_SYNTH_MINUTE,
          }
        : synthStationStamp.get(sid) ?? { buildIndex: 1, builtAt: BASE_SYNTH_MINUTE };
    rawEvents.push({
      id: `ev-st-${sid}`,
      kind: 'station',
      buildIndex: stamp.buildIndex,
      builtAt: stamp.builtAt,
      label: st.name,
      sublabel: '新建車站',
      color: '#0f172a',
      stationId: sid,
    });
  }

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

        // 若區間具有獨立的「正式開通」時間戳且晚於建造序號，額外生成一筆開通事件
        if (
          isOp &&
          typeof meta.openedBuildIndex === 'number' &&
          meta.openedBuildIndex > stamp.buildIndex
        ) {
          rawEvents.push({
            id: `ev-open-${line.id}-${fromId}-${toId}`,
            kind: 'section-open',
            buildIndex: meta.openedBuildIndex,
            builtAt:
              typeof meta.openedAt === 'number' ? meta.openedAt : stamp.builtAt + 10,
            label: `${line.name} ${stA.name}—${stB.name}`,
            sublabel: '正式通車',
            color: line.color,
            lineId: line.id,
            fromId,
            toId,
            metaKey,
            isOperationalSegment: true,
            sectionIndex: sIdx,
            isMilestone: true,
          });
        }
      }
    }
  }

  // 3. 車輛段 / 停車場事件
  for (const dp of Object.values(depots)) {
    const stamp =
      typeof dp.buildIndex === 'number'
        ? {
            buildIndex: dp.buildIndex,
            builtAt: typeof dp.builtAt === 'number' ? dp.builtAt : BASE_SYNTH_MINUTE,
          }
        : synthDepotStamp.get(dp.id) ?? { buildIndex: 1, builtAt: BASE_SYNTH_MINUTE };
    rawEvents.push({
      id: `ev-dp-${dp.id}`,
      kind: 'depot',
      buildIndex: stamp.buildIndex,
      builtAt: stamp.builtAt,
      label: dp.name,
      sublabel: dp.tier === 'stabling-yard' ? '新建停車場' : '新建車輛段',
      color: '#334155',
      depotId: dp.id,
      isMilestone: true,
    });
  }

  // 4. 主變電所事件
  for (const sub of Object.values(substations)) {
    const stamp =
      typeof sub.buildIndex === 'number'
        ? {
            buildIndex: sub.buildIndex,
            builtAt: typeof sub.builtAt === 'number' ? sub.builtAt : BASE_SYNTH_MINUTE,
          }
        : synthSubStamp.get(sub.id) ?? { buildIndex: 1, builtAt: BASE_SYNTH_MINUTE };
    rawEvents.push({
      id: `ev-sub-${sub.id}`,
      kind: 'substation',
      buildIndex: stamp.buildIndex,
      builtAt: stamp.builtAt,
      label: sub.name,
      sublabel: '新建主變電所',
      color: '#d97706',
      substationId: sub.id,
      isMilestone: true,
    });
  }

  rawEvents.sort((a, b) => {
    if (a.buildIndex !== b.buildIndex) return a.buildIndex - b.buildIndex;
    if (a.builtAt !== b.builtAt) return a.builtAt - b.builtAt;
    const pDiff = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
    if (pDiff !== 0) return pDiff;
    return a.id.localeCompare(b.id);
  });

  const minBuiltAt =
    rawEvents.length > 0 ? rawEvents[0].builtAt : fallbackCurrentMinute;
  const maxBuiltAt =
    rawEvents.length > 0
      ? rawEvents[rawEvents.length - 1].builtAt
      : fallbackCurrentMinute;

  return {
    events: rawEvents,
    totalSteps: rawEvents.length,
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
  options: { showFutureGhost: boolean }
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
        growingSegments.push({
          key: `grow-${activeEvent.id}`,
          lineId: line.id,
          color: line.color,
          fromPos: stA.position,
          toPos: stB.position,
          waypoints: meta.waypoints,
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
        growingSegments.push({
          key: `open-${activeEvent.id}`,
          lineId: line.id,
          color: line.color,
          fromPos: stA.position,
          toPos: stB.position,
          waypoints: meta.waypoints,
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

  // 尚未建成的幽靈預覽（可切換開啟/關閉）
  const ghostSegments: ReplayGhostSegment[] = [];
  const ghostStations: Array<{ id: string; position: GeoPoint; name: string }> = [];
  if (options.showFutureGhost) {
    for (const st of Object.values(base.stations)) {
      if (!builtStations[st.id]) {
        ghostStations.push({ id: st.id, position: st.position, name: st.name });
      }
    }
    const ghostSeen = new Set<string>();
    for (const line of base.lines) {
      for (const sec of getLineSections(line)) {
        for (let i = 0; i < sec.length - 1; i += 1) {
          const fromId = sec[i];
          const toId = sec[i + 1];
          const pk = makePairKey(line.id, fromId, toId);
          if (builtPairSet.has(pk) || ghostSeen.has(pk)) continue;
          ghostSeen.add(pk);
          const stA = base.stations[fromId];
          const stB = base.stations[toId];
          if (!stA || !stB) continue;
          const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
          ghostSegments.push({
            key: pk,
            color: line.color,
            fromPos: stA.position,
            toPos: stB.position,
            waypoints: meta.waypoints,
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
    depots: builtDepots,
    substations: builtSubstations,
    overlay: {
      active: true,
      showFutureGhost: options.showFutureGhost,
      progress: clamped,
      growingSegments,
      ghostSegments,
      ghostStations,
    },
    currentEvent,
    displayTotalMinute,
    completedStepCount: Math.min(total, completedCount + (partialFrac >= 0.99 ? 1 : 0)),
  };
}
