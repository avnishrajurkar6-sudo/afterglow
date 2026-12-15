export interface StoredPlaylist {
  id: string;
  title: string;
  trackIds: string[];
  createdAt: number;
  source: 'auto' | 'imported' | 'liked';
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
