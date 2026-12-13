import { requireOptionalNativeModule } from "expo-modules-core";

export interface EqBandCapability {
  index: number;
  centerHz: number;
  minDb: number;
  maxDb: number;
}

export interface AudioFxCapabilities {
  supported: boolean;
  bassSupported?: boolean;
  loudnessSupported?: boolean;
  bands: EqBandCapability[];
}

export interface StoryCardParams {
  title: string;
  artist: string;
  lyricQuote?: string;
  coverUrl?: string | null;
  primaryHex?: string;
  secondaryHex?: string;
  destUri: string;
}

interface KuroAudioFxNative {
  getCapabilitiesAsync(): Promise<AudioFxCapabilities>;
  applyEqAsync(
    enabled: boolean,
    bandDbs: number[],
    bassStrength: number,
    loudnessMb: number
  ): Promise<boolean>;
  renderStoryCardAsync?: (params: StoryCardParams) => Promise<string>;
  shareImageUriAsync?: (contentUri: string, caption: string) => Promise<boolean>;
  downloadChunkedAsync?: (params: {
    url: string;
    destUri: string;
    totalBytes: number;
    headers?: Record<string, string>;
  }) => Promise<boolean>;
}

const nativeMod = requireOptionalNativeModule<KuroAudioFxNative>("KuroAudioFx");

export function hasNativeAudioFx(): boolean {
  return nativeMod !== null;
}

export async function getAudioFxCapabilities(): Promise<AudioFxCapabilities> {
  if (!nativeMod) return { supported: false, bands: [] };
  try {
    return await nativeMod.getCapabilitiesAsync();
  } catch {
    return { supported: false, bands: [] };
  }
}

export async function applyNativeEq(
  enabled: boolean,
  bandDbs: number[],
  bassStrength: number,
  loudnessMb: number
): Promise<boolean> {
  if (!nativeMod) return false;
  try {
    return await nativeMod.applyEqAsync(enabled, bandDbs, bassStrength, loudnessMb);
  } catch {
    return false;
  }
}

export async function renderNativeStoryCard(
  params: StoryCardParams
): Promise<string | null> {
  if (!nativeMod?.renderStoryCardAsync) return null;
  try {
    return await nativeMod.renderStoryCardAsync(params);
  } catch {
    return null;
  }
}

export async function shareNativeImageUri(
  contentUri: string,
  caption: string
): Promise<boolean> {
  if (!nativeMod?.shareImageUriAsync) return false;
  try {
    return await nativeMod.shareImageUriAsync(contentUri, caption);
  } catch {
    return false;
  }
}

export async function downloadChunkedNative(params: {
  url: string;
  destUri: string;
  totalBytes: number;
  headers?: Record<string, string>;
}): Promise<boolean> {
  if (!nativeMod?.downloadChunkedAsync) return false;
  try {
    return await nativeMod.downloadChunkedAsync(params);
  } catch {
    return false;
  }
}
