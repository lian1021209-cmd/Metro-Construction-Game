import React, { useState } from 'react';
import {
  Compass,
  FolderKanban,
  MapPin,
  MessageSquare,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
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
    subtitle: '受可用建设资金与工程造价约束，实时核算票务收入、运维支出与城市委托。',
  },
  {
    id: 'planner',
    title: '城市规划师模式',
    subtitle: '无限建设资金自由规划路网，同时保留真实 OD 客流、收支报表与城市委托任务。',
  },
  {
    id: 'sandbox',
    title: '纯净沙盒模式',
    subtitle: '无限资金纯粹造线体验，关闭突发拥堵过载扣分与评分压力限制。',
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
    subtitle: '穿越主要江河水域自动触发工程加价（地下穿江 +45%、高架跨河 +35%）',
  },
  {
    key: 'peakTideFlow',
    title: '早晚高峰潮汐大客流',
    subtitle: '模拟 07:30–09:30 与 17:30–19:30 通勤高峰客流倍增与站台瞬时蓄客压力',
  },
  {
    key: 'formationPlatformLimit',
    title: '列车编组与站台长度限制',
    subtitle: '支持 4B / 6B / 8A 编组切换，站台长度不足将限制实际开行编组并影响造价',
  },
  {
    key: 'todGrowthEnabled',
    title: '城市 TOD 沿线繁荣度成长',
    subtitle: '随着运营天数推进与换乘枢纽成型，轨道沿线覆盖人口与 OD 客流自然增长',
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
          text: res.error ?? '定位失败，请尝试输入精确城市名或经纬度。',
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
          text: `已定位至自由坐标城市：${res.customCity.name}（${res.customCity.center.lat.toFixed(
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MetroForge 主菜单与开局配置"
      className="fixed inset-0 z-[1100] flex items-center justify-center overflow-y-auto bg-slate-900/22 p-4 backdrop-blur-md"
    >
      <div className="my-auto flex w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/80 bg-white/88 text-slate-900 shadow-2xl backdrop-blur-xl">
        {/* 顶部品牌栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/65 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 shrink-0">
              <Compass className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                  MetroForge
                </h1>
                <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  城市轨道交通规划仿真
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                真实地图底图 · 独立建站与画笔连线 · 大小交路快慢车 · OD 客流与收支演算
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSaveShareModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-sky-400 hover:bg-sky-50/60 hover:text-sky-700 whitespace-nowrap cursor-pointer"
            >
              <FolderKanban className="h-3.5 w-3.5 text-sky-600" />
              读取本地存档 / 导入 JSON 蓝图
            </button>

            <button
              type="button"
              onClick={onOpenFeedbackModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-emerald-400 hover:bg-emerald-50/60 hover:text-emerald-700 whitespace-nowrap cursor-pointer"
            >
              <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
              留言箱
            </button>

            {hasExistingCanvas && (
              <button
                type="button"
                onClick={onClose}
                aria-label="返回当前规划画布"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* 继续上次画布提示条 */}
        {hasExistingCanvas && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200/80 bg-sky-50/80 px-6 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <Sparkles className="h-3.5 w-3.5 text-sky-600 shrink-0" />
              <span>
                检测到当前画布已有{' '}
                <strong className="font-semibold text-slate-900">
                  {currentCustomCity
                    ? currentCustomCity.name
                    : CITY_PRESETS[currentCityPreset].name}
                </strong>{' '}
                路网草稿（
                <span className="font-mono-tabular">
                  {existingLineCount} 条线路 · {existingStationCount} 座车站
                </span>
                ）
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-500 whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3 w-3" />
              继续当前规划
            </button>
          </div>
        )}

        {/* 主体双栏配置 */}
        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12">
          {/* 左栏：选择出发城市 / 自由定位 */}
          <section className="space-y-4 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-sky-600 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900">
                  选择出发城市 / 自由定位
                </h2>
              </div>
              <span className="text-[11px] text-slate-500">
                当前定位：
                <strong className="font-semibold text-sky-700">
                  {activeTargetLabel}
                </strong>
              </span>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-slate-500">
                中国大陆热门城市快捷入口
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
                      className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-all cursor-pointer ${
                        active
                          ? 'border-sky-500 bg-sky-50/90 text-sky-900 shadow-xs ring-1 ring-sky-500/30'
                          : 'border-slate-200 bg-white/90 text-slate-700 hover:border-slate-300 hover:bg-white'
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
            </div>

            <div className="rounded-lg border border-slate-200/90 bg-slate-50/75 p-3.5 space-y-2.5">
              <label
                htmlFor="start-city-search"
                className="block text-xs font-medium text-slate-700"
              >
                自由城市名或经纬度直达
              </label>
              <form onSubmit={handleSearchCity} className="flex gap-2">
                <input
                  id="start-city-search"
                  type="text"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="输入城市名（如：西安、苏州、杭州）或 纬度, 经度（如 34.265, 108.954）"
                  className="h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 transition-colors hover:border-sky-400 hover:bg-sky-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5 text-sky-600" />
                  {searching ? '定位中…' : '定位'}
                </button>
              </form>

              {searchFeedback ? (
                <div
                  className={`rounded border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                    searchFeedback.kind === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {searchFeedback.text}
                </div>
              ) : (
                <p className="text-[11px] leading-relaxed text-slate-500">
                  内置中国主要省会与热门城市离线坐标库，无需额外配置即可秒速定位到任意城市上空开始画线。
                </p>
              )}
            </div>
          </section>

          {/* 右栏：游玩模式与现实度自订 */}
          <section className="space-y-4 lg:col-span-6">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-sky-600 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900">
                游玩模式与现实度参数配置
              </h2>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-500">
                游玩模式选择
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {MODE_OPTIONS.map((opt) => {
                  const active = selectedMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedMode(opt.id)}
                      className={`flex flex-col rounded-lg border p-3 text-left transition-all cursor-pointer ${
                        active
                          ? opt.id === 'sandbox'
                            ? 'border-amber-500 bg-amber-50/90 ring-1 ring-amber-400/40'
                            : opt.id === 'planner'
                            ? 'border-emerald-500 bg-emerald-50/90 ring-1 ring-emerald-400/40'
                            : 'border-sky-500 bg-sky-50/90 ring-1 ring-sky-400/40'
                          : 'border-slate-200 bg-white/90 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <span className="text-xs font-semibold text-slate-900">
                        {opt.title}
                      </span>
                      <span className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {opt.subtitle}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  现实度微调开关
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setRealism({
                      waterCrossingPenalty: true,
                      peakTideFlow: true,
                      formationPlatformLimit: true,
                      todGrowthEnabled: true,
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-sky-700 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  全部开启（拟真默认）
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {REALISM_TOGGLES.map((item) => {
                  const enabled = realism[item.key];
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start justify-between gap-2.5 rounded-lg border p-2.5 transition-colors cursor-pointer select-none ${
                        enabled
                          ? 'border-sky-200 bg-white'
                          : 'border-slate-200 bg-slate-50/75 opacity-80'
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/85 px-6 py-4">
          <div className="text-xs text-slate-500">
            目标城市：
            <span className="font-semibold text-slate-800">
              {activeTargetLabel}
            </span>
            <span className="mx-2 text-slate-300">|</span>
            模式：
            <span className="font-semibold text-slate-800">
              {MODE_OPTIONS.find((m) => m.id === selectedMode)?.title}
            </span>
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
              className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              空白画布开局（从零建网）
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
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-sky-500 whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {selectedCustomCity
                ? `空降「${selectedCustomCity.name}」开始规划`
                : `进入「${CITY_PRESETS[selectedPreset].name}」开始规划`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
