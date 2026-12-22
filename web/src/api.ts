import type {
  BallotResponse,
  BallotVotes,
  BlockedView,
  InviteInfo,
  JoinRequestResponse,
  LeagueRole,
  LeagueSettings,
  LeagueView,
  MeResponse,
  MemberView,
  MySubmissionsResponse,
  PlaylistResponse,
  RoundSongsResponse,
  PendingRequestView,
  PreviewResponse,
  RoundsResponse,
  SaveBallotResponse,
  SubmitResponse,
} from '@soundoff/shared';

/** A failed call. `status` is 0 when the server could not be reached at all. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const OFFLINE = 'Could not reach the server. Check your connection and try again.';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // An empty or non-JSON body is handled below.
  }
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Something went wrong. Please try again.';
    throw new ApiError(response.status, message);
  }
  return data as T;
}

const enc = encodeURIComponent;
const league = (id: string) => `/leagues/${enc(id)}`;

/** What the player chose to send for a song. */
export interface SongInput {
  link: string;
  artist?: string;
  comment?: string | null;
}

export const api = {
  me: () => call<MeResponse>('GET', '/me'),
  signOut: () => call<{ ok: true }>('POST', '/me/signout'),
  newRecoveryLink: () => call<{ recoveryToken: string }>('POST', '/me/recovery'),
  setup: (setupToken: string, displayName: string) =>
    call<{ user: { id: string; displayName: string }; recoveryToken: string }>('POST', '/setup', {
      setupToken,
      displayName,
    }),
  recover: (token: string) =>
    call<{ user: { id: string; displayName: string } }>('POST', '/recover', { token }),
  invite: (token: string) => call<InviteInfo>('GET', `/invites/${enc(token)}`),
  requestToJoin: (token: string, displayName?: string) =>
    call<JoinRequestResponse>('POST', `/invites/${enc(token)}/requests`, { displayName }),
  createLeague: (name: string) => call<LeagueView>('POST', '/leagues', { name }),
  league: (id: string) => call<LeagueView>('GET', league(id)),
  updateLeague: (id: string, patch: { name?: string; settings?: Partial<LeagueSettings> }) =>
    call<LeagueView>('PATCH', league(id), patch),
  deleteLeague: (id: string, name: string) => call<{ ok: true }>('DELETE', league(id), { name }),
  regenerateInvite: (id: string) =>
    call<{ inviteToken: string }>('POST', `${league(id)}/invite/regenerate`),
  revokeInvite: (id: string) => call<{ inviteToken: null }>('DELETE', `${league(id)}/invite`),
  requests: (id: string) => call<PendingRequestView[]>('GET', `${league(id)}/requests`),
  approve: (id: string, userId: string) =>
    call<{ ok: true }>('POST', `${league(id)}/requests/${enc(userId)}/approve`),
  block: (id: string, userId: string) =>
    call<{ ok: true }>('POST', `${league(id)}/requests/${enc(userId)}/block`),
  blocked: (id: string) => call<BlockedView[]>('GET', `${league(id)}/blocked`),
  unblock: (id: string, userId: string) =>
    call<{ ok: true }>('POST', `${league(id)}/blocked/${enc(userId)}/unblock`),
  members: (id: string) => call<MemberView[]>('GET', `${league(id)}/members`),
  removeMember: (id: string, userId: string, block: boolean) =>
    call<{ ok: true }>(
      'DELETE',
      `${league(id)}/members/${enc(userId)}${block ? '?block=true' : ''}`,
    ),
  setRole: (id: string, userId: string, role: LeagueRole) =>
    call<{ ok: true }>('PUT', `${league(id)}/members/${enc(userId)}/role`, { role }),
  rounds: (id: string) => call<RoundsResponse>('GET', `${league(id)}/rounds`),
  launch: (id: string, startsAt: string) =>
    call<RoundsResponse>('POST', `${league(id)}/launch`, { startsAt }),
  setTheme: (id: string, index: number, theme: { title: string; description: string }) =>
    call<RoundsResponse>('PATCH', `${league(id)}/rounds/${index}/theme`, theme),
  advanceRound: (id: string, index: number, from: 'submission' | 'voting') =>
    call<RoundsResponse>('POST', `${league(id)}/rounds/${index}/advance`, { from }),
  extendRound: (id: string, index: number, phase: 'submission' | 'voting', to: string) =>
    call<RoundsResponse>('POST', `${league(id)}/rounds/${index}/extend`, { phase, to }),
  roundSongs: (id: string, index: number) =>
    call<RoundSongsResponse>('GET', `${league(id)}/rounds/${index}/songs`),
  playlist: (id: string, index: number) =>
    call<PlaylistResponse>('GET', `${league(id)}/rounds/${index}/playlist`),
  ballot: (id: string, index: number) =>
    call<BallotResponse>('GET', `${league(id)}/rounds/${index}/ballot`),
  saveBallot: (id: string, index: number, votes: BallotVotes) =>
    call<SaveBallotResponse>('PUT', `${league(id)}/rounds/${index}/ballot`, { votes }),
  submitBallot: (id: string, index: number, votes: BallotVotes) =>
    call<SaveBallotResponse>('POST', `${league(id)}/rounds/${index}/ballot/submit`, { votes }),
  mySongs: (id: string, index: number) =>
    call<MySubmissionsResponse>('GET', `${league(id)}/rounds/${index}/submissions/mine`),
  previewSong: (id: string, index: number, link: string, replacing?: string) =>
    call<PreviewResponse>('POST', `${league(id)}/rounds/${index}/submissions/preview`, {
      link,
      ...(replacing ? { replacing } : {}),
    }),
  submitSong: (id: string, index: number, song: SongInput) =>
    call<SubmitResponse>('POST', `${league(id)}/rounds/${index}/submissions`, song),
  swapSong: (id: string, index: number, songId: string, song: SongInput) =>
    call<SubmitResponse>('PUT', `${league(id)}/rounds/${index}/submissions/${enc(songId)}`, song),
  editSong: (
    id: string,
    index: number,
    songId: string,
    change: { artist?: string; comment?: string | null },
  ) =>
    call<SubmitResponse>(
      'PATCH',
      `${league(id)}/rounds/${index}/submissions/${enc(songId)}`,
      change,
    ),
  leave: (id: string) => call<{ ok: true }>('POST', `${league(id)}/leave`),
};
