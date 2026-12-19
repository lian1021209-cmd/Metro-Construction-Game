import React from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  TrainFront,
  X,
} from 'lucide-react';
import {
  type BuildTimeline,
  type BuildTimelineEvent,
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
  currentEvent: BuildTimelineEvent | null;
  displayTotalMinute: number;
  completedStepCount: number;
  onTogglePlay: () => void;
  onScrub: (nextProgress: number) => void;
  onChangeSpeed: (speed: ReplaySpeed) => void;
  onToggleFutureGhost: () => void;
  onToggleShowTrains: () => void;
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
  currentEvent,
  displayTotalMinute,
  completedStepCount,
  onTogglePlay,
  onScrub,
  onChangeSpeed,
  onToggleFutureGhost,
  onToggleShowTrains,
  onRestart,
  onExit,
}) => {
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
      {/* 上行：當前事件資訊與模擬時間 */}
      <div className="mb-1.5 flex items-center justify-between gap-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: currentEvent?.color ?? '#0ea5e9' }}
          />
          {currentEvent ? (
            <>
              <span className="shrink-0 font-medium text-slate-500">
                {currentEvent.sublabel ?? '建造進度'}
              </span>
              <span className="text-slate-300">·</span>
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

        <div className="flex shrink-0 items-center gap-2 font-mono-tabular">
          <span className="text-slate-500">
            {formatReplaySimTime(displayTotalMinute)}
          </span>
          <span className="text-slate-300">·</span>
          <span className="font-semibold text-slate-900">
            {completedStepCount} / {timeline.totalSteps}
          </span>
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
              ? '已開啟未建成虛線預覽（點擊隱藏未來路網）'
              : '已隱藏未建成路網（點擊開啟淡虛線預覽）'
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
