import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  FolderKanban,
  MessageSquare,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { CITY_PRESETS } from '../data/defaultBlueprint';
import type {
  CityPresetId,
  CustomCityLocation,
  EconomyMode,
  GeoPoint,
  RealismConfig,
} from '../types/metro';
import { resolveCityOrCoordinates } from '../utils/cityLookup';

const START_SCREEN_HOT_CITIES: CityPresetId[] = [
  'shanghai',
  'beijing',
  'guangzhou',
  'shenzhen',
  'chengdu',
  'wuhan',
  'chongqing',
  'nanjing',
];

interface StartScreenProps {
  open: boolean;
  onClose: () => void;
  currentCityPreset: CityPresetId;
  currentCustomCity: CustomCityLocation | null;
  currentEconomyMode: EconomyMode;
  currentRealism: RealismConfig;
  existingLineCount: number;
  existingStationCount: number;
  onPreviewLocation: (center: GeoPoint) => void;
  onStartSession: (opts: {
    cityPreset: CityPresetId;
    customCity?: CustomCityLocation | null;
    economyMode: EconomyMode;
    realism: RealismConfig;
    blankCanvas?: boolean;
  }) => void;
  onOpenSaveShareModal: () => void;
  onOpenFeedbackModal: () => void;
}

const MODE_OPTIONS: ReadonlyArray<{
  id: EconomyMode;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'business',
    title: '硬核经营模式',
    subtitle: '受可用资金与工程造价约束，核算票务收入与运维支出。',
  },
  {
    id: 'planner',
    title: '城市规划师模式',
    subtitle: '无限资金自由建网，保留真实 OD 客流与城市委托。',
  },
  {
    id: 'sandbox',
    title: '纯净沙盒模式',
    subtitle: '无限资金纯粹造线，关闭过载扣分与评分压力限制。',
  },
];

const REALISM_TOGGLES: ReadonlyArray<{
  key: keyof RealismConfig;
  title: string;
  subtitle: string;
}> = [
  {
    key: 'waterCrossingPenalty',
    title: '跨江跨海隧道高造价惩罚',
    subtitle: '穿越主要水域自动触发工程加价（地下 +45%、高架 +35%）',
  },
  {
    key: 'peakTideFlow',
    title: '早晚高峰潮汐大客流',
    subtitle: '早晚通勤高峰客流倍增与站台瞬时蓄客压力演算',
  },
  {
    key: 'formationPlatformLimit',
    title: '列车编组与站台长度限制',
    subtitle: '支持 4B / 6B / 8A 编组，站台长度不足将限制开行编组',
  },
  {
    key: 'todGrowthEnabled',
    title: '城市 TOD 沿线繁荣度成长',
    subtitle: '随运营天数与换乘枢纽成型，沿线客流自然增长',
  },
  {
    key: 'powerGridPenalty',
    title: '牵引供电负荷与超载降速',
    subtitle: '监控主变电所 MW 负载，超载时触发牵引降功率限速',
  },
];

export const StartScreen: React.FC<StartScreenProps> = ({
  open,
  onClose,
  currentCityPreset,
  currentCustomCity,
  currentEconomyMode,
  currentRealism,
  existingLineCount,
  existingStationCount,
  onPreviewLocation,
  onStartSession,
  onOpenSaveShareModal,
  onOpenFeedbackModal,
}) => {
  const [view, setView] = useState<'title' | 'setup'>('title');
  const [selectedPreset, setSelectedPreset] =
    useState<CityPresetId>(currentCityPreset);
  const [selectedCustomCity, setSelectedCustomCity] =
    useState<CustomCityLocation | null>(currentCustomCity);
  const [selectedMode, setSelectedMode] =
    useState<EconomyMode>(currentEconomyMode);
  const [realism, setRealism] = useState<RealismConfig>(currentRealism);
  const [cityQuery, setCityQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setView('title');
    setSelectedPreset(currentCityPreset);
    setSelectedCustomCity(currentCustomCity);
    setSelectedMode(currentEconomyMode);
    setRealism(currentRealism);
    setSearchFeedback(null);
  }, [
    currentCustomCity,
    currentCityPreset,
    currentEconomyMode,
    currentRealism,
    open,
  ]);

  if (!open) return null;

  const hasExistingCanvas = existingStationCount > 0 || existingLineCount > 0;
  const activeTargetLabel = selectedCustomCity
    ? selectedCustomCity.name
    : CITY_PRESETS[selectedPreset].name;

  const handleSelectHotCity = (cityId: CityPresetId) => {
    setSelectedPreset(cityId);
    setSelectedCustomCity(null);
    setSearchFeedback(null);
    onPreviewLocation(CITY_PRESETS[cityId].center);
  };

  const handleSearchCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searching) return;
    setSearching(true);
    setSearchFeedback(null);

    try {
      const res = await resolveCityOrCoordinates(cityQuery);
      if (!res.ok) {
        setSearchFeedback({
          kind: 'error',
          text: res.error ?? '定位失败，请输入精确城市名或经纬度。',
        });
        return;
      }

      if (res.presetId) {
        setSelectedPreset(res.presetId);
        setSelectedCustomCity(null);
        onPreviewLocation(CITY_PRESETS[res.presetId].center);
        setSearchFeedback({
          kind: 'ok',
          text: `已定位至内置城市：${CITY_PRESETS[res.presetId].name}`,
        });
        return;
      }

      if (res.customCity) {
        setSelectedCustomCity(res.customCity);
        onPreviewLocation(res.customCity.center);
        setSearchFeedback({
          kind: 'ok',
          text: `已定位：${res.customCity.name}（${res.customCity.center.lat.toFixed(
            3
          )}, ${res.customCity.center.lng.toFixed(3)}）`,
        });
      }
    } finally {
      setSearching(false);
    }
  };

  const toggleRealism = (key: keyof RealismConfig) => {
    setRealism((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  if (view === 'title') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="MetroForge 主菜单"
        className="fixed inset-0 z-[1100] flex items-center justify-center bg-white/32 px-6 backdrop-blur-[5px]"
      >
        {/* 柔和径向透白光晕：突出无边框主标题而保留动态路网底图透视感 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.78)_0%,rgba(255,255,255,0.28)_52%,rgba(241,245,249,0.18)_100%)]"
        />

        <div className="mf-fade-up relative flex w-full max-w-2xl flex-col items-center text-center">
          <h1 className="text-[clamp(3rem,6.5vw,4.75rem)] font-light tracking-[-0.035em] text-slate-900 leading-none select-none">
            MetroForge
          </h1>
          <p className="mt-3.5 text-[13px] font-normal tracking-[0.26em] text-slate-500">
            Urban Transit Network Architecture
          </p>

          <div className="mt-11 flex flex-wrap items-center justify-center gap-3.5">
            <button
              type="button"
              onClick={() => setView('setup')}
              className="group inline-flex h-11 items-center justify-center gap-2 rounded-full bg-slate-900 px-7 text-sm font-medium text-white shadow-[0_10px_28px_rgba(15,23,42,0.16)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-800 hover:shadow-[0_14px_34px_rgba(14,165,233,0.24)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>开始规划</span>
              <ArrowRight className="h-4 w-4 text-sky-300 transition-transform duration-200 group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={hasExistingCanvas ? onClose : onOpenSaveShareModal}
              className="mf-glass inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-medium text-slate-800 transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:text-slate-950 hover:shadow-[0_12px_28px_rgba(15,23,42,0.1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>继续上次存档</span>
            </button>

            <button
              type="button"
              onClick={onOpenSaveShareModal}
              className="mf-glass inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium text-slate-700 transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:text-slate-950 hover:shadow-[0_12px_28px_rgba(15,23,42,0.1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderKanban className="h-4 w-4 text-sky-600 shrink-0" />
              <span>蓝图存档</span>
            </button>

            <button
              type="button"
              onClick={onOpenFeedbackModal}
              className="mf-glass inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium text-slate-700 transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:text-slate-950 hover:shadow-[0_12px_28px_rgba(15,23,42,0.1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquare className="h-4 w-4 text-slate-500 shrink-0" />
              <span>留言箱</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MetroForge 城市与参数选择"
      className="fixed inset-0 z-[1100] flex items-center justify-center overflow-y-auto bg-slate-900/18 p-5 backdrop-blur-md"
    >
      <div className="mf-fade-up my-auto flex w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/80 bg-white/85 text-slate-900 shadow-[0_24px_64px_rgba(15,23,42,0.12)] backdrop-blur-xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-900/[0.06] px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setView('title')}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-900/[0.08] bg-white/80 px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回主画面</span>
            </button>
            <h2 className="text-base font-semibold tracking-tight text-slate-900 truncate">
              选择出发城市与模拟参数
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSaveShareModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-900/[0.08] bg-white/85 px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-950 whitespace-nowrap cursor-pointer"
            >
              <FolderKanban className="h-3.5 w-3.5 text-sky-600" />
              <span>存档与蓝图</span>
            </button>
            {hasExistingCanvas && (
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭并返回画布"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-900/[0.08] bg-white/85 text-slate-500 transition-colors hover:bg-white hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* 双栏设置区 */}
        <div className="grid grid-cols-1 gap-7 p-6 lg:grid-cols-12">
          {/* 左栏：城市定位 */}
          <section className="space-y-4 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-slate-700">
                出发城市
              </h3>
              <span className="text-xs text-slate-500">
                当前：
                <strong className="font-semibold text-slate-900">
                  {activeTargetLabel}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {START_SCREEN_HOT_CITIES.map((cid) => {
                const active = !selectedCustomCity && selectedPreset === cid;
                const preset = CITY_PRESETS[cid];
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => handleSelectHotCity(cid)}
                    className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all cursor-pointer ${
                      active
                        ? 'border-sky-500/80 bg-sky-50/90 text-sky-950 shadow-xs'
                        : 'border-slate-900/[0.07] bg-white/75 text-slate-700 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <span className="text-xs font-semibold">{preset.name}</span>
                    <span className="font-mono-tabular mt-0.5 text-[10px] text-slate-400">
                      {preset.center.lat.toFixed(2)}, {preset.center.lng.toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-900/[0.07] bg-slate-50/70 p-3.5 space-y-2.5">
              <label
                htmlFor="start-city-search"
                className="block text-xs font-medium text-slate-700"
              >
                任意城市名或经纬度直达
              </label>
              <form onSubmit={handleSearchCity} className="flex gap-2">
                <input
                  id="start-city-search"
                  type="text"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="城市名（如：杭州、西安）或 纬度, 经度"
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 transition-colors hover:border-sky-400 hover:bg-sky-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5 text-sky-600" />
                  <span>{searching ? '定位中' : '定位'}</span>
                </button>
              </form>

              {searchFeedback && (
                <div
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                    searchFeedback.kind === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {searchFeedback.text}
                </div>
              )}
            </div>
          </section>

          {/* 右栏：游玩模式与现实度 */}
          <section className="space-y-4 lg:col-span-6">
            <h3 className="text-xs font-semibold tracking-wide text-slate-700">
              游玩模式
            </h3>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {MODE_OPTIONS.map((opt) => {
                const active = selectedMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedMode(opt.id)}
                    className={`flex flex-col rounded-xl border p-3 text-left transition-all cursor-pointer ${
                      active
                        ? opt.id === 'sandbox'
                          ? 'border-amber-500/80 bg-amber-50/85'
                          : opt.id === 'planner'
                          ? 'border-emerald-500/80 bg-emerald-50/85'
                          : 'border-sky-500/80 bg-sky-50/85'
                        : 'border-slate-900/[0.07] bg-white/75 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-900">
                      {opt.title}
                    </span>
                    <span className="mt-1 text-[11px] leading-relaxed text-slate-500">
                      {opt.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-slate-700">
                  现实度开关
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setRealism({
                      waterCrossingPenalty: true,
                      peakTideFlow: true,
                      formationPlatformLimit: true,
                      todGrowthEnabled: true,
                      powerGridPenalty: true,
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-sky-700 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>恢复拟真默认</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {REALISM_TOGGLES.map((item) => {
                  const enabled = realism[item.key];
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start justify-between gap-2.5 rounded-xl border p-2.5 transition-colors cursor-pointer select-none ${
                        enabled
                          ? 'border-sky-200/80 bg-white/90'
                          : 'border-slate-900/[0.06] bg-slate-50/70 opacity-75'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
                          {item.subtitle}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleRealism(item.key)}
                        className="mt-0.5 h-4 w-4 accent-sky-600 shrink-0 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* 底部操作区 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-900/[0.06] bg-slate-50/60 px-6 py-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-900">
              {activeTargetLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>{MODE_OPTIONS.find((m) => m.id === selectedMode)?.title}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                onStartSession({
                  cityPreset: selectedPreset,
                  customCity: selectedCustomCity,
                  economyMode: selectedMode,
                  realism,
                  blankCanvas: true,
                })
              }
              className="inline-flex h-10 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              空白画布开局
            </button>

            <button
              type="button"
              onClick={() =>
                onStartSession({
                  cityPreset: selectedPreset,
                  customCity: selectedCustomCity,
                  economyMode: selectedMode,
                  realism,
                  blankCanvas: Boolean(selectedCustomCity),
                })
              }
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-slate-900 px-6 text-xs font-semibold text-white shadow-sm transition-all hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <span>进入「{activeTargetLabel}」</span>
              <ArrowRight className="h-3.5 w-3.5 text-sky-300" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
