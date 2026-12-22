/** Where each kind of document lives. Collections are listed as comments. */
export const paths = {
  /** app/config: { ownerUserId } */
  appConfig: 'app/config',

  /** users/{userId} */
  user: (userId: string) => `users/${userId}`,
  /** users/{userId}/memberships/{leagueId}: a marker that the user is in the league */
  memberships: (userId: string) => `users/${userId}/memberships`,
  membership: (userId: string, leagueId: string) => `users/${userId}/memberships/${leagueId}`,
  /** users/{userId}/requests/{leagueId}: the user's own view of their join request */
  myRequests: (userId: string) => `users/${userId}/requests`,
  myRequest: (userId: string, leagueId: string) => `users/${userId}/requests/${leagueId}`,

  /** deviceTokens/{hash} and recoveryTokens/{hash}: look up a user from a token's hash */
  deviceToken: (hash: string) => `deviceTokens/${hash}`,
  recoveryToken: (hash: string) => `recoveryTokens/${hash}`,

  /** leagues/{leagueId} */
  league: (leagueId: string) => `leagues/${leagueId}`,
  /** inviteTokens/inv-{token}: the prefix keeps IDs clear of Firestore's reserved "__x__" form */
  invite: (token: string) => `inviteTokens/inv-${token}`,
  members: (leagueId: string) => `leagues/${leagueId}/members`,
  member: (leagueId: string, userId: string) => `leagues/${leagueId}/members/${userId}`,
  rounds: (leagueId: string) => `leagues/${leagueId}/rounds`,
  /** leagues/{leagueId}/rounds/{index}: created when the league is launched; index is 1, 2, 3, ... */
  round: (leagueId: string, index: number) => `leagues/${leagueId}/rounds/${index}`,
  /** leagues/{leagueId}/rounds/{index}/entries/{userId}: all of one player's songs for the round */
  entries: (leagueId: string, index: number) => `leagues/${leagueId}/rounds/${index}/entries`,
  entry: (leagueId: string, index: number, userId: string) =>
    `leagues/${leagueId}/rounds/${index}/entries/${userId}`,
  /** leagues/{leagueId}/rounds/{index}/claims/{key}: who holds a video, title or artist in the round */
  claim: (leagueId: string, index: number, key: string) =>
    `leagues/${leagueId}/rounds/${index}/claims/${key}`,
  claims: (leagueId: string, index: number) => `leagues/${leagueId}/rounds/${index}/claims`,
  /** leagues/{leagueId}/rounds/{index}/ballots/{userId}: one member's ballot, private to them */
  ballots: (leagueId: string, index: number) => `leagues/${leagueId}/rounds/${index}/ballots`,
  ballot: (leagueId: string, index: number, userId: string) =>
    `leagues/${leagueId}/rounds/${index}/ballots/${userId}`,
  /** leagues/{leagueId}/results/{index}: a revealed round's stored results */
  results: (leagueId: string) => `leagues/${leagueId}/results`,
  result: (leagueId: string, index: number) => `leagues/${leagueId}/results/${index}`,
  joinRequests: (leagueId: string) => `leagues/${leagueId}/joinRequests`,
  joinRequest: (leagueId: string, userId: string) => `leagues/${leagueId}/joinRequests/${userId}`,
};
