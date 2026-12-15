import { MediaSession } from '@jofr/capacitor-media-session';

export interface MediaMeta {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  duration?: number;
}

let handlersWired = false;

export async function setMediaMetadata(meta: MediaMeta) {
  try {
    await MediaSession.setMetadata({
      title: meta.title,
      artist: meta.artist,
      album: meta.album || 'Afterglow',
      artwork: meta.artworkUrl ? [{ src: meta.artworkUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
  } catch {
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: meta.title,
          artist: meta.artist,
          album: meta.album || 'Afterglow',
          artwork: meta.artworkUrl ? [{ src: meta.artworkUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
        });
      }
    } catch { /* ignore */ }
  }
}

export async function setMediaPlaybackState(state: 'playing' | 'paused' | 'none') {
  try {
    await MediaSession.setPlaybackState({ playbackState: state });
  } catch {
    try {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state;
    } catch { /* ignore */ }
  }
}

export async function setMediaPosition(position: number, duration: number) {
  try {
    await MediaSession.setPositionState({ position, duration, playbackRate: 1 });
  } catch {
    try {
      if ('mediaSession' in navigator) navigator.mediaSession.setPositionState({ position, duration, playbackRate: 1 });
    } catch { /* ignore */ }
  }
}

export function wireMediaActions(handlers: {
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
}) {
  if (handlersWired) return;
  handlersWired = true;
  try {
    MediaSession.setActionHandler({ action: 'play' }, () => handlers.play());
    MediaSession.setActionHandler({ action: 'pause' }, () => handlers.pause());
    MediaSession.setActionHandler({ action: 'nexttrack' }, () => handlers.next());
    MediaSession.setActionHandler({ action: 'previoustrack' }, () => handlers.previous());
    MediaSession.setActionHandler({ action: 'seekto' }, (details: any) => { if (typeof details?.seekTime === 'number') handlers.seek(details.seekTime); });
  } catch { /* ignore */ }
  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => handlers.play());
      navigator.mediaSession.setActionHandler('pause', () => handlers.pause());
      navigator.mediaSession.setActionHandler('nexttrack', () => handlers.next());
      navigator.mediaSession.setActionHandler('previoustrack', () => handlers.previous());
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (typeof d.seekTime === 'number') handlers.seek(d.seekTime); });
    }
  } catch { /* ignore */ }
}
