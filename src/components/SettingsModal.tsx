import React, { useEffect, useRef } from 'react';
import {
  Check,
  Grid,
  Layers,
  Map as MapIcon,
  Palette,
  Settings,
  X,
} from 'lucide-react';
import { BASEMAP_SOURCES } from '../data/defaultBlueprint';
import type { LayerVisibility, TileBasemapId } from '../types/metro';
import { APP_THEMES, type AppThemeId } from '../utils/themeRegistry';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  themeId: AppThemeId;
  onSelectTheme: (id: AppThemeId) => void;
  basemapId: TileBasemapId;
  onSelectBasemap: (id: TileBasemapId) => void;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  snapToGrid: boolean;
  onToggleSnapToGrid: () => void;
  layerVisibility: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  adminModeActive: boolean;
  onOpenAdminModal: () => void;
}

const LAYER_OPTIONS: ReadonlyArray<{
  key: keyof LayerVisibility;
  label: string;
  desc: string;
}> = [
  { key: 'todGlow', label: 'TOD 沿線繁榮光環', desc: '顯示車站周邊商業繁榮度熱區' },
  { key: 'districts', label: '城市規劃範圍方框', desc: '標示市域邊界參考框線' },
  { key: 'graticule', label: '經緯座標網格', desc: '輔助量測距離與對齊線路' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  themeId,
  onSelectTheme,
  basemapId,
  onSelectBasemap,
  reducedMotion,
  onToggleReducedMotion,
  snapToGrid,
  onToggleSnapToGrid,
  layerVisibility,
  onToggleLayer,
  adminModeActive,
  onOpenAdminModal,
}) => {
  const secretTapRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });

  const handleSecretFooterTap = () => {
    const now = Date.now();
    const prev = secretTapRef.current;
    const nextCount = now - prev.lastTs <= 2200 ? prev.count + 1 : 1;
    if (nextCount >= 5) {
      secretTapRef.current = { count: 0, lastTs: 0 };
      onClose();
      onOpenAdminModal();
      return;
    }
    secretTapRef.current = { count: nextCount, lastTs: now };
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MetroForge 設定"
      className="fixed inset-0 z-[1220] flex items-center justify-center bg-slate-950/18 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mf-fade-up mf-glass flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl">
        {/* 頂部標題列 */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-900/[0.08] px-5 py-3.5 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <Settings className="h-4 w-4 shrink-0 text-slate-600 dark:text-slate-300" />
            <h2 className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              設定
            </h2>
            <span className="hidden text-xs text-slate-500 sm:inline dark:text-slate-400">
              · 視覺風格與畫布偏好
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉設定"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主體捲動內容 */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5 text-xs">
          {/* 1. 視覺風格（6 種主題即時切換） */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <Palette className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>視覺風格</span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                開源地圖道路與底色同步變換 · 地鐵路網維持原色
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {APP_THEMES.map((theme) => {
                const selected = theme.id === themeId;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onSelectTheme(theme.id)}
                    aria-pressed={selected}
                    className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border text-left transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                      selected
                        ? 'border-sky-500 ring-2 ring-sky-500/20 dark:border-sky-400 dark:ring-sky-400/25'
                        : 'border-slate-900/10 hover:border-slate-900/25 dark:border-white/12 dark:hover:border-white/25'
                    }`}
                    style={{ backgroundColor: theme.swatch.surface }}
                  >
                    {/* 迷你風格預覽圖（純幾何色塊與線條） */}
                    <div
                      className="relative h-14 w-full overflow-hidden border-b border-black/5 dark:border-white/10"
                      style={{ backgroundColor: theme.swatch.canvas }}
                    >
                      <svg
                        viewBox="0 0 180 56"
                        className="h-full w-full"
                        aria-hidden="true"
                      >
                        <path
                          d="M 10 42 L 58 42 L 82 20 L 170 20"
                          fill="none"
                          stroke={theme.swatch.line}
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M 30 8 L 82 20 L 122 46 L 166 46"
                          fill="none"
                          stroke={theme.swatch.accent}
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <circle cx="58" cy="42" r="4" fill={theme.swatch.surface} stroke={theme.swatch.line} strokeWidth="2" />
                        <circle cx="82" cy="20" r="5" fill={theme.swatch.surface} stroke={theme.swatch.text} strokeWidth="2" />
                        <circle cx="122" cy="46" r="3.5" fill={theme.swatch.surface} stroke={theme.swatch.accent} strokeWidth="2" />
                      </svg>
                      {selected && (
                        <span
                          className="absolute top-2 right-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-white shadow-sm"
                          style={{ backgroundColor: theme.swatch.accent }}
                        >
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>

                    <div className="space-y-0.5 px-3 py-2.5">
                      <div
                        className="flex items-center justify-between gap-2 text-xs font-semibold"
                        style={{ color: theme.swatch.text }}
                      >
                        <span className="truncate">{theme.name}</span>
                        <span className="text-[10px] font-normal opacity-65 shrink-0">
                          {theme.isDark ? '深色' : '淺色'}
                        </span>
                      </div>
                      <p
                        className="line-clamp-1 text-[11px] opacity-70"
                        style={{ color: theme.swatch.text }}
                      >
                        {theme.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. 底圖模式 */}
          <section className="space-y-2.5 border-t border-slate-900/[0.08] pt-4 dark:border-white/10">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <MapIcon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>地圖底圖</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {BASEMAP_SOURCES.map((src) => {
                const active = basemapId === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => onSelectBasemap(src.id)}
                    aria-pressed={active}
                    className={`cursor-pointer rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-sky-500 bg-sky-50/75 text-sky-950 dark:border-sky-400 dark:bg-sky-500/15 dark:text-sky-100'
                        : 'border-slate-900/10 bg-white/60 text-slate-700 hover:bg-white dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="font-medium">{src.label}</div>
                    <p className="mt-0.5 text-[11px] opacity-75">{src.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. 介面與操作 */}
          <section className="space-y-2.5 border-t border-slate-900/[0.08] pt-4 dark:border-white/10">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <Layers className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>操作與圖層偏好</span>
            </div>
            <div className="divide-y divide-slate-900/[0.06] rounded-xl border border-slate-900/10 bg-white/60 dark:divide-white/10 dark:border-white/12 dark:bg-white/[0.04]">
              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                    <Grid className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                    <span>50m 網格吸附</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    放置或拖曳車站時自動對齊 50 公尺網格
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={snapToGrid}
                  onChange={onToggleSnapToGrid}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-sky-600"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    減少介面動態效果
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    停用主畫面縮放與面板彈入動畫，降低視覺干擾
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={reducedMotion}
                  onChange={onToggleReducedMotion}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-sky-600"
                />
              </label>

              {LAYER_OPTIONS.map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.desc}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={layerVisibility[item.key]}
                    onChange={() => onToggleLayer(item.key)}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-sky-600"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* 極簡頁尾署名（無任何提示） */}
          <div className="flex items-center justify-center border-t border-slate-900/[0.06] pt-3.5 dark:border-white/10">
            <span
              onClick={handleSecretFooterTap}
              className={`font-mono-tabular select-none text-[10px] tracking-[0.22em] cursor-default ${
                adminModeActive
                  ? 'text-emerald-600/70 dark:text-emerald-400/70'
                  : 'text-slate-400/70 dark:text-slate-500/70'
              }`}
            >
              METROFORGE · BUILD 2026
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
