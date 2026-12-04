import { assessVideo, type YouTubeVideoResource } from '@soundoff/shared';
import { describe, expect, it } from 'vitest';
import { formatReport, type ReportRow } from './s2-report';

const good: YouTubeVideoResource = {
  id: 'aaaaaaaaaaa',
  snippet: { title: 'Good | Song', channelTitle: 'Artist - Topic', liveBroadcastContent: 'none' },
  contentDetails: { duration: 'PT3M5S' },
  status: { embeddable: true, privacyStatus: 'public' },
};
const noEmbed: YouTubeVideoResource = {
  id: 'bbbbbbbbbbb',
  snippet: { title: 'Locked down', channelTitle: 'VEVO' },
  contentDetails: { duration: 'PT4M', regionRestriction: { blocked: ['DE', 'FR'] } },
  status: { embeddable: false, privacyStatus: 'public' },
};

const rows: ReportRow[] = [
  { input: 'a', videoId: good.id, video: good, assessment: assessVideo(good) },
  { input: 'b', videoId: noEmbed.id, video: noEmbed, assessment: assessVideo(noEmbed) },
  { input: 'c', videoId: 'ccccccccccc', video: undefined, assessment: assessVideo(undefined) },
  { input: 'not a link', parseFailure: 'invalid-url' },
];

describe('formatReport', () => {
  const report = formatReport(rows, { generatedAt: '2026-11-27', apiCalls: 1, region: 'US' });

  it('summarises counts, quota, and settings', () => {
    expect(report).toContain('# S2 results (generated 2026-11-27)');
    expect(report).toContain('Lines read: 4; unparseable: 1; videos checked: 3');
    expect(report).toContain('Playable: 1 of 3 (33%); blocked: 2');
    expect(report).toContain('API requests made: 1 (about 1 quota units)');
    expect(report).toContain('region US, max duration not set');
    expect(report).toContain('not-embeddable (1)');
    expect(report).toContain('not-found (1)');
  });

  it('renders one table row per video with a verdict', () => {
    expect(report).toContain(
      '| 1 | aaaaaaaaaaa | Good \\| Song | Artist - Topic | 3:05 | yes | none | OK |',
    );
    expect(report).toContain(
      '| 2 | bbbbbbbbbbb | Locked down | VEVO | 4:00 | NO | block 2 | BLOCKED: not-embeddable |',
    );
    expect(report).toContain('| 3 | ccccccccccc | (not returned) |');
  });

  it('lists unparseable lines with the reason', () => {
    expect(report).toContain('## Lines that could not be read');
    expect(report).toContain('`not a link`: invalid-url');
  });

  it('handles an empty result set', () => {
    const empty = formatReport([], { generatedAt: '2026-11-27', apiCalls: 0 });
    expect(empty).toContain('Playable: 0 of 0 (0%)');
  });
});
