// App.tsx — ESY TV: Indonesian live TV for Fire TV (Vega OS).
// Home (category rail + channel grid) -> Player; Favorites, Recently
// Watched and Settings (playlist source, refresh, about) included.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { APP, DEFAULT_PLAYLIST_URL, SOURCE_PAGE_URL } from './src/config';
import { fetchPlaylist, type Channel } from './src/m3u';
import Player from './src/Player';
import {
  loadCachedChannels, loadFavorites, loadPlaylistUrl, loadRecents,
  saveCachedChannels, saveFavorites, savePlaylistUrl, saveRecents,
} from './src/storage';

const RAIL = ['All', 'General', 'Culture', 'Lifestyle', 'News', 'Entertainment', 'Favorites', 'Recent', 'Settings'];

export default function App() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [rail, setRail] = useState('All');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);
  const [playing, setPlaying] = useState<Channel | null>(null);
  const [playlistUrl, setPlaylistUrl] = useState(DEFAULT_PLAYLIST_URL);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_PLAYLIST_URL);

  const refresh = useCallback(async (url: string) => {
    setState((s) => (channels.length ? s : 'loading'));
    try {
      const { channels: fresh } = await fetchPlaylist(url);
      setChannels(fresh); setState('ready');
      saveCachedChannels(fresh); // last good list, for offline starts
    } catch {
      setState(channels.length ? 'ready' : 'error'); // keep cached list if we have one
    }
  }, [channels.length]);

  useEffect(() => {
    (async () => {
      const [fav, rec, savedUrl, cached] = await Promise.all([
        loadFavorites(), loadRecents(), loadPlaylistUrl(), loadCachedChannels(),
      ]);
      setFavorites(fav); setRecents(rec);
      if (cached.length) { setChannels(cached); setState('ready'); }
      const url = savedUrl || DEFAULT_PLAYLIST_URL;
      setPlaylistUrl(url); setDraftUrl(url);
      refresh(url);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = useMemo(() => {
    if (rail === 'All') return channels;
    if (rail === 'Favorites') return channels.filter((ch) => favorites.includes(ch.id));
    if (rail === 'Recent') return recents.map((id) => channels.find((ch) => ch.id === id)).filter(Boolean) as Channel[];
    return channels.filter((ch) => ch.group.toLowerCase() === rail.toLowerCase());
  }, [channels, rail, favorites, recents]);

  const toggleFavorite = (id: string) => {
    const next = favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id];
    setFavorites(next); saveFavorites(next);
  };
  const play = (ch: Channel) => {
    setPlaying(ch);
    const next = [ch.id, ...recents.filter((r) => r !== ch.id)];
    setRecents(next); saveRecents(next);
  };
  const zap = (dir: 1 | -1) => {
    if (!playing || !visible.length) return;
    const i = visible.findIndex((ch) => ch.id === playing.id);
    play(visible[(i + dir + visible.length) % visible.length]);
  };

  if (playing) {
    return (
      <Player key={playing.id + playing.url} channel={playing} isFavorite={favorites.includes(playing.id)}
        onBack={() => setPlaying(null)} onZap={zap}
        onToggleFavorite={() => toggleFavorite(playing.id)} />
    );
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.logo}>{APP.name}</Text>
      <Text style={styles.tagline}>{APP.tagline}</Text>
      <ScrollView horizontal contentContainerStyle={styles.rail}>
        {RAIL.map((r) => (
          <Pressable key={r} onPress={() => setRail(r)}
            style={[styles.chip, rail === r && { borderColor: APP.themeColor }]}>
            <Text style={styles.chipText}>{r}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {rail === 'Settings' ? (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Playlist source</Text>
          <TextInput value={draftUrl} onChangeText={setDraftUrl} autoCapitalize="none"
            style={styles.input} placeholder="https://…/playlist.m3u" placeholderTextColor="#8a7a5c" />
          <View style={styles.row}>
            <Pressable style={styles.action} onPress={() => { setPlaylistUrl(draftUrl); savePlaylistUrl(draftUrl); refresh(draftUrl); }}>
              <Text style={styles.chipText}>Save & refresh channels</Text>
            </Pressable>
            <Pressable style={styles.action} onPress={() => refresh(playlistUrl)}>
              <Text style={styles.chipText}>Refresh channels</Text>
            </Pressable>
          </View>
          <Text style={styles.dim}>
            About: channels come from the free Nexonic IPTV Indonesia playlist ({SOURCE_PAGE_URL}),
            which links to broadcasters' own free streams. Some channels may be region-limited
            by the broadcaster; {APP.name} does not bypass region limits or DRM.
          </Text>
        </View>
      ) : state === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={APP.themeColor} />
          <Text style={styles.dim}>Loading channels…</Text>
        </View>
      ) : state === 'error' ? (
        <View style={styles.center}>
          <Text style={styles.panelTitle}>Could not load the channel list</Text>
          <Text style={styles.dim}>Check the Fire TV internet connection, then try again.</Text>
          <Pressable style={styles.action} onPress={() => refresh(playlistUrl)}>
            <Text style={styles.chipText}>Retry</Text>
          </Pressable>
        </View>
      ) : visible.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.panelTitle}>Nothing here yet</Text>
          <Text style={styles.dim}>{rail === 'Favorites' ? 'Press ☆ Favorite while watching to add channels.' : 'No channels in this category right now.'}</Text>
        </View>
      ) : (
        <>
          <Text style={styles.liveNow}>● Live now — {visible[0].name}</Text>
          <ScrollView contentContainerStyle={styles.grid}>
            {visible.map((ch) => (
              <ChannelCard key={ch.id + ch.url} channel={ch}
                favorite={favorites.includes(ch.id)} onPress={() => play(ch)} />
            ))}
          </ScrollView>
        </>
      )}
      <Text style={styles.footer}>{channels.length} channels · OK to watch · Back to return</Text>
    </View>
  );
}

function ChannelCard({ channel, favorite, onPress }: { channel: Channel; favorite: boolean; onPress: () => void }) {
  const [focused, setFocused] = useState(false);
  const [logoOk, setLogoOk] = useState(true);
  const initials = channel.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <Pressable onPress={onPress} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={[styles.card, focused && { borderColor: APP.themeColor, transform: [{ scale: 1.05 }] }]}>
      {channel.logo && logoOk ? (
        <Image source={{ uri: channel.logo }} style={styles.logoImg} resizeMode="contain" onError={() => setLogoOk(false)} />
      ) : (
        <View style={styles.logoFallback}><Text style={styles.initials}>{initials}</Text></View>
      )}
      <Text style={styles.cardTitle} numberOfLines={1}>{favorite ? '★ ' : ''}{channel.name}</Text>
      <Text style={styles.dim} numberOfLines={1}>{channel.group}{channel.language ? ' · ' + channel.language : ''}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: APP.background, padding: 48 },
  logo: { color: APP.themeColor, fontSize: 52, fontWeight: '800', letterSpacing: 1 },
  tagline: { color: '#cfc0a0', fontSize: 22, marginTop: 4 },
  rail: { gap: 12, paddingVertical: 22 },
  chip: { borderWidth: 3, borderColor: 'transparent', borderRadius: 999, backgroundColor: '#2a2010', paddingVertical: 10, paddingHorizontal: 22 },
  chipText: { color: APP.text, fontSize: 20, fontWeight: '600' },
  liveNow: { color: APP.themeColor, fontSize: 24, fontWeight: '700', marginBottom: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, paddingBottom: 24 },
  card: { width: '23%', minHeight: 170, borderRadius: 18, borderWidth: 3, borderColor: 'transparent', backgroundColor: '#241b0e', padding: 18 },
  logoImg: { width: '100%', height: 64, marginBottom: 10 },
  logoFallback: { height: 64, marginBottom: 10, borderRadius: 12, backgroundColor: '#3a2c14', alignItems: 'center', justifyContent: 'center' },
  initials: { color: APP.themeColor, fontSize: 28, fontWeight: '800' },
  cardTitle: { color: APP.text, fontSize: 24, fontWeight: '700' },
  dim: { color: '#cfc0a0', fontSize: 18, marginTop: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  panel: { flex: 1, gap: 16, maxWidth: 900 },
  panelTitle: { color: APP.text, fontSize: 30, fontWeight: '700' },
  input: { color: APP.text, fontSize: 20, borderWidth: 2, borderColor: '#4a3a1c', borderRadius: 12, padding: 14 },
  row: { flexDirection: 'row', gap: 14 },
  action: { borderWidth: 3, borderColor: APP.themeColor, borderRadius: 14, backgroundColor: '#2a2010', paddingVertical: 12, paddingHorizontal: 20 },
  footer: { color: '#8a7a5c', fontSize: 17, marginTop: 12 },
});
