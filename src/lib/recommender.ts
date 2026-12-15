import type { ListenEvent, QueueKind, QueueMeta, QueuePick, Track } from '../types';

export interface BuildQueueOptions {
  now: number;
  count: number;
  excludeIds: string[];
  salt: number;
}

export interface BuildQueueResult {
  picks: QueuePick[];
  meta: QueueMeta;
}

const KINDS: QueueKind[] = ['similar', 'rediscover', 'wildcard'];

function recencyScore(event: ListenEvent, now: number): number {
  const ageMs = now - event.at;
  const days = ageMs / (1000 * 60 * 60 * 24);
  return Math.max(0.05, 1 / (1 + days / 7));
}

function artistAffinity(history: ListenEvent[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const event of history) {
    const weight = event.type === 'finish' ? 4 : event.type === 'play' ? 2 : event.type === 'like' ? 3 : event.type === 'repeat' ? 3 : event.type === 'skip' ? -1.5 : 0;
    const recency = recencyScore(event, Date.now());
    const current = map.get(event.artist) ?? 0;
    map.set(event.artist, current + weight * recency);
  }
  return map;
}

function artistFinishRate(history: ListenEvent[]): Map<string, number> {
  const plays = new Map<string, number>();
  const finishes = new Map<string, number>();
  for (const e of history) {
    if (e.type === 'play') plays.set(e.artist, (plays.get(e.artist) ?? 0) + 1);
    if (e.type === 'finish') finishes.set(e.artist, (finishes.get(e.artist) ?? 0) + 1);
  }
  const out = new Map<string, number>();
  for (const [a, p] of plays) {
    const f = finishes.get(a) ?? 0;
    out.set(a, p > 0 ? f / p : 0);
  }
  return out;
}

function trackScore(track: Track, history: ListenEvent[], affinity: Map<string, number>, now: number): number {
  const artistBoost = affinity.get(track.artist) ?? 0;
  const recentPlays = history.filter((e) => e.trackId === track.id && e.type === 'play').length;
  const finishes = history.filter((e) => e.trackId === track.id && e.type === 'finish').length;
  const skips = history.filter((e) => e.trackId === track.id && e.type === 'skip').length;
  const repeats = history.filter((e) => e.trackId === track.id && e.type === 'repeat').length;
  const likes = history.filter((e) => e.trackId === track.id && e.type === 'like').length;
  const base = artistBoost * 0.6 + finishes * 2.5 + likes * 3 + repeats * 2 - skips * 2.5 + recentPlays * 0.4;
  const finishRate = finishes + skips > 0 ? finishes / (finishes + skips) : 0.5;
  const finishBoost = finishRate > 0.7 ? 2 : finishRate < 0.3 ? -1.5 : 0;
  const jitter = (Math.sin(now / 1000 + track.id.length) * 0.5 + 0.5) * 1.2;
  return base + finishBoost + jitter;
}

function pickFromPool(pool: Track[], history: ListenEvent[], affinity: Map<string, number>, finishRates: Map<string, number>, now: number, count: number, exclude: Set<string>): QueuePick[] {
  const candidates = pool.filter((t) => !exclude.has(t.id));
  const scored = candidates.map((t) => {
    let s = trackScore(t, history, affinity, now);
    const fr = finishRates.get(t.artist) ?? 0.5;
    if (fr > 0.6) s += 1.5;
    return { track: t, score: s };
  });
  scored.sort((a, b) => b.score - a.score);
  const picked: QueuePick[] = [];
  const usedArtists = new Set<string>();
  for (const { track } of scored) {
    if (picked.length >= count) break;
    if (usedArtists.has(track.artist) && picked.length < count - 1) continue;
    usedArtists.add(track.artist);
    const kind: QueueKind = picked.length % 3 === 0 ? 'similar' : picked.length % 3 === 1 ? 'rediscover' : 'wildcard';
    picked.push({ track, kind, reason: 'Picked by Afterglow' });
  }
  return picked;
}

export function buildQueue(
  history: ListenEvent[],
  catalog: Track[],
  seed: Track | null,
  options: BuildQueueOptions,
): BuildQueueResult {
  const { now, count, excludeIds, salt } = options;
  const exclude = new Set(excludeIds);
  const affinity = artistAffinity(history);
  const finishRates = artistFinishRate(history);

  const recentIds = new Set(history.slice(-20).map((e) => e.trackId));
  const rediscoverPool = catalog.filter((t) => recentIds.has(t.id));
  const similarPool = catalog.filter((t) => affinity.has(t.artist));
  const wildcardPool = catalog.filter((t) => !affinity.has(t.artist));

  const picks: QueuePick[] = [];
  const allExclude = new Set(exclude);

  // Similar
  const similar = pickFromPool(similarPool.length ? similarPool : catalog, history, affinity, finishRates, now + salt, Math.ceil(count * 0.5), allExclude);
  for (const p of similar) { picks.push({ ...p, kind: 'similar', reason: 'Because you like ' + p.track.artist }); allExclude.add(p.track.id); }

  // Rediscover
  const rediscover = pickFromPool(rediscoverPool.length ? rediscoverPool : catalog, history, affinity, finishRates, now + salt + 1, Math.ceil(count * 0.25), allExclude);
  for (const p of rediscover) { picks.push({ ...p, kind: 'rediscover', reason: 'A song you played before' }); allExclude.add(p.track.id); }

  // Wildcard
  const wildcard = pickFromPool(wildcardPool.length ? wildcardPool : catalog, history, affinity, finishRates, now + salt + 2, count - picks.length, allExclude);
  for (const p of wildcard) { picks.push({ ...p, kind: 'wildcard', reason: 'Something new to try' }); allExclude.add(p.track.id); }

  // Fill if needed
  if (picks.length < count) {
    const fill = pickFromPool(catalog, history, affinity, finishRates, now + salt + 3, count - picks.length, allExclude);
    for (const p of fill) { picks.push({ ...p, kind: 'wildcard', reason: 'Something new to try' }); allExclude.add(p.track.id); }
  }

  const meta: QueueMeta = {
    summary: seed ? `Built around ${seed.title}` : 'Built from your listening',
    gaps: [],
    counts: { similar: 0, rediscover: 0, wildcard: 0 },
  };
  const counts = { similar: 0, rediscover: 0, wildcard: 0 };
  for (const p of picks) counts[p.kind] += 1;
  meta.counts = counts;
  return { picks: picks.slice(0, count), meta };
}
