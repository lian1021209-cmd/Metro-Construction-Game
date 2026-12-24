import React, { useEffect, useState } from 'react';
import { AlertTriangle, Coins, Lock, Receipt, TrendingDown, TrendingUp, X } from 'lucide-react';
import type { ConstructionExpenseEntry, EconomyMode } from '../types/metro';
import {
  canSwitchEconomyMode,
  type DailyFinanceReport,
} from '../utils/economicsEngine';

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
  const [confirmSandbox, setConfirmSandbox] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmSandbox(false);
      return;
    }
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

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 rounded-md border border-slate-200/70 bg-slate-100 p-0.5">
              {(
                [
                  { id: 'extreme', label: '极限' },
                  { id: 'business', label: '经营' },
                  { id: 'planner', label: '规划师' },
                  { id: 'sandbox', label: '沙盒' },
                ] as const
              ).map((m) => {
                const isCurrent = economyMode === m.id;
                const allowed = canSwitchEconomyMode(economyMode, m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!allowed}
                    aria-current={isCurrent ? 'true' : undefined}
                    title={
                      isCurrent
                        ? `当前模式：${m.label}`
                        : allowed
                        ? '单向转为沙盒模式（无法改回其他模式）'
                        : '模式已锁定，不可切换'
                    }
                    onClick={() => {
                      if (!allowed) return;
                      if (m.id === 'sandbox') {
                        setConfirmSandbox(true);
                      }
                    }}
                    className={`h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      isCurrent
                        ? m.id === 'extreme'
                          ? 'bg-rose-600 text-white font-semibold shadow-xs'
                          : m.id === 'business'
                          ? 'bg-sky-600 text-white font-semibold shadow-xs'
                          : m.id === 'planner'
                          ? 'bg-emerald-600 text-white font-semibold shadow-xs'
                          : 'bg-amber-500 text-white font-semibold shadow-xs'
                        : allowed
                        ? 'text-amber-700 hover:bg-amber-50 hover:text-amber-800 cursor-pointer'
                        : 'text-slate-400 opacity-50 cursor-not-allowed'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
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

        {confirmSandbox && economyMode !== 'sandbox' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-900">
            <span className="flex items-center gap-1.5 font-medium">
              <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              确定永久转为「沙盒模式」吗？切换后将无法改回极限／经营／规划师模式。
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onChangeEconomyMode('sandbox');
                  setConfirmSandbox(false);
                }}
                className="h-7 rounded bg-amber-600 px-3 text-[11px] font-semibold text-white hover:bg-amber-500 cursor-pointer"
              >
                确认永久转沙盒
              </button>
              <button
                type="button"
                onClick={() => setConfirmSandbox(false)}
                className="h-7 rounded border border-amber-300 bg-white px-2.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
              >
                取消
              </button>
            </div>
          </div>
        )}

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
              ) : economyMode === 'extreme' ? (
                <span className="text-rose-700">
                  ¥ {Math.abs(fundsYi) >= 1000 ? fundsYi.toFixed(2) : fundsYi.toFixed(4)} 亿元
                </span>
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
            <div className="mt-0.5 text-[10px] text-slate-500">
              准点系数 {(dailyFinance.punctualityFactor * 100).toFixed(0)}% · 留存 {(dailyFinance.retentionFactor * 100).toFixed(0)}%
              {dailyFinance.dailyQueueLossPax > 0
                ? ` · 排队流失 ${dailyFinance.dailyQueueLossPax.toLocaleString('zh-CN')}`
                : ''}
            </div>
          </div>
        </div>

        {/* 资金链健康与回本压力提示条 */}
        {(dailyFinance.insolvencyRisk !== 'safe' || dailyFinance.paybackDays !== null) && (
          <div
            className={`mx-5 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px] ${
              dailyFinance.insolvencyRisk === 'critical'
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : dailyFinance.insolvencyRisk === 'watch'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-1.5 font-medium">
              {dailyFinance.insolvencyRisk !== 'safe' && (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {dailyFinance.insolvencyRisk === 'critical'
                  ? `资金链告急：按当前亏损速度预计 ${dailyFinance.runwayDays ?? 0} 天耗尽资金`
                  : dailyFinance.insolvencyRisk === 'watch'
                  ? `收支压力提醒：成本回收率 ${(dailyFinance.costRecoveryRatio * 100).toFixed(0)}%${
                      dailyFinance.runwayDays !== null
                        ? ` · 预计续航 ${dailyFinance.runwayDays} 天`
                        : ''
                    }`
                  : `资金链健康：成本回收率 ${(dailyFinance.costRecoveryRatio * 100).toFixed(0)}% · 预计回本 ${dailyFinance.paybackDays} 天`}
              </span>
            </div>
            <span className="font-mono-tabular text-[10px] opacity-80">
              总资产估算 ¥{dailyFinance.totalAssetCapexYi.toFixed(1)} 亿
            </span>
          </div>
        )}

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

            <div className="space-y-2 text-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                收入明细（合计 +{dailyFinance.dailyTotalRevenueWan.toFixed(2)}）
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">票务实收</div>
                  <div className="text-[11px] text-slate-500">
                    阶梯 ¥3–¥7 · 均距 {dailyFinance.avgTripKm.toFixed(1)} km
                    {dailyFinance.dailyLeakageLossWan > 0.05
                      ? ` · 漏票损耗 -${dailyFinance.dailyLeakageLossWan.toFixed(1)}万`
                      : ''}
                  </div>
                </div>
                <span className="font-mono-tabular font-semibold text-emerald-700 shrink-0">
                  +{dailyFinance.dailyTicketRevenueWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">站厅商业与零售</div>
                  <div className="text-[11px] text-slate-500">
                    依站厅面积、TOD 等级与进出客流估算
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-emerald-700 shrink-0">
                  +{dailyFinance.dailyCommercialRevenueWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">广告灯箱收益</div>
                  <div className="text-[11px] text-slate-500">
                    全网 3D 广告灯箱 {dailyFinance.totalAdBoxCount} 座 × 客流曝光
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-emerald-700 shrink-0">
                  +{dailyFinance.dailyAdRevenueWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">售票机与客服增值</div>
                  <div className="text-[11px] text-slate-500">
                    TVM {dailyFinance.totalTvmCount} 台 · 客服 {dailyFinance.totalServiceDeskCount} 处
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-emerald-700 shrink-0">
                  +{dailyFinance.dailyTvmServiceRevenueWan.toFixed(2)}
                </span>
              </div>

              <div className="border-t border-slate-200 pt-2 text-[10px] font-semibold uppercase tracking-wide text-rose-600">
                支出明细（合计 -{dailyFinance.dailyTotalExpenseWan.toFixed(2)}）
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">轨道与道岔维保</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    地下 {dailyFinance.undergroundKm.toFixed(1)} · 高架{' '}
                    {dailyFinance.elevatedKm.toFixed(1)} · 地面{' '}
                    {dailyFinance.atGradeKm.toFixed(1)} km · 道岔 {dailyFinance.totalSwitchCount} 组
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyTrackMaintWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">信号系统维保</div>
                  <div className="text-[11px] text-slate-500">
                    依闭塞制式（CBTC/FAO/固定）与线路里程计费
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailySignalingMaintWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">牵引与站务电费</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    总负荷 {dailyFinance.powerDemandMw.toFixed(1)} MW
                    {dailyFinance.municipalPowerMw > 0.1
                      ? ` · 市政保底 ${dailyFinance.municipalPowerMw.toFixed(1)} MW`
                      : ''}
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyPowerCostWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">车站设备与站体运维</div>
                  <div className="text-[11px] text-slate-500">
                    电扶梯/垂梯/闸机/屏蔽门 · 设备室 {dailyFinance.totalEquipRoomCount} 间
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyStationOpWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">站务与维保人力</div>
                  <div className="text-[11px] text-slate-500">
                    出入口值守、客服台与安保巡检
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyStaffingWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">列车出车与乘务成本</div>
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
                  <div className="text-slate-800">车辆段/停车场整备费</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    已建段场共 {dailyFinance.totalDepotCount} 座
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyDepotOpWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">主变电所运维费</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    已建主变电所共 {dailyFinance.totalSubstationCount} 座
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailySubstationOpWan.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-slate-800">设备磨耗与资产折旧</div>
                  <div className="font-mono-tabular text-[11px] text-slate-500">
                    平均磨耗 {dailyFinance.avgSegmentWearPct.toFixed(0)}% · 资产折旧摊提
                  </div>
                </div>
                <span className="font-mono-tabular font-medium text-rose-600 shrink-0">
                  -{dailyFinance.dailyWearDepreciationWan.toFixed(2)}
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
          {economyMode === 'extreme'
            ? '极限模式（已锁定，仅可单向转沙盒）：工程造价 +35%、日运维成本 +40%、票务收益 ×0.85 且无保底补贴，强制全现实度规则与高频故障。'
            : economyMode === 'business'
            ? '经营模式（已锁定，仅可单向转沙盒）：穿江盾构隧道（+120%）、跨河桥梁（+65%）与急弯限速段将触发工程加成，车辆段夜间整备计入日支出。'
            : economyMode === 'planner'
            ? '城市规划师模式（已锁定，仅可单向转沙盒）：建设资金不设限制，完整保留真实 OD 客流、财务收支核算与城市委托任务挑战。'
            : '纯净沙盒模式（已永久锁定，无法改回其他模式）：建设资金不设限制且关闭运营扣分惩罚，仍实时统计工程造价与每日客流收益参考。'}
        </div>
      </div>
    </div>
  );
};
