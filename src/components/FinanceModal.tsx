import React, { useEffect } from 'react';
import { Coins, Receipt, TrendingDown, TrendingUp, X } from 'lucide-react';
import type { ConstructionExpenseEntry, EconomyMode } from '../types/metro';
import type { DailyFinanceReport } from '../utils/economicsEngine';

interface FinanceModalProps {
  open: boolean;
  onClose: () => void;
  economyMode: EconomyMode;
  onChangeEconomyMode: (mode: EconomyMode) => void;
  fundsYi: number;
  dailyFinance: DailyFinanceReport;
  constructionLedger: ConstructionExpenseEntry[];
}

const CATEGORY_LABEL: Record<ConstructionExpenseEntry['category'], string> = {
  station: '建站',
  segment: '区间',
  upgrade: '改造',
  depot: '车辆段',
  substation: '变电所',
};

export const FinanceModal: React.FC<FinanceModalProps> = ({
  open,
  onClose,
  economyMode,
  onChangeEconomyMode,
  fundsYi,
  dailyFinance,
  constructionLedger,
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

  const isPositiveNet = dailyFinance.dailyNetWan >= 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="财务与运营收支明细"
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-900 shadow-2xl backdrop-blur-md">
        {/* 头部 */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Receipt className="h-4 w-4 text-sky-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              财务与运营收支明细
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => onChangeEconomyMode('business')}
                className={`h-7 rounded px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  economyMode === 'business'
                    ? 'bg-sky-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                经营模式
              </button>
              <button
                type="button"
                onClick={() => onChangeEconomyMode('planner')}
                className={`h-7 rounded px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  economyMode === 'planner'
                    ? 'bg-emerald-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                规划师模式
              </button>
              <button
                type="button"
                onClick={() => onChangeEconomyMode('sandbox')}
                className={`h-7 rounded px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  economyMode === 'sandbox'
                    ? 'bg-amber-500 text-white font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                沙盒模式
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭财务明细"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 核心指标概览 */}
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4 sm:grid-cols-3">
          <div className="rounded-md border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Coins className="h-3.5 w-3.5 text-amber-600" />
              <span>当前可用资金</span>
            </div>
            <div className="font-mono-tabular mt-1 text-base font-semibold text-slate-900">
              {economyMode === 'planner' ? (
                <span className="text-emerald-700">无限（规划师）</span>
              ) : economyMode === 'sandbox' ? (
                <span className="text-amber-700">无限（沙盒）</span>
              ) : (
                `¥ ${Math.abs(fundsYi) >= 1000 ? fundsYi.toFixed(2) : fundsYi.toFixed(4)} 亿元`
              )}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              {isPositiveNet ? (
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5 text-rose-600" />
              )}
              <span>日运营净收支（已加速 ×60）</span>
            </div>
            <div
              className={`font-mono-tabular mt-1 text-base font-semibold ${
                isPositiveNet ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              {isPositiveNet ? '+' : ''}
              {dailyFinance.dailyNetWan.toFixed(2)} 万元/日
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">
              日均完成 OD 客流 · 均价
            </div>
            <div className="font-mono-tabular mt-1 text-base font-semibold text-sky-700">
              {Math.round(dailyFinance.dailyRidership).toLocaleString('zh-CN')}
              <span className="ml-1.5 text-xs font-normal text-slate-600">
                人次 ·{' '}
                {dailyFinance.avgFareYuan > 0
                  ? `¥${dailyFinance.avgFareYuan}`
                  : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* 双栏明细 */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto px-5 py-4 md:grid-cols-2">
          {/* 左：每日运营收支 */}
          <section className="flex flex-col rounded-md border border-slate-200 bg-slate-50/75 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                每日运营收支预算
              </h3>
              <span className="text-[11px] text-slate-500">单位：万元 / 日</span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">票务收入</div>
                  <div className="text-[11px] text-slate-500">
                    阶梯票价 ¥3–¥7 · 均距 {dailyFinance.avgTripKm.toFixed(1)} km
                  </div>
                </div>
                <span className="font-mono-tabular font-semibold text-emerald-700 shrink-0">
                  +{dailyFinance.dailyTicketRevenueWan.toFixed(2)}
                </span>
              </div>

              <div className="border-t border-slate-200 pt-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">线路轨道维护费</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    地下 {dailyFinance.undergroundKm.toFixed(1)} · 高架{' '}
                    {dailyFinance.elevatedKm.toFixed(1)} · 地面{' '}
                    {dailyFinance.atGradeKm.toFixed(1)} km
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyTrackMaintWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">车站日常运营费</div>
                  <div className="text-[11px] text-slate-500">
                    依站体敷设与站台规模计费
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyStationOpWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">列车出车与牵引能耗</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    全网配车共 {dailyFinance.totalActiveTrains} 列
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyTrainOpWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">车辆段/停车场整备维护费</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    已建段场共 {dailyFinance.totalDepotCount} 座
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyDepotOpWan.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="mt-auto border-t border-slate-200 pt-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">日运营净额</span>
              <span
                className={`font-mono-tabular font-semibold ${
                  isPositiveNet ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {isPositiveNet ? '+' : ''}
                {dailyFinance.dailyNetWan.toFixed(2)} 万元/日
              </span>
            </div>
          </section>

          {/* 右：近期建设支出 */}
          <section className="flex flex-col rounded-md border border-slate-200 bg-slate-50/75 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                近期建设工程支出
              </h3>
              <span className="text-[11px] text-slate-500">单位：亿元</span>
            </div>

            {constructionLedger.length === 0 ? (
              <div className="flex flex-1 min-h-[140px] items-center justify-center rounded border border-dashed border-slate-300 bg-white/70 px-3 text-center text-xs text-slate-500">
                暂无近期新增建设记录
                <br />
                使用「建造站点」工具建站或改建线路后将在此入账
              </div>
            ) : (
              <div className="max-h-[220px] space-y-2 overflow-y-auto pr-1">
                {constructionLedger.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2.5 rounded border border-slate-200 bg-white px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 shrink-0">
                        {CATEGORY_LABEL[entry.category]}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-slate-800">
                          {entry.label}
                        </div>
                        <div className="font-mono-tabular text-[10px] text-slate-500">
                          模拟时间 {entry.simTimeHHMM}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono-tabular font-semibold text-amber-700 shrink-0">
                      -{entry.amountYi.toFixed(2)} 亿
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* 底部说明 */}
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-[11px] text-slate-600">
          {economyMode === 'business'
            ? '经营模式已启用：穿江盾构隧道（+120%）、跨河桥梁（+65%）与急弯限速段将触发工程加成，车辆段夜间整备计入日支出。'
            : economyMode === 'planner'
            ? '城市规划师模式：建设资金不设限制，完整保留真实 OD 客流、财务收支核算与城市委托任务挑战。'
            : '纯净沙盒模式：建设资金不设限制且关闭运营扣分惩罚，仍实时统计工程造价与每日客流收益参考。'}
        </div>
      </div>
    </div>
  );
};
