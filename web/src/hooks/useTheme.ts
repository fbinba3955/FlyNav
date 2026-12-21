import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AppearanceConfigDTO,
  BackgroundType,
  ThemeId,
} from '../../../shared/types';
import { api } from '../lib/api';

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  enName: string;
  mode: 'light' | 'dark';
  swatches: [string, string, string];
}

export interface PresetGradient {
  id: string;
  name: string;
  enName: string;
  css: string;
  preview: string;
  recommendedMode: 'light' | 'dark';
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'obsidian',
    name: '曜石黑',
    enName: 'Obsidian',
    mode: 'dark',
    swatches: ['#080A0F', '#161A25', '#818CF8'],
  },
  {
    id: 'porcelain',
    name: '晨曦浅白',
    enName: 'Porcelain',
    mode: 'light',
    swatches: ['#F4F6F9', '#FFFFFF', '#0EA5E9'],
  },
  {
    id: 'linen',
    name: '暖纸奶油',
    enName: 'Warm Linen',
    mode: 'light',
    swatches: ['#F6F1E9', '#FFFDF9', '#B45309'],
  },
  {
    id: 'blackgold',
    name: '黑金奢华',
    enName: 'Black Gold',
    mode: 'dark',
    swatches: ['#070709', '#181512', '#DAB260'],
  },
  {
    id: 'pixel',
    name: '复古像素',
    enName: 'Retro 8-bit',
    mode: 'dark',
    swatches: ['#141229', '#241F4A', '#38F2FF'],
  },
  {
    id: 'sapphire',
    name: '深海蓝光',
    enName: 'Sapphire',
    mode: 'dark',
    swatches: ['#050C1C', '#0D1A36', '#38BDF8'],
  },
  {
    id: 'emerald',
    name: '翡翠极客',
    enName: 'Emerald',
    mode: 'dark',
    swatches: ['#05100D', '#0A1B16', '#34D399'],
  },
];

const AURORA_TWILIGHT_CSS = [
  'radial-gradient(62% 58% at 14% 12%, rgba(16, 185, 129, 0.42), transparent 65%)',
  'radial-gradient(56% 52% at 86% 14%, rgba(99, 102, 241, 0.46), transparent 64%)',
  'radial-gradient(60% 56% at 52% 94%, rgba(14, 165, 233, 0.34), transparent 66%)',
  'linear-gradient(135deg, #060b18 0%, #0d1630 48%, #071421 100%)',
].join(', ');

const ALPINE_MIST_CSS = [
  'radial-gradient(58% 54% at 12% 16%, rgba(125, 211, 252, 0.55), transparent 65%)',
  'radial-gradient(52% 48% at 88% 12%, rgba(167, 243, 208, 0.52), transparent 62%)',
  'radial-gradient(64% 58% at 50% 96%, rgba(199, 210, 254, 0.48), transparent 66%)',
  'linear-gradient(160deg, #eef7fb 0%, #f7fafc 46%, #e7f3f0 100%)',
].join(', ');

const CHAMPAGNE_DUSK_CSS = [
  'radial-gradient(56% 52% at 18% 16%, rgba(245, 158, 11, 0.36), transparent 64%)',
  'radial-gradient(58% 54% at 84% 20%, rgba(244, 114, 182, 0.34), transparent 62%)',
  'radial-gradient(64% 54% at 50% 96%, rgba(217, 119, 6, 0.24), transparent 68%)',
  'linear-gradient(145deg, #161015 0%, #24181c 48%, #120d14 100%)',
].join(', ');

const CYBER_OCEAN_CSS = [
  'radial-gradient(54% 50% at 14% 18%, rgba(34, 211, 238, 0.42), transparent 62%)',
  'radial-gradient(56% 52% at 86% 16%, rgba(168, 85, 247, 0.42), transparent 62%)',
  'radial-gradient(62% 54% at 48% 92%, rgba(37, 99, 235, 0.38), transparent 66%)',
  'linear-gradient(140deg, #04091a 0%, #081533 50%, #0d0b24 100%)',
].join(', ');

const SAGE_MORNING_CSS = [
  'radial-gradient(58% 56% at 14% 14%, rgba(134, 239, 172, 0.42), transparent 64%)',
  'radial-gradient(56% 52% at 88% 18%, rgba(253, 230, 138, 0.44), transparent 64%)',
  'radial-gradient(64% 56% at 50% 96%, rgba(167, 243, 208, 0.38), transparent 66%)',
  'linear-gradient(155deg, #f5f2e8 0%, #f1f6ef 52%, #ebe7da 100%)',
].join(', ');

export const PRESET_GRADIENTS: PresetGradient[] = [
  {
    id: 'aurora-twilight',
    name: '极光暮色',
    enName: 'Aurora Twilight',
    recommendedMode: 'dark',
    css: AURORA_TWILIGHT_CSS,
    preview: AURORA_TWILIGHT_CSS,
  },
  {
    id: 'alpine-mist',
    name: '晨雾雪山',
    enName: 'Alpine Mist',
    recommendedMode: 'light',
    css: ALPINE_MIST_CSS,
    preview: ALPINE_MIST_CSS,
  },
  {
    id: 'champagne-dusk',
    name: '香槟晚霞',
    enName: 'Champagne Dusk',
    recommendedMode: 'dark',
    css: CHAMPAGNE_DUSK_CSS,
    preview: CHAMPAGNE_DUSK_CSS,
  },
  {
    id: 'cyber-ocean',
    name: '深海流光',
    enName: 'Cyber Ocean',
    recommendedMode: 'dark',
    css: CYBER_OCEAN_CSS,
    preview: CYBER_OCEAN_CSS,
  },
  {
    id: 'sage-morning',
    name: '森系晨露',
    enName: 'Sage Morning',
    recommendedMode: 'light',
    css: SAGE_MORNING_CSS,
    preview: SAGE_MORNING_CSS,
  },
];

export const DEFAULT_APPEARANCE: AppearanceConfigDTO = {
  theme: 'obsidian',
  backgroundType: 'none',
  backgroundValue: '',
  backgroundBlur: 6,
  backgroundDim: 28,
  cardOpacity: 82,
};

const STORAGE_KEY = 'flynav_appearance_v1';

const VALID_THEME_IDS = new Set<ThemeId>(THEMES.map((t) => t.id));
const VALID_BG_TYPES = new Set<BackgroundType>(['none', 'image', 'gradient']);

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as ThemeId);
}

export function getThemeMeta(themeId: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === themeId) ?? THEMES[0];
}

export function resolvePresetGradient(value: string): PresetGradient | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return PRESET_GRADIENTS.find(
    (g) => g.id === trimmed || g.css === trimmed || g.preview === trimmed,
  );
}

export function normalizeAppearance(
  raw?: Partial<AppearanceConfigDTO> | null,
  fallback: AppearanceConfigDTO = DEFAULT_APPEARANCE,
): AppearanceConfigDTO {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }

  const theme = isValidThemeId(raw.theme) ? raw.theme : fallback.theme;
  const backgroundType =
    typeof raw.backgroundType === 'string' &&
    VALID_BG_TYPES.has(raw.backgroundType as BackgroundType)
      ? (raw.backgroundType as BackgroundType)
      : fallback.backgroundType;
  const backgroundValue =
    typeof raw.backgroundValue === 'string'
      ? raw.backgroundValue.trim()
      : fallback.backgroundValue;

  return {
    theme,
    backgroundType,
    backgroundValue,
    backgroundBlur: clamp(
      typeof raw.backgroundBlur === 'number'
        ? raw.backgroundBlur
        : fallback.backgroundBlur,
      0,
      24,
    ),
    backgroundDim: clamp(
      typeof raw.backgroundDim === 'number'
        ? raw.backgroundDim
        : fallback.backgroundDim,
      0,
      80,
    ),
    cardOpacity: clamp(
      typeof raw.cardOpacity === 'number'
        ? raw.cardOpacity
        : fallback.cardOpacity,
      45,
      100,
    ),
  };
}

function areAppearancesEqual(
  a: AppearanceConfigDTO,
  b: AppearanceConfigDTO,
): boolean {
  return (
    a.theme === b.theme &&
    a.backgroundType === b.backgroundType &&
    a.backgroundValue === b.backgroundValue &&
    a.backgroundBlur === b.backgroundBlur &&
    a.backgroundDim === b.backgroundDim &&
    a.cardOpacity === b.cardOpacity
  );
}

interface StoredAppearancePayload extends Partial<AppearanceConfigDTO> {
  __source?: 'site' | 'local';
}

function readLocalOverride(): Partial<AppearanceConfigDTO> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAppearancePayload | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.__source === 'site') return null;

    const patch: Partial<AppearanceConfigDTO> = {};
    if (isValidThemeId(parsed.theme)) patch.theme = parsed.theme;
    if (
      typeof parsed.backgroundType === 'string' &&
      VALID_BG_TYPES.has(parsed.backgroundType as BackgroundType)
    ) {
      patch.backgroundType = parsed.backgroundType as BackgroundType;
    }
    if (typeof parsed.backgroundValue === 'string') {
      patch.backgroundValue = parsed.backgroundValue;
    }
    if (typeof parsed.backgroundBlur === 'number') {
      patch.backgroundBlur = clamp(parsed.backgroundBlur, 0, 24);
    }
    if (typeof parsed.backgroundDim === 'number') {
      patch.backgroundDim = clamp(parsed.backgroundDim, 0, 80);
    }
    if (typeof parsed.cardOpacity === 'number') {
      patch.cardOpacity = clamp(parsed.cardOpacity, 45, 100);
    }
    return Object.keys(patch).length > 0 ? patch : null;
  } catch {
    return null;
  }
}

function writeStorageAppearance(
  config: AppearanceConfigDTO,
  source: 'site' | 'local',
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoredAppearancePayload = {
      ...config,
      __source: source,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore private-mode / quota errors gracefully
  }
}

function isSafeImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/')
  );
}

function formatCssBackgroundImage(url: string): string {
  const safe = url.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `url("${safe}")`;
}

export interface ThemeProviderProps {
  siteAppearance?: AppearanceConfigDTO;
  isAdmin: boolean;
  onSiteAppearanceSaved?: (next: AppearanceConfigDTO) => void;
  children: React.ReactNode;
}

export interface ThemeContextValue {
  appearance: AppearanceConfigDTO;
  siteDefault: AppearanceConfigDTO;
  hasLocalOverride: boolean;
  isAdmin: boolean;
  savingSiteDefault: boolean;
  currentTheme: ThemeMeta;
  isLight: boolean;
  hasCustomBackground: boolean;
  themes: ThemeMeta[];
  presetGradients: PresetGradient[];
  updateAppearance: (patch: Partial<AppearanceConfigDTO>) => void;
  resetToSiteDefault: () => void;
  saveAsSiteDefault: () => Promise<AppearanceConfigDTO>;
  toggleLightDark: () => void;
  cycleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const ThemeProvider: React.FC<ThemeProviderProps> = ({
  siteAppearance,
  isAdmin,
  onSiteAppearanceSaved,
  children,
}) => {
  const siteDefault = useMemo(
    () => normalizeAppearance(siteAppearance, DEFAULT_APPEARANCE),
    [siteAppearance],
  );

  const [localOverride, setLocalOverride] =
    useState<Partial<AppearanceConfigDTO> | null>(() => readLocalOverride());
  const [savingSiteDefault, setSavingSiteDefault] = useState(false);

  const lastDarkThemeRef = useRef<ThemeId>('obsidian');
  const lastLightThemeRef = useRef<ThemeId>('porcelain');

  const appearance = useMemo<AppearanceConfigDTO>(() => {
    if (!localOverride) return siteDefault;
    return normalizeAppearance({ ...siteDefault, ...localOverride }, siteDefault);
  }, [siteDefault, localOverride]);

  const currentTheme = useMemo(
    () => getThemeMeta(appearance.theme),
    [appearance.theme],
  );
  const isLight = currentTheme.mode === 'light';

  const hasLocalOverride = useMemo(
    () => localOverride !== null && !areAppearancesEqual(appearance, siteDefault),
    [localOverride, appearance, siteDefault],
  );

  useEffect(() => {
    if (currentTheme.mode === 'light') {
      lastLightThemeRef.current = currentTheme.id;
    } else {
      lastDarkThemeRef.current = currentTheme.id;
    }
  }, [currentTheme]);

  // Keep Anti-FOUC cache synced with siteDefault whenever there is no local override
  useEffect(() => {
    if (localOverride === null) {
      writeStorageAppearance(siteDefault, 'site');
    }
  }, [siteDefault, localOverride]);

  const backgroundMediaStyle = useMemo<React.CSSProperties | null>(() => {
    if (appearance.backgroundType === 'image') {
      const url = appearance.backgroundValue.trim();
      if (!isSafeImageUrl(url)) return null;
      return {
        backgroundImage: formatCssBackgroundImage(url),
      };
    }

    if (appearance.backgroundType === 'gradient') {
      const preset = resolvePresetGradient(appearance.backgroundValue);
      if (preset) {
        return { backgroundImage: preset.css };
      }
      const rawVal = appearance.backgroundValue.trim();
      if (rawVal.includes('gradient(')) {
        return { backgroundImage: rawVal };
      }
      return { backgroundImage: PRESET_GRADIENTS[0].css };
    }

    return null;
  }, [appearance.backgroundType, appearance.backgroundValue]);

  const hasCustomBackground = backgroundMediaStyle !== null;

  // Synchronize HTML dataset, light/dark classes, and dynamic glass CSS variables
  useIsomorphicLayoutEffect(() => {
    const el = document.documentElement;
    el.dataset.theme = appearance.theme;
    el.dataset.hasBg = hasCustomBackground ? 'true' : 'false';
    el.classList.toggle('light', isLight);
    el.classList.toggle('dark', !isLight);

    el.style.setProperty('--flynav-bg-blur', `${appearance.backgroundBlur}px`);
    el.style.setProperty(
      '--flynav-bg-dim',
      String(Number((appearance.backgroundDim / 100).toFixed(3))),
    );
    el.style.setProperty(
      '--flynav-card-alpha',
      String(Number((appearance.cardOpacity / 100).toFixed(3))),
    );
  }, [
    appearance.theme,
    appearance.backgroundBlur,
    appearance.backgroundDim,
    appearance.cardOpacity,
    hasCustomBackground,
    isLight,
  ]);

  const updateAppearance = useCallback(
    (patch: Partial<AppearanceConfigDTO>) => {
      setLocalOverride((prev) => {
        const current = prev
          ? normalizeAppearance({ ...siteDefault, ...prev }, siteDefault)
          : siteDefault;
        const next = normalizeAppearance({ ...current, ...patch }, current);
        writeStorageAppearance(next, 'local');
        return next;
      });
    },
    [siteDefault],
  );

  const resetToSiteDefault = useCallback(() => {
    setLocalOverride(null);
    writeStorageAppearance(siteDefault, 'site');
  }, [siteDefault]);

  const saveAsSiteDefault = useCallback(async (): Promise<AppearanceConfigDTO> => {
    setSavingSiteDefault(true);
    try {
      const cleanPayload: AppearanceConfigDTO = normalizeAppearance(appearance);
      const updated = await api.updateSettings({ appearance: cleanPayload });
      const saved = normalizeAppearance(
        updated?.appearance ?? cleanPayload,
        cleanPayload,
      );
      setLocalOverride(null);
      writeStorageAppearance(saved, 'site');
      onSiteAppearanceSaved?.(saved);
      return saved;
    } finally {
      setSavingSiteDefault(false);
    }
  }, [appearance, onSiteAppearanceSaved]);

  const toggleLightDark = useCallback(() => {
    const nextTheme = isLight
      ? lastDarkThemeRef.current || 'obsidian'
      : lastLightThemeRef.current || 'porcelain';
    updateAppearance({ theme: nextTheme });
  }, [isLight, updateAppearance]);

  const cycleTheme = useCallback(() => {
    const idx = THEMES.findIndex((t) => t.id === appearance.theme);
    const next = THEMES[(idx + 1) % THEMES.length] ?? THEMES[0];
    updateAppearance({ theme: next.id });
  }, [appearance.theme, updateAppearance]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      appearance,
      siteDefault,
      hasLocalOverride,
      isAdmin,
      savingSiteDefault,
      currentTheme,
      isLight,
      hasCustomBackground,
      themes: THEMES,
      presetGradients: PRESET_GRADIENTS,
      updateAppearance,
      resetToSiteDefault,
      saveAsSiteDefault,
      toggleLightDark,
      cycleTheme,
    }),
    [
      appearance,
      siteDefault,
      hasLocalOverride,
      isAdmin,
      savingSiteDefault,
      currentTheme,
      isLight,
      hasCustomBackground,
      updateAppearance,
      resetToSiteDefault,
      saveAsSiteDefault,
      toggleLightDark,
      cycleTheme,
    ],
  );

  return React.createElement(
    ThemeContext.Provider,
    { value },
    hasCustomBackground && backgroundMediaStyle
      ? React.createElement(
          'div',
          { className: 'flynav-bg-layer', 'aria-hidden': 'true' },
          React.createElement('div', {
            className: 'flynav-bg-media',
            style: backgroundMediaStyle,
          }),
          React.createElement('div', { className: 'flynav-bg-scrim' }),
        )
      : null,
    React.createElement('div', { className: 'flynav-app-layer' }, children),
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
