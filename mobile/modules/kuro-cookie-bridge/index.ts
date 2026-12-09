import { requireOptionalNativeModule } from "expo-modules-core";

interface KuroCookieBridgeNative {
  getCookiesAsync(url: string): Promise<string>;
  clearCookiesAsync(): Promise<void>;
}

const native = requireOptionalNativeModule<KuroCookieBridgeNative>("KuroCookieBridge");

export function hasNativeCookieBridge(): boolean {
  return native !== null;
}

export async function getNativeWebViewCookies(url: string): Promise<string | null> {
  if (!native) return null;
  try {
    const raw = await native.getCookiesAsync(url);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export async function clearNativeWebViewCookies(): Promise<void> {
  if (!native) return;
  try {
    await native.clearCookiesAsync();
  } catch {
    // Ignore
  }
}
