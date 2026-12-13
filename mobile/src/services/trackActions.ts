import { Alert } from "react-native";
import { kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { useAppStore } from "../store/useAppStore";
import type { UnifiedTrack } from "../types/music";
import { offlineManager } from "./offlineManager";

interface TrackManageOptions {
  onRemovedFromServer?: (track: UnifiedTrack) => void;
  onRemovedFromDevice?: (track: UnifiedTrack) => void;
  onCoverUpdated?: (updated: UnifiedTrack) => void;
}

/**
 * Presents per-account track management actions:
 * Remove from Device, Remove from Server, Remove from Both, and Fetch HD Cover.
 */
export function promptTrackManageActions(
  track: UnifiedTrack,
  opts: TrackManageOptions = {}
): void {
  const isDownloaded = Boolean(useAppStore.getState().downloads[track.key]);
  const hasServerTrack = !isStandaloneYtm && Boolean(track.trackId);

  const buttons: {
    text: string;
    style?: "default" | "cancel" | "destructive";
    onPress?: () => void;
  }[] = [];

  if (hasServerTrack && track.trackId) {
    const tid = track.trackId;
    buttons.push({
      text: "Fetch HD Cover",
      onPress: async () => {
        try {
          const updated = await kuroApi.refreshTrackHdCover(tid);
          const curr = useAppStore.getState().currentTrack;
          if (curr?.key === updated.key) {
            useAppStore.getState().setCurrentTrack(updated);
          }
          opts.onCoverUpdated?.(updated);
          Alert.alert("Cover Updated", "Fetched HD album artwork.");
        } catch {
          Alert.alert("Cover Update Failed", "Could not fetch HD cover art.");
        }
      },
    });
  }

  if (isDownloaded) {
    buttons.push({
      text: "Remove from Device",
      style: "destructive",
      onPress: async () => {
        await offlineManager.removeDownload(track.key);
        opts.onRemovedFromDevice?.(track);
      },
    });
  }

  if (hasServerTrack && track.trackId) {
    const tid = track.trackId;
    buttons.push({
      text: "Remove from Server",
      style: "destructive",
      onPress: async () => {
        try {
          await kuroApi.removeTrackFromServer(tid);
          opts.onRemovedFromServer?.(track);
        } catch {
          Alert.alert("Remove Failed", "Could not remove track from server.");
        }
      },
    });
  }

  if (isDownloaded && hasServerTrack && track.trackId) {
    const tid = track.trackId;
    buttons.push({
      text: "Remove from Server & Device",
      style: "destructive",
      onPress: async () => {
        try {
          await offlineManager.removeDownload(track.key);
          await kuroApi.removeTrackFromServer(tid);
          opts.onRemovedFromDevice?.(track);
          opts.onRemovedFromServer?.(track);
        } catch {
          Alert.alert("Remove Failed", "Could not remove track from server.");
        }
      },
    });
  }

  buttons.push({ text: "Cancel", style: "cancel" });

  Alert.alert(track.title, track.artist, buttons);
}
