import type { Track } from '../types';

export interface StoredPlaylist {
  id: string;
  title: string;
  source: string;
  trackIds: string[];
  createdAt: number;
}

const KEY = 'afterglow.playlists.v1';

function read(): StoredPlaylist[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => p && p.id && p.title) as StoredPlaylist[];
  } catch {
    return [];
  }
}

function write(list: StoredPlaylist[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function getPlaylists(): StoredPlaylist[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

export function savePlaylist(pl: StoredPlaylist) {
  const list = read();
  const idx = list.findIndex((p) => p.id === pl.id);
  if (idx >= 0) list[idx] = pl;
  else list.unshift(pl);
  write(list);
}

export function createPlaylist(title: string, trackIds: string[], source = 'auto') {
  const pl: StoredPlaylist = {
    id: `pl:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    source,
    trackIds: [...trackIds],
    createdAt: Date.now(),
  };
  savePlaylist(pl);
  return pl;
}

export function deletePlaylist(id: string) {
  write(read().filter((p) => p.id !== id));
}

export function autoMixFromQueue(trackIds: string[], title = 'Afterglow mix') {
  if (!trackIds || trackIds.length < 3) return null;
  return createPlaylist(title, trackIds, 'auto');
}
