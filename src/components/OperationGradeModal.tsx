import React, { useEffect } from 'react';
import { Award, GitMerge, MapPin, ShieldCheck, X } from 'lucide-react';
import type {
  MetroLine,
  MetroStation,
  OperationGradeReport,
  OperationGradeTier,
} from '../types/metro';
import type { DailyFinanceReport } from '../utils/economicsEngine';
import { getStationTransferType, TRANSFER_TYPE_SPECS } from '../utils/lineStandards';
import type { NetworkOdEvaluation } from '../utils/odFlowEngine';

interface OperationGradeModalProps {
  open: boolean;
  onClose: () => void;
  cityLabel: string;
  gradeReport: OperationGradeReport;
  cityReputation: number;
  operationScore: number;
  odEvaluation: NetworkOdEvaluation;
  dailyFinance: DailyFinanceReport;
  stations: Record<string, MetroStation>;
  lines: MetroLine[];
  completedMissionsCount: number;
  totalBonusEarnedYi: number;
  onFocusStation: (stationId: string) => void;
}

const GRADE_STYLE: Record<
  OperationGradeTier,
  { box: string; text: string; label: string }
> = {
  S: {
    box: 'border-emerald-300 bg-emerald-50',
    text: 'text-emerald-700',
    label: '卓越枢纽都市',
  },
  A: {
    box: 'border-sky-300 bg-sky-50',
    text: 'text-sky-700',
    label: '高效骨干线网',
  },
  B: {
    box: 'border-amber-300 bg-amber-50',
    text: 'text-amber-700',
    label: '稳步成网运营',
  },
  C: {
    box: 'border-rose-300 bg-rose-50',
    text: 'text-rose-700',
    label: '初期起步阶段',
  },
};

export const OperationGradeModal: React.FC<OperationGradeModalProps> = ({
  open,
  onClose,
  cityLabel,
  gradeReport,
  cityReputation,
  operationScore,
  odEvaluation,
  dailyFinance,
  stations,
  lines,
  completedMissionsCount,
  totalBonusEarnedYi,
  onFocusStation,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, open]);

  if (!open) return null;

  const lineById = new Map(lines.map((l) => [l.id, l]));
  const throughStations = Object.values(stations).filter(
    (s) => (s.throughServicePairs?.length ?? 0) > 0
  );
  const crossPlatformStations = Object.values(stations).filter(
    (s) => getStationTransferType(s) === 'cross-platform'
  );
  const tone = GRADE_STYLE[gradeReport.grade];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="城市轨交营运评等看板"
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-900 shadow-2xl backdrop-blur-md">
        {/* 头部 */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="h-4 w-4 text-sky-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              城市轨交营运评等看板 · {cityLabel}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭营运评等看板"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* 综合评等概览 */}
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-center">
            <div
              className={`flex h-20 w-24 shrink-0 flex-col items-center justify-center rounded-md border ${tone.box}`}
            >
              <span className={`text-3xl font-bold leading-none ${tone.text}`}>
                {gradeReport.grade}
              </span>
              <span className="font-mono-tabular mt-1 text-[11px] font-semibold text-slate-700">
                {gradeReport.overallScore} / 100
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {tone.label}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-xs text-slate-600">
                  综合运营评分{' '}
                  <strong className="font-mono-tabular text-slate-900">
                    {operationScore}
                  </strong>
                  /100
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                {gradeReport.summary}
              </p>

              <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">城市声望</div>
                  <div className="font-mono-tabular font-semibold text-sky-700">
                    {cityReputation} / 100
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">平均通勤耗时</div>
                  <div className="font-mono-tabular font-semibold text-slate-900">
                    {odEvaluation.avgCommuteMinutes > 0
                      ? `${odEvaluation.avgCommuteMinutes.toFixed(1)} 分钟`
                      : '—'}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">跨线贯通客流</div>
                  <div className="font-mono-tabular font-semibold text-emerald-700">
                    {odEvaluation.throughServiceTrips.toLocaleString('zh-CN')} 人次
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 四维加权评估明细 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <h3 className="font-semibold text-slate-900">四维核心指标评估（各占 25%）</h3>
              <span className="font-mono-tabular text-[11px] text-slate-500">
                S ≥86 · A ≥72 · B ≥56 · C &lt;56
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {gradeReport.dimensions.map((dim) => {
                const barTone =
                  dim.score >= 85
                    ? 'bg-emerald-600'
                    : dim.score >= 68
                    ? 'bg-sky-600'
                    : dim.score >= 52
                    ? 'bg-amber-500'
                    : 'bg-rose-500';
                const textTone =
                  dim.score >= 85
                    ? 'text-emerald-700'
                    : dim.score >= 68
                    ? 'text-sky-700'
                    : dim.score >= 52
                    ? 'text-amber-700'
                    : 'text-rose-600';

                return (
                  <div
                    key={dim.id}
                    className="rounded-md border border-slate-200 bg-white p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        {dim.label}
                      </span>
                      <span className={`font-mono-tabular font-semibold ${textTone}`}>
                        {dim.score} 分
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full transition-all duration-200 ${barTone}`}
                        style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }}
                      />
                    </div>
                    <div className="text-[11px] font-medium text-slate-700">
                      {dim.detail}
                    </div>
                    <div className="text-[11px] leading-snug text-slate-500">
                      {dim.tip}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 跨线贯通与换乘枢纽清单 */}
          <section className="rounded-md border border-slate-200 bg-slate-50/75 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <GitMerge className="h-3.5 w-3.5 text-sky-600" />
                <span>跨线贯通枢纽与换乘组织</span>
              </div>
              <span className="font-mono-tabular text-[11px] text-slate-500">
                换乘站 {odEvaluation.transferStationCount} 座 · 同台换乘{' '}
                {crossPlatformStations.length} 座
              </span>
            </div>

            {throughStations.length === 0 ? (
              <p className="text-[11px] leading-relaxed text-slate-500">
                当前尚未开启跨线贯通运营。点击任意双线交汇换乘站，可在右侧属性栏开启「跨线贯通运营」或改建「{TRANSFER_TYPE_SPECS['cross-platform'].label}」，大幅压缩换乘等待时间。
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {throughStations.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      onFocusStation(st.id);
                      onClose();
                    }}
                    className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-2 text-left text-xs transition-colors hover:border-sky-300 hover:bg-sky-50/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-slate-900">
                        <MapPin className="h-3 w-3 text-sky-600 shrink-0" />
                        <span className="truncate">{st.name}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                        {(st.throughServicePairs ?? [])
                          .map((p) => {
                            const a = lineById.get(p.lineAId)?.name ?? p.lineAId;
                            const b = lineById.get(p.lineBId)?.name ?? p.lineBId;
                            return `${a} ⇄ ${b}`;
                          })
                          .join(' · ')}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-[10px] font-medium text-sky-700 whitespace-nowrap shrink-0">
                      {TRANSFER_TYPE_SPECS[getStationTransferType(st)].label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* 底部累计战绩 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <span>
              累计达成城市委托{' '}
              <strong className="font-mono-tabular text-slate-900">
                {completedMissionsCount}
              </strong>{' '}
              项 · 累计获批补贴{' '}
              <strong className="font-mono-tabular text-amber-700">
                ¥{totalBonusEarnedYi.toFixed(2)} 亿
              </strong>
            </span>
          </div>
          <span className="font-mono-tabular text-slate-500">
            日均净收益 {dailyFinance.dailyNetWan >= 0 ? '+' : ''}
            {dailyFinance.dailyNetWan.toFixed(1)} 万元
          </span>
        </div>
      </div>
    </div>
  );
};
