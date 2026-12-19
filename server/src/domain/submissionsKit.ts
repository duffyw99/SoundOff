import type { YouTubeVideoResource } from '@soundoff/shared';
import type { Db } from '../db/db';
import { createFakeProvider } from '../music/fake';
import { createLeague } from './leagues';
import { launchLeague } from './rounds';
import { bootstrapOwner } from './setup';
import { DAY, approvedMember, makeHarness } from './testkit';

/** Shared set-up for the submission tests: a launched league whose first round is open. */

export const STARTS_AT = '2026-12-11T12:00:00.000Z';
export const START_MS = Date.parse(STARTS_AT);

/** A made-up video. Its ID must be 11 characters, as real ones are. */
export const vid = (
  id: string,
  title: string,
  channelTitle = 'Some Band',
  extra: Partial<YouTubeVideoResource> = {},
): YouTubeVideoResource => ({
  id,
  snippet: { title, channelTitle, liveBroadcastContent: 'none' },
  contentDetails: { duration: 'PT3M', ...extra.contentDetails },
  status: { embeddable: true, privacyStatus: 'public', ...extra.status },
});

export const link = (id: string) => `https://youtu.be/${id}`;

export const CATALOGUE = [
  vid('aaaaaaaaaa1', 'Alpha Song', 'Alpha Band - Topic'),
  vid('bbbbbbbbbb2', 'Bravo Song', 'Bravo Band'),
  vid('cccccccccc3', 'Charlie Song', 'Charlie Band'),
  vid('dddddddddd4', 'Alpha Song (Official Video)', 'Delta Band'),
  vid('eeeeeeeeee5', 'Echo Song', 'The Alpha Band'),
  vid('ffffffffff6', 'Foxtrot Song', 'Foxtrot Band', { status: { privacyStatus: 'unlisted' } }),
  vid('gggggggggg7', 'Golf Song', 'Golf Band', { contentDetails: { duration: 'PT11M' } }),
  vid('hhhhhhhhhh8', 'Hotel Song', 'Hotel Band', {
    contentDetails: { duration: 'PT3M', regionRestriction: { blocked: ['DE'] } },
  }),
  vid('iiiiiiiiii9', 'India Song', 'India Band', { status: { embeddable: false } }),
];

export async function launchedLeague(
  settings: Record<string, unknown> = {},
  options: { db?: Db; open?: boolean } = {},
) {
  const h = makeHarness(new Date('2026-12-10T12:00:00.000Z'), options.db);
  h.ctx.music = createFakeProvider(CATALOGUE);
  const owner = await bootstrapOwner(h.ctx, 'Olivia');
  const ownerUser = { id: owner.userId, displayName: 'Olivia' };
  const league = await createLeague(h.ctx, ownerUser, { name: 'Friday Picks', settings });
  const inviteToken = league.inviteToken as string;
  const sam = await approvedMember(h, league, inviteToken, ownerUser.id, 'Sam');
  const pat = await approvedMember(h, league, inviteToken, ownerUser.id, 'Pat');
  await launchLeague(h.ctx, ownerUser.id, league.id, STARTS_AT);
  // Round 1 opens at STARTS_AT; move one hour in.
  if (options.open !== false) h.advance(START_MS + 60 * 60 * 1000 - h.nowMs);
  return { h, owner: ownerUser, league, sam, pat };
}
export type SubmissionWorld = Awaited<ReturnType<typeof launchedLeague>>;

export const clockTo = (w: SubmissionWorld, offsetDays: number) =>
  w.h.advance(START_MS + offsetDays * DAY - w.h.nowMs);
