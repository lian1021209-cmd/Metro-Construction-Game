import type {
  MetroLine,
  MetroStation,
  PlatformLayoutType,
  StationFloorId,
  StationInteriorCell,
  StationInteriorFloorLayout,
  StationInteriorLayout,
  StationInteriorMetrics,
  StationInteriorTileKind,
} from '../types/metro';

export const INTERIOR_GRID_COLS = 24;
export const INTERIOR_GRID_ROWS = 14;
export const INTERIOR_CELL_METERS = 4; // 每格約 4m × 4m = 16 m²

export type StationInteriorTemplateId =
  | 'island'
  | 'side'
  | 'cross-transfer'
  | 'double-island';

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function parseCellKey(key: string): { x: number; y: number } {
  const [xs, ys] = key.split(',');
  return { x: Number(xs) || 0, y: Number(ys) || 0 };
}

export function makeEmptyFloor(
  cols = INTERIOR_GRID_COLS,
  rows = INTERIOR_GRID_ROWS
): StationInteriorFloorLayout {
  return { cols, rows, cells: {} };
}

function setCell(
  floor: StationInteriorFloorLayout,
  x: number,
  y: number,
  cell: StationInteriorCell
): void {
  if (x < 0 || y < 0 || x >= floor.cols || y >= floor.rows) return;
  floor.cells[cellKey(x, y)] = cell;
}

function fillRect(
  floor: StationInteriorFloorLayout,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cell: StationInteriorCell
): void {
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(floor.cols - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(floor.rows - 1, Math.max(y0, y1));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      floor.cells[cellKey(x, y)] = { ...cell };
    }
  }
}

function outlineWalls(
  floor: StationInteriorFloorLayout,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  for (let x = x0; x <= x1; x += 1) {
    if (!floor.cells[cellKey(x, y0)]) setCell(floor, x, y0, { kind: 'wall' });
    if (!floor.cells[cellKey(x, y1)]) setCell(floor, x, y1, { kind: 'wall' });
  }
  for (let y = y0; y <= y1; y += 1) {
    if (!floor.cells[cellKey(x0, y)]) setCell(floor, x0, y, { kind: 'wall' });
    if (!floor.cells[cellKey(x1, y)]) setCell(floor, x1, y, { kind: 'wall' });
  }
}

export function canonicalLinePairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function normalizeExitLabels(
  layout: StationInteriorLayout
): StationInteriorLayout {
  const nextFloors: Partial<Record<StationFloorId, StationInteriorFloorLayout>> =
    {};
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let idx = 0;

  for (const fid of ['B1', 'B2', 'B3'] as StationFloorId[]) {
    const fl = layout.floors[fid];
    if (!fl) continue;
    const nextCells: Record<string, StationInteriorCell> = {};
    const sortedKeys = Object.keys(fl.cells).sort((a, b) => {
      const pa = parseCellKey(a);
      const pb = parseCellKey(b);
      return pa.y !== pb.y ? pa.y - pb.y : pa.x - pb.x;
    });
    for (const k of sortedKeys) {
      const c = fl.cells[k];
      if (c.kind === 'exit') {
        const label =
          idx < letters.length ? letters[idx] : `E${idx - letters.length + 1}`;
        nextCells[k] = { ...c, exitLabel: label };
        idx += 1;
      } else {
        nextCells[k] = c;
      }
    }
    nextFloors[fid] = { ...fl, cells: nextCells };
  }

  return { ...layout, floors: nextFloors };
}

/**
 * 依據模板與經過本站的線路列表產生立體站內網格佈局。
 */
export function buildStationInteriorTemplate(
  templateId: StationInteriorTemplateId,
  servingLineIds: string[],
  withPsd = true
): StationInteriorLayout {
  const lineA = servingLineIds[0] ?? 'line-a';
  const lineB = servingLineIds[1] ?? servingLineIds[0] ?? 'line-b';

  const b1 = makeEmptyFloor();
  const b2 = makeEmptyFloor();

  if (templateId === 'island') {
    // B1 站廳層
    fillRect(b1, 3, 2, 20, 11, { kind: 'floor' });
    fillRect(b1, 7, 4, 16, 9, { kind: 'paid-floor' });
    // 閘機組（左右兩側區分付費區與非付費區）
    for (const y of [5, 6, 7, 8]) {
      setCell(b1, 7, y, { kind: 'gate', rotation: 90 });
      setCell(b1, 16, y, { kind: 'gate', rotation: 90 });
    }
    // 地面出入口 A/B/C/D
    setCell(b1, 3, 2, { kind: 'exit', exitLabel: 'A', rotation: 0 });
    setCell(b1, 20, 2, { kind: 'exit', exitLabel: 'B', rotation: 0 });
    setCell(b1, 3, 11, { kind: 'exit', exitLabel: 'C', rotation: 180 });
    setCell(b1, 20, 11, { kind: 'exit', exitLabel: 'D', rotation: 180 });
    // 樓電扶梯與垂梯（對齊 B2 島式站台）
    setCell(b1, 9, 6, { kind: 'escalator', rotation: 0 });
    setCell(b1, 9, 7, { kind: 'stairs', rotation: 0 });
    setCell(b1, 11, 6, { kind: 'elevator' });
    setCell(b1, 14, 6, { kind: 'escalator', rotation: 180 });
    setCell(b1, 14, 7, { kind: 'stairs', rotation: 180 });
    outlineWalls(b1, 2, 1, 21, 12);

    // B2 單島雙線站台
    fillRect(b2, 4, 5, 19, 8, { kind: 'paid-floor' });
    for (let x = 0; x < b2.cols; x += 1) {
      setCell(b2, x, 3, { kind: 'track', lineId: lineA, rotation: 180 });
      setCell(b2, x, 10, { kind: 'track', lineId: lineA, rotation: 0 });
    }
    if (withPsd) {
      for (let x = 4; x <= 19; x += 1) {
        setCell(b2, x, 4, { kind: 'psd', rotation: 0 });
        setCell(b2, x, 9, { kind: 'psd', rotation: 0 });
      }
    }
    setCell(b2, 9, 6, { kind: 'escalator', rotation: 0 });
    setCell(b2, 9, 7, { kind: 'stairs', rotation: 0 });
    setCell(b2, 11, 6, { kind: 'elevator' });
    setCell(b2, 14, 6, { kind: 'escalator', rotation: 180 });
    setCell(b2, 14, 7, { kind: 'stairs', rotation: 180 });

    return normalizeExitLabels({
      floors: { B1: b1, B2: b2 },
      hasB3: false,
    });
  }

  if (templateId === 'side') {
    // B1 站廳層
    fillRect(b1, 3, 2, 20, 11, { kind: 'floor' });
    fillRect(b1, 6, 3, 17, 10, { kind: 'paid-floor' });
    for (const y of [4, 5, 8, 9]) {
      setCell(b1, 6, y, { kind: 'gate', rotation: 90 });
      setCell(b1, 17, y, { kind: 'gate', rotation: 90 });
    }
    setCell(b1, 3, 2, { kind: 'exit', exitLabel: 'A' });
    setCell(b1, 20, 2, { kind: 'exit', exitLabel: 'B' });
    setCell(b1, 3, 11, { kind: 'exit', exitLabel: 'C' });
    setCell(b1, 20, 11, { kind: 'exit', exitLabel: 'D' });
    // 上下兩側扶梯群對齊側式雙台
    setCell(b1, 9, 3, { kind: 'escalator', rotation: 0 });
    setCell(b1, 14, 3, { kind: 'stairs', rotation: 0 });
    setCell(b1, 9, 10, { kind: 'escalator', rotation: 180 });
    setCell(b1, 14, 10, { kind: 'stairs', rotation: 180 });
    setCell(b1, 12, 3, { kind: 'elevator' });
    setCell(b1, 12, 10, { kind: 'elevator' });
    outlineWalls(b1, 2, 1, 21, 12);

    // B2 側式雙站台
    fillRect(b2, 4, 2, 19, 4, { kind: 'paid-floor' });
    fillRect(b2, 4, 9, 19, 11, { kind: 'paid-floor' });
    for (let x = 0; x < b2.cols; x += 1) {
      setCell(b2, x, 6, { kind: 'track', lineId: lineA, rotation: 180 });
      setCell(b2, x, 7, { kind: 'track', lineId: lineA, rotation: 0 });
    }
    if (withPsd) {
      for (let x = 4; x <= 19; x += 1) {
        setCell(b2, x, 5, { kind: 'psd', rotation: 0 });
        setCell(b2, x, 8, { kind: 'psd', rotation: 0 });
      }
    }
    setCell(b2, 9, 3, { kind: 'escalator', rotation: 0 });
    setCell(b2, 14, 3, { kind: 'stairs', rotation: 0 });
    setCell(b2, 9, 10, { kind: 'escalator', rotation: 180 });
    setCell(b2, 14, 10, { kind: 'stairs', rotation: 180 });
    setCell(b2, 12, 3, { kind: 'elevator' });
    setCell(b2, 12, 10, { kind: 'elevator' });

    return normalizeExitLabels({
      floors: { B1: b1, B2: b2 },
      hasB3: false,
    });
  }

  if (templateId === 'double-island') {
    // B1 大型樞紐站廳層
    fillRect(b1, 2, 1, 21, 12, { kind: 'floor' });
    fillRect(b1, 5, 2, 18, 11, { kind: 'paid-floor' });
    for (const y of [3, 4, 5, 8, 9, 10]) {
      setCell(b1, 5, y, { kind: 'gate', rotation: 90 });
      setCell(b1, 18, y, { kind: 'gate', rotation: 90 });
    }
    setCell(b1, 2, 1, { kind: 'exit', exitLabel: 'A' });
    setCell(b1, 21, 1, { kind: 'exit', exitLabel: 'B' });
    setCell(b1, 2, 12, { kind: 'exit', exitLabel: 'C' });
    setCell(b1, 21, 12, { kind: 'exit', exitLabel: 'D' });
    setCell(b1, 11, 1, { kind: 'exit', exitLabel: 'E' });
    setCell(b1, 11, 12, { kind: 'exit', exitLabel: 'F' });
    // 上下雙島各有獨立扶梯與垂梯
    setCell(b1, 8, 4, { kind: 'escalator', rotation: 0 });
    setCell(b1, 11, 4, { kind: 'elevator' });
    setCell(b1, 15, 4, { kind: 'escalator', rotation: 180 });
    setCell(b1, 8, 9, { kind: 'escalator', rotation: 0 });
    setCell(b1, 11, 9, { kind: 'elevator' });
    setCell(b1, 15, 9, { kind: 'escalator', rotation: 180 });
    setCell(b1, 13, 4, { kind: 'stairs', rotation: 0 });
    setCell(b1, 13, 9, { kind: 'stairs', rotation: 180 });

    // B2 雙島四線越行站（外側快車越行軌 + 內側慢車停站軌）
    fillRect(b2, 3, 3, 20, 5, { kind: 'paid-floor' });
    fillRect(b2, 3, 8, 20, 10, { kind: 'paid-floor' });
    for (let x = 0; x < b2.cols; x += 1) {
      setCell(b2, x, 1, { kind: 'track', lineId: lineA, rotation: 180 });
      setCell(b2, x, 6, { kind: 'track', lineId: lineA, rotation: 180 });
      setCell(b2, x, 7, { kind: 'track', lineId: lineA, rotation: 0 });
      setCell(b2, x, 12, { kind: 'track', lineId: lineA, rotation: 0 });
    }
    if (withPsd) {
      for (let x = 3; x <= 20; x += 1) {
        setCell(b2, x, 2, { kind: 'psd', rotation: 0 });
        setCell(b2, x, 11, { kind: 'psd', rotation: 0 });
      }
    }
    setCell(b2, 8, 4, { kind: 'escalator', rotation: 0 });
    setCell(b2, 11, 4, { kind: 'elevator' });
    setCell(b2, 15, 4, { kind: 'escalator', rotation: 180 });
    setCell(b2, 8, 9, { kind: 'escalator', rotation: 0 });
    setCell(b2, 11, 9, { kind: 'elevator' });
    setCell(b2, 15, 9, { kind: 'escalator', rotation: 180 });
    setCell(b2, 13, 4, { kind: 'stairs', rotation: 0 });
    setCell(b2, 13, 9, { kind: 'stairs', rotation: 180 });

    return normalizeExitLabels({
      floors: { B1: b1, B2: b2 },
      hasB3: false,
    });
  }

  // cross-transfer（十字立體換乘樞紐：B1 站廳 + B2 橫線島台 + B3 縱線島台）
  const b3 = makeEmptyFloor();
  fillRect(b1, 3, 2, 20, 11, { kind: 'floor' });
  fillRect(b1, 6, 3, 17, 10, { kind: 'paid-floor' });
  for (const y of [4, 5, 8, 9]) {
    setCell(b1, 6, y, { kind: 'gate', rotation: 90 });
    setCell(b1, 17, y, { kind: 'gate', rotation: 90 });
  }
  setCell(b1, 3, 2, { kind: 'exit', exitLabel: 'A' });
  setCell(b1, 20, 2, { kind: 'exit', exitLabel: 'B' });
  setCell(b1, 3, 11, { kind: 'exit', exitLabel: 'C' });
  setCell(b1, 20, 11, { kind: 'exit', exitLabel: 'D' });
  setCell(b1, 9, 6, { kind: 'escalator', rotation: 0 });
  setCell(b1, 9, 7, { kind: 'stairs', rotation: 0 });
  setCell(b1, 11, 6, { kind: 'elevator' });
  setCell(b1, 14, 6, { kind: 'escalator', rotation: 180 });
  setCell(b1, 14, 7, { kind: 'stairs', rotation: 180 });
  outlineWalls(b1, 2, 1, 21, 12);

  // B2 東西向島式站台 (Line A) + 中央換乘扶梯直下 B3
  fillRect(b2, 4, 5, 19, 8, { kind: 'paid-floor' });
  for (let x = 0; x < b2.cols; x += 1) {
    setCell(b2, x, 3, { kind: 'track', lineId: lineA, rotation: 180 });
    setCell(b2, x, 10, { kind: 'track', lineId: lineA, rotation: 0 });
  }
  if (withPsd) {
    for (let x = 4; x <= 19; x += 1) {
      setCell(b2, x, 4, { kind: 'psd', rotation: 0 });
      setCell(b2, x, 9, { kind: 'psd', rotation: 0 });
    }
  }
  setCell(b2, 9, 6, { kind: 'escalator', rotation: 0 });
  setCell(b2, 9, 7, { kind: 'stairs', rotation: 0 });
  setCell(b2, 11, 6, { kind: 'elevator' });
  setCell(b2, 12, 6, { kind: 'escalator', rotation: 90 });
  setCell(b2, 12, 7, { kind: 'escalator', rotation: 270 });
  setCell(b2, 14, 6, { kind: 'escalator', rotation: 180 });
  setCell(b2, 14, 7, { kind: 'stairs', rotation: 180 });

  // B3 南北向島式站台 (Line B)
  fillRect(b3, 10, 1, 13, 12, { kind: 'paid-floor' });
  for (let y = 0; y < b3.rows; y += 1) {
    setCell(b3, 8, y, { kind: 'track', lineId: lineB, rotation: 270 });
    setCell(b3, 15, y, { kind: 'track', lineId: lineB, rotation: 90 });
  }
  if (withPsd) {
    for (let y = 1; y <= 12; y += 1) {
      setCell(b3, 9, y, { kind: 'psd', rotation: 90 });
      setCell(b3, 14, y, { kind: 'psd', rotation: 90 });
    }
  }
  setCell(b3, 11, 6, { kind: 'elevator' });
  setCell(b3, 12, 6, { kind: 'escalator', rotation: 90 });
  setCell(b3, 12, 7, { kind: 'escalator', rotation: 270 });
  setCell(b3, 11, 4, { kind: 'stairs', rotation: 90 });
  setCell(b3, 12, 9, { kind: 'stairs', rotation: 270 });

  return normalizeExitLabels({
    floors: { B1: b1, B2: b2, B3: b3 },
    hasB3: true,
  });
}

export function getInitialStationInteriorLayout(
  station: MetroStation,
  servingLines: MetroLine[]
): StationInteriorLayout {
  if (station.interiorLayout?.floors?.B1 || station.interiorLayout?.floors?.B2) {
    return station.interiorLayout;
  }
  const lineIds = servingLines.map((l) => l.id);
  const template: StationInteriorTemplateId =
    servingLines.length >= 2
      ? 'cross-transfer'
      : station.platformType === 'double-island'
      ? 'double-island'
      : station.platformType === 'side'
      ? 'side'
      : 'island';
  return buildStationInteriorTemplate(
    template,
    lineIds,
    Boolean(station.hasPlatformScreenDoors)
  );
}

/**
 * 即時評估站內月台設計的所有營運指標，用於編輯器即時預覽與回寫主遊戲。
 */
export function evaluateStationInterior(
  layout: StationInteriorLayout,
  station: MetroStation
): StationInteriorMetrics {
  const floorOrder: StationFloorId[] = layout.hasB3
    ? ['B1', 'B2', 'B3']
    : ['B1', 'B2'];

  let concourseAreaCells = 0;
  let platformAreaCells = 0;
  let trackCellCount = 0;
  let escalatorCount = 0;
  let stairsCount = 0;
  let elevatorCount = 0;
  let gateCount = 0;
  let exitCount = 0;
  let psdCount = 0;
  let wallCount = 0;

  const trackCellsByLine = new Map<
    string,
    Array<{ floorIdx: number; x: number; y: number }>
  >();

  let trackFloorCount = 0;
  floorOrder.forEach((fid, floorIdx) => {
    const fl = layout.floors[fid];
    if (!fl) return;
    let floorHasTrack = false;
    for (const [key, cell] of Object.entries(fl.cells)) {
      const { x, y } = parseCellKey(key);
      if (cell.kind === 'floor' || cell.kind === 'paid-floor') {
        if (fid === 'B1') concourseAreaCells += 1;
        else platformAreaCells += 1;
      } else if (cell.kind === 'track') {
        floorHasTrack = true;
        trackCellCount += 1;
        const lid = cell.lineId ?? '__default__';
        const list = trackCellsByLine.get(lid);
        if (list) list.push({ floorIdx, x, y });
        else trackCellsByLine.set(lid, [{ floorIdx, x, y }]);
      } else if (cell.kind === 'escalator') {
        escalatorCount += 1;
        if (fid === 'B1') concourseAreaCells += 1;
        else platformAreaCells += 1;
      } else if (cell.kind === 'stairs') {
        stairsCount += 1;
        if (fid === 'B1') concourseAreaCells += 1;
        else platformAreaCells += 1;
      } else if (cell.kind === 'elevator') {
        elevatorCount += 1;
        if (fid === 'B1') concourseAreaCells += 1;
        else platformAreaCells += 1;
      } else if (cell.kind === 'gate') {
        gateCount += 1;
        concourseAreaCells += 1;
      } else if (cell.kind === 'exit') {
        exitCount += 1;
      } else if (cell.kind === 'psd') {
        psdCount += 1;
      } else if (cell.kind === 'wall') {
        wallCount += 1;
      }
    }
    if (floorHasTrack) trackFloorCount += 1;
  });

  const totalAreaCells = concourseAreaCells + platformAreaCells;

  // 1) 通行容量倍率：電扶梯/樓梯/垂梯疏散效率 + 閘機數量 + 站台面積寬度
  const verticalScore =
    escalatorCount * 3.0 + stairsCount * 1.45 + elevatorCount * 1.15;
  const verticalFactor = Math.min(1.55, 0.78 + verticalScore / 26);
  const gateFactor = Math.min(1.25, 0.85 + Math.min(gateCount, 14) * 0.032);
  const areaFactor = Math.min(1.28, 0.82 + platformAreaCells / 145);
  const exitFactor = Math.min(1.12, 0.9 + Math.min(exitCount, 6) * 0.04);
  const capacityBonusFactor = Number(
    Math.max(
      0.78,
      Math.min(1.95, verticalFactor * (0.42 + gateFactor * 0.25 + areaFactor * 0.22 + exitFactor * 0.11))
    ).toFixed(2)
  );

  // 2) 實際網格距離與樓層高差換算換乘步行時間
  const verticalSpeedBonus = Math.min(
    1.25,
    escalatorCount * 0.08 + elevatorCount * 0.05
  );
  const minutesPerFloor = Math.max(0.55, 1.8 - verticalSpeedBonus);

  const lineIds = Array.from(trackCellsByLine.keys()).filter(
    (id) => id !== '__default__'
  );
  const linePairTransferMinutes: Record<string, number> = {};
  let sumTransfer = 0;
  let pairCount = 0;

  for (let i = 0; i < lineIds.length; i += 1) {
    for (let j = i + 1; j < lineIds.length; j += 1) {
      const aId = lineIds[i];
      const bId = lineIds[j];
      const cellsA = trackCellsByLine.get(aId) ?? [];
      const cellsB = trackCellsByLine.get(bId) ?? [];
      let bestDistCells = Infinity;
      let bestFloorGap = 0;

      for (const ca of cellsA) {
        for (const cb of cellsB) {
          const d = Math.hypot(ca.x - cb.x, ca.y - cb.y);
          const fGap = Math.abs(ca.floorIdx - cb.floorIdx);
          const weighted = d + fGap * 8;
          if (weighted < bestDistCells + bestFloorGap * 8) {
            bestDistCells = d;
            bestFloorGap = fGap;
          }
        }
      }

      if (Number.isFinite(bestDistCells)) {
        const walkMeters = bestDistCells * INTERIOR_CELL_METERS;
        const walkMin = walkMeters / 65; // 約 65 m/min 站內步行速度
        const totalMin = Number(
          Math.max(0.9, Math.min(9.5, walkMin + bestFloorGap * minutesPerFloor + 0.35)).toFixed(1)
        );
        linePairTransferMinutes[canonicalLinePairKey(aId, bId)] = totalMin;
        sumTransfer += totalMin;
        pairCount += 1;
      }
    }
  }

  // 單線站則以「出入口→站廳→站台」平均進站步行時間估算
  const estimatedTransferMinutes =
    pairCount > 0
      ? Number((sumTransfer / pairCount).toFixed(1))
      : Number(
          Math.max(
            0.8,
            Math.min(
              4.2,
              minutesPerFloor +
                Math.max(0, 12 - escalatorCount) * 0.06 +
                Math.max(0, 4 - exitCount) * 0.1
            )
          ).toFixed(1)
        );

  // 3) 建造估價（億元）與每日維護費（萬元／日）
  const alignFactor =
    station.alignment === 'underground'
      ? 1.0
      : station.alignment === 'elevated'
      ? 0.56
      : 0.42;
  const rawBuildYi =
    (totalAreaCells * 0.0082 +
      trackCellCount * 0.012 +
      escalatorCount * 0.045 +
      stairsCount * 0.016 +
      elevatorCount * 0.075 +
      gateCount * 0.012 +
      exitCount * 0.18 +
      psdCount * 0.008 +
      (layout.hasB3 ? 1.45 : 0)) *
    alignFactor;
  const estimatedBuildCostYi = Number(Math.max(0.6, rawBuildYi).toFixed(2));

  const estimatedDailyMaintWan = Number(
    (
      (totalAreaCells * 0.032 +
        escalatorCount * 0.45 +
        elevatorCount * 0.55 +
        gateCount * 0.08 +
        exitCount * 0.65 +
        psdCount * 0.06) *
      (0.75 + alignFactor * 0.25)
    ).toFixed(1)
  );

  // 4) 自動辨識站型標籤（依軌道行數與樓層數判定）
  const b2TrackRows = new Set<number>();
  const b2TrackCols = new Set<number>();
  if (layout.floors.B2) {
    for (const [key, cell] of Object.entries(layout.floors.B2.cells)) {
      if (cell.kind === 'track') {
        const { x, y } = parseCellKey(key);
        b2TrackRows.add(y);
        b2TrackCols.add(x);
      }
    }
  }
  const parallelLinesOnB2 =
    b2TrackRows.size <= 8 ? b2TrackRows.size : Math.min(8, b2TrackCols.size);

  let detectedLayoutLabel = '自訂佈局';
  if (trackFloorCount >= 2 && lineIds.length >= 2) {
    detectedLayoutLabel = '十字立體換乘';
  } else if (parallelLinesOnB2 >= 6) {
    detectedLayoutLabel = '三島六線樞紐';
  } else if (parallelLinesOnB2 >= 4) {
    detectedLayoutLabel = '雙島四線越行';
  } else if (parallelLinesOnB2 === 2) {
    // 判定兩股軌道之間是否為地板（島式）或空白（側式）
    const sortedRows = Array.from(b2TrackRows).sort((a, b) => a - b);
    if (sortedRows.length === 2 && sortedRows[1] - sortedRows[0] <= 2) {
      detectedLayoutLabel = '側式雙台';
    } else {
      detectedLayoutLabel = '標準島式';
    }
  }

  const entryThroughputPerMin = Math.round(
    Math.min(
      exitCount > 0 ? exitCount * 78 : 8,
      gateCount > 0 ? gateCount * 28 : 10,
      escalatorCount * 55 + stairsCount * 24 + elevatorCount * 14 + (escalatorCount + stairsCount + elevatorCount === 0 ? 12 : 0)
    )
  );
  const verticalFlowFactor = Number(
    Math.min(1.55, 0.55 + (escalatorCount * 3.4 + stairsCount * 1.6 + elevatorCount * 1.5) / 22).toFixed(2)
  );
  const facilityQualityScore = Math.round(
    Math.min(
      100,
      Math.max(
        20,
        28 + (psdCount >= 16 ? 16 : Math.min(12, psdCount)) + Math.min(14, escalatorCount * 3) + Math.min(10, elevatorCount * 4)
      )
    )
  );
  const estimatedDailyPowerMw = Number(
    Math.max(
      0.08,
      0.1 + totalAreaCells * 0.0014 + escalatorCount * 0.028 + elevatorCount * 0.032 + gateCount * 0.004 + psdCount * 0.003 + exitCount * 0.016
    ).toFixed(3)
  );
  const estimatedDailyNonFareWan = Number(Math.min(16, concourseAreaCells * 0.09).toFixed(2));
  const estimatedDailyStaffWan = Number(Math.max(0.4, 0.85 + exitCount * 0.45 + gateCount * 0.04).toFixed(2));
  const estimatedFareLeakageRate = Number(
    Math.max(0.01, Math.min(0.24, gateCount === 0 ? 0.18 : gateCount < 4 ? (4 - gateCount) * 0.03 : 0.018)).toFixed(3)
  );
  const estimatedRetentionRate = Number(
    Math.max(0.75, Math.min(1.04, 0.8 + facilityQualityScore * 0.0022)).toFixed(3)
  );

  return {
    totalAreaCells,
    concourseAreaCells,
    platformAreaCells,
    trackCellCount,
    escalatorCount,
    stairsCount,
    elevatorCount,
    gateCount,
    exitCount,
    psdCount,
    wallCount,
    entryThroughputPerMin,
    verticalFlowFactor,
    wayfindingScore: 60,
    facilityQualityScore,
    estimatedDailyPowerMw,
    estimatedDailyNonFareWan,
    estimatedDailyStaffWan,
    estimatedFareLeakageRate,
    estimatedRetentionRate,
    capacityBonusFactor,
    estimatedTransferMinutes,
    linePairTransferMinutes,
    hasFullPsdCoverage: psdCount >= 16,
    estimatedBuildCostYi,
    estimatedDailyMaintWan,
    detectedLayoutLabel,
  };
}

/**
 * 依據偵測到的站內軌道型態，回推對應的車站 platformType 欄位以便主地圖「真實軌道視圖」同步呈現！
 */
export function inferPlatformLayoutType(
  metrics: StationInteriorMetrics
): PlatformLayoutType | undefined {
  if (metrics.detectedLayoutLabel.includes('雙島') || metrics.detectedLayoutLabel.includes('三島')) {
    return 'double-island';
  }
  if (metrics.detectedLayoutLabel === '側式雙台') {
    return 'side';
  }
  if (metrics.detectedLayoutLabel === '標準島式') {
    return 'island';
  }
  if (metrics.detectedLayoutLabel === '十字立體換乘') {
    return 'stacked';
  }
  return undefined;
}

export const INTERIOR_TILE_META: Record<
  StationInteriorTileKind,
  { label: string; shortLabel: string; hint: string }
> = {
  floor: { label: '站廳/通道', shortLabel: '地板', hint: '可拖曳拉出矩形區域（非付費區）' },
  'paid-floor': { label: '付費區/站台', shortLabel: '站台', hint: '可拖曳拉出矩形或 L 型月台區' },
  track: { label: '軌道槽位', shortLabel: '軌道', hint: '對應線路顏色與行車方向箭頭' },
  escalator: { label: '電扶梯', shortLabel: '電扶梯', hint: '高速連接上下層並大幅提升疏散量' },
  stairs: { label: '樓梯', shortLabel: '樓梯', hint: '基礎垂直連通設施' },
  elevator: { label: '垂梯', shortLabel: '垂梯', hint: '無障礙電梯（連接 B1/B2/B3）' },
  gate: { label: '閘機組', shortLabel: '閘機', hint: '區分付費區與非付費區，決定進站效率' },
  exit: { label: '地面出入口', shortLabel: '出入口', hint: '自動編號 A/B/C/D 連接地面街道' },
  psd: { label: '安全屏蔽門', shortLabel: '屏蔽門', hint: '鋪設於站台邊緣消除侵入風險' },
  wall: { label: '牆體/護欄', shortLabel: '牆體', hint: '建築外牆或空間分隔護欄' },
};
