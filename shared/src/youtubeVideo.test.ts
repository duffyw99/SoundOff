import { describe, expect, it } from 'vitest';
import { assessVideo, parseIsoDuration, type YouTubeVideoResource } from './index';

function video(overrides: Partial<YouTubeVideoResource> = {}): YouTubeVideoResource {
  return {
    id: 'dQw4w9WgXcQ',
    snippet: { title: 'A song', channelTitle: 'An artist', liveBroadcastContent: 'none' },
    contentDetails: { duration: 'PT3M33S' },
    status: { embeddable: true, privacyStatus: 'public', uploadStatus: 'processed' },
    ...overrides,
  };
}

describe('parseIsoDuration', () => {
  it.each([
    ['PT3M33S', 213],
    ['PT1H2M3S', 3723],
    ['PT45S', 45],
    ['PT10M', 600],
    ['PT2H', 7200],
    ['P1DT1H', 90000],
    ['P0D', 0],
  ])('%s = %i seconds', (iso, seconds) => {
    expect(parseIsoDuration(iso)).toBe(seconds);
  });

  it.each(['', 'abc', 'PT', 'P', 'T3M', 'PT1.5S', 'PT-5S', '3:33', 'pt3m'])('rejects %j', (iso) => {
    expect(parseIsoDuration(iso)).toBeNull();
  });
});

describe('assessVideo', () => {
  it('accepts a normal embeddable public video', () => {
    expect(assessVideo(video())).toEqual({ playable: true, blockers: [], warnings: [] });
  });

  it('treats a missing video as not found', () => {
    expect(assessVideo(undefined)).toEqual({
      playable: false,
      blockers: ['not-found'],
      warnings: [],
    });
  });

  it('blocks videos whose owner disallows embedding', () => {
    const result = assessVideo(video({ status: { embeddable: false, privacyStatus: 'public' } }));
    expect(result.playable).toBe(false);
    expect(result.blockers).toEqual(['not-embeddable']);
  });

  it('blocks when the embeddable flag is missing, since playability cannot be confirmed', () => {
    const result = assessVideo(video({ status: { privacyStatus: 'public' } }));
    expect(result.blockers).toContain('not-embeddable');
  });

  it('blocks private videos', () => {
    const result = assessVideo(video({ status: { embeddable: true, privacyStatus: 'private' } }));
    expect(result.blockers).toContain('private');
  });

  it('warns about unlisted videos but allows them', () => {
    const result = assessVideo(video({ status: { embeddable: true, privacyStatus: 'unlisted' } }));
    expect(result).toEqual({ playable: true, blockers: [], warnings: ['unlisted'] });
  });

  it.each(['live', 'upcoming'])('blocks %s broadcasts', (state) => {
    const result = assessVideo(video({ snippet: { title: 'x', liveBroadcastContent: state } }));
    expect(result.blockers).toEqual(['live-or-upcoming']);
  });

  it('applies the maximum duration (FR-5.9)', () => {
    expect(assessVideo(video(), { maxDurationSeconds: 600 }).playable).toBe(true);
    expect(assessVideo(video(), { maxDurationSeconds: 213 }).playable).toBe(true);
    expect(assessVideo(video(), { maxDurationSeconds: 212 }).blockers).toEqual(['too-long']);
  });

  it('warns when the duration is missing or unparseable', () => {
    const noDuration = assessVideo(video({ contentDetails: {} }));
    expect(noDuration.warnings).toContain('duration-unknown');
    expect(noDuration.playable).toBe(true);
  });

  describe('regional restrictions', () => {
    const allowedOnly = video({
      contentDetails: { duration: 'PT3M', regionRestriction: { allowed: ['US', 'CA'] } },
    });
    const blockedIn = video({
      contentDetails: { duration: 'PT3M', regionRestriction: { blocked: ['DE'] } },
    });

    it('only warns when no region is given', () => {
      expect(assessVideo(allowedOnly)).toEqual({
        playable: true,
        blockers: [],
        warnings: ['region-restricted'],
      });
    });

    it('blocks a region that is not in the allowed list', () => {
      expect(assessVideo(allowedOnly, { region: 'GB' }).blockers).toEqual(['region-blocked']);
      expect(assessVideo(allowedOnly, { region: 'us' }).playable).toBe(true);
    });

    it('blocks a region that is in the blocked list', () => {
      expect(assessVideo(blockedIn, { region: 'DE' }).blockers).toEqual(['region-blocked']);
      expect(assessVideo(blockedIn, { region: 'US' }).playable).toBe(true);
    });
  });

  it('warns about age-restricted videos without blocking them', () => {
    const result = assessVideo(
      video({
        contentDetails: { duration: 'PT3M', contentRating: { ytRating: 'ytAgeRestricted' } },
      }),
    );
    expect(result).toEqual({ playable: true, blockers: [], warnings: ['age-restricted'] });
  });

  it('collects several blockers at once', () => {
    const result = assessVideo(
      video({
        status: { embeddable: false, privacyStatus: 'public' },
        contentDetails: { duration: 'PT2H' },
      }),
      { maxDurationSeconds: 600 },
    );
    expect(result.blockers).toEqual(['not-embeddable', 'too-long']);
  });
});
