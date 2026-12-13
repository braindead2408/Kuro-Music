import Constants from "expo-constants";

export type KuroAppVariant = "selfhosted" | "standalone";

export const DEFAULT_APP_VARIANT: KuroAppVariant = "selfhosted";

const configuredVariant = Constants.expoConfig?.extra?.appVariant;

export const APP_VARIANT: KuroAppVariant =
  configuredVariant === "standalone" || configuredVariant === "selfhosted"
    ? configuredVariant
    : DEFAULT_APP_VARIANT;

export const isStandaloneYtm = APP_VARIANT === "standalone";
