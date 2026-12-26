import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  ListOrdered,
  Pause,
  Play,
  RotateCcw,
  TrainFront,
  X,
} from 'lucide-react';
import {
  type BuildTimeline,
  type BuildTimelineEvent,
  type ReplayOrderMode,
  formatReplaySimTime,
} from '../utils/buildTimeline';

export type ReplaySpeed = 1 | 4 | 12 | 24;

const REPLAY_SPEEDS: readonly ReplaySpeed[] = [1, 4, 12, 24];

interface BuildReplayBarProps {
  timeline: BuildTimeline;
  progress: number;
  isPlaying: boolean;
  speed: ReplaySpeed;
  showFutureGhost: boolean;
  showTrains: boolean;
  orderMode: ReplayOrderMode;
  reversedEventIds: string[];
  currentEvent: BuildTimelineEvent | null;
  displayTotalMinute: number;
  completedStepCount: number;
  onTogglePlay: () => void;
  onScrub: (nextProgress: number) => void;
  onChangeSpeed: (speed: ReplaySpeed) => void;
  onToggleFutureGhost: () => void;
  onToggleShowTrains: () => void;
  onChangeOrderMode: (mode: ReplayOrderMode) => void;
  onMoveCustomItem: (eventId: string, delta: -1 | 1) => void;
  onToggleReverseEvent: (eventId: string) => void;
  onResetCustomOrder: () => void;
  onRestart: () => void;
  onExit: () => void;
}

export const BuildReplayBar: React.FC<BuildReplayBarProps> = ({
  timeline,
  progress,
  isPlaying,
  speed,
  showFutureGhost,
  showTrains,
  orderMode,
  reversedEventIds,
  currentEvent,
  displayTotalMinute,
  completedStepCount,
  onTogglePlay,
  onScrub,
  onChangeSpeed,
  onToggleFutureGhost,
  onToggleShowTrains,
  onChangeOrderMode,
  onMoveCustomItem,
  onToggleReverseEvent,
  onResetCustomOrder,
  onRestart,
  onExit,
}) => {
  const [orderPanelOpen, setOrderPanelOpen] = useState(false);
  const reversedSet = React.useMemo(
    () => new Set(reversedEventIds),
    [reversedEventIds]
  );
  const total = Math.max(1, timeline.totalSteps);
  const isAtEnd = timeline.totalSteps > 0 && progress >= timeline.totalSteps - 0.001;
  const pct = Math.max(0, Math.min(100, (progress / total) * 100));

  const milestonePositions = React.useMemo(() => {
    if (timeline.totalSteps <= 1) return [];
    const out: Array<{ key: string; pct: number; color: string }> = [];
    const maxTicks = 28;
    const raw = timeline.events
      .map((ev, idx) => ({
        ev,
        pct: ((idx + 1) / total) * 100,
      }))
      .filter(({ ev }) => ev.isMilestone);
    const step = raw.length > maxTicks ? Math.ceil(raw.length / maxTicks) : 1;
    for (let i = 0; i < raw.length; i += step) {
      out.push({
        key: raw[i].ev.id,
        pct: raw[i].pct,
        color: raw[i].ev.color,
      });
    }
    return out;
  }, [timeline, total]);

  return (
    <div
      role="region"
      aria-label="建造順序回放控制條"
      className="mf-glass mf-fade-up fixed bottom-5 left-1/2 z-[900] w-[min(95vw,780px)] -translate-x-1/2 rounded-3xl px-4 py-2.5 text-slate-800"
    >
      {/* 自訂開線順序浮動面板 */}
      {orderMode === 'custom' && orderPanelOpen && (
        <div
          role="dialog"
          aria-label="自訂開線順序"
          className="mf-glass absolute bottom-full right-0 mb-2.5 w-[min(92vw,400px)] rounded-2xl p-3 text-slate-800 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-900/[0.07] pb-2">
            <div className="flex items-center gap-1.5">
              <ListOrdered className="h-3.5 w-3.5 text-sky-600" />
              <span className="text-[12px] font-semibold text-slate-900">
                自訂開線順序
              </span>
              <span className="text-[10px] text-slate-400">
                （決定哪段先開）
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onResetCustomOrder}
                className="cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium text-slate-500 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900"
              >
                重置
              </button>
              <button
                type="button"
                onClick={() => setOrderPanelOpen(false)}
                aria-label="關閉順序面板"
                className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-800"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="max-h-[240px] space-y-1 overflow-y-auto pr-0.5">
            {timeline.events.map((ev, idx) => {
              const isReversed = reversedSet.has(ev.id);
              return (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-900/[0.06] bg-white/75 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 font-mono-tabular text-[10px] font-semibold text-slate-400">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: ev.color }}
                    />
                    <span className="truncate font-medium text-slate-800">
                      {ev.label}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleReverseEvent(ev.id)}
                      aria-pressed={isReversed}
                      title="切換獨立起點方向（若已連接既有線路則自動從連接端延伸）"
                      className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors ${
                        isReversed
                          ? 'bg-sky-100 text-sky-700'
                          : 'text-slate-400 hover:bg-slate-900/[0.06] hover:text-slate-800'
                      }`}
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveCustomItem(ev.id, -1)}
                      aria-label="提前開啟"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === timeline.events.length - 1}
                      onClick={() => onMoveCustomItem(ev.id, 1)}
                      aria-label="延後開啟"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-[10px] leading-snug text-slate-400">
            調整順序後立即套用；若區間接在已建好的路線上，會自動從連接端無縫往外延伸。
          </p>
        </div>
      )}

      {/* 上行：當前事件資訊、回放模式切換與模擬時間 */}
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: currentEvent?.color ?? '#0ea5e9' }}
          />
          {currentEvent ? (
            <>
              <span className="hidden sm:inline shrink-0 font-medium text-slate-500">
                {currentEvent.sublabel ?? '建造進度'}
              </span>
              <span className="hidden sm:inline text-slate-300">·</span>
              <span className="truncate font-semibold text-slate-900">
                {currentEvent.label}
              </span>
            </>
          ) : (
            <span className="truncate font-medium text-slate-500">
              {timeline.totalSteps === 0 ? '尚無可回放的建造紀錄' : '準備開始回放'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* 兩種回放模式切換 */}
          <div
            role="group"
            aria-label="回放模式"
            className="flex shrink-0 items-center gap-0.5 rounded-full bg-slate-900/[0.05] p-0.5"
          >
            <button
              type="button"
              onClick={() => {
                onChangeOrderMode('build-order');
                setOrderPanelOpen(false);
              }}
              aria-pressed={orderMode === 'build-order'}
              title="依實際建造先後回放（例如一號線 → 二號線 → 一號線延伸，延伸從連接端接續）"
              className={`h-5 cursor-pointer rounded-full px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                orderMode === 'build-order'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              建線順序
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeOrderMode('custom');
                setOrderPanelOpen(true);
              }}
              aria-pressed={orderMode === 'custom'}
              title="自行決定哪一段先開通與獨立起點方向"
              className={`h-5 cursor-pointer rounded-full px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                orderMode === 'custom'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              自訂順序
            </button>
          </div>

          {orderMode === 'custom' && (
            <button
              type="button"
              onClick={() => setOrderPanelOpen((v) => !v)}
              aria-expanded={orderPanelOpen}
              title="打開或收合自訂順序面板"
              className={`inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                orderPanelOpen
                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                  : 'border-slate-200 bg-white/80 text-slate-600 hover:text-slate-900'
              }`}
            >
              <ListOrdered className="h-3 w-3" />
              <span>排序</span>
            </button>
          )}

          <div className="hidden md:flex shrink-0 items-center gap-1.5 font-mono-tabular">
            <span className="text-slate-500">
              {formatReplaySimTime(displayTotalMinute)}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-slate-900">
              {completedStepCount} / {timeline.totalSteps}
            </span>
          </div>
        </div>
      </div>

      {/* 下行：播放/暫停、進度條、倍速、視圖開關與退出 */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={isAtEnd ? onRestart : onTogglePlay}
          disabled={timeline.totalSteps === 0}
          aria-label={isAtEnd ? '重新回放' : isPlaying ? '暫停回放' : '開始播放'}
          title={isAtEnd ? '重新回放' : isPlaying ? '暫停回放' : '開始播放'}
          className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-slate-900 text-white shadow-sm transition-transform hover:bg-slate-800 active:scale-95 disabled:opacity-40"
        >
          {isAtEnd ? (
            <RotateCcw className="h-3.5 w-3.5" />
          ) : isPlaying ? (
            <Pause className="h-3.5 w-3.5" />
          ) : (
            <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
          )}
        </button>

        {/* 自訂極簡時間軸進度條 */}
        <div className="relative flex flex-1 items-center py-2">
          <div className="pointer-events-none relative h-1.5 w-full overflow-hidden rounded-full bg-slate-900/[0.08]">
            <div
              className="h-full rounded-full bg-sky-600 transition-[width] duration-75"
              style={{ width: `${pct}%` }}
            />
          </div>
          {milestonePositions.map((m) => (
            <span
              key={m.key}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 h-2 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-55"
              style={{ left: `${m.pct}%`, backgroundColor: m.color }}
            />
          ))}
          <input
            type="range"
            min={0}
            max={timeline.totalSteps}
            step={0.01}
            value={Math.min(progress, timeline.totalSteps)}
            disabled={timeline.totalSteps === 0}
            aria-label="拖曳建造時間軸"
            onChange={(e) => onScrub(Number(e.target.value))}
            className="mf-replay-slider absolute inset-0 h-full w-full cursor-pointer opacity-100 disabled:cursor-not-allowed"
          />
        </div>

        {/* 倍速切換 */}
        <div
          role="group"
          aria-label="回放倍速"
          className="hidden sm:flex shrink-0 items-center gap-0.5 rounded-full bg-slate-900/[0.05] p-0.5"
        >
          {REPLAY_SPEEDS.map((s) => {
            const active = speed === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => onChangeSpeed(s)}
                aria-pressed={active}
                className={`h-6 cursor-pointer rounded-full px-2 font-mono-tabular text-[10px] font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {s}x
              </button>
            );
          })}
        </div>

        {/* 行動版精簡倍速切換 */}
        <button
          type="button"
          onClick={() => {
            const idx = REPLAY_SPEEDS.indexOf(speed);
            onChangeSpeed(REPLAY_SPEEDS[(idx + 1) % REPLAY_SPEEDS.length]);
          }}
          className="inline-flex sm:hidden h-7 shrink-0 cursor-pointer items-center rounded-full border border-slate-200 bg-white/90 px-2 font-mono-tabular text-[10px] font-semibold text-slate-700"
        >
          {speed}x
        </button>

        {/* 未建成虛線預覽切換 */}
        <button
          type="button"
          onClick={onToggleFutureGhost}
          aria-pressed={showFutureGhost}
          title={
            showFutureGhost
              ? '已開啟未建成淡色底線預覽（點擊隱藏未來路網）'
              : '已隱藏未建成路網（點擊開啟淡色底線預覽）'
          }
          className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors ${
            showFutureGhost
              ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
              : 'border-slate-200 bg-white/80 text-slate-500 hover:text-slate-900'
          }`}
        >
          {showFutureGhost ? (
            <Eye className="h-3.5 w-3.5" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" />
          )}
        </button>

        {/* 同步列車切換 */}
        <button
          type="button"
          onClick={onToggleShowTrains}
          aria-pressed={showTrains}
          title={
            showTrains
              ? '已開啟同步列車運行（點擊改為僅看建造生長）'
              : '僅顯示建造生長（點擊同步讓已通車區間跑列車）'
          }
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
            showTrains
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              : 'border-slate-200 bg-white/80 text-slate-500 hover:text-slate-900'
          }`}
        >
          <TrainFront className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden md:inline">
            {showTrains ? '同步跑車' : '僅看生長'}
          </span>
        </button>

        {/* 回到最新 / 退出回放 */}
        <button
          type="button"
          onClick={onExit}
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
            isAtEnd
              ? 'bg-emerald-600 text-white hover:bg-emerald-500'
              : 'border border-slate-200 bg-white/90 text-slate-700 hover:bg-slate-900 hover:border-slate-900 hover:text-white'
          }`}
        >
          {isAtEnd ? (
            <>
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>回到最新</span>
            </>
          ) : (
            <>
              <X className="h-3.5 w-3.5 shrink-0" />
              <span>退出</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
