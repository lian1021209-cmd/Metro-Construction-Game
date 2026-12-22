export type AppThemeId =
  | 'paper'
  | 'midnight'
  | 'blueprint'
  | 'vintage'
  | 'emerald'
  | 'carbon';

export interface AppThemeSpec {
  id: AppThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  /** Preview swatch colors for the Settings picker */
  swatch: {
    canvas: string;
    surface: string;
    accent: string;
    line: string;
    text: string;
  };
}

export const APP_THEMES: ReadonlyArray<AppThemeSpec> = [
  {
    id: 'paper',
    name: '極簡白晝',
    subtitle: '預設明亮畫布，清爽俐落適合日常規劃',
    isDark: false,
    swatch: {
      canvas: '#faf9f5',
      surface: '#ffffff',
      accent: '#0284c7',
      line: '#e60012',
      text: '#0f172a',
    },
  },
  {
    id: 'midnight',
    name: '深夜鐵道',
    subtitle: '沉穩深藍夜間調色，突顯發光軌道與列車',
    isDark: true,
    swatch: {
      canvas: '#0b1220',
      surface: '#111b2e',
      accent: '#38bdf8',
      line: '#22c55e',
      text: '#e2e8f0',
    },
  },
  {
    id: 'blueprint',
    name: '工程藍圖',
    subtitle: '普魯士藍建築製圖風格，冰藍細線高對比',
    isDark: true,
    swatch: {
      canvas: '#0c2340',
      surface: '#123156',
      accent: '#60a5fa',
      line: '#f8fafc',
      text: '#e0f2fe',
    },
  },
  {
    id: 'vintage',
    name: '復古紙圖',
    subtitle: '溫潤典藏羊皮紙色調，呈現老地鐵圖質感',
    isDark: false,
    swatch: {
      canvas: '#f3ede1',
      surface: '#fbf7ef',
      accent: '#b45309',
      line: '#991b1b',
      text: '#2c221b',
    },
  },
  {
    id: 'emerald',
    name: '森林規劃',
    subtitle: '低飽和灰綠護眼配色，適合長時間細調路線',
    isDark: false,
    swatch: {
      canvas: '#eef3ef',
      surface: '#f8fbf9',
      accent: '#059669',
      line: '#0d9488',
      text: '#132a1f',
    },
  },
  {
    id: 'carbon',
    name: '曜黑中控',
    subtitle: '極致碳黑行控中心風格，琥珀金高辨識強調色',
    isDark: true,
    swatch: {
      canvas: '#09090b',
      surface: '#18181b',
      accent: '#f59e0b',
      line: '#38bdf8',
      text: '#f4f4f5',
    },
  },
];

export const APP_THEME_STORAGE_KEY = 'metroforge_ui_theme_v1';
export const REDUCED_MOTION_STORAGE_KEY = 'metroforge_reduced_motion_v1';

export function normalizeAppThemeId(raw: unknown): AppThemeId {
  if (
    raw === 'paper' ||
    raw === 'midnight' ||
    raw === 'blueprint' ||
    raw === 'vintage' ||
    raw === 'emerald' ||
    raw === 'carbon'
  ) {
    return raw;
  }
  return 'paper';
}

export function getThemeSpec(id: AppThemeId): AppThemeSpec {
  return APP_THEMES.find((t) => t.id === id) ?? APP_THEMES[0];
}

export function loadSavedThemeId(): AppThemeId {
  try {
    return normalizeAppThemeId(window.localStorage.getItem(APP_THEME_STORAGE_KEY));
  } catch {
    return 'paper';
  }
}

export function saveThemeId(id: AppThemeId): void {
  try {
    window.localStorage.setItem(APP_THEME_STORAGE_KEY, id);
  } catch {
    // 忽略儲存空間受限錯誤
  }
}

export function loadSavedReducedMotion(): boolean {
  try {
    return window.localStorage.getItem(REDUCED_MOTION_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveReducedMotion(enabled: boolean): void {
  try {
    window.localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略儲存空間受限錯誤
  }
}

export function applyAppThemeToDocument(themeId: AppThemeId, reducedMotion: boolean): void {
  const spec = getThemeSpec(themeId);
  const root = document.documentElement;
  root.setAttribute('data-mf-theme', spec.id);
  root.classList.toggle('dark', spec.isDark);
  root.setAttribute('data-mf-reduced-motion', reducedMotion ? 'true' : 'false');
}
