import type {
  MetroLine,
  MetroStation,
  TrainFormationCode,
} from '../types/metro';

export type PlatformLengthCars = 4 | 6 | 8;

export interface FormationSpec {
  code: TrainFormationCode;
  cars: PlatformLengthCars;
  label: string;
  shortLabel: string;
  capacityPax: number;
  stationCostFactor: number;
  trainOpCostFactor: number;
}

export const FORMATION_SPECS: Record<TrainFormationCode, FormationSpec> = {
  '4B': {
    code: '4B',
    cars: 4,
    label: '4节编组 (4B)',
    shortLabel: '4节',
    capacityPax: 960,
    stationCostFactor: 0.85,
    trainOpCostFactor: 0.82,
  },
  '6B': {
    code: '6B',
    cars: 6,
    label: '6节编组 (6B)',
    shortLabel: '6节',
    capacityPax: 1440,
    stationCostFactor: 1.0,
    trainOpCostFactor: 1.0,
  },
  '8A': {
    code: '8A',
    cars: 8,
    label: '8节大编组 (8A)',
    shortLabel: '8节',
    capacityPax: 1920,
    stationCostFactor: 1.25,
    trainOpCostFactor: 1.22,
  },
};

export function formationCodeFromCars(cars: PlatformLengthCars): TrainFormationCode {
  if (cars === 4) return '4B';
  if (cars === 8) return '8A';
  return '6B';
}

export function normalizeFormationCode(raw?: string): TrainFormationCode {
  if (!raw) return '6B';
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.startsWith('4')) return '4B';
  if (trimmed.startsWith('8')) return '8A';
  return '6B';
}

export function getStationPlatformLengthCars(
  station?: MetroStation
): PlatformLengthCars {
  const len = station?.platformLengthCars;
  if (len === 4 || len === 8) return len;
  return 6;
}

export function getStationPlatformCostFactor(
  platformLengthCars: PlatformLengthCars = 6,
  formationPlatformLimit = true
): number {
  if (!formationPlatformLimit) return 1.0;
  return FORMATION_SPECS[formationCodeFromCars(platformLengthCars)].stationCostFactor;
}

export interface EffectiveRunFormationResult {
  requestedSpec: FormationSpec;
  effectiveSpec: FormationSpec;
  minPlatformCars: PlatformLengthCars;
  bottleneckStationIds: string[];
  isCapped: boolean;
}

export function resolveEffectiveRunFormation(
  line: MetroLine,
  runStationIds: string[],
  stations: Record<string, MetroStation>,
  formationPlatformLimit = true
): EffectiveRunFormationResult {
  const requestedCode = normalizeFormationCode(line.operationPlan?.trainFormation);
  const requestedSpec = FORMATION_SPECS[requestedCode];

  if (!formationPlatformLimit) {
    return {
      requestedSpec,
      effectiveSpec: requestedSpec,
      minPlatformCars: requestedSpec.cars,
      bottleneckStationIds: [],
      isCapped: false,
    };
  }

  let minCars: PlatformLengthCars = 8;
  const uniqueIds = Array.from(new Set(runStationIds));
  for (const sid of uniqueIds) {
    const st = stations[sid];
    if (!st) continue;
    const stCars = getStationPlatformLengthCars(st);
    if (stCars < minCars) minCars = stCars;
  }
  if (uniqueIds.length === 0) minCars = 6;

  const effectiveCars = Math.min(requestedSpec.cars, minCars) as PlatformLengthCars;
  const effectiveSpec = FORMATION_SPECS[formationCodeFromCars(effectiveCars)];
  const isCapped = effectiveCars < requestedSpec.cars;
  const bottleneckStationIds = isCapped
    ? uniqueIds.filter((sid) => {
        const st = stations[sid];
        return st ? getStationPlatformLengthCars(st) < requestedSpec.cars : false;
      })
    : [];

  return {
    requestedSpec,
    effectiveSpec,
    minPlatformCars: minCars,
    bottleneckStationIds,
    isCapped,
  };
}
