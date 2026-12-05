import { getActiveProfile, useAppStore } from "../store/useAppStore";
import type { JamRoomState, UnifiedTrack } from "../types/music";
import { audioPlayer } from "./audioPlayer";

class JamClient {
  private ws: WebSocket | null = null;
  private isApplyingRemote = false;

  connect(roomCode: string): void {
    this.disconnect();
    const profile = getActiveProfile();
    if (!profile) return;

    const wsBase = profile.url.replace(/^http/i, "ws");
    const url = `${wsBase}/ws/jam/${roomCode.toUpperCase().trim()}?token=${encodeURIComponent(
      profile.accessToken
    )}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data) as JamRoomState & { type?: string };
        if (data.type === "state_sync") {
          useAppStore.getState().setJamRoom(data);
          await this.applyRemoteState(data);
        }
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
      }
    };
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    useAppStore.getState().setJamRoom(null);
  }

  private async applyRemoteState(state: JamRoomState): Promise<void> {
    if (!state.current_track || this.isApplyingRemote) return;
    this.isApplyingRemote = true;
    try {
      const active = useAppStore.getState().currentTrack;
      const queue = state.queue.length > 0 ? state.queue : [state.current_track];
      if (!active || active.key !== state.current_track.key) {
        await audioPlayer.playQueue(queue, state.queue_index || 0);
        if (state.position_sec > 2) {
          await audioPlayer.seekTo(state.position_sec);
        }
      }
      if (!state.is_playing) {
        await audioPlayer.togglePlayPause(true);
      }
    } finally {
      this.isApplyingRemote = false;
    }
  }

  send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  playTrack(track: UnifiedTrack, queue?: UnifiedTrack[], index = 0): void {
    this.send({ type: "play_track", track, queue, index });
  }

  addToQueue(track: UnifiedTrack): void {
    this.send({ type: "add_to_queue", track });
  }

  togglePlay(isPlaying: boolean): void {
    this.send({ type: isPlaying ? "pause" : "resume" });
  }

  seek(positionSec: number): void {
    this.send({ type: "seek", position_sec: positionSec });
  }

  next(): void {
    this.send({ type: "skip_next" });
  }

  previous(): void {
    this.send({ type: "skip_prev" });
  }
}

export const jamClient = new JamClient();
