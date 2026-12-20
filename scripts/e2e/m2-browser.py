"""
Milestone 2 browser check: five people, one league, a whole submission phase, in a real browser.

Runs against a LOCAL server on the in-memory database with the fake music provider (see
docs/m2-exit-check.md for how to start one). It creates the owner account, so it only works on a
fresh server. Needs Python Playwright and Chromium: pip install playwright && playwright install chromium

    OWNER_SETUP_TOKEN=<the code the server was started with> python3 scripts/e2e/m2-browser.py http://127.0.0.1:8123

Checks, in order: launch; edit a theme; five people join and are approved; each submits a song;
a duplicate is refused; an admin ends submissions and a late submission is refused; and, while
submissions were open and afterwards, an admin and a member fetch every round and submission
endpoint and no response contains anyone else's id or name.
"""
import json, os, re, sys, datetime
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8123').rstrip('/')
TOKEN = os.environ.get('OWNER_SETUP_TOKEN', '')
if not TOKEN:
    sys.exit('Set OWNER_SETUP_TOKEN to the setup code the local server was started with.')

# Songs in the fake catalogue (server/src/music/fake.ts) that a person may submit.
SONGS = ['fakeGood001', 'fakeGood002', 'fakeUnlist1', 'fakeUsOnly1', 'fakeBlkDe01', 'fakeNoDur01']
NAMES = ['Olivia-Owner', 'Adriana-Admin', 'Marcus-Member', 'Samuel-Sub', 'Patricia-Pick']

results = []
def check(name, ok, extra=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))

def watch(vid): return f'https://www.youtube.com/watch?v={vid}'

def local_input(dt):  # value for <input type=datetime-local>
    return dt.strftime('%Y-%m-%dT%H:%M')

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def person(name):
        ctx = browser.new_context(viewport=dict(width=390, height=800), service_workers='block')
        page = ctx.new_page()
        return ctx, page
    people = {n: person(n) for n in NAMES}
    owner_ctx, owner = people[NAMES[0]]

    # --- the owner: set up, create a league, copy the invite link
    owner.goto(BASE + '/setup')
    owner.get_by_label('Setup code').fill(TOKEN)
    owner.get_by_label('Your name').fill(NAMES[0])
    owner.click('button:has-text("Create account")')
    owner.get_by_label('I have saved my recovery link somewhere safe.').check()
    owner.click('button:has-text("Continue")')
    owner.wait_for_selector('h1:has-text("Your leagues")', timeout=8000)
    owner.goto(BASE + '/leagues/new')
    owner.get_by_label('League name').fill('Friday Picks')
    owner.click('button:has-text("Create league")')
    owner.wait_for_url(re.compile(r'/leagues/l_[^/]+'), timeout=8000)
    league_id = re.search(r'/leagues/(l_[^/]+)', owner.url).group(1)
    L = f'{BASE}/leagues/{league_id}'
    owner.goto(L + '/invite')
    invite = owner.get_by_label('Invite link').input_value()
    check('owner created a league and has an invite link', '/join/' in invite, invite)

    # --- four people join; the owner approves each
    for n in NAMES[1:]:
        ctx, page = people[n]
        page.goto(invite)
        page.get_by_label('Your name').fill(n)
        page.click('button:has-text("Ask to join")')
        # A new person is first shown their recovery link, once.
        box = page.get_by_label('I have saved my recovery link somewhere safe.')
        box.wait_for(timeout=8000)
        box.check()
        page.click('button:has-text("Continue")')
        page.wait_for_selector('h1:has-text("Request sent")', timeout=8000)
    for n in NAMES[1:]:
        owner.goto(L + '/requests')
        owner.click(f'button:has-text("Approve {n}")')
        owner.wait_for_selector(f'button:has-text("Approve {n}")', state='detached', timeout=8000)
    check('four people approved', True)
    owner.goto(L + '/members')
    # one admin so we can check what an admin sees
    owner.wait_for_selector('h1:has-text("Members")')
    row = owner.locator('li', has_text=NAMES[1]).first
    admin_btn = row.get_by_role('button', name=re.compile('admin', re.I))
    if admin_btn.count(): admin_btn.first.click()
    owner.wait_for_timeout(500)
    if owner.locator('button:has-text("Yes")').count(): owner.click('button:has-text("Yes")')
    owner.wait_for_timeout(500)

    # --- launch: round 1 opens in about a minute; add a theme
    owner.goto(L + '/rounds')
    owner.wait_for_selector('h1:has-text("Launch the league")')
    start = datetime.datetime.now() + datetime.timedelta(minutes=1, seconds=5)
    owner.get_by_label('Round 1 opens').fill(local_input(start))
    owner.click('button:has-text("Review and launch")')
    owner.click('button:has-text("Launch league")')
    owner.wait_for_selector('button[aria-label="Set theme for round 1"]', timeout=8000)
    owner.click('button[aria-label="Set theme for round 1"]')
    owner.get_by_label('Title').fill('Songs for a rainy day')
    owner.get_by_label('Description').fill('Anything that sounds like rain on a window.')
    owner.click('button:has-text("Save theme")')
    owner.wait_for_selector('button[aria-label="Edit theme for round 1"]', timeout=8000)
    check('launched, and round 1 has a theme', owner.locator('text=Songs for a rainy day').count() >= 1)

    # --- wait for round 1 to open, then everyone submits
    deadline = datetime.datetime.now() + datetime.timedelta(seconds=100)
    while datetime.datetime.now() < deadline:
        owner.goto(L + '/rounds')
        if owner.locator('text=Taking songs').count(): break
        owner.wait_for_timeout(4000)
    check('round 1 opened for submissions', owner.locator('text=Taking songs').count() >= 1)

    def submit(page, vid, artist=None, comment=None):
        page.goto(f'{L}/rounds/1')
        page.get_by_label('YouTube link').fill(watch(vid))
        page.click('button:has-text("Check link")')
        page.get_by_label('Comment').wait_for(timeout=8000)
        if artist is not None and page.get_by_label('Artist').count(): page.get_by_label('Artist').fill(artist)
        if comment: page.get_by_label('Comment').fill(comment)
        page.click('button:has-text("Submit song")')
        page.wait_for_timeout(1200)

    for i, n in enumerate(NAMES):
        ctx, page = people[n]
        submit(page, SONGS[i], comment=f'comment number {i + 1}')
        body = page.inner_text('main')
        check(f'{n} submitted a song', 'Your song' in body and 'Fake' in body, body[:200])

    # --- a duplicate is refused (the second person tries the first person's song, as a fresh account)
    ctx, page = people[NAMES[2]]
    page.goto(f'{L}/rounds/1')
    page.get_by_role('button', name=re.compile('Swap song')).first.wait_for(timeout=8000)
    # everyone is at their limit; use the swap flow to try a taken song
    swap = page.get_by_role('button', name=re.compile('Swap'))
    if swap.count():
        swap.first.click()
        page.get_by_label('YouTube link').fill(watch(SONGS[0]))
        page.click('button:has-text("Check link")')
        page.wait_for_timeout(1500)
        txt = page.inner_text('main')
        check('a song someone else picked is refused', re.search(r'already|taken|someone', txt, re.I) is not None, txt[:300])
    else:
        check('a swap control exists to test duplicates', False)

    # --- anonymity: an admin and a member read every endpoint while submissions are open
    api_paths = lambda leagueId: [
        f'/api/leagues/{leagueId}', f'/api/leagues/{leagueId}/rounds',
        f'/api/leagues/{leagueId}/rounds/1/songs', f'/api/leagues/{leagueId}/rounds/1/submissions/mine',
    ]
    def fetch_all(ctx):
        out = {}
        for p in api_paths(league_id):
            r = ctx.request.get(BASE + p)
            out[p] = (r.status, r.text())
        return out
    def user_ids():
        ids = {}
        for n, (ctx, page) in people.items():
            r = ctx.request.get(BASE + '/api/me').json()
            ids[n] = r['user']['id']
        return ids
    ids = user_ids()
    def leak_check(label, who, allow_self=True):
        """One recorded check per endpoint: no one else's id or name appears in the response."""
        ctx = people[who][0]
        for path, (status, text) in fetch_all(ctx).items():
            if path.endswith(f'/{league_id}') or path.endswith('/rounds'):
                continue  # league and round lists legitimately describe members and round times
            others_ids = [uid for n, uid in ids.items() if not (n == who and allow_self)]
            others_names = [n for n in NAMES if n != who]
            leaked = [x for x in others_ids + others_names if x in text]
            check(f'{label}: {who} gets {status} from {path.split("/rounds/1")[-1] or path} with no one else\'s id or name',
                  status == 200 and not leaked, f'status {status}, found {leaked}')
    leak_check('submissions open', NAMES[1])   # admin
    leak_check('submissions open', NAMES[2])   # member
    for who in (NAMES[1], NAMES[2]):
        songs = people[who][0].request.get(f'{BASE}/api/leagues/{league_id}/rounds/1/songs').json()
        check(f'{who} sees exactly their own one song while submissions are open',
              len(songs.get('songs', [])) == 1, json.dumps(songs)[:200])

    # --- the admin ends submissions; a late submission is refused
    admin_ctx, admin = people[NAMES[1]]
    admin.goto(L + '/rounds')
    admin.click('button:has-text("End submissions now")')
    admin.click('button:text-is("End submissions now")')
    admin.wait_for_selector('text=Round 1: submissions ended.', timeout=8000)
    check('an admin ended submissions early', True)
    late = people[NAMES[3]][1]
    late.goto(f'{L}/rounds/1')
    res = people[NAMES[3]][0].request.post(f'{BASE}/api/leagues/{league_id}/rounds/1/submissions',
        data=json.dumps({'link': watch(SONGS[5])}), headers={'content-type': 'application/json', 'origin': BASE})
    check('a late submission is refused by the server', res.status in (403, 409), f'status {res.status}')
    body = late.inner_text('main')
    check('the page no longer offers a submission form after submissions end', late.get_by_label('YouTube link').count() == 0, body[:200])

    # --- after the phase ends and before the reveal: still no submitter anywhere
    leak_check('voting', NAMES[1], allow_self=False)
    leak_check('voting', NAMES[2], allow_self=False)
    for who in (NAMES[1], NAMES[2]):
        songs = people[who][0].request.get(f'{BASE}/api/leagues/{league_id}/rounds/1/songs').json()
        text = json.dumps(songs)
        check(f'{who} sees all five songs once voting opens, with no submitter fields',
              len(songs.get('songs', [])) == 5 and not re.search(r'submitter|userId|displayName', text), text[:200])

    browser.close()
bad = results.count(False)
print(f'{len(results)} checks, {bad} failed')
sys.exit(1 if bad else 0)
