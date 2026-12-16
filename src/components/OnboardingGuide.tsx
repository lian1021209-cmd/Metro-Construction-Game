import React from 'react';
import { Camera, Clock, MapPin, PenTool, X } from 'lucide-react';

interface OnboardingGuideProps {
  visible: boolean;
  shiftLeft?: boolean;
  onDismiss: () => void;
}

const GUIDE_STEPS = [
  {
    step: '1',
    icon: MapPin,
    title: '建造独立站点',
    desc: '选择底部「建造站点 (2)」，在地图任意位置放置独立站。',
  },
  {
    step: '2',
    icon: PenTool,
    title: '画笔串联成线',
    desc: '切到「画笔连线 (3)」拖曳或依次点站，连回首站可闭合环线。',
  },
  {
    step: '3',
    icon: Clock,
    title: '调度运力与拆改',
    desc: '调节发车间隔应对大客流，用「拆线橡皮擦 (4)」单拆区间。',
  },
  {
    step: '4',
    icon: Camera,
    title: '导出蓝图',
    desc: '右上角支持本地存档、JSON 分享及高清 PNG 截图。',
  },
] as const;

export const OnboardingGuide: React.FC<OnboardingGuideProps> = ({
  visible,
  shiftLeft = false,
  onDismiss,
}) => {
  if (!visible) return null;

  return (
    <aside
      aria-label="新手快速上手引导"
      className={`pointer-events-auto fixed bottom-20 z-[840] w-[296px] rounded-lg border border-slate-200/90 bg-white/90 p-3.5 text-xs text-slate-800 shadow-xl backdrop-blur-md transition-all duration-150 ${
        shiftLeft ? 'right-[364px]' : 'right-4'
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
        <span className="font-semibold tracking-wide text-slate-900">
          快速上手 · 4 步规划路网
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭引导卡片"
          title="关闭并记住，不再弹出"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <ol className="space-y-2">
        {GUIDE_STEPS.map(({ step, icon: Icon, title, desc }) => (
          <li key={step} className="flex items-start gap-2.5">
            <span className="font-mono-tabular mt-0.5 inline-flex h-4.5 w-4.5 items-center justify-center rounded border border-sky-200 bg-sky-50 text-[10px] font-semibold text-sky-700 shrink-0">
              {step}
            </span>
            <div className="min-w-0 leading-relaxed">
              <div className="flex items-center gap-1 font-medium text-slate-900">
                <Icon className="h-3 w-3 text-sky-600 shrink-0" />
                <span>{title}</span>
              </div>
              <p className="text-[11px] text-slate-500">{desc}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex justify-end">
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-7 items-center rounded bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-500 cursor-pointer"
        >
          我知道了
        </button>
      </div>
    </aside>
  );
};
