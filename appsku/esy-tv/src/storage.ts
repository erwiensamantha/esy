// src/storage.ts — persistence via Amazon's Vega AsyncStorage port
// (@amazon-devices/react-native-async-storage__async-storage).
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_PLAYLISTS,
  DEFAULT_PLAYLIST_URL,
  DEFAULT_SPORTS_URL,
  LEGACY_INDONESIA_URL,
  LEGACY_NEWS_URL,
  LEGACY_SPORTS_URL,
  type PlaylistSource,
  type QualityPref,
} from './config';
import type { Channel } from './m3u';

const KEYS = {
  favorites: 'esy.favorites',
  recents: 'esy.recents',
  playlistUrl: 'esy.playlistUrl',
  playlists: 'esy.playlists.v1',
  quality: 'esy.quality.v1',
  cache: 'esy.channelCache',
};

async function read<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

async function write(key: string, value: unknown) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* non-fatal */
  }
}

export const loadFavorites = () => read<string[]>(KEYS.favorites, []);
export const saveFavorites = (ids: string[]) => write(KEYS.favorites, ids);
export const loadRecents = () => read<string[]>(KEYS.recents, []);
export const saveRecents = (ids: string[]) => write(KEYS.recents, ids.slice(0, 20));
export const loadQuality = () => read<QualityPref>(KEYS.quality, 'best');
export const saveQuality = (q: QualityPref) => write(KEYS.quality, q);

export async function loadPlaylists(): Promise<PlaylistSource[]> {
  const saved = await read<PlaylistSource[] | null>(KEYS.playlists, null);
  if (saved && Array.isArray(saved) && saved.length > 0) {
    let migrated = false;
    const upgraded: PlaylistSource[] = [];
    for (const p of saved) {
      // Remove legacy built-in News Only playlist
      if (p.id === 'news' && p.url.trim() === LEGACY_NEWS_URL) {
        migrated = true;
        continue;
      }
      // Upgrade legacy Indonesia TV URL
      if (p.id === 'indonesia' && p.url.trim() === LEGACY_INDONESIA_URL) {
        migrated = true;
        upgraded.push({ ...p, url: DEFAULT_PLAYLIST_URL });
        continue;
      }
      // Upgrade legacy Sports Only URL to appsku/sports-free.m3u
      if (p.id === 'sports' && p.url.trim() === LEGACY_SPORTS_URL) {
        migrated = true;
        upgraded.push({ ...p, url: DEFAULT_SPORTS_URL });
        continue;
      }
      upgraded.push(p);
    }
    const finalList = upgraded.length > 0 ? upgraded : DEFAULT_PLAYLISTS.map((p) => ({ ...p }));
    if (migrated) {
      write(KEYS.playlists, finalList);
    }
    return finalList;
  }
  // One-time migration from legacy single-URL storage while keeping built-in News & Sports playlists
  const legacyUrl = await read<string | null>(KEYS.playlistUrl, null);
  const defaults = DEFAULT_PLAYLISTS.map((p) => ({ ...p }));
  if (legacyUrl && legacyUrl.trim() && !defaults.some((p) => p.url === legacyUrl.trim())) {
    defaults.push({
      id: 'custom-legacy',
      name: 'Custom Playlist',
      url: legacyUrl.trim(),
      enabled: true,
    });
  }
  return defaults;
}

export const savePlaylists = (sources: PlaylistSource[]) =>
  write(KEYS.playlists, sources);

export const loadCachedChannels = () => read<Channel[]>(KEYS.cache, []);
export const saveCachedChannels = (ch: Channel[]) =>
  write(KEYS.cache, ch.slice(0, 2000));
