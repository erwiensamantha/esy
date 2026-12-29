// src/Player.tsx — Smooth full-screen Fire TV Vega OS HLS player.
// Key anti-flicker & quality optimizations:
// 1. Memoized KeplerVideoSurfaceView so HUD/status updates never re-render the video plane.
// 2. Debounced buffering indicator (1.5s) that never flashes the HUD overlay on brief waiting events.
// 3. Deep live HLS buffer (bufferingGoal: 24s, rebufferingGoal: 2.5s, presentationDelay: 12s)
//    + gap-jumping & high-bandwidth ABR defaults (5 Mbps, 12s switchInterval) for crisp, steady HD.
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

const MODE_LABELS = ['HLS · Live TS', 'HLS · Standard', 'Direct URL'] as const;

function formatShakaError(err: unknown): string {
  if (!err) return 'Unknown playback error';
  if (typeof err === 'string') return err;
  const e = err as {
    code?: number;
    message?: string;
    detail?: { code?: number; message?: string };
  };
  if (e.detail?.code) return `Stream error (Shaka ${e.detail.code})`;
  if (e.code) return `Stream error (code ${e.code})`;
  if (e.message) return e.message;
  return 'Could not load stream';
}

// Memoized video surface so React UI/HUD re-renders never touch the native video surface layer.
const VideoSurface = memo(function VideoSurface({
  onCreated,
  onDestroyed,
}: {
  onCreated: (handle: string) => void;
  onDestroyed: (handle: string) => void;
}) {
  return (
    <KeplerVideoSurfaceView
      style={styles.video}
      onSurfaceViewCreated={onCreated}
      onSurfaceViewDestroyed={onDestroyed}
    />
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
  const shakaRef = useRef<any>(null);
  const surfaceRef = useRef<string | null>(null);
  const unmountedRef = useRef(false);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [isBuffering, setIsBuffering] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string>('');
  const [modeIndex, setModeIndex] = useState<number>(0);
  const [playbackMode, setPlaybackMode] = useState<string>(MODE_LABELS[0]);
  const [hudVisible, setHudVisible] = useState(true);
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
    const shakaPlayer = shakaRef.current;
    shakaRef.current = null;
    if (shakaPlayer) {
      try {
        await shakaPlayer.detach?.();
      } catch {
        // ignore cleanup error
      }
      try {
        await shakaPlayer.destroy?.();
      } catch {
        // ignore cleanup error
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

  const tryShakaLoad = useCallback(
    async (video: VideoPlayer, url: string, sequenceMode: boolean) => {
      ensureVegaMediaPolyfills();
      // Required by Vega DocumentPolyfill: document.createElement('video') returns globalThis.gmedia.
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
          // Deep, steady live buffer to eliminate starve/flicker on 4s MPEG-TS HLS segments
          bufferingGoal: 24,
          rebufferingGoal: 2.5,
          bufferBehind: 15,
          inaccurateManifestTolerance: 2,
          safeSeekOffset: 2,
          // Smoothly bridge tiny 1-2 frame MPEG-TS timestamp gaps without stalling
          jumpLargeGaps: true,
          smallGapLimit: 0.5,
          stallEnabled: true,
          stallThreshold: 1.5,
          stallSkip: 0.25,
          ignoreTextStreamFailures: true,
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 600,
            backoffFactor: 1.5,
            timeout: 15000,
          },
        },
        manifest: {
          defaultPresentationDelay: 12,
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 600,
            backoffFactor: 1.5,
            timeout: 15000,
          },
          dash: {
            disableXlinkProcessing: true,
          },
          hls: {
            sequenceMode,
            ignoreManifestProgramDateTime: true,
            ignoreTextStreamFailures: true,
          },
        },
        abr: {
          enabled: true,
          // Start immediately at crisp HD instead of 240p and avoid frequent bitrate-switch flashes
          defaultBandwidthEstimate: 5_000_000,
          switchInterval: 12,
          bandwidthUpgradeTarget: 0.75,
          bandwidthDowngradeTarget: 0.85,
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
        console.warn('[ESY TV] Shaka error event:', evt);
        clearBufferTimer();
        setIsBuffering(false);
        setErrorDetail(formatShakaError(evt));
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
          // Debounce brief waiting blips so the UI never flickers on top of the video surface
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

        let loaded = false;
        let lastErr: unknown = null;

        // Tier 0: Shaka MSE with sequenceMode: true (best for live MPEG-TS .m3u8)
        if (startMode === 0 && !loaded && !unmountedRef.current) {
          try {
            setPlaybackMode(MODE_LABELS[0]);
            await tryShakaLoad(video, channel.url, true);
            loaded = true;
          } catch (err1) {
            lastErr = err1;
            try {
              await shakaRef.current?.detach?.();
              await shakaRef.current?.destroy?.();
            } catch {
              // ignore
            }
            shakaRef.current = null;
          }
        }

        // Tier 1: Shaka MSE with sequenceMode: false (standard / fMP4 HLS)
        if (startMode <= 1 && !loaded && !unmountedRef.current) {
          try {
            setPlaybackMode(MODE_LABELS[1]);
            await tryShakaLoad(video, channel.url, false);
            loaded = true;
          } catch (err2) {
            lastErr = err2;
            try {
              await shakaRef.current?.detach?.();
              await shakaRef.current?.destroy?.();
            } catch {
              // ignore
            }
            shakaRef.current = null;
          }
        }

        // Tier 2: Direct W3C Media URL playback (native GStreamer HLS / MP4)
        if (!loaded && !unmountedRef.current) {
          try {
            setPlaybackMode(MODE_LABELS[2]);
            video.src = channel.url;
            video.load();
            loaded = true;
          } catch (err3) {
            lastErr = err3;
          }
        }

        if (!loaded) {
          throw lastErr || new Error('All playback modes failed');
        }

        if (!unmountedRef.current) {
          video.play();
          setStatus('playing');
        }
      } catch (err) {
        if (!unmountedRef.current) {
          console.error('[ESY TV] Playback failed:', err);
          clearBufferTimer();
          setIsBuffering(false);
          setErrorDetail(formatShakaError(err));
          setStatus('error');
          setHudVisible(true);
        }
      }
    },
    [bumpHud, channel.url, clearBufferTimer, teardownPlayer, tryShakaLoad],
  );

  // Clean up on unmount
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

  // Retry or Mode switch reuses the existing surface handle
  useEffect(() => {
    if ((retryCount > 0 || modeIndex > 0) && surfaceRef.current) {
      startPlayback(surfaceRef.current, modeIndex);
    }
  }, [retryCount, modeIndex, startPlayback]);

  // Fire TV Hardware Back Button -> return to channel list cleanly
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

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

  // Fire TV Remote Event Handler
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

  // Only show the HUD when user explicitly woke it, or on initial load / pause / error (NEVER on brief buffering!)
  const showOverlay = hudVisible || status === 'loading' || status === 'paused' || status === 'error';

  return (
    <View style={styles.screen}>
      <VideoSurface
        onCreated={handleSurfaceCreated}
        onDestroyed={handleSurfaceDestroyed}
      />

      {/* Initial tuning indicator */}
      {status === 'loading' && (
        <View style={styles.centerBadge} pointerEvents="none">
          <ActivityIndicator size="large" color={APP.themeColor} />
          <Text style={styles.centerTitle}>Tuning {channel.name}…</Text>
          <Text style={styles.centerSub}>{playbackMode}</Text>
        </View>
      )}

      {/* Subtle top-right buffering pill (only after 1.5s stall, never flashes full HUD) */}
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
            {errorDetail || 'This stream may be temporarily offline or region-restricted.'}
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

      {/* Top channel banner */}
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
          </View>
        </View>
      )}

      {/* Bottom Fire TV Remote Controls HUD */}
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
            <HudButton
              label={`Mode: ${playbackMode}`}
              onPress={cycleMode}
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
    backgroundColor: '#000000',
  },
  video: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  centerBadge: {
    position: 'absolute',
    top: '36%',
    alignSelf: 'center',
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
});
