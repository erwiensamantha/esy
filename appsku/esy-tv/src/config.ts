// src/config.ts — ESY TV v2.2.0 configuration, default playlists, & Midnight Cinema TV palette.
export const APP = {
  name: 'ESY TV',
  version: '2.2.0',
  tagline: 'Modern Live IPTV for Fire TV Vega OS',
  themeColor: '#F5B731',
  themeSoft: 'rgba(245, 183, 49, 0.14)',
  themeGlow: 'rgba(245, 183, 49, 0.24)',
  background: '#090B10',
  stageBg: '#05070B',
  drawerBg: '#10141F',
  surface: '#161C2B',
  surfaceElevated: '#1D2538',
  surfaceFocused: '#242E46',
  borderSubtle: '#222B3E',
  borderStrong: '#33415C',
  text: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#8A98B0',
  liveRed: '#EF4444',
  successGreen: '#22C55E',
};

export type QualityPref = 'best' | '1080p' | '720p' | '480p' | '360p';

export const QUALITY_OPTIONS: { id: QualityPref; label: string; shortLabel: string; maxHeight: number }[] = [
  { id: 'best', label: 'Best (Auto)', shortLabel: 'Best', maxHeight: 9999 },
  { id: '1080p', label: '1080p HD', shortLabel: '1080p', maxHeight: 1080 },
  { id: '720p', label: '720p HD', shortLabel: '720p', maxHeight: 720 },
  { id: '480p', label: '480p SD', shortLabel: '480p', maxHeight: 480 },
  { id: '360p', label: '360p Low', shortLabel: '360p', maxHeight: 360 },
];

export type PlaylistSource = {
  id: string;
  name: string;
  url: string;
  /** Optional category override so the playlist appears cleanly under its own menu tab. */
  category?: string;
  enabled: boolean;
};

export const LEGACY_INDONESIA_URL =
  'https://nexonic-technologies.github.io/nexonic-iptv/playlists/countries/id.m3u';
export const LEGACY_NEWS_URL =
  'https://iptv-org.github.io/iptv/categories/news.m3u';
export const LEGACY_SPORTS_URL =
  'https://iptv-org.github.io/iptv/categories/sports.m3u';

export const DEFAULT_PLAYLIST_URL =
  'https://raw.githubusercontent.com/erwiensamantha/esy/main/appsku/indonesia-fta.m3u';
export const DEFAULT_SPORTS_URL =
  'https://raw.githubusercontent.com/erwiensamantha/esy/main/appsku/sports-free.m3u';

export const DEFAULT_PLAYLISTS: PlaylistSource[] = [
  {
    id: 'indonesia',
    name: 'Indonesia TV',
    url: DEFAULT_PLAYLIST_URL,
    enabled: true,
  },
  {
    id: 'sports',
    name: 'Sports Only',
    url: DEFAULT_SPORTS_URL,
    category: 'Sports',
    enabled: true,
  },
];
