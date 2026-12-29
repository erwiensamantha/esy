// src/m3u.ts — extended M3U playlist parser (no dependencies).
export type Channel = {
  id: string; name: string; url: string;
  logo?: string; group: string; language?: string;
};
export type Playlist = { channels: Channel[]; epgUrl?: string };

const attr = (line: string, key: string): string | undefined => {
  const m = line.match(new RegExp(key + '="([^"]*)"'));
  return m?.[1]?.trim() || undefined;
};

export function parseM3u(text: string): Playlist {
  const channels: Channel[] = [];
  const seen = new Set<string>();
  let epgUrl: string | undefined;
  let pending: Omit<Channel, 'url'> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) { epgUrl = attr(line, 'x-tvg-url') ?? attr(line, 'url-tvg'); continue; }
    if (line.startsWith('#EXTINF')) {
      const comma = line.lastIndexOf(',');
      const name = (comma >= 0 ? line.slice(comma + 1) : '').trim() || attr(line, 'tvg-name') || 'Unnamed channel';
      pending = {
        id: attr(line, 'tvg-id') || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name,
        logo: attr(line, 'tvg-logo'),
        group: attr(line, 'group-title') || 'General',
        language: attr(line, 'tvg-language'),
      };
      continue;
    }
    if (line.startsWith('#')) continue; // #EXTGRP, #EXTVLCOPT, comments…
    if (!pending) continue; // stream URL with no #EXTINF — skip gracefully
    if (!/^https?:\/\//i.test(line)) { pending = null; continue; }
    const key = pending.id + '|' + line;
    if (!seen.has(key)) { seen.add(key); channels.push({ ...pending, url: line }); }
    pending = null;
  }
  return { channels, epgUrl };
}

export async function fetchPlaylist(url: string): Promise<Playlist> {
  const res = await fetch(url, { headers: { Accept: 'application/x-mpegurl, text/plain' } });
  if (!res.ok) throw new Error('Playlist request failed (' + res.status + ')');
  const playlist = parseM3u(await res.text());
  if (playlist.channels.length === 0) throw new Error('No channels found in that playlist.');
  return playlist;
}
