/** Fuzzy search helpers: tolerant of typos and missing words. */

export function normalize(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(s: string): string[] {
  return normalize(s).split(' ').filter((t) => t.length >= 2);
}

/** Levenshtein distance, capped for performance. */
export function editDistance(a: string, b: string, cap = 3): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let curr = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > cap) return cap + 1;
    prev = curr;
  }
  return prev[b.length];
}

/** Score how well a query matches a text. Higher = better. 0 = no match. */
export function fuzzyScore(query: string, text: string): number {
  const q = tokens(query);
  const t = tokens(text);
  if (q.length === 0 || t.length === 0) return 0;
  const tset = new Set(t);
  let score = 0;
  let matched = 0;
  for (const qt of q) {
    if (tset.has(qt)) {
      score += 3;
      matched += 1;
      continue;
    }
    // fuzzy token match
    let best = 0;
    for (const tt of t) {
      const d = editDistance(qt, tt, 2);
      if (d <= 2) {
        const sim = 1 - d / Math.max(qt.length, tt.length);
        if (sim > best) best = sim;
      }
    }
    if (best > 0) {
      score += best * 2;
      matched += best;
    }
  }
  // coverage bonus
  score += (matched / q.length) * 2;
  // phrase bonus: query tokens appear in order
  let order = 0;
  let ti = 0;
  for (const qt of q) {
    while (ti < t.length && t[ti] !== qt && editDistance(t[ti], qt, 1) > 1) ti += 1;
    if (ti < t.length) {
      order += 1;
      ti += 1;
    }
  }
  score += (order / q.length) * 1.5;
  return score;
}

/** Best fuzzy match from a list of candidates. */
export function bestMatch<T>(query: string, items: T[], getText: (x: T) => string): { item: T; score: number } | null {
  let best: { item: T; score: number } | null = null;
  for (const it of items) {
    const s = fuzzyScore(query, getText(it));
    if (!best || s > best.score) best = { item: it, score: s };
  }
  return best && best.score > 0 ? best : null;
}
