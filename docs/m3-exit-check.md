# Milestone 3 exit check

Two parts: an automated browser run on your own computer, and a manual run on the deployed dev
service with the real YouTube key and real phones. Nothing here needs a secret written into a file.

The exit criterion: five test users complete a voting phase on phones, with correct validation and
no ability to vote on their own songs.

## 1. Automated browser run (local, fake songs)

This drives five people through a voting phase in a real browser: five joins, five songs, an admin
ending submissions, then the playlist and ballots. It checks that:

- everyone gets the same playlist order, and each person's own song is the only one without vote controls;
- the server refuses a vote on your own song, a song over its cap, an overspent pool, down points in
  a league that does not use them, points in both directions, an unknown song, and a final ballot
  with points left unspent;
- the submit button stays greyed out until every point is spent (or no song can take more), asks before locking, and a
  submitted ballot cannot be changed or submitted again;
- no response during voting carries anyone else's id or name, and nobody can read anyone else's ballot;
- in Dynamic pacing the fifth ballot ends voting.

The YouTube player script is replaced with a stand-in, so it needs no network. Start a local server
(same as the Milestone 2 check):

```powershell
npm ci
npm run build
$env:NODE_ENV = "development"
$env:DATABASE = "memory"
$env:MUSIC_PROVIDER = "fake"
$env:PORT = "8123"
$env:STATIC_DIR = (Resolve-Path web/dist).Path
$env:OWNER_SETUP_TOKEN = "<any made-up code, typed here only>"
node server/dist/server.mjs
```

In a second window (needs Python, `python -m pip install playwright`, then `python -m playwright install chromium`):

```powershell
$env:OWNER_SETUP_TOKEN = "<the same made-up code>"
python scripts/e2e/m3-browser.py http://127.0.0.1:8123
```

Restart the server before each run: the script creates the owner account, which only works once. It
takes about two minutes because round 1 opens a minute after launch. Expect `0 failed`.

## 2. Deployed dev service, real key, real phones

Use a throwaway league (name it `M3 check`). You need five people on five devices: at least three
real phones, ideally one iPhone and one Android, and the rest laptops or private windows. Set the
league to **Dynamic** pacing and turn on **down points** (pool 4) before launching, so both are
exercised. Tick each line.

### Getting to voting

- [ ] Five people join, the owner approves them, the owner launches with round 1 opening in a few minutes.
- [ ] Each of the five submits a different real song. One more person who has **not** submitted is also in the league (a sixth device, or a sixth person).
- [ ] An admin ends submissions. Voting opens.

### Playback

- [ ] On a phone, the Listen section shows the real YouTube player and a list of five songs with title, artist and length only. No name is next to any song.
- [ ] Press play on the first song. It plays with sound. When it ends, the next song starts by itself.
- [ ] Tap another row in the list. That song starts. Previous and Next work, and are greyed out at the two ends.
- [ ] Switch to another app for a minute, then come back. Note whether the music kept playing in the background (it may not on iPhone: that is YouTube's rule, not a bug) and that the page is where you left it.
- [ ] Lock the screen for 30 seconds and unlock. Note whether the music kept playing and whether the page still works.
- [ ] Reload the page in the middle of a song. It comes back on the same song, near the same second.
- [ ] All five people see the **same order** of songs.
- [ ] The video is visible the whole time. Scroll down the list: the small bar with Previous, Next and the points left stays at the top of the screen.

### A broken video

The automated tests cover the skip-and-notice behaviour with a pretend player. This is the real thing.

- [ ] If you know a real video whose owner has turned embedding off and the submission screen lets it through, have someone submit it. During voting the player skips it, shows a notice saying why, and offers **Open on YouTube**, which opens the video in a new tab. The song stays in the list with the same link and the rest of the playlist keeps working. (If the submission screen refuses such videos, that is also correct: note it and move on.)
- [ ] On a laptop, block `www.youtube.com` (an ad blocker or a browser extension is enough) and open the round. The page says the player could not be loaded, no empty black box is left behind, and every song in the list has an **Open on YouTube** link.

### Voting on a small screen

- [ ] Each of the five people sees their **own song** marked "Your pick" with no − or + buttons, and "You cannot score your own song".
- [ ] The sixth person, who submitted nothing, can listen but sees a message saying only people who submitted a song can vote, and no controls.
- [ ] The − and + buttons are easy to hit with a thumb, and the numbers are readable. Nothing needs sideways scrolling, at your phone's largest text size too.
- [ ] "Up points left" and "Down points left" update with every tap and stay visible while you scroll.
- [ ] Give one song the most points allowed. + stops working at that limit. Spend the whole pool: + stops working everywhere else.
- [ ] Give a song down points with −. Tapping + takes them back before it gives up points (a song never has both).
- [ ] **Submit ballot** is greyed out while any points are unspent, and the text beside it says how many up and down points are still to spend. It turns on when everything is spent, or when every song is full (at its cap, holding points the other way, or yours) and the text says how many points are left over.
- [ ] Add a comment to two songs. Reload the page: the points and comments are still there (your draft was saved by itself).
- [ ] Press Submit ballot. It asks "Lock in your ballot?" first. "Keep editing" goes back; "Lock in ballot" locks it.
- [ ] After locking, the + and − buttons are gone, your points and comments are shown as plain text, and reloading keeps it that way.
- [ ] While voting is open, nobody can see anyone else's points. A comment from another person shows only if the league is set to show comments anonymously, and never with a name.
- [ ] Dark mode looks right.

### Ending voting

- [ ] Four of the five lock in their ballots. Voting is still open.
- [ ] The fifth locks in theirs. The screen says everyone has voted and voting has ended, and the round shows as closed.
- [ ] Another run, if you have time: leave one person's ballot as a saved draft with some points unspent, and have an admin end voting. Their draft counts as their ballot as it stands.

Anything that fails: open an issue with the phone, browser, and what you saw. Do not paste links
from the dev service, recovery links, or the API key into the issue.
