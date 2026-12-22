import * as THREE from 'three';
import type {
  FreeformStationLayout,
  StationOrigin,
  StationTerrainConfig,
} from '../types/metro';

// 鐵道最大容許坡度：40‰（0.04），超過時以豎曲線平滑限制
export const MAX_TRACK_GRADE = 0.04;
export const DEFAULT_TERRAIN_CONFIG: StationTerrainConfig = {
  enabled: false,
  preset: 'mountain',
  style: 'terraced',
  contourStepM: 2.5,
  amplitude: 16,
  seed: 108,
  displayMode: 'cutaway',
};

export interface TerrainFootprintBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface TerrainEngineeringReport {
  cutVolumeM3: number;
  fillVolumeM3: number;
  retainingWallMeters: number;
  viaductPierCount: number;
  deepExitCount: number;
  maxGradePermille: number;
  extraBuildCostYi: number;
  extraDailyMaintWan: number;
}

export interface SlopedTrackProfile {
  /** 取得參數 t ∈ [0,1] 處相對於該樓層基準面的垂直高程偏移（公尺） */
  getOffsetY: (t: number) => number;
  /** 最大縱坡（‰） */
  maxGradePermille: number;
}

export function getTerrainConfig(layout: FreeformStationLayout): StationTerrainConfig {
  return layout.terrain ?? DEFAULT_TERRAIN_CONFIG;
}

/** 局部 stationGroup 座標 → 世界座標 (wx, wz) */
export function stationLocalToWorld(
  lx: number,
  lz: number,
  origin: StationOrigin
): { x: number; z: number } {
  const rad = (origin.yaw * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: origin.x + lx * c - lz * s,
    z: origin.z + lx * s + lz * c,
  };
}

function hash2D(ix: number, iz: number, seed: number): number {
  let n = ix * 374761393 + iz * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  n = n ^ (n >> 16);
  return ((n & 0x7fffffff) / 0x3fffffff) - 1;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = quintic(fx);
  const uz = quintic(fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uz;
}

function fbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.52;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += amp * valueNoise2D(x * freq, z * freq, seed + i * 31);
    norm += amp;
    amp *= 0.48;
    freq *= 1.92;
  }
  return value / Math.max(norm, 1e-6);
}

/**
 * 連續平滑的山地高度場（世界座標 → 相對海平面／B1_Y=0 高度，單位：公尺）。
 * 採用五次 Hermite 平滑插值與多八度 fBm，避免尖銳鋸齒山峰。
 */
export function sampleTerrainHeight(
  wx: number,
  wz: number,
  cfg: StationTerrainConfig
): number {
  if (!cfg.enabled || cfg.amplitude <= 0.01) return 0;

  const amp = Math.max(0, Math.min(36, cfg.amplitude));
  const seed = Math.round(cfg.seed);

  // 低頻主起伏與柔化山脊
  const nLow = fbm2D(wx / 92, wz / 92, seed, 4);
  const nRidge = 1 - Math.abs(fbm2D(wx / 118 + 3.1, wz / 118 - 1.7, seed + 17, 3));
  const softRidge = nRidge * nRidge * 0.7;

  if (cfg.preset === 'plain') {
    const h = nLow * amp * 0.28 + Math.sin(wx / 120) * amp * 0.08;
    return Number((h - amp * 0.04).toFixed(3));
  }

  if (cfg.preset === 'basin') {
    const r = Math.hypot(wx, wz);
    const bowl = THREE.MathUtils.smoothstep(r, 24, 96);
    const h = (bowl * 1.15 - 0.18) * amp + nLow * amp * 0.36;
    return Number(h.toFixed(3));
  }

  // mountain：一側山脊爬升形成挖方／擋土牆，另一側自然下切為山谷形成高架／路基邊坡
  const slopeAxis = THREE.MathUtils.clamp((wx * 0.55 - wz * 0.84) / 76, -1.25, 1.25);
  const ridgeBlend = (softRidge - 0.28) * amp * 0.65;
  const valleyDip = Math.exp(-Math.pow((wx * 0.35 + wz * 0.9 + 34) / 38, 2)) * amp * 0.34;
  const h = slopeAxis * amp * 0.62 + nLow * amp * 0.55 + ridgeBlend - valleyDip;
  return Number(h.toFixed(3));
}

/** 2.5D 階梯／擠出等高層高度（建築沙盤 CAD 分層感） */
export function sampleTerracedHeight(
  wx: number,
  wz: number,
  cfg: StationTerrainConfig
): number {
  const raw = sampleTerrainHeight(wx, wz, cfg);
  const step = Math.max(1.0, Math.min(6.0, cfg.contourStepM ?? 2.5));
  return Number((Math.round(raw / step) * step).toFixed(3));
}

/** 統一取得地形高程（依 style 自動對應 2.5D 階梯平台或連續坡面，確保出口／擋土牆／橋墩精準咬合） */
export function getEffectiveGroundHeight(
  wx: number,
  wz: number,
  cfg: StationTerrainConfig
): number {
  return (cfg.style ?? 'terraced') === 'smooth'
    ? sampleTerrainHeight(wx, wz, cfg)
    : sampleTerracedHeight(wx, wz, cfg);
}

export function computeStationFootprintBounds(
  layout: FreeformStationLayout,
  margin = 4
): TerrainFootprintBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const s of layout.slabs) {
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
  }
  for (const fx of layout.fixtures) {
    if (fx.x - 4 < minX) minX = fx.x - 4;
    if (fx.x + 4 > maxX) maxX = fx.x + 4;
    if (fx.z - 4 < minZ) minZ = fx.z - 4;
    if (fx.z + 4 > maxZ) maxZ = fx.z + 4;
  }

  if (!Number.isFinite(minX)) {
    return { minX: -28 - margin, maxX: 28 + margin, minZ: -18 - margin, maxZ: 18 + margin };
  }
  return {
    minX: minX - margin,
    maxX: maxX + margin,
    minZ: minZ - margin,
    maxZ: maxZ + margin,
  };
}

/** 計算局部點距離車站開挖輪廓的距離（< 0 表示位於開挖框內） */
export function signedDistanceToStationBox(
  lx: number,
  lz: number,
  bounds: TerrainFootprintBounds
): number {
  const dx = Math.max(bounds.minX - lx, 0, lx - bounds.maxX);
  const dz = Math.max(bounds.minZ - lz, 0, lz - bounds.maxZ);
  if (dx > 0 || dz > 0) return Math.hypot(dx, dz);
  return -Math.min(lx - bounds.minX, bounds.maxX - lx, lz - bounds.minZ, bounds.maxZ - lz);
}

/**
 * 依據地形高程計算單條軌道沿線的平滑豎曲線縱坡，嚴格限制最大坡度 ≤ MAX_TRACK_GRADE（40‰）。
 */
export function buildSlopedTrackVerticalProfile(
  curve: THREE.Curve<THREE.Vector3>,
  floorY: number,
  origin: StationOrigin,
  layout: FreeformStationLayout
): SlopedTrackProfile {
  const cfg = getTerrainConfig(layout);
  const totalLen = curve.getLength();
  if (!cfg.enabled || cfg.amplitude <= 0.01 || totalLen < 4) {
    return { getOffsetY: () => 0, maxGradePermille: 0 };
  }

  const samples = Math.max(16, Math.min(72, Math.round(totalLen / 2.5)));
  const stepLen = totalLen / samples;
  const bounds = computeStationFootprintBounds(layout, 2);

  // 1) 計算理想目標高程偏移（站內維持水平基準 0，站外依地勢漸進貼合）
  const rawTargets: number[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    const distOut = signedDistanceToStationBox(p.x, p.z, bounds);
    if (distOut <= 0) {
      rawTargets.push(0);
    } else {
      const worldPt = stationLocalToWorld(p.x, p.z, origin);
      const groundY = sampleTerrainHeight(worldPt.x, worldPt.z, cfg);
      const idealAbsY =
        groundY < origin.y + floorY + 0.5
          ? groundY + 1.6 // 山谷／低窪：適度抬升轉入高架或路堤
          : groundY - 4.2; // 山脊／高地：適度緩坡進洞
      const blend = THREE.MathUtils.smoothstep(distOut, 0, 26);
      rawTargets.push((idealAbsY - (origin.y + floorY)) * blend);
    }
  }

  // 2) 雙向最大坡度鉗制（確保爬坡與下坡皆不超過 MAX_TRACK_GRADE）
  const clamped = new Array<number>(samples + 1).fill(0);
  const maxStepDelta = MAX_TRACK_GRADE * stepLen;

  // 從站體內部（若存在）向兩端擴散鉗制
  let anchorIdx = Math.floor(samples / 2);
  let bestAbs = Infinity;
  for (let i = 0; i <= samples; i += 1) {
    const p = curve.getPointAt(i / samples);
    const d = signedDistanceToStationBox(p.x, p.z, bounds);
    if (d < bestAbs) {
      bestAbs = d;
      anchorIdx = i;
    }
  }

  clamped[anchorIdx] = rawTargets[anchorIdx];
  for (let i = anchorIdx + 1; i <= samples; i += 1) {
    const diff = THREE.MathUtils.clamp(
      rawTargets[i] - clamped[i - 1],
      -maxStepDelta,
      maxStepDelta
    );
    clamped[i] = clamped[i - 1] + diff;
  }
  for (let i = anchorIdx - 1; i >= 0; i -= 1) {
    const diff = THREE.MathUtils.clamp(
      rawTargets[i] - clamped[i + 1],
      -maxStepDelta,
      maxStepDelta
    );
    clamped[i] = clamped[i + 1] + diff;
  }

  // 3) 兩次滑動平均產生柔和豎曲線過渡（無折角）
  let smoothed = clamped;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = smoothed.slice();
    for (let i = 1; i < samples; i += 1) {
      next[i] = smoothed[i - 1] * 0.25 + smoothed[i] * 0.5 + smoothed[i + 1] * 0.25;
    }
    smoothed = next;
  }

  let maxGrade = 0;
  for (let i = 0; i < samples; i += 1) {
    const g = Math.abs(smoothed[i + 1] - smoothed[i]) / Math.max(stepLen, 1e-4);
    if (g > maxGrade) maxGrade = g;
  }

  return {
    getOffsetY: (t: number) => {
      const f = THREE.MathUtils.clamp(t, 0, 1) * samples;
      const i0 = Math.floor(f);
      const i1 = Math.min(samples, i0 + 1);
      const alpha = f - i0;
      return smoothed[i0] + (smoothed[i1] - smoothed[i0]) * alpha;
    },
    maxGradePermille: Number(Math.min(MAX_TRACK_GRADE * 1000, maxGrade * 1000).toFixed(1)),
  };
}

/**
 * 依據實際山地地形高度場計算挖方量、填方量、擋土牆長度、橋墩數量、深埋出入口與坡度成本。
 */
export function evaluateTerrainEngineering(
  layout: FreeformStationLayout,
  origin: StationOrigin,
  trackProfilesMaxGrade: number
): TerrainEngineeringReport {
  const cfg = getTerrainConfig(layout);
  if (!cfg.enabled || cfg.amplitude <= 0.01) {
    return {
      cutVolumeM3: 0,
      fillVolumeM3: 0,
      retainingWallMeters: 0,
      viaductPierCount: 0,
      deepExitCount: 0,
      maxGradePermille: 0,
      extraBuildCostYi: 0,
      extraDailyMaintWan: 0,
    };
  }

  const bounds = computeStationFootprintBounds(layout, 2);
  const cell = 6;
  const cellArea = cell * cell;
  let cutVolumeM3 = 0;
  let fillVolumeM3 = 0;
  let viaductPierCount = 0;

  for (let lx = bounds.minX; lx <= bounds.maxX; lx += cell) {
    for (let lz = bounds.minZ; lz <= bounds.maxZ; lz += cell) {
      const w = stationLocalToWorld(lx, lz, origin);
      const gy = sampleTerrainHeight(w.x, w.z, cfg);
      const diff = gy - origin.y;
      if (diff > 0.35) {
        cutVolumeM3 += diff * cellArea;
      } else if (diff < -0.65) {
        fillVolumeM3 += Math.abs(diff) * cellArea;
        if (Math.abs(Math.round(lx)) % 12 === 0 && Math.abs(Math.round(lz)) % 12 === 0) {
          viaductPierCount += 1;
        }
      }
    }
  }

  // 周界擋土牆估算（每 6m 取樣一次高於站頂的邊緣）
  let retainingWallMeters = 0;
  const perimeterSteps = 6;
  for (let lx = bounds.minX; lx < bounds.maxX; lx += perimeterSteps) {
    for (const lz of [bounds.minZ, bounds.maxZ]) {
      const w = stationLocalToWorld(lx, lz, origin);
      if (sampleTerrainHeight(w.x, w.z, cfg) > origin.y + 0.6) {
        retainingWallMeters += perimeterSteps;
      }
    }
  }
  for (let lz = bounds.minZ; lz < bounds.maxZ; lz += perimeterSteps) {
    for (const lx of [bounds.minX, bounds.maxX]) {
      const w = stationLocalToWorld(lx, lz, origin);
      if (sampleTerrainHeight(w.x, w.z, cfg) > origin.y + 0.6) {
        retainingWallMeters += perimeterSteps;
      }
    }
  }

  let deepExitCount = 0;
  let extraExitDepthM = 0;
  for (const fx of layout.fixtures) {
    if (fx.kind !== 'exit') continue;
    const w = stationLocalToWorld(fx.x, fx.z, origin);
    const gy = sampleTerrainHeight(w.x, w.z, cfg);
    const delta = gy - origin.y;
    if (delta > 2.2) {
      deepExitCount += 1;
      extraExitDepthM += delta;
    } else if (delta < -1.2) {
      extraExitDepthM += Math.abs(delta) * 0.6;
      viaductPierCount += 1;
    }
  }

  const cutCostYi = (cutVolumeM3 / 1000) * 0.0085;
  const fillCostYi = (fillVolumeM3 / 1000) * 0.0052;
  const wallCostYi = retainingWallMeters * 0.0042;
  const pierCostYi = viaductPierCount * 0.022;
  const exitDepthCostYi = extraExitDepthM * 0.012;
  const gradeCostYi = trackProfilesMaxGrade > 28 ? (trackProfilesMaxGrade - 28) * 0.008 : 0;

  const extraBuildCostYi = Number(
    (cutCostYi + fillCostYi + wallCostYi + pierCostYi + exitDepthCostYi + gradeCostYi).toFixed(2)
  );
  const extraDailyMaintWan = Number(
    (
      retainingWallMeters * 0.025 +
      viaductPierCount * 0.08 +
      deepExitCount * 0.32 +
      (cutVolumeM3 / 10000) * 0.14
    ).toFixed(1)
  );

  return {
    cutVolumeM3: Math.round(cutVolumeM3),
    fillVolumeM3: Math.round(fillVolumeM3),
    retainingWallMeters: Math.round(retainingWallMeters),
    viaductPierCount,
    deepExitCount,
    maxGradePermille: Number(trackProfilesMaxGrade.toFixed(1)),
    extraBuildCostYi,
    extraDailyMaintWan,
  };
}
