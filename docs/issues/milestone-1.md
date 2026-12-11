# Milestone 1: Identity, leagues and join approval — Issue List

Ready to turn into GitHub issues with `python3 scripts/create-issues.py docs/issues/milestone-1.md`.
Issues M1-1 to M1-8 describe work already done in the first Milestone 1 pull request (server side). M1-9 to M1-13 are the screens and the end-to-end check.

**Suggested labels:** `milestone:1`, `area:web`, `area:server`, `area:docs`, `type:feature`, `type:security`

**Public repo reminder:** never put real project IDs, URLs, tokens, or people's names in issues or commits.

---

## M1-1: Requirements for join approval

**Labels:** `milestone:1`, `area:docs`
**Refs:** FR-1.1 to FR-1.15, FR-2.1, FR-10.5, NFR-12

**Tasks**
- [x] Add FR-1.7 to FR-1.15 (join requests, admin review, 30-day expiry, blocking, first account, league creation policy, rate limits, sign-out)
- [x] Update the data model, API list, and Milestone 1 plan in `docs/requirements.md`

**Acceptance criteria**
- The requirements describe the whole flow: invite link, pending request, admin approve or block, expiry after 30 days

---

## M1-2: Database interface: list and delete

**Labels:** `milestone:1`, `area:server`
**Refs:** NFR-9

**Tasks**
- [x] Add `delete` and `list` (and transactional `delete`) to the `Db` interface, the in-memory model, and the Firestore implementation
- [x] Extend the shared contract suite so both implementations are tested the same way
- [x] Keep the in-memory model's conflict detection correct across deletes

**Acceptance criteria**
- The contract tests pass in memory and against the Firestore emulator (CI job "Emulator tests (Firestore)")

---

## M1-3: Shared rules: names, league settings, join-request expiry

**Labels:** `milestone:1`, `area:server`, `area:web`
**Refs:** FR-1.9, FR-2.2

**Tasks**
- [x] Display-name and league-name cleaning and validation (Unicode-aware length, no control or invisible characters, no angle brackets)
- [x] League settings: defaults, limits, and validation that reports every problem
- [x] Join-request status, the 30-day lifetime, and the exact expiry rule
- [x] Response types shared by the server and the web app

**Acceptance criteria**
- Unit tests cover the boundaries, including the exact moment a request expires

---

## M1-4: Accounts, device cookies, recovery, sign-out

**Labels:** `milestone:1`, `area:server`, `type:security`
**Refs:** FR-1.2, FR-1.3, FR-1.15, NFR-6

**Tasks**
- [x] Device tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production); only an HMAC hash is stored
- [x] Recovery tokens: shown once, regenerating invalidates the old one, usable on a new browser
- [x] Sign-out removes the device token
- [x] Origin check for state-changing requests, and per-address rate limits on public endpoints
- [x] The server refuses to start in production without a strong `TOKEN_HASH_PEPPER`

**Acceptance criteria**
- No plaintext token appears in stored data, and a stolen database copy cannot sign anyone in

---

## M1-5: Owner setup

**Labels:** `milestone:1`, `area:server`, `area:docs`, `type:security`
**Refs:** FR-1.12

**Tasks**
- [x] `POST /api/setup` with a one-time code from Secret Manager; works once; rate limited; absent when no code is configured
- [x] Deploy workflow passes the code as a secret environment variable
- [ ] Create the `owner-setup-token` secret and grant the runtime account access (`docs/owner-setup.md`)
- [ ] Setup screen in the web app (M1-12)

**Acceptance criteria**
- Two simultaneous setup attempts create exactly one owner
- After setup, the endpoint refuses even with the right code

---

## M1-6: Leagues and invite links

**Labels:** `milestone:1`, `area:server`
**Refs:** FR-1.1, FR-1.5, FR-1.13, FR-2.1 to FR-2.3

**Tasks**
- [x] Create, read, and update a league, with settings validation
- [x] League creation policy: app owner only (default) or any approved member
- [x] Invite create, regenerate, and revoke; the old link stops working at once
- [x] Members see the league; only admins see the invite link; non-members get "not found"

**Acceptance criteria**
- A person with only a pending request can never create a league, under either policy

---

## M1-7: Join requests and approval

**Labels:** `milestone:1`, `area:server`
**Refs:** FR-1.7 to FR-1.11

**Tasks**
- [x] Requesting through an invite link creates a pending request and a new account; it grants no access
- [x] Admin list of pending requests (oldest first, expired ones hidden), and a waiting count
- [x] Approve and block; repeating a decision is harmless; contradicting one is a conflict
- [x] 30-day expiry: expired requests cannot be decided, the person sees "expired" and may ask again
- [x] Blocked people see a neutral "declined"; the blocked list; unblock; remove-and-block
- [x] Concurrent decisions end in a consistent state

**Acceptance criteria**
- A request exactly 30 days old is expired; one a millisecond younger is not
- An approve and a block racing each other leave exactly one result

---

## M1-8: Members and roles

**Labels:** `milestone:1`, `area:server`
**Refs:** FR-1.5, FR-2.1

**Tasks**
- [x] List members (owner, then admins, then members)
- [x] Promote and demote (owner only); remove (admins; only the owner removes admins); leave (not the owner)

**Acceptance criteria**
- The owner can never be removed or demoted, and nobody can leave a league leaderless

---

## M1-9: App shell and home screen

**Labels:** `milestone:1`, `area:web`
**Refs:** FR-2.5, FR-1.8, FR-1.4
**Depends on:** server work above

**Tasks**
- [ ] Routing (home, join, league, admin panel, recovery, setup) with single-page fallback and the service-worker exclusions
- [ ] Home screen from `GET /api/me`: my leagues, my pending, declined and expired requests, a "create a league" action when allowed, and the waiting-requests badge for admins
- [ ] Sign-in state handling: signed out sees a short explanation and the recovery option
- [ ] PWA icons and manifest so the app can be installed
- [ ] Mobile-first layout, keyboard and screen-reader support, light and dark themes

**Acceptance criteria**
- Works on a phone and a desktop browser, and never shows content from a league the person is not in

---

## M1-10: Join page and request status

**Labels:** `milestone:1`, `area:web`
**Refs:** FR-1.1, FR-1.7, FR-1.9, FR-1.10
**Depends on:** M1-9

**Tasks**
- [ ] Invite page: league name, a name field with live validation, and a clear "your request will be reviewed" message
- [ ] After sending: a status page (waiting, member, not approved, expired) that refreshes, and the one-time recovery link with a "save this" prompt
- [ ] Neutral wording for blocked people; never say "blocked"

**Acceptance criteria**
- A person who closes the tab and returns later can see their request's status from the home screen

---

## M1-11: League admin panel

**Labels:** `milestone:1`, `area:web`
**Refs:** FR-1.5, FR-1.8, FR-1.10, FR-2.2
**Depends on:** M1-9

**Tasks**
- [ ] Waiting requests with name, age, and time left; approve and block buttons with undo-friendly confirmation
- [ ] Blocked list with unblock
- [ ] Members list with promote, demote, remove, and remove-and-block (as the role allows)
- [ ] Invite link: copy, regenerate, revoke, and a ready-to-paste share message
- [ ] League name and settings editor with the server's validation messages

**Acceptance criteria**
- Everything an admin can do is available on a phone, and role limits are reflected in what is shown

---

## M1-12: Owner setup and recovery screens

**Labels:** `milestone:1`, `area:web`
**Refs:** FR-1.3, FR-1.12, FR-1.15
**Depends on:** M1-9

**Tasks**
- [ ] `/setup`: the one-time code and a display name; shows the recovery link once
- [ ] `/recover/<token>`: signs the browser in, and explains what happened
- [ ] Account area: regenerate the recovery link, and sign out

**Acceptance criteria**
- Recovery works on a different browser, and the old link stops working after regenerating

---

## M1-13: End-to-end check and milestone exit

**Labels:** `milestone:1`, `area:web`, `area:server`
**Depends on:** M1-9 to M1-12

**Tasks**
- [ ] Browser test: owner setup, create league, second browser requests, owner approves, second browser is in
- [ ] Browser test: block, unblock, expiry, and recovery paths
- [ ] Run it on the deployed dev service with a real phone and a desktop
- [ ] Update `docs/requirements.md` and `CLAUDE.md` for anything that changed

**Acceptance criteria**
- The Milestone 1 exit criteria in `docs/requirements.md` all pass on the deployed service
