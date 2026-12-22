# Milestone 4: Scoring, reveal and leaderboard — Issue List

Ready to turn into GitHub issues with `python3 scripts/create-issues.py docs/issues/milestone-4.md`.

**Suggested labels:** `milestone:4`, `area:web`, `area:server`, `area:shared`, `area:docs`, `type:feature`, `type:security`

**Public repo reminder:** never put real project IDs, URLs, tokens, API keys, or people's names in issues or commits.

**Decisions made for this milestone** (change any of them before the item that uses it is built)
- **The percentage is score over the most a song could have scored** (FR-8.3, resolves Open Question 1): the sum, over every other member who submitted, of that member's per-song cap. Absentees are counted, because they could have voted.
- **Tiebreakers** (FR-8.5, FR-8.9), set by the league owner: score, then the most different people who gave up points, then the fewest down points, then down points from the fewest people, then the earliest submission. Level players share a rank (1, 1, 3). A voter who only gave down points or a comment does not count as one who gave points. In the league standings the same first three apply across the whole league, and there is no league-wide "earliest submission", so players still level share the rank and, if first, share the title (**to confirm**; the alternative is a final league tiebreaker you choose).
- **A round someone was absent from adds nothing to the leaderboard** (FR-8.10): no points and no possible points, so their percentage is not dragged down, but their total is not helped either. They still see the score that round. This is my reading of "disqualified from the ranking"; the alternative is to count the points and only withhold the round rank.
- **One winner per round** (FR-8.11): the first-ranked player with a score above zero. An absentee never wins, however many points their song got, and is listed last on the round leaderboard. Because the earliest submission is a tiebreaker, a seeded pick is needed only when two songs have identical submission times. A round nobody scored has no winner, and King of the Hill uses its automatic theme.
- **Results are computed on first read after the reveal and stored** (FR-9.6) until the scheduler of Milestone 5 can do it on the clock. Everything is a pure function of songs, final ballots and settings, so the admin recompute (FR-9.7) is the same code run again.
- **Each round's leaderboard is stored; the league standings are built from them** (FR-8.12). The standings are built from the stored round results every time they are asked for (at most 100 rounds), so they cannot drift from them. The `standings` collection in the data model is not needed.
- **Top 3 are highlighted, and a champion is declared at the end** (FR-8.13, FR-8.14): ranks 1 to 3 stand out on the round leaderboard and the league standings; once the final round is revealed the standings are final and the champion, or champions if level, is declared.
- **Results are for members, after the reveal, and for nobody before** (FR-9.8): not the owner, not admins.
- **People who left keep their songs and ballots** (FR-9.9). Results store the display name from when they were computed.

---

## M4-1: Requirements for results and standings

**Labels:** `milestone:4`, `area:docs`
**Refs:** FR-8.1 to FR-8.14, FR-9.1 to FR-9.4, FR-9.6 to FR-9.9

**Tasks**
- [x] Record the decisions above in `docs/requirements.md` as numbered requirements
- [x] Resolve Open Question 1 and extend the scoring reference (Section 7)
- [x] List every new endpoint and where it must be added to the anonymity inventory (done with M4-3)

**Acceptance criteria**
- A reader can work out any song's score, any player's rank and the round winner from the document alone

## M4-2: Scoring and standings rules in `shared/`

**Labels:** `milestone:4`, `area:shared`
**Refs:** FR-8.1 to FR-8.11, FR-8.14

**Tasks**
- [x] `scoreRound(songs, ballots, settings, seed)`: song scores, maximums and percentages, player round scores, absentees, ranks, leaders and the one winner
- [x] `buildStandings(rounds)`: cumulative scores and percentages, tiebreakers across the league, absent rounds left out
- [x] `pickWinner(tied, seed)`: the fixed pick for a shared first place
- [x] `leagueChampions(standings)`: the champion or champions
- [x] Unit tests for every edge case in the scoring reference: a three-person round worked out by hand; a player with several songs (fewer votable songs, so different caps); an empty ballot; a draft finalized at the deadline; each tiebreaker on its own; shared ranks; a round nobody scored; everyone absent; a round with no songs
- [x] Mutation-check the rules

**Acceptance criteria**
- The same inputs in any order give the same results
- Each rule is pinned by a test that fails when the rule is changed

## M4-3: Results on the server

**Labels:** `milestone:4`, `area:server`, `type:security`
**Refs:** FR-9.1, FR-9.3, FR-9.6 to FR-9.9, FR-4.4

**Tasks**
- [x] A reader in `domain/submissions.ts` that returns every song of a revealed round with its submitter, for scoring only; the visibility guard test is extended for it
- [x] A song's submission time reaches the scoring (earliest submission is a tiebreaker)
- [x] `domain/results.ts`: settle the round, compute with `scoreRound`, store the results with the display names, and set the round's `winnerUserId`, all safe to repeat
- [x] `GET /api/leagues/:id/rounds/:n/results` (members, revealed only) and `GET /api/leagues/:id/standings`
- [x] Admin recompute for one round and for the whole league
- [x] Anonymity inventory and matrix updated: before the reveal nothing in any response names a submitter or a voter
- [x] King of the Hill reads the recorded winner: listing the rounds or setting a theme records it first, so no test-only helper is needed

## M4-4: Reveal screen

**Labels:** `milestone:4`, `area:web`
**Refs:** FR-9.1, FR-9.2, FR-9.4

**Tasks**
- [ ] Guided walkthrough, one song at a time, with who picked it, their comment, the score and percentage, and each voter's points and comment
- [ ] A full results table to jump to, with the round ranking, the top 3 highlighted, and the absentees marked and listed last
- [ ] Your own ballot shown back to you
- [ ] The round stays playable as an archive

## M4-5: Leaderboard

**Labels:** `milestone:4`, `area:web`
**Refs:** FR-8.4, FR-8.7, FR-9.3

**Tasks**
- [ ] League standings screen with rank, score, percentage, rounds counted and missed, the top 3 highlighted, and the champion declared once the final round is revealed
- [ ] The league home shows the final standings and the champion when the league is complete
- [ ] Round archive list with each round's winner

## M4-6: Exit check

**Labels:** `milestone:4`, `area:server`, `area:docs`
**Refs:** the Milestone 4 exit criteria

**Tasks**
- [ ] A simulated 12-player, 6-round league whose results match a hand-calculated spreadsheet
- [ ] Browser check and phone checklist in `docs/m4-exit-check.md`
