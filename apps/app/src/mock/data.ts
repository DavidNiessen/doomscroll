/**
 * Deterministic sample data for the mock backend. Everything is invented;
 * no real accounts or videos are referenced.
 */
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { FeedSource } from '@/lib/bindings/FeedSource';
import type { ProviderDescriptor } from '@/lib/bindings/ProviderDescriptor';
import type { ProviderId } from '@/lib/bindings/ProviderId';

import clip1 from './media/clip-1.mp4?url';
import clip2 from './media/clip-2.mp4?url';
import clip3 from './media/clip-3.mp4?url';
import clip4 from './media/clip-4.mp4?url';
import poster1 from './media/poster-1.jpg?url';
import poster2 from './media/poster-2.jpg?url';
import poster3 from './media/poster-3.jpg?url';
import poster4 from './media/poster-4.jpg?url';

const CLIPS = [clip1, clip2, clip3, clip4] as const;
const POSTERS = [poster1, poster2, poster3, poster4] as const;

export const PROVIDERS: ProviderDescriptor[] = [
  {
    id: 'tiktok',
    name: 'TikTok',
    origin: 'https://www.tiktok.com',
    sources: [
      { kind: 'forYou', auth: 'optional', experimental: false },
      { kind: 'following', auth: 'required', experimental: true },
      { kind: 'hashtag', auth: 'none', experimental: false },
      { kind: 'creator', auth: 'none', experimental: false },
      { kind: 'search', auth: 'optional', experimental: true },
    ],
    login: {
      url: 'https://www.tiktok.com/login',
      cookieUrl: 'https://www.tiktok.com',
      sessionCookies: ['sessionid'],
    },
    requiresBridge: true,
    media: { allowedHosts: [], sendCookies: false },
  },
  {
    id: 'instagram',
    name: 'Instagram Reels',
    origin: 'https://www.instagram.com',
    sources: [
      { kind: 'forYou', auth: 'required', experimental: false },
      { kind: 'creator', auth: 'required', experimental: false },
      { kind: 'hashtag', auth: 'required', experimental: true },
    ],
    login: {
      url: 'https://www.instagram.com/accounts/login/',
      cookieUrl: 'https://www.instagram.com',
      sessionCookies: ['sessionid', 'ds_user_id'],
    },
    requiresBridge: true,
    media: { allowedHosts: [], sendCookies: false },
  },
  {
    id: 'youtube',
    name: 'YouTube Shorts',
    origin: 'https://www.youtube.com',
    sources: [
      { kind: 'forYou', auth: 'optional', experimental: false },
      { kind: 'creator', auth: 'none', experimental: false },
      { kind: 'hashtag', auth: 'none', experimental: false },
      { kind: 'search', auth: 'none', experimental: false },
    ],
    login: {
      url: 'https://accounts.google.com/ServiceLogin',
      cookieUrl: 'https://www.youtube.com',
      sessionCookies: ['SAPISID'],
    },
    requiresBridge: false,
    media: { allowedHosts: [], sendCookies: false },
  },
];

const CREATORS = [
  ['slowmorning', 'Slow Morning'],
  ['pixelgarden', 'Pixel Garden'],
  ['tinykitchen', 'Tiny Kitchen'],
  ['urbanbirds', 'Urban Birds'],
  ['lofiloops', 'Lofi Loops'],
  ['trailrunner', 'Trail Runner'],
  ['paperplanes', 'Paper Planes'],
  ['nightshift.dev', 'Night Shift Dev'],
] as const;

const CAPTIONS = [
  'Five minutes of calm before the day starts',
  'Rating every snack in the corner shop, part 12',
  'This bug took me three days. Thread in the comments',
  'Tiny pasta for a tiny dinner party',
  'The pigeons have a schedule and I am not on it',
  'Trying the route everyone warned me about',
  'Folded 40 planes, only one flew. Worth it',
  'Desk setup tour, honest version',
] as const;

const TAGS = ['calm', 'food', 'coding', 'birds', 'music', 'running', 'diy', 'setup'] as const;

/** A small deterministic PRNG so the same seed gives the same feed. */
export function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick<T>(list: readonly T[], next: () => number): T {
  return list[Math.floor(next() * list.length) % list.length] as T;
}

/** The `index`-th item of a feed. Items are unique per provider and index. */
export function makeItem(
  provider: ProviderId,
  source: FeedSource,
  index: number,
  sponsoredEvery = 9,
): FeedItem {
  const seed = hash(`${provider}:${JSON.stringify(source)}:${index}`);
  const next = random(seed);
  const [handle, displayName] = pick(CREATORS, next);
  const clip = Math.floor(next() * CLIPS.length);
  const tags: string[] = [pick(TAGS, next), pick(TAGS, next)].filter(
    (t, i, all) => all.indexOf(t) === i,
  );
  if (source.kind === 'hashtag' && !tags.includes(source.tag)) {
    tags.unshift(source.tag);
  }
  const id = `${seed.toString(36)}${index}`;
  const views = Math.floor(next() ** 3 * 4_000_000) + 120;
  const carousel = provider === 'instagram' && index % 5 === 3;
  // YouTube's `#embed` plays through the embed page, as real Shorts do.
  const embedded = provider === 'youtube' && source.kind === 'hashtag' && source.tag === 'embed';
  return {
    key: `${provider}:${id}`,
    provider,
    id,
    permalink: `https://www.${provider}.com/mock/${id}`,
    author: {
      id: handle,
      handle: source.kind === 'creator' ? source.handle : handle,
      displayName,
      avatar: { url: POSTERS[(clip + 1) % POSTERS.length] ?? poster1 },
      verified: next() > 0.8,
    },
    caption: `${pick(CAPTIONS, next)} ${tags.map((t) => `#${t}`).join(' ')}`,
    hashtags: tags,
    ...(next() > 0.5 ? { music: { title: 'Original sound', artist: displayName } } : {}),
    stats: {
      views,
      likes: Math.floor(views * (0.02 + next() * 0.1)),
      comments: Math.floor(views * next() * 0.004),
      shares: Math.floor(views * next() * 0.002),
    },
    createdAt: Date.UTC(2026, 10, 1) + Math.floor(next() * 30 * 86_400_000),
    durationMs: 6000,
    media: embedded
      ? { kind: 'embed', videoId: `${id}${'x'.repeat(11)}`.slice(0, 11) }
      : carousel
        ? {
            kind: 'images',
            images: [0, 1, 2].map((offset) => ({
              url: POSTERS[(clip + offset) % POSTERS.length] ?? poster1,
              width: 270,
              height: 480,
            })),
          }
        : {
            kind: 'video',
            variants: [
              {
                url: CLIPS[clip] ?? clip1,
                width: 540,
                height: 960,
                bitrate: 400_000,
                codec: 'h264',
              },
            ],
          },
    thumbnail: { url: POSTERS[clip] ?? poster1, width: 270, height: 480 },
    aspectRatio: 9 / 16,
    sponsored: index > 0 && index % sponsoredEvery === 0,
  };
}
