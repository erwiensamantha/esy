// src/Player.tsx — fullscreen HLS playback on Vega OS.
// Official approach (Amazon Vega docs, "Selecting the Playback Mode"):
// HLS live streams are adaptive content -> MSE mode: VideoPlayer +
// KeplerVideoSurfaceView from @amazon-devices/react-native-w3cmedia,
// with Shaka Player handling the HLS manifest. Follow Amazon's
// "Play adaptive content (HLS/DASH) with Shaka Player" guide once to
// add the Vega Shaka build under src/w3cmedia/shakaplayer (see README);
// this component loads it from there and reports a friendly error if
// it is missing or the stream cannot play (e.g. region-limited).
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeplerVideoSurfaceView, VideoPlayer } from '@amazon-devices/react-native-w3cmedia';
import { APP } from './config';
import type { Channel } from './m3u';

type Props = {
  channel: Channel; isFavorite: boolean;
  onBack: () => void; onZap: (dir: 1 | -1) => void; onToggleFavorite: () => void;
};

export default function Player({ channel, isFavorite, onBack, onZap, onToggleFavorite }: Props) {
  const videoRef = useRef<VideoPlayer | null>(null);
  const shakaRef = useRef<{ load: (u: string) => Promise<void>; unload: () => Promise<void>; configure: (k: string, v: unknown) => void } | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [showInfo, setShowInfo] = useState(true);

  const start = async (surfaceHandle: unknown) => {
    setStatus('loading');
    try {
      const video = new VideoPlayer();
      videoRef.current = video;
      await video.initialize();
      // @ts-expect-error surface handle type comes from the Vega SDK
      video.setSurfaceHandle(surfaceHandle);
      video.autoplay = true;
      // Vega Shaka build, added per Amazon's Shaka guide (see README).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const shaka = require('./w3cmedia/shakaplayer').default;
      shaka.polyfill?.installAll?.();
      const player = new shaka.Player(video);
      shakaRef.current = player;
      player.configure('manifest.hls.sequenceMode', true); // live MPEG-TS HLS
      player.addEventListener('error', () => setStatus('error'));
      await player.load(channel.url);
      await video.play();
      setStatus('playing');
    } catch {
      setStatus('error');
    }
  };

  useEffect(() => () => {
    shakaRef.current?.unload().catch(() => undefined);
    videoRef.current?.deinitialize?.();
  }, []);

  return (
    <View style={styles.screen}>
      <KeplerVideoSurfaceView
        style={styles.video}
        onSurfaceViewCreated={start}
        onSurfaceViewDestroyed={() => { shakaRef.current?.unload().catch(() => undefined); }}
      />
      {status !== 'playing' && (
        <View style={styles.center}>
          <Text style={styles.big}>{status === 'loading' ? 'Loading ' + channel.name + '…' : 'This channel could not play'}</Text>
          {status === 'error' && (
            <Text style={styles.dim}>It may be region-limited by the broadcaster, or temporarily unavailable.</Text>
          )}
        </View>
      )}
      {showInfo && (
        <View style={styles.overlay}>
          <Text style={styles.title}>{channel.name}</Text>
          <Text style={styles.dim}>{channel.group}{channel.language ? ' · ' + channel.language : ''} · LIVE</Text>
        </View>
      )}
      <View style={styles.controls}>
        <Pressable onPress={onBack} style={styles.btn}><Text style={styles.btnText}>← Channels</Text></Pressable>
        <Pressable onPress={() => onZap(-1)} style={styles.btn}><Text style={styles.btnText}>CH −</Text></Pressable>
        <Pressable onPress={() => onZap(1)} style={styles.btn}><Text style={styles.btnText}>CH +</Text></Pressable>
        <Pressable onPress={() => setShowInfo((v) => !v)} style={styles.btn}><Text style={styles.btnText}>Info</Text></Pressable>
        <Pressable onPress={onToggleFavorite} style={styles.btn}>
          <Text style={styles.btnText}>{isFavorite ? '★ Favorite' : '☆ Favorite'}</Text>
        </Pressable>
        {status === 'error' && (
          <Pressable onPress={() => onZap(1)} style={[styles.btn, { borderColor: APP.themeColor }]}>
            <Text style={styles.btnText}>Next channel →</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  video: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  center: { position: 'absolute', top: '38%', left: 64, right: 64, alignItems: 'center' },
  big: { color: APP.text, fontSize: 34, fontWeight: '700', textAlign: 'center' },
  dim: { color: '#cfc0a0', fontSize: 20, marginTop: 8 },
  overlay: { position: 'absolute', top: 40, left: 56 },
  title: { color: APP.text, fontSize: 40, fontWeight: '800' },
  controls: { position: 'absolute', bottom: 40, left: 56, right: 56, flexDirection: 'row', gap: 14 },
  btn: { borderWidth: 3, borderColor: 'transparent', borderRadius: 14, backgroundColor: 'rgba(23,18,8,0.85)', paddingVertical: 12, paddingHorizontal: 20 },
  btnText: { color: APP.text, fontSize: 20, fontWeight: '600' },
});
