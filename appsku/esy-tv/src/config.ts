// src/config.ts — ESY TV configuration, default playlists, & 10-foot TV theme palette.
export const APP = {
  name: 'ESY TV',
  version: '1.3.0',
  tagline: 'Live TV · News · Sports',
  themeColor: '#F5B731',
  themeGlow: 'rgba(245, 183, 49, 0.22)',
  background: '#0D0F14',
  sidebarBg: '#121620',
  surface: '#171C28',
  surfaceFocused: '#232B3D',
  borderSubtle: '#262E40',
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  liveRed: '#EF4444',
  successGreen: '#22C55E',
};

export type PlaylistSource = {
  id: string;
  name: string;
  url: string;
  /** Optional category override so the playlist appears cleanly under its own menu tab. */
  category?: string;
  enabled: boolean;
};

export const DEFAULT_PLAYLIST_URL =
  'https://nexonic-technologies.github.io/nexonic-iptv/playlists/countries/id.m3u';
export const SOURCE_PAGE_URL =
  'https://nexonic-technologies.github.io/nexonic-iptv/countries/id/';

export const DEFAULT_PLAYLISTS: PlaylistSource[] = [
  {
    id: 'indonesia',
    name: 'Indonesia TV',
    url: DEFAULT_PLAYLIST_URL,
    enabled: true,
  },
  {
    id: 'news',
    name: 'News Only',
    url: 'https://iptv-org.github.io/iptv/categories/news.m3u',
    category: 'News',
    enabled: true,
  },
  {
    id: 'sports',
    name: 'Sports Only',
    url: 'https://iptv-org.github.io/iptv/categories/sports.m3u',
    category: 'Sports',
    enabled: true,
  },
];
