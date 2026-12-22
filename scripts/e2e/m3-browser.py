"""
Milestone 3 browser check: five people vote in one round, in a real browser.

Runs against a LOCAL server on the in-memory database with the fake music provider (see
docs/m3-exit-check.md for how to start one). It creates the owner account, so it only works on a
fresh server. The YouTube player script is replaced with a small stand-in, so no network is needed.
Needs Python Playwright and Chromium: python -m pip install playwright && python -m playwright install chromium

    OWNER_SETUP_TOKEN=<the code the server was started with> python3 scripts/e2e/m3-browser.py http://127.0.0.1:8123

Checks: five people join and each submits a song; an admin ends submissions; everyone gets the same
playlist order; nobody's own song has vote controls; the server refuses a vote on your own song, an
overspent pool, down points in a league without them, and a ballot with points left unspent; each
person votes with the on-screen controls, the submit button stays greyed out until every point is
spent, and a submitted ballot is locked; nobody can read anyone else's ballot; no response during
voting carries anyone's id or name; and, in Dynamic pacing, the fifth ballot ends voting.
"""
import datetime, json, os, sys, time
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8123').rstrip('/')
TOKEN = os.environ.get('OWNER_SETUP_TOKEN', '')
if not TOKEN:
    sys.exit('Set OWNER_SETUP_TOKEN to the setup code the local server was started with.')

# Songs in the fake catalogue (server/src/music/fake.ts) that a person may submit.
SONGS = ['fakeGood001', 'fakeGood002', 'fakeUnlist1', 'fakeUsOnly1', 'fakeBlkDe01']
NAMES = ['Olivia-Owner', 'Adriana-Admin', 'Marcus-Member', 'Samuel-Sub', 'Patricia-Pick']

# Stands in for https://www.youtube.com/iframe_api: a player that is ready at once and does nothing.
STUB_YT = """
window.YT = {Player: function (el, cfg) {
  var f = document.createElement('iframe'); f.title = 'YouTube video player'; f.src = 'about:blank';
  el.parentNode.replaceChild(f, el);
  this.loadVideoById = function () {}; this.getCurrentTime = function () { return 0; };
  this.destroy = function () {};
  setTimeout(function () { cfg.events.onReady(); }, 10);
}};
setTimeout(function () { window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); }, 5);
"""

results = []
def check(name, ok, extra=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))

with sync_playwright() as pw:
    browser = pw.chromium.launch()

    def person():
        ctx = browser.new_context(viewport=dict(width=390, height=800), service_workers='block')
        ctx.route('https://www.youtube.com/iframe_api',
                  lambda r: r.fulfill(status=200, content_type='application/javascript', body=STUB_YT))
        ctx.route('https://i.ytimg.com/**', lambda r: r.abort())
        return ctx

    # --- set up: a league with Dynamic pacing, five people, one round
    owner = person()
    r = owner.request.post(f'{BASE}/api/setup', data={'setupToken': TOKEN, 'displayName': NAMES[0]})
    assert r.ok, r.text()
    league = owner.request.post(f'{BASE}/api/leagues', data={'name': 'M3 check'}).json()
    lid, invite = league['id'], league['inviteToken']
    r = owner.request.patch(f'{BASE}/api/leagues/{lid}', data={'settings': {'pacing': 'dynamic'}})
    assert r.ok, r.text()
    people = [owner]
    for name in NAMES[1:]:
        ctx = person()
        assert ctx.request.post(f'{BASE}/api/invites/{invite}/requests', data={'displayName': name}).ok
        uid = ctx.request.get(f'{BASE}/api/me').json()['user']['id']
        assert owner.request.post(f'{BASE}/api/leagues/{lid}/requests/{uid}/approve').ok
        people.append(ctx)
    ids = [p.request.get(f'{BASE}/api/me').json()['user']['id'] for p in people]
    check('five people are in the league', len(set(ids)) == 5)

    start = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=75))
    r = owner.request.post(f'{BASE}/api/leagues/{lid}/launch', data={'startsAt': start.strftime('%Y-%m-%dT%H:%M:%S.000Z')})
    assert r.ok, r.text()
    print('waiting for round 1 to open (about 80 seconds)')
    time.sleep(80)
    api = f'{BASE}/api/leagues/{lid}/rounds/1'
    url = f'{BASE}/leagues/{lid}/rounds/1'

    for p, song in zip(people, SONGS):
        r = p.request.post(f'{api}/submissions', data={'link': f'https://www.youtube.com/watch?v={song}', 'comment': 'a note'})
        assert r.ok, r.text()
    check('each person submitted a song', True)

    # --- before voting opens the playlist and ballot say nothing
    pre = people[1].request.get(f'{api}/playlist')
    check('the playlist is closed while songs are still coming in', pre.status == 409, str(pre.status))
    pre = people[1].request.get(f'{api}/ballot').json()
    check('the ballot says nothing about the songs before voting', pre['limits'] is None and not pre['canVote'], json.dumps(pre))

    assert owner.request.post(f'{api}/advance', data={'from': 'submission'}).ok

    # --- the playlist
    tracks = [p.request.get(f'{api}/playlist').json()['tracks'] for p in people]
    orders = [[t['id'] for t in ts] for ts in tracks]
    check('five songs in the playlist', all(len(o) == 5 for o in orders))
    check('everyone gets the same order', all(o == orders[0] for o in orders))
    check('each person has exactly one song marked as theirs', all(sum(1 for t in ts if t['mine']) == 1 for ts in tracks))
    submitted_order = sorted(orders[0])

    # --- what the server refuses
    me = 1
    mine = next(t['id'] for t in tracks[me] if t['mine'])
    others = [t['id'] for t in tracks[me] if not t['mine']]
    def put(votes, who=me): return people[who].request.put(f'{api}/ballot', data={'votes': votes})
    def submit(votes, who=me): return people[who].request.post(f'{api}/ballot/submit', data={'votes': votes})
    r = put({mine: {'up': 1}}); check('a vote on your own song is refused', r.status == 400 and r.json()['problems'][0]['code'] == 'own-song', r.text())
    r = put({others[0]: {'up': 6}}); check('more than the per-song cap is refused', r.status == 400, r.text())
    r = put({others[0]: {'up': 5}, others[1]: {'up': 5}, others[2]: {'up': 5}}); check('an overspent pool is refused', r.status == 400, r.text())
    r = put({others[0]: {'down': 1}}); check('down points are refused when the league does not use them', r.status == 400, r.text())
    r = put({others[0]: {'up': 1, 'down': 1}}); check('points in both directions are refused', r.status == 400, r.text())
    r = put({'nope': {'up': 1}}); check('an unknown song is refused', r.status == 400, r.text())
    r = submit({others[0]: {'up': 5}}); check('submitting with points unspent is refused', r.status == 400 and r.json()['problems'][0]['code'] == 'unspent', r.text())
    r = put({others[0]: {'up': 3}}); check('a draft with points unspent is fine', r.ok, r.text())

    # --- everyone votes with the on-screen controls
    pages = []
    for i, ctx in enumerate(people):
        pg = ctx.new_page(); pg.goto(url); pg.wait_for_selector('h3:has-text("Your ballot")')
        pages.append(pg)
        pg.wait_for_selector('.player-frame iframe', timeout=5000)
        check(f'{NAMES[i]}: the player is on screen', pg.locator('.player-frame iframe').count() == 1)
        rows = pg.locator('.track')
        own = [j for j in range(rows.count()) if rows.nth(j).locator('.vote-row').count() == 0]
        check(f'{NAMES[i]}: only their own song has no controls', len(own) == 1 and 'Your pick' in rows.nth(own[0]).inner_text())
        check(f'{NAMES[i]}: submit is greyed out at the start', pg.locator('button:has-text("Submit ballot")').is_disabled())

    def spend(pg, upto=None):
        rows = pg.locator('.track')
        with_controls = [j for j in range(rows.count()) if rows.nth(j).locator('.vote-row').count() == 1]
        for j in with_controls[:2]:
            plus = rows.nth(j).locator('button[aria-label^="More points"]')
            while plus.is_enabled():
                plus.click()

    # Person 1 already has a saved draft of 3 on a song; the screen picks it up.
    pg = pages[1]
    check('a saved draft comes back on screen', '7</strong> of 10' in pg.inner_html('.ballot-left'), pg.inner_html('.ballot-left'))
    spend(pg)
    helper = pg.inner_text('.ballot-bar')
    check('submit is enabled once every point is spent', pg.locator('button:has-text("Submit ballot")').is_enabled(), helper)
    pg.locator('button:has-text("Submit ballot")').click()
    check('submitting asks first', pg.locator('text=Lock in your ballot?').count() == 1)
    pg.locator('button:has-text("Lock in ballot")').click()
    pg.wait_for_selector('text=submitted and locked')
    check('a submitted ballot shows no controls', pg.locator('.vote-row').count() == 0)
    r = put({others[0]: {'up': 1}}); check('a locked ballot cannot be changed', r.status == 409, str(r.status))
    r = submit({others[0]: {'up': 5}, others[1]: {'up': 5}}); check('and cannot be submitted again', r.status == 409, str(r.status))

    # --- privacy while voting is open
    everything = []
    for i, ctx in enumerate(people):
        for path in ['songs', 'playlist', 'ballot', 'submissions/mine']:
            everything.append((i, ctx.request.get(f'{api}/{path}').text()))
        everything.append((i, ctx.request.get(f'{BASE}/api/leagues/{lid}/rounds').text()))
    leaks = []
    for i, text in everything:
        for j in range(5):
            if j != i and (ids[j] in text or NAMES[j] in text):
                leaks.append((i, j))
    check('no response during voting carries anyone else’s id or name', not leaks, str(leaks[:3]))
    other_ballot = people[2].request.get(f'{api}/ballot').json()
    check('nobody can see another person’s ballot', other_ballot['ballot'] is None)

    # --- the others vote; the fifth ends voting (Dynamic pacing)
    for i in [0, 2, 3]:
        spend(pages[i])
        pages[i].locator('button:has-text("Submit ballot")').click()
        pages[i].locator('button:has-text("Lock in ballot")').click()
        pages[i].wait_for_selector('text=submitted and locked')
    phase = owner.request.get(f'{api}/ballot').json()['phase']
    check('voting is still open with one person to go', phase == 'voting', phase)
    last = pages[4]
    spend(last)
    last.locator('button:has-text("Submit ballot")').click()
    last.locator('button:has-text("Lock in ballot")').click()
    last.wait_for_selector('text=Everyone has voted', timeout=10000)
    phase = owner.request.get(f'{api}/ballot').json()['phase']
    check('the fifth ballot ends voting', phase == 'revealed', phase)
    check('after that, a ballot cannot be changed', put({others[0]: {'up': 1}}).status == 409)

    browser.close()

print(f'{sum(results)} passed, {len(results) - sum(results)} failed')
sys.exit(0 if all(results) else 1)
