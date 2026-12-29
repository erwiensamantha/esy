// App.tsx — ESY TV v1.3.0: Modern Fire TV Vega OS Live TV experience with Multi-Playlist support.
// Left TV navigation rail (All, Favorites, Recent, News, Sports, dynamic categories, Settings)
// + virtualized 3-column channel grid (FlatList for 1,500+ channels) + full-screen HLS player.
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  BackHandler,
  TVFocusGuideView,
} from '@amazon-devices/react-native-kepler';
import {
  APP,
  DEFAULT_PLAYLISTS,
  SOURCE_PAGE_URL,
  type PlaylistSource,
} from './src/config';
import { fetchAllPlaylists, type Channel } from './src/m3u';
import Player from './src/Player';
import {
  loadCachedChannels,
  loadFavorites,
  loadPlaylists,
  loadRecents,
  saveCachedChannels,
  saveFavorites,
  savePlaylists,
  saveRecents,
} from './src/storage';

type SidebarItem = {
  id: string;
  label: string;
  icon: string;
  count?: number;
};

const CATEGORY_ICONS: Record<string, string> = {
  all: '📺',
  favorites: '★',
  recent: '⏱',
  settings: '⚙',
  news: '📰',
  sports: '⚽',
  general: '🌐',
  culture: '🎭',
  lifestyle: '✨',
  entertainment: '🎬',
  music: '🎵',
  movies: '🎞',
  kids: '🧸',
  documentary: '🎥',
  religious: '🕊',
  education: '📚',
};

// Pin News and Sports right below core tabs in the ESY TV sidebar menu
const PINNED_CATEGORY_ORDER = ['news', 'sports'];

function iconForCategory(name: string): string {
  return CATEGORY_ICONS[name.toLowerCase()] || '📡';
}

export default function App() {
  const [playlists, setPlaylists] = useState<PlaylistSource[]>(DEFAULT_PLAYLISTS);
  const [countsBySource, setCountsBySource] = useState<Record<string, number>>({});
  const [channels, setChannels] = useState<Channel[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [activeTab, setActiveTab] = useState<string>('All');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);
  const [playing, setPlaying] = useState<Channel | null>(null);
  const [focusedChannel, setFocusedChannel] = useState<Channel | null>(null);

  // Add-playlist form state in Settings
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [settingsMsg, setSettingsMsg] = useState<{
    text: string;
    ok: boolean;
  } | null>(null);

  const refreshAll = useCallback(
    async (sources: PlaylistSource[], announce = false) => {
      const enabledCount = sources.filter((s) => s.enabled && s.url.trim()).length;
      if (enabledCount === 0) {
        setChannels([]);
        setCountsBySource({});
        setState('ready');
        if (announce) {
          setSettingsMsg({
            text: 'All playlists are disabled. Enable at least one playlist.',
            ok: false,
          });
        }
        return;
      }

      setState((prev) => (channels.length ? prev : 'loading'));
      if (announce) {
        setSettingsMsg({
          text: `Refreshing ${enabledCount} playlist${enabledCount > 1 ? 's' : ''}…`,
          ok: true,
        });
      }

      try {
        const res = await fetchAllPlaylists(sources);
        setCountsBySource(res.countsBySource);

        if (res.channels.length > 0) {
          setChannels(res.channels);
          setState('ready');
          saveCachedChannels(res.channels);
          if (announce) {
            const failNote = res.failedSources.length
              ? ` (Failed: ${res.failedSources.join(', ')})`
              : '';
            setSettingsMsg({
              text: `Loaded ${res.channels.length} channels from ${res.loadedSources}/${enabledCount} playlists.${failNote}`,
              ok: res.failedSources.length === 0,
            });
          }
        } else {
          setState(channels.length ? 'ready' : 'error');
          if (announce) {
            setSettingsMsg({
              text: res.failedSources.length
                ? `Failed to load: ${res.failedSources.join(', ')}`
                : 'No channels found in enabled playlists.',
              ok: false,
            });
          }
        }
      } catch (err) {
        setState(channels.length ? 'ready' : 'error');
        if (announce) {
          const msg =
            err instanceof Error ? err.message : 'Failed to fetch playlists.';
          setSettingsMsg({ text: msg, ok: false });
        }
      }
    },
    [channels.length],
  );

  useEffect(() => {
    (async () => {
      const [fav, rec, savedPlaylists, cached] = await Promise.all([
        loadFavorites(),
        loadRecents(),
        loadPlaylists(),
        loadCachedChannels(),
      ]);
      setFavorites(fav);
      setRecents(rec);
      setPlaylists(savedPlaylists);
      if (cached.length) {
        setChannels(cached);
        setState('ready');
      }
      refreshAll(savedPlaylists);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build sidebar items dynamically from loaded M3U groups + pinned News/Sports + core tabs
  const sidebarItems = useMemo<SidebarItem[]>(() => {
    const groupCounts = new Map<string, number>();
    for (const ch of channels) {
      const g = ch.group || 'General';
      groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
    }

    const dynamicGroups = Array.from(groupCounts.entries())
      .sort((a, b) => {
        const ai = PINNED_CATEGORY_ORDER.indexOf(a[0].toLowerCase());
        const bi = PINNED_CATEGORY_ORDER.indexOf(b[0].toLowerCase());
        if (ai !== -1 || bi !== -1) {
          if (ai === -1) return 1;
          if (bi === -1) return -1;
          return ai - bi;
        }
        return b[1] - a[1] || a[0].localeCompare(b[0]);
      })
      .map(([group, count]) => ({
        id: group,
        label: group,
        icon: iconForCategory(group),
        count,
      }));

    return [
      { id: 'All', label: 'All Channels', icon: '📺', count: channels.length },
      { id: 'Favorites', label: 'Favorites', icon: '★', count: favorites.length },
      { id: 'Recent', label: 'Recent', icon: '⏱', count: recents.length },
      ...dynamicGroups,
      { id: 'Settings', label: 'Settings', icon: '⚙' },
    ];
  }, [channels, favorites.length, recents.length]);

  const visible = useMemo(() => {
    if (activeTab === 'All') return channels;
    if (activeTab === 'Favorites') {
      return channels.filter((ch) => favorites.includes(ch.id));
    }
    if (activeTab === 'Recent') {
      return recents
        .map((id) => channels.find((ch) => ch.id === id))
        .filter(Boolean) as Channel[];
    }
    if (activeTab === 'Settings') return [];
    return channels.filter(
      (ch) => (ch.group || 'General').toLowerCase() === activeTab.toLowerCase(),
    );
  }, [channels, activeTab, favorites, recents]);

  // Pressing Back on Settings or a filtered tab returns to All Channels instead of closing the app
  useEffect(() => {
    if (playing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeTab !== 'All') {
        setActiveTab('All');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeTab, playing]);

  const toggleFavorite = useCallback(
    (id: string) => {
      const next = favorites.includes(id)
        ? favorites.filter((f) => f !== id)
        : [...favorites, id];
      setFavorites(next);
      saveFavorites(next);
    },
    [favorites],
  );

  const play = useCallback(
    (ch: Channel) => {
      setPlaying(ch);
      const next = [ch.id, ...recents.filter((r) => r !== ch.id)];
      setRecents(next);
      saveRecents(next);
    },
    [recents],
  );

  const handleTogglePlaylist = useCallback(
    (id: string) => {
      const next = playlists.map((p) =>
        p.id === id ? { ...p, enabled: !p.enabled } : p,
      );
      setPlaylists(next);
      savePlaylists(next);
      refreshAll(next, true);
    },
    [playlists, refreshAll],
  );

  const handleRemovePlaylist = useCallback(
    (id: string) => {
      const next = playlists.filter((p) => p.id !== id);
      setPlaylists(next);
      savePlaylists(next);
      refreshAll(next, true);
    },
    [playlists, refreshAll],
  );

  const handleAddPlaylist = useCallback(() => {
    const trimmedUrl = newUrl.trim();
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setSettingsMsg({
        text: 'Please enter a valid http:// or https:// M3U URL.',
        ok: false,
      });
      return;
    }
    if (playlists.some((p) => p.url.trim() === trimmedUrl)) {
      setSettingsMsg({
        text: 'That playlist URL is already in your list.',
        ok: false,
      });
      return;
    }
    const cleanName = newName.trim() || `Playlist ${playlists.length + 1}`;
    const cleanCategory = newCategory.trim() || undefined;
    const created: PlaylistSource = {
      id: `pl-${Date.now()}`,
      name: cleanName,
      url: trimmedUrl,
      category: cleanCategory,
      enabled: true,
    };
    const next = [...playlists, created];
    setPlaylists(next);
    savePlaylists(next);
    setNewName('');
    setNewCategory('');
    setNewUrl('');
    refreshAll(next, true);
  }, [newName, newCategory, newUrl, playlists, refreshAll]);

  const handleResetDefaults = useCallback(() => {
    const defaults = DEFAULT_PLAYLISTS.map((p) => ({ ...p }));
    setPlaylists(defaults);
    savePlaylists(defaults);
    refreshAll(defaults, true);
  }, [refreshAll]);

  const zapList = visible.length > 0 ? visible : channels;

  const zap = useCallback(
    (dir: 1 | -1) => {
      if (!playing || !zapList.length) return;
      const i = zapList.findIndex(
        (ch) => ch.id === playing.id && ch.url === playing.url,
      );
      const safeIdx = i >= 0 ? i : 0;
      const nextChannel =
        zapList[(safeIdx + dir + zapList.length) % zapList.length];
      play(nextChannel);
    },
    [playing, zapList, play],
  );

  const renderChannelItem = useCallback(
    ({ item, index }: { item: Channel; index: number }) => (
      <ChannelCard
        channel={item}
        favorite={favorites.includes(item.id)}
        preferredFocus={activeTab === 'All' && index === 0}
        onFocusCard={setFocusedChannel}
        onPress={play}
      />
    ),
    [activeTab, favorites, play],
  );

  const keyExtractor = useCallback(
    (item: Channel) => item.id + '|' + item.url,
    [],
  );

  if (playing) {
    const idx = Math.max(
      0,
      zapList.findIndex((ch) => ch.id === playing.id && ch.url === playing.url),
    );
    return (
      <Player
        key={playing.id + '|' + playing.url}
        channel={playing}
        channelIndex={idx}
        totalChannels={Math.max(1, zapList.length)}
        isFavorite={favorites.includes(playing.id)}
        onBack={() => setPlaying(null)}
        onZap={zap}
        onToggleFavorite={() => toggleFavorite(playing.id)}
      />
    );
  }

  const previewChannel = focusedChannel || visible[0] || null;
  const enabledPlaylistsCount = playlists.filter((p) => p.enabled).length;

  return (
    <View style={styles.root}>
      {/* LEFT NAVIGATION SIDEBAR */}
      <TVFocusGuideView autoFocus style={styles.sidebar}>
        <View style={styles.brandBox}>
          <Text style={styles.brandLogo}>{APP.name}</Text>
          <Text style={styles.brandTag}>{APP.tagline}</Text>
        </View>

        <ScrollView
          style={styles.sidebarScroll}
          contentContainerStyle={styles.sidebarList}
          showsVerticalScrollIndicator={false}>
          {sidebarItems.map((item) => (
            <SidebarTab
              key={item.id}
              item={item}
              active={activeTab === item.id}
              preferredFocus={item.id === 'All' && channels.length === 0}
              onSelect={() => {
                setActiveTab(item.id);
                setFocusedChannel(null);
              }}
            />
          ))}
        </ScrollView>

        <View style={styles.sidebarFooter}>
          <Text style={styles.sidebarFooterText}>
            {channels.length} Live · {enabledPlaylistsCount} Playlist
            {enabledPlaylistsCount === 1 ? '' : 's'}
          </Text>
        </View>
      </TVFocusGuideView>

      {/* RIGHT MAIN CONTENT AREA */}
      <View style={styles.main}>
        {/* Top Hero / Context Bar */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.headerTitle}>
              {activeTab === 'All' ? 'All Channels' : activeTab}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {activeTab === 'Settings'
                ? 'Manage multiple M3U playlists and menu categories'
                : previewChannel
                  ? `Selected: ${previewChannel.name} (${previewChannel.group}${
                      previewChannel.sourceName
                        ? ` · ${previewChannel.sourceName}`
                        : previewChannel.language
                          ? ` · ${previewChannel.language}`
                          : ''
                    })`
                  : `${visible.length} channels available`}
            </Text>
          </View>
          {activeTab !== 'Settings' && visible.length > 0 && (
            <View style={styles.liveCountBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveCountText}>{visible.length} LIVE</Text>
            </View>
          )}
        </View>

        {/* Body */}
        {activeTab === 'Settings' ? (
          <TVFocusGuideView autoFocus style={styles.settingsWrap}>
            <ScrollView
              contentContainerStyle={styles.settingsPanel}
              showsVerticalScrollIndicator={false}>
              {/* Global Actions */}
              <View style={styles.actionRow}>
                <ActionButton
                  label="↻ Refresh All Playlists"
                  accent
                  preferredFocus
                  onPress={() => refreshAll(playlists, true)}
                />
                <ActionButton
                  label="Reset Defaults (ID + News + Sports)"
                  onPress={handleResetDefaults}
                />
              </View>

              {settingsMsg && (
                <View
                  style={[
                    styles.statusBanner,
                    {
                      borderColor: settingsMsg.ok
                        ? APP.successGreen
                        : APP.liveRed,
                    },
                  ]}>
                  <Text style={styles.statusBannerText}>
                    {settingsMsg.text}
                  </Text>
                </View>
              )}

              {/* Configured Playlists */}
              <Text style={styles.sectionLabel}>
                Playlists ({playlists.length})
              </Text>
              <View style={styles.playlistList}>
                {playlists.map((pl) => {
                  const cnt = countsBySource[pl.id];
                  return (
                    <View
                      key={pl.id}
                      style={[
                        styles.playlistCard,
                        !pl.enabled && styles.playlistCardDisabled,
                      ]}>
                      <View style={styles.playlistInfo}>
                        <View style={styles.playlistHeaderRow}>
                          <Text style={styles.playlistName} numberOfLines={1}>
                            {pl.name}
                          </Text>
                          {!!pl.category && (
                            <View style={styles.categoryBadge}>
                              <Text style={styles.categoryBadgeText}>
                                {pl.category}
                              </Text>
                            </View>
                          )}
                          {typeof cnt === 'number' && pl.enabled && (
                            <Text style={styles.playlistCount}>
                              {cnt} ch
                            </Text>
                          )}
                        </View>
                        <Text style={styles.playlistUrl} numberOfLines={1}>
                          {pl.url}
                        </Text>
                      </View>
                      <View style={styles.playlistBtns}>
                        <ActionButton
                          label={pl.enabled ? '✓ ON' : 'OFF'}
                          compact
                          accent={pl.enabled}
                          onPress={() => handleTogglePlaylist(pl.id)}
                        />
                        <ActionButton
                          label="✕ Remove"
                          compact
                          onPress={() => handleRemovePlaylist(pl.id)}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* Add New Playlist Form */}
              <View style={styles.addCard}>
                <Text style={styles.sectionLabel}>Add New M3U Playlist</Text>
                <View style={styles.formRow}>
                  <View style={styles.formHalf}>
                    <Text style={styles.fieldLabel}>Playlist Name</Text>
                    <FocusableInput
                      value={newName}
                      onChangeText={setNewName}
                      placeholder="e.g. Movies, Kids, UK TV"
                    />
                  </View>
                  <View style={styles.formHalf}>
                    <Text style={styles.fieldLabel}>
                      Menu Category (optional)
                    </Text>
                    <FocusableInput
                      value={newCategory}
                      onChangeText={setNewCategory}
                      placeholder="e.g. Movies (blank = use M3U groups)"
                    />
                  </View>
                </View>
                <Text style={styles.fieldLabel}>M3U Playlist URL</Text>
                <FocusableInput
                  value={newUrl}
                  onChangeText={setNewUrl}
                  placeholder="https://example.com/playlist.m3u"
                />
                <View style={styles.actionRow}>
                  <ActionButton
                    label="+ Add & Load Playlist"
                    accent
                    onPress={handleAddPlaylist}
                  />
                </View>
              </View>

              <View style={styles.aboutCard}>
                <Text style={styles.aboutTitle}>
                  About {APP.name} v{APP.version}
                </Text>
                <Text style={styles.aboutText}>
                  Built-in playlists: Indonesia TV ({SOURCE_PAGE_URL}), News Only
                  (iptv-org News), and Sports Only (iptv-org Sports). Default
                  playback engine: Shaka Live TS (flicker-free on Fire TV Vega OS).
                </Text>
                <Text style={styles.aboutText}>
                  Remote shortcuts: Left = Categories · Right/OK = Watch · Back =
                  Return · Play/Pause = Toggle · CH+/− = Zap channels.
                </Text>
              </View>
            </ScrollView>
          </TVFocusGuideView>
        ) : state === 'loading' ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color={APP.themeColor} />
            <Text style={styles.centerTitle}>Loading playlists…</Text>
          </View>
        ) : state === 'error' ? (
          <TVFocusGuideView autoFocus style={styles.centerState}>
            <Text style={styles.centerTitle}>Could not load channel list</Text>
            <Text style={styles.centerSub}>
              Check your Fire TV internet connection or playlist URLs in Settings.
            </Text>
            <ActionButton
              label="↻ Retry"
              accent
              preferredFocus
              onPress={() => refreshAll(playlists)}
            />
          </TVFocusGuideView>
        ) : visible.length === 0 ? (
          <View style={styles.centerState}>
            <Text style={styles.centerTitle}>No channels here yet</Text>
            <Text style={styles.centerSub}>
              {activeTab === 'Favorites'
                ? 'Press ☆ Favorite while watching a channel to pin it here.'
                : activeTab === 'Recent'
                  ? 'Channels you watch will appear here automatically.'
                  : 'No channels found in this category.'}
            </Text>
          </View>
        ) : (
          <TVFocusGuideView autoFocus style={styles.gridWrap}>
            <FlatList
              data={visible}
              renderItem={renderChannelItem}
              keyExtractor={keyExtractor}
              numColumns={3}
              columnWrapperStyle={styles.gridRow}
              contentContainerStyle={styles.gridList}
              showsVerticalScrollIndicator={false}
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              windowSize={5}
              removeClippedSubviews
            />
          </TVFocusGuideView>
        )}

        {/* Bottom Remote Guide */}
        <View style={styles.footerBar}>
          <Text style={styles.footerText}>
            ◀ Sidebar · ▲▼◀▶ Navigate · OK Watch · Back Return
          </Text>
        </View>
      </View>
    </View>
  );
}

function SidebarTab({
  item,
  active,
  preferredFocus,
  onSelect,
}: {
  item: SidebarItem;
  active: boolean;
  preferredFocus?: boolean;
  onSelect: () => void;
}) {
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      onPress={onSelect}
      onFocus={() => {
        setFocused(true);
        onSelect();
      }}
      onBlur={() => setFocused(false)}
      hasTVPreferredFocus={preferredFocus}
      style={[
        styles.tabItem,
        active && styles.tabItemActive,
        focused && styles.tabItemFocused,
      ]}>
      <View
        style={[
          styles.tabIndicator,
          (active || focused) && styles.tabIndicatorActive,
        ]}
      />
      <Text style={styles.tabIcon}>{item.icon}</Text>
      <Text
        style={[
          styles.tabLabel,
          active && styles.tabLabelActive,
          focused && styles.tabLabelFocused,
        ]}
        numberOfLines={1}>
        {item.label}
      </Text>
      {typeof item.count === 'number' && (
        <View
          style={[
            styles.tabCountPill,
            focused && styles.tabCountPillFocused,
          ]}>
          <Text
            style={[
              styles.tabCountText,
              focused && styles.tabCountTextFocused,
            ]}>
            {item.count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const ChannelCard = memo(function ChannelCard({
  channel,
  favorite,
  preferredFocus,
  onFocusCard,
  onPress,
}: {
  channel: Channel;
  favorite: boolean;
  preferredFocus?: boolean;
  onFocusCard: (ch: Channel) => void;
  onPress: (ch: Channel) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [logoOk, setLogoOk] = useState(true);
  const initials = channel.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return (
    <Pressable
      onPress={() => onPress(channel)}
      onFocus={() => {
        setFocused(true);
        onFocusCard(channel);
      }}
      onBlur={() => setFocused(false)}
      hasTVPreferredFocus={preferredFocus}
      style={[styles.card, focused && styles.cardFocused]}>
      <View style={styles.cardTopRow}>
        <View style={styles.cardLiveTag}>
          <View style={styles.cardLiveDot} />
          <Text style={styles.cardLiveText}>LIVE</Text>
        </View>
        {favorite && <Text style={styles.cardFavStar}>★</Text>}
      </View>

      <View style={styles.logoWrap}>
        {channel.logo && logoOk ? (
          <Image
            source={{ uri: channel.logo }}
            style={styles.logoImg}
            resizeMode="contain"
            onError={() => setLogoOk(false)}
          />
        ) : (
          <View style={styles.logoFallback}>
            <Text style={styles.initials}>{initials || 'TV'}</Text>
          </View>
        )}
      </View>

      <Text
        style={[styles.cardTitle, focused && styles.cardTitleFocused]}
        numberOfLines={1}>
        {channel.name}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        {channel.group}
        {channel.sourceName
          ? ` · ${channel.sourceName}`
          : channel.language
            ? ` · ${channel.language}`
            : ''}
      </Text>
    </Pressable>
  );
});

function FocusableInput({
  value,
  onChangeText,
  placeholder,
}: {
  value: string;
  onChangeText: (t: string) => void;
  placeholder: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      autoCapitalize="none"
      autoCorrect={false}
      placeholder={placeholder}
      placeholderTextColor={APP.textMuted}
      style={[styles.input, focused && styles.inputFocused]}
    />
  );
}

function ActionButton({
  label,
  onPress,
  accent,
  compact,
  preferredFocus,
}: {
  label: string;
  onPress: () => void;
  accent?: boolean;
  compact?: boolean;
  preferredFocus?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hasTVPreferredFocus={preferredFocus}
      style={[
        styles.actionBtn,
        compact && styles.actionBtnCompact,
        accent && styles.actionBtnAccent,
        focused && styles.actionBtnFocused,
      ]}>
      <Text
        style={[
          styles.actionBtnText,
          compact && styles.actionBtnTextCompact,
          accent && !focused && styles.actionBtnTextAccent,
          focused && styles.actionBtnTextFocused,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: APP.background,
  },
  // LEFT SIDEBAR
  sidebar: {
    width: 340,
    backgroundColor: APP.sidebarBg,
    borderRightWidth: 1,
    borderRightColor: APP.borderSubtle,
    paddingTop: 36,
    paddingBottom: 24,
    paddingHorizontal: 20,
  },
  brandBox: {
    paddingHorizontal: 14,
    marginBottom: 24,
  },
  brandLogo: {
    color: APP.themeColor,
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  brandTag: {
    color: APP.textMuted,
    fontSize: 16,
    marginTop: 2,
  },
  sidebarScroll: {
    flex: 1,
  },
  sidebarList: {
    gap: 8,
    paddingBottom: 16,
  },
  tabItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 3,
    borderColor: 'transparent',
    paddingVertical: 14,
    paddingHorizontal: 14,
    backgroundColor: 'transparent',
    gap: 12,
  },
  tabItemActive: {
    backgroundColor: 'rgba(245, 183, 49, 0.12)',
  },
  tabItemFocused: {
    backgroundColor: APP.themeColor,
    borderColor: '#FFFFFF',
    transform: [{ scale: 1.03 }],
  },
  tabIndicator: {
    width: 4,
    height: 22,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  tabIndicatorActive: {
    backgroundColor: APP.themeColor,
  },
  tabIcon: {
    fontSize: 20,
    color: APP.text,
  },
  tabLabel: {
    flex: 1,
    color: APP.textMuted,
    fontSize: 20,
    fontWeight: '600',
  },
  tabLabelActive: {
    color: APP.text,
    fontWeight: '700',
  },
  tabLabelFocused: {
    color: '#0D0F14',
    fontWeight: '800',
  },
  tabCountPill: {
    backgroundColor: APP.surface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  tabCountPillFocused: {
    backgroundColor: 'rgba(13, 15, 20, 0.22)',
  },
  tabCountText: {
    color: APP.textMuted,
    fontSize: 15,
    fontWeight: '700',
  },
  tabCountTextFocused: {
    color: '#0D0F14',
  },
  sidebarFooter: {
    paddingTop: 14,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: APP.borderSubtle,
  },
  sidebarFooterText: {
    color: APP.textMuted,
    fontSize: 15,
  },
  // RIGHT MAIN CONTENT
  main: {
    flex: 1,
    paddingTop: 34,
    paddingHorizontal: 40,
    paddingBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: APP.borderSubtle,
  },
  headerLeft: {
    flex: 1,
    paddingRight: 20,
  },
  headerTitle: {
    color: APP.text,
    fontSize: 34,
    fontWeight: '800',
  },
  headerSub: {
    color: APP.textMuted,
    fontSize: 18,
    marginTop: 4,
  },
  liveCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: APP.liveRed,
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 16,
    gap: 8,
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: APP.liveRed,
  },
  liveCountText: {
    color: '#FCA5A5',
    fontSize: 16,
    fontWeight: '800',
  },
  gridWrap: {
    flex: 1,
  },
  gridList: {
    paddingTop: 6,
    paddingBottom: 32,
  },
  gridRow: {
    gap: 20,
    marginBottom: 20,
  },
  card: {
    width: '31.5%',
    minHeight: 196,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: APP.borderSubtle,
    backgroundColor: APP.surface,
    padding: 18,
    justifyContent: 'space-between',
  },
  cardFocused: {
    borderColor: APP.themeColor,
    backgroundColor: APP.surfaceFocused,
    transform: [{ scale: 1.04 }],
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardLiveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: APP.liveRed,
  },
  cardLiveText: {
    color: APP.textMuted,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  cardFavStar: {
    color: APP.themeColor,
    fontSize: 20,
    fontWeight: '800',
  },
  logoWrap: {
    height: 70,
    marginBottom: 12,
    justifyContent: 'center',
  },
  logoImg: {
    width: '100%',
    height: 66,
  },
  logoFallback: {
    height: 66,
    borderRadius: 12,
    backgroundColor: '#1E2638',
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: APP.themeColor,
    fontSize: 26,
    fontWeight: '800',
  },
  cardTitle: {
    color: APP.text,
    fontSize: 22,
    fontWeight: '700',
  },
  cardTitleFocused: {
    color: APP.themeColor,
  },
  cardMeta: {
    color: APP.textMuted,
    fontSize: 16,
    marginTop: 4,
  },
  // SETTINGS
  settingsWrap: {
    flex: 1,
  },
  settingsPanel: {
    maxWidth: 1040,
    gap: 18,
    paddingBottom: 40,
  },
  sectionLabel: {
    color: APP.text,
    fontSize: 22,
    fontWeight: '700',
  },
  fieldLabel: {
    color: APP.textMuted,
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 6,
  },
  playlistList: {
    gap: 12,
  },
  playlistCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 20,
    gap: 16,
  },
  playlistCardDisabled: {
    opacity: 0.6,
  },
  playlistInfo: {
    flex: 1,
    gap: 4,
  },
  playlistHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playlistName: {
    color: APP.text,
    fontSize: 21,
    fontWeight: '700',
  },
  categoryBadge: {
    backgroundColor: 'rgba(245, 183, 49, 0.16)',
    borderWidth: 1,
    borderColor: APP.themeColor,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  categoryBadgeText: {
    color: APP.themeColor,
    fontSize: 14,
    fontWeight: '700',
  },
  playlistCount: {
    color: APP.successGreen,
    fontSize: 15,
    fontWeight: '700',
  },
  playlistUrl: {
    color: APP.textMuted,
    fontSize: 15,
  },
  playlistBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  addCard: {
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  formRow: {
    flexDirection: 'row',
    gap: 16,
  },
  formHalf: {
    flex: 1,
  },
  input: {
    color: APP.text,
    backgroundColor: APP.background,
    fontSize: 19,
    borderWidth: 3,
    borderColor: APP.borderSubtle,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  inputFocused: {
    borderColor: APP.themeColor,
    backgroundColor: APP.surfaceFocused,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  actionBtn: {
    borderWidth: 3,
    borderColor: APP.borderSubtle,
    borderRadius: 14,
    backgroundColor: APP.surface,
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  actionBtnCompact: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  actionBtnAccent: {
    borderColor: APP.themeColor,
    backgroundColor: 'rgba(245, 183, 49, 0.14)',
  },
  actionBtnFocused: {
    borderColor: '#FFFFFF',
    backgroundColor: APP.themeColor,
    transform: [{ scale: 1.05 }],
  },
  actionBtnText: {
    color: APP.text,
    fontSize: 19,
    fontWeight: '700',
  },
  actionBtnTextCompact: {
    fontSize: 16,
  },
  actionBtnTextAccent: {
    color: APP.themeColor,
  },
  actionBtnTextFocused: {
    color: '#0D0F14',
    fontWeight: '800',
  },
  statusBanner: {
    backgroundColor: APP.surface,
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 18,
  },
  statusBannerText: {
    color: APP.text,
    fontSize: 18,
    fontWeight: '600',
  },
  aboutCard: {
    marginTop: 4,
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 16,
    padding: 20,
    gap: 8,
  },
  aboutTitle: {
    color: APP.themeColor,
    fontSize: 21,
    fontWeight: '800',
  },
  aboutText: {
    color: APP.textMuted,
    fontSize: 16,
    lineHeight: 23,
  },
  // EMPTY / LOADING / ERROR
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  centerTitle: {
    color: APP.text,
    fontSize: 30,
    fontWeight: '800',
  },
  centerSub: {
    color: APP.textMuted,
    fontSize: 20,
    textAlign: 'center',
    maxWidth: 640,
  },
  footerBar: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: APP.borderSubtle,
  },
  footerText: {
    color: APP.textMuted,
    fontSize: 16,
  },
});
