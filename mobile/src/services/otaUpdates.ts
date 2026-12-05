import { Alert } from "react-native";
import * as Updates from "expo-updates";

export interface OtaMetadata {
  isEnabled: boolean;
  channel: string;
  runtimeVersion: string;
  updateId: string | null;
  isEmbeddedLaunch: boolean;
  createdAt: string | null;
}

export interface OtaCheckResult {
  status: "disabled" | "up-to-date" | "downloaded" | "error";
  message: string;
}

export function getOtaMetadata(): OtaMetadata {
  return {
    isEnabled: Updates.isEnabled,
    channel: Updates.channel || "embedded",
    runtimeVersion: Updates.runtimeVersion || "1.0.0",
    updateId: Updates.updateId ?? null,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
    createdAt: Updates.createdAt ? Updates.createdAt.toISOString() : null,
  };
}

export async function checkAndFetchOtaUpdate(
  promptOnSuccess = true
): Promise<OtaCheckResult> {
  if (__DEV__ || !Updates.isEnabled) {
    return {
      status: "disabled",
      message: "OTA updates are disabled in local development builds.",
    };
  }

  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) {
      return {
        status: "up-to-date",
        message: "You are running the latest version.",
      };
    }

    const fetchRes = await Updates.fetchUpdateAsync();
    if (!fetchRes.isNew) {
      return {
        status: "up-to-date",
        message: "You are already on the latest downloaded bundle.",
      };
    }

    if (promptOnSuccess) {
      Alert.alert(
        "Update Ready",
        "A new Kuro Music update has been downloaded. Restart now to apply it?",
        [
          { text: "Later", style: "cancel" },
          {
            text: "Restart Now",
            onPress: () => {
              Updates.reloadAsync().catch(() => {});
            },
          },
        ]
      );
    }

    return {
      status: "downloaded",
      message: "Update downloaded and ready to apply.",
    };
  } catch (err) {
    return {
      status: "error",
      message:
        err instanceof Error ? err.message : "Failed to check for OTA updates.",
    };
  }
}

export async function reloadWithUpdate(): Promise<void> {
  await Updates.reloadAsync();
}
