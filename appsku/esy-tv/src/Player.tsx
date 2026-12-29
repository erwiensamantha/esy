// src/Player.tsx — Smooth full-screen Fire TV Vega OS HLS player (v1.2.0).
// Primary engine: Amazon's official Vega-patched Hls.js 1.5.11 (transmuxes MPEG-TS -> fMP4
// to eliminate raw video/mp2t TrackBuffer micro-stutter/flicker on Vega OS).
// Automatic & 1-click fallback engines: Shaka Player 4.8.5 (Live TS) and Direct URL mode.
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  BackHandler,
  HWEvent,
  TVFocusGuideView,
  useTVEventHandler,
} from '@amazon-devices/react-native-kepler';
import {
  KeplerVideoSurfaceView,
  VideoPlayer,
} from '@amazon-devices/react-native-w3cmedia';
import Hls from './w3cmedia/hlsjsplayer';
import shaka, { ensureVegaMediaPolyfills } from './w3cmedia/shakaplayer';
import { APP } from './config';
import type { Channel } from './m3u';

type Props = {
  channel: Channel;
  channelIndex: number;
  totalChannels: number;
  isFavorite: boolean;
  onBack: () => void;
  onZap: (dir: 1 | -1) => void;
  onToggleFavorite: () => void;
};

type PlayerStatus = 'loading' | 'playing' | 'paused' | 'error';

const HUD_AUTO_HIDE_MS = 5000;
const BUFFER_DEBOUNCE_MS = 1500;

const MODE_LABELS = ['Shaka · Live TS', 'Hls.js · fMP4', 'Direct URL'] as const;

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
  if (e.detail?.code) return `Stream error (Shaka ${e.detail.code})`;
  if (e.code) return `Stream error (code ${e.code})`;
  if (e.message) return e.message;
  return 'Could not load stream';
}

// Memoized video surface using Amazon's official PlayerScreen layout (full-bleed, zIndex: 0).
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
  onBack,
  onZap,
  onToggleFavorite,
}: Props) {
  const videoRef = useRef<VideoPlayer | null>(null);
  const hlsRef = useRef<any>(null);
  const shakaRef = useRef<any>(null);
  const surfaceRef = useRef<string | null>(null);
  const unmountedRef = useRef(false);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [isBuffering, setIsBuffering] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string>('');
  const [fallbackNote, setFallbackNote] = useState<string>('');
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

    const shakaPlayer = shakaRef.current;
    shakaRef.current = null;
    if (shakaPlayer) {
      try {
        await shakaPlayer.detach?.();
      } catch {
        // ignore
      }
      try {
        await shakaPlayer.destroy?.();
      } catch {
        // ignore
      }
    }

    const video = videoRef.current;
    videoRef.current = null;
    if (video) {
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
        // Hermes has no Web Workers; run built-in MPEG-TS -> fMP4 transmuxer in-process
        enableWorker: false,
        emeEnabled: false,
        lowLatencyMode: false,
        progressive: false,
        debug: false,
        // Steady live buffer (3 segments behind live edge, 20-40s buffer)
        backBufferLength: 30,
        maxBufferLength: 20,
        maxMaxBufferLength: 40,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        // Crisp HD startup without bitrate-thrashing
        startLevel: -1,
        abrEwmaDefaultEstimate: 5_000_000,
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
            video.play();
            setStatus('playing');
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

  const tryShakaLoad = useCallback(
    async (video: VideoPlayer, url: string) => {
      ensureVegaMediaPolyfills();
      (globalThis as any).gmedia = video;

      const ShakaPlayerCtor = shaka?.Player || shaka?.default?.Player;
      if (!ShakaPlayerCtor) {
        throw new Error('Shaka Player runtime unavailable');
      }

      const player = new ShakaPlayerCtor(video);
      shakaRef.current = player;

      player.configure({
        streaming: {
          lowLatencyMode: false,
          bufferingGoal: 24,
          rebufferingGoal: 2.5,
          bufferBehind: 15,
          inaccurateManifestTolerance: 2,
          safeSeekOffset: 2,
          jumpLargeGaps: true,
          smallGapLimit: 0.5,
          stallEnabled: true,
          stallThreshold: 1.5,
          stallSkip: 0.25,
          ignoreTextStreamFailures: true,
          retryParameters: {
            maxAttempts: 3,
            baseDelay: 600,
            timeout: 15000,
          },
        },
        manifest: {
          defaultPresentationDelay: 12,
          hls: {
            sequenceMode: true,
            ignoreManifestProgramDateTime: true,
            ignoreTextStreamFailures: true,
          },
        },
        abr: {
          enabled: true,
          defaultBandwidthEstimate: 5_000_000,
          switchInterval: 12,
          restrictions: {
            minWidth: 426,
            minHeight: 240,
            maxWidth: 1920,
            maxHeight: 1080,
          },
        },
      });

      player.addEventListener('error', (evt: any) => {
        if (unmountedRef.current) return;
        clearBufferTimer();
        setIsBuffering(false);
        setErrorDetail(formatError(evt));
        setStatus('error');
        setHudVisible(true);
      });

      await player.load(url);
    },
    [clearBufferTimer],
  );

  const startPlayback = useCallback(
    async (surfaceHandle: string, startMode = 0) => {
      surfaceRef.current = surfaceHandle;
      if (unmountedRef.current) return;

      setStatus('loading');
      setIsBuffering(false);
      setErrorDetail('');
      if (startMode === 0) {
        setFallbackNote('');
      }
      bumpHud();

      await teardownPlayer();
      if (unmountedRef.current) return;

      try {
        const video = new VideoPlayer();
        videoRef.current = video;
        (globalThis as any).gmedia = video;

        await video.initialize();
        if (unmountedRef.current) {
          await video.deinitialize?.();
          return;
        }

        video.setSurfaceHandle(surfaceHandle);
        video.autoplay = true;

        video.addEventListener?.('playing', () => {
          if (unmountedRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setStatus('playing');
        });
        video.addEventListener?.('waiting', () => {
          if (unmountedRef.current) return;
          clearBufferTimer();
          bufferTimerRef.current = setTimeout(() => {
            if (!unmountedRef.current) setIsBuffering(true);
          }, BUFFER_DEBOUNCE_MS);
        });
        video.addEventListener?.('pause', () => {
          if (unmountedRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setStatus('paused');
        });
        video.addEventListener?.('error', () => {
          if (unmountedRef.current) return;
          clearBufferTimer();
          setIsBuffering(false);
          setErrorDetail('Video decoder or network error');
          setStatus('error');
          setHudVisible(true);
        });

        // Mode 0 (DEFAULT): Shaka Player 4.8.5 (Live TS sequenceMode — verified flicker-free on Fire TV Vega OS)
        if (startMode === 0 && !unmountedRef.current) {
          try {
            setPlaybackMode(MODE_LABELS[0]);
            await tryShakaLoad(video, channel.url);
            if (!unmountedRef.current) {
              video.play();
              setStatus('playing');
            }
            return;
          } catch (shakaErr) {
            const reason = formatError(shakaErr);
            console.warn('[ESY TV] Shaka failed, falling back to Hls.js:', shakaErr);
            setFallbackNote(`Shaka fallback: ${reason}`);
          }
        }

        // Mode 1: Amazon Vega Hls.js 1.5.11 (transmuxes MPEG-TS -> fMP4)
        if (startMode <= 1 && !unmountedRef.current) {
          setPlaybackMode(MODE_LABELS[1]);
          try {
            startHlsJs(video, channel.url, (fatalData) => {
              // Automatic seamless fallback to Direct URL if Hls.js encounters a fatal error
              if (!unmountedRef.current && surfaceRef.current) {
                setFallbackNote(`Hls.js fallback: ${formatError(fatalData)}`);
                setModeIndex(2);
              }
            });
            return;
          } catch (hlsErr) {
            const reason = formatError(hlsErr);
            console.warn('[ESY TV] Hls.js init failed, falling back to Direct URL:', hlsErr);
            setFallbackNote(`Hls.js init: ${reason}`);
          }
        }

        // Mode 2: Direct W3C Media URL playback
        if (!unmountedRef.current) {
          setPlaybackMode(MODE_LABELS[2]);
          video.src = channel.url;
          video.load();
          video.play();
          setStatus('playing');
        }
      } catch (err) {
        if (!unmountedRef.current) {
          clearBufferTimer();
          setIsBuffering(false);
          setErrorDetail(formatError(err));
          setStatus('error');
          setHudVisible(true);
        }
      }
    },
    [bumpHud, channel.url, clearBufferTimer, startHlsJs, teardownPlayer, tryShakaLoad],
  );

  useEffect(() => {
    unmountedRef.current = false;
    bumpHud();
    return () => {
      unmountedRef.current = true;
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      clearBufferTimer();
      teardownPlayer();
    };
  }, [bumpHud, clearBufferTimer, teardownPlayer]);

  useEffect(() => {
    if ((retryCount > 0 || modeIndex > 0) && surfaceRef.current) {
      startPlayback(surfaceRef.current, modeIndex);
    }
  }, [retryCount, modeIndex, startPlayback]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  useEffect(() => {
    if (!showStats) return;
    const sample = () => {
      const v: any = videoRef.current;
      if (!v) {
        setQaStats(`${playbackMode} · waiting for player`);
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

  useTVEventHandler((evt: HWEvent) => {
    if (evt.eventKeyAction === 1) return;

    switch (evt.eventType) {
      case 'back':
        onBack();
        break;
      case 'playpause':
      case 'pause':
        togglePlayPause();
        break;
      case 'channel_up':
      case 'skip_forward':
        bumpHud();
        onZap(1);
        break;
      case 'channel_down':
      case 'skip_backward':
        bumpHud();
        onZap(-1);
        break;
      case 'up':
      case 'down':
      case 'left':
      case 'right':
      case 'select':
      case 'menu':
      case 'info':
        bumpHud();
        break;
      default:
        break;
    }
  });

  const handleSurfaceCreated = useCallback(
    (handle: string) => {
      startPlayback(handle, 0);
    },
    [startPlayback],
  );

  const handleSurfaceDestroyed = useCallback((handle: string) => {
    try {
      videoRef.current?.clearSurfaceHandle?.(handle);
    } catch {
      // ignore
    }
  }, []);

  const showOverlay =
    hudVisible || status === 'loading' || status === 'paused' || status === 'error';

  return (
    <View style={styles.screen}>
      <VideoSurface
        onCreated={handleSurfaceCreated}
        onDestroyed={handleSurfaceDestroyed}
      />

      {status === 'loading' && (
        <View style={styles.centerBadge} pointerEvents="none">
          <ActivityIndicator size="large" color={APP.themeColor} />
          <Text style={styles.centerTitle}>Tuning {channel.name}…</Text>
          <Text style={styles.centerSub}>{playbackMode}</Text>
        </View>
      )}

      {status === 'playing' && isBuffering && (
        <View style={styles.bufferingPill} pointerEvents="none">
          <ActivityIndicator size="small" color={APP.themeColor} />
          <Text style={styles.bufferingText}>Buffering…</Text>
        </View>
      )}

      {status === 'error' && (
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Unable to play {channel.name}</Text>
          <Text style={styles.errorSub}>
            {errorDetail ||
              'This stream may be temporarily offline or region-restricted.'}
          </Text>
          <TVFocusGuideView autoFocus style={styles.errorActions}>
            <HudButton
              label="↻ Retry"
              accent
              preferredFocus
              onPress={() => setRetryCount((c) => c + 1)}
            />
            <HudButton label={`Switch Mode (${playbackMode})`} onPress={cycleMode} />
            <HudButton label="Next Channel →" onPress={() => onZap(1)} />
            <HudButton label="← Channels" onPress={onBack} />
          </TVFocusGuideView>
        </View>
      )}

      {showStats && (
        <View style={styles.qaPill} pointerEvents="none">
          <Text style={styles.qaText}>{qaStats || playbackMode}</Text>
        </View>
      )}

      {showOverlay && (
        <View style={styles.topBar} pointerEvents="none">
          <View style={styles.topLeft}>
            <View style={styles.livePill}>
              <View style={styles.liveDot} />
              <Text style={styles.livePillText}>
                {status === 'paused' ? 'PAUSED' : 'LIVE'}
              </Text>
            </View>
            <Text style={styles.channelTitle} numberOfLines={1}>
              {channel.name}
            </Text>
            <Text style={styles.channelMeta}>
              {channel.group}
              {channel.language ? ` · ${channel.language}` : ''} · Ch{' '}
              {channelIndex + 1}/{totalChannels} · {playbackMode}
            </Text>
            {!!fallbackNote && (
              <Text style={styles.fallbackText} numberOfLines={1}>
                ⚠ {fallbackNote}
              </Text>
            )}
          </View>
        </View>
      )}

      {showOverlay && status !== 'error' && (
        <View style={styles.bottomBar}>
          <TVFocusGuideView autoFocus style={styles.controlsRow}>
            <HudButton label="← Channels" onPress={onBack} />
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
            Back: Channel List · Play/Pause: Toggle · CH+/− or Rew/FF: Zap · OK: Show Controls
          </Text>
        </View>
      )}
    </View>
  );
}

function HudButton({
  label,
  onPress,
  accent,
  preferredFocus,
}: {
  label: string;
  onPress: () => void;
  accent?: boolean;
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
        accent && styles.hudBtnAccent,
        focused && styles.hudBtnFocused,
      ]}>
      <Text
        style={[
          styles.hudBtnText,
          accent && !focused && styles.hudBtnTextAccent,
          focused && styles.hudBtnTextFocused,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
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
  centerBadge: {
    position: 'absolute',
    top: '36%',
    alignSelf: 'center',
    zIndex: 2,
    backgroundColor: 'rgba(13, 15, 20, 0.88)',
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 20,
    paddingVertical: 28,
    paddingHorizontal: 44,
    alignItems: 'center',
    gap: 10,
  },
  centerTitle: {
    color: APP.text,
    fontSize: 28,
    fontWeight: '700',
  },
  centerSub: {
    color: APP.textMuted,
    fontSize: 18,
  },
  bufferingPill: {
    position: 'absolute',
    top: 36,
    right: 56,
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(13, 15, 20, 0.82)',
    borderWidth: 1,
    borderColor: APP.borderSubtle,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 18,
  },
  bufferingText: {
    color: APP.text,
    fontSize: 16,
    fontWeight: '600',
  },
  errorCard: {
    position: 'absolute',
    top: '28%',
    alignSelf: 'center',
    zIndex: 3,
    maxWidth: 900,
    backgroundColor: 'rgba(18, 22, 32, 0.96)',
    borderWidth: 2,
    borderColor: APP.borderSubtle,
    borderRadius: 22,
    padding: 36,
    alignItems: 'center',
    gap: 14,
  },
  errorTitle: {
    color: APP.text,
    fontSize: 32,
    fontWeight: '800',
    textAlign: 'center',
  },
  errorSub: {
    color: APP.textMuted,
    fontSize: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
    marginTop: 8,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingTop: 36,
    paddingBottom: 28,
    paddingHorizontal: 56,
    backgroundColor: 'rgba(13, 15, 20, 0.78)',
  },
  topLeft: {
    gap: 6,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: APP.liveRed,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 4,
    gap: 8,
    marginBottom: 4,
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: APP.liveRed,
  },
  livePillText: {
    color: '#FCA5A5',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 1,
  },
  channelTitle: {
    color: APP.text,
    fontSize: 40,
    fontWeight: '800',
  },
  channelMeta: {
    color: APP.textMuted,
    fontSize: 20,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingTop: 22,
    paddingBottom: 32,
    paddingHorizontal: 56,
    backgroundColor: 'rgba(13, 15, 20, 0.86)',
    gap: 14,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  hudBtn: {
    borderWidth: 3,
    borderColor: APP.borderSubtle,
    borderRadius: 14,
    backgroundColor: APP.surface,
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  hudBtnAccent: {
    borderColor: APP.themeColor,
    backgroundColor: 'rgba(245, 183, 49, 0.16)',
  },
  hudBtnFocused: {
    borderColor: APP.themeColor,
    backgroundColor: APP.themeColor,
    transform: [{ scale: 1.07 }],
  },
  hudBtnText: {
    color: APP.text,
    fontSize: 20,
    fontWeight: '700',
  },
  hudBtnTextAccent: {
    color: APP.themeColor,
  },
  hudBtnTextFocused: {
    color: '#0D0F14',
    fontWeight: '800',
  },
  remoteHint: {
    color: APP.textMuted,
    fontSize: 16,
  },
  qaPill: {
    position: 'absolute',
    top: 24,
    right: 40,
    zIndex: 4,
    backgroundColor: 'rgba(13, 15, 20, 0.86)',
    borderWidth: 1,
    borderColor: APP.themeColor,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  qaText: {
    color: '#FDE68A',
    fontSize: 15,
    fontWeight: '600',
  },
  fallbackText: {
    color: '#FBBF24',
    fontSize: 16,
    fontWeight: '600',
    marginTop: 2,
  },
});
