import { getColors } from "react-native-image-colors";
import { useAppStore } from "../store/useAppStore";

export type AppThemeId = "obsidian" | "slate" | "crimson" | "emerald";

export interface ThemePreset {
  id: AppThemeId;
  name: string;
  subtitle: string;
  colors: {
    bg: {
      base: string;
      elevated: string;
      elevatedHover: string;
      subtle: string;
    };
    glass: {
      surface: string;
      surfaceStrong: string;
      playerTop: string;
      playerBottom: string;
      border: string;
      borderSubtle: string;
    };
    text: {
      primary: string;
      secondary: string;
      muted: string;
    };
    accent: {
      default: string;
      secondary: string;
      glowSecondary: string;
      success: string;
      warning: string;
      danger: string;
    };
  };
}

const SHARED_TEXT = {
  primary: "#FAFAFA",
  secondary: "#A1A1AA",
  muted: "#71717A",
} as const;

export const THEME_PRESETS: Record<AppThemeId, ThemePreset> = {
  obsidian: {
    id: "obsidian",
    name: "OLED Obsidian",
    subtitle: "True black • Electric violet",
    colors: {
      bg: {
        base: "#09090B",
        elevated: "#131316",
        elevatedHover: "#1A1A1F",
        subtle: "#18181B",
      },
      glass: {
        surface: "rgba(255, 255, 255, 0.06)",
        surfaceStrong: "rgba(255, 255, 255, 0.11)",
        playerTop: "rgba(20, 20, 25, 0.84)",
        playerBottom: "rgba(9, 9, 11, 0.96)",
        border: "rgba(255, 255, 255, 0.11)",
        borderSubtle: "rgba(255, 255, 255, 0.06)",
      },
      text: { ...SHARED_TEXT },
      accent: {
        default: "#8B5CF6",
        secondary: "#38BDF8",
        glowSecondary: "#1E1B4B",
        success: "#22C55E",
        warning: "#F59E0B",
        danger: "#EF4444",
      },
    },
  },
  slate: {
    id: "slate",
    name: "Midnight Slate",
    subtitle: "Deep navy • Sky blue",
    colors: {
      bg: {
        base: "#070D19",
        elevated: "#0F172A",
        elevatedHover: "#17233C",
        subtle: "#131D33",
      },
      glass: {
        surface: "rgba(148, 163, 184, 0.09)",
        surfaceStrong: "rgba(148, 163, 184, 0.16)",
        playerTop: "rgba(15, 23, 42, 0.86)",
        playerBottom: "rgba(7, 13, 25, 0.96)",
        border: "rgba(148, 163, 184, 0.16)",
        borderSubtle: "rgba(148, 163, 184, 0.08)",
      },
      text: { ...SHARED_TEXT, secondary: "#94A3B8", muted: "#64748B" },
      accent: {
        default: "#38BDF8",
        secondary: "#818CF8",
        glowSecondary: "#0C2D48",
        success: "#22C55E",
        warning: "#F59E0B",
        danger: "#EF4444",
      },
    },
  },
  crimson: {
    id: "crimson",
    name: "Crimson Noir",
    subtitle: "Charcoal rose • Warm crimson",
    colors: {
      bg: {
        base: "#0C080A",
        elevated: "#181014",
        elevatedHover: "#22161C",
        subtle: "#1E1318",
      },
      glass: {
        surface: "rgba(255, 228, 235, 0.07)",
        surfaceStrong: "rgba(255, 228, 235, 0.13)",
        playerTop: "rgba(24, 16, 20, 0.86)",
        playerBottom: "rgba(12, 8, 10, 0.96)",
        border: "rgba(255, 228, 235, 0.12)",
        borderSubtle: "rgba(255, 228, 235, 0.07)",
      },
      text: { ...SHARED_TEXT, secondary: "#B8A6AE", muted: "#7C6A72" },
      accent: {
        default: "#F43F5E",
        secondary: "#FB7185",
        glowSecondary: "#3F0F1C",
        success: "#22C55E",
        warning: "#F59E0B",
        danger: "#EF4444",
      },
    },
  },
  emerald: {
    id: "emerald",
    name: "Emerald Studio",
    subtitle: "Forest obsidian • Studio mint",
    colors: {
      bg: {
        base: "#060F0C",
        elevated: "#0E1D17",
        elevatedHover: "#152820",
        subtle: "#11221B",
      },
      glass: {
        surface: "rgba(209, 250, 229, 0.07)",
        surfaceStrong: "rgba(209, 250, 229, 0.13)",
        playerTop: "rgba(14, 29, 23, 0.86)",
        playerBottom: "rgba(6, 15, 12, 0.96)",
        border: "rgba(209, 250, 229, 0.12)",
        borderSubtle: "rgba(209, 250, 229, 0.07)",
      },
      text: { ...SHARED_TEXT, secondary: "#9BB5AB", muted: "#648276" },
      accent: {
        default: "#10B981",
        secondary: "#34D399",
        glowSecondary: "#0A2E22",
        success: "#22C55E",
        warning: "#F59E0B",
        danger: "#EF4444",
      },
    },
  },
};

export const THEME_LIST: ThemePreset[] = [
  THEME_PRESETS.obsidian,
  THEME_PRESETS.slate,
  THEME_PRESETS.crimson,
  THEME_PRESETS.emerald,
];

const SHARED_METRICS = {
  spacing: {
    xs: 4,
    sm: 8,
    md: 14,
    lg: 20,
    xl: 28,
    xxl: 36,
  },
  radius: {
    sm: 8,
    md: 14,
    lg: 20,
    xl: 28,
    pill: 999,
  },
  typography: {
    h1: { fontSize: 28, fontWeight: "700" as const, letterSpacing: -0.6 },
    h2: { fontSize: 20, fontWeight: "700" as const, letterSpacing: -0.3 },
    h3: { fontSize: 16, fontWeight: "600" as const, letterSpacing: -0.2 },
    body: { fontSize: 14, fontWeight: "500" as const },
    caption: { fontSize: 12, fontWeight: "500" as const },
    micro: { fontSize: 10, fontWeight: "700" as const, letterSpacing: 0.6 },
  },
} as const;

export const theme = {
  ...THEME_PRESETS.obsidian,
  ...SHARED_METRICS,
} as const;

export function getThemeTokens(themeId?: AppThemeId | null) {
  const preset = (themeId && THEME_PRESETS[themeId]) || THEME_PRESETS.obsidian;
  return {
    ...preset,
    ...SHARED_METRICS,
  };
}

export function useTheme() {
  const themeId = useAppStore((s) => s.themeId);
  return getThemeTokens(themeId);
}

export interface AmbientPalette {
  primary: string;
  secondary: string;
}

const FALLBACK_PALETTE: AmbientPalette = {
  primary: "#8B5CF6",
  secondary: "#1E1B4B",
};

const paletteCache = new Map<string, AmbientPalette>();

/**
 * Extracts vibrant ambient gradient colors from the active album artwork
 * for the OLED Now Playing backdrop, with caching & safe fallback.
 */
export async function extractAmbientPalette(imageUrl?: string | null): Promise<AmbientPalette> {
  if (!imageUrl) {
    return FALLBACK_PALETTE;
  }
  const cached = paletteCache.get(imageUrl);
  if (cached) {
    return cached;
  }

  try {
    const res = await getColors(imageUrl, {
      fallback: FALLBACK_PALETTE.primary,
      cache: true,
      key: imageUrl,
    });

    let palette: AmbientPalette = FALLBACK_PALETTE;
    if (res.platform === "android") {
      palette = {
        primary: res.vibrant || res.dominant || FALLBACK_PALETTE.primary,
        secondary: res.darkVibrant || res.darkMuted || FALLBACK_PALETTE.secondary,
      };
    } else if (res.platform === "ios") {
      palette = {
        primary: res.primary || res.detail || FALLBACK_PALETTE.primary,
        secondary: res.background || res.secondary || FALLBACK_PALETTE.secondary,
      };
    } else if (res.platform === "web") {
      palette = {
        primary: res.vibrant || res.dominant || FALLBACK_PALETTE.primary,
        secondary: res.darkVibrant || FALLBACK_PALETTE.secondary,
      };
    }

    paletteCache.set(imageUrl, palette);
    return palette;
  } catch {
    return FALLBACK_PALETTE;
  }
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value.toFixed(value >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}
