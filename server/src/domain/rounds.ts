import {
  THEME_PRESETS,
  applyRoundAction,
  MAX_START_AHEAD_MS,
  generateSchedule,
  needsAutomaticTheme,
  normalizeTheme,
  phaseAt,
  pickAutomaticTheme,
  themeEditor,
  type RoundAction,
  type RoundPhase,
  type RoundState,
  type RoundView,
  type RoundsResponse,
  type ThemeRoundFacts,
} from '@soundoff/shared';
import { requireAdmin, requireMember, type Reader } from './access';
import type { Ctx } from './context';
import type { LeagueDoc, MemberDoc, RoundDoc } from './docs';
import { DomainError } from './errors';
import { paths } from './paths';

const isAdminRole = (role: MemberDoc['role']) => role === 'owner' || role === 'admin';

const notLaunched = () => new DomainError('conflict', 'This league has not been launched yet.');

/** `1`, `2`, ... as a round number, or "not found" for anything else. */
export function parseIndex(value: unknown): number {
  const text = typeof value === 'string' ? value : '';
  if (!/^[1-9][0-9]{0,2}$/.test(text)) throw new DomainError('not-found', 'Round not found.');
  return Number(text);
}

interface Loaded {
  league: LeagueDoc;
  rounds: RoundDoc[];
}

/** Reads the league and all its rounds. Must be called before any write in the transaction. */
async function load(reader: Reader, leagueId: string): Promise<Loaded> {
  const league = await reader.get<LeagueDoc>(paths.league(leagueId));
  if (!league) throw new DomainError('not-found', 'League not found.');
  if (!league.launch) return { league, rounds: [] };
  const count = league.launch.roundCount;
  const docs = await Promise.all(
    Array.from({ length: count }, (_, i) => reader.get<RoundDoc>(paths.round(leagueId, i + 1))),
  );
  const rounds = docs.filter((d): d is RoundDoc => d !== undefined);
  if (rounds.length !== count) {
    throw new DomainError('conflict', 'This league’s rounds are incomplete. Please try again.');
  }
  return { league, rounds };
}

function factsOf(rounds: readonly RoundDoc[], now: Date): ThemeRoundFacts[] {
  return rounds.map((r) => ({
    index: r.index,
    phase: phaseAt(r, now),
    ...(r.winnerUserId === undefined ? {} : { winnerUserId: r.winnerUserId }),
  }));
}

function toResponse(
  loaded: Loaded,
  viewer: { id: string; role: MemberDoc['role'] },
  now: Date,
): RoundsResponse {
  const { league, rounds } = loaded;
  if (!league.launch) return { launched: false, rounds: [] };
  const facts = factsOf(rounds, now);
  const admin = isAdminRole(viewer.role);

  const views = rounds.map((round, i): RoundView => {
    const phase = facts[i]?.phase as RoundPhase;
    const editor = themeEditor({
      style: league.settings.themeStyle,
      roundIndex: round.index,
      userId: viewer.id,
      userIsAdmin: admin,
      rounds: facts,
    });
    // Upcoming themes stay hidden from people who cannot set them.
    const visible = phase !== 'scheduled' || editor !== null;
    const view: RoundView = {
      index: round.index,
      phase,
      submissionOpensAt: round.submissionOpensAt,
      submissionClosesAt: round.submissionClosesAt,
      votingClosesAt: round.votingClosesAt,
      version: round.version,
      theme: visible ? round.theme : null,
      canEditTheme: editor !== null,
    };
    if (visible && round.theme && round.themeSetBy) view.themeSetBy = round.themeSetBy;
    // Asked again as an ordinary member, so an admin who is also the winner is told they won.
    const asMember = themeEditor({
      style: league.settings.themeStyle,
      roundIndex: round.index,
      userId: viewer.id,
      userIsAdmin: false,
      rounds: facts,
    });
    if (asMember === 'winner') view.winnerMayEditTheme = true;
    return view;
  });
  return { launched: true, startsAt: league.launch.startsAt, rounds: views };
}

/**
 * Fills in a preset theme for any round that has opened with none, so no round waits for a theme
 * (FR-4.6). The choice depends only on the league and round, so repeating it changes nothing.
 * Buffers writes; the caller's transaction commits them.
 */
function applyAutomaticThemes(
  tx: { set(path: string, data: RoundDoc): void },
  leagueId: string,
  rounds: RoundDoc[],
  now: Date,
): void {
  const used = rounds.flatMap((r) => (r.theme ? [r.theme.title] : []));
  for (const round of rounds) {
    if (!needsAutomaticTheme({ phase: phaseAt(round, now), theme: round.theme })) continue;
    const preset = pickAutomaticTheme(THEME_PRESETS, used, `${leagueId}:${round.index}`);
    used.push(preset.title);
    round.theme = { title: preset.title, description: preset.description };
    round.themeSetBy = 'automatic';
    round.version += 1;
    tx.set(paths.round(leagueId, round.index), round);
  }
}

/**
 * Launches a league: lays out every round back to back from `startsAt` (FR-3.10). Admins only,
 * and only once. From then on the schedule-related settings are locked.
 */
export async function launchLeague(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  startsAt: unknown,
): Promise<RoundsResponse> {
  const now = ctx.now();

  return ctx.db.transact(async (tx) => {
    // Who may do this is checked before anything about the request is, so a stranger or a plain
    // member learns nothing from the way an invalid request is answered.
    const member = await requireAdmin(tx, leagueId, userId);
    if (typeof startsAt !== 'string') {
      throw new DomainError('invalid', 'Choose a start date and time.');
    }
    const start = new Date(startsAt);
    if (!Number.isNaN(start.getTime()) && start.getTime() - now.getTime() > MAX_START_AHEAD_MS) {
      throw new DomainError('invalid', 'The start date is more than a year away. Check the date.');
    }
    const league = await tx.get<LeagueDoc>(paths.league(leagueId));
    if (!league) throw new DomainError('not-found', 'League not found.');
    if (league.launch) throw new DomainError('conflict', 'This league has already been launched.');

    const schedule = generateSchedule(start, league.settings, now);
    if (!schedule.ok) throw new DomainError('invalid', schedule.message);

    const docs: RoundDoc[] = schedule.rounds.map((r) => ({
      index: r.index,
      submissionOpensAt: r.submissionOpensAt,
      submissionClosesAt: r.submissionClosesAt,
      votingClosesAt: r.votingClosesAt,
      version: 1,
      theme: null,
    }));
    const launched: LeagueDoc = {
      ...league,
      launch: {
        launchedAt: now.toISOString(),
        startsAt: start.toISOString(),
        roundCount: docs.length,
      },
    };
    tx.set(paths.league(leagueId), launched);
    for (const doc of docs) tx.set(paths.round(leagueId, doc.index), doc);
    return toResponse({ league: launched, rounds: docs }, { id: userId, role: member.role }, now);
  });
}

/** The league's rounds as the caller may see them. Members only. */
export async function listRounds(
  ctx: Ctx,
  userId: string,
  leagueId: string,
): Promise<RoundsResponse> {
  const now = ctx.now();
  return ctx.db.transact(async (tx) => {
    const member = await requireMember(tx, leagueId, userId);
    const loaded = await load(tx, leagueId);
    applyAutomaticThemes(tx, leagueId, loaded.rounds, now);
    return toResponse(loaded, { id: userId, role: member.role }, now);
  });
}

/**
 * Sets a round's theme. Admins can set any round that has not opened. In a King of the Hill league
 * the winner of the right earlier round can too (see `themeEditor`). Nobody can change a theme
 * once its round has opened.
 */
export async function setRoundTheme(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: unknown,
  input: { title: unknown; description?: unknown },
): Promise<RoundsResponse> {
  const index = parseIndex(indexParam);
  const now = ctx.now();

  return ctx.db.transact(async (tx) => {
    const member = await requireMember(tx, leagueId, userId);
    const loaded = await load(tx, leagueId);
    if (!loaded.league.launch) throw notLaunched();
    const round = loaded.rounds.find((r) => r.index === index);
    if (!round) throw new DomainError('not-found', 'Round not found.');

    const facts = factsOf(loaded.rounds, now);
    if (facts[index - 1]?.phase !== 'scheduled') {
      throw new DomainError(
        'conflict',
        'This round has already opened, so its theme can no longer be changed.',
      );
    }
    const editor = themeEditor({
      style: loaded.league.settings.themeStyle,
      roundIndex: index,
      userId,
      userIsAdmin: isAdminRole(member.role),
      rounds: facts,
    });
    if (!editor) throw new DomainError('forbidden', 'You cannot change this round’s theme.');

    // Checked last, after we know the caller may set this theme at all.
    const cleaned = normalizeTheme(input);
    if (!cleaned.ok) {
      const what = cleaned.field === 'title' ? 'theme title' : 'theme description';
      const messages = {
        empty: `A ${what} is required.`,
        'too-long': `That ${what} is too long.`,
        'invalid-characters': `That ${what} has characters that are not allowed.`,
      } as const;
      throw new DomainError('invalid', messages[cleaned.reason]);
    }
    round.theme = cleaned.value;
    round.themeSetBy = editor;
    round.version += 1;
    tx.set(paths.round(leagueId, index), round);
    return toResponse(loaded, { id: userId, role: member.role }, now);
  });
}

function parseAction(body: Record<string, unknown>, kind: 'advance' | 'extend'): RoundAction {
  const phase = kind === 'advance' ? body.from : body.phase;
  if (phase !== 'submission' && phase !== 'voting') {
    throw new DomainError('invalid', 'Choose submission or voting.');
  }
  if (kind === 'advance') return { type: 'advance', from: phase };
  if (typeof body.to !== 'string') throw new DomainError('invalid', 'Choose a new deadline.');
  return { type: 'extend', phase, to: body.to };
}

/**
 * Ends the running phase now, or moves its deadline later (admins only). What happens to later
 * phases follows the league's pacing and `applyRoundAction`. A repeat of an action that already
 * took effect changes nothing.
 */
export async function changeRound(
  ctx: Ctx,
  userId: string,
  leagueId: string,
  indexParam: unknown,
  kind: 'advance' | 'extend',
  body: Record<string, unknown>,
): Promise<RoundsResponse> {
  const index = parseIndex(indexParam);
  const now = ctx.now();

  return ctx.db.transact(async (tx) => {
    const member = await requireAdmin(tx, leagueId, userId);
    const action = parseAction(body, kind);
    const loaded = await load(tx, leagueId);
    if (!loaded.league.launch) throw notLaunched();

    runAction(tx, leagueId, loaded, index, action, now);
    return toResponse(loaded, { id: userId, role: member.role }, now);
  });
}

/** Applies an action to the loaded rounds and buffers the writes. Reads must already be done. */
function runAction(
  tx: { set(path: string, data: RoundDoc): void },
  leagueId: string,
  loaded: Loaded,
  index: number,
  action: RoundAction,
  now: Date,
): void {
  const states: RoundState[] = loaded.rounds.map((r) => ({
    submissionOpensAt: r.submissionOpensAt,
    submissionClosesAt: r.submissionClosesAt,
    votingClosesAt: r.votingClosesAt,
    version: r.version,
  }));
  const result = applyRoundAction(states, index, action, now, loaded.league.settings.pacing);
  if (!result.ok) {
    const code =
      result.reason === 'no-such-round'
        ? 'not-found'
        : result.reason === 'wrong-phase'
          ? 'conflict'
          : 'invalid';
    throw new DomainError(code, result.message);
  }

  for (const changed of result.changedRounds) {
    const doc = loaded.rounds[changed - 1] as RoundDoc;
    const next = result.rounds[changed - 1] as RoundState;
    doc.submissionOpensAt = next.submissionOpensAt;
    doc.submissionClosesAt = next.submissionClosesAt;
    doc.votingClosesAt = next.votingClosesAt;
    doc.version = next.version;
    tx.set(paths.round(leagueId, changed), doc);
  }
}

/**
 * Ends a round's voting now, as an admin's "end voting" does, following the league's pacing (in
 * Dynamic pacing later phases move earlier by the time saved). Nothing is checked about who asks:
 * this is for the server itself, when everyone has voted. If voting has already ended it changes
 * nothing.
 */
export async function endVotingNow(ctx: Ctx, leagueId: string, index: number): Promise<void> {
  const now = ctx.now();
  await ctx.db.transact(async (tx) => {
    const loaded = await load(tx, leagueId);
    if (!loaded.league.launch) throw notLaunched();
    runAction(tx, leagueId, loaded, index, { type: 'advance', from: 'voting' }, now);
  });
}
