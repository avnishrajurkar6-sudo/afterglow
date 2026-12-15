import type { Track } from '../types';

export interface CoverLook {
  bg: string;
  fg: string;
  accent: string;
  pattern: 0 | 1 | 2;
  initials: string;
}

const PALETTES = [
  { bg: '#D9542B', fg: '#FBF4E8', accent: '#F4AE3D' },
  { bg: '#F4AE3D', fg: '#1A1613', accent: '#D9542B' },
  { bg: '#2D5B4C', fg: '#F2E7D5', accent: '#F4AE3D' },
  { bg: '#16332E', fg: '#F2E7D5', accent: '#E4522C' },
  { bg: '#1A1613', fg: '#F2E7D5', accent: '#E4522C' },
  { bg: '#C97B5A', fg: '#1A1613', accent: '#FBF4E8' },
  { bg: '#8FA99B', fg: '#1A1613', accent: '#FBF4E8' },
  { bg: '#E7C68B', fg: '#1A1613', accent: '#2D5B4C' },
];

export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function initialsFor(title: string, artist: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? '');
  const joined = letters.join('');
  if (joined.length >= 2) return joined;
  const fallback = Array.from(artist.replace(/[^\p{L}\p{N}]/gu, '')).slice(0, 2).join('').toUpperCase();
  return (joined + fallback).slice(0, 2) || 'AG';
}

export function coverLook(track: Pick<Track, 'id' | 'title' | 'artist'>): CoverLook {
  const hash = hashString(track.id || track.title);
  const palette = PALETTES[hash % PALETTES.length];
  return {
    ...palette,
    pattern: (Math.floor(hash / 7) % 3) as 0 | 1 | 2,
    initials: initialsFor(track.title, track.artist),
  };
}

/** A soft deterministic color for small decorative bits tied to a track. */
export function accentFor(track: Pick<Track, 'id' | 'title' | 'artist'>): string {
  return coverLook(track).accent;
}

/** Flat SVG patterns for fallback covers. No CSS gradients are used anywhere. */
export function coverPatternUrl(pattern: 0 | 1 | 2, accent: string): string {
  const color = encodeURIComponent(accent);
  if (pattern === 0) {
    return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='22'%3E%3Ccircle cx='5' cy='5' r='2.4' fill='${color}' fill-opacity='.58'/%3E%3C/svg%3E")`;
  }
  if (pattern === 1) {
    return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cg fill='none' stroke='${color}' stroke-opacity='.6' stroke-width='9'%3E%3Ccircle cx='122' cy='122' r='26'/%3E%3Ccircle cx='122' cy='122' r='54'/%3E%3Ccircle cx='122' cy='122' r='82'/%3E%3Ccircle cx='122' cy='122' r='110'/%3E%3C/g%3E%3C/svg%3E")`;
  }
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='30'%3E%3Cpath d='M-8 30 L30 -8 M8 38 L38 8' stroke='${color}' stroke-opacity='.44' stroke-width='6'/%3E%3C/svg%3E")`;
}
