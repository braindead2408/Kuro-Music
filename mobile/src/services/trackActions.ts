import { useAppStore } from "../store/useAppStore";
import type { UnifiedTrack } from "../types/music";

export interface TrackManageOptions {
  onRemovedFromServer?: (track: UnifiedTrack) => void;
  onRemovedFromDevice?: (track: UnifiedTrack) => void;
  onCoverUpdated?: (updated: UnifiedTrack) => void;
}

/**
 * Opens the in-app three-dots action sheet (Play Next, Add to Queue, Add to Playlist, Offline / Server).
 */
export function promptTrackManageActions(
  track: UnifiedTrack,
  opts: TrackManageOptions = {}
): void {
  useAppStore.getState().setTrackActionSheet({ track, opts });
}
