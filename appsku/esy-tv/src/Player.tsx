// src/Player.tsx — ESY TV v2.0.0 seamless Split-Screen & Full-Screen Fire TV Vega OS HLS player.
// Default engine: Amazon Vega Hls.js 1.5.11 (transmuxes MPEG-TS -> clean fMP4, flicker-free).
// Alternate/fallback engine: Direct URL mode.
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  HWEvent,
  TVFocusGuideView,
  useTVEventHandler,
} from '@amazon-devices/react-native-kepler';
import {
  KeplerVideoSurfaceView,
  VideoPlayer,
} from '@amazon-devices/react-native-w3cmedia';
import Hls from './w3cmedia/hlsjsplayer';
import { ensureVegaMediaPolyfills } from './w3cmedia/shakaplayer';
import { APP, QUALITY_OPTIONS, type QualityPref } from './config';
import type { Channel } from './m3u';

type Props = {
  channel: Channel;
  channelIndex: number;
  totalChannels: number;
  isFavorite: boolean;
  isFullScreen: boolean;
  quality: QualityPref;
  onToggleFullScreen: () => void;
  onZap: (dir: 1 | -1) => void;
  onToggleFavorite: () => void;
  onCycleQuality: () => void;
};

type PlayerStatus = 'loading' | 'playing' | 'paused' | 'error';

const HUD_AUTO_HIDE_MS = 5000;
const BUFFER_DEBOUNCE_MS = 1500;

const MODE_LABELS = ['Direct URL', 'Hls.js · fMP4'] as const;

function applyHlsQuality(hls: any, pref: QualityPref): string {
  const levels: Array<{ height?: number; bitrate?: number }> = hls?.levels || [];
  if (!levels.length) return '';

  // Sort level indices from lowest to highest quality
  const ranked = levels
    .map((lv, idx) => ({
      idx,
      height: lv.height || 0,
      bitrate: lv.bitrate || 0,
    }))
    .sort((a, b) => a.height - b.height || a.bitrate - b.bitrate);

  if (pref === 'best') {
    const highest = ranked[ranked.length - 1];
    hls.autoLevelCapping = -1;
    // Start at best available; ABR will automatically step down if needed
    hls.nextLevel = -1;
    return highest.height ? `${highest.height}p` : 'Best';
  }

  const target = QUALITY_OPTIONS.find((q) => q.id === pref)?.maxHeight ?? 9999;
  const eligible = ranked.filter((r) => (r.height > 0 ? r.height <= target : true));
  const chosen = eligible.length ? eligible[eligible.length - 1] : ranked[0];
  hls.autoLevelCapping = chosen.idx;
  hls.nextLevel = chosen.idx;
  return chosen.height ? `${chosen.height}p` : pref;
}

function formatError(err: unknown): string {
  if (!err) return 'Unknown playback error';
  if (typeof err === 'string') return err;
  const e = err as {
    code?: number;
    details?: string;
    message?: string;
    detail?: { code?: number; message?: string };
  };
  if (e.details) return `Stream error (${e.details})`;
  if (e.detail?.code) return `Stream error (code ${e.detail.code})`;
  if (e.code) return `Stream error (code ${e.code})`;
  if (e.message) return e.message;
  return 'Could not load stream';
}

// Persistent memoized video surface — stays mounted across Split-Screen <-> Full-Screen transitions!
const VideoSurface = memo(function VideoSurface({
  onCreated,
  onDestroyed,
}: {
  onCreated: (handle: string) => void;
  onDestroyed: (handle: string) => void;
}) {
  return (
    <View style={styles.surfaceContainer}>
      <KeplerVideoSurfaceView
        style={styles.videoSurface}
        onSurfaceViewCreated={onCreated}
        onSurfaceViewDestroyed={onDestroyed}
      />
    </View>
  );
});

export default function Player({
  channel,
  channelIndex,
  totalChannels,
  isFavorite,
  isFullScreen,
  quality,
  onToggleFullScreen,
  onZap,
  onToggleFavorite,
  onCycleQuality,
}: Props) {
  const videoRef = useRef<VideoPlayer | null>(null);
  const hlsRef = useRef<any>(null);
  const surfaceRef = useRef<string | null>(null);
  const unmountedRef = useRef(false);
  const playTokenRef = useRef(0);
  const qualityRef = useRef<QualityPref>(quality);
  qualityRef.current = quality;
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [isBuffering, setIsBuffering] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string>('');
  const [fallbackNote, setFallbackNote] = useState<string>('');
  const [resolvedQuality, setResolvedQuality] = useState<string>('');
  const [modeIndex, setModeIndex] = useState<number>(0);
  const [playbackMode, setPlaybackMode] = useState<string>(MODE_LABELS[0]);
  const [hudVisible, setHudVisible] = useState(true);
  const [showStats, setShowStats] = useState(false);
  const [qaStats, setQaStats] = useState<string>('');
  const [retryCount, setRetryCount] = useState(0);

  const clearBufferTimer = useCallback(() => {
    if (bufferTimerRef.current) {
      clearTimeout(bufferTimerRef.current);
      bufferTimerRef.current = null;
    }
  }, []);

  const bumpHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) {
      clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = setTimeout(() => {
      setHudVisible(false);
    }, HUD_AUTO_HIDE_MS);
  }, []);

  const teardownPlayer = useCallback(async () => {
    clearBufferTimer();

    const hlsPlayer = hlsRef.current;
    hlsRef.current = null;
    if (hlsPlayer) {
      try {
        hlsPlayer.stopLoad?.();
        hlsPlayer.detachMedia?.();
        hlsPlayer.destroy?.();
      } catch {
        // ignore
      }
    }

    const video = videoRef.current;
    videoRef.current = null;
    if (video) {
      try {
        video.pause?.();
      } catch {
        // ignore
      }
      try {
        video.src = '';
      } catch {
        // ignore
      }
      try {
        if (surfaceRef.current) {
          video.clearSurfaceHandle?.(surfaceRef.current);
        }
      } catch {
        // ignore
      }
      try {
        await video.deinitialize?.();
      } catch {
        // ignore
      }
    }
  }, [clearBufferTimer]);

  const startHlsJs = useCallback(
    (video: VideoPlayer, url: string, onFatalFallback: (err: unknown) => void) => {
      ensureVegaMediaPolyfills();
      (globalThis as any).gmedia = video;

      const HlsCtor = Hls?.Hls || Hls;
      if (!HlsCtor || typeof HlsCtor !== 'function') {
        throw new Error('Hls.js runtime unavailable');
      }

      const hls = new HlsCtor({
        enableWorker: false,
        emeEnabled: false,
        lowLatencyMode: false,
        progressive: false,
        debug: false,
        backBufferLength: 30,
        maxBufferLength: 20,
        maxMaxBufferLength: 40,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        // Start at best available quality, then ABR steps down smoothly if needed
        startLevel: -1,
        abrEwmaDefaultEstimate: 12_000_000,
        capLevelToPlayerSize: false,
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4,
      });

      hlsRef.current = hls;

      const Events = HlsCtor.Events || Hls?.Events;
      const ErrorTypes = HlsCtor.ErrorTypes || Hls?.ErrorTypes;

      if (Events?.MEDIA_ATTACHED) {
        hls.on(Events.MEDIA_ATTACHED, () => {
          if (!unmountedRef.current) {
            hls.loadSource(url);
          }
        });
      }

      if (Events?.MANIFEST_PARSED) {
        hls.on(Events.MANIFEST_PARSED, () => {
          if (!unmountedRef.current) {
            const label = applyHlsQuality(hls, qualityRef.current);
            if (label) setResolvedQuality(label);
            video.play();
            setStatus('playing');
          }
        });
      }

      if (Events?.LEVEL_SWITCHED) {
        hls.on(Events.LEVEL_SWITCHED, (_event: any, data: any) => {
          if (unmountedRef.current) return;
          const lv = hls.levels?.[data?.level];
          if (lv?.height) {
            setResolvedQuality(`${lv.height}p`);
          }
        });
      }

      if (Events?.ERROR) {
        let mediaRecoverAttempts = 0;
        hls.on(Events.ERROR, (_event: any, data: any) => {
          if (unmountedRef.current || !data?.fatal) return;

          if (data.type === ErrorTypes?.NETWORK_ERROR && mediaRecoverAttempts < 2) {
            mediaRecoverAttempts += 1;
            hls.startLoad();
            return;
          }
          if (data.type === ErrorTypes?.MEDIA_ERROR && mediaRecoverAttempts < 2) {
            mediaRecoverAttempts += 1;
            hls.recoverMediaError();
            return;
          }

          onFatalFallback(data);
        });
      }

      hls.attachMedia(video);
      if (!Events?.MEDIA_ATTACHED) {
        hls.loadSource(url);
      }
    },
    [],
  );

  const startPlayback = useCallback(
    async (surfaceHandle: string, startMode = 0, targetUrl?: string) => {
      const urlToPlay = targetUrl || channel.url;
      surfaceRef.current = surfaceHandle;
      if (unmountedRef.current) return;

      const token = ++playTokenRef.current;

      setStatus('loading');
      setIsBuffering(false);
      setErrorDetail('');
      if (startMode === 0) {
        setFallbackNote('');
      }
      bumpHud();

      await teardownPlayer();
      if (unmountedRef.current || token !== playTokenRef.current) return;

      try {
        const video = new VideoPlayer();
        videoRef.current = video;
        (globalThis as any).gmedia = video;

        await video.initialize();
        if (unmountedRef.current || token !== playTokenRef.current) {
          try { video.pause?.(); } catch {}
          try { video.src = ''; } catch {}
          try { await video.deinitialize?.(); } catch {}
          if (videoRef.current === video) videoRef.current = null;
          return;
        }

        video.setSurfaceHandle(surfaceHandle);
        video.autoplay = true;

        video.addEventListener?.('playing', () => {
          if (unmountedRef.current || token !== playTokenRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setStatus('playing');
        });
        video.addEventListener?.('waiting', () => {
          if (unmountedRef.current || token !== playTokenRef.current) return;
          clearBufferTimer();
          bufferTimerRef.current = setTimeout(() => {
            if (!unmountedRef.current && token === playTokenRef.current) {
              setIsBuffering(true);
            }
          }, BUFFER_DEBOUNCE_MS);
        });
        video.addEventListener?.('pause', () => {
          if (unmountedRef.current || token !== playTokenRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setStatus('paused');
        });
        video.addEventListener?.('error', () => {
          if (unmountedRef.current || token !== playTokenRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setErrorDetail('Video decoder or network error');
          setStatus('error');
          setHudVisible(true);
        });

        // Mode 0 (DEFAULT): Direct W3C Media URL playback (native Vega OS GStreamer HLS)
        if (startMode === 0 && !unmountedRef.current && token === playTokenRef.current) {
          setPlaybackMode(MODE_LABELS[0]);
          video.src = urlToPlay;
          video.load();
          video.play();
          setStatus('playing');
          return;
        }

        // Mode 1: Amazon Vega Hls.js 1.5.11 (transmuxes MPEG-TS -> fMP4)
        if (!unmountedRef.current && token === playTokenRef.current) {
          setPlaybackMode(MODE_LABELS[1]);
          try {
            startHlsJs(video, urlToPlay, (fatalData) => {
              if (!unmountedRef.current && token === playTokenRef.current && surfaceRef.current) {
                setFallbackNote(`Hls.js fallback: ${formatError(fatalData)}`);
                setModeIndex(0);
              }
            });
            return;
          } catch (hlsErr) {
            const reason = formatError(hlsErr);
            console.warn('[ESY TV] Hls.js init failed, falling back to Direct URL:', hlsErr);
            setFallbackNote(`Hls.js init: ${reason}`);
            setPlaybackMode(MODE_LABELS[0]);
            video.src = urlToPlay;
            video.load();
            video.play();
            setStatus('playing');
          }
        }
      } catch (err) {
        if (!unmountedRef.current && token === playTokenRef.current) {
          clearBufferTimer();
          setIsBuffering(false);
          setErrorDetail(formatError(err));
          setStatus('error');
          setHudVisible(true);
        }
      }
    },
    [bumpHud, channel.url, clearBufferTimer, startHlsJs, teardownPlayer],
  );

  const startPlaybackRef = useRef(startPlayback);
  startPlaybackRef.current = startPlayback;

  useEffect(() => {
    unmountedRef.current = false;
    bumpHud();
    return () => {
      unmountedRef.current = true;
      playTokenRef.current += 1;
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      clearBufferTimer();
      teardownPlayer();
    };
  }, [bumpHud, clearBufferTimer, teardownPlayer]);

  // Re-tune cleanly whenever channel changes (always starts at mode 0)
  const prevUrlRef = useRef(channel.url);
  useEffect(() => {
    if (prevUrlRef.current !== channel.url) {
      prevUrlRef.current = channel.url;
      if (modeIndex !== 0) {
        setModeIndex(0);
        return; // next render with modeIndex=0 will call startPlayback once
      }
    }
    if (surfaceRef.current) {
      startPlaybackRef.current(surfaceRef.current, modeIndex, channel.url);
    }
  }, [channel.url, retryCount, modeIndex]);

  // Show HUD briefly whenever toggling into Full-Screen mode
  useEffect(() => {
    if (isFullScreen) {
      bumpHud();
    }
  }, [isFullScreen, bumpHud]);

  // Apply Stream Quality preference immediately (switches to Hls.js when user locks a specific cap)
  useEffect(() => {
    if (hlsRef.current) {
      const label = applyHlsQuality(hlsRef.current, quality);
      if (label) setResolvedQuality(label);
    } else if (quality !== 'best' && modeIndex === 0 && surfaceRef.current) {
      setModeIndex(1);
    }
  }, [quality, modeIndex]);

  useEffect(() => {
    if (!showStats) return;
    const sample = () => {
      const v: any = videoRef.current;
      if (!v) {
        setQaStats(`${playbackMode} · waiting`);
        return;
      }
      const w = v.videoWidth || 0;
      const h = v.videoHeight || 0;
      const t = typeof v.currentTime === 'number' ? v.currentTime : 0;
      let bufAhead = 0;
      try {
        const b = v.buffered;
        if (b && b.length > 0) {
          for (let i = 0; i < b.length; i++) {
            const start = b.start(i);
            const end = b.end(i);
            if (t >= start - 0.5 && t <= end + 0.5) {
              bufAhead = Math.max(0, end - t);
              break;
            }
          }
        }
      } catch {
        // ignore
      }
      let frames = '';
      try {
        const q = v.getVideoPlaybackQuality?.();
        if (q) {
          frames = ` · drop ${q.droppedVideoFrames ?? 0}/${q.totalVideoFrames ?? 0}`;
        }
      } catch {
        // ignore
      }
      const res = w && h ? `${w}x${h}` : 'probing';
      const note = fallbackNote ? ` · ${fallbackNote}` : '';
      setQaStats(
        `${playbackMode} · ${res} · buf ${bufAhead.toFixed(1)}s · t ${t.toFixed(1)}s · rs ${v.readyState ?? '?'}${frames}${note}`,
      );
    };
    sample();
    const id = setInterval(sample, 1000);
    return () => clearInterval(id);
  }, [showStats, playbackMode, fallbackNote]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    bumpHud();
    if (status === 'paused') {
      video.play();
      setStatus('playing');
    } else {
      video.pause();
      setStatus('paused');
    }
  }, [bumpHud, status]);

  const cycleMode = useCallback(() => {
    bumpHud();
    setModeIndex((m) => (m + 1) % MODE_LABELS.length);
  }, [bumpHud]);

  // Remote hardware keys (Play/Pause, CH+/−, and Full-Screen HUD wake; Back & Menu handled in App.tsx)
  useTVEventHandler((evt: HWEvent) => {
    if (evt.eventKeyAction === 1) return;

    if (evt.eventType === 'playpause' || evt.eventType === 'pause') {
      togglePlayPause();
      return;
    }
    if (evt.eventType === 'channel_up' || evt.eventType === 'skip_forward') {
      bumpHud();
      onZap(1);
      return;
    }
    if (evt.eventType === 'channel_down' || evt.eventType === 'skip_backward') {
      bumpHud();
      onZap(-1);
      return;
    }

    if (!isFullScreen) return;

    switch (evt.eventType) {
      case 'up':
      case 'down':
      case 'left':
      case 'right':
      case 'select':
      case 'info':
        bumpHud();
        break;
      default:
        break;
    }
  });

  // Stable callbacks so VideoSurface NEVER re-mounts on channel switch!
  const handleSurfaceCreated = useCallback((handle: string) => {
    startPlaybackRef.current(handle, 0);
  }, []);

  const handleSurfaceDestroyed = useCallback((handle: string) => {
    try {
      videoRef.current?.pause?.();
      videoRef.current?.clearSurfaceHandle?.(handle);
    } catch {
      // ignore
    }
  }, []);

  const showFullHud =
    isFullScreen &&
    (hudVisible || status === 'loading' || status === 'paused' || status === 'error');

  return (
    <View style={styles.stageRoot}>
      {/* Live Video Area */}
      <View style={styles.videoFrame}>
        <VideoSurface
          onCreated={handleSurfaceCreated}
          onDestroyed={handleSurfaceDestroyed}
        />

        {status === 'loading' && (
          <View style={styles.centerBadge} pointerEvents="none">
            <ActivityIndicator size="large" color={APP.themeColor} />
            <Text style={styles.centerTitle} numberOfLines={1}>
              Tuning {channel.name}…
            </Text>
            <Text style={styles.centerSub}>{playbackMode}</Text>
          </View>
        )}

        {status === 'playing' && isBuffering && (
          <View style={styles.bufferingPill} pointerEvents="none">
            <ActivityIndicator size="small" color={APP.themeColor} />
            <Text style={styles.bufferingText}>Buffering…</Text>
          </View>
        )}

        {showStats && (
          <View style={styles.qaPill} pointerEvents="none">
            <Text style={styles.qaText}>{qaStats || playbackMode}</Text>
          </View>
        )}

        {status === 'error' && (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle} numberOfLines={1}>
              Unable to play {channel.name}
            </Text>
            <Text style={styles.errorSub}>
              {errorDetail ||
                'This stream may be temporarily offline or region-restricted.'}
            </Text>
            <TVFocusGuideView autoFocus={isFullScreen} style={styles.errorActions}>
              <HudButton
                label="↻ Retry"
                accent
                preferredFocus={isFullScreen}
                onPress={() => setRetryCount((c) => c + 1)}
              />
              <HudButton label={`Switch Mode (${playbackMode})`} onPress={cycleMode} />
              <HudButton label="Next Channel →" onPress={() => onZap(1)} />
              {isFullScreen && (
                <HudButton label="☰ Channels" onPress={onToggleFullScreen} />
              )}
            </TVFocusGuideView>
          </View>
        )}

        {/* Full-Screen Top Bar */}
        {showFullHud && (
          <View style={styles.topBar} pointerEvents="none">
            <View style={styles.topLeft}>
              <View style={styles.liveRow}>
                <View style={styles.livePill}>
                  <View style={styles.liveDot} />
                  <Text style={styles.livePillText}>
                    {status === 'paused' ? 'PAUSED' : 'LIVE'}
                  </Text>
                </View>
                <View style={styles.modeTag}>
                  <Text style={styles.modeTagText}>{playbackMode}</Text>
                </View>
                <View style={styles.modeTag}>
                  <Text style={styles.modeTagText}>
                    {resolvedQuality
                      ? `${QUALITY_OPTIONS.find((q) => q.id === quality)?.shortLabel ?? 'Best'} · ${resolvedQuality}`
                      : QUALITY_OPTIONS.find((q) => q.id === quality)?.label ?? 'Best (Auto)'}
                  </Text>
                </View>
              </View>
              <Text style={styles.channelTitle} numberOfLines={1}>
                {channel.name}
              </Text>
              <Text style={styles.channelMeta}>
                {channel.group}
                {channel.sourceName ? ` · ${channel.sourceName}` : ''} · Ch{' '}
                {channelIndex + 1}/{totalChannels}
              </Text>
              {!!fallbackNote && (
                <Text style={styles.fallbackText} numberOfLines={1}>
                  ⚠ {fallbackNote}
                </Text>
              )}
            </View>
          </View>
        )}

        {/* Full-Screen Bottom Controls */}
        {showFullHud && status !== 'error' && (
          <View style={styles.bottomBar}>
            <TVFocusGuideView autoFocus style={styles.controlsRow}>
              <HudButton label="☰ Channels" onPress={onToggleFullScreen} />
              <HudButton label="CH −" onPress={() => onZap(-1)} />
              <HudButton
                label={status === 'paused' ? '▶ Play' : '⏸ Pause'}
                accent
                preferredFocus
                onPress={togglePlayPause}
              />
              <HudButton label="CH +" onPress={() => onZap(1)} />
              <HudButton
                label={isFavorite ? '★ Favorited' : '☆ Favorite'}
                onPress={() => {
                  bumpHud();
                  onToggleFavorite();
                }}
              />
              <HudButton
                label={`Quality: ${QUALITY_OPTIONS.find((q) => q.id === quality)?.shortLabel ?? 'Best'}`}
                onPress={() => {
                  bumpHud();
                  onCycleQuality();
                }}
              />
              <HudButton label={`Mode: ${playbackMode}`} onPress={cycleMode} />
              <HudButton
                label={showStats ? 'Stats: ON' : 'Stats'}
                onPress={() => {
                  bumpHud();
                  setShowStats((s) => !s);
                }}
              />
            </TVFocusGuideView>
            <Text style={styles.remoteHint}>
              ☰: Channels · Back: Guide · Play/Pause: Toggle · CH+/−: Zap · OK: Controls
            </Text>
          </View>
        )}
      </View>

      {/* Split-Screen Slim Single-Row Cinema Bar (maximizes live video area!) */}
      {!isFullScreen && (
        <View style={styles.stageDeck}>
          <View style={styles.deckTitleBlock}>
            <View style={styles.livePillCompact}>
              <View style={styles.liveDot} />
              <Text style={styles.livePillText}>
                {status === 'paused' ? 'PAUSED' : 'LIVE'}
              </Text>
            </View>
            <Text style={styles.deckTitle} numberOfLines={1}>
              {channel.name}
            </Text>
            <View style={styles.modeTag}>
              <Text style={styles.modeTagText}>{playbackMode}</Text>
            </View>
          </View>

          <TVFocusGuideView style={styles.deckControls}>
            <HudButton
              label="⛶ Full"
              accent
              compact
              onPress={onToggleFullScreen}
            />
            <HudButton
              label={status === 'paused' ? '▶' : '⏸'}
              compact
              onPress={togglePlayPause}
            />
            <HudButton
              label={isFavorite ? '★' : '☆'}
              compact
              onPress={onToggleFavorite}
            />
            <HudButton
              label={QUALITY_OPTIONS.find((q) => q.id === quality)?.shortLabel ?? 'Best'}
              compact
              onPress={onCycleQuality}
            />
            <HudButton
              label="Mode"
              compact
              onPress={cycleMode}
            />
            <HudButton
              label={showStats ? 'Stats●' : 'Stats'}
              compact
              onPress={() => setShowStats((s) => !s)}
            />
          </TVFocusGuideView>
        </View>
      )}
    </View>
  );
}

function HudButton({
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
        styles.hudBtn,
        compact && styles.hudBtnCompact,
        accent && styles.hudBtnAccent,
        focused && styles.hudBtnFocused,
      ]}>
      <Text
        style={[
          styles.hudBtnText,
          compact && styles.hudBtnTextCompact,
          accent && !focused && styles.hudBtnTextAccent,
          focused && styles.hudBtnTextFocused,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stageRoot: {
    flex: 1,
    backgroundColor: APP.stageBg,
  },
  videoFrame: {
    flex: 1,
    backgroundColor: '#000000',
    position: 'relative',
  },
  surfaceContainer: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
    alignItems: 'stretch',
  },
  videoSurface: {
    flex: 1,
    zIndex: 0,
  },
  // SPLIT-SCREEN SLIM SINGLE-ROW BAR (maximizes video height)
  stageDeck: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: APP.drawerBg,
    borderTopWidth: 1,
    borderTopColor: APP.borderSubtle,
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 12,
  },
  deckTitleBlock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  deckTitle: {
    flexShrink: 1,
    color: APP.text,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  deckControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  // OVERLAYS
  centerBadge: {
    position: 'absolute',
    top: '36%',
    alignSelf: 'center',
    zIndex: 2,
    backgroundColor: 'rgba(9, 11, 16, 0.88)',
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 18,
    paddingVertical: 22,
    paddingHorizontal: 36,
    alignItems: 'center',
    gap: 8,
  },
  centerTitle: {
    color: APP.text,
    fontSize: 24,
    fontWeight: '700',
    maxWidth: 520,
  },
  centerSub: {
    color: APP.textMuted,
    fontSize: 16,
  },
  bufferingPill: {
    position: 'absolute',
    top: 24,
    right: 28,
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(9, 11, 16, 0.84)',
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 999,
    paddingVertical: 7,
    paddingHorizontal: 16,
  },
  bufferingText: {
    color: APP.text,
    fontSize: 15,
    fontWeight: '600',
  },
  errorCard: {
    position: 'absolute',
    top: '24%',
    alignSelf: 'center',
    zIndex: 3,
    maxWidth: 720,
    backgroundColor: 'rgba(16, 20, 31, 0.96)',
    borderWidth: 2,
    borderColor: APP.borderStrong,
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    gap: 12,
  },
  errorTitle: {
    color: APP.text,
    fontSize: 26,
    fontWeight: '800',
    textAlign: 'center',
  },
  errorSub: {
    color: APP.textMuted,
    fontSize: 18,
    textAlign: 'center',
    marginBottom: 6,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
    marginTop: 4,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingTop: 32,
    paddingBottom: 24,
    paddingHorizontal: 52,
    backgroundColor: 'rgba(9, 11, 16, 0.78)',
  },
  topLeft: {
    gap: 6,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: APP.liveRed,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 3,
    gap: 7,
  },
  livePillCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderWidth: 1,
    borderColor: APP.liveRed,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: APP.liveRed,
  },
  livePillText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  modeTag: {
    backgroundColor: APP.surface,
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  modeTagText: {
    color: APP.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  channelTitle: {
    color: APP.text,
    fontSize: 36,
    fontWeight: '800',
  },
  channelMeta: {
    color: APP.textMuted,
    fontSize: 18,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingTop: 20,
    paddingBottom: 28,
    paddingHorizontal: 52,
    backgroundColor: 'rgba(9, 11, 16, 0.86)',
    gap: 12,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  hudBtn: {
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    borderRadius: 12,
    backgroundColor: APP.surface,
    paddingVertical: 12,
    paddingHorizontal: 20,
  },
  hudBtnCompact: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 9,
  },
  hudBtnAccent: {
    borderColor: APP.themeColor,
    backgroundColor: APP.themeSoft,
  },
  hudBtnFocused: {
    borderColor: '#FFFFFF',
    backgroundColor: APP.themeColor,
    transform: [{ scale: 1.05 }],
  },
  hudBtnText: {
    color: APP.text,
    fontSize: 18,
    fontWeight: '700',
  },
  hudBtnTextCompact: {
    fontSize: 14,
  },
  hudBtnTextAccent: {
    color: APP.themeColor,
  },
  hudBtnTextFocused: {
    color: '#090B10',
    fontWeight: '800',
  },
  remoteHint: {
    color: APP.textMuted,
    fontSize: 15,
  },
  qaPill: {
    position: 'absolute',
    top: 20,
    right: 28,
    zIndex: 4,
    backgroundColor: 'rgba(9, 11, 16, 0.88)',
    borderWidth: 1,
    borderColor: APP.themeColor,
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  qaText: {
    color: '#FDE68A',
    fontSize: 14,
    fontWeight: '600',
  },
  fallbackText: {
    color: '#FBBF24',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 2,
  },
});
