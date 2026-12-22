/**
 * 《MetroForge》3D 站內月台設計器 — 單一權威建築與軌道幾何常數表（Single Source of Truth）
 * 所有樓層、樓板開孔、電扶梯、垂梯、屏蔽門、軌道、道床、枕木與編組標尺一律引用本常數，
 * 禁止在任何 build* 幾何函式中自行寫死不同高度或尺寸魔術數字。
 */
export const STATION_CONSTANTS = {
  // 樓層高程基準（以 stationOrigin.y = B1 站廳頂面 0.0m 為基準，確保與地形模組 stationTerrain.ts 咬合無偏移）
  SURFACE_Y: 0.0,
  B1_FLOOR_Y: 0.0,
  B2_FLOOR_Y: -6.0,
  B3_FLOOR_Y: -12.0,
  B4_FLOOR_Y: -18.0,

  // 建築結構尺寸
  FLOOR_HEIGHT: 6.0,
  SLAB_THICKNESS: 0.6,
  CLEAR_HEIGHT: 5.4, // FLOOR_HEIGHT - SLAB_THICKNESS

  // 軌行區與軌道結構（嚴格對齊 §1.2 與 §3.4）
  TRACK_BED_DEPTH: 1.1,
  STANDARD_GAUGE: 1.435,
  TRACK_BED_WIDTH: 3.2,
  SLEEPER_WIDTH: 2.4,
  SLEEPER_HEIGHT: 0.12,
  SLEEPER_THICKNESS: 0.14,
  SLEEPER_SPACING: 0.65,
  RAIL_HEAD_HEIGHT: 0.14,
  RAIL_HEAD_WIDTH: 0.11,

  // Y 軸分層偏移（徹底根治 Z-fighting，嚴格對齊 §6.1）
  OFFSET_SLAB: 0.0,
  OFFSET_TILE_SEAM: 0.012,
  OFFSET_TACTILE: 0.02,
  OFFSET_BALLAST: 0.025,
  OFFSET_SLEEPER: 0.08,
  OFFSET_RAIL_BOTTOM: 0.16,

  // 車體限界與月台安全間隙
  MIN_PLATFORM_GAP: 0.08,
  PSD_HALF_THICK: 0.18,
  TRAIN_WIDTH_A: 3.0,
  TRAIN_WIDTH_B: 2.8,
  CAR_LENGTH_A: 22.8,
  CAR_LENGTH_B: 19.0,

  // 站內設施尺寸
  PSD_HEIGHT_FULL: 3.1,
  PSD_HEIGHT_HALF: 1.5,
  HANDRAIL_HEIGHT: 1.1,
  CUTOUT_MARGIN: 0.35,
  ESCALATOR_ANGLE_DEG: 30,

  // 工程限界、吸附與自動連接
  MAX_GRADE_PERMILLE: 35,
  WARN_GRADE_PERMILLE: 25,
  MIN_CURVE_RADIUS_WARN: 250,
  MIN_CURVE_RADIUS_ERR: 120,
  SNAP_RADIUS_M: 2.5,
  MAX_ENTRANCE_LINK_M: 80,
  MIN_ENTRANCE_DIRECT_M: 0.5,
} as const;

export type TrainFormationPreset = 'off' | '6B' | '8B' | '6A' | '8A';

export interface FormationSpec {
  id: Exclude<TrainFormationPreset, 'off'>;
  cars: number;
  width: number;
  carLength: number;
  totalLength: number;
  label: string;
}

export const FORMATION_SPECS: Record<Exclude<TrainFormationPreset, 'off'>, FormationSpec> = {
  '6B': {
    id: '6B',
    cars: 6,
    width: STATION_CONSTANTS.TRAIN_WIDTH_B,
    carLength: STATION_CONSTANTS.CAR_LENGTH_B,
    totalLength: Number((6 * STATION_CONSTANTS.CAR_LENGTH_B + 4).toFixed(1)),
    label: '6B (118m)',
  },
  '8B': {
    id: '8B',
    cars: 8,
    width: STATION_CONSTANTS.TRAIN_WIDTH_B,
    carLength: STATION_CONSTANTS.CAR_LENGTH_B,
    totalLength: Number((8 * STATION_CONSTANTS.CAR_LENGTH_B + 4).toFixed(1)),
    label: '8B (156m)',
  },
  '6A': {
    id: '6A',
    cars: 6,
    width: STATION_CONSTANTS.TRAIN_WIDTH_A,
    carLength: STATION_CONSTANTS.CAR_LENGTH_A,
    totalLength: Number((6 * STATION_CONSTANTS.CAR_LENGTH_A + 3.2).toFixed(1)),
    label: '6A (140m)',
  },
  '8A': {
    id: '8A',
    cars: 8,
    width: STATION_CONSTANTS.TRAIN_WIDTH_A,
    carLength: STATION_CONSTANTS.CAR_LENGTH_A,
    totalLength: Number((8 * STATION_CONSTANTS.CAR_LENGTH_A + 2.6).toFixed(1)),
    label: '8A (185m)',
  },
};

export type TrackTopologyMode =
  | 'both'
  | 'left-in-right-out'
  | 'right-in-left-out'
  | 'turnback'
  | 'pocket-track';

export const TURNOUT_SPEED_KMH: Record<9 | 12 | 18, number> = {
  9: 35,
  12: 50,
  18: 80,
};

export const RENDER_PALETTE = {
  background: '#eef1f5',
  terrazzoA: '#eae7e1',
  terrazzoB: '#e2e5e9',
  concrete: '#cfd4da',
  darkConcrete: '#4b5563',
  glass: '#cfe2f3',
  gridMinor: '#dce1e8',
  gridMajor: '#c4cbd4',
  axisX: '#d96c6c',
  axisZ: '#6c9bd9',
  danger: '#ef4444',
  warn: '#f59e0b',
  snapCyan: '#06b6d4',
} as const;
