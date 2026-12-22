# Milestone 2 exit check

Two parts: an automated browser run on your own computer, and a manual run on the deployed dev
service with the real YouTube key and real phones. Nothing here needs a secret written into a file.

## 1. Automated browser run (local, fake songs)

This drives five people through a whole submission phase in a real browser: launch, a theme, five
joins and approvals, five submissions, a duplicate refused, an admin ending submissions, a late
submission refused, and an admin and a member reading every round and submission endpoint without
ever seeing anyone else's id or name.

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
python scripts/e2e/m2-browser.py http://127.0.0.1:8123
```

Restart the server before each run: the script creates the owner account, which only works once.
It takes about two minutes because round 1 opens a minute after launch. Expect `0 failed`.

## 2. Deployed dev service, real key, real phones

Use a throwaway league (name it `M2 check`) and delete nothing real. You need five people or five
browsers (two phones, a laptop and two private windows is fine). Tick each line.

- [ ] Open the dev service on a phone. Install it to the home screen (Android: menu, Install app; iPhone: Share, Add to Home Screen) and open it from there.
- [ ] Owner creates the league, copies the invite link, and four others join with it. The owner approves all four.
- [ ] Owner launches with round 1 opening in a few minutes, then sets the round 1 theme.
- [ ] When round 1 opens, each person pastes a different real YouTube or YouTube Music link, checks it, and submits. The title, artist and length shown are the real ones.
- [ ] A second person pasting the same song is refused with a clear message.
- [ ] A link that is private, a live stream, or longer than the league limit is refused with a clear message.
- [ ] A person can change their comment and swap their song while submissions are open.
- [ ] On an admin phone and a member phone, nobody's name appears next to any song anywhere.
- [ ] An admin extends the deadline (read the confirmation first), then ends submissions early. After that, the submit form is gone and a late attempt shows a clear message.
- [ ] Double-tapping "End submissions now" ends it once.
- [ ] No page needs horizontal scrolling, text stays readable at your phone's largest text size, and everything works in dark mode.

Anything that fails: open an issue with the phone, browser, and what you saw. Do not paste links
from the dev service, recovery links, or the API key into the issue.
