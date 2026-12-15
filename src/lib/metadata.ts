export interface LocalTags {
  title?: string;
  artist?: string;
  album?: string;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const body = bytes.subarray(1);
  try {
    if (encoding === 3) {
      return new TextDecoder('utf-8').decode(body).replace(/\0+$/g, '').replace(/\0/g, ' / ').trim();
    }
    if (encoding === 1 || encoding === 2) {
      let littleEndian = encoding === 1;
      let start = 0;
      if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
        littleEndian = true;
        start = 2;
      } else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
        littleEndian = false;
        start = 2;
      }
      const decoded = new TextDecoder(littleEndian ? 'utf-16le' : 'utf-16be').decode(body.subarray(start));
      return decoded.replace(/\0+$/g, '').replace(/\0/g, ' / ').trim();
    }
    return new TextDecoder('windows-1252').decode(body).replace(/\0+$/g, '').trim();
  } catch {
    return '';
  }
}

function syncsafe(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] & 0x7f) << 21) | ((bytes[offset + 1] & 0x7f) << 14) | ((bytes[offset + 2] & 0x7f) << 7) | (bytes[offset + 3] & 0x7f);
}

function uint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

/** Read basic ID3v2 title/artist/album tags without loading the whole file. */
export async function readLocalTags(file: File): Promise<LocalTags> {
  const tags: LocalTags = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head.length < 10) return tags;
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return tags; // "ID3"
    const major = head[3];
    if (major !== 3 && major !== 4) return tags;
    const size = syncsafe(head, 6);
    if (size <= 0 || size > 2_000_000) return tags;
    const bytes = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
    let offset = 0;
    const wanted: Record<string, keyof LocalTags> = { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
    while (offset + 10 <= bytes.length) {
      const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const frameSize = major === 4 ? syncsafe(bytes, offset + 4) : uint32(bytes, offset + 4);
      if (frameSize <= 0 || offset + 10 + frameSize > bytes.length) break;
      const key = wanted[id];
      if (key) {
        const value = decodeText(bytes.subarray(offset + 10, offset + 10 + frameSize));
        if (value) tags[key] = value.slice(0, 160);
      }
      offset += 10 + frameSize;
    }
  } catch {
    // A broken tag should never stop a song from being added.
  }
  return tags;
}

/** Parse "Artist - Title.mp3" style names when tags are missing. */
export function parseFileName(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const withoutTrackNo = base.replace(/^\d{1,3}\s*[.\-–]\s*/, '');
  const parts = withoutTrackNo.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const artist = parts[0].trim();
    const title = parts.slice(1).join(' - ').trim();
    if (artist && title) return { artist, title };
  }
  return { artist: 'On this phone', title: withoutTrackNo || 'Untitled track' };
}

/** Ask the browser for the duration of a local object URL. Resolves 0 on failure. */
export function probeDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeAttribute('src');
      audio.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(0), 4000);
    audio.addEventListener(
      'loadedmetadata',
      () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0),
      { once: true },
    );
    audio.addEventListener('error', () => finish(0), { once: true });
    audio.src = url;
    audio.load();
  });
}

export function isAudioFile(file: File): boolean {
  if (file.type.startsWith('audio/')) return true;
  return /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm)$/i.test(file.name);
}
