import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  BackendState,
  ListenEvent,
  ListenEventType,
  QueueKind,
  QueueMeta,
  QueuePick,
  SearchResults,
  Track,
} from '../types';
import { ApiClientError, apiSearch, apiSearchAll, checkHealth } from '../lib/api';
import { getTimeBucket } from '../lib/format';
import { localAudioUrl, saveLocalAudio } from '../lib/db';
import { isAudioFile, parseFileName, probeDuration, readLocalTags } from '../lib/metadata';
import { buildQueue } from '../lib/recommender';
import { autoMixFromQueue, getPlaylist } from '../lib/playlists';
import { fuzzyScore } from '../lib/search';
import { setMediaMetadata, setMediaPlaybackState, setMediaPosition, wireMediaActions } from '../lib/mediaSession';

const STORAGE = {
  catalog: 'afterglow.catalog.v1',
  history: 'afterglow.events.v1',
  player: 'afterglow.player.v1',
};

const MAX_EVENTS = 1200;
const MAX_YOUTUBE_TRACKS = 360;

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

interface PersistedPick {
  trackId: string;
  kind: QueueKind;
  reason: string;
}

interface PersistedPlayer {
  currentId?: string | null;
  queue?: PersistedPick[];
  queueMeta?: QueueMeta | null;
  liked?: string[];
  repeatOne?: boolean;
}

interface InitialState {
  catalog: Track[];
  history: ListenEvent[];
  queue: QueuePick[];
  queueMeta: QueueMeta | null;
  current: Track | null;
  liked: string[];
  repeatOne: boolean;
}

interface AppContextValue {
  catalog: Track[];
  history: ListenEvent[];
  backend: BackendState;
  current: Track | null;
  isPlaying: boolean;
  isLoading: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  audioError: string | null;
  queue: QueuePick[];
  queueMeta: QueueMeta | null;
  likedIds: Set<string>;
  repeatOne: boolean;
  radioTuning: boolean;
  toast: ToastState | null;
  localImporting: boolean;

  playTrack: (track: Track) => void;
  playQueueIndex: (index: number) => void;
  togglePlay: () => void;
  retryCurrent: () => void;
  playNext: () => void;
  replayCurrent: () => void;
  toggleLike: () => void;
  seek: (seconds: number) => void;
  toggleRepeatOne: () => void;
  removeQueuePick: (index: number) => void;
  reorderQueue: (from: number, to: number) => void;
  setSleepTimer: (minutes: number) => void;
  cancelSleepTimer: () => void;
  addToQueue: (track: Track) => void;
  playNextTrack: (track: Track) => void;
  playPlaylist: (playlistId: string) => void;
  rebuildQueue: () => void;
  ensureQueue: () => void;
  importLocalFiles: (files: ArrayLike<File> | File[]) => Promise<void>;
  importPlaylistTracks: (tracks: Track[], playlistTitle?: string) => void;
  downloadTrack: (track: Track) => Promise<void>;
  refreshBackend: (showChecking?: boolean) => Promise<BackendState>;
  searchTracks: (query: string) => Promise<SearchResults>;
  dismissToast: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function useRefState<T>(initial: T) {
  const [value, setValue] = useState<T>(initial);
  const ref = useRef<T>(initial);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(ref.current) : next;
    ref.current = resolved;
    setValue(resolved);
  }, []);
  return [value, ref, set] as const;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadInitialState(): InitialState {
  const rawCatalog = readJson<unknown>(STORAGE.catalog, []);
  const catalog: Track[] = Array.isArray(rawCatalog)
    ? (rawCatalog as Track[]).filter((track) => track && typeof track.id === 'string')
    : [];
  const rawHistory = readJson<unknown>(STORAGE.history, []);
  const history: ListenEvent[] = Array.isArray(rawHistory) ? (rawHistory as ListenEvent[]) : [];
  const saved = readJson<PersistedPlayer>(STORAGE.player, {});
  const byId = new Map(catalog.map((track) => [track.id, track]));

  const queue: QueuePick[] = [];
  for (const item of Array.isArray(saved.queue) ? saved.queue : []) {
    const track = byId.get(item.trackId);
    if (track && (item.kind === 'similar' || item.kind === 'rediscover' || item.kind === 'wildcard')) {
      queue.push({ track, kind: item.kind, reason: String(item.reason || '') });
    }
  }

  return {
    catalog,
    history,
    queue,
    queueMeta: saved.queueMeta ?? null,
    current: saved.currentId ? byId.get(saved.currentId) ?? null : null,
    liked: Array.isArray(saved.liked) ? saved.liked : [],
    repeatOne: Boolean(saved.repeatOne),
  };
}

function mergeTracks(existing: Track[], incoming: Track[]): Track[] {
  if (incoming.length === 0) return existing;
  const map = new Map(existing.map((track) => [track.id, track]));
  let changed = false;
  for (const track of incoming) {
    if (!track || !track.id) continue;
    const old = map.get(track.id);
    if (old) {
      const merged: Track = {
        ...old,
        title: track.title || old.title,
        artist: track.artist || old.artist,
        duration: track.duration || old.duration,
        thumbnail: track.thumbnail || old.thumbnail,
        videoId: track.videoId || old.videoId,
        streamUrl: track.streamUrl || old.streamUrl,
        query: track.query ?? old.query,
      };
      if (
        merged.title !== old.title ||
        merged.artist !== old.artist ||
        merged.duration !== old.duration ||
        merged.thumbnail !== old.thumbnail ||
        merged.query !== old.query
      ) {
        map.set(track.id, merged);
        changed = true;
      }
    } else {
      map.set(track.id, track);
      changed = true;
    }
  }
  if (!changed) return existing;

  const all = [...map.values()].sort((a, b) => b.addedAt - a.addedAt);
  const local = all.filter((track) => track.source === 'local');
  const youtube = all.filter((track) => track.source !== 'local').slice(0, MAX_YOUTUBE_TRACKS);
  return [...local, ...youtube].sort((a, b) => b.addedAt - a.addedAt);
}

function countKinds(picks: QueuePick[]): Record<QueueKind, number> {
  const counts: Record<QueueKind, number> = { similar: 0, rediscover: 0, wildcard: 0 };
  for (const pick of picks) counts[pick.kind] += 1;
  return counts;
}

function withQueueCounts(base: QueueMeta, picks: QueuePick[]): QueueMeta {
  const counts = countKinds(picks);
  return {
    ...base,
    counts,
    gaps: base.gaps.filter((gap) => counts[gap.kind] === 0),
  };
}

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Insecure contexts may not expose randomUUID.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function localRandom(): number {
  return Math.floor(Math.random() * 1_000_000);
}

function friendlyAudioError(track: Track): string {
  if (track.source === 'local') {
    return 'Couldn’t play this file. It may be damaged, or this phone may not support its format.';
  }
  return 'Couldn’t play this track. The source may be unavailable, or this phone may not support its format. Try another song.';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const initialRef = useRef<InitialState | null>(null);
  if (!initialRef.current) initialRef.current = loadInitialState();
  const initial = initialRef.current;

  const [catalog, catalogRef, setCatalogState] = useRefState<Track[]>(initial.catalog);
  const [history, historyRef, setHistoryState] = useRefState<ListenEvent[]>(initial.history);
  const [queue, queueRef, setQueueState] = useRefState<QueuePick[]>(initial.queue);
  const [queueMeta, queueMetaRef, setQueueMetaState] = useRefState<QueueMeta | null>(initial.queueMeta);
  const [current, currentRef, setCurrentState] = useRefState<Track | null>(initial.current);
  const [likedIds, likedRef, setLikedState] = useRefState<Set<string>>(new Set(initial.liked));
  const [repeatOne, repeatOneRef, setRepeatOneState] = useRefState<boolean>(initial.repeatOne);

  const [backend, setBackend] = useState<BackendState>({ status: 'checking', checkedAt: 0 });
  const backendRef = useRef<BackendState>(backend);
  backendRef.current = backend;

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initial.current?.duration ?? 0);
  const [audioError, audioErrorRef, setAudioError] = useRefState<string | null>(null);
  const [radioTuning, setRadioTuning] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [localImporting, setLocalImporting] = useState(false);
  const sleepTimerRef = useRef<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadNonceRef = useRef(0);
  const loadedForRef = useRef<string | null>(null);
  const errorShownRef = useRef(false);
  const radioSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  function showToast(message: string, tone: ToastTone = 'info') {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    const id = Date.now() + Math.random();
    setToast({ id, message, tone });
    toastTimerRef.current = window.setTimeout(
      () => setToast((existing) => (existing?.id === id ? null : existing)),
      tone === 'error' ? 5600 : 3400,
    );
  }

  function dismissToast() {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast(null);
  }

  function addCatalog(incoming: Track[]) {
    if (incoming.length === 0) return;
    setCatalogState((prev) => mergeTracks(prev, incoming));
  }

  function recordEvent(type: ListenEventType, track: Track, extra?: { ratio?: number }) {
    const at = Date.now();
    const event: ListenEvent = {
      type,
      trackId: track.id,
      artist: track.artist,
      title: track.title,
      at,
      bucket: getTimeBucket(at),
      ...(extra?.ratio !== undefined ? { ratio: extra.ratio } : {}),
    };
    setHistoryState((prev) => [...prev, event].slice(-MAX_EVENTS));
  }

  async function refreshBackend(showChecking = false): Promise<BackendState> {
    if (showChecking) {
      setBackend((prev) => (prev.status === 'offline' || prev.status === 'degraded' ? { ...prev, status: 'checking' } : prev));
    }
    const result = await checkHealth();
    setBackend((prev) => {
      if (prev.status === result.status && prev.version === result.version && result.status === 'online') return prev;
      return result;
    });
    return result;
  }

  function regenerateQueue(seed: Track | null, options: { count?: number; salt?: number; excludeIds?: string[] } = {}) {
    const built = buildQueue(historyRef.current, catalogRef.current, seed, {
      now: Date.now(),
      count: options.count ?? 8,
      excludeIds: [...(options.excludeIds ?? []), ...(seed ? [seed.id] : [])],
      salt: options.salt ?? Date.now() + localRandom(),
    });
    setQueueState(built.picks);
    setQueueMetaState(built.meta);
    return built;
  }

  function refillQueue(seed: Track | null) {
    const existing = queueRef.current;
    if (existing.length >= 5) return;
    const existingIds = existing.map((pick) => pick.track.id);
    const built = buildQueue(historyRef.current, catalogRef.current, seed, {
      now: Date.now(),
      count: 8,
      excludeIds: [...existingIds, ...(seed ? [seed.id] : [])],
      salt: Date.now() + localRandom(),
    });
    const merged = [...existing, ...built.picks].slice(0, 8);
    const previousMeta = queueMetaRef.current;
    const base: QueueMeta = {
      ...built.meta,
      summary: existing.length > 0 && previousMeta?.summary ? previousMeta.summary : built.meta.summary,
    };
    setQueueState(merged);
    setQueueMetaState(withQueueCounts(base, merged));
  }

  function ensureQueue() {
    if (queueRef.current.length === 0) {
      if (catalogRef.current.length > 0) regenerateQueue(currentRef.current);
    } else if (queueRef.current.length < 4) {
      refillQueue(currentRef.current);
    }
  }

  function rebuildQueue() {
    radioSeqRef.current += 1;
    setRadioTuning(false);
    const built = regenerateQueue(currentRef.current, { salt: Date.now() + localRandom() });
    autoMixFromQueue(built.picks.map((p) => p.track.id), 'Afterglow mix');
    if (built.picks.length === 0) {
      showToast('Nothing to queue yet. Search for a song or add music from this phone.');
    } else {
      showToast(`Fresh mix: ${built.picks.length} picks, rebuilt from your listening.`, 'success');
    }
  }

    function removeQueuePick(index: number) { if (index < 0 || index >= queueRef.current.length) return; const next = queueRef.current.filter((_, itemIndex) => itemIndex !== index); setQueueState(next); setQueueMetaState((prev) => (prev ? withQueueCounts(prev, next) : prev)); }
  function reorderQueue(from: number, to: number) {
    if (from < 0 || to < 0 || from >= queueRef.current.length || to >= queueRef.current.length) return;
    const next = [...queueRef.current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setQueueState(next);
    setQueueMetaState((prev) => (prev ? withQueueCounts(prev, next) : prev));
  }
  function addToQueue(track: Track) {
    const pick: QueuePick = { track, kind: 'similar', reason: 'Added to queue.' };
    setQueueState([...queueRef.current, pick]);
    addCatalog([track]);
    showToast(`Added “${track.title}” to queue.`, 'success');
  }
  function playNextTrack(track: Track) {
    const pick: QueuePick = { track, kind: 'similar', reason: 'Playing next.' };
    setQueueState([pick, ...queueRef.current]);
    addCatalog([track]);
    showToast(`“${track.title}” will play next.`, 'success');
  }
  function playPlaylist(playlistId: string) {
    const pl = getPlaylist(playlistId);
    if (!pl || pl.trackIds.length === 0) { showToast('This playlist is empty.', 'error'); return; }
    const tracks = pl.trackIds.map((id) => catalogRef.current.find((t) => t.id === id)).filter(Boolean) as Track[];
    if (tracks.length === 0) { showToast('Songs not found in your crate.', 'error'); return; }
    const picks: QueuePick[] = tracks.map((t) => ({ track: t, kind: 'similar' as QueueKind, reason: 'From playlist.' }));
    setQueueState(picks);
    beginTrack(tracks[0]);
    showToast(`Playing “${pl.title}”.`, 'success');
  }

  function failPlayback(_track: Track, message: string, nonce: number, options: { toast?: boolean } = {}) {
    if (nonce !== loadNonceRef.current) return;
    if (errorShownRef.current) return;
    errorShownRef.current = true;
    setIsLoading(false);
    setIsBuffering(false);
    setIsPlaying(false);
    setAudioError(message);
    if (options.toast !== false) showToast(message, 'error');
  }

  async function loadAndStart(track: Track, nonce: number) {
    const audio = audioRef.current;
    if (!audio) return;
    if (nonce !== loadNonceRef.current) return;

    let url: string | null = null;
    if (track.source === 'local') {
      url = await localAudioUrl(track.id);
      if (nonce !== loadNonceRef.current) return;
      if (!url) {
        failPlayback(
          track,
          'This local song is no longer stored on this phone. Add the file again from your music app.',
          nonce,
        );
        return;
      }
    } else if (track.streamUrl) {
      url = track.streamUrl;
    }

    if (!url) {
      failPlayback(track, 'This track has no playable audio source.', nonce);
      return;
    }

    try {
      audio.pause();
      loadedForRef.current = track.id;
      audio.src = url;
      audio.load();
      const playResult = audio.play();
      if (playResult) await playResult;
      if (nonce !== loadNonceRef.current) return;
      errorShownRef.current = false;
      setIsLoading(false);
      setIsBuffering(false);
      setIsPlaying(true);
      setAudioError(null);
      recordEvent('play', track);
    } catch {
      if (nonce !== loadNonceRef.current) return;
      if (errorShownRef.current) return;
      failPlayback(track, friendlyAudioError(track), nonce);
    }
  }

  function beginTrack(track: Track) {
    radioSeqRef.current += 1;
    setRadioTuning(false);
    errorShownRef.current = false;
    loadedForRef.current = null;
    audioErrorRef.current = null;
    setAudioError(null);
    setIsLoading(true);
    setIsBuffering(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(track.duration || 0);
    addCatalog([track]);
    setCurrentState(track);
    const nonce = ++loadNonceRef.current;
    void loadAndStart(track, nonce);
  }

  function retryCurrent() {
    const track = currentRef.current;
    if (!track) return;
    const audio = audioRef.current;
    if (!audio) return;
    errorShownRef.current = false;
    loadedForRef.current = null;
    audioErrorRef.current = null;
    setAudioError(null);
    setIsLoading(true);
    setIsBuffering(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(track.duration || 0);
    const nonce = ++loadNonceRef.current;
    void loadAndStart(track, nonce);
  }

  function recordSkipIfNeeded(track: Track | null) {
    if (!track) return;
    const audio = audioRef.current;
    if (!audio || loadedForRef.current !== track.id) return;
    const played = audio.currentTime || 0;
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track.duration || 0;
    if (played < 2 || audio.ended) return;
    if (total > 0 && played >= total * 0.85) return;
    const threshold = total > 0 ? Math.min(total * 0.5, 60) : 45;
    if (played < threshold) {
      recordEvent('skip', track, { ratio: total > 0 ? Math.min(1, played / total) : undefined });
    }
  }

  function takeNextPick(seed: Track | null): QueuePick | null {
    let pick = queueRef.current[0];
    if (!pick && catalogRef.current.length > 0) {
      const built = regenerateQueue(seed);
      pick = built.picks[0] ?? queueRef.current[0];
    }
    if (!pick) return null;
    const rest = queueRef.current.slice(1);
    setQueueState(rest);
    setQueueMetaState((prev) => (prev ? withQueueCounts(prev, rest) : prev));
    return pick;
  }

  function goNext(fromEnded: boolean) {
    const previous = currentRef.current;
    if (!fromEnded) recordSkipIfNeeded(previous);
    const pick = takeNextPick(previous);
    if (!pick) {
      showToast('Nothing else to play yet. Search for a song or add music from this phone.');
      return;
    }
    beginTrack(pick.track);
    refillQueue(pick.track);
    void enrichQueue(pick.track);
  }

  function playNext() {
    goNext(false);
  }

  function playQueueIndex(index: number) {
    const pick = queueRef.current[index];
    if (!pick) return;
    const previous = currentRef.current;
    if (previous && previous.id !== pick.track.id) recordSkipIfNeeded(previous);
    const rest = queueRef.current.slice(index + 1);
    setQueueState(rest);
    setQueueMetaState((prev) => (prev ? withQueueCounts(prev, rest) : prev));
    beginTrack(pick.track);
    refillQueue(pick.track);
    void enrichQueue(pick.track);
  }

  function playTrack(track: Track) {
    const previous = currentRef.current;
    if (previous?.id === track.id) {
      const audio = audioRef.current;
      if (audioErrorRef.current) {
        retryCurrent();
        return;
      }
      if (audio && !audio.paused) return;
      if (loadedForRef.current === track.id && audio?.getAttribute('src')) {
        void resumeAudio();
      } else {
        retryCurrent();
      }
      return;
    }

    recordSkipIfNeeded(previous);
    addCatalog([track]);
    beginTrack(track);
    const built = regenerateQueue(track, { salt: Date.now() + localRandom() });
    autoMixFromQueue(built.picks.map((p) => p.track.id), 'Afterglow mix');
    void enrichQueue(track);
  }

  async function resumeAudio() {
    const audio = audioRef.current;
    const track = currentRef.current;
    if (!audio || !track) return;
    try {
      await audio.play();
      if (currentRef.current?.id !== track.id) return;
      errorShownRef.current = false;
      setAudioError(null);
      setIsPlaying(true);
    } catch {
      if (currentRef.current?.id !== track.id) return;
      failPlayback(track, friendlyAudioError(track), loadNonceRef.current);
    }
  }

  function togglePlay() {
    const track = currentRef.current;
    const audio = audioRef.current;
    if (!track) {
      if (queueRef.current.length > 0) {
        playQueueIndex(0);
      } else {
        ensureQueue();
        if (queueRef.current.length > 0) playQueueIndex(0);
        else showToast('Pick a song first — search YouTube or add music from this phone.');
      }
      return;
    }
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (
      loadedForRef.current !== track.id ||
      !audio.getAttribute('src') ||
      audio.error ||
      audioErrorRef.current
    ) {
      retryCurrent();
      return;
    }
    void resumeAudio();
  }

  function replayCurrent() {
    const track = currentRef.current;
    const audio = audioRef.current;
    if (!track || !audio) return;
    if (
      loadedForRef.current !== track.id ||
      !audio.getAttribute('src') ||
      audio.error ||
      audioErrorRef.current
    ) {
      retryCurrent();
      return;
    }
    recordEvent('repeat', track);
    errorShownRef.current = false;
    setAudioError(null);
    audio.currentTime = 0;
    setCurrentTime(0);
    const playResult = audio.play();
    if (playResult) {
      playResult
        .then(() => {
          if (currentRef.current?.id !== track.id) return;
          setIsPlaying(true);
          setIsBuffering(false);
        })
        .catch(() => {
          if (currentRef.current?.id !== track.id) return;
          failPlayback(track, friendlyAudioError(track), loadNonceRef.current);
        });
    }
  }

  function handleEnded() {
    const track = currentRef.current;
    if (!track) return;
    recordEvent('finish', track, { ratio: 1 });
    if (repeatOneRef.current && loadedForRef.current === track.id) {
      recordEvent('repeat', track);
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = 0;
        setCurrentTime(0);
        const playResult = audio.play();
        if (playResult) {
          playResult
            .then(() => {
              if (currentRef.current?.id === track.id) setIsPlaying(true);
            })
            .catch(() => {
              if (currentRef.current?.id === track.id) retryCurrent();
            });
        }
      }
      return;
    }
    goNext(true);
  }

  function handleMediaError() {
    const track = currentRef.current;
    if (!track || loadedForRef.current !== track.id) return;
    failPlayback(track, friendlyAudioError(track), loadNonceRef.current);
  }

  function seek(seconds: number) {
    const track = currentRef.current;
    const audio = audioRef.current;
    if (!track || !audio || loadedForRef.current !== track.id) return;
    const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track.duration || 0;
    const target = Math.min(Math.max(seconds, 0), max);
    if (!Number.isFinite(target)) return;
    try {
      audio.currentTime = target;
      setCurrentTime(target);
    } catch {
      // The stream may not allow seeking yet; the UI catches up on the next tick.
    }
  }

  function toggleLike() {
    const track = currentRef.current;
    if (!track) return;
    const isLiked = likedRef.current.has(track.id);
    const next = new Set(likedRef.current);
    if (isLiked) next.delete(track.id);
    else next.add(track.id);
    setLikedState(next);
    recordEvent(isLiked ? 'unlike' : 'like', track);
    showToast(isLiked ? 'Removed from your liked songs.' : 'Liked. Afterglow will look for more like this.', 'success');
  }

  function toggleRepeatOne() {
    const next = !repeatOneRef.current;
    setRepeatOneState(next);
    showToast(next ? 'Repeat one is on. This song will play again when it ends.' : 'Repeat one is off.');
  }

  async function enrichQueue(track: Track) {
    const seq = radioSeqRef.current + 1;
    radioSeqRef.current = seq;
    const isNamedLocal = track.source === 'local' && !/^(on this phone|unknown artist)$/i.test(track.artist.trim());
    const isRemote = track.source !== 'local' && Boolean(track.title);
    if (!isNamedLocal && !isRemote) {
      setRadioTuning(false);
      return;
    }

    setRadioTuning(true);
    try {
      let fresh: Track[] = [];
      const words = track.title.split(/\s+/).slice(0, 3).join(' ');
      fresh = await apiSearch(`${track.artist} ${words}`.trim(), 8);
      if (seq !== radioSeqRef.current) return;
      if (fresh.length === 0) return;
      addCatalog(fresh);
      if (currentRef.current?.id === track.id) {
        regenerateQueue(track, { salt: Date.now() + localRandom() });
      }
    } catch (error) {
      if (seq !== radioSeqRef.current) return;
      if (error instanceof ApiClientError && error.offline) {
        setBackend({ status: 'offline', checkedAt: Date.now() });
      }
    } finally {
      if (seq === radioSeqRef.current) setRadioTuning(false);
    }
  }

  async function searchTracks(query: string): Promise<SearchResults> {
    const found = await apiSearchAll(query, 12);
    const qTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    found.tracks.sort((a, b) => {
      const popDiff = (b.popularity ?? 0) - (a.popularity ?? 0);
      if (Math.abs(popDiff) > 5000) return popDiff > 0 ? 1 : -1;
      const fa = fuzzyScore(query, `${a.title} ${a.artist}`);
      const fb = fuzzyScore(query, `${b.title} ${b.artist}`);
      const textA = `${a.title} ${a.artist}`.toLowerCase();
      const textB = `${b.title} ${b.artist}`.toLowerCase();
      const covA = qTokens.filter((t) => textA.includes(t)).length;
      const covB = qTokens.filter((t) => textB.includes(t)).length;
      if (covB !== covA) return covB - covA;
      if (fb !== fa) return fb - fa;
      return (b.popularity ?? 0) - (a.popularity ?? 0);
    });
    addCatalog(found.tracks);
    setBackend((prev) =>
      prev.status === 'online' ? prev : { status: 'online', version: prev.version, checkedAt: Date.now() },
    );
    if (!currentRef.current) {
      regenerateQueue(null);
    } else if (queueRef.current.length < 5) {
      refillQueue(currentRef.current);
    }
    return found;
  }

  function importPlaylistTracks(incoming: Track[], playlistTitle?: string) {
    const clean = incoming.filter((track) => track && track.id);
    if (clean.length === 0) {
      showToast('No songs could be added from that playlist.', 'error');
      return;
    }
    addCatalog(clean);
    if (currentRef.current) {
      regenerateQueue(currentRef.current, { salt: Date.now() + localRandom() });
    } else {
      regenerateQueue(null);
    }
    const label = playlistTitle ? ` from “${playlistTitle}”` : '';
    showToast(`Added ${clean.length} ${clean.length === 1 ? 'song' : 'songs'}${label}.`, 'success');
  }

  async function downloadTrack(track: Track): Promise<void> {
    if (!track.streamUrl && track.source !== 'local') {
      showToast('This song has no downloadable audio.', 'error');
      return;
    }
    if (track.source === 'local') {
      showToast('This song is already on this phone.', 'info');
      return;
    }
    try {
      const res = await fetch(track.streamUrl as string, { cache: 'no-store' });
      if (!res.ok) throw new Error('bad');
      const blob = await res.blob();
      const a = document.createElement('a');
      const objectUrl = URL.createObjectURL(blob);
      a.href = objectUrl;
      a.download = `${track.artist} - ${track.title}`.replace(/[^a-z0-9 _-]/gi, '').slice(0, 80) + '.mp3';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      const id = `local:${makeId()}`;
      await saveLocalAudio(id, blob);
      const url = await localAudioUrl(id);
      const seconds = url ? await probeDuration(url).catch(() => 0) : 0;
      const localTrack: Track = {
        id,
        source: 'local',
        title: track.title,
        artist: track.artist,
        duration: Math.round(seconds) || track.duration,
        thumbnail: track.thumbnail,
        addedAt: Date.now(),
      };
      addCatalog([localTrack]);
      showToast(`Downloaded “${track.title}” for offline play.`, 'success');
    } catch {
      showToast('Could not download this song. Try another.', 'error');
    }
  }

  async function importLocalFiles(files: ArrayLike<File> | File[]): Promise<void> {
    const list = Array.from(files).filter(isAudioFile);
    if (list.length === 0) {
      showToast('Choose audio files such as MP3, M4A, WAV, OGG or FLAC.', 'error');
      return;
    }
    setLocalImporting(true);
    const added: Track[] = [];
    let skipped = 0;

    for (const file of list) {
      if (file.size > 250 * 1024 * 1024) {
        skipped += 1;
        continue;
      }
      try {
        const tags = await readLocalTags(file);
        const parsed = parseFileName(file.name);
        const id = `local:${makeId()}`;
        await saveLocalAudio(id, file);
        const url = await localAudioUrl(id);
        const seconds = url ? await probeDuration(url) : 0;
        added.push({
          id,
          source: 'local',
          title: (tags.title || parsed.title).trim() || 'Untitled track',
          artist: (tags.artist || parsed.artist).trim() || 'On this phone',
          duration: Math.round(seconds),
          addedAt: Date.now(),
        });
      } catch {
        skipped += 1;
      }
    }

    if (added.length > 0) {
      try {
        await navigator.storage?.persist?.();
      } catch {
        // Persistence is a request, not a promise. Local files still work this session.
      }
      addCatalog(added);
      if (currentRef.current) {
        refillQueue(currentRef.current);
      } else if (queueRef.current.length === 0) {
        regenerateQueue(null);
      }
    }

    setLocalImporting(false);
    if (added.length === 0) {
      showToast('Those files could not be added. Try MP3, M4A, WAV, OGG or FLAC.', 'error');
    } else if (skipped > 0) {
      showToast(`Added ${added.length} ${added.length === 1 ? 'song' : 'songs'} from this phone. ${skipped} could not be added.`, 'success');
    } else {
      showToast(`Added ${added.length} ${added.length === 1 ? 'song' : 'songs'} from this phone.`, 'success');
    }
  }

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const result = await checkHealth();
      if (cancelled) return;
      setBackend((prev) => {
        if (prev.status === result.status && prev.version === result.version && result.status === 'online') return prev;
        return result;
      });
    };
    void tick();
    const interval = window.setInterval(tick, 20000);
    const onWake = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE.catalog, JSON.stringify(catalog));
    } catch {
      // Storage can be full or blocked; the session still works.
    }
  }, [catalog]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE.history, JSON.stringify(history));
    } catch {
      // Ignore storage errors.
    }
  }, [history]);

  useEffect(() => {
    const saved: PersistedPlayer = {
      currentId: current?.id ?? null,
      queue: queue.map((pick) => ({ trackId: pick.track.id, kind: pick.kind, reason: pick.reason })),
      queueMeta,
      liked: [...likedIds],
      repeatOne,
    };
    try {
      localStorage.setItem(STORAGE.player, JSON.stringify(saved));
    } catch {
      // Ignore storage errors.
    }
  }, [current, queue, queueMeta, likedIds, repeatOne]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      const audio = audioRef.current;
      if (audio) audio.pause();
    };
  }, []);

  useEffect(() => {
    wireMediaActions({
      play: () => mediaControlsRef.current.togglePlay(),
      pause: () => mediaControlsRef.current.togglePlay(),
      next: () => mediaControlsRef.current.next(),
      previous: () => mediaControlsRef.current.restart(),
      seek: (s) => mediaControlsRef.current.seek(s),
    });
  }, []);

  const mediaControlsRef = useRef({
    togglePlay: () => {},
    next: () => {},
    restart: () => {},
    seek: (_seconds: number) => {},
  });
  mediaControlsRef.current = {
    togglePlay,
    next: playNext,
    restart: () => {
      if (currentTime > 3) seek(0);
      else replayCurrent();
    },
    seek,
  };

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => mediaControlsRef.current.togglePlay()],
      ['pause', () => mediaControlsRef.current.togglePlay()],
      ['nexttrack', () => mediaControlsRef.current.next()],
      ['previoustrack', () => mediaControlsRef.current.restart()],
      ['seekbackward', () => mediaControlsRef.current.seek((audioRef.current?.currentTime ?? 0) - 10)],
      ['seekforward', () => mediaControlsRef.current.seek((audioRef.current?.currentTime ?? 0) + 10)],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime === 'number') mediaControlsRef.current.seek(details.seekTime);
        },
      ],
    ];
    try {
      for (const [action, handler] of handlers) ms.setActionHandler(action, handler);
    } catch {
      // Some actions are not supported on every browser.
    }
    return () => {
      try {
        for (const [action] of handlers) ms.setActionHandler(action, null);
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, []);

  useEffect(() => {
    if (!current) {
      setMediaPlaybackState('none');
      return;
    }
    const artworkUrl = current.thumbnail ? new URL(current.thumbnail, window.location.href).href : undefined;
    void setMediaMetadata({ title: current.title, artist: current.artist, album: 'Afterglow', artworkUrl, duration: current.duration });
    try {
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        const ms = navigator.mediaSession;
        const artwork = current.thumbnail
          ? [{ src: new URL(current.thumbnail, window.location.href).href, sizes: '480x360', type: 'image/jpeg' }]
          : [];
        ms.metadata = new MediaMetadata({ title: current.title, artist: current.artist, album: 'Afterglow', artwork });
      }
    } catch { /* ignore */ }
  }, [current]);

  useEffect(() => {
    void setMediaPlaybackState(current ? (isPlaying ? 'playing' : 'paused') : 'none');
    if (current && isPlaying) void setMediaPosition(currentTime, duration || current.duration || 0);
    try {
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = current ? (isPlaying ? 'playing' : 'paused') : 'none';
      }
    } catch { /* ignore */ }
  }, [current, isPlaying, currentTime]);

  const value: AppContextValue = {
    catalog,
    history,
    backend,
    current,
    isPlaying,
    isLoading,
    isBuffering,
    currentTime,
    duration,
    audioError,
    queue,
    queueMeta,
    likedIds,
    repeatOne,
    radioTuning,
    toast,
    localImporting,
    playTrack,
    playQueueIndex,
    togglePlay,
    retryCurrent,
    playNext,
    replayCurrent,
    toggleLike,
    seek,
    toggleRepeatOne,
    removeQueuePick,
    reorderQueue,
    setSleepTimer: (minutes: number) => {
      if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
      if (minutes <= 0) { sleepTimerRef.current = null; showToast('Sleep timer off.'); return; }
      sleepTimerRef.current = window.setTimeout(() => {
        const audio = audioRef.current;
        if (audio) audio.pause();
        setIsPlaying(false);
        showToast('Sleep timer: paused.', 'info');
      }, minutes * 60_000);
      showToast(`Sleep timer set for ${minutes} minute${minutes === 1 ? '' : 's'}.`, 'success');
    },
    cancelSleepTimer: () => {
      if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
      showToast('Sleep timer cancelled.');
    },
    addToQueue,
    playNextTrack,
    playPlaylist,
    rebuildQueue,
    ensureQueue,
    importLocalFiles,
    importPlaylistTracks,
    downloadTrack,
    refreshBackend,
    searchTracks,
    dismissToast,
  };

  return (
    <AppContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="metadata"
        playsInline
        className="audio-engine"
        aria-hidden="true"
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime || 0)}
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          const track = currentRef.current;
          if (track && loadedForRef.current === track.id && Number.isFinite(value) && value > 0) {
            setDuration(value);
            if (Math.abs((track.duration || 0) - value) > 1) {
              addCatalog([{ ...track, duration: Math.round(value) }]);
            }
          }
        }}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          const track = currentRef.current;
          if (track && loadedForRef.current === track.id && Number.isFinite(value) && value > 0) {
            setDuration(value);
            if (Math.abs((track.duration || 0) - value) > 1) {
              addCatalog([{ ...track, duration: Math.round(value) }]);
            }
          }
        }}
        onPlaying={() => {
          setIsPlaying(true);
          setIsLoading(false);
          setIsBuffering(false);
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => {
          const track = currentRef.current;
          if (track && loadedForRef.current === track.id) setIsBuffering(true);
        }}
        onCanPlay={() => setIsBuffering(false)}
        onEnded={handleEnded}
        onError={handleMediaError}
      />
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider.');
  return value;
}
