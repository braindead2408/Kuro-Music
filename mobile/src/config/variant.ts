import Constants from "expo-constants";

export type KuroAppVariant = "selfhosted" | "standalone";

export const DEFAULT_APP_VARIANT: KuroAppVariant = "standalone";

const configuredVariant = Constants.expoConfig?.extra?.appVariant;

export const APP_VARIANT: KuroAppVariant =
  configuredVariant === "standalone" || configuredVariant === "selfhosted"
    ? configuredVariant
    : DEFAULT_APP_VARIANT;

export const isStandaloneYtm = APP_VARIANT === "standalone";

const rawTelemetry = Constants.expoConfig?.extra?.telemetryUrl;
export const TELEMETRY_ENDPOINT_URL: string | null =
  typeof rawTelemetry === "string" && rawTelemetry.trim().startsWith("http")
    ? rawTelemetry.trim().replace(/\/+$/, "")
    : null;
