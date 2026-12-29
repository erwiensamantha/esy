// src/storage.ts — persistence via Amazon's Vega AsyncStorage port
// (@amazon-devices/react-native-async-storage__async-storage).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Channel } from './m3u';

const KEYS = { favorites: 'esy.favorites', recents: 'esy.recents', playlistUrl: 'esy.playlistUrl', cache: 'esy.channelCache' };
async function read<T>(key: string, fallback: T): Promise<T> {
  try { const v = await AsyncStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; }
  catch { return fallback; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* non-fatal */ }
}
export const loadFavorites = () => read<string[]>(KEYS.favorites, []);
export const saveFavorites = (ids: string[]) => write(KEYS.favorites, ids);
export const loadRecents = () => read<string[]>(KEYS.recents, []);
export const saveRecents = (ids: string[]) => write(KEYS.recents, ids.slice(0, 20));
export const loadPlaylistUrl = () => read<string | null>(KEYS.playlistUrl, null);
export const savePlaylistUrl = (url: string) => write(KEYS.playlistUrl, url);
export const loadCachedChannels = () => read<Channel[]>(KEYS.cache, []);
export const saveCachedChannels = (ch: Channel[]) => write(KEYS.cache, ch);
