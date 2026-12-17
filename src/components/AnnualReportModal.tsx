import React, { useEffect, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Download,
  FileBarChart2,
  MapPin,
  TrendingUp,
  X,
} from 'lucide-react';
import type { AnnualOperationSummary, OperationGradeTier } from '../types/metro';
import {
  ACHIEVEMENT_MAP,
  ACHIEVEMENT_SPECS,
  exportAnnualReportPng,
  generateAnnualShareText,
} from '../utils/achievementsAndReports';

interface AnnualReportModalProps {
  open: boolean;
  onClose: () => void;
  pendingReport: AnnualOperationSummary | null;
  currentYearSummary: AnnualOperationSummary;
  completedReports: AnnualOperationSummary[];
}

const GRADE_ACCENT: Record<
  OperationGradeTier,
  { box: string; text: string; caption: string }
> = {
  S: {
    box: 'border-emerald-300 bg-emerald-50',
    text: 'text-emerald-700',
    caption: '都市轨交典范线网',
  },
  A: {
    box: 'border-sky-300 bg-sky-50',
    text: 'text-sky-700',
    caption: '高效骨架稳定运营',
  },
  B: {
    box: 'border-amber-300 bg-amber-50',
    text: 'text-amber-700',
    caption: '稳步成网持续扩容',
  },
  C: {
    box: 'border-rose-300 bg-rose-50',
    text: 'text-rose-700',
    caption: '初期培育夯实客流',
  },
};

export const AnnualReportModal: React.FC<AnnualReportModalProps> = ({
  open,
  onClose,
  pendingReport,
  currentYearSummary,
  completedReports,
}) => {
  const [selectedYearKey, setSelectedYearKey] = useState<string>('active');
  const [copiedText, setCopiedText] = useState(false);
  const [exportedFile, setExportedFile] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCopiedText(false);
    setExportedFile(null);
    if (pendingReport) {
      setSelectedYearKey(`year-${pendingReport.yearNumber}`);
    } else {
      setSelectedYearKey('active');
    }
  }, [open, pendingReport]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, open]);

  if (!open) return null;

  const activeSummary: AnnualOperationSummary =
    selectedYearKey === 'active'
      ? pendingReport ?? currentYearSummary
      : completedReports.find(
          (r) => `year-${r.yearNumber}` === selectedYearKey
        ) ??
        pendingReport ??
        currentYearSummary;

  const tone = GRADE_ACCENT[activeSummary.grade];

  const handleCopyText = async () => {
    const text = generateAnnualShareText(activeSummary);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 2500);
    } catch {
      // 忽略剪贴板受限环境
    }
  };

  const handleDownloadPng = () => {
    const file = exportAnnualReportPng(activeSummary);
    setExportedFile(file);
    window.setTimeout(() => setExportedFile(null), 3500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="年度地铁运营总结报告"
      className="fixed inset-0 z-[1010] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-900 shadow-2xl backdrop-blur-md">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileBarChart2 className="h-4 w-4 text-sky-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              第 {activeSummary.yearNumber} 年度地铁运营总结报告 ·{' '}
              {activeSummary.cityLabel}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭年度运营报告"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {completedReports.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedYearKey('active')}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedYearKey === 'active'
                    ? 'border-sky-300 bg-sky-50 text-sky-700 font-semibold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                本年度实时（第 {currentYearSummary.yearNumber} 年）
              </button>
              {completedReports.map((rep) => {
                const key = `year-${rep.yearNumber}`;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedYearKey(key)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedYearKey === key
                        ? 'border-sky-300 bg-sky-50 text-sky-700 font-semibold'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    第 {rep.yearNumber} 年度（已归档）
                  </button>
                );
              })}
            </div>
          )}

          {/* 年度评等横幅 */}
          <div
            className={`flex items-center justify-between gap-4 rounded-lg border px-4 py-3 ${tone.box}`}
          >
            <div>
              <div className="text-[11px] font-medium text-slate-600">
                统计周期 ·{' '}
                <span className="font-mono-tabular font-semibold">
                  {activeSummary.daysCovered}
                </span>{' '}
                个模拟运营日
                {!activeSummary.isCompletedYear && '（年度实时累计）'}
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900">
                {tone.caption}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div
                className={`font-mono-tabular text-2xl font-bold leading-none ${tone.text}`}
              >
                {activeSummary.grade} 级
              </div>
              <div className="mt-1 font-mono-tabular text-[11px] font-semibold text-slate-600">
                综合 {activeSummary.overallScore} 分
              </div>
            </div>
          </div>

          {/* 四格 KPI */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">年度累计客运量</div>
              <div className="mt-0.5 font-mono-tabular text-base font-bold text-slate-900">
                {Math.round(activeSummary.annualRidership).toLocaleString(
                  'zh-CN'
                )}{' '}
                人次
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                日均{' '}
                {Math.round(activeSummary.avgDailyRidership).toLocaleString(
                  'zh-CN'
                )}{' '}
                人次
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">正式通车总里程</div>
              <div className="mt-0.5 font-mono-tabular text-base font-bold text-slate-900">
                {activeSummary.totalTrackKm.toFixed(1)} km
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                含地下与高架运营正线
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">年度运营净盈亏</div>
              <div
                className={`mt-0.5 font-mono-tabular text-base font-bold ${
                  activeSummary.annualNetWan >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                {activeSummary.annualNetWan >= 0 ? '+' : ''}
                {(activeSummary.annualNetWan / 10000).toFixed(2)} 亿元
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                票务收入 {(activeSummary.annualRevenueWan / 10000).toFixed(2)} 亿
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">已获荣誉徽章</div>
              <div className="mt-0.5 font-mono-tabular text-base font-bold text-amber-700">
                {activeSummary.unlockedBadgeIds.length} /{' '}
                {ACHIEVEMENT_SPECS.length}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                都市轨道荣誉收藏
              </div>
            </div>
          </div>

          {/* 客流极核Spotlight */}
          <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-4 py-3 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-800">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>
                年度最繁忙车站：{activeSummary.busiestStationName}
                <span className="ml-2 font-mono-tabular text-sky-700">
                  （日均进出{' '}
                  {Math.round(
                    activeSummary.busiestStationDailyPax
                  ).toLocaleString('zh-CN')}{' '}
                  人次）
                </span>
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-700">
              <TrendingUp className="h-3.5 w-3.5 text-sky-600 shrink-0" />
              <span>
                最繁忙断面区间：{activeSummary.busiestSectionLabel}
                <span className="ml-2 font-mono-tabular text-slate-600">
                  （
                  {Math.round(activeSummary.busiestSectionFlow).toLocaleString(
                    'zh-CN'
                  )}{' '}
                  人次/日）
                </span>
              </span>
            </div>
          </div>

          {/* 已解锁徽章 */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700">
              本年度达成荣誉徽章
            </div>
            {activeSummary.unlockedBadgeIds.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {activeSummary.unlockedBadgeIds.map((id) => {
                  const spec = ACHIEVEMENT_MAP[id];
                  if (!spec) return null;
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
                    >
                      <Award className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      {spec.title}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                暂未解锁荣誉徽章，尝试闭合环线或冲刺 50 万日客流吧。
              </p>
            )}
          </div>
        </div>

        {/* 底部战绩分享与导出 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/90 px-5 py-3">
          <div className="text-[11px] text-slate-500">
            {exportedFile ? (
              <span className="font-medium text-emerald-700">
                已保存战绩图卡：{exportedFile}
              </span>
            ) : (
              <span>可导出高画质 PNG 战绩图卡或复制文本分享</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedText ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">已复制战绩</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制战绩文字</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>生成战绩图卡 (PNG)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
