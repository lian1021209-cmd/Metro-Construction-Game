import type { MetroLine, MetroStation, SegmentMeta } from '../types/metro';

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
  return meta?.status !== 'under-construction';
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

  return {
    ...line,
    sections: cleanedSections,
    stationIds:
      cleanedSections.length === 1
        ? [...cleanedSections[0]]
        : Array.from(new Set(cleanedSections.flat())),
    segmentMeta: nextMeta,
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
 * 提取线路中所有「正式运营中」且站点有效的连续运行子区段。
 * - 若同一条线路有多段独立区段（如北段、南段），各自返回为独立运行区段；
 * - 若区段中间存在「在建/预留」区间，则自动在此断开，列车仅在已开通区间折返运行；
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

      if (validStations && isSegmentOperational(meta)) {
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
