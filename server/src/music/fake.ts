import type { YouTubeVideoResource } from '@soundoff/shared';
import { createProvider, type MusicProvider } from './provider';

/**
 * A provider that needs no network and no API key, for tests and for local development. It knows a
 * small catalogue of made-up videos, one for each situation the real service can produce. Any
 * other video ID is "not found".
 */
const video = (
  id: string,
  title: string,
  channelTitle: string,
  extra: Partial<YouTubeVideoResource> = {},
): YouTubeVideoResource => ({
  id,
  snippet: { title, channelTitle, liveBroadcastContent: 'none', ...extra.snippet },
  contentDetails: { duration: 'PT3M30S', ...extra.contentDetails },
  status: { embeddable: true, privacyStatus: 'public', ...extra.status },
});

export const FAKE_VIDEOS = {
  /** Plays fine. */
  good: video('fakeGood001', 'Fake Song One', 'Fake Artist - Topic'),
  good2: video('fakeGood002', 'Fake Song Two', 'AnotherFakeArtistVEVO'),
  /** The owner does not allow embedding. */
  notEmbeddable: video('fakeNoEmb01', 'Fake No Embed', 'Fake Artist', {
    status: { embeddable: false },
  }),
  /** Ten minutes and one second. */
  long: video('fakeLong001', 'Fake Long Song', 'Fake Artist', {
    contentDetails: { duration: 'PT10M1S' },
  }),
  /** Plays only in the US. */
  usOnly: video('fakeUsOnly1', 'Fake US Only', 'Fake Artist', {
    contentDetails: { duration: 'PT3M', regionRestriction: { allowed: ['US'] } },
  }),
  /** Blocked in Germany. */
  blockedDe: video('fakeBlkDe01', 'Fake Blocked In DE', 'Fake Artist', {
    contentDetails: { duration: 'PT3M', regionRestriction: { blocked: ['DE'] } },
  }),
  private: video('fakePrivat1', 'Fake Private', 'Fake Artist', {
    status: { embeddable: true, privacyStatus: 'private' },
  }),
  live: video('fakeLive001', 'Fake Live Stream', 'Fake Artist', {
    snippet: { liveBroadcastContent: 'live' },
  }),
  unlisted: video('fakeUnlist1', 'Fake Unlisted', 'Fake Artist', {
    status: { embeddable: true, privacyStatus: 'unlisted' },
  }),
  noDuration: {
    id: 'fakeNoDur01',
    snippet: { title: 'Fake No Duration', channelTitle: 'Fake Artist' },
    status: { embeddable: true, privacyStatus: 'public' },
  } satisfies YouTubeVideoResource,
} as const;

export function createFakeProvider(
  catalogue: readonly YouTubeVideoResource[] = Object.values(FAKE_VIDEOS),
): MusicProvider {
  const byId = new Map(catalogue.map((v) => [v.id, v]));
  return createProvider('fake', async (id) => byId.get(id));
}
