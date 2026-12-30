// App.tsx — ESY TV v2.0.0: Modern Split-Screen Cinema Redesign for Fire TV Vega OS.
// Left Side: Live Video Stage (auto-plays & expands seamlessly to Full Screen without rebuffering)
//            or Multi-Playlist Settings panel.
// Right Side: Sleek Channel Drawer with Category Dropdown Menu + compact channel list & refined TV icons.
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
  HWEvent,
  TVFocusGuideView,
  useTVEventHandler,
} from '@amazon-devices/react-native-kepler';
import {
  APP,
  DEFAULT_PLAYLISTS,
  QUALITY_OPTIONS,
  type PlaylistSource,
  type QualityPref,
} from './src/config';
import { fetchAllPlaylists, type Channel } from './src/m3u';
import Player from './src/Player';
import {
  loadCachedChannels,
  loadFavorites,
  loadPlaylists,
  loadQuality,
  loadRecents,
  saveCachedChannels,
  saveFavorites,
  savePlaylists,
  saveQuality,
  saveRecents,
} from './src/storage';

const APP_ICON = require('./assets/image/vega-icon.png');
const AUTO_FULLSCREEN_MS = 15_000;

type CategoryOption = {
  id: string;
  label: string;
  icon: string;
  count: number;
};

const CATEGORY_ICONS: Record<string, string> = {
  all: '📺',
  favorites: '★',
  recent: '⏱',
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

const PINNED_CATEGORY_ORDER = ['news', 'sports'];

function iconForCategory(name: string): string {
  return CATEGORY_ICONS[name.toLowerCase()] || '📡';
}

export default function App() {
  const [playlists, setPlaylists] = useState<PlaylistSource[]>(DEFAULT_PLAYLISTS);
  const [countsBySource, setCountsBySource] = useState<Record<string, number>>({});
  const [channels, setChannels] = useState<Channel[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  // Right-drawer category dropdown state
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Left-stage mode: Live TV (split or full screen) vs Settings panel
  const [activeChannel, setActiveChannel] = useState<Channel | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [drawerFocusTick, setDrawerFocusTick] = useState(0);
  const [activityTick, setActivityTick] = useState(0);
  const [quality, setQuality] = useState<QualityPref>('best');

  const [favorites, setFavorites] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);

  // Settings form state
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [settingsMsg, setSettingsMsg] = useState<{
    text: string;
    ok: boolean;
  } | null>(null);

  const pickInitialChannel = useCallback(
    (list: Channel[], recentIds: string[]) => {
      if (!list.length) return null;
      for (const rid of recentIds) {
        const found = list.find((ch) => ch.id === rid);
        if (found) return found;
      }
      return list[0];
    },
    [],
  );

  const refreshAll = useCallback(
    async (sources: PlaylistSource[], announce = false, recentIds?: string[]) => {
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
          setActiveChannel((prev) => prev || pickInitialChannel(res.channels, recentIds || recents));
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
    [channels.length, pickInitialChannel, recents],
  );

  useEffect(() => {
    (async () => {
      const [fav, rec, savedPlaylists, cached, savedQuality] = await Promise.all([
        loadFavorites(),
        loadRecents(),
        loadPlaylists(),
        loadCachedChannels(),
        loadQuality(),
      ]);
      setFavorites(fav);
      setRecents(rec);
      setPlaylists(savedPlaylists);
      setQuality(savedQuality);
      if (cached.length) {
        setChannels(cached);
        setState('ready');
        setActiveChannel((prev) => prev || pickInitialChannel(cached, rec));
      }
      refreshAll(savedPlaylists, false, rec);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Category dropdown options (All, Favorites, Recent, pinned News & Sports, then remaining groups)
  const categoryOptions = useMemo<CategoryOption[]>(() => {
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
    ];
  }, [channels, favorites.length, recents.length]);

  const currentCategoryObj = useMemo(
    () =>
      categoryOptions.find((c) => c.id === selectedCategory) ||
      categoryOptions[0],
    [categoryOptions, selectedCategory],
  );

  const visible = useMemo(() => {
    if (selectedCategory === 'All') return channels;
    if (selectedCategory === 'Favorites') {
      return channels.filter((ch) => favorites.includes(ch.id));
    }
    if (selectedCategory === 'Recent') {
      return recents
        .map((id) => channels.find((ch) => ch.id === id))
        .filter(Boolean) as Channel[];
    }
    return channels.filter(
      (ch) =>
        (ch.group || 'General').toLowerCase() === selectedCategory.toLowerCase(),
    );
  }, [channels, selectedCategory, favorites, recents]);

  // Unified Back button hierarchy — NEVER closes app without confirmation!
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setActivityTick((t) => t + 1);
      if (showExitConfirm) {
        setShowExitConfirm(false);
        return true;
      }
      if (dropdownOpen) {
        setDropdownOpen(false);
        return true;
      }
      if (showSettings) {
        setShowSettings(false);
        return true;
      }
      if (isFullScreen) {
        setIsFullScreen(false);
        setDrawerFocusTick((t) => t + 1);
        return true;
      }
      setShowExitConfirm(true);
      return true;
    });
    return () => sub.remove();
  }, [showExitConfirm, dropdownOpen, showSettings, isFullScreen]);

  // Auto Full-Screen after 15 seconds of inactivity while watching in Split-Screen
  useEffect(() => {
    if (!activeChannel || isFullScreen || showSettings || showExitConfirm || dropdownOpen) {
      return;
    }
    const timer = setTimeout(() => {
      setIsFullScreen(true);
    }, AUTO_FULLSCREEN_MS);
    return () => clearTimeout(timer);
  }, [activeChannel, isFullScreen, showSettings, showExitConfirm, dropdownOpen, activityTick]);

  // Fire TV Remote Options (☰ / menu) button activates channel selection drawer + resets idle timer
  useTVEventHandler((evt: HWEvent) => {
    if (evt.eventKeyAction === 1) return;
    setActivityTick((t) => t + 1);
    if (evt.eventType === 'menu') {
      setShowExitConfirm(false);
      setShowSettings(false);
      setDropdownOpen(false);
      setIsFullScreen(false);
      setDrawerFocusTick((t) => t + 1);
    }
  });

  const handleSelectQuality = useCallback((q: QualityPref) => {
    setQuality(q);
    saveQuality(q);
  }, []);

  const handleCycleQuality = useCallback(() => {
    const idx = QUALITY_OPTIONS.findIndex((o) => o.id === quality);
    const next = QUALITY_OPTIONS[(idx + 1) % QUALITY_OPTIONS.length].id;
    setQuality(next);
    saveQuality(next);
  }, [quality]);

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

  // Clicking a channel tunes it in the Left Stage; clicking the already-playing channel expands to Full Screen!
  const handleSelectChannel = useCallback(
    (ch: Channel) => {
      setShowSettings(false);
      setDropdownOpen(false);
      const isSame =
        activeChannel &&
        activeChannel.id === ch.id &&
        activeChannel.url === ch.url;
      if (isSame) {
        setIsFullScreen(true);
        return;
      }
      setActiveChannel(ch);
      const next = [ch.id, ...recents.filter((r) => r !== ch.id)];
      setRecents(next);
      saveRecents(next);
    },
    [activeChannel, recents],
  );

  const zapList = visible.length > 0 ? visible : channels;

  const zap = useCallback(
    (dir: 1 | -1) => {
      if (!activeChannel || !zapList.length) return;
      const i = zapList.findIndex(
        (ch) => ch.id === activeChannel.id && ch.url === activeChannel.url,
      );
      const safeIdx = i >= 0 ? i : 0;
      const nextChannel =
        zapList[(safeIdx + dir + zapList.length) % zapList.length];
      setActiveChannel(nextChannel);
      const nextRecents = [
        nextChannel.id,
        ...recents.filter((r) => r !== nextChannel.id),
      ];
      setRecents(nextRecents);
      saveRecents(nextRecents);
    },
    [activeChannel, zapList, recents],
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

  const renderChannelRow = useCallback(
    ({ item, index }: { item: Channel; index: number }) => {
      const isPlaying =
        !!activeChannel &&
        activeChannel.id === item.id &&
        activeChannel.url === item.url;
      return (
        <ChannelRow
          channel={item}
          index={index}
          isPlaying={isPlaying}
          isFavorite={favorites.includes(item.id)}
          preferredFocus={!dropdownOpen && !showSettings && !isFullScreen && index === 0}
          onPress={handleSelectChannel}
        />
      );
    },
    [
      activeChannel,
      favorites,
      dropdownOpen,
      showSettings,
      isFullScreen,
      handleSelectChannel,
    ],
  );

  const keyExtractor = useCallback(
    (item: Channel) => item.id + '|' + item.url,
    [],
  );

  const activeIdx = activeChannel
    ? Math.max(
        0,
        zapList.findIndex(
          (ch) => ch.id === activeChannel.id && ch.url === activeChannel.url,
        ),
      )
    : 0;

  return (
    <View style={styles.root}>
      {/* ================================================================
          LEFT STAGE — Live Cinema Content Display (or Settings Panel)
          ================================================================ */}
      <View style={styles.leftStage}>
        {showSettings ? (
          <TVFocusGuideView autoFocus style={styles.settingsStage}>
            <View style={styles.settingsHeader}>
              <View>
                <Text style={styles.settingsTitle}>Settings & Playlists</Text>
                <Text style={styles.settingsSub}>
                  Manage multiple M3U sources · {channels.length} live channels loaded
                </Text>
              </View>
              <ActionButton
                label="← Back to Live TV"
                accent
                preferredFocus
                onPress={() => setShowSettings(false)}
              />
            </View>

            <ScrollView
              contentContainerStyle={styles.settingsBody}
              showsVerticalScrollIndicator={false}>
              <View style={styles.actionRow}>
                <ActionButton
                  label="↻ Refresh All"
                  accent
                  onPress={() => refreshAll(playlists, true)}
                />
                <ActionButton
                  label="Reset Defaults (ID + Sports)"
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
                            <Text style={styles.playlistCount}>{cnt} ch</Text>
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
                          label="✕"
                          compact
                          onPress={() => handleRemovePlaylist(pl.id)}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>

              <View style={styles.addCard}>
                <Text style={styles.sectionLabel}>Add New M3U Playlist</Text>
                <View style={styles.formRow}>
                  <View style={styles.formHalf}>
                    <Text style={styles.fieldLabel}>Playlist Name</Text>
                    <FocusableInput
                      value={newName}
                      onChangeText={setNewName}
                      placeholder="e.g. Movies, Kids"
                    />
                  </View>
                  <View style={styles.formHalf}>
                    <Text style={styles.fieldLabel}>Category (optional)</Text>
                    <FocusableInput
                      value={newCategory}
                      onChangeText={setNewCategory}
                      placeholder="e.g. Movies"
                    />
                  </View>
                </View>
                <Text style={styles.fieldLabel}>M3U Playlist URL</Text>
                <FocusableInput
                  value={newUrl}
                  onChangeText={setNewUrl}
                  placeholder="https://example.com/playlist.m3u"
                  keyboardType="url"
                />
                <View style={styles.actionRow}>
                  <ActionButton
                    label="+ Add & Load Playlist"
                    accent
                    onPress={handleAddPlaylist}
                  />
                </View>
              </View>

              {/* Stream Quality Preference */}
              <View style={styles.addCard}>
                <Text style={styles.sectionLabel}>Default Stream Quality</Text>
                <Text style={styles.fieldLabel}>
                  Best (Auto) starts at the highest available quality and falls
                  back to lower resolutions automatically.
                </Text>
                <View style={styles.actionRow}>
                  {QUALITY_OPTIONS.map((opt) => (
                    <ActionButton
                      key={opt.id}
                      label={quality === opt.id ? `✓ ${opt.label}` : opt.label}
                      compact
                      accent={quality === opt.id}
                      onPress={() => handleSelectQuality(opt.id)}
                    />
                  ))}
                </View>
              </View>

              <View style={styles.aboutCard}>
                <View style={styles.aboutHeaderRow}>
                  <Image
                    source={APP_ICON}
                    style={styles.aboutIconImg}
                    resizeMode="cover"
                  />
                  <View style={styles.aboutHeaderText}>
                    <Text style={styles.aboutTitle}>
                      {APP.name} v{APP.version}
                    </Text>
                    <Text style={styles.aboutTagline}>
                      Modern Live IPTV Client for Amazon Fire TV Vega OS
                    </Text>
                  </View>
                </View>
                <Text style={styles.aboutText}>
                  Designed for a sleek 10-foot living-room experience on Fire TV
                  Vega OS with effortless remote control navigation and smooth,
                  high-definition live streaming.
                </Text>
                <View style={styles.featureList}>
                  <Text style={styles.featureItem}>
                    • Split-Screen Cinema View (80% live stage + slim 20% channel guide)
                  </Text>
                  <Text style={styles.featureItem}>
                    • Zero-Rebuffer Full Screen with 15-second Auto Full-Screen mode
                  </Text>
                  <Text style={styles.featureItem}>
                    • Multi-Playlist M3U Manager with custom categories &amp; toggles
                  </Text>
                  <Text style={styles.featureItem}>
                    • Adaptive Stream Quality (Best Auto default + automatic lower fallback)
                  </Text>
                  <Text style={styles.featureItem}>
                    • Favorites, Recently Watched, Live Stats, &amp; Fire TV Remote shortcuts (☰ Channels · CH+/− Zap · Back Confirm)
                  </Text>
                </View>
              </View>
            </ScrollView>
          </TVFocusGuideView>
        ) : activeChannel ? (
          <Player
            channel={activeChannel}
            channelIndex={activeIdx}
            totalChannels={Math.max(1, zapList.length)}
            isFavorite={favorites.includes(activeChannel.id)}
            isFullScreen={isFullScreen}
            quality={quality}
            onToggleFullScreen={() => setIsFullScreen((f) => !f)}
            onZap={zap}
            onToggleFavorite={() => toggleFavorite(activeChannel.id)}
            onCycleQuality={handleCycleQuality}
          />
        ) : state === 'loading' ? (
          <View style={styles.stagePlaceholder}>
            <ActivityIndicator size="large" color={APP.themeColor} />
            <Text style={styles.placeholderTitle}>Loading {APP.name}…</Text>
            <Text style={styles.placeholderSub}>
              Fetching your live channels
            </Text>
          </View>
        ) : (
          <View style={styles.stagePlaceholder}>
            <Text style={styles.placeholderTitle}>Welcome to {APP.name}</Text>
            <Text style={styles.placeholderSub}>
              Select a channel on the right to start watching, or open Settings
              to manage playlists.
            </Text>
          </View>
        )}
      </View>

      {/* ================================================================
          RIGHT DRAWER — Brand Bar + Category Dropdown + Sleek Channel List
          ================================================================ */}
      {!isFullScreen && (
        <TVFocusGuideView
          key={`drawer-${drawerFocusTick}`}
          autoFocus={!showSettings && !showExitConfirm}
          style={styles.rightDrawer}>
          {/* Compact Top Brand Header */}
          <View style={styles.drawerHeader}>
            <View style={styles.brandCluster}>
              <Image
                source={APP_ICON}
                style={styles.brandIconImg}
                resizeMode="cover"
              />
              <View>
                <Text style={styles.brandTitle}>{APP.name}</Text>
                <Text style={styles.brandMeta}>
                  {visible.length} live · v{APP.version}
                </Text>
              </View>
            </View>
            <IconPillButton
              label={showSettings ? '✕' : '⚙'}
              active={showSettings}
              onPress={() => {
                setDropdownOpen(false);
                setShowSettings((s) => !s);
              }}
            />
          </View>

          {/* Category Dropdown Trigger */}
          <View style={styles.dropdownSection}>
            <DropdownTrigger
              option={currentCategoryObj}
              open={dropdownOpen}
              onPress={() => setDropdownOpen((o) => !o)}
            />

            {/* Inline Category Dropdown Menu */}
            {dropdownOpen && (
              <TVFocusGuideView autoFocus style={styles.dropdownMenu}>
                <ScrollView
                  style={styles.dropdownScroll}
                  contentContainerStyle={styles.dropdownList}
                  showsVerticalScrollIndicator={false}>
                  {categoryOptions.map((opt) => (
                    <DropdownOptionRow
                      key={opt.id}
                      option={opt}
                      selected={opt.id === selectedCategory}
                      preferredFocus={opt.id === selectedCategory}
                      onSelect={() => {
                        setSelectedCategory(opt.id);
                        setDropdownOpen(false);
                        setShowSettings(false);
                      }}
                    />
                  ))}
                </ScrollView>
              </TVFocusGuideView>
            )}
          </View>

          {/* Channel List (kept right in the same section below the dropdown) */}
          {!dropdownOpen && (
            <View style={styles.listContainer}>
              {state === 'loading' && visible.length === 0 ? (
                <View style={styles.drawerEmpty}>
                  <ActivityIndicator size="small" color={APP.themeColor} />
                  <Text style={styles.drawerEmptyText}>Loading channels…</Text>
                </View>
              ) : visible.length === 0 ? (
                <View style={styles.drawerEmpty}>
                  <Text style={styles.drawerEmptyTitle}>No channels</Text>
                  <Text style={styles.drawerEmptyText}>
                    {selectedCategory === 'Favorites'
                      ? 'Press ☆ Favorite on any channel to save it here.'
                      : 'Switch category using the dropdown above.'}
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={visible}
                  renderItem={renderChannelRow}
                  keyExtractor={keyExtractor}
                  contentContainerStyle={styles.channelListContent}
                  showsVerticalScrollIndicator={false}
                  initialNumToRender={12}
                  maxToRenderPerBatch={12}
                  windowSize={5}
                  removeClippedSubviews
                />
              )}
            </View>
          )}

          {/* Subtle Remote Hint Footer */}
          <View style={styles.drawerFooter}>
            <Text style={styles.drawerFooterText} numberOfLines={1}>
              ☰ Channels · OK Play · Back
            </Text>
          </View>
        </TVFocusGuideView>
      )}

      {/* Exit Confirmation Modal (prevents accidental Back close) */}
      {showExitConfirm && (
        <View style={styles.modalBackdrop}>
          <TVFocusGuideView autoFocus style={styles.modalCard}>
            <Text style={styles.modalTitle}>Exit {APP.name}?</Text>
            <Text style={styles.modalSub}>
              Are you sure you want to close {APP.name}?
            </Text>
            <View style={styles.modalActions}>
              <ActionButton
                label="Keep Watching"
                accent
                preferredFocus
                onPress={() => setShowExitConfirm(false)}
              />
              <ActionButton
                label="Exit App"
                onPress={() => {
                  setShowExitConfirm(false);
                  BackHandler.exitApp();
                }}
              />
            </View>
          </TVFocusGuideView>
        </View>
      )}
    </View>
  );
}

/* ============================================================================
   UI COMPONENTS — Sleek TV Dropdown, Refined Small TV Icons, Focusable Controls
   ============================================================================ */

function IconPillButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[
        styles.iconPill,
        active && styles.iconPillActive,
        focused && styles.iconPillFocused,
      ]}>
      <Text
        style={[
          styles.iconPillText,
          active && !focused && styles.iconPillTextActive,
          focused && styles.iconPillTextFocused,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

function DropdownTrigger({
  option,
  open,
  onPress,
}: {
  option: CategoryOption;
  open: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[
        styles.dropdownTrigger,
        open && styles.dropdownTriggerOpen,
        focused && styles.dropdownTriggerFocused,
      ]}>
      <Text style={styles.dropdownIcon}>{option.icon}</Text>
      <Text
        style={[
          styles.dropdownLabel,
          focused && styles.dropdownLabelFocused,
        ]}
        numberOfLines={1}>
        {option.label}
      </Text>
      <View
        style={[
          styles.dropdownCountPill,
          focused && styles.dropdownCountPillFocused,
        ]}>
        <Text
          style={[
            styles.dropdownCountText,
            focused && styles.dropdownCountTextFocused,
          ]}>
          {option.count}
        </Text>
      </View>
      <Text
        style={[
          styles.dropdownChevron,
          focused && styles.dropdownChevronFocused,
        ]}>
        {open ? '▴' : '▾'}
      </Text>
    </Pressable>
  );
}

function DropdownOptionRow({
  option,
  selected,
  preferredFocus,
  onSelect,
}: {
  option: CategoryOption;
  selected: boolean;
  preferredFocus?: boolean;
  onSelect: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={onSelect}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hasTVPreferredFocus={preferredFocus}
      style={[
        styles.dropdownOption,
        selected && styles.dropdownOptionSelected,
        focused && styles.dropdownOptionFocused,
      ]}>
      <Text style={styles.dropdownOptIcon}>{option.icon}</Text>
      <Text
        style={[
          styles.dropdownOptLabel,
          selected && styles.dropdownOptLabelSelected,
          focused && styles.dropdownOptLabelFocused,
        ]}
        numberOfLines={1}>
        {option.label}
      </Text>
      <Text
        style={[
          styles.dropdownOptCount,
          focused && styles.dropdownOptCountFocused,
        ]}>
        {option.count}
      </Text>
      {selected && (
        <Text
          style={[
            styles.dropdownCheck,
            focused && styles.dropdownOptLabelFocused,
          ]}>
          ✓
        </Text>
      )}
    </Pressable>
  );
}

// Compact, refined channel row with smaller, cleaner 42x42 TV icon badge
const ChannelRow = memo(function ChannelRow({
  channel,
  index,
  isPlaying,
  isFavorite,
  preferredFocus,
  onPress,
}: {
  channel: Channel;
  index: number;
  isPlaying: boolean;
  isFavorite: boolean;
  preferredFocus?: boolean;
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

  const chNum = String(index + 1).padStart(2, '0');

  return (
    <Pressable
      onPress={() => onPress(channel)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hasTVPreferredFocus={preferredFocus}
      style={[
        styles.chRow,
        isPlaying && styles.chRowPlaying,
        focused && styles.chRowFocused,
      ]}>
      {/* Channel Number */}
      <Text
        style={[
          styles.chNum,
          isPlaying && styles.chNumPlaying,
          focused && styles.chNumFocused,
        ]}>
        {chNum}
      </Text>

      {/* Smaller, nicer 42x42 TV Icon Badge */}
      <View
        style={[
          styles.tvIconBox,
          isPlaying && styles.tvIconBoxPlaying,
          focused && styles.tvIconBoxFocused,
        ]}>
        {channel.logo && logoOk ? (
          <Image
            source={{ uri: channel.logo }}
            style={styles.tvIconImg}
            resizeMode="contain"
            onError={() => setLogoOk(false)}
          />
        ) : (
          <View style={styles.tvIconFallback}>
            <Text style={styles.tvIconInitials}>{initials || 'TV'}</Text>
          </View>
        )}
      </View>

      {/* Channel Name & Category */}
      <View style={styles.chTextCol}>
        <Text
          style={[
            styles.chName,
            isPlaying && styles.chNamePlaying,
            focused && styles.chNameFocused,
          ]}
          numberOfLines={1}>
          {channel.name}
        </Text>
        <Text
          style={[styles.chSub, focused && styles.chSubFocused]}
          numberOfLines={1}>
          {channel.group}
          {channel.sourceName ? ` · ${channel.sourceName}` : ''}
        </Text>
      </View>

      {/* Status Badges (Favorite star + Now Playing pill) */}
      <View style={styles.chRightCol}>
        {isFavorite && (
          <Text
            style={[styles.chFavStar, focused && styles.chFavStarFocused]}>
            ★
          </Text>
        )}
        {isPlaying && (
          <View
            style={[
              styles.nowBadge,
              focused && styles.nowBadgeFocused,
            ]}>
            <Text
              style={[
                styles.nowBadgeText,
                focused && styles.nowBadgeTextFocused,
              ]}>
              ▶
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
});

function FocusableInput({
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
}: {
  value: string;
  onChangeText: (t: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'url';
}) {
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <TextInput
        value={value}
        onChangeText={onChangeText}
        autoFocus
        editable
        showSoftInputOnFocus
        keyboardType={keyboardType}
        returnKeyType="done"
        onSubmitEditing={() => setEditing(false)}
        onBlur={() => {
          setEditing(false);
          setFocused(false);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={placeholder}
        placeholderTextColor={APP.textMuted}
        style={[styles.input, styles.inputFocused]}
      />
    );
  }

  return (
    <Pressable
      onPress={() => setEditing(true)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[styles.inputBtn, focused && styles.inputFocused]}>
      <Text
        style={value ? styles.inputValueText : styles.inputPlaceholderText}
        numberOfLines={1}>
        {value || placeholder}
      </Text>
      {focused && <Text style={styles.inputEditHint}>OK to edit</Text>}
    </Pressable>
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

/* ============================================================================
   STYLES — Midnight Cinema & Warm Champagne Gold
   ============================================================================ */
const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: APP.background,
  },

  // LEFT CONTENT STAGE (80% width in split-screen, 100% in full-screen)
  leftStage: {
    flex: 8,
    backgroundColor: APP.stageBg,
  },
  stagePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
    gap: 12,
  },
  placeholderTitle: {
    color: APP.text,
    fontSize: 30,
    fontWeight: '800',
  },
  placeholderSub: {
    color: APP.textMuted,
    fontSize: 18,
    textAlign: 'center',
    maxWidth: 520,
  },

  // RIGHT CHANNEL & CATEGORY DRAWER (True slim 20% width)
  rightDrawer: {
    flex: 2,
    width: '20%',
    maxWidth: 215,
    backgroundColor: APP.drawerBg,
    borderLeftWidth: 1,
    borderLeftColor: APP.borderSubtle,
    paddingTop: 10,
    paddingBottom: 8,
    paddingHorizontal: 7,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  brandCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandMark: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: APP.themeSoft,
    borderWidth: 1.5,
    borderColor: APP.themeColor,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: APP.themeColor,
  },
  brandTitle: {
    color: APP.text,
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  brandMeta: {
    color: APP.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  iconPill: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: APP.surface,
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    borderColor: APP.themeColor,
    backgroundColor: APP.themeSoft,
  },
  iconPillFocused: {
    borderColor: '#FFFFFF',
    backgroundColor: APP.themeColor,
    transform: [{ scale: 1.06 }],
  },
  iconPillText: {
    color: APP.text,
    fontSize: 13,
    fontWeight: '700',
  },
  iconPillTextActive: {
    color: APP.themeColor,
  },
  iconPillTextFocused: {
    color: '#090B10',
  },

  // CATEGORY DROPDOWN (compact for 20% drawer)
  dropdownSection: {
    marginBottom: 6,
    zIndex: 10,
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: APP.surface,
    borderWidth: 2,
    borderColor: APP.borderStrong,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 7,
    gap: 5,
  },
  dropdownTriggerOpen: {
    borderColor: APP.themeColor,
    backgroundColor: APP.surfaceElevated,
  },
  dropdownTriggerFocused: {
    borderColor: '#FFFFFF',
    backgroundColor: APP.themeColor,
  },
  dropdownIcon: {
    fontSize: 12,
  },
  dropdownLabel: {
    flex: 1,
    color: APP.text,
    fontSize: 12,
    fontWeight: '700',
  },
  dropdownLabelFocused: {
    color: '#090B10',
    fontWeight: '800',
  },
  dropdownCountPill: {
    backgroundColor: APP.background,
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  dropdownCountPillFocused: {
    backgroundColor: 'rgba(9, 11, 16, 0.2)',
  },
  dropdownCountText: {
    color: APP.textSecondary,
    fontSize: 10,
    fontWeight: '700',
  },
  dropdownCountTextFocused: {
    color: '#090B10',
  },
  dropdownChevron: {
    color: APP.themeColor,
    fontSize: 12,
    fontWeight: '800',
  },
  dropdownChevronFocused: {
    color: '#090B10',
  },
  dropdownMenu: {
    marginTop: 5,
    backgroundColor: APP.surfaceElevated,
    borderWidth: 1.5,
    borderColor: APP.borderStrong,
    borderRadius: 8,
    maxHeight: 380,
    padding: 4,
  },
  dropdownScroll: {
    flexGrow: 0,
  },
  dropdownList: {
    gap: 3,
  },
  dropdownOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingVertical: 6,
    paddingHorizontal: 6,
    gap: 5,
  },
  dropdownOptionSelected: {
    backgroundColor: APP.themeSoft,
  },
  dropdownOptionFocused: {
    backgroundColor: APP.themeColor,
    borderColor: '#FFFFFF',
  },
  dropdownOptIcon: {
    fontSize: 12,
  },
  dropdownOptLabel: {
    flex: 1,
    color: APP.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  dropdownOptLabelSelected: {
    color: APP.themeColor,
    fontWeight: '700',
  },
  dropdownOptLabelFocused: {
    color: '#090B10',
    fontWeight: '800',
  },
  dropdownOptCount: {
    color: APP.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  dropdownOptCountFocused: {
    color: '#090B10',
  },
  dropdownCheck: {
    color: APP.themeColor,
    fontSize: 11,
    fontWeight: '900',
  },

  // COMPACT CHANNEL LIST (true slim 20% drawer)
  listContainer: {
    flex: 1,
  },
  channelListContent: {
    gap: 4,
    paddingTop: 2,
    paddingBottom: 10,
  },
  chRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: APP.surface,
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 5,
    gap: 5,
  },
  chRowPlaying: {
    backgroundColor: 'rgba(245, 183, 49, 0.11)',
    borderColor: 'rgba(245, 183, 49, 0.45)',
  },
  chRowFocused: {
    backgroundColor: APP.themeColor,
    borderColor: '#FFFFFF',
  },
  chNum: {
    width: 16,
    color: APP.textMuted,
    fontSize: 9,
    fontWeight: '700',
    textAlign: 'center',
  },
  chNumPlaying: {
    color: APP.themeColor,
  },
  chNumFocused: {
    color: '#090B10',
    fontWeight: '800',
  },

  // SMALLER, SLEEK 24x24 TV ICON BADGE
  tvIconBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#0C101A',
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tvIconBoxPlaying: {
    borderColor: APP.themeColor,
  },
  tvIconBoxFocused: {
    backgroundColor: '#090B10',
    borderColor: '#090B10',
  },
  tvIconImg: {
    width: '100%',
    height: '100%',
  },
  tvIconFallback: {
    width: '100%',
    height: '100%',
    borderRadius: 4,
    backgroundColor: '#192234',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tvIconInitials: {
    color: APP.themeColor,
    fontSize: 9,
    fontWeight: '800',
  },
  chTextCol: {
    flex: 1,
    gap: 1,
  },
  chName: {
    color: APP.text,
    fontSize: 12,
    fontWeight: '700',
  },
  chNamePlaying: {
    color: APP.themeColor,
  },
  chNameFocused: {
    color: '#090B10',
    fontWeight: '800',
  },
  chSub: {
    color: APP.textMuted,
    fontSize: 9,
    fontWeight: '500',
  },
  chSubFocused: {
    color: 'rgba(9, 11, 16, 0.72)',
    fontWeight: '600',
  },
  chRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  chFavStar: {
    color: APP.themeColor,
    fontSize: 10,
    fontWeight: '800',
  },
  chFavStarFocused: {
    color: '#090B10',
  },
  nowBadge: {
    width: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: APP.themeColor,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowBadgeFocused: {
    backgroundColor: '#090B10',
  },
  nowBadgeText: {
    color: '#090B10',
    fontSize: 8,
    fontWeight: '900',
  },
  nowBadgeTextFocused: {
    color: APP.themeColor,
  },
  drawerEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    gap: 4,
  },
  drawerEmptyTitle: {
    color: APP.text,
    fontSize: 14,
    fontWeight: '700',
  },
  drawerEmptyText: {
    color: APP.textMuted,
    fontSize: 11,
    textAlign: 'center',
  },
  drawerFooter: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: APP.borderSubtle,
    alignItems: 'center',
  },
  drawerFooterText: {
    color: APP.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },

  // EXIT CONFIRMATION MODAL
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 100,
    backgroundColor: 'rgba(5, 7, 11, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCard: {
    width: 480,
    backgroundColor: APP.drawerBg,
    borderWidth: 2,
    borderColor: APP.themeColor,
    borderRadius: 18,
    padding: 28,
    alignItems: 'center',
    gap: 12,
  },
  modalTitle: {
    color: APP.text,
    fontSize: 26,
    fontWeight: '800',
  },
  modalSub: {
    color: APP.textMuted,
    fontSize: 17,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 14,
  },

  // SETTINGS PANEL (Inside Left Stage)
  settingsStage: {
    flex: 1,
    backgroundColor: APP.background,
    paddingTop: 28,
    paddingHorizontal: 32,
    paddingBottom: 20,
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: APP.borderSubtle,
  },
  settingsTitle: {
    color: APP.text,
    fontSize: 30,
    fontWeight: '800',
  },
  settingsSub: {
    color: APP.textMuted,
    fontSize: 16,
    marginTop: 2,
  },
  settingsBody: {
    gap: 16,
    paddingBottom: 32,
  },
  sectionLabel: {
    color: APP.text,
    fontSize: 20,
    fontWeight: '700',
  },
  fieldLabel: {
    color: APP.textMuted,
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 5,
  },
  playlistList: {
    gap: 10,
  },
  playlistCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 14,
  },
  playlistCardDisabled: {
    opacity: 0.55,
  },
  playlistInfo: {
    flex: 1,
    gap: 3,
  },
  playlistHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  playlistName: {
    color: APP.text,
    fontSize: 19,
    fontWeight: '700',
  },
  categoryBadge: {
    backgroundColor: APP.themeSoft,
    borderWidth: 1,
    borderColor: APP.themeColor,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 1,
  },
  categoryBadgeText: {
    color: APP.themeColor,
    fontSize: 13,
    fontWeight: '700',
  },
  playlistCount: {
    color: APP.successGreen,
    fontSize: 14,
    fontWeight: '700',
  },
  playlistUrl: {
    color: APP.textMuted,
    fontSize: 14,
  },
  playlistBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  addCard: {
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  formRow: {
    flexDirection: 'row',
    gap: 14,
  },
  formHalf: {
    flex: 1,
  },
  input: {
    color: APP.text,
    backgroundColor: APP.background,
    fontSize: 17,
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  inputBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: APP.background,
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 10,
  },
  inputValueText: {
    flex: 1,
    color: APP.text,
    fontSize: 17,
  },
  inputPlaceholderText: {
    flex: 1,
    color: APP.textMuted,
    fontSize: 17,
  },
  inputEditHint: {
    color: APP.themeColor,
    fontSize: 13,
    fontWeight: '700',
  },
  inputFocused: {
    borderColor: APP.themeColor,
    backgroundColor: APP.surfaceFocused,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  actionBtn: {
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    borderRadius: 12,
    backgroundColor: APP.surface,
    paddingVertical: 11,
    paddingHorizontal: 20,
  },
  actionBtnCompact: {
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  actionBtnAccent: {
    borderColor: APP.themeColor,
    backgroundColor: APP.themeSoft,
  },
  actionBtnFocused: {
    borderColor: '#FFFFFF',
    backgroundColor: APP.themeColor,
    transform: [{ scale: 1.04 }],
  },
  actionBtnText: {
    color: APP.text,
    fontSize: 17,
    fontWeight: '700',
  },
  actionBtnTextCompact: {
    fontSize: 15,
  },
  actionBtnTextAccent: {
    color: APP.themeColor,
  },
  actionBtnTextFocused: {
    color: '#090B10',
    fontWeight: '800',
  },
  statusBanner: {
    backgroundColor: APP.surface,
    borderWidth: 2,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  statusBannerText: {
    color: APP.text,
    fontSize: 16,
    fontWeight: '600',
  },
  aboutCard: {
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 14,
    padding: 18,
    gap: 10,
  },
  aboutHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  aboutIconImg: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: APP.themeColor,
  },
  aboutHeaderText: {
    flex: 1,
    gap: 2,
  },
  aboutTitle: {
    color: APP.themeColor,
    fontSize: 20,
    fontWeight: '800',
  },
  aboutTagline: {
    color: APP.text,
    fontSize: 15,
    fontWeight: '600',
  },
  aboutText: {
    color: APP.textMuted,
    fontSize: 15,
    lineHeight: 22,
  },
  featureList: {
    gap: 5,
    paddingTop: 2,
  },
  featureItem: {
    color: APP.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  brandIconImg: {
    width: 26,
    height: 26,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: APP.themeColor,
  },
});
