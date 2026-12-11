# Milestone 0 decision: go or no-go for Milestone 1

**Issue:** M0-9 **Refs:** R1, R2, R3, R6, R8, Section 12 of `docs/requirements.md`
**Date:** 2026-12-10
**Status:** DRAFT. Decisions below are proposed. The project owner confirms or changes them.

> Real project IDs, service URLs, and account details are deliberately left out of this file (public repository).

## Recommendation

**GO for Milestone 1.** The assumptions the plan rested on held up in testing, the deployment and scheduling
pipeline works end to end, and the problems found were all fixable. Five items are carried forward as follow-ups,
none of which blocks starting Milestone 1 (see "Carried forward").

## What was tested and what it showed

| Spike | Question | Result |
| --- | --- | --- |
| S1 playback (M0-4) | Does in-app YouTube playback work well enough for a listening game? | **Yes, with one firm limit.** Embeds play from real HTTPS origins (GitHub Pages and the deployed Cloud Run service). Playback pauses within about 0.1 s whenever the page is hidden (screen lock, app switch, tab switch), tested on Android Firefox. YouTube's developer policy also prohibits background play for API clients. A screen wake lock keeps the screen on, and a full 3:52 track played and auto-advanced with a 1-minute screen timeout. |
| S2 metadata (M0-5) | Can submissions be validated, and how often will links be rejected? | **Tooling works; the failure rate is not yet known.** Link parser, `videos.list` client, and assessment rules are built and tested. 11 of 12 sample videos passed (the one rejected was a 22-minute control, correctly refused by the 10-minute limit). The API's `embeddable` flag matched real playback on every real origin (12 of 12). No genuinely non-embeddable video was in the sample. One lookup costs about 1 quota unit. |
| Infra (M0-6) | Can the project run on free tiers with cost guardrails? | **Yes.** Dev environment built per `docs/infra.md`: separate projects, Firestore in `us-east1`, secrets in Secret Manager, service accounts without keys, budget alert. |
| S3 deploy (M0-7) | Can pushes to `main` deploy safely with no stored credentials? | **Yes.** Workload Identity Federation limited to this repository (by numeric ID) and the `main` branch, a least-privilege deployer account, min 0 and max 2 instances, secrets attached from Secret Manager. Cold start measured at about 2.3 s; warm requests 55 to 80 ms. |
| S3 data and tick (M0-8) | Do Firestore access and an authenticated scheduled endpoint work, and are duplicate ticks harmless? | **Yes.** Cloud Scheduler's real token is verified (audience and service account). Repeat deliveries in one 5-minute window changed nothing, and each new window added exactly one, against real Firestore. The same tests run against an in-memory model and the Firestore emulator. |

## Decisions

| # | Decision | Rationale | Status |
| --- | --- | --- | --- |
| D1 | Playback is **in-app with the YouTube IFrame Player, foreground only**. The product is "listen with the app open and the screen on", which matches how voting works. | Background play is not possible in practice and is not allowed for API clients. Foreground playback with the wake lock works. | Proposed |
| D2 | Use the **Screen Wake Lock** while a track plays, and detect refusal or lack of support (including battery saver) and tell the player. | Confirmed to hold the screen on for a full track on Android Firefox. Chrome and iOS still to be checked. | Proposed |
| D3 | **Defer the host-only "export to a YouTube playlist" to after v1.** Keep a per-track "Open on YouTube" link as the fallback. | The main reason for it was background listening, which D1 and D2 address for the core flow. Export needs OAuth, which adds setup and fragility. Revisit after the first real league. | Proposed |
| D4 | **Validate at submission** with the link parser and `videos.list` (embeddable, public, not live, within the length limit), and **always keep the playback-time skip** with a visible notice. Do not treat `embeddable: true` as a guarantee. | The flag matched everywhere we tested, but only 12 videos, none non-embeddable, so the failure side is unproven. | Proposed |
| D5 | Handle **regional restrictions as a league setting** (the countries members live in), checked at submission. Without it, show a warning only. | "Topic" uploads were allowed in only about 116 to 123 regions, so results depend on the viewer's country. | Proposed |
| D6 | **Hosting stays Cloud Run (`us-east1`) plus Firestore plus a 5-minute scheduler tick.** | Everything works inside free tiers. The tick keeps an instance warm, so the 2.3 s cold start is rare. | Proposed |
| D7 | Develop on `localhost` (never an IP address), and test on phones against the deployed HTTPS dev service. | Embeds failed from IP-address origins and worked from `localhost` and HTTPS hostnames. | Proposed |
| D8 | The health check is `/api/health`, internal endpoints live under `/internal` and verify a Google-signed token, and the server refuses to register routes ending in `z`. | Cloud Run reserves some paths ending in `z` (found when `/healthz` returned a Google 404). | Done in code |

## Requirement and plan changes to make (in `docs/requirements.md`)

- [ ] **FR-6.8 (new, Should):** request a screen wake lock while a track plays; if it is refused or unsupported, tell the player to keep the screen on.
- [ ] **FR-6.9 (new, Should):** show a loading state while a track starts. Start times varied from about 0.5 s to 13 s in testing.
- [ ] **FR-5.3 and FR-5.5:** distinguish blockers (not embeddable, private, live, too long, blocked in a member's region) from warnings (region-restricted with no region set, age-restricted, unlisted). Add the league "member regions" setting (D5).
- [ ] **FR-6.7:** mark the YouTube playlist export as deferred (D3), unchanged otherwise.
- [ ] **NFR-3:** add that the app must show a privacy policy and disclose its use of YouTube API Services, and that background play is not allowed. Re-read the current developer policies before the beta.
- [ ] **Section 6.4:** health check is `GET /api/health`. Document `POST /internal/tick` and its authentication.
- [ ] **Section 6:** describe the `Db` interface (in-memory model plus Firestore) and the single-file server bundle with the Firestore client installed separately.
- [ ] **Section 8, risk register:** update as below.
- [ ] **Section 10:** record that Milestone 0 took longer than the planned week, mostly cloud setup and permission debugging, and keep the Milestone 1 to 6 estimates.

### Risk register updates

| Risk | Update |
| --- | --- |
| R1 Background playback pauses | **Accepted and mitigated.** Designed as foreground-only with a wake lock (D1, D2). Residual: Chrome and iOS behavior unverified. |
| R2 Embedding blocked | **Reduced.** Works from real HTTPS origins and the flag matched. Residual: failure rate unmeasured (D4). |
| R3 YouTube terms and quota | **Open.** Usage is one `videos.list` call per submission, about 1 unit. Re-check terms before the beta (NFR-3). |
| R6 Double-firing transitions | **Mitigated and tested** (slot check in a transaction, in memory, in the emulator, and live). Real round transitions must use the same pattern. |
| R8 Accidental cost | **Mitigated.** Free tiers, max 2 instances, budget alert. Confirm the budget alert's recipients and thresholds once more. |
| New R10 Platform quirks | Cloud Run reserved paths, the service worker answering page navigations, and curl POST needing a `Content-Length` all cost time. Mitigation: they are now documented, guarded in code, or covered by tests. |

## Carried forward (not blockers)

| Item | Owner and timing |
| --- | --- |
| S1: Android Chrome and an iPhone (lock and app-switch behavior, and the wake lock on iOS, including a home-screen app) | Test when a device is available. Before the beta at the latest. |
| S2: about 20 more varied links, ideally real picks from friends, run once per member country | Start of Milestone 2, when submissions are built. |
| Emulator CI job: confirm it is green after the test fix, then make it a required check | Now |
| Prod environment: confirm provisioning and add a prod deploy path (separate pool and provider) | Milestone 5 or 6. |
| Content Security Policy (must allow the YouTube player) and a privacy-policy page | Milestone 6, with the beta. |

## Lessons worth keeping

- Verify claims against the real environment early. Four surprises (IP-origin embeds, the reserved `/healthz` path, the service worker's navigation fallback, and the 411 from a body-less POST) were each found within minutes of a real deployment and would have cost far more later.
- Put anything order-dependent through a model that varies the order. The one test that failed on the emulator assumed an ordering the in-memory model happened to provide. A randomized-interleaving test now guards against that.
- Keep identifiers out of the public repository and in placeholders, and prefer concrete values over placeholders in commands people copy (an unreplaced placeholder in an access binding produced a silent failure).

## Sign-off

- [ ] Decisions D1 to D7 confirmed or amended by the project owner
- [ ] Requirement and plan changes above applied to `docs/requirements.md`
- [ ] M0 issues closed: #2 to #10
