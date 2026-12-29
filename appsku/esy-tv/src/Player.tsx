// src/Player.tsx — Full-screen Fire TV Vega OS HLS player.
// Uses @amazon-devices/react-native-w3cmedia (VideoPlayer + KeplerVideoSurfaceView)
// with Amazon's patched Shaka Player 4.8.5, automatic MPEG-TS sequenceMode retry,
// direct URL fallback, and native Fire TV remote controls (Back, Play/Pause, CH +/-).
import React, { useCallback, useEffect, useRef, useState } from 'react';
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

type PlayerStatus = 'loading' | 'buffering' | 'playing' | 'paused' | 'error';

const HUD_AUTO_HIDE_MS = 5000;

function formatShakaError(err: unknown): string {
  if (!err) return 'Unknown playback error';
  if (typeof err === 'string') return err;
  const e = err as { code?: number; category?: number; message?: string; detail?: { code?: number; message?: string } };
  if (e.detail?.code) return `Stream error (Shaka ${e.detail.code})`;
  if (e.code) return `Stream error (code ${e.code})`;
  if (e.message) return e.message;
  return 'Could not load stream';
}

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

  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [errorDetail, setErrorDetail] = useState<string>('');
  const [playbackMode, setPlaybackMode] = useState<string>('HLS');
  const [hudVisible, setHudVisible] = useState(true);
  const [retryCount, setRetryCount] = useState(0);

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
  }, []);

  const tryShakaLoad = useCallback(
    async (video: VideoPlayer, url: string, sequenceMode: boolean) => {
      ensureVegaMediaPolyfills();
      // CRITICAL for Vega DocumentPolyfill: document.createElement('video') returns global.gmedia.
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
          inaccurateManifestTolerance: 0,
          rebufferingGoal: 0.5,
          bufferingGoal: 8,
          ignoreTextStreamFailures: true,
          retryParameters: {
            maxAttempts: 3,
            baseDelay: 500,
            timeout: 15000,
          },
        },
        manifest: {
          retryParameters: {
            maxAttempts: 3,
            baseDelay: 500,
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
          restrictions: {
            minWidth: 320,
            minHeight: 180,
            maxWidth: 1920,
            maxHeight: 1080,
          },
        },
      });

      player.addEventListener('error', (evt: any) => {
        if (unmountedRef.current) return;
        console.warn('[ESY TV] Shaka error event:', evt);
        setErrorDetail(formatShakaError(evt));
        setStatus('error');
        setHudVisible(true);
      });

      await player.load(url);
    },
    [],
  );

  const startPlayback = useCallback(
    async (surfaceHandle: string, modeIndex = 0) => {
      surfaceRef.current = surfaceHandle;
      if (unmountedRef.current) return;

      setStatus('loading');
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
          if (!unmountedRef.current) setStatus('playing');
        });
        video.addEventListener?.('waiting', () => {
          if (!unmountedRef.current) setStatus('buffering');
        });
        video.addEventListener?.('pause', () => {
          if (!unmountedRef.current) setStatus('paused');
        });
        video.addEventListener?.('error', () => {
          if (!unmountedRef.current) {
            setErrorDetail('Video decoder or network error');
            setStatus('error');
            setHudVisible(true);
          }
        });

        let loaded = false;
        let lastErr: unknown = null;

        // Tier 1 (Recommended by Amazon for live MPEG-TS HLS): Shaka MSE with sequenceMode: true
        if (modeIndex <= 0 && !loaded && !unmountedRef.current) {
          try {
            setPlaybackMode('HLS · Live TS');
            await tryShakaLoad(video, channel.url, true);
            loaded = true;
          } catch (err1) {
            lastErr = err1;
            console.warn('[ESY TV] Shaka sequenceMode=true failed, retrying sequenceMode=false:', err1);
            try {
              await shakaRef.current?.detach?.();
              await shakaRef.current?.destroy?.();
            } catch {
              // ignore
            }
            shakaRef.current = null;
          }
        }

        // Tier 2: Shaka MSE with sequenceMode: false (fMP4 / standard HLS)
        if (modeIndex <= 1 && !loaded && !unmountedRef.current) {
          try {
            setPlaybackMode('HLS · Shaka');
            await tryShakaLoad(video, channel.url, false);
            loaded = true;
          } catch (err2) {
            lastErr = err2;
            console.warn('[ESY TV] Shaka sequenceMode=false failed, trying direct URL mode:', err2);
            try {
              await shakaRef.current?.detach?.();
              await shakaRef.current?.destroy?.();
            } catch {
              // ignore
            }
            shakaRef.current = null;
          }
        }

        // Tier 3: Direct W3C Media URL playback (native GStreamer HLS / MP4)
        if (!loaded && !unmountedRef.current) {
          try {
            setPlaybackMode('Direct URL');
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
          setErrorDetail(formatShakaError(err));
          setStatus('error');
          setHudVisible(true);
        }
      }
    },
    [bumpHud, channel.url, teardownPlayer, tryShakaLoad],
  );

  // Clean up on unmount
  useEffect(() => {
    unmountedRef.current = false;
    bumpHud();
    return () => {
      unmountedRef.current = true;
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      teardownPlayer();
    };
  }, [bumpHud, teardownPlayer]);

  // Retry trigger reuses the existing surface handle
  useEffect(() => {
    if (retryCount > 0 && surfaceRef.current) {
      startPlayback(surfaceRef.current);
    }
  }, [retryCount, startPlayback]);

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

  // Fire TV Remote Event Handler (Play/Pause, CH Up/Down, HUD wake)
  useTVEventHandler((evt: HWEvent) => {
    // Only act on key-down (0) or single-action events (-1 / undefined)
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

  const showOverlay = hudVisible || status !== 'playing';

  return (
    <View style={styles.screen}>
      <KeplerVideoSurfaceView
        style={styles.video}
        onSurfaceViewCreated={(handle: string) => {
          startPlayback(handle);
        }}
        onSurfaceViewDestroyed={(handle: string) => {
          try {
            videoRef.current?.clearSurfaceHandle?.(handle);
          } catch {
            // ignore
          }
        }}
      />

      {/* Center loading / buffering / error state */}
      {(status === 'loading' || status === 'buffering') && (
        <View style={styles.centerBadge} pointerEvents="none">
          <ActivityIndicator size="large" color={APP.themeColor} />
          <Text style={styles.centerTitle}>
            {status === 'loading' ? `Tuning ${channel.name}…` : 'Buffering…'}
          </Text>
          <Text style={styles.centerSub}>{playbackMode}</Text>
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
            <HudButton
              label="Next Channel →"
              onPress={() => onZap(1)}
            />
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
              label="↻ Reload"
              onPress={() => setRetryCount((c) => c + 1)}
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
  errorCard: {
    position: 'absolute',
    top: '30%',
    alignSelf: 'center',
    maxWidth: 820,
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
    gap: 16,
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
