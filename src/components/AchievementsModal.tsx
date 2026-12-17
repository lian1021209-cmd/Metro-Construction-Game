import React, { useEffect } from 'react';
import { Award, CheckCircle2, Lock, ShieldCheck, Trophy, X } from 'lucide-react';
import type { UnlockedAchievementRecord } from '../types/metro';
import { ACHIEVEMENT_SPECS } from '../utils/achievementsAndReports';

interface AchievementsModalProps {
  open: boolean;
  onClose: () => void;
  cityLabel: string;
  unlockedRecords: UnlockedAchievementRecord[];
  noOverloadStreakDays: number;
  cityReputation: number;
}

const TIER_STYLES: Record<
  'silver' | 'gold' | 'platinum',
  { unlockedCard: string; tierText: string; tierLabel: string }
> = {
  silver: {
    unlockedCard: 'border-sky-200 bg-sky-50/75',
    tierText: 'text-sky-700',
    tierLabel: '城市骨干勋章',
  },
  gold: {
    unlockedCard: 'border-amber-200 bg-amber-50/80',
    tierText: 'text-amber-700',
    tierLabel: '都市枢纽勋章',
  },
  platinum: {
    unlockedCard: 'border-emerald-200 bg-emerald-50/80',
    tierText: 'text-emerald-700',
    tierLabel: '巅峰荣誉勋章',
  },
};

export const AchievementsModal: React.FC<AchievementsModalProps> = ({
  open,
  onClose,
  cityLabel,
  unlockedRecords,
  noOverloadStreakDays,
  cityReputation,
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

  const unlockedById = new Map(unlockedRecords.map((r) => [r.id, r]));
  const unlockedCount = unlockedRecords.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="城市轨道成就徽章墙"
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-900 shadow-2xl backdrop-blur-md">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Trophy className="h-4 w-4 text-amber-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              地铁运营成就徽章 · {cityLabel}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭成就徽章墙"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">已解锁徽章</div>
              <div className="mt-0.5 font-mono-tabular text-lg font-bold text-slate-900">
                {unlockedCount} / {ACHIEVEMENT_SPECS.length}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">城市声望</div>
              <div className="mt-0.5 font-mono-tabular text-lg font-bold text-sky-700">
                {cityReputation}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">无严重超载连胜</div>
              <div className="mt-0.5 font-mono-tabular text-lg font-bold text-emerald-700">
                {noOverloadStreakDays} / 30 日
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {ACHIEVEMENT_SPECS.map((spec) => {
              const rec = unlockedById.get(spec.id);
              const unlocked = Boolean(rec);
              const style = TIER_STYLES[spec.tier];

              return (
                <div
                  key={spec.id}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    unlocked
                      ? style.unlockedCard
                      : 'border-slate-200 bg-slate-50/70 opacity-85'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {unlocked ? (
                        <Award
                          className={`h-4 w-4 shrink-0 ${style.tierText}`}
                        />
                      ) : (
                        <Lock className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {spec.title}
                      </span>
                    </div>
                    <span
                      className={`font-mono-tabular text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        unlocked ? style.tierText : 'text-slate-500'
                      }`}
                    >
                      声望 +{spec.reputationBonus}
                    </span>
                  </div>

                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                    {spec.description}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/70 pt-2 text-[11px]">
                    <span className="text-slate-500">{style.tierLabel}</span>
                    {unlocked && rec ? (
                      <span className="inline-flex items-center gap-1 font-mono-tabular font-medium text-emerald-700">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />第{' '}
                        {rec.unlockedDay} 日解锁
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <ShieldCheck className="h-3 w-3 shrink-0" />
                        待达成
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
