import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { makeHarness } from './testkit';

/**
 * These tests are the safety net for rule 1 (anonymity). They fail when somebody adds code that
 * could send submission data around the central filter (`visibility.ts`), so that the person has
 * to stop, route it through the filter, and add it to the anonymity matrix.
 */

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const isTest = (path: string) =>
  /\.test\.ts$/.test(path) ||
  /Contract\.ts$/.test(path) ||
  /Kit\.ts$/.test(path) ||
  /testkit\.ts$/.test(path);

const rel = (path: string) => relative(SRC, path).replaceAll('\\', '/');

describe('who may touch stored submissions', () => {
  // Files allowed to name the stored shapes or the paths of the documents that hold them. To add
  // one, route reads through `visibleSongs` and extend the anonymity matrix first.
  const ALLOWED = new Set([
    'domain/docs.ts',
    'domain/paths.ts',
    'domain/submissions.ts',
    'domain/visibility.ts',
  ]);
  const PATTERN = /paths\.entr(y|ies)\b|\bEntryDoc\b|\bSubmissionDoc\b/;

  it('only the submissions code and the filter use the stored submission documents', () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => !isTest(f))
      .filter((f) => PATTERN.test(readFileSync(f, 'utf8')))
      .map(rel)
      .filter((f) => !ALLOWED.has(f));
    expect(offenders).toEqual([]);
  });

  it('reads the whole set of a round’s songs in exactly one place, which applies the filter', () => {
    const text = readFileSync(join(SRC, 'domain/submissions.ts'), 'utf8');
    // The one other listing is deleteRoundSongs, which only deletes (a league being removed).
    const removal = text.slice(text.indexOf('export async function deleteRoundSongs'));
    expect(removal.match(/paths\.entries\(/g)).toHaveLength(1);
    expect(removal).not.toMatch(/return|visibleSongs|SongView/);
    const reading = text.replace(removal, '');
    // One function lists the entries. It has exactly four callers: the filtered song list; the
    // ballot's list of IDs, which says nothing about a song except its ID and whether it is the
    // caller's; a count of songs per person, which only the settling code may use; and the list
    // of songs for scoring, which refuses before the reveal and only the results code may use.
    expect(reading.match(/paths\.entries\(/g)).toHaveLength(1);
    expect(reading.match(/await readEntries\(ctx/g)).toHaveLength(4);

    const listing = reading.slice(reading.indexOf('export async function listRoundSongs'));
    const listingBody = listing.slice(0, listing.indexOf('\n}\n'));
    expect(listingBody.indexOf('readEntries(')).toBeGreaterThan(-1);
    expect(listingBody.indexOf('visibleSongs(')).toBeGreaterThan(
      listingBody.indexOf('readEntries('),
    );

    const ids = reading.slice(reading.indexOf('export async function ballotSongs'));
    const idsBody = ids.slice(0, ids.indexOf('\n}\n'));
    expect(idsBody).toContain('({ id: s.id, mine: s.userId === userId })');
    expect(idsBody).not.toMatch(/title|artist|trackId|comment|\.url/);

    const counts = reading.slice(reading.indexOf('export async function submitterCounts'));
    const countsBody = counts.slice(0, counts.indexOf('\n}\n'));
    expect(countsBody).not.toMatch(/title|artist|trackId|comment|\.url/);
    const users = sourceFiles(SRC)
      .filter((f) => !isTest(f))
      .filter((f) => /\bsubmitterCounts\b/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(users).toEqual(['domain/settle.ts', 'domain/submissions.ts']);

    const scoring = reading.slice(reading.indexOf('export async function scoringSongs'));
    const scoringBody = scoring.slice(0, scoring.indexOf('\n}\n'));
    expect(scoringBody).toContain("!== 'revealed'");
    expect(scoringBody).toContain('({ id: s.id, userId: s.userId, submittedAt: s.createdAt })');
    expect(scoringBody).not.toMatch(/title|artist|trackId|comment|\.url/);
    const scorers = sourceFiles(SRC)
      .filter((f) => !isTest(f))
      .filter((f) => /\bscoringSongs\b/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(scorers).toEqual(['domain/results.ts', 'domain/submissions.ts']);
  });

  it('only the ballot, settling and results code list a round’s ballots (FR-7.12)', () => {
    const users = sourceFiles(SRC)
      .filter((f) => !isTest(f))
      .filter((f) => /paths\.ballots\(/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(users).toEqual(['domain/ballots.ts', 'domain/results.ts', 'domain/settle.ts']);
    // The results code reads them only after checking the round is revealed.
    const text = readFileSync(join(SRC, 'domain/results.ts'), 'utf8');
    expect(text.indexOf("!== 'revealed'")).toBeGreaterThan(-1);
    expect(text.indexOf("!== 'revealed'")).toBeLessThan(text.indexOf('await finalBallots(ctx'));
  });

  it('the filter file imports nothing that can read the database', () => {
    const text = readFileSync(join(SRC, 'domain/visibility.ts'), 'utf8');
    expect(text).not.toMatch(/from '\.\.?\/(db|api)|ctx\./);
  });

  it('only the submissions code reads another route’s song data from claims or entries', () => {
    const offenders = sourceFiles(SRC)
      .filter((f) => !isTest(f))
      .filter((f) => /paths\.claim\b/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .filter((f) => f !== 'domain/paths.ts' && f !== 'domain/submissions.ts');
    expect(offenders).toEqual([]);
  });
});

describe('routes that carry song data', () => {
  // Every route whose path mentions songs, submissions, playlists, ballots or results. A new one
  // fails this test until it is listed here, which is the prompt to put it in the anonymity matrix
  // (`api/anonymity.api.test.ts`).
  const COVERED = [
    'GET /api/leagues/:leagueId/rounds/:index/ballot',
    'GET /api/leagues/:leagueId/rounds/:index/playlist',
    'GET /api/leagues/:leagueId/rounds/:index/results',
    'POST /api/leagues/:leagueId/rounds/:index/results/recompute',
    'POST /api/leagues/:leagueId/results/recompute',
    'GET /api/leagues/:leagueId/standings',
    'POST /api/leagues/:leagueId/rounds/:index/ballot/submit',
    'PUT /api/leagues/:leagueId/rounds/:index/ballot',
    'GET /api/leagues/:leagueId/rounds/:index/songs',
    'GET /api/leagues/:leagueId/rounds/:index/submissions/mine',
    'PATCH /api/leagues/:leagueId/rounds/:index/submissions/:submissionId',
    'POST /api/leagues/:leagueId/rounds/:index/submissions',
    'POST /api/leagues/:leagueId/rounds/:index/submissions/preview',
    'PUT /api/leagues/:leagueId/rounds/:index/submissions/:submissionId',
  ];

  it('are all listed, so none is added without being checked', async () => {
    const h = makeHarness();
    const app = buildApp({
      api: {
        ctx: h.ctx,
        leagueCreation: 'owner',
        ownerSetupToken: undefined,
        secureCookies: false,
      },
    });
    const found: string[] = [];
    app.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        if (method === 'HEAD' || method === 'OPTIONS') continue;
        if (/song|submission|playlist|ballot|result|track|pick|vote|standing/i.test(route.url)) {
          found.push(`${method} ${route.url}`);
        }
      }
    });
    await app.ready();
    await app.close();
    expect(found.sort()).toEqual([...COVERED].sort());
  });
});
