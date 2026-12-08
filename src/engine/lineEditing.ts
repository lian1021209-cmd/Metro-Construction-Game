import {
  CityMap,
  DifficultyConfig,
  Station,
  TrackControlNode,
  TrackDepth,
  TrackSegment,
  TransitLine,
} from '../types/game';
import {
  analyzeTrackCrossing,
  evalSegmentPath,
} from './simulation';

export function findSegmentForPair(
  segments: TrackSegment[],
  aId: string,
  bId: string
): TrackSegment | undefined {
  return segments.find(
    (s) =>
      (s.fromStationId === aId && s.toStationId === bId) ||
      (s.fromStationId === bId && s.toStationId === aId)
  );
}

export function recomputeSegmentGeometry(
  map: CityMap,
  seg: TrackSegment,
  stations: Station[],
  segments: TrackSegment[],
  lines: TransitLine[],
  difficulty: DifficultyConfig
): void {
  const stA = stations.find((s) => s.id === seg.fromStationId);
  const stB = stations.find((s) => s.id === seg.toStationId);
  if (!stA || !stB) return;

  if (seg.nodes && seg.nodes.length > 0) {
    const mid = evalSegmentPath(stA.x, stA.y, seg, stB.x, stB.y, 0.5);
    seg.controlX = mid.x;
    seg.controlY = mid.y;
  }

  const owningLine = lines.find(
    (l) =>
      l.segmentIds.includes(seg.id) ||
      l.stationIds.some(
        (sid, idx) =>
          idx < l.stationIds.length - 1 &&
          ((sid === stA.id && l.stationIds[idx + 1] === stB.id) ||
            (sid === stB.id && l.stationIds[idx + 1] === stA.id))
      )
  );
  const speedKmh = owningLine?.speedKmh ?? 60;

  const info = analyzeTrackCrossing(
    map,
    stA.x,
    stA.y,
    seg.controlX,
    seg.controlY,
    stB.x,
    stB.y,
    seg.depth,
    difficulty,
    true,
    speedKmh,
    stA.elevationMeters,
    stB.elevationMeters,
    segments.filter((s) => s.id !== seg.id),
    stations,
    seg.nodes
  );

  seg.length = info.length;
  seg.isUnderwater = info.isUnderwater;
  seg.isBridge = info.isBridge;
  seg.fromElevM = info.fromElevM;
  seg.toElevM = info.toElevM;
  seg.midElevM = info.midElevM;
  seg.maxGradePercent = info.maxGradePercent;
  seg.elevationPoints = info.elevationPoints;
  seg.groundElevationPoints = info.groundElevationPoints;
  seg.crossingLabel = info.crossingLabel;
  if (seg.isDraft) {
    seg.buildCost = info.cost;
  }
}

export function insertBendNodeOnSegment(
  map: CityMap,
  seg: TrackSegment,
  tParam: number,
  wx: number,
  wy: number,
  stations: Station[],
  segments: TrackSegment[],
  lines: TransitLine[],
  difficulty: DifficultyConfig
): TrackControlNode {
  const existingNodes = seg.nodes ? [...seg.nodes] : [];
  const spanCount = existingNodes.length + 1;
  const insertIdx = Math.min(existingNodes.length, Math.max(0, Math.floor(tParam * spanCount)));
  const node: TrackControlNode = {
    id: `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    x: wx,
    y: wy,
  };
  existingNodes.splice(insertIdx, 0, node);
  seg.nodes = existingNodes;
  recomputeSegmentGeometry(map, seg, stations, segments, lines, difficulty);
  return node;
}

export function removeBendNodeFromSegment(
  map: CityMap,
  seg: TrackSegment,
  nodeId: string,
  stations: Station[],
  segments: TrackSegment[],
  lines: TransitLine[],
  difficulty: DifficultyConfig
): boolean {
  if (!seg.nodes || seg.nodes.length === 0) return false;
  const next = seg.nodes.filter((n) => n.id !== nodeId);
  if (next.length === seg.nodes.length) return false;

  if (next.length === 0) {
    delete seg.nodes;
    const stA = stations.find((s) => s.id === seg.fromStationId);
    const stB = stations.find((s) => s.id === seg.toStationId);
    if (stA && stB) {
      seg.controlX = (stA.x + stB.x) / 2;
      seg.controlY = (stA.y + stB.y) / 2;
    }
  } else {
    seg.nodes = next;
  }
  recomputeSegmentGeometry(map, seg, stations, segments, lines, difficulty);
  return true;
}

function isSegmentUsedByAnyLine(segId: string, lines: TransitLine[], segments: TrackSegment[]): boolean {
  const seg = segments.find((s) => s.id === segId);
  for (const line of lines) {
    if (line.segmentIds.includes(segId)) return true;
    if (seg) {
      for (let i = 0; i < line.stationIds.length - 1; i++) {
        const a = line.stationIds[i];
        const b = line.stationIds[i + 1];
        if (
          (a === seg.fromStationId && b === seg.toStationId) ||
          (a === seg.toStationId && b === seg.fromStationId)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export function removeStationNodeFromNetwork(
  sim: {
    map: CityMap;
    stations: Station[];
    segments: TrackSegment[];
    lines: TransitLine[];
  },
  stationId: string,
  difficulty: DifficultyConfig
): { removed: Station | null; bridgedCount: number } {
  const target = sim.stations.find((s) => s.id === stationId) ?? null;
  if (!target) return { removed: null, bridgedCount: 0 };

  let bridgedCount = 0;
  const candidateDeleteSegIds = new Set<string>();

  for (const line of sim.lines) {
    let idx = line.stationIds.indexOf(stationId);
    while (idx !== -1) {
      if (line.stationIds.length <= 1) {
        for (const sid of line.segmentIds) candidateDeleteSegIds.add(sid);
        line.stationIds = [];
        line.segmentIds = [];
        line.trains = [];
        break;
      }

      if (idx === 0 || idx === line.stationIds.length - 1) {
        const adjId = idx === 0 ? line.stationIds[1] : line.stationIds[line.stationIds.length - 2];
        const seg = findSegmentForPair(sim.segments, stationId, adjId);
        line.stationIds.splice(idx, 1);
        if (seg) {
          line.segmentIds = line.segmentIds.filter((id) => id !== seg.id);
          candidateDeleteSegIds.add(seg.id);
        }
        if (line.stationIds.length < 2) {
          line.trains = [];
          line.segmentIds = [];
        } else {
          const maxSegIdx = line.stationIds.length - 2;
          for (const tr of line.trains) {
            if (idx === 0) tr.segmentIndex = Math.max(0, tr.segmentIndex - 1);
            tr.segmentIndex = Math.max(0, Math.min(maxSegIdx, tr.segmentIndex));
          }
        }
      } else {
        const prevId = line.stationIds[idx - 1];
        const nextId = line.stationIds[idx + 1];
        const prevSt = sim.stations.find((s) => s.id === prevId);
        const nextSt = sim.stations.find((s) => s.id === nextId);
        const segL = findSegmentForPair(sim.segments, prevId, stationId);
        const segR = findSegmentForPair(sim.segments, stationId, nextId);

        line.stationIds.splice(idx, 1);
        if (segL) {
          line.segmentIds = line.segmentIds.filter((id) => id !== segL.id);
          candidateDeleteSegIds.add(segL.id);
        }
        if (segR) {
          line.segmentIds = line.segmentIds.filter((id) => id !== segR.id);
          candidateDeleteSegIds.add(segR.id);
        }

        if (prevSt && nextSt && prevId !== nextId) {
          let bridge = findSegmentForPair(sim.segments, prevId, nextId);
          if (!bridge) {
            const depth: TrackDepth = segL?.depth ?? segR?.depth ?? prevSt.depth;
            const cx = (prevSt.x + nextSt.x) / 2;
            const cy = (prevSt.y + nextSt.y) / 2;
            const info = analyzeTrackCrossing(
              sim.map,
              prevSt.x,
              prevSt.y,
              cx,
              cy,
              nextSt.x,
              nextSt.y,
              depth,
              difficulty,
              true,
              line.speedKmh ?? 60,
              prevSt.elevationMeters,
              nextSt.elevationMeters,
              sim.segments,
              sim.stations
            );
            bridge = {
              id: `seg_bridge_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              fromStationId: prevSt.id,
              toStationId: nextSt.id,
              controlX: cx,
              controlY: cy,
              depth,
              isUnderwater: info.isUnderwater,
              isBridge: info.isBridge,
              length: info.length,
              buildCost: info.cost,
              isDraft: Boolean(line.isDraft || (segL?.isDraft && segR?.isDraft)),
              fromElevM: info.fromElevM,
              toElevM: info.toElevM,
              midElevM: info.midElevM,
              maxGradePercent: info.maxGradePercent,
              elevationPoints: info.elevationPoints,
              groundElevationPoints: info.groundElevationPoints,
              crossingLabel: info.crossingLabel,
            };
            sim.segments.push(bridge);
            bridgedCount++;
          }
          if (!line.segmentIds.includes(bridge.id)) {
            line.segmentIds.push(bridge.id);
          }
        }

        if (line.stationIds.length < 2) {
          line.trains = [];
        } else {
          const maxSegIdx = line.stationIds.length - 2;
          for (const tr of line.trains) {
            if (tr.segmentIndex > idx - 1) tr.segmentIndex = Math.max(0, tr.segmentIndex - 1);
            tr.segmentIndex = Math.max(0, Math.min(maxSegIdx, tr.segmentIndex));
          }
        }
      }

      idx = line.stationIds.indexOf(stationId);
    }

    if (line.shortTurnStartId === stationId) line.shortTurnStartId = null;
    if (line.shortTurnEndId === stationId) line.shortTurnEndId = null;
  }

  sim.stations = sim.stations.filter((s) => s.id !== stationId);
  sim.segments = sim.segments.filter((seg) => {
    if (seg.fromStationId === stationId || seg.toStationId === stationId) return false;
    if (candidateDeleteSegIds.has(seg.id) && !isSegmentUsedByAnyLine(seg.id, sim.lines, sim.segments)) {
      return false;
    }
    return true;
  });

  return { removed: target, bridgedCount };
}

export function removeSegmentFromNetwork(
  sim: {
    stations: Station[];
    segments: TrackSegment[];
    lines: TransitLine[];
  },
  segmentId: string
): TrackSegment | null {
  const seg = sim.segments.find((s) => s.id === segmentId) ?? null;
  if (!seg) return null;

  sim.segments = sim.segments.filter((s) => s.id !== segmentId);

  for (const line of sim.lines) {
    line.segmentIds = line.segmentIds.filter((id) => id !== segmentId);
    for (let i = 0; i < line.stationIds.length - 1; i++) {
      const a = line.stationIds[i];
      const b = line.stationIds[i + 1];
      if (
        (a === seg.fromStationId && b === seg.toStationId) ||
        (a === seg.toStationId && b === seg.fromStationId)
      ) {
        if (line.stationIds.length <= 2) {
          line.stationIds = [];
          line.segmentIds = [];
          line.trains = [];
        } else if (i === 0) {
          line.stationIds.shift();
          for (const tr of line.trains) {
            tr.segmentIndex = Math.max(0, tr.segmentIndex - 1);
          }
        } else if (i === line.stationIds.length - 2) {
          line.stationIds.pop();
        } else {
          // Cut in middle: preserve the longer connected branch
          const leftBranch = line.stationIds.slice(0, i + 1);
          const rightBranch = line.stationIds.slice(i + 1);
          line.stationIds = leftBranch.length >= rightBranch.length ? leftBranch : rightBranch;
        }
        break;
      }
    }

    if (line.stationIds.length < 2) {
      line.trains = [];
      line.segmentIds = [];
    } else {
      const maxSegIdx = line.stationIds.length - 2;
      for (const tr of line.trains) {
        tr.segmentIndex = Math.max(0, Math.min(maxSegIdx, tr.segmentIndex));
      }
      // Re-sync segmentIds to match surviving adjacent pairs
      const validSegIds: string[] = [];
      for (let i = 0; i < line.stationIds.length - 1; i++) {
        const pairSeg = findSegmentForPair(sim.segments, line.stationIds[i], line.stationIds[i + 1]);
        if (pairSeg) validSegIds.push(pairSeg.id);
      }
      line.segmentIds = validSegIds;
    }
  }

  return seg;
}
