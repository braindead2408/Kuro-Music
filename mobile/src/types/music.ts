export type TrackSourceType = "local" | "ytm";

export type QualityPreset = "original" | "medium" | "low";

export type SearchFilter = "all" | "local" | "ytm" | "downloaded";

export interface UserProfile {
  id: string;
  username: string;
  role: "admin" | "user";
  created_at: string;
}

export interface ServerProfile {
  id: string;
  name: string;
  url: string; // e.g., https://music.yourdomain.com or resolved Quick Tunnel URL
  discoveryUrl?: string | null; // Optional permanent workers.dev discovery URL
  username: string;
  accessToken: string;
  refreshToken: string;
  user: UserProfile;
  lastConnectedAt: string;
}

export interface ServerTrackDTO {
  id: string;
  title: string;
  artist: string;
  album: string;
  album_artist?: string | null;
  genre?: string | null;
  year?: number | null;
  track_number?: number | null;
  disc_number?: number | null;
  duration: number;
  format: string;
  bitrate?: number | null;
  sample_rate?: number | null;
  bit_depth?: number | null;
  channels?: number | null;
  cover_url?: string | null;
  cover_thumb_url?: string | null;
  source: "local" | "ytm_saved";
  ytm_video_id?: string | null;
  quality_label: string;
  created_at: string;
}

export interface YTMTrackDTO {
  video_id: string;
  title: string;
  artist: string;
  album?: string | null;
  duration?: number | null;
  cover_url?: string | null;
  is_explicit: boolean;
  saved_track_id?: string | null;
}

export interface UnifiedTrack {
  /** Unique composite key: `local:<id>` or `ytm:<videoId>` */
  key: string;
  sourceType: TrackSourceType;
  trackId?: string;
  ytmVideoId?: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl?: string | null;
  coverThumbUrl?: string | null;
  qualityLabel: string;
  savedTrackId?: string | null;
}

export interface DownloadedTrackRecord {
  key: string;
  accountId?: string;
  track: UnifiedTrack;
  localUri: string;
  coverLocalUri?: string;
  bytes: number;
  downloadedAt: string;
}

export interface PlaylistDTO {
  id: string;
  user_id: string;
  name: string;
  description: string;
  is_public: boolean;
  item_count: number;
  cover_urls: string[];
  created_at: string;
  updated_at: string;
}

export interface PlaylistItemDTO {
  id: string;
  playlist_id: string;
  position: number;
  source_type: TrackSourceType;
  track_id?: string | null;
  ytm_video_id?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  duration?: number | null;
  cover_url?: string | null;
  added_at: string;
}

export interface PlaylistDetailDTO extends PlaylistDTO {
  items: PlaylistItemDTO[];
}

export interface PlayHistoryDTO {
  id: number;
  source_type: TrackSourceType;
  track_id?: string | null;
  ytm_video_id?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  duration?: number | null;
  cover_url?: string | null;
  played_at: string;
}

export interface HealthStatusDTO {
  status: string;
  version: string;
  library_track_count: number;
  disk_total_bytes: number;
  disk_used_bytes: number;
  disk_free_bytes: number;
  yt_dlp_available: boolean;
  yt_dlp_version?: string | null;
  ffmpeg_available: boolean;
  registration_open: boolean;
  setup_required: boolean;
}

export interface DownloadJobDTO {
  id: string;
  video_id: string;
  status: "queued" | "downloading" | "processing" | "completed" | "failed";
  title?: string | null;
  artist?: string | null;
  track_id?: string | null;
  error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncedLyricLine {
  timeMs: number;
  text: string;
}

export interface LyricsPayload {
  synced: SyncedLyricLine[];
  plain: string | null;
}

export interface YTMAuthStatusDTO {
  connected: boolean;
  account_label?: string | null;
  updated_at?: string | null;
}

export interface YTMPlaylistSummaryDTO {
  playlist_id: string;
  title: string;
  subtitle?: string | null;
  cover_url?: string | null;
  track_count?: number | null;
  auto_mirror: boolean;
}

export interface YTMPlaylistDetailDTO {
  playlist_id: string;
  title: string;
  description?: string | null;
  cover_url?: string | null;
  track_count: number;
  auto_mirror: boolean;
  last_synced_at?: string | null;
  tracks: YTMTrackDTO[];
}

export interface YTMHomeShelfDTO {
  title: string;
  tracks: YTMTrackDTO[];
  playlists: {
    playlist_id: string;
    title: string;
    subtitle?: string | null;
    cover_url?: string | null;
  }[];
}

export interface YTMHomeHubDTO {
  connected: boolean;
  shelves: YTMHomeShelfDTO[];
  moods: { title: string; params: string }[];
}

export interface YTMLibraryDTO {
  connected: boolean;
  playlists: YTMPlaylistSummaryDTO[];
  liked_songs: YTMTrackDTO[];
  subscribed_artists: {
    browse_id?: string | null;
    artist: string;
    subscribers?: string | null;
    cover_url?: string | null;
  }[];
}

export interface JamParticipant {
  user_id: string;
  username: string;
}

export interface JamRoomState {
  room_code: string;
  name: string;
  host_user_id: string;
  host_username: string;
  participant_count: number;
  participants: JamParticipant[];
  current_track: UnifiedTrack | null;
  queue: UnifiedTrack[];
  queue_index: number;
  is_playing: boolean;
  position_sec: number;
}
