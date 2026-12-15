import type {
  ListenEvent,
  QueueBuild,
  QueueGap,
  QueueKind,
  QueueMeta,
  QueuePick,
  TimeBucket,
  Track,
  TrackInsights,
} from '../types';
import { BUCKET_LABEL, describeGap, getTimeBucket, plural, shortText } from './format';
import { editDistance } from './search';

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** An artist must have been away at least this long to earn a "welcome back" slot. */
export const REDISCOVER_AFTER_MS = 6 * HOUR;

/** First three slots are always: similar, welcome back, wildcard. */
export const QUEUE_PATTERN: QueueKind[] = [
  'similar',
  'rediscover',
  'wildcard',
  'similar',
  'similar',
  'rediscover',
  'similar',
  'wildcard',
];

const BUCKET_INDEX: Record<TimeBucket, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  night: 3,
};

const STOP_WORDS = new Set([
  'official', 'video', 'audio', 'lyric', 'lyrics', 'visualizer', 'music', 'full', 'song', 'songs',
  'hd', 'hq', '4k', 'remix', 'version', 'feat', 'ft', 'mix', 'live', 'performance', 'slowed',
  'reverb', 'from', 'with', 'the', 'and', 'for', 'you', 'your', 'are', 'that', 'this', 'what', 'how',
  'its', 'out', 'now', 'new', 'status', 'whatsapp', 'video', 'full', 'original', 'cover',
]);

export interface QueueOptions {
  now?: number;
  count?: number;
  excludeIds?: string[];
  /** Changes tie-breaks and the wildcard roll, so "Rebuild" gives a new mix. */
  salt?: number | string;
}

interface Taste {
  displayName: string;
  weight: number;
  plays: number;
  finishes: number;
  skips: number;
  repeats: number;
  likes: number;
  lastPlayed: number;
  lastFinished: number;
  buckets: [number, number, number, number];
}

interface Profile {
  artists: Map<string, Taste>;
  tracks: Map<string, Taste>;
  tokens: Map<string, number>;
  coPlay: Map<string, Map<string, number>>;
  counts: { play: number; finish: number; skip: number; repeat: number; like: number };
}

interface SeedInfo {
  track: Track;
  artistKey: string;
  tokens: string[];
  finishedBefore: boolean;
}

export function artistKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+-\s+topic$/i, '')
    .replace(/\s+/g, ' ');
}

export function titleTokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token) && !/^\d+$/.test(token));
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function blankTaste(displayName: string): Taste {
  return {
    displayName,
    weight: 0,
    plays: 0,
    finishes: 0,
    skips: 0,
    repeats: 0,
    likes: 0,
    lastPlayed: 0,
    lastFinished: 0,
    buckets: [0, 0, 0, 0],
  };
}

function ensureTaste(map: Map<string, Taste>, key: string, displayName: string): Taste {
  let taste = map.get(key);
  if (!taste) {
    taste = blankTaste(displayName);
    map.set(key, taste);
  } else if ((!taste.displayName || taste.displayName === 'YouTube') && displayName) {
    taste.displayName = displayName;
  }
  return taste;
}

function eventBucket(event: ListenEvent): TimeBucket {
  if (event.bucket && event.bucket in BUCKET_INDEX) return event.bucket;
  return getTimeBucket(event.at);
}

/** Turn listening events into recency-weighted artist, track and time-of-day taste. */
export function buildProfile(history: ListenEvent[], now: number): Profile {
  const profile: Profile = {
    artists: new Map(),
    tracks: new Map(),
    tokens: new Map(),
    coPlay: new Map(),
    counts: { play: 0, finish: 0, skip: 0, repeat: 0, like: 0 },
  };

  const sorted = [...history].sort((a, b) => a.at - b.at);
  const recentPlays: { trackId: string; at: number }[] = [];

  const addTokens = (title: string, delta: number) => {
    for (const token of titleTokens(title)) {
      profile.tokens.set(token, (profile.tokens.get(token) ?? 0) + delta);
    }
  };

  for (const event of sorted) {
    const age = Math.max(0, now - event.at);
    const fresh = Math.exp(-age / (21 * DAY));
    const bucket = eventBucket(event);
    const bucketIndex = BUCKET_INDEX[bucket];
    const a = ensureTaste(profile.artists, artistKey(event.artist), event.artist);
    const t = ensureTaste(profile.tracks, event.trackId, event.title);
    const title = event.title || t.displayName;

    if (event.type === 'play') {
      profile.counts.play += 1;
      a.plays += 1;
      t.plays += 1;
      a.lastPlayed = Math.max(a.lastPlayed, event.at);
      t.lastPlayed = Math.max(t.lastPlayed, event.at);
      a.weight += 1.0 * fresh;
      t.weight += 1.0 * fresh;
      a.buckets[bucketIndex] += 1.0 * fresh;
      t.buckets[bucketIndex] += 1.0 * fresh;
      addTokens(title, 0.6 * fresh);
      addTokens(a.displayName, 0.25 * fresh);

      for (const recent of recentPlays) {
        if (event.at - recent.at > 45 * 60_000) continue;
        if (recent.trackId === event.trackId) continue;
        const forward = profile.coPlay.get(recent.trackId) ?? new Map<string, number>();
        forward.set(event.trackId, (forward.get(event.trackId) ?? 0) + 1);
        profile.coPlay.set(recent.trackId, forward);
        const backward = profile.coPlay.get(event.trackId) ?? new Map<string, number>();
        backward.set(recent.trackId, (backward.get(recent.trackId) ?? 0) + 1);
        profile.coPlay.set(event.trackId, backward);
      }
      recentPlays.push({ trackId: event.trackId, at: event.at });
      if (recentPlays.length > 6) recentPlays.shift();
    } else if (event.type === 'finish') {
      profile.counts.finish += 1;
      a.finishes += 1;
      t.finishes += 1;
      a.lastFinished = Math.max(a.lastFinished, event.at);
      t.lastFinished = Math.max(t.lastFinished, event.at);
      a.weight += 1.8 * fresh;
      t.weight += 2.2 * fresh;
      a.buckets[bucketIndex] += 1.8 * fresh;
      t.buckets[bucketIndex] += 2.0 * fresh;
      addTokens(title, 1.0 * fresh);
    } else if (event.type === 'repeat') {
      profile.counts.repeat += 1;
      a.repeats += 1;
      t.repeats += 1;
      a.weight += 1.5 * fresh;
      t.weight += 2.0 * fresh;
      a.buckets[bucketIndex] += 1.5 * fresh;
      t.buckets[bucketIndex] += 1.7 * fresh;
      addTokens(title, 0.8 * fresh);
    } else if (event.type === 'skip') {
      profile.counts.skip += 1;
      a.skips += 1;
      t.skips += 1;
      a.weight -= 1.2 * fresh;
      t.weight -= 1.8 * fresh;
      a.buckets[bucketIndex] -= 1.2 * fresh;
      t.buckets[bucketIndex] -= 1.8 * fresh;
      addTokens(title, -0.5 * fresh);
    } else if (event.type === 'like') {
      profile.counts.like += 1;
      a.likes += 1;
      t.likes += 1;
      a.weight += 1.2 * fresh;
      t.weight += 3.2 * fresh;
      a.buckets[bucketIndex] += 1.8 * fresh;
      t.buckets[bucketIndex] += 2.2 * fresh;
      addTokens(title, 1.0 * fresh);
    } else if (event.type === 'unlike') {
      profile.counts.like = Math.max(0, profile.counts.like - 1);
      a.likes = Math.max(0, a.likes - 1);
      t.likes = Math.max(0, t.likes - 1);
      a.weight -= 1.2 * fresh;
      t.weight -= 3.2 * fresh;
      a.buckets[bucketIndex] -= 1.8 * fresh;
      t.buckets[bucketIndex] -= 2.2 * fresh;
      addTokens(title, -1.0 * fresh);
    }
  }

  return profile;
}

function pluralList(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function isPlaceholderArtist(name: string): boolean {
  return !name || /^(youtube|on this phone|unknown artist)$/i.test(name.trim());
}

function quote(text: string, max = 34): string {
  return `“${shortText(text, max)}”`;
}

/**
 * Build an explainable "next up" queue.
 *
 * Every pick is one of three kinds:
 *  - similar:     nearby to the seed (same artist, shared title words, co-played)
 *  - rediscover:  an artist heard before but not for at least six hours
 *  - wildcard:    an artist never played before
 *
 * Scores use recency-weighted plays, skips, finishes, repeats, likes, and
 * time-of-day affinity. When a kind has no candidates, the slot is left open
 * and a gap message explains why instead of faking a pick.
 */
export function buildQueue(history: ListenEvent[], catalog: Track[], seed: Track | null, options: QueueOptions = {}): QueueBuild {
  const now = options.now ?? Date.now();
  const count = Math.min(Math.max(options.count ?? 8, 1), QUEUE_PATTERN.length);
  const salt = options.salt ?? now;
  const bucket = getTimeBucket(now);
  const bucketIndex = BUCKET_INDEX[bucket];
  const bucketLabel = BUCKET_LABEL[bucket];

  const profile = buildProfile(history, now);
  const excluded = new Set<string>(options.excludeIds ?? []);
  if (seed) excluded.add(seed.id);

  const seen = new Set<string>();
  const rawPool: Track[] = [];
  for (const track of catalog) {
    if (seen.has(track.id) || !track || !track.id) continue;
    seen.add(track.id);
    rawPool.push(track);
  }

  const isDisliked = (track: Track): boolean => {
    const t = profile.tracks.get(track.id);
    const a = profile.artists.get(artistKey(track.artist));
    if (t && t.skips >= 2 && t.finishes === 0 && t.likes === 0) return true;
    if (a && a.skips >= 3 && a.finishes === 0 && a.likes === 0) return true;
    return false;
  };

  const filteredPool = rawPool.filter((track) => !isDisliked(track));
  const pool = filteredPool.length > 0 ? filteredPool : rawPool;

  let seedInfo: SeedInfo | null = null;
  if (seed) {
    seedInfo = {
      track: seed,
      artistKey: artistKey(seed.artist),
      tokens: titleTokens(seed.title),
      finishedBefore: history.some((event) => event.trackId === seed.id && event.type === 'finish'),
    };
  }

  const usedIds = new Set<string>(excluded);
  const chosen: QueuePick[] = [];
  const artistUse = new Map<string, number>();
  const wildcardArtists = new Set<string>();

  const available = (): Track[] => pool.filter((track) => !usedIds.has(track.id));

  const affinity = (track: Track): number => {
    const key = artistKey(track.artist);
    const a = profile.artists.get(key);
    const t = profile.tracks.get(track.id);
    let score = 0;
    score += (t?.weight ?? 0) * 1.3;
    score += (a?.weight ?? 0) * 1.0;
    score += (t?.buckets[bucketIndex] ?? 0) * 0.9;
    score += (a?.buckets[bucketIndex] ?? 0) * 1.7;
    // novelty bonus for tracks rarely/never played
    const plays = t?.plays ?? 0;
    score += plays === 0 ? 0.6 : Math.max(0, 0.4 - plays * 0.05);
    // skip penalty
    const skips = t?.skips ?? 0;
    const finishes = t?.finishes ?? 0;
    if (skips > 0 && finishes === 0) score -= 0.8 * skips;
    const tokens = new Set([...titleTokens(track.title), ...titleTokens(track.artist)]);
    let tokenScore = 0;
    for (const token of tokens) {
      const weight = profile.tokens.get(token) ?? 0;
      if (weight > 0) tokenScore += weight;
    }
    score += Math.min(tokenScore, 4) * 0.3;
    // diversity: penalize overused artists
    const used = artistUse.get(key) ?? 0;
    score -= used * 1.2;
    return score;
  };

  const evidenceFor = (track: Track) => {
    if (!seedInfo) return null;
    const candidateArtist = artistKey(track.artist);
    const sameArtist = candidateArtist === seedInfo.artistKey && !isPlaceholderArtist(track.artist);
    const candidateTokens = new Set(titleTokens(track.title));
    // fuzzy token overlap: count tokens within edit distance 1
    const shared = seedInfo.tokens.filter((token) =>
      candidateTokens.has(token) || [...candidateTokens].some((ct) => editDistance(ct, token, 1) <= 1),
    );
    const coPlay = profile.coPlay.get(seedInfo.track.id)?.get(track.id) ?? 0;
    const sameQuery = Boolean(seedInfo.track.query && track.query && seedInfo.track.query === track.query);
    const score =
      (sameArtist ? 4.5 : 0) +
      Math.min(shared.length, 4) * 0.85 +
      Math.min(coPlay, 4) * 1.0 +
      (sameQuery ? 0.4 : 0) +
      affinity(track) * 0.35;
    const evidence: 'artist' | 'token' | 'coplay' | null = sameArtist
      ? 'artist'
      : shared.length > 0
        ? 'token'
        : coPlay > 0
          ? 'coplay'
          : null;
    return { score, evidence, shared, coPlay };
  };

  const pickSimilar = (): QueuePick | null => {
    if (!seedInfo) return null;
    const options2: { track: Track; score: number; evidence: ReturnType<typeof evidenceFor> }[] = [];
    for (const track of available()) {
      const evidence = evidenceFor(track);
      if (!evidence || !evidence.evidence) continue;
      const key = artistKey(track.artist);
      const usedArtist = artistUse.get(key) ?? 0;
      const score = evidence.score + affinity(track) - usedArtist * 0.8;
      options2.push({ track, score, evidence });
    }
    if (options2.length === 0) return null;
    options2.sort((a, b) => b.score - a.score || a.track.title.localeCompare(b.track.title));
    const best = options2[0];
    const track = best.track;
    const evidence = best.evidence;
    if (!evidence || !evidence.evidence) return null;

    let reason: string;
    if (evidence.evidence === 'artist') {
      reason = seedInfo.finishedBefore
        ? `Because you finished ${quote(seedInfo.track.title)} — more from ${track.artist}.`
        : `More from ${track.artist}, like ${quote(seedInfo.track.title)}.`;
    } else if (evidence.evidence === 'token') {
      reason = `Shares the “${evidence.shared[0]}” thread with ${quote(seedInfo.track.title, 30)}.`;
    } else {
      reason = `You often play this after ${quote(seedInfo.track.title, 34)}.`;
    }
    return { track, kind: 'similar', reason };
  };

  const pickRediscover = (): QueuePick | null => {
    const ranked = [...profile.artists.entries()]
      .filter(([key, taste]) => {
        if (taste.plays < 1) return false;
        if (seedInfo && key === seedInfo.artistKey) return false;
        if (artistUse.has(key) || wildcardArtists.has(key)) return false;
        if (now - taste.lastPlayed < REDISCOVER_AFTER_MS) return false;
        if (taste.skips >= 3 && taste.finishes === 0 && taste.likes === 0) return false;
        // A welcome-back pick must have earned it. Skipped-heavy artists stay out.
        const positive =
          taste.finishes > 0 || taste.repeats > 0 || taste.likes > 0 || taste.weight >= 0.25;
        if (!positive) return false;
        return true;
      })
      .map(([key, taste]) => ({
        key,
        taste,
        gap: now - taste.lastPlayed,
      }))
      .sort((a, b) => {
        const gapA = a.gap + Math.max(0, a.taste.weight) * 0.5 * DAY;
        const gapB = b.gap + Math.max(0, b.taste.weight) * 0.5 * DAY;
        return gapB - gapA;
      });

    for (const candidateArtist of ranked) {
      const options2 = available()
        .filter((track) => artistKey(track.artist) === candidateArtist.key)
        .map((track) => ({
          track,
          score:
            affinity(track) +
            (profile.tracks.get(track.id)?.likes ?? 0) * 0.8 +
            (profile.tracks.get(track.id)?.finishes ?? 0) * 0.25,
        }))
        .sort((a, b) => b.score - a.score || a.track.title.localeCompare(b.track.title));
      if (options2.length === 0) continue;

      const taste = candidateArtist.taste;
      const gapText = describeGap(candidateArtist.gap);
      const name = taste.displayName || options2[0].track.artist;
      const isKeeper = taste.finishes > 0 || taste.repeats > 0 || taste.likes > 0;
      const reason = isKeeper
        ? `You haven't played ${name} in ${gapText} — one of your keepers is back.`
        : `You haven't played ${name} in ${gapText} — a welcome-back pick.`;
      return { track: options2[0].track, kind: 'rediscover', reason };
    }
    return null;
  };

  const pickWildcard = (): QueuePick | null => {
    const candidates = available().filter((track) => {
      const key = artistKey(track.artist);
      const taste = profile.artists.get(key);
      const neverPlayed = !taste || taste.plays === 0;
      return neverPlayed && !wildcardArtists.has(key);
    });
    if (candidates.length === 0) return null;

    const rng = mulberry32(hashString(`${String(salt)}|wildcard|${chosen.length}`));
    const addedTimes = candidates.map((track) => track.addedAt || 0);
    const minAdded = Math.min(...addedTimes);
    const maxAdded = Math.max(...addedTimes);
    const span = Math.max(1, maxAdded - minAdded);
    const scored = candidates
      .map((track) => {
        const recency = ((track.addedAt || 0) - minAdded) / span;
        return { track, roll: rng() + recency * 0.25 };
      })
      .sort((a, b) => b.roll - a.roll);
    const track = scored[0].track;
    const key = artistKey(track.artist);

    const variants = isPlaceholderArtist(track.artist)
      ? [
          'A wildcard from your own phone — a new voice in the room.',
          'Wildcard: something local that has not had a spin yet.',
        ]
      : [
          `New artist for you — ${track.artist} hasn't had a spin yet.`,
          `Wildcard: ${track.artist} is new here, outside your usual rotation.`,
          `A blind pick for you: ${track.artist} is a first-time artist.`,
        ];
    const variant = variants[Math.floor(rng() * variants.length) % variants.length];
    wildcardArtists.add(key);
    return { track, kind: 'wildcard', reason: variant };
  };

  const pickFor = (kind: QueueKind): QueuePick | null => {
    if (kind === 'similar') return pickSimilar();
    if (kind === 'rediscover') return pickRediscover();
    return pickWildcard();
  };

  const addPick = (pick: QueuePick) => {
    chosen.push(pick);
    usedIds.add(pick.track.id);
    const key = artistKey(pick.track.artist);
    artistUse.set(key, (artistUse.get(key) ?? 0) + 1);
  };

  for (const kind of QUEUE_PATTERN.slice(0, count)) {
    if (chosen.length >= count) break;
    const pick = pickFor(kind);
    if (pick) addPick(pick);
  }

  // Top up with the same three kinds, rotating, until the queue is full.
  let misses = 0;
  while (chosen.length < count && misses < 3) {
    const kind = (['similar', 'rediscover', 'wildcard'] as QueueKind[])[misses];
    const pick = pickFor(kind);
    if (pick) {
      addPick(pick);
      misses = 0;
    } else {
      misses += 1;
    }
  }

  const counts: Record<QueueKind, number> = { similar: 0, rediscover: 0, wildcard: 0 };
  for (const pick of chosen) counts[pick.kind] += 1;

  const gaps: QueueGap[] = [];
  if (counts.similar === 0) {
    gaps.push({
      kind: 'similar',
      message: seedInfo
        ? 'No close neighbours in your crate yet. Search for another song or play a little more, and similar picks will land here.'
        : 'Play a song first, and Afterglow can line up similar neighbours.',
    });
  }
  if (counts.rediscover === 0) {
    const hasKnownArtist = [...profile.artists.values()].some((taste) => taste.plays > 0);
    gaps.push({
      kind: 'rediscover',
      message: hasKnownArtist
        ? 'No old favourite has been away long enough yet. This slot wakes up after a few hours apart.'
        : 'Your welcome-back slot is still warming up. Play a few artists, and one you have not heard in a while will return here.',
    });
  }
  if (counts.wildcard === 0) {
    gaps.push({
      kind: 'wildcard',
      message: 'No new artist is waiting in your crate. Search for something fresh and a wildcard will land here.',
    });
  }

  const { counts: eventCounts } = profile;
  const historyParts: string[] = [];
  if (eventCounts.play > 0) historyParts.push(plural(eventCounts.play, 'play'));
  if (eventCounts.finish > 0) historyParts.push(plural(eventCounts.finish, 'finish', 'finishes'));
  if (eventCounts.skip > 0) historyParts.push(plural(eventCounts.skip, 'skip'));
  if (eventCounts.repeat > 0) historyParts.push(plural(eventCounts.repeat, 'replay'));
  if (eventCounts.like > 0) historyParts.push(plural(eventCounts.like, 'like'));

  let topArtist: string | undefined;
  let topWeight = 0;
  for (const taste of profile.artists.values()) {
    if (taste.weight > topWeight && !isPlaceholderArtist(taste.displayName)) {
      topWeight = taste.weight;
      topArtist = taste.displayName;
    }
  }

  const summary =
    historyParts.length === 0
      ? 'Fresh start. Play something and this mix starts learning.'
      : `${bucketLabel} mix — learned from ${pluralList(historyParts)}.`;

  const meta: QueueMeta = {
    bucket,
    bucketLabel,
    generatedAt: now,
    historyCount: history.length,
    counts,
    gaps,
    summary,
    topArtist: topWeight >= 0.8 ? topArtist : undefined,
    seedId: seed?.id,
  };

  return { picks: chosen, meta };
}

/** Per-track and per-artist stats for the "listening notes" on Now Playing. */
export function trackInsights(history: ListenEvent[], track: Track, _now = Date.now()): TrackInsights {
  let plays = 0;
  let finishes = 0;
  let skips = 0;
  let repeats = 0;
  const key = artistKey(track.artist);
  const artistBucketCounts = [0, 0, 0, 0];
  let artistPlays = 0;

  for (const event of history) {
    if (event.trackId === track.id) {
      if (event.type === 'play') plays += 1;
      else if (event.type === 'finish') finishes += 1;
      else if (event.type === 'skip') skips += 1;
      else if (event.type === 'repeat') repeats += 1;
    }
    if (artistKey(event.artist) === key) {
      const index = BUCKET_INDEX[eventBucket(event)];
      if (event.type === 'play') {
        artistPlays += 1;
        artistBucketCounts[index] += 1;
      } else if (event.type === 'finish' || event.type === 'repeat' || event.type === 'like') {
        artistBucketCounts[index] += 1;
      } else if (event.type === 'skip' || event.type === 'unlike') {
        artistBucketCounts[index] -= 1;
      }
    }
  }

  let topBucket: TimeBucket | undefined;
  let topValue = 0;
  (Object.keys(BUCKET_INDEX) as TimeBucket[]).forEach((bucket) => {
    const value = artistBucketCounts[BUCKET_INDEX[bucket]];
    if (value > topValue) {
      topValue = value;
      topBucket = bucket;
    }
  });

  const finishRate = plays > 0 ? Math.round(Math.min(1, finishes / plays) * 100) : 0;

  let line: string;
  if (plays === 0) {
    line = 'First spin. Afterglow is listening.';
  } else if (finishes > 0 && repeats > 0) {
    line = "You replay this one. It's a keeper.";
  } else if (finishes > 0) {
    line = 'You finish this one. It stays in your rotation.';
  } else if (skips > 0) {
    line = "You've skipped this before. This time it gets another chance.";
  } else if (topBucket) {
    line = `You play ${track.artist} most in the ${BUCKET_LABEL[topBucket].toLowerCase()}.`;
  } else {
    line = `You've played this ${plural(plays, 'time')}.`;
  }

  return { plays, finishes, skips, repeats, finishRate, artistPlays, topBucket, line };
}
