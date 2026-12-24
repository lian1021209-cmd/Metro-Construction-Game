import type {
  MetroLine,
  MetroStation,
  OpeningPhase,
  SegmentMeta,
} from '../types/metro';

export function makeDirectedSegmentKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

export function resolveLineSegmentMeta(
  segmentMeta: Record<string, SegmentMeta>,
  fromId: string,
  toId: string
): SegmentMeta {
  const forward = segmentMeta[makeDirectedSegmentKey(fromId, toId)];
  if (forward) return forward;
  const reverse = segmentMeta[makeDirectedSegmentKey(toId, fromId)];
  if (reverse) {
    return {
      ...reverse,
      waypoints: reverse.waypoints ? [...reverse.waypoints].reverse() : undefined,
    };
  }
  return { alignment: 'underground', designSpeedKmh: 80, status: 'operational' };
}

export function isSegmentOperational(meta?: SegmentMeta): boolean {
  return meta?.status !== 'under-construction' && meta?.status !== 'ready-to-open';
}

export function isSegmentReadyToOpen(meta?: SegmentMeta): boolean {
  return meta?.status === 'ready-to-open';
}

export function getPhaseSegmentPairs(
  phase: OpeningPhase
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < phase.stationIds.length - 1; i += 1) {
    const a = phase.stationIds[i];
    const b = phase.stationIds[i + 1];
    if (a && b && a !== b) {
      pairs.push([a, b]);
    }
  }
  return pairs;
}

function sameUndirectedPair(
  a1: string,
  a2: string,
  b1: string,
  b2: string
): boolean {
  return (a1 === b1 && a2 === b2) || (a1 === b2 && a2 === b1);
}

/**
 * 查找覆盖指定区间的「分段开通区间」（优先返回尚未开通的区间）。
 */
export function findOpeningPhaseForSegment(
  line: MetroLine | undefined,
  fromId: string,
  toId: string
): OpeningPhase | null {
  const phases = line?.openingPhases;
  if (!phases || phases.length === 0) return null;
  let openedMatch: OpeningPhase | null = null;
  for (const phase of phases) {
    const hit = getPhaseSegmentPairs(phase).some(([pa, pb]) =>
      sameUndirectedPair(pa, pb, fromId, toId)
    );
    if (!hit) continue;
    if (!phase.opened) return phase;
    if (!openedMatch) openedMatch = phase;
  }
  return openedMatch;
}

/**
 * 若该区间属于某个尚未手动开通的分段开通区间，则无论单段状态为何均强制视为不可运营。
 */
export function isSegmentBlockedByUnopenedPhase(
  line: MetroLine | undefined,
  fromId: string,
  toId: string
): boolean {
  const phases = line?.openingPhases;
  if (!phases || phases.length === 0) return false;
  for (const phase of phases) {
    if (phase.opened) continue;
    const hit = getPhaseSegmentPairs(phase).some(([pa, pb]) =>
      sameUndirectedPair(pa, pb, fromId, toId)
    );
    if (hit) return true;
  }
  return false;
}

export function isSegmentEffectivelyOperational(
  line: MetroLine | undefined,
  meta: SegmentMeta | undefined,
  fromId: string,
  toId: string
): boolean {
  return (
    isSegmentOperational(meta) &&
    !isSegmentBlockedByUnopenedPhase(line, fromId, toId)
  );
}

export function canOpenSegmentIndividually(
  line: MetroLine | undefined,
  fromId: string,
  toId: string
): { allowed: boolean; phase: OpeningPhase | null } {
  const phases = line?.openingPhases;
  if (!phases || phases.length === 0) return { allowed: true, phase: null };
  for (const phase of phases) {
    if (phase.opened) continue;
    const hit = getPhaseSegmentPairs(phase).some(([pa, pb]) =>
      sameUndirectedPair(pa, pb, fromId, toId)
    );
    if (hit) {
      return { allowed: false, phase };
    }
  }
  return { allowed: true, phase: null };
}

export interface OpeningPhaseEvaluation {
  phase: OpeningPhase;
  totalSegments: number;
  completedSegments: number;
  readySegments: number;
  operationalSegments: number;
  underConstructionSegments: number;
  missingStations: string[];
  missingSegments: number;
  /** 整段所有车站与中间轨道均已完工，且尚未手动开通（此时才解锁「开通运营」按钮） */
  isReadyToOpen: boolean;
  /** 已经由玩家手动确认整段开通，且所有车站与轨道均有效且非在建 */
  isFullyOpen: boolean;
}

export function evaluateOpeningPhaseStatus(
  line: MetroLine,
  phase: OpeningPhase,
  stations: Record<string, MetroStation>
): OpeningPhaseEvaluation {
  const sections = getLineSections(line);
  const existingPairKeys = new Set<string>();
  for (const sec of sections) {
    for (let i = 0; i < sec.length - 1; i += 1) {
      existingPairKeys.add(makeDirectedSegmentKey(sec[i], sec[i + 1]));
      existingPairKeys.add(makeDirectedSegmentKey(sec[i + 1], sec[i]));
    }
  }

  const missingStations: string[] = [];
  for (const stId of phase.stationIds) {
    if (!stations[stId]) {
      missingStations.push(stId);
    }
  }

  const pairs = getPhaseSegmentPairs(phase);
  let completedSegments = 0;
  let readySegments = 0;
  let operationalSegments = 0;
  let underConstructionSegments = 0;
  let missingSegments = 0;

  for (const [fromId, toId] of pairs) {
    const key = makeDirectedSegmentKey(fromId, toId);
    if (!existingPairKeys.has(key) || !stations[fromId] || !stations[toId]) {
      missingSegments += 1;
      continue;
    }
    const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);
    if (meta.status === 'under-construction') {
      underConstructionSegments += 1;
    } else if (meta.status === 'ready-to-open') {
      completedSegments += 1;
      readySegments += 1;
    } else {
      completedSegments += 1;
      operationalSegments += 1;
    }
  }

  const allComplete =
    pairs.length > 0 &&
    missingStations.length === 0 &&
    missingSegments === 0 &&
    underConstructionSegments === 0;

  return {
    phase,
    totalSegments: pairs.length,
    completedSegments,
    readySegments,
    operationalSegments,
    underConstructionSegments,
    missingStations,
    missingSegments,
    isReadyToOpen: !phase.opened && allComplete,
    isFullyOpen: Boolean(phase.opened) && allComplete,
  };
}

export function normalizeSingleSection(rawIds: string[]): string[] {
  const cleaned = rawIds.filter(Boolean);
  if (cleaned.length === 3 && cleaned[0] === cleaned[2]) {
    return cleaned.slice(0, 2);
  }
  if (cleaned.length < 2) return [];
  return cleaned;
}

export function isSectionLoop(section: string[]): boolean {
  return section.length >= 4 && section[0] === section[section.length - 1];
}

export function getLineSections(line: MetroLine): string[][] {
  if (Array.isArray(line.sections)) {
    return line.sections
      .map(normalizeSingleSection)
      .filter((sec) => sec.length >= 2);
  }
  const single = normalizeSingleSection(line.stationIds);
  return single.length >= 2 ? [single] : [];
}

export function isLineHasLoop(line: MetroLine): boolean {
  return getLineSections(line).some(isSectionLoop);
}

export function getLineUniqueStationIds(line: MetroLine): string[] {
  const secs = getLineSections(line);
  if (secs.length === 0) return [];
  return Array.from(new Set(secs.flat()));
}

export function syncLineWithSections(
  line: MetroLine,
  rawSections: string[][],
  segmentMeta: Record<string, SegmentMeta>
): MetroLine {
  const cleanedSections = rawSections
    .map(normalizeSingleSection)
    .filter((sec) => sec.length >= 2);

  // 只保留当前有效区段对应的 segmentMeta
  const validPairKeys = new Set<string>();
  for (const sec of cleanedSections) {
    for (let i = 0; i < sec.length - 1; i += 1) {
      validPairKeys.add(makeDirectedSegmentKey(sec[i], sec[i + 1]));
      validPairKeys.add(makeDirectedSegmentKey(sec[i + 1], sec[i]));
    }
  }
  const nextMeta: Record<string, SegmentMeta> = {};
  for (const [key, val] of Object.entries(segmentMeta)) {
    if (validPairKeys.has(key)) {
      nextMeta[key] = val;
    }
  }

  let nextOperationPlan = line.operationPlan;
  if (nextOperationPlan?.shortTurn) {
    const validStationSet = new Set(cleanedSections.flat());
    const { startStationId, endStationId } = nextOperationPlan.shortTurn;
    if (
      !validStationSet.has(startStationId) ||
      !validStationSet.has(endStationId)
    ) {
      nextOperationPlan = {
        ...nextOperationPlan,
        shortTurn: undefined,
      };
    }
  }

  // 同步并修剪分段开通区间：删除无效站，且若在区间内部插入了中间加站则自动纳入该区间
  let nextOpeningPhases: OpeningPhase[] | undefined;
  if (Array.isArray(line.openingPhases) && line.openingPhases.length > 0) {
    const validStationSet = new Set(cleanedSections.flat());
    const synced: OpeningPhase[] = [];
    for (const phase of line.openingPhases) {
      let ids = phase.stationIds.filter((id) => validStationSet.has(id));
      // 定位所在区段索引
      let targetSecIdx =
        phase.sectionIndex >= 0 && phase.sectionIndex < cleanedSections.length
          ? phase.sectionIndex
          : -1;
      if (targetSecIdx >= 0) {
        const secSet = new Set(cleanedSections[targetSecIdx]);
        if (!ids.every((id) => secSet.has(id))) {
          targetSecIdx = -1;
        }
      }
      if (targetSecIdx < 0 && ids.length >= 2) {
        targetSecIdx = cleanedSections.findIndex((sec) => {
          const secSet = new Set(sec);
          return ids.every((id) => secSet.has(id));
        });
      }
      if (targetSecIdx >= 0 && ids.length >= 2) {
        const sec = cleanedSections[targetSecIdx];
        // 若在原相邻两站间插入了加站，自动将加站纳入同一分段开通区间
        const expanded: string[] = [ids[0]];
        for (let i = 0; i < ids.length - 1; i += 1) {
          const a = ids[i];
          const b = ids[i + 1];
          const idxA = sec.indexOf(a);
          const idxB = sec.indexOf(b);
          if (idxA >= 0 && idxB >= 0 && idxB === idxA + 2) {
            expanded.push(sec[idxA + 1]);
          } else if (idxA >= 0 && idxB >= 0 && idxA === idxB + 2) {
            expanded.push(sec[idxB + 1]);
          }
          expanded.push(b);
        }
        ids = expanded;
      }
      if (ids.length >= 2) {
        synced.push({
          ...phase,
          sectionIndex: targetSecIdx >= 0 ? targetSecIdx : phase.sectionIndex,
          stationIds: ids,
        });
      }
    }
    if (synced.length > 0) {
      nextOpeningPhases = synced;
    }
  }

  return {
    ...line,
    sections: cleanedSections,
    stationIds:
      cleanedSections.length === 1
        ? [...cleanedSections[0]]
        : Array.from(new Set(cleanedSections.flat())),
    segmentMeta: nextMeta,
    openingPhases: nextOpeningPhases,
    ...(nextOperationPlan ? { operationPlan: nextOperationPlan } : {}),
  };
}

export interface LineSectionSegment {
  sectionIndex: number;
  segmentIndex: number;
  fromId: string;
  toId: string;
  meta: SegmentMeta;
}

export function getLineSectionSegments(line: MetroLine): LineSectionSegment[] {
  const out: LineSectionSegment[] = [];
  const sections = getLineSections(line);
  sections.forEach((sec, sectionIndex) => {
    for (let segmentIndex = 0; segmentIndex < sec.length - 1; segmentIndex += 1) {
      const fromId = sec[segmentIndex];
      const toId = sec[segmentIndex + 1];
      out.push({
        sectionIndex,
        segmentIndex,
        fromId,
        toId,
        meta: resolveLineSegmentMeta(line.segmentMeta, fromId, toId),
      });
    }
  });
  return out;
}

/**
 * 提取线路中所有「正式运营中」且站点有效、且未被未开通分段区间阻断的连续运行子区段。
 * - 若同一条线路有多段独立区段（如北段、南段），各自返回为独立运行区段；
 * - 若区段中间存在「在建/预留/完工待开通」或属于「未开通分段区间」，则自动在此断开；
 * - 若环线局部在建，自动缝合跨越首尾接缝的连续已开通区段。
 */
export function getLineOperationalRuns(
  line: MetroLine,
  stations: Record<string, MetroStation>
): string[][] {
  const out: string[][] = [];
  const sections = getLineSections(line);

  for (const sec of sections) {
    const loop = isSectionLoop(sec);
    const localRuns: string[][] = [];
    let current: string[] = [];

    for (let i = 0; i < sec.length - 1; i += 1) {
      const fromId = sec[i];
      const toId = sec[i + 1];
      const validStations = Boolean(stations[fromId] && stations[toId]);
      const meta = resolveLineSegmentMeta(line.segmentMeta, fromId, toId);

      if (
        validStations &&
        isSegmentEffectivelyOperational(line, meta, fromId, toId)
      ) {
        if (current.length === 0) {
          current = [fromId, toId];
        } else {
          current.push(toId);
        }
      } else {
        if (current.length >= 2) {
          localRuns.push(current);
        }
        current = [];
      }
    }
    if (current.length >= 2) {
      localRuns.push(current);
    }

    if (
      loop &&
      localRuns.length >= 2 &&
      localRuns[0][0] === sec[0] &&
      localRuns[localRuns.length - 1][localRuns[localRuns.length - 1].length - 1] ===
        sec[0]
    ) {
      const last = localRuns.pop()!;
      const first = localRuns.shift()!;
      localRuns.unshift([...last, ...first.slice(1)]);
    }

    for (const run of localRuns) {
      if (run.length >= 2) out.push(run);
    }
  }

  return out;
}

export function isStationOperationalOnLine(
  line: MetroLine,
  stationId: string,
  stations: Record<string, MetroStation>
): boolean {
  return getLineOperationalRuns(line, stations).some((run) =>
    run.includes(stationId)
  );
}
