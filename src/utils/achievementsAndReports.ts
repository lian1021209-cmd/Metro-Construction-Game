import {
  type AchievementId,
  type AchievementSpec,
  type AnnualOperationSummary,
  type MetroLine,
  type MetroStation,
  type OperationGradeReport,
  type SegmentFault,
  type SegmentFaultType,
} from '../types/metro';
import type { DailyFinanceReport } from './economicsEngine';
import {
  analyzeSegmentCurveGeometry,
  haversineDistanceMeters,
} from './geometry';
import {
  getLineOperationalRuns,
  getLineSections,
  isSectionLoop,
  isSegmentEffectivelyOperational,
  resolveLineSegmentMeta,
} from './lineSections';
import { type NetworkOdEvaluation, undirectedSegmentKey } from './odFlowEngine';
import { getStationTodState } from './todProsperity';
import { resolveLineHeadwayForPeriod } from './trainSimulation';

export const YEAR_DAYS = 30;

export const ACHIEVEMENT_SPECS: AchievementSpec[] = [
  {
    id: 'first_loop',
    title: '首条环线闭合',
    description: '成功闭合任意一条含 3 站以上且全段正式通车的环形线路',
    reputationBonus: 3,
    tier: 'silver',
  },
  {
    id: 'ridership_500k',
    title: '单日客流破 50 万',
    description: '全网日均客运量突破 500,000 人次',
    reputationBonus: 4,
    tier: 'silver',
  },
  {
    id: 'ridership_1m',
    title: '单日客流破 100 万',
    description: '全网日均客运量突破 1,000,000 人次，迈入超大型线网',
    reputationBonus: 6,
    tier: 'gold',
  },
  {
    id: 'through_master',
    title: '跨线贯通大师',
    description: '启用跨线贯通运营且跨线直通日客流达到 5,000 人次以上',
    reputationBonus: 4,
    tier: 'gold',
  },
  {
    id: 'clean_30_days',
    title: '30 天无严重超载',
    description: '全网连续 30 个模拟日保持所有站台不出现严重过载',
    reputationBonus: 6,
    tier: 'platinum',
  },
  {
    id: 'grade_s',
    title: 'S 级地铁局长',
    description: '在四维运营评等（覆盖/准点/财务/换乘）中获得最高 S 级',
    reputationBonus: 5,
    tier: 'platinum',
  },
  {
    id: 'tod_core',
    title: 'TOD 繁荣极核',
    description: '培育出首座 Lv.5 城市超级极核车站',
    reputationBonus: 4,
    tier: 'gold',
  },
  {
    id: 'network_100km',
    title: '百公里都市线网',
    description: '全网正式通车运营里程累计达到 100 公里',
    reputationBonus: 4,
    tier: 'silver',
  },
];

export const ACHIEVEMENT_MAP: Record<AchievementId, AchievementSpec> =
  ACHIEVEMENT_SPECS.reduce(
    (acc, spec) => {
      acc[spec.id] = spec;
      return acc;
    },
    {} as Record<AchievementId, AchievementSpec>
  );

export function evaluateNewAchievements(args: {
  lines: MetroLine[];
  stations: Record<string, MetroStation>;
  odEvaluation: NetworkOdEvaluation;
  dailyFinance: DailyFinanceReport;
  gradeReport: OperationGradeReport;
  noOverloadStreakDays: number;
  unlockedIds: Set<AchievementId>;
}): AchievementSpec[] {
  const {
    lines,
    stations,
    odEvaluation,
    dailyFinance,
    gradeReport,
    noOverloadStreakDays,
    unlockedIds,
  } = args;

  const newly: AchievementSpec[] = [];

  const check = (id: AchievementId, condition: boolean) => {
    if (!unlockedIds.has(id) && condition) {
      newly.push(ACHIEVEMENT_MAP[id]);
    }
  };

  const hasOperationalLoop = lines.some((line) =>
    getLineSections(line).some((sec) => {
      if (!isSectionLoop(sec) || sec.length < 4) return false;
      for (let i = 0; i < sec.length - 1; i += 1) {
        const meta = resolveLineSegmentMeta(line.segmentMeta, sec[i], sec[i + 1]);
        if (!isSegmentEffectivelyOperational(line, meta, sec[i], sec[i + 1])) return false;
      }
      return true;
    })
  );

  const hasThroughMaster =
    Object.values(stations).some(
      (st) => (st.throughServicePairs?.length ?? 0) > 0
    ) && odEvaluation.throughServiceTrips >= 5000;

  const hasTodLv5 = Object.values(stations).some(
    (st) => getStationTodState(st).level >= 5
  );

  check('first_loop', hasOperationalLoop);
  check('ridership_500k', odEvaluation.totalDailyRidership >= 500_000);
  check('ridership_1m', odEvaluation.totalDailyRidership >= 1_000_000);
  check('through_master', hasThroughMaster);
  check('clean_30_days', noOverloadStreakDays >= 30);
  check('grade_s', gradeReport.grade === 'S');
  check('tod_core', hasTodLv5);
  check('network_100km', dailyFinance.totalTrackKm >= 100);

  return newly;
}

export function stepSegmentWearMap(
  prevWear: Record<string, number>,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  deltaDays: number
): Record<string, number> {
  if (deltaDays <= 0) return prevWear;
  const next: Record<string, number> = {};
  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    for (const run of opRuns) {
      for (let i = 0; i < run.length - 1; i += 1) {
        const a = run[i];
        const b = run[i + 1];
        const uKey = undirectedSegmentKey(line.id, a, b);
        const segFlow = odEvaluation.segments[uKey];
        const load = segFlow?.loadFactor ?? 0.3;
        const hw = Math.max(1.5, resolveLineHeadwayForPeriod(line, '平峰'));
        const freqFactor = 6 / hw;
        const stA = stations[a];
        const stB = stations[b];
        const meta = resolveLineSegmentMeta(line.segmentMeta, a, b);
        const curveInfo =
          stA && stB
            ? analyzeSegmentCurveGeometry(
                stA.position,
                stB.position,
                meta.waypoints,
                meta.designSpeedKmh ?? 80
              )
            : null;
        const sharpBendWear = curveInfo?.hasSharpBend
          ? 6.5 + curveInfo.sharpBendSurchargeRate * 22
          : 0;
        const wearRatePerDay = 9.5 + load * 11 + freqFactor * 2.5 + sharpBendWear;
        const cur = prevWear[uKey] ?? 0;
        next[uKey] = Number(
          Math.min(100, cur + wearRatePerDay * deltaDays).toFixed(1)
        );
      }
    }
  }
  return next;
}

export function pickRandomSegmentFault(
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation,
  segmentWear: Record<string, number>,
  currentTotalMinute: number,
  activeFaults: SegmentFault[]
): SegmentFault | null {
  const activeKeys = new Set(
    activeFaults.map((f) => undirectedSegmentKey(f.lineId, f.fromId, f.toId))
  );

  interface Candidate {
    line: MetroLine;
    fromId: string;
    toId: string;
    uKey: string;
    score: number;
    wear: number;
  }

  const candidates: Candidate[] = [];
  for (const line of lines) {
    const opRuns = getLineOperationalRuns(line, stations);
    for (const run of opRuns) {
      for (let i = 0; i < run.length - 1; i += 1) {
        const fromId = run[i];
        const toId = run[i + 1];
        if (!stations[fromId] || !stations[toId]) continue;
        const uKey = undirectedSegmentKey(line.id, fromId, toId);
        if (activeKeys.has(uKey)) continue;
        const wear = segmentWear[uKey] ?? 18;
        const load = odEvaluation.segments[uKey]?.loadFactor ?? 0.35;
        const score = wear * 1.15 + load * 35 + Math.random() * 14;
        candidates.push({ line, fromId, toId, uKey, score, wear });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  const pool = candidates.slice(0, Math.min(4, candidates.length));
  const chosen = pool[Math.floor(Math.random() * pool.length)];

  const stA = stations[chosen.fromId];
  const stB = stations[chosen.toId];
  const segmentLabel = `${stA.name} — ${stB.name}`;
  const bothHavePsd = Boolean(
    stA.hasPlatformScreenDoors && stB.hasPlatformScreenDoors
  );
  const roll = Math.random();
  const type: SegmentFaultType = !bothHavePsd && roll < 0.28
    ? 'track-intrusion'
    : roll < 0.68
    ? 'signal-degrade'
    : 'single-track-block';
  const duration =
    type === 'signal-degrade'
      ? 150 + Math.floor(Math.random() * 45)
      : type === 'track-intrusion'
      ? 110 + Math.floor(Math.random() * 35)
      : 165 + Math.floor(Math.random() * 55);
  const repairCostYi =
    type === 'signal-degrade'
      ? Number((0.18 + Math.min(0.16, chosen.wear * 0.0018)).toFixed(2))
      : type === 'track-intrusion'
      ? 0.16
      : Number((0.28 + Math.min(0.22, chosen.wear * 0.0022)).toFixed(2));

  return {
    id: `flt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    lineId: chosen.line.id,
    lineName: chosen.line.name,
    lineColor: chosen.line.color,
    fromId: chosen.fromId,
    toId: chosen.toId,
    segmentLabel,
    type,
    title:
      type === 'signal-degrade'
        ? '信号降级限速'
        : type === 'track-intrusion'
        ? '轨行区异物侵入急停'
        : '临时单向中断',
    description:
      type === 'signal-degrade'
        ? `${chosen.line.name}「${segmentLabel}」信号联锁告警，列车限速 45 km/h`
        : type === 'track-intrusion'
        ? `${chosen.line.name}「${segmentLabel}」站台未设屏蔽门，发生异物侵入触发紧急限速（35 km/h）`
        : `${chosen.line.name}「${segmentLabel}」设备故障单线行车，区间运力骤降 55%`,
    startedTotalMinute: currentTotalMinute,
    autoResolveTotalMinute: currentTotalMinute + duration,
    repairCostYi,
    speedCapKmh:
      type === 'signal-degrade' ? 45 : type === 'track-intrusion' ? 35 : 50,
    capacityFactor:
      type === 'single-track-block'
        ? 0.45
        : type === 'track-intrusion'
        ? 0.55
        : 1,
  };
}

export function findShortTurnBypassForFault(
  fault: SegmentFault,
  lines: MetroLine[],
  stations: Record<string, MetroStation>,
  odEvaluation: NetworkOdEvaluation
): {
  lineId: string;
  startStationId: string;
  endStationId: string;
  label: string;
} | null {
  const line = lines.find((l) => l.id === fault.lineId);
  if (!line) return null;
  const opRuns = getLineOperationalRuns(line, stations);
  for (const run of opRuns) {
    if (isSectionLoop(run) || run.length < 4) continue;
    for (let i = 0; i < run.length - 1; i += 1) {
      const match =
        (run[i] === fault.fromId && run[i + 1] === fault.toId) ||
        (run[i] === fault.toId && run[i + 1] === fault.fromId);
      if (!match) continue;

      const leftSpan = run.slice(0, i + 1);
      const rightSpan = run.slice(i + 1);
      const scoreSpan = (ids: string[]) =>
        ids.length < 2
          ? -1
          : ids.reduce(
              (sum, sid) => sum + (odEvaluation.stations[sid]?.dailyBoardings ?? 100),
              0
            ) +
            ids.length * 400;

      const leftScore = leftSpan.length >= 2 ? scoreSpan(leftSpan) : -1;
      const rightScore = rightSpan.length >= 2 ? scoreSpan(rightSpan) : -1;

      const chosenSpan =
        leftScore >= rightScore && leftSpan.length >= 2
          ? leftSpan
          : rightSpan.length >= 2
          ? rightSpan
          : null;

      if (!chosenSpan || chosenSpan.length >= run.length) return null;
      const startId = chosenSpan[0];
      const endId = chosenSpan[chosenSpan.length - 1];
      if (!startId || !endId || startId === endId) return null;
      return {
        lineId: line.id,
        startStationId: startId,
        endStationId: endId,
        label: `${stations[startId]?.name ?? startId} — ${
          stations[endId]?.name ?? endId
        }`,
      };
    }
  }
  return null;
}

export function findParallelLineForFault(
  fault: SegmentFault,
  lines: MetroLine[],
  stations: Record<string, MetroStation>
): {
  lineId: string;
  lineName: string;
  currentPeakHeadway: number;
  targetPeakHeadway: number;
} | null {
  const stA = stations[fault.fromId];
  const stB = stations[fault.toId];
  if (!stA || !stB) return null;

  let best: {
    line: MetroLine;
    distMeters: number;
    currentPeakHeadway: number;
  } | null = null;

  for (const line of lines) {
    if (line.id === fault.lineId) continue;
    const opRuns = getLineOperationalRuns(line, stations);
    if (opRuns.length === 0) continue;
    const hw = resolveLineHeadwayForPeriod(line, '早高峰');
    if (hw <= 2.2) continue;

    let minDist = Infinity;
    for (const run of opRuns) {
      for (const sid of run) {
        const st = stations[sid];
        if (!st) continue;
        const dA = haversineDistanceMeters(st.position, stA.position);
        const dB = haversineDistanceMeters(st.position, stB.position);
        minDist = Math.min(minDist, dA, dB);
      }
    }
    if (minDist <= 3200 && (!best || minDist < best.distMeters)) {
      best = { line, distMeters: minDist, currentPeakHeadway: hw };
    }
  }

  if (!best) return null;
  const targetPeakHeadway = Math.max(
    2,
    Number((best.currentPeakHeadway - 1.5).toFixed(1))
  );
  return {
    lineId: best.line.id,
    lineName: best.line.name,
    currentPeakHeadway: best.currentPeakHeadway,
    targetPeakHeadway,
  };
}

export function generateAnnualShareText(summary: AnnualOperationSummary): string {
  const badgesText =
    summary.unlockedBadgeIds.length > 0
      ? summary.unlockedBadgeIds
          .map((id) => ACHIEVEMENT_MAP[id]?.title ?? id)
          .join(' / ')
      : '暂未解锁徽章';
  return [
    `【MetroForge 第 ${summary.yearNumber} 年度地铁运营战报 · ${summary.cityLabel}】`,
    `综合评等：${summary.grade} 级（${summary.overallScore} 分）`,
    `通车总里程：${summary.totalTrackKm.toFixed(1)} km`,
    `年度累计客流：${Math.round(summary.annualRidership).toLocaleString('zh-CN')} 人次（日均 ${Math.round(summary.avgDailyRidership).toLocaleString('zh-CN')}）`,
    `最繁忙车站：${summary.busiestStationName}（日均进出 ${Math.round(summary.busiestStationDailyPax).toLocaleString('zh-CN')} 人次）`,
    `最繁忙断面：${summary.busiestSectionLabel}（${Math.round(summary.busiestSectionFlow).toLocaleString('zh-CN')} 人次/日）`,
    `年度净盈亏：${summary.annualNetWan >= 0 ? '+' : ''}${(summary.annualNetWan / 10000).toFixed(2)} 亿元`,
    `已获徽章（${summary.unlockedBadgeIds.length}/${ACHIEVEMENT_SPECS.length}）：${badgesText}`,
  ].join('\n');
}

export function exportAnnualReportPng(summary: AnnualOperationSummary): string {
  const width = 1200;
  const height = 760;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'annual-report.png';

  // 清爽极简工程蓝图白底
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  // 细网格纹理
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  for (let x = 40; x < width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 40; y < height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // 主卡片框
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(48, 44, width - 96, height - 88, 16);
  ctx.fill();
  ctx.stroke();

  // 顶部标题条
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `MetroForge · ${summary.cityLabel} 第 ${summary.yearNumber} 年度运营报告`,
    84,
    110
  );

  ctx.fillStyle = '#64748b';
  ctx.font = '18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `统计周期：${summary.daysCovered} 个模拟运营日 · 城市轨道交通规划与客流仿真`,
    84,
    144
  );

  // 右上角评等章
  const gradeColor =
    summary.grade === 'S'
      ? '#059669'
      : summary.grade === 'A'
      ? '#0284c7'
      : summary.grade === 'B'
      ? '#d97706'
      : '#e11d48';
  ctx.fillStyle = gradeColor;
  ctx.beginPath();
  ctx.roundRect(width - 230, 74, 146, 84, 12);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${summary.grade} 级`, width - 204, 124);
  ctx.font = '16px system-ui, -apple-system, sans-serif';
  ctx.fillText(`综合 ${summary.overallScore} 分`, width - 196, 148);

  // 4 格核心 KPI
  const cards = [
    {
      label: '年度累计客流',
      value: `${Math.round(summary.annualRidership).toLocaleString('zh-CN')} 人次`,
      sub: `日均 ${Math.round(summary.avgDailyRidership).toLocaleString('zh-CN')} 人次`,
    },
    {
      label: '正式通车里程',
      value: `${summary.totalTrackKm.toFixed(1)} km`,
      sub: '全网运营正线合计',
    },
    {
      label: '年度运营净盈亏',
      value: `${summary.annualNetWan >= 0 ? '+' : ''}${(
        summary.annualNetWan / 10000
      ).toFixed(2)} 亿元`,
      sub: `票务收入 ${(summary.annualRevenueWan / 10000).toFixed(2)} 亿`,
    },
    {
      label: '已解锁荣誉徽章',
      value: `${summary.unlockedBadgeIds.length} / ${ACHIEVEMENT_SPECS.length}`,
      sub: '城市声望荣誉体系',
    },
  ];

  cards.forEach((card, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 84 + col * 528;
    const y = 186 + row * 126;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, 504, 106, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '16px system-ui, -apple-system, sans-serif';
    ctx.fillText(card.label, x + 22, y + 32);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(card.value, x + 22, y + 68);

    ctx.fillStyle = '#475569';
    ctx.font = '14px system-ui, -apple-system, sans-serif';
    ctx.fillText(card.sub, x + 22, y + 92);
  });

  // 最繁忙车站与区间
  ctx.fillStyle = '#f0f9ff';
  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(84, 452, 1032, 92, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#0369a1';
  ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `年度最繁忙车站：${summary.busiestStationName}（日均 ${Math.round(
      summary.busiestStationDailyPax
    ).toLocaleString('zh-CN')} 人次）`,
    108,
    490
  );
  ctx.fillStyle = '#0f172a';
  ctx.font = '17px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `最繁忙断面区间：${summary.busiestSectionLabel}（${Math.round(
      summary.busiestSectionFlow
    ).toLocaleString('zh-CN')} 人次/日）`,
    108,
    522
  );

  // 已解锁徽章列出
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('本年度达成徽章成就：', 84, 586);

  const badgeLabels =
    summary.unlockedBadgeIds.length > 0
      ? summary.unlockedBadgeIds
          .map((id) => `✓ ${ACHIEVEMENT_MAP[id]?.title ?? id}`)
          .join('    ')
      : '尚无已解锁徽章，继续拓展高客流线网吧！';
  ctx.fillStyle = '#0f172a';
  ctx.font = '17px system-ui, -apple-system, sans-serif';
  ctx.fillText(badgeLabels, 84, 620);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  ctx.fillText('Generated by MetroForge Metro Network Simulator', 84, 678);

  const fileName = `MetroForge-${summary.cityLabel}-第${summary.yearNumber}年度运营报告.png`;
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  return fileName;
}
