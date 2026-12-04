# Spike S1: YouTube IFrame playback on real devices

**Issue:** M0-4 (#5) **Refs:** FR-6.2 to FR-6.5, R1, R2
**Status:** embed-origin answered; Android Firefox background result recorded (fails); Chrome, iOS and wake-lock results pending.

## Goal

Find out whether in-app playback with the YouTube IFrame Player API is good enough for a
listening game, especially when the phone is locked or the app is in the background.

## Findings so far

### Embed origin (first test round)

The first runs failed with error 150 on most videos, which looked like "embedding disabled by
owner". Further testing showed the cause was the **page origin**, not the videos or the device:

| Origin the page was served from | Control video | Five well-known music videos |
| --- | --- | --- |
| `http://localhost:5173` (desktop Firefox) | plays | play |
| `http://127.0.0.1:5173` (desktop) | plays | error 150 |
| `http://<LAN IP>:5173` (desktop Firefox, Android Firefox, Android Chrome) | plays | error 150 |
| `http://<LAN IP>:5173` (desktop Firefox, second round, Topic uploads) | plays; one Topic upload also plays | 5 of 6 Topic uploads fail with error 150 |
| `https://<user>.github.io/SoundOff/` (HTTPS hostname) | plays | all play. The six Topic uploads from S2 also all play (desktop Firefox: 6 of 6; Android Firefox: the 4 tried) |

Conclusions:

- Many videos fail with error 150 when the page is served from an IP-address origin, yet play from
  `localhost` and from an HTTPS hostname. The pattern is **not** all-or-nothing: the control video and one
  Topic upload also played from a LAN IP. Which videos fail from an IP origin, and why, is not understood.
  (An earlier version of this note said IP origins are rejected outright. That was too strong.)
- On the HTTPS origin the API's `embeddable` flag matched real playback for every video tested (12 of 12
  on desktop). On LAN-IP origins it did not (see `s2-embeddability.md`). Load order did not matter: the
  same videos played whether they were first or last in the queue.
- The production origin (the deployed Cloud Run `*.run.app` address) has not been tested yet. Check it in
  M0-7 before treating embedding as settled.
- Track start time on desktop varied from about 1 to 13 seconds after loading (phone: 1 to 3 seconds).
  The cause (YouTube, network, or ads) is unknown. The UI needs a visible loading state.
- Mainstream music videos **do** embed from a real HTTPS hostname, so risk R2 is smaller than
  feared. Individual videos can still be non-embeddable, so the `videos.list` check in M0-5 and the
  playback-time skip are still needed.
- Error 150's usual label ("embedding disabled by owner") is misleading when the origin is the
  cause. The page now says so.
- Never test playback from an IP-address origin. Develop on `localhost`.

### Background playback (Android Firefox 160, Android 14, HTTPS page)

On every action that hides the page, the player paused within about 0.1 seconds, and the position did
not advance:

| Action | Result |
| --- | --- |
| Lock the screen | Paused. Hidden 12.8s, position advanced -0.1s |
| Switch to another app | Paused. Hidden 12.5s, position advanced 0.0s |
| Switch browser tab | Paused. Hidden 10.3s, position advanced -0.2s |

Playback only resumed when the player was started again after returning to the page. The
home-screen link test was inconclusive: the spike page has no web app manifest, so the shortcut simply
reopened the browser (Display mode stayed "browser"). A real installed-app test would need a manifest,
icons and a service worker, and see the policy note below before investing in it.

### Policy note: background play is not allowed for API clients

YouTube's developer policy guide lists allowing "background play of the YouTube video player" as a
prohibited example, including letting videos keep playing when the API client's window is closed or
minimized (https://developers.google.com/youtube/terms/developer-policies-guide). The observed pause
on hide is consistent with that. In-app listening therefore means **screen on, app in the foreground**,
and background playback should not be treated as a feature to engineer around. Re-check the current
policy text before launch.

The same guidance asks apps to show a privacy policy, say that they use YouTube API Services, and link
Google's privacy policy. Add this to the requirements (NFR-3).

### Mitigation under test: Screen Wake Lock

Because the screen must stay on, the page has a "Keep screen awake while playing" option using the
Screen Wake Lock API. It needs a secure context (HTTPS) and browser support. Untested so far.

## The test page

`web/spikes/s1-playback.html` is a throwaway page. It plays a queue of videos, advances tracks,
skips tracks that fail to play (showing an "Open on YouTube" link), and writes a timestamped log.

The log is the evidence. When the page becomes visible again after being hidden, it prints how
long it was hidden and how far the video position moved. If the position kept pace with the clock,
playback continued in the background. It prints a verdict line for each return.

The page has two modes:

- **Our queue:** the app loads one video at a time and advances itself (how the real app is
  planned to work).
- **Native playlist:** hands the whole list to the YouTube player (`loadPlaylist`). Worth
  comparing, because background behavior can differ.

## Running it on your phones

**Use an HTTPS hostname.** Phones on a LAN IP address (`http://192.168...`) often fail to embed music
videos (see Findings). Two options:

1. **GitHub Pages (used for this spike):** publish `web/spikes/s1-playback.html` as `index.html`
   on a throwaway branch (for example `spike-pages`), then in the repo go to Settings, Pages, and
   deploy from that branch. The page contains no secrets. Delete the branch and turn Pages off when
   finished.
2. **The deployed dev service** once M0-7 is done (a real HTTPS hostname).

For desktop checks, `npm run dev -w web` and open `http://localhost:5173/spikes/s1-playback.html`
(use the name `localhost`, not `127.0.0.1`). The `dev:lan` script is not useful for music embeds.

**Home-screen/installed testing:** use the HTTPS page. On Android, use "Add to Home screen" or
"Install app" and open it from the icon. The page shows "Display mode" at the top, so you can see
what you actually got. If you cannot get standalone mode on a platform, record that.

## Test procedure (repeat for each platform row)

Use the default queue unless noted. Tap **Markers** just before and just after each action.

1. **Start:** tap **Load queue**, then **Play**. Record whether the first track starts from that tap.
2. **Auto-advance:** let a track end (or seek near the end). Record whether the next track starts.
3. **Screen lock:** play, tap "Locking screen", press the lock button, wait 30 seconds, unlock, tap
   "Unlocked". Record what you heard while locked, and read the verdict line in the log.
4. **Switch app:** play, tap "Switching app", go to another app for 30 seconds, return.
5. **Switch tab / minimize:** play, switch to another browser tab (or minimize the browser on
   desktop) for 30 seconds, return.
6. **Skip on error:** add a video that cannot be embedded or is region-blocked, if you know one.
   Record whether the page skipped it and showed the notice with the link.
7. **Bluetooth or car audio** (if available): start playback, then lock the screen. Record whether
   audio continues and whether lock-screen or car controls work.
8. Repeat steps 3 and 4 in **Native playlist** mode on the platforms where Our queue failed.
9. **Visibility:** confirm the video is visible and unobscured whenever playing (FR-6.4).
10. **Wake lock:** with "Keep screen awake" ticked, start playback and leave the phone untouched,
    screen on, for longer than its screen timeout (3 to 5 minutes). Record whether the screen stayed
    on, whether audio kept playing, and what the log says (`wakeLock: acquired`, `released`, or an
    error). Then untick it, repeat, and compare.

## Results matrix

Fill each cell with **PASS**, **FAIL**, or **N/A**, plus a short note. "Continues" means audio kept
playing and the log verdict says so.

| Platform | Starts on tap | Auto-advance | Screen lock continues | Switch app continues | Switch tab continues | Error skip | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Android Firefox 160 (browser tab, HTTPS) | PASS | not recorded | FAIL (paused) | FAIL (paused) | FAIL (paused) | PASS (skipped failing track) | Android 14. Wake lock untested. |
| iOS Safari (browser tab) | TBD | TBD | TBD | TBD | TBD | TBD | |
| iOS home-screen app | TBD | TBD | TBD | TBD | TBD | TBD | |
| Android Chrome (browser tab) | TBD | TBD | TBD | TBD | TBD | TBD | |
| Android installed app | TBD | TBD | TBD | TBD | TBD | TBD | |
| Desktop Chrome | TBD | TBD | N/A | N/A | TBD | TBD | |
| Desktop Safari | TBD | TBD | N/A | N/A | TBD | TBD | |

Record for each device: OS version, browser version, and the "Display mode" line from the page.
Do not include personal information.

## Raw logs

Paste the copied logs here, one fenced block per platform. Trim to the relevant lines.

Android Firefox 160, Android 14, HTTPS page (trimmed):

```
   70.6s  MARK: LOCKING SCREEN NOW (earlier marks omitted)
   70.6s  PAGE HIDDEN. state=playing position=15.3s
   70.7s  state: paused
   83.4s  PAGE VISIBLE. state=paused position=15.2s | hidden for 12.8s, position advanced -0.1s  => playback did NOT keep pace
  101.4s  PAGE HIDDEN. state=playing position=21.7s
  101.5s  state: paused
  113.9s  PAGE VISIBLE. state=paused position=21.7s | hidden for 12.5s, position advanced -0.0s  => playback did NOT keep pace
  124.2s  PAGE HIDDEN. state=playing position=26.1s
  124.2s  state: paused
  134.5s  PAGE VISIBLE. state=paused position=25.8s | hidden for 10.3s, position advanced -0.2s  => playback did NOT keep pace
```

HTTPS page, desktop Firefox 161 and Android Firefox 162 (trimmed): all six Topic uploads reached
`state: playing`, with no errors. On the phone, locking the screen again gave
`PAGE HIDDEN` then `state: paused` within 0.1s.

Android Chrome, iOS Safari, and wake-lock logs: _pending_.

## Conclusions

_Provisional, from Android Firefox only. Update after Chrome, iOS and wake-lock results._

- Embedded playback pauses whenever the page is hidden (screen lock, app switch, tab switch), and
  background play is not allowed for API clients anyway. Plan for **foreground, screen-on listening**.
- Music videos embed fine from a real HTTPS hostname; per-video exceptions still need handling.
- Open: do Chrome and iOS behave the same? Does the wake lock keep the screen on and music playing?

- Does in-app playback survive screen lock and app switching on iOS? On Android?
- Is Our queue or Native playlist more reliable?
- Do non-embeddable tracks degrade gracefully (skip plus link)?

## Decision guide for M0-9

| Finding | Suggested decision |
| --- | --- |
| Playback continues on lock and app switch on both iOS and Android | Ship in-app playback as planned. |
| Works on Android only | Ship in-app playback. Tell iPhone players to keep the screen on and the app open, and offer the per-track "Open on YouTube" link. Consider moving the host-only YouTube playlist export into v1. |
| Fails on both when locked, works while the screen is on | Same as above. Position the game as "listen with the screen on", and prioritise the playlist export for people who want background listening. |
| Fails or is unreliable even with the screen on | Re-plan playback before Milestone 1. Options: playlist export as the primary path, or a different approach. |

Embedding itself is no longer the main concern (see Findings). **Provisional decision:** the "fails
when hidden" rows apply. Position the game as "listen with the screen on" (natural, since voting happens
in the app while listening), use the wake lock if it tests well, and keep "Open on YouTube" per track.
Whether to move the host-only YouTube playlist export into v1, for listening away from the app, is
the open call for M0-9.

Record the final decision in `docs/spikes/m0-decision.md` (M0-9).
