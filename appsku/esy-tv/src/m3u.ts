// src/m3u.ts — extended multi-playlist M3U parser (no dependencies).
import type { PlaylistSource } from './config';

export type Channel = {
  id: string;
  name: string;
  url: string;
  logo?: string;
  group: string;
  language?: string;
  sourceId?: string;
  sourceName?: string;
};

export type Playlist = { channels: Channel[]; epgUrl?: string };

export type MultiPlaylistResult = {
  channels: Channel[];
  countsBySource: Record<string, number>;
  loadedSources: number;
  failedSources: string[];
};

const attr = (line: string, key: string): string | undefined => {
  const m = line.match(new RegExp(key + '="([^"]*)"'));
  return m?.[1]?.trim() || undefined;
};

function normalizeGroup(rawGroup?: string, categoryOverride?: string): string {
  if (categoryOverride && categoryOverride.trim()) {
    return categoryOverride.trim();
  }
  if (!rawGroup) return 'General';
  // iptv-org playlists often have semicolon-separated groups like "News;Public"
  const first = rawGroup.split(';')[0]?.trim();
  return first || 'General';
}

export function parseM3u(
  text: string,
  options?: { sourceId?: string; sourceName?: string; categoryOverride?: string },
): Playlist {
  const channels: Channel[] = [];
  const seen = new Set<string>();
  let epgUrl: string | undefined;
  let pending: Omit<Channel, 'url'> | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      epgUrl = attr(line, 'x-tvg-url') ?? attr(line, 'url-tvg');
      continue;
    }
    if (line.startsWith('#EXTINF')) {
      const comma = line.lastIndexOf(',');
      const name =
        (comma >= 0 ? line.slice(comma + 1) : '').trim() ||
        attr(line, 'tvg-name') ||
        'Unnamed channel';
      const baseId =
        attr(line, 'tvg-id') || name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      pending = {
        id: baseId,
        name,
        logo: attr(line, 'tvg-logo'),
        group: normalizeGroup(attr(line, 'group-title'), options?.categoryOverride),
        language: attr(line, 'tvg-language'),
        sourceId: options?.sourceId,
        sourceName: options?.sourceName,
      };
      continue;
    }
    if (line.startsWith('#')) continue; // #EXTGRP, #EXTVLCOPT, comments…
    if (!pending) continue; // stream URL with no #EXTINF — skip gracefully
    if (!/^https?:\/\//i.test(line)) {
      pending = null;
      continue;
    }
    const key = pending.id + '|' + line;
    if (!seen.has(key)) {
      seen.add(key);
      channels.push({ ...pending, url: line });
    }
    pending = null;
  }
  return { channels, epgUrl };
}

export async function fetchPlaylist(
  url: string,
  options?: { sourceId?: string; sourceName?: string; categoryOverride?: string },
): Promise<Playlist> {
  const res = await fetch(url, {
    headers: { Accept: 'application/x-mpegurl, text/plain' },
  });
  if (!res.ok) throw new Error('Playlist request failed (' + res.status + ')');
  const playlist = parseM3u(await res.text(), options);
  if (playlist.channels.length === 0) {
    throw new Error('No channels found in that playlist.');
  }
  return playlist;
}

export async function fetchAllPlaylists(
  sources: PlaylistSource[],
): Promise<MultiPlaylistResult> {
  const active = sources.filter((s) => s.enabled && s.url.trim());
  const countsBySource: Record<string, number> = {};
  const failedSources: string[] = [];
  const merged: Channel[] = [];
  const seenUrls = new Set<string>();
  let loadedSources = 0;

  const settled = await Promise.allSettled(
    active.map(async (src) => {
      const parsed = await fetchPlaylist(src.url.trim(), {
        sourceId: src.id,
        sourceName: src.name,
        categoryOverride: src.category,
      });
      return { src, channels: parsed.channels };
    }),
  );

  for (let i = 0; i < settled.length; i++) {
    const item = settled[i];
    const src = active[i];
    if (item.status === 'fulfilled') {
      loadedSources += 1;
      let added = 0;
      for (const ch of item.value.channels) {
        if (!seenUrls.has(ch.url)) {
          seenUrls.add(ch.url);
          merged.push(ch);
          added += 1;
        }
      }
      countsBySource[src.id] = added;
    } else {
      countsBySource[src.id] = 0;
      failedSources.push(src.name);
    }
  }

  return { channels: merged, countsBySource, loadedSources, failedSources };
}
