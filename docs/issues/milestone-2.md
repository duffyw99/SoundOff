# Milestone 2: Rounds and submissions — Issue List

Ready to turn into GitHub issues with `python3 scripts/create-issues.py docs/issues/milestone-2.md`.

**Suggested labels:** `milestone:2`, `area:web`, `area:server`, `area:shared`, `area:docs`, `area:infra`, `type:feature`, `type:security`

**Public repo reminder:** never put real project IDs, URLs, tokens, API keys, or people's names in issues or commits.

**Decisions made for this milestone**
- **Auto-scheduled rounds.** When an admin launches a league they pick a start date and time. The app generates all of the league's rounds back to back from it: each round's submission phase runs `submissionDays`, its voting phase runs `votingDays`, and the next round opens the moment the previous round's voting closes (FR-3.2).
- **Pacing choice.** The league's `pacing` setting is `steady` (an early advance moves nothing else) or `dynamic` (an early advance moves everything after it earlier by the time saved). Chosen before launch.
- **Themes are editable until their round opens.** Rounds start with an empty or preset theme; admins fill them in any time before that round's submission phase begins (FR-4.3).
- **YouTube key from Secret Manager.** Video checks use the YouTube Data API with a key stored in Secret Manager. Tests and local development use a fake provider, so no key is ever needed outside the deployed service.
- **King of the Hill theme style (FR-4.4, FR-4.6).** A league setting chosen before launch: admins set the themes of rounds 1 and 2; the winner of round N sets round N+2's theme during round N+1 (the offset is two rounds). Admins can always override a not-yet-open round. If no theme is set in time, the tick picks an unused preset so the schedule never waits. The winner is only known once scoring exists (Milestone 4), so M2 builds the rule and tests it with an injected winner.
- All times are stored as UTC instants. The web app shows and enters them in the viewer's local time zone.

---

## M2-1: Requirements for rounds and submissions

**Labels:** `milestone:2`, `area:docs`
**Refs:** FR-3.1 to FR-3.5, FR-4.1 to FR-4.5, FR-5.1 to FR-5.9

**Tasks**
- [x] Add the launch and auto-schedule rules (start instant, back-to-back rounds, what changes if settings change after launch)
- [x] Describe round states (scheduled, submission, voting, revealed) and which actions are allowed in each
- [x] Update the data model, API list and Milestone 2 plan in `docs/requirements.md`

**Acceptance criteria**
- A reader can tell what an admin can change, and when, for every round state

---

## M2-2: Round schedule generator

**Labels:** `milestone:2`, `area:shared`
**Refs:** FR-3.1, FR-3.2

**Tasks**
- [x] Pure function in `shared/`: given a start instant and league settings, return every round's `submissionOpensAt`, `submissionClosesAt` and `votingClosesAt`
- [x] Tests: round count, back-to-back boundaries, 1 and 14 day extremes, daylight-saving changes (times are instants, so lengths stay exact), start in the past is refused

**Acceptance criteria**
- No gaps or overlaps between rounds; the same input always gives the same schedule

---

## M2-3: Round phase state machine

**Labels:** `milestone:2`, `area:shared`, `type:security`
**Refs:** FR-3.3, FR-3.4, rule 4 in `CLAUDE.md`

**Tasks**
- [x] Pure transition function: scheduled → submission → voting → revealed, driven by the current time, with a phase version number
- [x] Manual advance and deadline extension as transitions with the same rules
- [x] A transition applied twice, or concurrently, changes the round once
- [x] Tests for idempotency, late delivery, extending past the next round's start, and advancing early

**Acceptance criteria**
- Every state and action pair is covered; a repeated action is a no-op, not an error

---

## M2-4: Rounds storage and API

**Labels:** `milestone:2`, `area:server`
**Refs:** FR-3.1 to FR-3.4, FR-4.1, FR-4.3, FR-2.1

**Tasks**
- [x] Paths and documents for rounds under a league, through the `Db` interface, with contract-suite tests on both databases
- [x] `POST /api/leagues/:id/launch` (admin, once): start instant, generates all rounds
- [x] `GET` rounds (members; nothing a member should not see), `PATCH` a round's theme (admin, only before it opens)
- [x] `POST` extend and advance (admin); both go through the state machine in one transaction
- [x] Settings that affect the schedule (rounds, days, pacing) and the theme style are locked after launch (FR-2.8)
- [x] New league setting `themeStyle`: `admin` (default) or `kingOfTheHill`, validated in `shared/` with the other settings

**Acceptance criteria**
- Non-members get "not found"; members cannot change anything; two admins acting at once change the round once

---

## M2-5: Preset theme library

**Labels:** `milestone:2`, `area:shared`
**Refs:** FR-4.2

**Tasks**
- [x] A fixed list of original preset themes in four categories (rules and constraints, vibe and situation, personal and storytelling, challenge and niche) with title and description
- [x] Tests that titles are unique and within length limits

**Acceptance criteria**
- Presets are original text written for this project, not copied from another service

---

## M2-6: MusicProvider and the YouTube implementation

**Labels:** `milestone:2`, `area:server`, `area:infra`
**Refs:** FR-5.1 to FR-5.3, FR-5.6, FR-5.9, rules 7 and 8 in `CLAUDE.md`

**Tasks**
- [x] `MusicProvider` interface and a YouTube implementation using the existing URL parser and `videos.list` client
- [x] Rejections with clear messages: not found, not embeddable, too long, region restricted for the league's `memberRegions`
- [x] Artist suggestion from the channel name (" - Topic" and "VEVO" cleaned)
- [x] A fake provider for tests and local development
- [x] **Owner step:** create the API key (restricted to the YouTube Data API) and the `youtube-api-key` secret, and grant the runtime account access; update `docs/owner-setup.md`. The key is never pasted into chat, issues or commits.
- [x] Deploy workflow attaches the secret; the server starts without it and refuses submissions with a clear error

**Acceptance criteria**
- No code path uses `search.list`; the unit tests need no network

---

## M2-7: Submissions API

**Labels:** `milestone:2`, `area:server`
**Refs:** FR-5.1, FR-5.4, FR-5.5, FR-5.7, FR-5.8, FR-3.5

**Tasks**
- [x] Submit, swap and edit-comment endpoints, allowed only in the submission phase and only up to `songsPerPlayer`
- [x] Hard block on the same video in the same round; soft warnings for matching title or artist, returned with the result
- [x] Transactional, so two players submitting the same video at once cannot both succeed
- [x] Rate limiting

**Acceptance criteria**
- Late, over-limit and duplicate submissions are refused with clear messages

---

## M2-8: Visibility filter and anonymity tests

**Labels:** `milestone:2`, `area:server`, `type:security`
**Refs:** FR-5.8, FR-3.5, rule 1 in `CLAUDE.md`

**Tasks**
- [x] One central visibility filter keyed on (round phase, requester) that every submission read goes through
- [x] Tests across all phases and roles (member, admin, owner, non-member): before the reveal, no response contains another player's submission or any submitter ID, including admins and the owner
- [x] A test that fails if a new route returns submission data without using the filter

**Acceptance criteria**
- An admin cannot see who submitted what before the reveal

---

## M2-9: Launch screen and theme editor

**Labels:** `milestone:2`, `area:web`
**Refs:** FR-4.1 to FR-4.3, FR-3.1

**Tasks**
- [x] "Rounds" tab for admins: launch form (start date and time in local time, with the generated schedule previewed before confirming)
- [x] Round list with dates and states; theme editor with the preset library as a starting point
- [x] Pacing choice (Steady or Dynamic) and theme style choice on the launch form, each with a one-line explanation
- [x] In King of the Hill leagues, the schedule preview shows which rounds the admin must set (1 and 2) and that later ones are set by the previous winners
- [x] Clear errors, keyboard and screen-reader support, light and dark themes

**Acceptance criteria**
- An admin can launch a league and fill in all themes from a phone

---

## M2-10: Round page and submission screen

**Labels:** `milestone:2`, `area:web`
**Refs:** FR-5.1 to FR-5.9

**Tasks**
- [x] Home shows the current round and what the player needs to do next
- [x] Round page: theme, deadline countdown, the player's own submission(s)
- [x] Paste-a-link form with the preview (title, channel, thumbnail), editable artist, optional comment, warnings, and swap or edit until the deadline
- [x] Members who have not submitted are never told who has (counts only, if at all)

**Acceptance criteria**
- A player can submit, change their mind and edit from a phone, and never sees anyone else's pick

---

## M2-11: Admin round controls

**Labels:** `milestone:2`, `area:web`
**Refs:** FR-3.3

**Tasks**
- [x] Extend a deadline and advance a phase, each behind a confirmation that says what will happen (in a Dynamic league: which later rounds move earlier and to when)
- [x] Show the effect on following rounds when an extension pushes them back

**Acceptance criteria**
- An admin cannot trigger an action twice by double-clicking

---

## M2-12: End-to-end check and milestone exit

**Labels:** `milestone:2`, `area:web`, `area:server`
**Refs:** Milestone 2 exit criteria

**Tasks**
- [x] Browser test: launch, edit themes, five users submit, a duplicate is refused, a late submission is refused (`scripts/e2e/m2-browser.py`, see `docs/m2-exit-check.md`)
- [x] Browser test: an admin and a member each fetch every round and submission endpoint; neither sees a submitter before the reveal (same script)
- [ ] Run the same on the deployed dev service with the real API key and real phones (checklist in `docs/m2-exit-check.md`, part 2: yours to tick)

**Acceptance criteria**
- A full submission phase works for 5 test users, and no endpoint leaks submitter identity

---

## M2-13: King of the Hill theme style

**Labels:** `milestone:2`, `area:shared`, `area:server`, `area:web`, `type:security`
**Refs:** FR-4.4, FR-4.6, FR-8.6
**Depends on:** M2-3, M2-4, M2-5

**Tasks**
- [x] Pure function in `shared/`: who may set the theme of round K, and when. Admins: any round that has not opened. Winner of round K-2: only for K of 3 or more, only after round K-2 is revealed, only until round K opens. Nobody else.
- [x] Pure function for the automatic fallback: pick an unused preset theme, the same way every time for the same league and round
- [x] Tests: the offset (round 3 is set by round 1's winner), rounds 1 and 2 are admin-only, a non-winner is refused, the winner is refused after the round opens, admin override, void round, winner who left the league, league with 1 or 2 rounds
- [x] `PATCH` round theme accepts the winner as well as admins in King of the Hill leagues, and records who set it (`themeSetBy`); a winner is told "not found" for rounds they may not edit
- [x] The scheduled tick and the state machine apply the fallback when a round opens with no theme, and record that it was automatic
- [x] Web: the winner sees "You won last round: choose the theme for round K" on home and on the round page, with the theme editor and presets; admins see the same round marked "waiting for the winner" with a link to override
- [x] Until scoring exists (Milestone 4), the winner is set by a test-only helper, never by an endpoint a user can call (tests write `winnerUserId` directly; no endpoint does)

**Acceptance criteria**
- Only the winner of the right round can set a theme, only in the right window, and no round ever waits for a theme
