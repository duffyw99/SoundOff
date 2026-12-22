# SoundOff! — Requirements & Development Plan (v1 Baseline)

*Status: Draft 1, November 21, 2026. Supersedes the original requirements outline. Reflects decisions made during baseline planning. License: GPL v3 (see `LICENSE`).*

## 1. Overview

SoundOff! is a private, small-scale social music game. Friends join a league, receive a themed round (for example "Best Driving Song" or "Guilty Pleasures"), anonymously submit a YouTube track, listen to a shuffled playlist inside the app, distribute points to the other players' picks, and then see a reveal of who picked what and who voted for what. Points accumulate into a league leaderboard.

**Scale target:** about 10 to 20 players per league, several leagues, a handful of active rounds at any time. Free-tier hosting is a hard goal.

**Primary platform:** a mobile-first Progressive Web App (PWA), usable on desktop browsers.

## 2. Decisions Locked for v1

| Area | Decision |
|---|---|
| Music source | YouTube only. Other providers are deferred behind a `MusicProvider` interface. |
| Playback | In-app playback with the YouTube IFrame Player API. No YouTube OAuth and no Data API playlists in v1. |
| Submission | Paste a YouTube link. No in-app catalog search in v1. |
| Identity | Invite link plus display name. No passwords. Long-lived device token plus a personal recovery link. |
| Tenancy | Multiple leagues from day one. A user can belong to many leagues. |
| Language | TypeScript for front end and back end. |
| Front end | React + Vite, mobile-first PWA. |
| Back end | Node.js (Fastify) in a single container on Google Cloud Run, serving both the API and the static front end. |
| Database | Firestore, accessed only through the server API. |
| Scheduling | Cloud Scheduler calling an internal `/tick` endpoint. |
| Hosting | Cloud Run with minimum instances 0, plus a billing budget alert. |
| Repository | Public GitHub repo, GPL v3. No secrets or real user data in the repo. |

## 3. Scope

### 3.1 In scope for v1

- Leagues, invite links, members, and admins
- Preset and custom themes, with admin-set themes for every round, or the "King of the Hill" style where the previous round's winner sets a later theme (FR-4.4)
- Rounds with a submission phase, a voting phase, and a reveal
- Submission by pasted YouTube link, with optional comment, multiple songs per player (1 to 10, admin-configured)
- Fixed randomized tracklist and in-app IFrame player
- Ballots with upvotes, optional downvotes, comments, drafts, and auto-submit
- Round results, reveal, and cumulative league leaderboard
- Steady or Dynamic pacing (an admin's early advance either leaves later phases alone or moves them earlier), with manual admin extension and manual phase advance
- Duplicate-video blocking, plus soft warnings for similar titles and for artists
- In-app status plus a "copy reminder text" button for sharing to a group chat

### 3.2 Planned after v1 (design the data model to allow it)

- Accelerated and Speedy pacing
- Competitive Mode
- "Previously played" warnings across rounds and leagues
- Hard artist-duplicate blocking
- Optional host-only "Export to YouTube playlist" (requires OAuth; see Section 9)
- Email reminders and web push
- Live running tally for leagues of 6 or more players
- Spotify and Apple Music providers

### 3.3 Out of scope

- Public leagues and public discovery
- Native iOS/Android apps
- In-app audio streaming of any source other than the YouTube embed
- Payments, ads, and monetization

## 4. Functional Requirements

Requirements are labeled for traceability: **FR** (functional), **NFR** (non-functional). Priority: **M** (must for v1), **S** (should), **L** (later).

### 4.1 Identity and Access

| ID | Requirement | Pri |
|---|---|---|
| FR-1.1 | A league admin can generate an invite link containing an unguessable token. Opening the link lets a new person **ask** to join by entering a display name (FR-1.7). It never grants access by itself. | M |
| FR-1.2 | The first time someone sends a join request from a browser, an account is created and a long-lived device token is stored in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. (`localStorage` is not used: scripts can read it, and iOS can clear it.) | M |
| FR-1.3 | Each user has a personal recovery link that restores their account on a new device. It is shown once when the account is created, can be regenerated, and regenerating invalidates the old one. | M |
| FR-1.4 | A user belongs to any number of leagues with one global identity. A display name can be overridden per league. | M |
| FR-1.5 | Admins can regenerate or revoke a league invite link, and can remove members, optionally blocking them (FR-1.10). | M |
| FR-1.6 | Removed members keep their historical submissions and votes in completed rounds, shown under their last display name. | S |
| FR-1.7 | **Join requests.** Sending a name through an invite link creates a *pending join request*. A pending person can see only the status of their own request. They cannot see the league, its members, or its rounds. | M |
| FR-1.8 | **Admin review.** League admins see pending requests (name and when it was sent) in the league's admin panel, and a count of waiting requests on their home screen. An admin can **approve** a request, which makes the person a member, or **block** it. Repeating the same decision is harmless; contradicting an earlier decision is refused. | M |
| FR-1.9 | **Expiry.** A pending request expires **30 days** after it was sent. An expired request leaves the admin panel and can no longer be approved or blocked. The person is told it expired, and may send a new request while the invite link is valid. Approved and blocked decisions do not expire. | M |
| FR-1.10 | **Blocking.** A blocked person sees a neutral "not approved" message (never the word "blocked") and cannot send a new request from the same browser. Admins can view the blocked list and unblock someone. Blocking is per browser: someone who clears their cookies can ask again, which admins see as a new request, and admins can revoke the invite link if needed. | M |
| FR-1.11 | Approvals are decided by the league's own admins (the owner, and members the owner promotes). Nobody can decide their own request. | M |
| FR-1.12 | **First account.** The app starts with no accounts. The app owner is created once, using a one-time setup code held in Secret Manager. The setup endpoint exists only while that code is configured, works only once, and is rate limited. | M |
| FR-1.13 | **Who can create leagues.** By default only the app owner. An app setting lets any approved member create leagues. A person with only a pending request can never create one. | M |
| FR-1.14 | Public endpoints (invite lookup, join request, recovery link, setup) are rate limited per address. State-changing requests that come from another website are refused. | M |
| FR-1.15 | A signed-in person can sign out of a browser. | S |
| FR-1.16 | **One account, many leagues.** Someone who is already signed in and opens a second league's invite link is not asked for a name: the request uses the name on their account, and any name sent with it is ignored. Only a new browser is asked for a name (and gets an account). | M |

### 4.2 Leagues

| ID | Requirement | Pri |
|---|---|---|
| FR-2.1 | A league is created by the app owner, or by any approved member when the app setting allows it (FR-1.13). The creator becomes the league's owner. The owner can promote members to admin and demote them. | M |
| FR-2.2 | League settings: name, number of rounds (1 to 100), songs per player per round (1 to 10), upvote pool (up to 100), per-song cap, downvotes on or off with a downvote pool, comment visibility during voting (anonymous or hidden until reveal), duplicate-artist mode (off, warn, block), pacing style, default phase lengths, and theme style (admin-set or King of the Hill). | M |
| FR-2.3 | Scoring settings lock when the first round opens. Theme, title, description, and deadlines remain editable by admins. | M |
| FR-2.4 | A league has a minimum of 3 active players for a round to be scoreable. A round with fewer than 2 submitted songs is voided and the admin is notified. | M |
| FR-2.5 | A league home screen shows the current round, its phase and deadline, the leaderboard, and past rounds. | M |
| FR-2.8 | After a league is launched, the settings that shape the schedule and the theme process (number of rounds, phase lengths, pacing, theme style) cannot be changed. Other settings and the league name can. | M |
| FR-2.9 | **Delete a league.** An admin can delete a league from Settings. They must type the league's exact name, and are told it removes the members, rounds, songs and invite link for everyone and cannot be undone. Other leagues are untouched, and former members get "not found" for it. If a deletion stops part way, an admin can run it again. | M |
| FR-2.10 | A league saved before a setting existed shows that setting's default instead of leaving it blank (it used to blank the Rounds and Settings screens). | M |

### 4.3 Rounds and Phases

Each round moves through a state machine: **Scheduled → Submission → Voting → Revealed** (and **Voided** from Submission or Voting).

| ID | Requirement | Pri |
|---|---|---|
| FR-3.1 | Each phase length is configurable from 1 to 14 days. A popular default is 3 days for submission and 4 days for voting. | M |
| FR-3.2 | **Pacing.** A league chooses Steady or Dynamic pacing before launch. Steady: phases end at their scheduled deadline unless an admin ends one early, and ending one early moves nothing else, so every later phase keeps its scheduled time (an early reveal means waiting for the next round's scheduled start). Dynamic: when an admin ends a phase early, everything after it moves earlier by the time saved, so later phases keep their full length and the next round opens as soon as the previous one is revealed. In both styles admins can also extend a deadline (FR-3.9). Automatic early closing when everyone has finished is separate (FR-3.6, FR-3.7). | M |
| FR-3.3 | Admins can extend a deadline or advance a phase manually at any time. | M |
| FR-3.4 | Phase transitions are idempotent and safe if triggered more than once, by both the scheduler and by manual action. | M |
| FR-3.8 | A round has three instants (submission opens, submission closes, voting closes) and a phase worked out from them and the clock: scheduled, submission, voting, revealed. The phase is never stored, so automatic transitions are repeatable by construction. A round that has not opened only opens by the clock. | M |
| FR-3.9 | **Advance** ends the running submission or voting phase now; what happens to later phases depends on the league's pacing (FR-3.2). **Extend** moves the running phase's deadline to a later instant (at most 14 days at a time) and moves everything after it (the rest of this round and every later round) by the same amount, so phase lengths are kept and rounds never overlap. Both are repeatable: a second identical click changes nothing. Each change bumps the round's version so two admins acting at once change a round once. | M |
| FR-3.10 | Launching a league (an admin, once) lays out every round back to back from a start instant that is not in the past. A day is exactly 24 hours; times are shown in each person's local time zone. | M |
| FR-3.11 | **Admin controls in the Rounds tab.** A round that is taking songs or voting offers "End … now" and "Extend deadline". Each opens a confirmation that spells out what will happen using the same rules as the server (`applyRoundAction`): in Steady pacing nothing else moves; in Dynamic pacing which later rounds move earlier, and to when; for an extension, which later rounds move later and to when. The new deadline starts one day later, must be later than the current one and at most 14 days on, and the confirm button stays disabled with the reason shown until it is valid. Confirming twice (double-click) sends one request; if the round has already moved on, the admin is told and the list reloads. | M |
| FR-3.12 | **Voting ends when everyone has voted (Dynamic pacing).** In a league using Dynamic pacing, when every member who submitted a song has submitted a final ballot, voting ends at once and is treated like an admin ending it early (FR-3.2): later phases move earlier by the time saved. In Steady pacing voting always runs to its deadline. Members with no votable songs do not hold the round open. | M |
| FR-3.5 | Players who miss the submission deadline cannot vote in that round, but can listen to the playlist. | M |
| FR-3.6 | Accelerated pacing: voting opens early when the last active player submits, and the reveal happens early when the last vote is cast. Next round start time is unchanged. | L |
| FR-3.7 | Speedy pacing: both transitions are immediate, and the next round opens immediately after the reveal. | L |

### 4.4 Themes

| ID | Requirement | Pri |
|---|---|---|
| FR-4.1 | A theme has a title and an optional description. Admins can write custom themes. | M |
| FR-4.2 | The app ships a library of preset themes in categories (rules and constraints, vibe and situation, personal and storytelling, challenge and niche), which admins can use as a starting point. | S |
| FR-4.3 | Themes can be set in advance for all rounds, or edited any time before their round opens. | M |
| FR-4.4 | **King of the Hill theme style.** A league chooses its theme style before launch: `admin` (admins set every theme, the default) or `kingOfTheHill`. In King of the Hill, admins set the themes of rounds 1 and 2. The winner of round N (FR-8.6) sets the theme of round N+2, and may do so from the moment round N is revealed (which is when round N+1 opens) until round N+2 opens. So the winner of round 1 sets round 3's theme during round 2, the winner of round 2 sets round 4's theme during round 3, and so on. Admins can edit any not-yet-open round's theme at any time, including one the winner has set (the "override"). Only the winner, never another member, can set it. The theme style locks at launch. | M |
| FR-4.6 | If a round opens with no theme because its winner did not set one (or the winner left the league, or the earlier round was void so it has no winner), the scheduled tick picks an unused preset theme (FR-4.2), marks the round's theme as automatic, and admins see a notice. The round never waits for a theme, so the schedule is not delayed. A round-N winner is a single person: ties are broken with the FR-8.6 tiebreakers, and a tie that remains is settled by the earliest submission time. | M |
| FR-4.20 | **Winner's prompt.** In a King of the Hill league, the winner of round K-2 sees "You won round K-2: choose the theme for round K" on the league home and on round K's page, with the same editor and preset library the admins use, until round K opens. Admins see such a round marked "waiting for the winner" and can set the theme themselves at any time. An admin who also won is told they won. Nobody else is told anything. | M |
| FR-4.7 | Members see a round's theme only once its round has opened, so upcoming themes stay a surprise. Admins see every theme, and a King of the Hill winner sees the theme they are allowed to set. A round that has opened has its theme fixed: nobody can change it. A theme that is missing when its round is first read after opening is filled in with an automatic preset (FR-4.6). | M |
| FR-4.5 | The app does not automatically enforce theme compliance. Players self-police through votes. | M |

### 4.5 Submissions

| ID | Requirement | Pri |
|---|---|---|
| FR-5.1 | During the Submission phase, a player can submit up to the league's songs-per-player limit by pasting a YouTube link (watch, short link, `music.youtube.com`, or mobile share forms). | M |
| FR-5.2 | On submission, the server extracts the video ID and fetches metadata via `videos.list` (title, channel, thumbnail, duration, embeddable status, region restrictions). | M |
| FR-5.3 | A video that is not embeddable is rejected with a clear message asking the player to choose another upload. | M |
| FR-5.4 | The same video ID cannot be submitted twice in the same round (hard block). | M |
| FR-5.5 | A soft warning appears when a normalized title or artist matches another submission in the round. The player can continue. | S |
| FR-5.18 | A warning that another song in the round has the same artist is shown in red, so it is not missed. It is still only a warning. | M |
| FR-5.19 | From the moment submissions close, the round page lists every song in the round for every member, in no meaningful order and with no names. The member's own pick is marked "Your pick". After the reveal the list says who picked each song. The server decides what each person may see; this screen only lists it. | M |
| FR-5.20 | **Shuffled order.** Songs are listed in a shuffled order that is different for each person but the same every time that person looks, so a reload does not move anything. The order never follows who submitted a song or when. From voting on, the one playlist order of FR-6.8 replaces it. | M |
| FR-5.6 | An editable "artist" field defaults from the channel name (with " - Topic" and "VEVO" cleaned). It is used for duplicate-artist warnings. | S |
| FR-5.7 | A player can add an optional comment, and can swap the song or edit the comment until the submission deadline. | M |
| FR-5.8 | Submissions and their submitters are never visible to other players before the reveal. A player sees only their own submissions. | M |
| FR-5.9 | Songs longer than an admin-set maximum duration (default 10 minutes) are rejected, to keep listening time reasonable. | S |
| FR-5.11 | Song lookups go through one `MusicProvider` interface. A link is checked with a single `videos.list` call (never `search.list`). A song is refused if it is not found, private, not embeddable, a live stream, too long, or blocked in any country listed in the league's `memberRegions`. When regions are checked, the "might not play everywhere" warning is dropped. Thumbnails are derived from the video ID, not stored. | M |
| FR-5.12 | If song lookup is unavailable (no API key, daily quota used up, network trouble), the server still runs. Submissions are refused with a clear message and nothing else is affected. | S |
| FR-4.7 | Admins have a Rounds tab. Before launch it is the launch form: a start date and time in local time, the pacing and theme-style choices with a one-line explanation each, a preview of the generated schedule (in King of the Hill, which rounds admins set and which winners set), and a confirmation step. After launch it lists every round with its state, dates and theme, and lets admins edit the theme of any round that has not opened, starting from the preset library. The league's rounds, phase lengths, pacing and theme style are locked from the moment of launch. | M |
| FR-5.13 | Submissions can be sent, swapped (keeping their place and comment) and edited (comment, artist) only while the round is in its submission phase, and never beyond the league's songs-per-player limit. A player can read back their own songs through `GET /api/leagues/:id/rounds/:n/submissions/mine`. | M |
| FR-5.15 | One server-side visibility filter decides what anyone sees of a round's songs, through `GET /api/leagues/:id/rounds/:n/songs`. While the round is scheduled or taking submissions, a person sees only their own songs, and admins and the owner are no exception. During voting everyone sees every song with no submitter, and other players' comments only if the league shows comments anonymously. After the reveal everyone sees every song, its submitter and its comment. Songs are listed in song-ID order, so the stored order or timing never hints at who submitted what. | M |
| FR-5.16 | Before saving, a pasted link can be checked with `POST /api/leagues/:id/rounds/:n/submissions/preview`. It does every check saving does (the round is open, there is room, the song is allowed, nobody holds the video) and returns the song's title, channel, length, thumbnail, suggested artist and warnings, and keeps nothing. | M |
| FR-5.17 | The league home shows the round that is on now and the player's next step (pick a song, swap or edit, wait for voting), and lists every round. Each opened round has a page with its theme, the time left, and the player's own songs: add, swap or edit until the deadline, then read only. Nothing on these screens says how many or which other players have submitted. | M |
| FR-5.14 | The duplicate checks happen inside the saving transaction, by title and artist as well as video: matches are compared after removing case, accents, punctuation, brackets, a leading "the" in artists, and labels like "- Official Video". A matching title is a warning. A matching artist is ignored, a warning, or a block, by the league's duplicate-artist setting. Song submissions are limited to 20 a minute per device. | M |
| FR-5.10 | A "previously played" tag with the earlier round and score. | L |

### 4.6 Playlist and Playback

| ID | Requirement | Pri |
|---|---|---|
| FR-6.1 | When Voting opens, the server creates one fixed random order for the round (a seeded shuffle, stored on the round). Every player sees the same order. | M |
| FR-6.2 | The listening and voting screen shows the YouTube IFrame player and, below it, the tracklist. Each row shows only the title, artist, and duration. | M |
| FR-6.3 | The player plays the queue in order, supports next and previous, and tapping a row jumps to that track. | M |
| FR-6.4 | The YouTube video stays visible in the player at all times. The app does not hide the player to simulate an audio-only experience. | M |
| FR-6.5 | If a video fails at playback (embedding disabled, removed, or region-blocked), the player skips to the next track, shows a notice, and offers an "Open on YouTube" link for that track. | M |
| FR-6.6 | The player remembers the current track and position within the session. | S |
| FR-6.7 | Optional host-only export of the round to a real YouTube playlist. | L |
| FR-6.8 | The playlist order is stored on the round the first time it is needed while the round is in Voting, in one transaction, so two simultaneous first requests store one order. It is built by a seeded shuffle of the song IDs, never from submission order. It does not change afterwards. | M |

### 4.7 Voting and Ballots

| ID | Requirement | Pri |
|---|---|---|
| FR-7.1 | Each player receives an upvote pool (and optional downvote pool) per round, and distributes points across other players' songs using + and − controls. | M |
| FR-7.2 | A player cannot vote on their own songs. Their own songs are visibly marked "yours" and have no vote controls. | M |
| FR-7.3 | A per-song cap limits the points on any single track. If there are fewer votable songs than expected, the cap rises automatically: `cap = max(adminCap, ceil(pool / votableSongs))`, where `votableSongs` is the number of songs that voter is allowed to score. | M |
| FR-7.4 | A player can leave a comment on each song. Comments are visible only to the song's submitter and others after the reveal, or anonymously during voting, according to the league setting. | M |
| FR-7.5 | A ballot can be saved as a draft any number of times and then submitted as final. Submitting locks it: a final ballot cannot be changed or submitted again. | M |
| FR-7.6 | At the voting deadline, a saved draft is automatically submitted as the final ballot, as it stands, with any unspent points simply not given. | M |
| FR-7.7 | The ballot shows the points remaining in each pool. The submit button stays disabled until every point is spent or no song can take more (FR-7.15), and next to it a helper line says how many up points and how many down points are still unspent. | M |
| FR-7.8 | Default: missing the voting deadline has no scoring penalty. Points left unspent in a draft when voting closes are simply not given. | M |
| FR-7.9 | Competitive Mode: a player who has not spent all required upvotes and downvotes forfeits all upvotes their own songs earned that round. Downvotes against them still count. | L |
| FR-7.10 | Only a member who submitted at least one song in the round can vote (FR-3.5). Everyone else in the league can listen, and is told why there are no vote controls. | M |
| FR-7.11 | From one voter a song receives up points or down points, never both. | M |
| FR-7.12 | Ballots are private. No response contains another person's ballot, whoever asks and whatever the phase, until results exist. | M |
| FR-7.13 | The down-vote cap follows the same auto-adjust rule as the upvote cap, using the down-vote pool: `max(perSongCap, ceil(downvotePool / votableSongs))`. Without downvotes it is zero. | M |
| FR-7.14 | A ballot is checked in full, and every problem is reported: a song that is not the voter's to score, an unknown song, points in both directions, a song over its cap, a pool overspent, a comment that is too long. Submitting as final is also refused while points are unspent and some song could still take them (FR-7.15). | M |

| FR-7.15 | **Every point must be spent to submit, unless no song can take more.** The submit button is released when all of the up pool and all of the down pool are spent, or when every song a voter may score is full: at its cap, holding points in the other direction (FR-7.11), or the voter's own. The league's caps are never raised to make spending everything possible. A voter with no song to score can submit an empty ballot. A draft may be saved with points unspent. Found on the first phone run: with 3 players, a pool of 10, a cap of 5 and one down point, the two songs cannot take the down point as well, so the old rule left the ballot impossible to submit. | M |
| FR-7.16 | A submitted ballot is locked. Neither the app nor the server accepts a change or a second submission. | M |

### 4.8 Scoring and Standings

| ID | Requirement | Pri |
|---|---|---|
| FR-8.1 | A song's round score is `max(0, upvotes − downvotes)`. | M |
| FR-8.2 | With multiple songs per player, each song is scored individually and a player's round score is the sum. | M |
| FR-8.3 | A song's score percentage is its score divided by the most it could have scored: the sum, over every other member who submitted a song, of the most that member could give one song (their `effectiveCap`, FR-7.3, which depends on how many songs they could score). Absentees are in the sum, because they could have voted. A player's round percentage is their round score over the sum of their songs' maximums. Shown as a whole percent, rounded. Resolves Open Question 1. | M |
| FR-8.4 | The league leaderboard ranks players by cumulative net points. It also displays an overall percentage: cumulative net points divided by the sum of per-song maximums across completed rounds. | M |
| FR-8.5 | **Tiebreakers**, in order, for players with the same score: the most different people who gave their songs up points; then the fewest down points received; then down points from the fewest different people; then the earliest submission. Players still level share a rank (1, 1, 3). Set by the league owner. | M |
| FR-8.6 | The round winner is the submitter with the highest round score, using the same tiebreakers. | M |
| FR-8.7 | **The league champion** is declared when the final round has been revealed: the leader of the league standings, or everyone sharing first place when level on the league tiebreakers (FR-8.9). Nobody is declared if nobody scored. Until then the standings show the current leader without declaring a winner. | M |
| FR-8.8 | **Absentees are disqualified from the ranking.** A member who submitted a song but has no final ballot once voting has closed and drafts have been finalized (FR-7.6) is an absentee. They still see their songs' scores and the reveal, but are left out of the standings for that round and have no rank. Anyone with a ballot is ranked, including one whose draft was finalized at the deadline with points unspent. A saved draft counts as a ballot only if it gives at least one point or comment; an empty one does not. A member with no votable songs is not an absentee. The votes an absentee's songs received still count for the voters who gave them. This is separate from Competitive Mode (FR-7.9). | M |
| FR-8.9 | **Tiebreakers in detail** (FR-8.5). *Different people who gave up points* counts each person once, however many of a player's songs they scored, and does not count someone who only gave down points or a comment. *Down points* are the total down points on the player's songs, and *people who gave down points* is how many different people gave them. *Earliest submission* is the earliest time any of the player's songs in that round was submitted. For the league standings the same first three are taken over every counted round, counting each person once across the whole league. There is no league-wide earliest submission, so players level after those three share a rank and, if first, share the title. | M |
| FR-8.10 | **Absent rounds add nothing to the leaderboard** (FR-8.8). A round a player was absent from contributes neither points nor possible points to their cumulative score and percentage, so it neither helps nor hurts the percentage. They stay on the leaderboard for rounds they were not absent from, and the leaderboard shows how many rounds they missed. | M |
| FR-8.11 | **One winner per round.** The round winner is the first-ranked player (FR-8.6) with a score above zero. An absentee never wins, even with the most points (FR-8.8). The tiebreakers include the earliest submission, so a shared first place needs identical submission times; only then is one chosen by a fixed pseudo-random pick seeded with the league and round, so it is the same every time results are rebuilt. A round where nobody scored has no winner, and King of the Hill falls back to its automatic theme. The winner is recorded on the round as `winnerUserId` when results are computed (FR-4.4). | M |
| FR-8.12 | **Round leaderboards are stored.** Each round's results, with its ranking, absentees listed last, winner, and every voter's points and comments, are stored when the round is revealed (FR-9.6) and kept for the life of the league. The league standings are built from them. | M |
| FR-8.13 | **Top 3 are highlighted** on the round leaderboard and the league standings: ranks 1 to 3, including everyone who shares one of those ranks. | M |
| FR-8.14 | **League complete.** When the final round has been revealed the league is complete: the standings are shown as final, the champion or champions are declared on the league home and the standings screen (FR-8.7), and every member sees them. | M |

### 4.9 Reveal

| ID | Requirement | Pri |
|---|---|---|
| FR-9.1 | When voting closes, the round becomes Revealed and shows, for each song: submitter, submitter comment, points received, percentage, and each voter's points and comment. | M |
| FR-9.2 | Reveal is presented as a guided walkthrough (one song at a time) with an option to jump to a full results table. | S |
| FR-9.3 | The leaderboard updates atomically with the reveal. | M |
| FR-9.4 | A revealed round stays permanently playable in-app as an archive. | M |
| FR-9.5 | Live running tally after submitting your own ballot, for leagues of 6 or more players, admin-enabled. | L |
| FR-9.6 | **Results are computed once voting has closed**, from the final ballots (after drafts are finalized, FR-7.6), and stored with the round. They are built the first time anyone reads results for a revealed round, and rebuilt from raw votes by an admin-only recompute (FR-9.7). Until the scheduler exists (Milestone 5) there is no other trigger. Computing is safe to repeat and gives the same results. | M |
| FR-9.7 | **Admin recompute.** A league admin can rebuild a round's results, or every revealed round's, from the raw ballots. It rewrites the stored results and each round's `winnerUserId`, and the leaderboard follows because it is always built from the stored results. | M |
| FR-9.8 | **Who sees what.** Results of a round are visible to league members once the round is Revealed, and to nobody before: not the owner, not admins. They show every song's submitter and comment, and every voter's points and comment on each song. Ballots stay private until then (FR-7.12). The reveal also shows a member their own ballot back. | M |
| FR-9.9 | **People who have left.** A member who leaves or is removed keeps the songs they submitted and the ballots they cast: both still count for everyone else's scores. Results keep the display name the person had when results were first computed, and show "Former member" if there was none. They are not listed on the league standings once they are no longer a member, and if one of them won a round, King of the Hill falls back to its automatic theme (FR-4.6). | M |

### 4.10 Notifications and Sharing

| ID | Requirement | Pri |
|---|---|---|
| FR-10.1 | The league home screen shows who has and has not submitted and voted (names only for status, not content), and the time remaining. Admin-configurable: show only counts. | M |
| FR-10.2 | A "copy reminder" button generates a ready-to-paste message for a group chat, with a deep link to the round. | M |
| FR-10.3 | Email reminders via a free-tier email sender for new round, 24 hours before deadline, and results ready. | S |
| FR-10.4 | Web push for installed PWAs. Note that iOS supports it only when the PWA is added to the home screen. | L |
| FR-10.5 | Admins are told of a new join request by email or push notification (the waiting count on the home screen is FR-1.8). | L |

## 5. Non-Functional Requirements

| ID | Requirement |
|---|---|
| NFR-1 | **Anonymity enforced server-side.** The API must never return submitter IDs, comments (when hidden), or other players' ballots for a round before its reveal. This is tested explicitly. The client never reads Firestore directly. |
| NFR-2 | **Cost.** Steady-state cost is zero within free tiers. Cloud Run is configured with min instances 0 and a conservative max instances value (for example 2), plus a billing budget alert. |
| NFR-3 | **YouTube compliance.** Use the official IFrame Player and Data API only. Keep the player visible. Cache metadata only as the API terms allow, and display YouTube branding and links as required. Verify the current YouTube API Services Terms before launch. |
| NFR-4 | **Quota.** Metadata lookups cost about 1 unit each against the default 10,000-unit daily quota. Avoid `search.list`, which has its own 100-call daily bucket. |
| NFR-5 | **Performance.** Pages load in under 3 seconds on a mid-range phone on 4G. A cold start of a few seconds on first request is acceptable. |
| NFR-6 | **Security.** HTTPS only. Unguessable tokens (at least 128 bits). Hashed storage of device and recovery tokens. Rate limiting on join, submit, and vote endpoints. |
| NFR-7 | **Privacy.** Store only display names and, if email reminders are enabled, an email address. Provide a way to delete a user and their data on request. |
| NFR-8 | **Accessibility.** Keyboard operable, sufficient color contrast, labeled controls, and respect for reduced-motion settings. |
| NFR-9 | **Reliability.** Phase transitions, ballot submission, and score computation use Firestore transactions. Scores are recomputable from raw votes. |
| NFR-10 | **Portability.** All provider-specific code (YouTube) sits behind the `MusicProvider` interface. |
| NFR-11 | **Public repository hygiene.** No secrets, real user data, or real cloud identifiers are committed. Secret scanning and push protection are enabled. CI uses `pull_request` triggers only. |
| NFR-12 | **Join-request hygiene.** Accounts whose requests expire or are never decided, and expired request records, are purged some time after expiry by the scheduled tick (Milestone 5). Until then they hold only a display name and are invisible to everyone but the requester and league admins. |

## 6. Architecture

### 6.1 Components

- **Web client:** React + Vite PWA. Talks only to the SoundOff API.
- **API server:** Node.js with Fastify on Cloud Run. Handles auth, league logic, YouTube metadata lookups, anonymity filtering, and scoring.
- **Firestore:** the system of record, reachable only from the server.
- **Cloud Scheduler:** calls `POST /internal/tick` every 5 minutes with an OIDC-authenticated request. The tick advances due phases, auto-submits saved ballots, and queues reminders.
- **YouTube Data API:** `videos.list` for metadata and embeddability.
- **YouTube IFrame Player API:** client-side playback.

### 6.2 MusicProvider interface

```ts
interface MusicProvider {
  id: 'youtube';
  parseUrl(input: string): { trackId: string } | null;
  getMetadata(trackId: string): Promise<TrackMeta>;      // title, artist, duration, thumbnail, embeddable
  isPlayable(meta: TrackMeta, region?: string): boolean;
  playbackAdapter: 'youtube-iframe';                     // client-side adapter key
}
```

Each submission stores `provider` and `trackId`. In v1 a league's rounds all use YouTube.

### 6.3 Data Model

| Collection | Key fields |
|---|---|
| `app/config` | ownerUserId, createdAt. Exists once the app owner has been created |
| `users/{userId}` | displayName, createdAt, recoveryHash. Sub-collections: `memberships/{leagueId}` (joinedAt) and `requests/{leagueId}` (the person's own view of a join request: status, createdAt, expiresAt) |
| `deviceTokens/{hash}`, `recoveryTokens/{hash}` | userId, createdAt. The key is an HMAC-SHA-256 of the token using a server secret, so the token itself is never stored |
| `leagues/{leagueId}` | name, createdAt, createdBy, inviteToken (null when revoked), settings. Sub-collections: `members/{userId}` (role owner/admin/member, displayName, joinedAt) and `joinRequests/{userId}` (displayName, status pending/approved/blocked, createdAt, expiresAt, decidedAt, decidedBy) |
| `inviteTokens/inv-{token}` | leagueId. Looks up a league from an invite link |
| `rounds` | id, leagueId, index, theme {title, description}, themeSetBy (admin, winner or automatic), winnerUserId (set at reveal, used by King of the Hill), phase, deadlines {submissionEnd, votingEnd}, playlistOrder (array of submission IDs, set at voting open), voidedReason |
| `submissions` | id, roundId, userId, provider, trackId, meta, artist, comment, createdAt |
| `ballots` | id, roundId, userId, status (draft/final), updatedAt, finalizedAt |
| `votes` | ballotId, submissionId, upPoints, downPoints, comment |
| `results` | roundId, per-submission totals, percentages, per-player round scores (derived, recomputable) |
| `standings` | leagueId, per-player cumulative stats (derived, recomputable) |

Submissions store the `userId` server-side, but the API serializes submissions through a visibility filter keyed on the round phase and the requester.

### 6.4 Core API surface (v1)

All paths are under `/api`. Public (no sign-in):

- `POST /setup` (only while a setup code is configured), `GET /invites/:token`, `POST /invites/:token/requests`, `POST /recover`

Signed in:

- `GET /me`, `POST /me/recovery`, `POST /me/signout`
- `POST /leagues`, `GET /leagues/:id`, `PATCH /leagues/:id`
- `POST /leagues/:id/invite/regenerate`, `DELETE /leagues/:id/invite`
- `GET /leagues/:id/requests`, `POST /leagues/:id/requests/:userId/approve`, `POST /leagues/:id/requests/:userId/block`
- `GET /leagues/:id/blocked`, `POST /leagues/:id/blocked/:userId/unblock`
- `GET /leagues/:id/members`, `DELETE /leagues/:id/members/:userId` (optionally `?block=true`), `PUT /leagues/:id/members/:userId/role`, `POST /leagues/:id/leave`

Planned (later milestones):

- `POST /leagues/:id/launch` (admins, once: lays out every round from a start instant), `GET /leagues/:id/rounds`
- `PATCH /leagues/:id/rounds/:index/theme`, `POST /leagues/:id/rounds/:index/advance`, `POST /leagues/:id/rounds/:index/extend`
- `GET /leagues/:id/rounds/:n/submissions/mine`, `POST /leagues/:id/rounds/:n/submissions`, `PUT` (swap) and `PATCH` (comment, artist) `/leagues/:id/rounds/:n/submissions/:submissionId`
- `GET /rounds/:id/playlist` (phase-gated)
- `PUT /rounds/:id/ballot` (draft), `POST /rounds/:id/ballot/submit`
- `GET /leagues/:id/rounds/:n/results` (members, revealed only), `GET /leagues/:id/standings` (members), `POST /leagues/:id/rounds/:n/results/recompute` and `POST /leagues/:id/results/recompute` (admins)

Not under `/api`: `GET /api/health` (health check) and `POST /internal/tick` (scheduler only, Google-signed token).

### 6.5 Environments and Delivery

- Two Google Cloud projects or two Cloud Run services: `dev` and `prod`, separate Firestore databases.
- Source in a public GitHub repo. CI (GitHub Actions) runs lint, type check, and tests. Deployment to Cloud Run happens from `main` only, using Workload Identity Federation (no stored Google keys).
- Secrets (YouTube API key, token signing keys) in Secret Manager. Local development uses a git-ignored `.env` based on `.env.example`.
- Firestore emulator for local development and automated tests.

## 7. Scoring Reference

Let `P` be the upvote pool, `D` the downvote pool (optional), and `C` the admin per-song cap.

1. For each voter, `votableSongs` is the number of submissions in the round not belonging to them.
2. `effectiveCap = max(C, ceil(P / votableSongs))`. If downvotes are enabled, the same rule applies to the downvote cap.
3. A voter's allocations must satisfy: sum of up points is at most `P`, sum of down points is at most `D`, and each song receives at most `effectiveCap` up points.
4. Song net score is `max(0, sum(up) − sum(down))`.
5. Round score for a player is the sum of net scores of their songs.
6. Leaderboard total is the sum of round scores over revealed rounds, leaving out rounds the player was absent from (FR-8.10).
7. A song's maximum score is the sum of `effectiveCap` over every other member who submitted; the percentage is score over maximum (FR-8.3).
8. Players are ranked by score, then most different people who gave up points, then fewest down points, then down points from the fewest people, then earliest submission; players still level share a rank (FR-8.5, FR-8.9).

**Edge cases to test:** a round with exactly 3 players; a player with several songs (their votable count differs from other voters'); a voter who submits an empty ballot; a draft auto-submitted at the deadline; a member removed mid-league; a tie for first place.

## 8. Risk Register

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | Embedded YouTube playback pauses when the phone locks or the browser is backgrounded (especially on iOS). | High: hurts the "listen on a drive" use case. | Spike S1 tests this on real devices. Fallback: "Open on YouTube" per track, and the later host-only playlist export. |
| R2 | Embedding disabled or region-blocked for popular music videos. | Medium | Check `embeddable` and region restrictions at submission. Handle runtime errors by skipping and linking out. |
| R3 | YouTube API terms or quota changes. | Medium | Keep usage to `videos.list`. Re-verify terms before launch. Cache metadata for the life of the round. |
| R4 | Identity loss (cleared cookies) without a recovery path. | Medium | Recovery link (FR-1.3). Admins can re-issue access by removing and re-inviting, with manual merge deferred. |
| R5 | Anonymity leak through an API response or a debug endpoint. | High: breaks the core game. | Central visibility filter, automated tests for every endpoint across all phases. |
| R6 | Double-firing of transitions (scheduler plus manual). | Medium | Idempotent, transactional transitions using a phase version field. |
| R7 | Friends forget to play, and the game dies. | High (social) | Reminders (FR-10), clear status view, sensible default deadlines, admin tools. |
| R8 | Accidental cloud cost. | Low | Max instances cap, budget alert, no paid APIs. |
| R9 | Secret or real user data committed to the public repo. | High | `.gitignore`, secret scanning and push protection, pre-commit scanner, rules in `CLAUDE.md`, rotate on leak. |

## 9. Notes on the Deferred YouTube Export

Creating real YouTube playlists needs OAuth and sensitive scopes. Creating a playlist costs about 50 quota units plus about 50 per item, which fits the default daily quota easily. The harder part is OAuth: apps left in Google's "Testing" status may have refresh tokens that expire after a short period (reported as about 7 days), which would break unattended automation. If we build the export, it should be a manual, host-initiated action, performed while the host is signed in, and the playlist's ownership and visibility on YouTube should be documented to players. Verify current OAuth policy before building.

## 10. Development Plan

Estimates assume one developer working part-time (roughly 8 to 10 hours per week). Adjust as needed.

### Milestone 0: Spikes and Setup (about 1 week)

- **S1 Playback spike:** a static page playing a queue of 5 video IDs with the IFrame API. Test on iOS Safari, iOS home-screen PWA, Android Chrome, and desktop. Record what happens on screen lock, tab switch, and app switch. Test autoplay and queue advance.
- **S2 Embeddability spike:** call `videos.list` for about 30 varied tracks (official videos, lyric videos, Topic channels, live versions, region-blocked ones) and measure how many are embeddable and playable.
- **S3 Deploy spike:** "hello world" container on Cloud Run with a Firestore read and write, plus a Cloud Scheduler call to a protected endpoint.
- Repository hygiene: secret scanning and push protection on, branch protection on `main`, pre-commit secret scanner, `CLAUDE.md`, CI skeleton, two environments.
- Monorepo skeleton (`web/`, `server/`, `shared/`), TypeScript project structure, linting, formatting.
- **Exit criteria:** a written go/no-go on R1 and R2 and the chosen fallback behavior.

### Milestone 1: Identity, leagues and join approval (about 3 weeks)

- Data layer: `list` and `delete` added to the database interface and its contract tests. Done.
- Accounts: device-token cookie sessions, recovery links, sign-out, and the one-time owner setup. Done on the server.
- Leagues: creation policy, settings validation, invite create, regenerate and revoke. Done on the server.
- **Join approval:** requests, admin approve and block, 30-day expiry, unblock, remove-and-block. Done on the server.
- Members and roles: list, promote, demote, remove, leave. Done on the server.
- App shell: routing, PWA icons and manifest, home screen (my leagues, my requests, the waiting-requests badge).
- Screens: owner setup, join (invite) page with request status, league admin panel (requests, blocked, members, invite link, settings), recovery.
- **Exit criteria:** the owner sets up the app, creates a league and shares the link. A second browser asks to join and sees "waiting". The owner approves it in the admin panel and the second browser gets in. A request left 30 days expires. A blocked person is kept out. An account can be recovered on a new browser.

### Milestone 2: Rounds and Submissions (about 2 weeks)

- **Launch and auto-schedule:** an admin launches a league by choosing a start date and time. All rounds are generated back to back from it: each runs its submission phase (`submissionDays`), then its voting phase (`votingDays`), and the next round opens as soon as the previous round's voting closes. Times are stored as UTC instants.
- Round list, theme editor (editable until the round opens), preset theme library, manual deadline extension.
- **King of the Hill theme style** (FR-4.4, FR-4.6): the setting, the rule for who may edit which theme and when, and the automatic preset fallback. Tested with an injected winner; real winners arrive with scoring in Milestone 4.
- Phase state machine with manual advance and extend, and tests for idempotency.
- `MusicProvider` (YouTube): URL parsing, metadata, embeddability, duration rule. The API key lives in Secret Manager; tests and local development use a fake provider.
- Submission screen with validation, hard duplicate block, soft warnings, comment, edit and swap.
- Visibility filter v1 and the first anonymity tests.
- Issue list: `docs/issues/milestone-2.md`.
- **Exit criteria:** a full submission phase works for 5 test users, and no endpoint leaks submitter identity.

### Milestone 3: Playlist and Voting (about 2 to 3 weeks)

- Seeded shuffle persisted at voting open.
- Listening and voting screen: IFrame player, tracklist, error skipping, link-out fallback.
- Ballot UI with pools, caps (including auto-adjust), comments, draft and final states.
- Ballot validation on the server, with auto-submit logic.
- **Exit criteria:** 5 test users complete a voting phase on phones, with correct validation and no ability to vote on their own songs.

### Milestone 4: Scoring, Reveal, Leaderboard (about 2 weeks)

- Results computation and the scoring reference in Section 7, including recording each round's winner (`winnerUserId`) at reveal so King of the Hill can use it, with unit tests for every listed edge case.
- Reveal walkthrough and full results table.
- Leaderboard, tiebreakers, percentages, round archive.
- Recompute tool (admin-only) to rebuild results and standings from raw votes.
- **Exit criteria:** a simulated 12-player, 6-round league produces results matching a hand-calculated spreadsheet.

### Milestone 5: Scheduler, Status, Reminders (about 1 to 2 weeks)

- `/internal/tick`, auto phase advance, auto-submit of ballots, void handling.
- Participation status view and the "copy reminder" button.
- Email reminders if included (FR-10.3).
- Cost guardrails: max instances, budget alert, rate limits.
- **Exit criteria:** a league with short deadlines runs unattended through a whole round.

### Milestone 6: Hardening and Private Beta (about 2 weeks)

- Full anonymity test matrix across all endpoints and phases.
- Accessibility pass and mobile polish.
- Error monitoring and structured logging (Cloud Logging).
- Real-world beta with one friend group over 2 to 3 rounds. Collect feedback and fix issues.
- Verify YouTube API Services Terms compliance and finalize the privacy note.
- **Exit criteria:** a complete real round played end to end by friends, with no data corrections needed.

**Total:** about 13 to 15 weeks part-time to a beta-ready v1 (Milestone 1 grew by about a week for join approval).

### Post-v1 Backlog (priority order, tentative)

1. Accelerated and Speedy pacing
2. Theme-as-you-go
3. Competitive Mode
4. "Previously played" warnings
5. Web push notifications
6. Host-only YouTube playlist export
7. Hard artist-duplicate blocking
8. Live running tally
9. Spotify and Apple Music providers (one provider per round)

## 11. Testing Strategy

- **Unit tests:** scoring, cap auto-adjust, tiebreakers, URL parsing, state machine.
- **Integration tests:** API against the Firestore emulator, including the anonymity matrix (every endpoint, every phase, every role).
- **End-to-end tests:** Playwright flows for join, submit, vote, and reveal, using a stubbed YouTube Data API.
- **Device testing:** manual checks of playback on real phones at the end of M0 and M3.
- **Simulation:** a script that generates a multi-round league with random votes to compare against an independent calculation.

## 12. Open Questions

1. ~~Confirm the score percentage definition (FR-8.3).~~ Decided: see FR-8.3.
2. ~~Should a final ballot remain editable until the deadline, or lock on submit?~~ Decided: it locks on submit, and every point must be spent first (FR-7.5, FR-7.15, FR-7.16).
3. What is the default maximum song duration? (Proposed: 10 minutes.)
4. Should the participation view show names of who has not yet submitted or voted, or counts only? (Default: names, with an admin option for counts only.)
5. Is email reminder support wanted in v1, or is the copy-to-group-chat button enough to start?
6. Do you want a single global display name or per-league display names by default? (Proposed: global with optional per-league override.)
7. How long should a league's invite link remain valid by default? (Proposed: until revoked.)
