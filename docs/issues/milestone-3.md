# Milestone 3: Playlist and voting — Issue List

Ready to turn into GitHub issues with `python3 scripts/create-issues.py docs/issues/milestone-3.md`.

**Suggested labels:** `milestone:3`, `area:web`, `area:server`, `area:shared`, `area:docs`, `type:feature`, `type:security`

**Public repo reminder:** never put real project IDs, URLs, tokens, API keys, or people's names in issues or commits.

**Decisions made for this milestone** (change any of them before the item that uses it is built)
- **One playlist order per round (FR-6.1).** The first time anyone asks for the playlist while a round is in Voting, the server shuffles the round's songs with a seeded shuffle and stores the order on the round. Everyone sees that order from then on. Phases are worked out from the clock (FR-3.8), so there is no "voting opens" event to hang this on; storing it on first use, inside a transaction, is the same thing and is safe if two people ask at once. This replaces the per-person shuffle added in M2 (FR-5.20) for Voting and after.
- **Only people who submitted can vote (FR-3.5).** Anyone in the league can listen. A member with no song in the round sees the playlist with no vote controls and is told why.
- **A song gets points in one direction from one voter** (up or down, not both). Allowing both would let one person cancel their own points on a song, which is never what they mean.
- **Down-vote cap.** The same auto-adjust rule as for upvotes, using the down-vote pool: `max(perSongCap, ceil(downvotePool / votableSongs))`.
- **Submitting locks the ballot, and every point must be spent first** (decided by the league owner; FR-7.5, FR-7.15, FR-7.16). The submit button stays disabled, with a count of the up and down points still unspent, until the pools are empty. A draft can be saved with points unspent. To make spending everything always possible, the caps are raised when needed so the up and down points fit on different songs; with one votable song only the up pool is required, and with none nothing is.
- **Dynamic pacing ends voting when everyone has voted** (FR-3.12): once every member who submitted a song has submitted a final ballot, voting closes at once, as if an admin ended it early.
- **Drafts become final at the deadline (FR-7.6), as they stand** (unspent points are simply not given; the submit rule is for people pressing the button). Until the scheduler exists (Milestone 5) this happens the first time anything reads the round after voting closed, and when an admin ends voting early. It is idempotent.
- **Absentees are disqualified from the ranking** (FR-8.8). Someone who submitted a song but cast no ballot at all sees their score but gets no rank. A partial ballot, even one finalized at the deadline with points unspent, keeps them eligible. A saved draft with no points and no comments counts as no ballot. M3 records who is an absentee when drafts are finalized; the ranking itself is Milestone 4.
- **Ballots are private.** No endpoint returns someone else's ballot, to anyone, admins included, until results exist (Milestone 4).
- **Playback uses the YouTube IFrame Player API** with the player always visible (rule 6). A video that will not play is skipped with a notice and an "Open on YouTube" link.

---

## M3-1: Requirements for the playlist and voting

**Labels:** `milestone:3`, `area:docs`
**Refs:** FR-6.1 to FR-6.8, FR-7.1 to FR-7.8, FR-7.10 to FR-7.16, FR-3.12

**Tasks**
- [x] Record the decisions above in `docs/requirements.md` as numbered requirements
- [x] List every new endpoint and where it must be added to the anonymity inventory

**Acceptance criteria**
- A reader can say who may vote, what a valid ballot is, and when a draft becomes final

## M3-2: Ballot rules in `shared/`

**Labels:** `milestone:3`, `area:shared`
**Refs:** FR-7.1 to FR-7.3, FR-7.10, FR-7.11, FR-7.13, FR-7.15, FR-6.1

**Tasks**
- [x] A seeded shuffle that gives the same order for the same songs and seed, whatever order they are passed in
- [x] The limits for one voter: pools, the cap after auto-adjust for up and down, and how many songs they may score
- [x] A ballot check that returns every problem found (own song, unknown song, both directions, over a cap, over a pool, bad comment) and what is left unspent, and in final mode refusing a ballot with any required point unspent
- [x] Tests for every case in Section 7's list of edge cases that concern ballots: exactly 3 players, a player with several songs, an empty ballot

**Acceptance criteria**
- The server and the web app can use the same functions, so a ballot the screen accepts is a ballot the server accepts

## M3-3: Playlist on the server

**Labels:** `milestone:3`, `area:server`, `type:security`
**Refs:** FR-6.1, FR-6.8, NFR-1

**Tasks**
- [x] Store the order on the round the first time it is needed in Voting (transactional, once)
- [x] `GET /api/leagues/:id/rounds/:n/playlist`: the songs in that order, through the visibility filter, with no names
- [x] The songs list uses the same order from Voting on
- [x] Add the route to the anonymity inventory and matrix

**Acceptance criteria**
- Everyone gets the same order, it never changes, two simultaneous first requests store one order, and nothing names a submitter before the reveal

## M3-4: Ballots on the server

**Labels:** `milestone:3`, `area:server`, `type:security`
**Refs:** FR-7.1 to FR-7.8, FR-7.10 to FR-7.16

**Tasks**
- [x] Storage for ballots and the `Db` contract tests for it
- [x] `GET /api/leagues/:id/rounds/:n/ballot` (the caller's own), `PUT` (save a draft), `POST …/ballot/submit` (final)
- [x] Validate with the shared functions (`draft` mode for saving, `final` mode for submitting); refuse when the round is not in Voting, or the caller did not submit
- [x] A final ballot is locked: a later save or submit is refused with a conflict
- [x] Add every route to the anonymity inventory; a test that nobody can read anyone else's ballot

**Acceptance criteria**
- A voter cannot score their own songs by any route, and nothing about a ballot reaches anyone else

## M3-5: Drafts become final at the deadline, and Dynamic early close

**Labels:** `milestone:3`, `area:server`
**Refs:** FR-7.6, FR-3.4, FR-3.12, FR-8.8

**Tasks**
- [x] A function that finalizes every draft of a round once voting has closed, idempotent
- [x] Run it on the first read after voting closes and when an admin ends voting early
- [x] When voting has closed, work out who is an absentee (FR-8.8): submitted a song, no final ballot after finalizing, not counting members with nothing to vote on; expose it as a function Milestone 4's standings will use
- [x] Dynamic pacing: when the last member who submitted a song submits a final ballot, voting ends at once through the same code as an admin's early end (later phases move earlier); Steady pacing never does this; a member with no votable songs does not hold it open
- [x] Tests: draft at the deadline, no ballot at all, a final ballot untouched, absentee versus empty draft versus partial draft, two callers at once, the last voter in Dynamic and in Steady

**Acceptance criteria**
- No draft is left a draft after voting closes, and doing it twice changes nothing

## M3-6: Listening screen

**Labels:** `milestone:3`, `area:web`
**Refs:** FR-6.2 to FR-6.6

**Tasks**
- [x] IFrame player and tracklist (title, artist, duration only), next, previous, tap to jump
- [x] Error skipping with a notice and an "Open on YouTube" link; the player always visible
- [x] Remember the current track within the session
- [x] Wrapper around the IFrame API that tests can fake

**Acceptance criteria**
- The playlist plays in order on a phone, a broken video is skipped with a visible reason

## M3-7: Ballot screen

**Labels:** `milestone:3`, `area:web`
**Refs:** FR-7.1 to FR-7.8, FR-7.10 to FR-7.16

**Tasks**
- [x] Per-song + and − controls, remaining points in each pool, own songs marked "yours" with no controls
- [x] Comments and draft saving; the submit button disabled until every point is spent, with helper text and a count of unspent up and down points; submitting asks for confirmation because it locks the ballot; a locked ballot is shown read-only
- [x] A member who did not submit sees why they cannot vote

**Acceptance criteria**
- Every control is reachable by touch and keyboard, and the screen never allows what the server would refuse

## M3-8: End-to-end check and milestone exit

**Labels:** `milestone:3`, `area:web`, `area:server`, `area:docs`
**Refs:** the Milestone 3 exit criteria

**Tasks**
- [x] A sibling of `scripts/e2e/m2-browser.py`, `scripts/e2e/m3-browser.py`, that votes with five people and checks validation and anonymity (see `docs/m3-exit-check.md`)
- [x] A checklist for phones in `docs/m3-exit-check.md`: playback, background and screen lock, a broken video, voting on a small screen
- [ ] Run the checklist on the deployed dev service with the real API key and real phones (`docs/m3-exit-check.md`, part 2: yours to tick)

**Acceptance criteria**
- 5 test users complete a voting phase on phones, with correct validation and no ability to vote on their own songs
