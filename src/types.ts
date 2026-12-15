export type Source = 'jiosaavn' | 'audius' | 'itunes' | 'deezer' | 'youtube' | 'local';

export interface Track {
  id: string;
  source: Source;
  videoId?: string;
  /** Direct playable audio URL for non-local, non-YouTube tracks. */
  streamUrl?: string;
  title: string;
  artist: string;
  /** Seconds. Local files may be 0 until the browser reads the header. */
  duration: number;
  thumbnail?: string;
  addedAt: number;
  /** The search phrase that surfaced this track, when it came from search. */
  query?: string;
  /** Popularity/rank hint for search ordering (higher = more popular). */
  popularity?: number;
}

export type TimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

export type ListenEventType = 'play' | 'finish' | 'skip' | 'repeat' | 'like' | 'unlike';

export interface ListenEvent {
  type: ListenEventType;
  trackId: string;
  artist: string;
  title: string;
  at: number;
  bucket: TimeBucket;
  /** How much of the track was heard before a skip. 0..1. */
  ratio?: number;
}

export type QueueKind = 'similar' | 'rediscover' | 'wildcard';

export interface QueuePick {
  track: Track;
  kind: QueueKind;
  reason: string;
}

export interface QueueGap {
  kind: QueueKind;
  message: string;
}

export interface QueueMeta {
  bucket: TimeBucket;
  bucketLabel: string;
  generatedAt: number;
  historyCount: number;
  counts: Record<QueueKind, number>;
  gaps: QueueGap[];
  summary: string;
  topArtist?: string;
  seedId?: string;
}

export interface QueueBuild {
  picks: QueuePick[];
  meta: QueueMeta;
}

export type BackendStatus = 'checking' | 'online' | 'degraded' | 'offline';

export interface BackendState {
  status: BackendStatus;
  version?: string | null;
  message?: string;
  checkedAt: number;
}

export interface PlaylistSummary {
  id: string;
  title: string;
  channel: string;
  count: number;
  thumbnail?: string;
  url: string;
}

export interface PlaylistEntry {
  title: string;
  artist: string;
  query: string;
}

export type PlaylistImportResponse =
  | { ok: true; source: 'youtube'; title: string; tracks: Track[] }
  | { ok: true; source: 'spotify'; title: string; entries: PlaylistEntry[] };

export interface SearchResults {
  tracks: Track[];
  playlists: PlaylistSummary[];
}

export interface LyricsResult {
  trackName: string;
  artistName: string;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

export interface TrackInsights {
  plays: number;
  finishes: number;
  skips: number;
  repeats: number;
  finishRate: number;
  artistPlays: number;
  topBucket?: TimeBucket;
  line: string;
}
