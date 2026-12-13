import type { ConfigContext, ExpoConfig } from "expo/config";

export type KuroAppVariant = "selfhosted" | "standalone";

const DEFAULT_VARIANT: KuroAppVariant = "standalone";

export default (_ctx: ConfigContext): ExpoConfig => {
  const rawVariant = process.env.KURO_APP_VARIANT?.trim().toLowerCase();
  const appVariant: KuroAppVariant =
    rawVariant === "standalone" || rawVariant === "ytm-standalone"
      ? "standalone"
      : rawVariant === "selfhosted"
        ? "selfhosted"
        : DEFAULT_VARIANT;

  const isStandalone = appVariant === "standalone";
  const projectId = process.env.EXPO_PROJECT_ID?.trim() || undefined;
  const owner = process.env.EXPO_OWNER?.trim() || undefined;
  const updatesUrl =
    process.env.EXPO_UPDATES_URL?.trim() ||
    (projectId ? `https://u.expo.dev/${projectId}` : undefined);

  const bundleId =
    process.env.EXPO_BUNDLE_ID?.trim() ||
    (isStandalone ? "app.kuromusic.ytm" : "app.kuromusic.mobile");
  const telemetryUrl =
    process.env.KURO_TELEMETRY_URL?.trim() ||
    process.env.EXPO_PUBLIC_TELEMETRY_URL?.trim() ||
    undefined;

  return {
    name: isStandalone ? "Kuro YT Music" : "Kuro Music",
    slug: isStandalone ? "kuro-yt-music" : "kuro-music",
    version: "1.0.0",
    orientation: "portrait",
    scheme: isStandalone ? "kuroytm" : "kuromusic",
    icon: "./assets/icon.png",
    userInterfaceStyle: "dark",
    backgroundColor: "#09090B",
    splash: {
      image: "./assets/splash-icon.png",
      resizeMode: "contain",
      backgroundColor: "#09090B",
    },
    newArchEnabled: false,
    runtimeVersion: {
      policy: "appVersion",
    },
    ...(updatesUrl
      ? {
          updates: {
            enabled: true,
            url: updatesUrl,
            checkAutomatically: "ON_LOAD" as const,
            fallbackToCacheTimeout: 3000,
          },
        }
      : {
          updates: {
            enabled: false,
          },
        }),
    ios: {
      supportsTablet: true,
      bundleIdentifier: bundleId,
      infoPlist: {
        UIBackgroundModes: ["audio"],
        ITSAppUsesNonExemptEncryption: false,
        NSAppTransportSecurity: {
          NSAllowsArbitraryLoads: true,
        },
      },
    },
    android: {
      package: bundleId,
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#09090B",
      },
      permissions: [
        "FOREGROUND_SERVICE",
        "FOREGROUND_SERVICE_MEDIA_PLAYBACK",
        "WAKE_LOCK",
        "INTERNET",
        "ACCESS_NETWORK_STATE",
      ],
    },
    plugins: [
      [
        "expo-build-properties",
        {
          android: {
            usesCleartextTraffic: true,
          },
        },
      ],
      "expo-asset",
    ],
    extra: {
      appVariant,
      ...(telemetryUrl ? { telemetryUrl } : {}),
      ...(projectId ? { eas: { projectId } } : {}),
    },
    web: {
      favicon: "./assets/favicon.png",
    },
    ...(owner ? { owner } : {}),
  };
};
