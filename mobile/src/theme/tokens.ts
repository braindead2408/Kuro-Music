import { getColors } from "react-native-image-colors";

export const theme = {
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
      border: "rgba(255, 255, 255, 0.10)",
      borderSubtle: "rgba(255, 255, 255, 0.06)",
    },
    text: {
      primary: "#FAFAFA",
      secondary: "#A1A1AA",
      muted: "#71717A",
    },
    accent: {
      default: "#8B5CF6",
      secondary: "#38BDF8",
      success: "#22C55E",
      warning: "#F59E0B",
      danger: "#EF4444",
    },
  },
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
