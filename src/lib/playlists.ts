export interface StoredPlaylist {
  id: string;
  title: string;
  trackIds: string[];
  createdAt: number;
  source: 'auto' | 'imported' | 'liked' | 'user';
}

const KEY = 'afterglow.playlists.v1';

function read(): StoredPlaylist[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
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
  return read();
}

export function getPlaylist(id: string): StoredPlaylist | null {
  return read().find((p) => p.id === id) ?? null;
}

export function createPlaylist(title: string): StoredPlaylist {
  const pl: StoredPlaylist = {
    id: `user:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim() || 'New playlist',
    trackIds: [],
    createdAt: Date.now(),
    source: 'user',
  };
  const list = read();
  list.unshift(pl);
  write(list);
  return pl;
}

export function renamePlaylist(id: string, title: string) {
  const list = read();
  const pl = list.find((p) => p.id === id);
  if (pl) {
    pl.title = title.trim() || pl.title;
    write(list);
  }
}

export function deletePlaylist(id: string) {
  write(read().filter((p) => p.id !== id));
}

export function addTrackToPlaylist(playlistId: string, trackId: string) {
  const list = read();
  const pl = list.find((p) => p.id === playlistId);
  if (pl && !pl.trackIds.includes(trackId)) {
    pl.trackIds.push(trackId);
    write(list);
  }
}

export function removeTrackFromPlaylist(playlistId: string, trackId: string) {
  const list = read();
  const pl = list.find((p) => p.id === playlistId);
  if (pl) {
    pl.trackIds = pl.trackIds.filter((id) => id !== trackId);
    write(list);
  }
}

export function reorderPlaylist(playlistId: string, from: number, to: number) {
  const list = read();
  const pl = list.find((p) => p.id === playlistId);
  if (pl) {
    const [moved] = pl.trackIds.splice(from, 1);
    pl.trackIds.splice(to, 0, moved);
    write(list);
  }
}

export function savePlaylist(playlist: StoredPlaylist) {
  const list = read();
  const idx = list.findIndex((p) => p.id === playlist.id);
  if (idx >= 0) list[idx] = playlist;
  else list.unshift(playlist);
  write(list.slice(0, 40));
}

export function removePlaylist(id: string) {
  write(read().filter((p) => p.id !== id));
}

export function autoMixFromQueue(trackIds: string[], title = 'Afterglow mix') {
  if (trackIds.length === 0) return;
  savePlaylist({
    id: 'auto:mix',
    title,
    trackIds,
    createdAt: Date.now(),
    source: 'auto',
  });
}

export function exportPlaylistsJson(): string {
  return JSON.stringify(read(), null, 2);
}

export function importPlaylistsJson(json: string): number {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return 0;
    const list = read();
    let added = 0;
    for (const p of parsed) {
      if (p && typeof p.id === 'string' && Array.isArray(p.trackIds)) {
        if (!list.find((x) => x.id === p.id)) {
          list.unshift({ ...p, source: p.source || 'user' });
          added += 1;
        }
      }
    }
    write(list);
    return added;
  } catch {
    return 0;
  }
}
