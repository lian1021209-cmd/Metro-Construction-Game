import { GeoBounds } from '../engine/geo';

export type Language = 'zh-Hant' | 'zh-Hans' | 'en';

export type MapMode = 'real_city';
export type RealCityId = 'shanghai';
export type DifficultyLevel = 'easy' | 'normal' | 'hard' | 'nightmare';

export type TrackDepth = 'EL' | 'B1' | 'B2' | 'B3' | 'B4' | 'B5';
export type ElevationMode = 'underground' | 'ground' | 'elevated';

export type StationSize = 'small' | 'standard' | 'hub' | 'mall';

export type ZoneType =
  | 'none'
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'civic'
  | 'hub'
  | 'park';

export type TerrainType = 'water' | 'land' | 'hill';

export type ServiceMode = 'local' | 'express' | 'short_turn' | 'through';

export type LineSpeedKmh = 40 | 60 | 80 | 100 | 120 | 160;

export interface LineSpeedConfig {
  speedKmh: LineSpeedKmh;
  label: string;
  minRadiusM: number;
  costMult: number;
  unlockKm: number;
  isHighSpeed: boolean;
}

export type ToolMode = 'select' | 'station' | 'track' | 'demolish';

export interface FarePolicy {
  baseFare: number; // Base currency units (e.g. 2)
  baseKm: number; // Included km in base fare (e.g. 6)
  stepFare: number; // Added per step (e.g. 1)
  stepKm: number; // Km per step (e.g. 8)
  maxFare: number; // Fare cap (e.g. 12)
}

export interface CityPoi {
  id: string;
  name: string;
  kind: 'university' | 'hospital' | 'airport' | 'rail' | 'park';
  x: number;
  y: number;
}

export interface DistrictInfo {
  id: string;
  adcode?: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  polygon?: { x: number; y: number }[];
  polygons?: { x: number; y: number }[][];
  unlockYear: number;
  unlockCostWan: number;
  isStarter: boolean;
  unlocked: boolean;
  growthMultiplier: number;
  realPopulation?: number;
  provinceId?: string;
  provinceName?: string;
  cityId?: string;
  cityName?: string;
  distanceOrder?: number;
  prereqDistrictId?: string;
  adjacentDistrictIds?: string[];
  isCityClosestToShanghai?: boolean;
  isTaiwan?: boolean;
}

export interface ProvinceRegionInfo {
  id: string;
  adcode?: string;
  name: string;
  x: number;
  y: number;
  lat: number;
  lon: number;
  polygons?: { x: number; y: number }[][];
  unlockCostWan: number;
  unlocked: boolean;
  closestCityId: string;
  closestCityName?: string;
  closestDistrictName?: string;
  provincePopulation?: number;
  cityCount?: number;
  districtCount?: number;
  loaded?: boolean;
  isTaiwan?: boolean;
  description: string;
}

export interface CityRegionInfo {
  id: string;
  adcode?: string;
  name: string;
  provinceId: string;
  x: number;
  y: number;
  lat: number;
  lon: number;
  polygons?: { x: number; y: number }[][];
  adjacentCityIds?: string[];
  unlockCostWan: number;
  unlocked: boolean;
  isClosestToShanghai: boolean;
  prereqCityId?: string;
  closestDistrictId: string;
  distanceKmFromShanghai: number;
  isTaiwan?: boolean;
}

export interface RoadSegment {
  id: string;
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points?: { x: number; y: number }[];
  tier?: 'highway' | 'arterial' | 'secondary' | 'local';
  isArterial: boolean;
  capacity: number;
  saturation: number; // 0..1+
}

export interface CityCell {
  gx: number;
  gy: number;
  elevation: number; // 0..1
  terrain: TerrainType;
  zone: ZoneType;
  population: number; // 0..1000 per cell
  jobs: number; // 0..1000 per cell
  landValue: number; // 0.5..3.0 (TOD boosted)
  roadCongestion: number; // 0..1
  coveredByMetro: boolean;
  coverageRatio?: number; // 0..1 sub-cell walking accessibility
  densityPerSqKm?: number; // urban population density (pop/km^2)
  lightSeed: number; // 0..1 for glowing urban night dots
}

export interface RiverPath {
  id: string;
  name: string;
  width: number;
  widths?: number[];
  skipPolylineWaterCheck?: boolean;
  points: { x: number; y: number }[];
}

export interface HillContour {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number;
}

export interface BuildingModel {
  id: string;
  x: number;
  y: number;
  w: number;
  d: number;
  h: number; // 8..95 world units
  angle?: number;
  kind: 'cbd' | 'res' | 'ind' | 'landmark';
  lit: number; // 0..1 window illumination
}

export interface SpawnConfig {
  provinceId: string;
  provinceAdcode?: string;
  provinceName: string;
  cityId: string;
  cityName: string;
  districtId?: string;
  districtName?: string;
  lat: number;
  lon: number;
  wx: number;
  wy: number;
}

export interface UrbanEvolutionEvent {
  id: string;
  year: number;
  day: number;
  title: string;
  description: string;
  x: number;
  y: number;
  stationId?: string;
}

export interface CityMap {
  cols: number;
  rows: number;
  cellSize: number; // world px per grid cell for terrain/demographics
  width: number;
  height: number;
  seed: number;
  name: string;
  subtitle: string;
  startYear: number;
  mode: MapMode;
  cells: CityCell[];
  districts: DistrictInfo[];
  provinces?: ProvinceRegionInfo[];
  cities?: CityRegionInfo[];
  roads: RoadSegment[];
  rivers: RiverPath[];
  waterPolygons?: {
    id: string;
    name: string;
    points: { x: number; y: number }[];
    holes?: { x: number; y: number }[][];
  }[];
  hills: HillContour[];
  buildings: BuildingModel[];
  pois: CityPoi[];
  geoBounds?: GeoBounds;
  spawnConfig?: SpawnConfig;
  evolutionLog?: UrbanEvolutionEvent[];
}

export interface WaitingPassenger {
  id: string;
  originId: string;
  destinationId: string;
  nextHopStationId: string | null;
  spawnTime: number;
  patience: number; // 0..100
  paxWeight?: number; // real commuters represented by this agent
}

export type TodPropertyKind = 'retail' | 'office' | 'apartment';

export interface TodProperty {
  kind: TodPropertyKind;
  level: number; // 1..3
  monthlyRentWan: number; // dynamic monthly rental cashflow in 萬元
  developedYear: number;
}

export interface Station {
  id: string;
  name: string;
  x: number;
  y: number;
  size: StationSize;
  depth: TrackDepth;
  elevationMode: ElevationMode;
  elevationMeters: number; // e.g. -15 for B1, 0 ground, +12 elevated
  platforms: number; // 2..8
  entrances: number; // 1..6
  isExpressStop: boolean;
  catchmentRadius: number;
  throughputCapacity: number; // pax / min
  waiting: WaitingPassenger[];
  boardedTotal: number;
  alightedTotal: number;
  congestionLoad: number; // 0..1+
  todProperty?: TodProperty;
  isDraft?: boolean;
  engineeringCode?: string;
  provisionalName?: string;
  namingPhase?: 'planning' | 'operating';
  customNamed?: boolean;
  previousName?: string;
  renamedYear?: number;
  builtYear?: number;
  nearbyChangeNote?: string;
  suggestedRename?: string;
  renameReason?: string;
  lastEvolutionYear?: number;
}

export interface TrackControlNode {
  id: string;
  x: number;
  y: number;
}

export interface TrackSegment {
  id: string;
  fromStationId: string;
  toStationId: string;
  controlX: number; // quadratic bezier control point
  controlY: number;
  nodes?: TrackControlNode[]; // editable intermediate spline nodes along the segment
  depth: TrackDepth;
  isUnderwater: boolean;
  isBridge: boolean;
  length: number;
  buildCost: number; // in 萬元 (10k units)
  isDraft?: boolean;
  fromElevM?: number;
  toElevM?: number;
  midElevM?: number;
  maxGradePercent?: number;
  elevationPoints?: number[];
  groundElevationPoints?: number[];
  crossingLabel?: string;
}

export interface TrainPassenger {
  originId: string;
  destinationId: string;
  boardedAt: number;
  fareAmount: number;
  paxWeight?: number;
}

export interface Train {
  id: string;
  lineId: string;
  segmentIndex: number;
  direction: 1 | -1;
  t: number; // 0..1 along current segment
  speed: number; // world px / sec
  state: 'moving' | 'dwelling';
  dwellTimer: number;
  passengers: TrainPassenger[];
  capacity: number;
  x: number;
  y: number;
  angle: number;
  elevationM?: number;
  serviceRole?: 'local' | 'express' | 'short_turn';
}

export interface TransitLine {
  id: string;
  name: string;
  code: string;
  color: string;
  stationIds: string[];
  segmentIds: string[];
  serviceMode: ServiceMode;
  expressPattern?: 'mixed' | 'express_only';
  shortTurnMode?: 'mixed' | 'short_only';
  shortTurnStartId?: string | null;
  shortTurnEndId?: string | null;
  headwayMin: number; // 2..20 min
  carCount: number; // 2..12 cars
  speedKmh?: LineSpeedKmh; // operating design speed (default 60 km/h)
  fare: number; // legacy line modifier (100% default multiplier or flat fallback)
  nightMaintenance: boolean; // closes 01:00 - 04:30
  throughTargetLineId: string | null;
  trains: Train[];
  dispatchTimer: number;
  dailyRidership: number;
  dailyRevenue: number; // in 萬元 (10k units)
  isDraft?: boolean;
}

export interface DifficultyConfig {
  id: DifficultyLevel;
  label: string;
  subtitle: string;
  startingMoney: number; // in 萬元 (e.g. 450000 = 45.00億元)
  costMultiplier: number;
  maintenanceMultiplier: number;
  passengerTolerance: number;
  roadCompetition: number;
}

export interface LayerVisibility {
  populationHeatmap: boolean;
  metroCoverageOverlay: boolean;
  zones: boolean;
  catchmentRings: boolean;
  congestionOverlay: boolean;
  depthFilter: 'ALL' | TrackDepth;
}

export interface SimulationStats {
  totalPopulation: number;
  totalJobs: number;
  coveragePercent: number; // population-weighted % (500m core + 800m decay)
  modeSharePercent: number; // % of total city trips riding metro
  avgCongestion: number;
  congestionIndex: number; // 1.00 .. 3.50
  peakCongestionIndex: number;
  satisfaction: number; // 0..100
  dailyRidership: number; // scaled realistic daily trips
  projectedDailyRidership: number; // OD matrix 24h projected metro demand
  odCaptureRatePercent: number; // % of served OD corridor demand captured by metro
  dailyTotalCityTrips: number;
  totalRidership: number;
  dailyRevenue: number; // in 萬元
  dailyMaintenance: number; // in 萬元
  activePassengersWaiting: number;
  avgFare: number;
  gdpBillions: number; // 億元
  isWeekend: boolean;
  timePeriodLabel: string;
  weekdayModeSharePercent: number;
  weekendModeSharePercent: number;
}

export interface NetworkSnapshot {
  stations: Station[];
  segments: TrackSegment[];
  lines: TransitLine[];
}

export interface HistorySnapshot {
  id: string;
  label: string;
  year: number;
  month: number;
  day: number;
  dailyRidership: number;
  modeSharePct: number;
  congestionIndex: number;
  satisfaction: number;
  population: number;
  coveredPop: number;
  stationCount: number;
  coveragePercent: number;
  lineRiderships: { id: string; name: string; color: string; ridership: number }[];
  topologyPreview: {
    stations: { id: string; name: string; x: number; y: number; isHub: boolean }[];
    lines: { id: string; name: string; color: string; stationIds: string[] }[];
  };
}

export const DEPTH_LEVELS: {
  id: TrackDepth;
  label: string;
  costMult: number;
  shortLabel: string;
  defaultMeters: number;
  elevationMode: ElevationMode;
}[] = [
  { id: 'EL', label: '高架橋 (EL)', costMult: 0.78, shortLabel: '高架', defaultMeters: 10, elevationMode: 'elevated' },
  { id: 'B1', label: '淺層地下 (B1)', costMult: 1.0, shortLabel: 'B1', defaultMeters: -15, elevationMode: 'underground' },
  { id: 'B2', label: '中層地下 (B2)', costMult: 1.25, shortLabel: 'B2', defaultMeters: -22, elevationMode: 'underground' },
  { id: 'B3', label: '深層地下 (B3)', costMult: 1.55, shortLabel: 'B3', defaultMeters: -28, elevationMode: 'underground' },
  { id: 'B4', label: '超深隧道 (B4)', costMult: 1.9, shortLabel: 'B4', defaultMeters: -34, elevationMode: 'underground' },
  { id: 'B5', label: '極深潛盾 (B5)', costMult: 2.35, shortLabel: 'B5', defaultMeters: -40, elevationMode: 'underground' },
];

// Costs & daily maintenance are in 萬元 (10,000 currency units; 10,000萬 = 1億元)
export const STATION_CONFIGS: Record<
  StationSize,
  {
    label: string;
    shortLabel: string;
    cost: number; // 萬元 (e.g. 7500 = 0.75億元)
    maintenance: number; // 萬元 / 日
    defaultPlatforms: number;
    maxCars: number;
    hourlyCapacity: number; // 人次/時
    coreCatchmentPx: number; // ~500m core walk ring (~10.1 px at 49.5m/px)
    catchment: number; // ~750-1150m outer walk/feeder catchment px
    throughput: number;
    radiusPx: number;
  }
> = {
  small: {
    label: '小型站',
    shortLabel: '小',
    cost: 5500, // 0.55 億元
    maintenance: 0.6, // 0.6 萬元/日
    defaultPlatforms: 2,
    maxCars: 4,
    hourlyCapacity: 15000,
    coreCatchmentPx: 9, // ~450m
    catchment: 15, // ~750m
    throughput: 220,
    radiusPx: 6,
  },
  standard: {
    label: '中型標準站',
    shortLabel: '中',
    cost: 9500, // 0.95 億元
    maintenance: 1.1, // 1.1 萬元/日
    defaultPlatforms: 2,
    maxCars: 6,
    hourlyCapacity: 35000,
    coreCatchmentPx: 10.1, // ~500m
    catchment: 17, // ~840m
    throughput: 460,
    radiusPx: 8,
  },
  hub: {
    label: '大型轉運樞紐',
    shortLabel: '大',
    cost: 16500, // 1.65 億元
    maintenance: 1.8, // 1.8 萬元/日
    defaultPlatforms: 4,
    maxCars: 8,
    hourlyCapacity: 70000,
    coreCatchmentPx: 11.5, // ~570m (with hub feeder exits)
    catchment: 21, // ~1040m
    throughput: 980,
    radiusPx: 11,
  },
  mall: {
    label: '超大型樞紐',
    shortLabel: '樞紐',
    cost: 28000, // 2.80 億元
    maintenance: 2.8, // 2.8 萬元/日
    defaultPlatforms: 6,
    maxCars: 12,
    hourlyCapacity: 150000,
    coreCatchmentPx: 12.8, // ~630m
    catchment: 24, // ~1190m
    throughput: 1750,
    radiusPx: 13,
  },
};

export const DIFFICULTIES: Record<DifficultyLevel, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: '簡單',
    subtitle: '資金充裕（85億元）、造價低廉，乘客容忍度高',
    startingMoney: 850000, // 85 億元
    costMultiplier: 0.7,
    maintenanceMultiplier: 0.65,
    passengerTolerance: 1.3,
    roadCompetition: 0.75,
  },
  normal: {
    id: 'normal',
    label: '普通',
    subtitle: '貼近現實收支平衡（45億元），須精算路線收益與班距',
    startingMoney: 450000, // 45 億元
    costMultiplier: 1.0,
    maintenanceMultiplier: 1.0,
    passengerTolerance: 1.0,
    roadCompetition: 1.0,
  },
  hard: {
    id: 'hard',
    label: '困難',
    subtitle: '高昂深層開挖成本（28億元）、高維護費與嚴格營運考驗',
    startingMoney: 280000, // 28 億元
    costMultiplier: 1.35,
    maintenanceMultiplier: 1.35,
    passengerTolerance: 0.8,
    roadCompetition: 1.25,
  },
  nightmare: {
    id: 'nightmare',
    label: '惡夢',
    subtitle: '極端預算緊縮（16億元）、地表競爭激烈且通勤族極度挑剔',
    startingMoney: 160000, // 16 億元
    costMultiplier: 1.75,
    maintenanceMultiplier: 1.7,
    passengerTolerance: 0.6,
    roadCompetition: 1.55,
  },
};

export const LINE_PALETTE = [
  '#E11D48', // Crimson Red
  '#FACC15', // Transit Yellow
  '#84CC16', // Lime Green
  '#0EA5E9', // Sky Blue
  '#A855F7', // Violet
  '#F97316', // Orange
  '#14B8A6', // Teal
  '#EC4899', // Magenta
];

export interface LoanOffer {
  id: string;
  name: string;
  nameEn: string;
  principalWan: number; // in 萬元 (e.g. 50000 = 5億元)
  monthlyRate: number; // e.g. 0.0035 (0.35% / month = 4.2% APR)
  months: number;
  note: string;
}

export interface ActiveLoan {
  id: string;
  offerId: string;
  name: string;
  principalWan: number;
  remainingPrincipalWan: number;
  monthlyRate: number;
  monthlyPaymentWan: number;
  monthsTotal: number;
  monthsRemaining: number;
  takenYear: number;
  takenDay: number;
}

export function computeMonthlyInstallmentWan(
  principalWan: number,
  monthlyRate: number,
  months: number
): number {
  if (monthlyRate <= 0 || months <= 0) return Math.ceil(principalWan / Math.max(1, months));
  const pow = Math.pow(1 + monthlyRate, months);
  return Math.round((principalWan * (monthlyRate * pow)) / (pow - 1));
}

export const TOD_CONFIGS: Record<
  TodPropertyKind,
  {
    id: TodPropertyKind;
    label: string;
    shortBadge: string;
    costWan: number;
    presaleRebateWan: number;
    baseMonthlyRentWan: number;
    jobsBoost: number;
    popBoost: number;
    landValueBoost: number;
    desc: string;
  }
> = {
  retail: {
    id: 'retail',
    label: '地鐵商業廣場',
    shortBadge: '商',
    costWan: 11000, // 1.10 億元
    presaleRebateWan: 0,
    baseMonthlyRentWan: 3100,
    jobsBoost: 650,
    popBoost: 120,
    landValueBoost: 0.35,
    desc: '車站直連商場，穩定月收租並吸引商業客流',
  },
  office: {
    id: 'office',
    label: 'TOD 寫字樓綜合體',
    shortBadge: '辦',
    costWan: 17000, // 1.70 億元
    presaleRebateWan: 0,
    baseMonthlyRentWan: 4800,
    jobsBoost: 1150,
    popBoost: 80,
    landValueBoost: 0.45,
    desc: '高租金商辦塔樓，多線換乘站收益大幅倍增',
  },
  apartment: {
    id: 'apartment',
    label: '上蓋住宅社區',
    shortBadge: '住',
    costWan: 13500, // 1.35 億元
    presaleRebateWan: 5200, // 竣工預售回款 0.52 億元
    baseMonthlyRentWan: 2600,
    jobsBoost: 150,
    popBoost: 1450,
    landValueBoost: 0.3,
    desc: '竣工即享預售回款，持續導入大量早晚通勤客源',
  },
};

export function computeStationTodMonthlyRentWan(
  station: Station,
  servingLineCount: number,
  map: CityMap
): number {
  if (!station.todProperty) return 0;
  const cfg = TOD_CONFIGS[station.todProperty.kind];
  const levelMult = 1 + (station.todProperty.level - 1) * 0.65;
  const paxFactor = 1 + Math.min(0.7, (station.boardedTotal + station.alightedTotal) / 220000);
  const transferFactor = 1 + Math.max(0, servingLineCount - 1) * 0.22;

  const gx = Math.min(map.cols - 1, Math.max(0, Math.floor(station.x / map.cellSize)));
  const gy = Math.min(map.rows - 1, Math.max(0, Math.floor(station.y / map.cellSize)));
  const cell = map.cells[gy * map.cols + gx];
  const landMult = cell ? 0.65 + cell.landValue * 0.35 : 1.0;

  return Math.round(cfg.baseMonthlyRentWan * levelMult * paxFactor * transferFactor * landMult);
}

export function getEffectiveLoanMonthlyRate(baseMonthlyRate: number, todCount: number): number {
  // Each TOD property acts as real-estate collateral, discounting monthly interest up to 0.15% (1.8% APR)
  const discount = Math.min(0.0015, todCount * 0.0003);
  return Math.max(0.0012, Number((baseMonthlyRate - discount).toFixed(5)));
}

export const LOAN_OFFERS: LoanOffer[] = [
  {
    id: 'short_credit',
    name: '營運周轉短貸',
    nameEn: 'Working Capital Loan',
    principalWan: 50000, // 5.00 億元
    monthlyRate: 0.0028, // 3.36% 年息
    months: 12,
    note: '低門檻快速調度資金，12 個月本息攤還',
  },
  {
    id: 'infra_loan',
    name: '軌道基建專案貸',
    nameEn: 'Metro CapEx Facility',
    principalWan: 150000, // 15.00 億元
    monthlyRate: 0.0036, // 4.32% 年息
    months: 24,
    note: '適合擴建跨江線路與上蓋商辦物業，24 期償還',
  },
  {
    id: 'municipal_bond',
    name: 'TOD 開發專項債券',
    nameEn: 'TOD Transit Bond',
    principalWan: 350000, // 35.00 億元
    monthlyRate: 0.0042, // 5.04% 年息
    months: 36,
    note: '大宗站城一體開發融資，36 期長年限低壓分攤',
  },
];

export const LINE_SPEED_TIERS: LineSpeedKmh[] = [40, 60, 80, 100, 120, 160];

export const LINE_SPEED_CONFIGS: Record<LineSpeedKmh, LineSpeedConfig> = {
  40: {
    speedKmh: 40,
    label: '40 km/h',
    minRadiusM: 100,
    costMult: 0.85,
    unlockKm: 0,
    isHighSpeed: false,
  },
  60: {
    speedKmh: 60,
    label: '60 km/h',
    minRadiusM: 150,
    costMult: 0.92,
    unlockKm: 0,
    isHighSpeed: false,
  },
  80: {
    speedKmh: 80,
    label: '80 km/h',
    minRadiusM: 250,
    costMult: 1.0,
    unlockKm: 20,
    isHighSpeed: false,
  },
  100: {
    speedKmh: 100,
    label: '100 km/h',
    minRadiusM: 400,
    costMult: 1.15,
    unlockKm: 80,
    isHighSpeed: false,
  },
  120: {
    speedKmh: 120,
    label: '120 km/h',
    minRadiusM: 600,
    costMult: 1.38,
    unlockKm: 300,
    isHighSpeed: true,
  },
  160: {
    speedKmh: 160,
    label: '160 km/h',
    minRadiusM: 1000,
    costMult: 1.72,
    unlockKm: 600,
    isHighSpeed: true,
  },
};


