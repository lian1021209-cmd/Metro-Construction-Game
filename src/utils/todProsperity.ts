import type { MetroStation, StationTodState, TodLevel } from '../types/metro';

export interface TodLevelSpec {
  level: TodLevel;
  label: string;
  minScore: number;
  catchmentMultiplier: number;
  commercialSynergyBoost: number;
  haloRadiusMeters: number;
  haloColor: string;
  haloOpacity: number;
}

export const TOD_LEVEL_SPECS: Record<TodLevel, TodLevelSpec> = {
  1: {
    level: 1,
    label: '初興片區',
    minScore: 0,
    catchmentMultiplier: 1.0,
    commercialSynergyBoost: 0,
    haloRadiusMeters: 340,
    haloColor: '#fbbf24',
    haloOpacity: 0.055,
  },
  2: {
    level: 2,
    label: '社區樞紐',
    minScore: 22,
    catchmentMultiplier: 1.16,
    commercialSynergyBoost: 0.05,
    haloRadiusMeters: 480,
    haloColor: '#f59e0b',
    haloOpacity: 0.085,
  },
  3: {
    level: 3,
    label: '商業聚落',
    minScore: 46,
    catchmentMultiplier: 1.34,
    commercialSynergyBoost: 0.11,
    haloRadiusMeters: 640,
    haloColor: '#f59e0b',
    haloOpacity: 0.115,
  },
  4: {
    level: 4,
    label: '區域副中心',
    minScore: 72,
    catchmentMultiplier: 1.56,
    commercialSynergyBoost: 0.18,
    haloRadiusMeters: 800,
    haloColor: '#ea580c',
    haloOpacity: 0.14,
  },
  5: {
    level: 5,
    label: '超級 TOD 極核',
    minScore: 90,
    catchmentMultiplier: 1.82,
    commercialSynergyBoost: 0.26,
    haloRadiusMeters: 980,
    haloColor: '#d97706',
    haloOpacity: 0.17,
  },
};

export function resolveStationTodLevel(score: number): TodLevel {
  if (score >= TOD_LEVEL_SPECS[5].minScore) return 5;
  if (score >= TOD_LEVEL_SPECS[4].minScore) return 4;
  if (score >= TOD_LEVEL_SPECS[3].minScore) return 3;
  if (score >= TOD_LEVEL_SPECS[2].minScore) return 2;
  return 1;
}

export function getStationTodState(
  station: MetroStation,
  distinctOperationalLineCount = 0
): StationTodState {
  if (station.todState) {
    const score = Math.max(0, Math.min(100, station.todState.score));
    return {
      level: resolveStationTodLevel(score),
      score: Number(score.toFixed(1)),
      activeDays: Math.max(0, Number((station.todState.activeDays ?? 0).toFixed(2))),
    };
  }

  // 預置換乘核心初期略高起點，普通新建站從 Lv.1 起步
  const initialScore =
    distinctOperationalLineCount >= 3
      ? 48
      : distinctOperationalLineCount === 2
      ? 24
      : 4;
  return {
    level: resolveStationTodLevel(initialScore),
    score: initialScore,
    activeDays: distinctOperationalLineCount > 0 ? 0.5 : 0,
  };
}

export interface TodGrowthStepContext {
  isOperational: boolean;
  distinctLineCount: number;
  hasThroughService: boolean;
  isOverloaded: boolean;
  avgHeadwayMin: number;
  deltaSimDays: number;
  todEnabled: boolean;
}

/**
 * 依車站通車累計天數、換乘線路密度與發車準點度推進單站 TOD 繁榮成長
 */
export function stepStationTodGrowth(
  station: MetroStation,
  ctx: TodGrowthStepContext
): StationTodState | null {
  if (!ctx.todEnabled || !ctx.isOperational || ctx.deltaSimDays <= 0) {
    return null;
  }

  const current = getStationTodState(station, ctx.distinctLineCount);
  const nextActiveDays = Number((current.activeDays + ctx.deltaSimDays).toFixed(2));

  // 單線一般上限 ~68 (Lv.3)，雙線換乘上限 ~88 (Lv.4)，三線及以上或跨線直通可衝擊 100 (Lv.5)
  const naturalCap =
    ctx.distinctLineCount >= 3 || (ctx.distinctLineCount >= 2 && ctx.hasThroughService)
      ? 100
      : ctx.distinctLineCount === 2
      ? 88
      : 68;

  // 基礎每日成長速度：通車日累積 + 換乘樞紐加成 + 高頻準點激勵；若長期超載或極低頻則成長放緩
  const basePerDay = 9.5;
  const lineBonus = Math.max(0, ctx.distinctLineCount - 1) * 5.2 + (ctx.hasThroughService ? 2.4 : 0);
  const punctualityFactor = ctx.isOverloaded
    ? 0.25
    : ctx.avgHeadwayMin <= 4.5
    ? 1.35
    : ctx.avgHeadwayMin <= 7.0
    ? 1.1
    : 0.78;

  const ratePerDay = (basePerDay + lineBonus) * punctualityFactor;
  const gapMultiplier = Math.max(0.22, (naturalCap - current.score) / Math.max(20, naturalCap));
  const rawNextScore =
    current.score < naturalCap
      ? Math.min(naturalCap, current.score + ratePerDay * gapMultiplier * ctx.deltaSimDays)
      : current.score;

  const nextScore = Number(Math.max(0, Math.min(100, rawNextScore)).toFixed(1));
  const nextLevel = resolveStationTodLevel(nextScore);

  if (
    nextLevel === current.level &&
    Math.abs(nextScore - current.score) < 0.08 &&
    Math.abs(nextActiveDays - current.activeDays) < 0.02
  ) {
    return null;
  }

  return {
    level: nextLevel,
    score: nextScore,
    activeDays: nextActiveDays,
  };
}

export function getStationTodMultiplier(
  station: MetroStation,
  todEnabled: boolean,
  distinctOperationalLineCount: number
): {
  level: TodLevel;
  score: number;
  catchmentMultiplier: number;
  commercialSynergyBoost: number;
  spec: TodLevelSpec;
} {
  if (!todEnabled || distinctOperationalLineCount <= 0) {
    const spec = TOD_LEVEL_SPECS[1];
    return {
      level: 1,
      score: station.todState?.score ?? 0,
      catchmentMultiplier: 1,
      commercialSynergyBoost: 0,
      spec,
    };
  }
  const state = getStationTodState(station, distinctOperationalLineCount);
  const spec = TOD_LEVEL_SPECS[state.level];
  // 在等級檔位內平滑插值，讓成長回饋更細膩即時
  const smoothBonus = (state.score / 100) * 0.12;
  return {
    level: state.level,
    score: state.score,
    catchmentMultiplier: Number((spec.catchmentMultiplier + smoothBonus * 0.5).toFixed(3)),
    commercialSynergyBoost: spec.commercialSynergyBoost,
    spec,
  };
}
