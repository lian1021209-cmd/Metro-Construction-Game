import type {
  CityPresetId,
  MetroLine,
  MetroStation,
  OperationGradeDimension,
  OperationGradeReport,
  OperationGradeTier,
} from '../types/metro';
import { CITY_LANDMARK_ZONES } from './cityMissionsEngine';
import type { DailyFinanceReport } from './economicsEngine';
import { haversineDistanceMeters } from './geometry';
import { getLineOperationalRuns } from './lineSections';
import { getStationTransferType } from './lineStandards';
import type { NetworkOdEvaluation } from './odFlowEngine';
import type { StationWaitingMetrics } from './trainSimulation';

export interface EvaluateOperationGradeArgs {
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  dailyFinance: DailyFinanceReport;
  stationWaiting: Record<string, StationWaitingMetrics>;
  cityPreset: CityPresetId;
  isCustomCity?: boolean;
  cityReputation?: number;
}

export function evaluateOperationGrade({
  lines,
  stations,
  odEvaluation,
  dailyFinance,
  stationWaiting,
  cityPreset,
  isCustomCity = false,
  cityReputation = 78,
}: EvaluateOperationGradeArgs): OperationGradeReport {
  const connectedIds = new Set<string>();
  const lineCountAtStation: Record<string, number> = {};
  let activeLineCount = 0;

  for (const line of lines) {
    const runs = getLineOperationalRuns(line, stations);
    if (runs.length === 0) continue;
    activeLineCount += 1;
    const uniq = new Set(runs.flat());
    for (const sid of uniq) {
      if (!stations[sid]) continue;
      connectedIds.add(sid);
      lineCountAtStation[sid] = (lineCountAtStation[sid] ?? 0) + 1;
    }
  }

  const connectedCount = connectedIds.size;

  // 1. 线网覆盖率 (0~100)
  const zones = isCustomCity ? [] : (CITY_LANDMARK_ZONES[cityPreset] ?? []);
  let coveredZones = 0;
  for (const zone of zones) {
    const hit = Array.from(connectedIds).some((sid) => {
      const st = stations[sid];
      if (!st) return false;
      return haversineDistanceMeters(st.position, zone.center) / 1000 <= zone.radiusKm;
    });
    if (hit) coveredZones += 1;
  }

  const stationCoveragePts = Math.min(60, connectedCount * 2.8);
  const landmarkCoveragePts =
    zones.length > 0
      ? (coveredZones / zones.length) * 40
      : Math.min(40, activeLineCount * 10 + Math.min(20, connectedCount * 1.2));
  const coverageScore = Math.max(
    8,
    Math.min(100, Math.round(stationCoveragePts + landmarkCoveragePts))
  );
  const coverageDetail =
    zones.length > 0
      ? `已运营 ${connectedCount} 站 · 覆盖 ${coveredZones}/${zones.length} 重点片区`
      : `已运营 ${connectedCount} 站 · ${activeLineCount} 条运营线路`;
  const coverageTip =
    coverageScore >= 85
      ? '核心枢纽与城市主要片区已形成较好轨道覆盖'
      : '延伸至未覆盖商圈、居住区或高铁枢纽可提升覆盖评分';

  // 2. 准点率与站台拥挤度 (0~100)
  let overloadedCount = 0;
  let busyCount = 0;
  for (const sid of connectedIds) {
    const w = stationWaiting[sid];
    if (!w) continue;
    if (w.status === 'overloaded') overloadedCount += 1;
    else if (w.status === 'busy') busyCount += 1;
  }

  const segmentList = Object.values(odEvaluation.segments);
  const avgHeadway =
    segmentList.length > 0
      ? segmentList.reduce((sum, s) => sum + s.headwayMinutes, 0) /
        segmentList.length
      : 6.0;

  let punctualityScore = 35;
  if (connectedCount >= 2) {
    const nonOverloadRatio = (connectedCount - overloadedCount) / connectedCount;
    const headwayPts =
      avgHeadway <= 3.5
        ? 25
        : avgHeadway <= 5.0
        ? 22
        : avgHeadway <= 6.5
        ? 18
        : Math.max(4, 24 - (avgHeadway - 5.0) * 3.0);
    punctualityScore = Math.max(
      12,
      Math.min(
        100,
        Math.round(
          nonOverloadRatio * 75 -
            overloadedCount * 6 -
            Math.min(14, busyCount * 2) +
            headwayPts
        )
      )
    );
  }
  const punctualityDetail =
    connectedCount >= 2
      ? `均间隔 ${avgHeadway.toFixed(1)} 分 · ${overloadedCount} 过载 / ${busyCount} 繁忙`
      : '暂未开通连续区段';
  const punctualityTip =
    overloadedCount > 0
      ? '存在过载站点，请加密发车间隔、增设小交路或升级同台换乘'
      : avgHeadway > 5.5
      ? '适度压缩主力线路发车间隔并升级折返线可进一步提升准点舒适度'
      : '全网行车间隔紧凑，站台疏散秩序良好';

  // 3. 财务健康度 (0~100)
  const effectiveRev = dailyFinance.dailyTotalRevenueWan ?? dailyFinance.dailyTicketRevenueWan;
  const costRecoveryRatio =
    dailyFinance.dailyTotalExpenseWan > 0
      ? effectiveRev / dailyFinance.dailyTotalExpenseWan
      : 1;
  let financeScore = 50;
  if (connectedCount >= 2 && dailyFinance.dailyTotalExpenseWan > 0) {
    if (dailyFinance.dailyNetWan >= 0) {
      financeScore = Math.min(
        100,
        Math.round(72 + Math.max(0, costRecoveryRatio - 1) * 32)
      );
    } else {
      financeScore = Math.max(
        15,
        Math.round(68 * Math.min(1, costRecoveryRatio))
      );
    }
  }
  const financeDetail =
    connectedCount >= 2
      ? `日净收益 ${dailyFinance.dailyNetWan >= 0 ? '+' : ''}${
          dailyFinance.dailyNetWan.toFixed(1)
        } 万元 · 营收覆盖 ${(costRecoveryRatio * 100).toFixed(0)}%`
      : '尚未进入全网计费运营阶段';
  const financeTip =
    dailyFinance.dailyNetWan < 0
      ? '当前运营亏损，建议优化低效线路配车数并串联高潜力商办/枢纽区'
      : '保持高满载率走廊并利用大站快车吸引长途高票价客流';

  // 4. 换乘与通勤效率 (0~100)
  let transferStations = 0;
  let crossPlatformCount = 0;
  let throughPairCount = 0;
  for (const sid of connectedIds) {
    if ((lineCountAtStation[sid] ?? 0) < 2) continue;
    transferStations += 1;
    const st = stations[sid];
    if (getStationTransferType(st) === 'cross-platform') {
      crossPlatformCount += 1;
    }
    throughPairCount += st?.throughServicePairs?.length ?? 0;
  }

  let transferScore = 40;
  if (connectedCount >= 2 && odEvaluation.totalDailyRidership > 0) {
    const avgMin = odEvaluation.avgCommuteMinutes;
    const commutePts =
      avgMin <= 20
        ? 55
        : avgMin <= 28
        ? 48
        : Math.max(14, 55 - (avgMin - 20) * 1.6);
    const transferPts =
      transferStations === 0
        ? 24
        : Math.min(
            45,
            Math.max(14, 30 - odEvaluation.avgTransfersPerTrip * 10) +
              Math.min(
                15,
                throughPairCount * 5 +
                  crossPlatformCount * 4 +
                  (odEvaluation.throughServiceTrips > 0 ? 4 : 0)
              )
          );
    transferScore = Math.max(
      15,
      Math.min(100, Math.round(commutePts + transferPts))
    );
  }
  const transferDetail =
    odEvaluation.totalDailyRidership > 0
      ? `平均通勤 ${odEvaluation.avgCommuteMinutes.toFixed(1)} 分 · 人均换乘 ${odEvaluation.avgTransfersPerTrip.toFixed(2)} 次`
      : '待形成有效 OD 客流';
  const transferTip =
    throughPairCount === 0 && transferStations > 0
      ? '在核心换乘站开启「跨线贯通运营」或改建「同台换乘」可大幅降低换乘阻力'
      : '善用快慢车与贯通走廊持续压缩跨区平均通勤时间';

  const dimensions: OperationGradeDimension[] = [
    {
      id: 'coverage',
      label: '线网覆盖率',
      score: coverageScore,
      detail: coverageDetail,
      tip: coverageTip,
    },
    {
      id: 'punctuality',
      label: '准点与拥挤度',
      score: punctualityScore,
      detail: punctualityDetail,
      tip: punctualityTip,
    },
    {
      id: 'finance',
      label: '财务健康度',
      score: financeScore,
      detail: financeDetail,
      tip: financeTip,
    },
    {
      id: 'transfer',
      label: '换乘与通勤效率',
      score: transferScore,
      detail: transferDetail,
      tip: transferTip,
    },
  ];

  const overallScore = Math.round(
    (coverageScore + punctualityScore + financeScore + transferScore) / 4
  );

  const grade: OperationGradeTier =
    overallScore >= 86
      ? 'S'
      : overallScore >= 72
      ? 'A'
      : overallScore >= 56
      ? 'B'
      : 'C';

  const summary =
    grade === 'S'
      ? `顶级轨道都市标杆（城市声望 ${cityReputation}/100）：覆盖广、换乘快、收支健康。`
      : grade === 'A'
      ? `高效骨干线网（城市声望 ${cityReputation}/100）：整体运营稳健，进一步优化换乘与覆盖即可冲刺 S 级。`
      : grade === 'B'
      ? `成长中城市地铁（城市声望 ${cityReputation}/100）：重点加密过载区段并贯通高价值片区。`
      : `起步筹建期（城市声望 ${cityReputation}/100）：先串联核心片区形成有效客流与正向现金流。`;

  return {
    grade,
    overallScore,
    dimensions,
    summary,
  };
}
