"""End-to-end test of the Vercel layout (Python Playwright, Chromium), run with `npm run test:e2e`.

Ported from the parked server's e2e.py. Starts dev/server.mjs (exactly the Vercel routing: static
public/ + the api/[...path].js handler) on PGlite in a temp dir, syncs the client first, then:
register via the UI, build + save a person (Dice), upload a part through the cutout with a
real photo, mission progress + reading level in Settings, sign out, sign in on a fresh browser
context (all still there), second account sees nothing (also not by image URL), UI export ->
import into the second account, account delete through the UI, guest mode saves locally,
"look, then spell" when the browser has no voice, phone 740x360 sign-in layout, admin page.
New: first-run safety (registration closed -> lock + "soon"; no database -> no sign-in, plain
guest play, BB_API.online false, no console errors), window.BB_API, the website voice picker.
No network except localhost (Google Fonts requests are blocked so the run is offline).
"""
import json, os, re, shutil, socket, subprocess, sys, tempfile, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTOS = '/home/claude/uploads_pictures'            # read-only image data
SHOTS = os.path.join(ROOT, 'test', 'shots')
os.makedirs(SHOTS, exist_ok=True)

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

PORT = free_port()
BASE = f'http://127.0.0.1:{PORT}'
res = {}
errs = []
allow = {'on': False}      # deliberate error steps (wrong key etc.) may log "Failed to load resource: 4xx"

def ok(name, cond, info=''):
    res[name] = bool(cond); print(('PASS ' if cond else 'FAIL ') + name, info if info != '' else '', flush=True)

def watch(pg, tag):
    def on_console(m):
        if m.type != 'error': return
        if allow['on'] and re.search(r'Failed to load resource: the server responded with a status of (400|401|404|409|429)', m.text): return
        errs.append(f'{tag} console: {m.text}')
    pg.on('console', on_console)
    pg.on('pageerror', lambda e: errs.append(f'{tag} pageerror: {e}'))

def offline(ctx):
    # the game loads Lexend from Google Fonts; keep the test offline and deterministic
    ctx.route(re.compile(r'^https://fonts\.(googleapis|gstatic)\.com/'), lambda r: r.fulfill(status=200, body='', content_type='text/css'))

def boot(pg, wait_home=True):
    pg.goto(BASE + '/'); pg.wait_for_timeout(900)

def register(pg, name, key, code):
    pg.click('.ac-tab[data-tab=new]'); pg.wait_for_timeout(150)
    pg.fill('.ac-f-name input', name); pg.fill('.ac-f-key input', key); pg.fill('.ac-f-code input', code)
    pg.click('.ac-go'); pg.wait_for_timeout(1500)

def sign_in(pg, name, key):
    pg.click('.ac-tab[data-tab=in]'); pg.wait_for_timeout(100)
    pg.fill('.ac-f-name input', name); pg.fill('.ac-f-key input', key)
    pg.click('.ac-go'); pg.wait_for_timeout(1500)

def err_code(pg):
    return pg.evaluate("(document.querySelector('.ac-err')||{}).getAttribute ? document.querySelector('.ac-err').getAttribute('data-code') : null")

def make_person(pg):
    pg.evaluate("BrickBattle.go('people')"); pg.wait_for_timeout(400)
    pg.click('.screen-people .add-tile'); pg.wait_for_timeout(300)
    pg.click('button[aria-label=dice]'); pg.wait_for_timeout(150)
    pg.click('.screen-builder .topbar button[aria-label=save]'); pg.wait_for_timeout(700)

def j(pg, expr): return pg.evaluate(expr)

data_dir = tempfile.mkdtemp(prefix='bb-e2e-')
if os.environ.get('BB_E2E_NO_SYNC') != '1':
    subprocess.run(['node', 'dev/sync.mjs'], cwd=ROOT, check=True)
CLEAN = {k: v for k, v in os.environ.items() if k not in ('DATABASE_URL', 'POSTGRES_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING',
                                                          'SESSION_SECRET', 'ADMIN_PASSWORD', 'ADMIN_USER', 'INVITE_CODES')}
def start(port, extra):
    env = dict(CLEAN, PORT=str(port), HOST='127.0.0.1', **extra)
    p = subprocess.Popen(['node', 'dev/server.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    for _ in range(200):
        try:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=2); break
        except urllib.error.HTTPError: break
        except Exception: time.sleep(0.1)
    return p
FULL = dict(DATABASE_URL='pglite:' + os.path.join(data_dir, 'db'), INVITE_CODES='e2e-code',
            SESSION_SECRET='e2e-' + 'z' * 40, ADMIN_USER='dad', ADMIN_PASSWORD='dad-password-123')
srv = start(PORT, FULL)

photo = os.path.join(PHOTOS, sorted(f for f in os.listdir(PHOTOS) if f.lower().endswith(('.jpg', '.jpeg', '.png')))[0])
try:
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ============ 1. register via the UI, build a person, upload a photo part, settings
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx); pg = ctx.new_page(); watch(pg, 'zed')
        boot(pg)
        ok('signed out on the website -> sign-in screen', pg.is_visible('.ac-screen'))
        ok('store probe found the server, not signed in', j(pg, 'Store.account().mode') == 'signin')
        ok('BB_API: online, nobody signed in', j(pg, 'window.BB_API && [BB_API.online, BB_API.me]') == [True, None])
        ok('code field hidden on "in"', not pg.is_visible('.ac-f-code'))
        pg.click('.ac-tab[data-tab=new]'); pg.wait_for_timeout(150)
        ok('code field shown on "new"', pg.is_visible('.ac-f-code'))
        pg.fill('.ac-f-key input', 'abc'); pg.click('.ac-eye'); pg.wait_for_timeout(100)
        ok('eye shows the key', pg.get_attribute('.ac-f-key input', 'type') == 'text')
        pg.click('.ac-eye')
        ok('eye hides it again', pg.get_attribute('.ac-f-key input', 'type') == 'password')
        pg.fill('.ac-f-name input', 'Zed E2E!')
        ok('name field keeps only a-z 0-9 _ (lowercase)', pg.input_value('.ac-f-name input') == 'zed_e2e')
        allow['on'] = True
        register(pg, 'zed_e2e', 'secret12', 'wrong-code')
        ok('bad code -> picture + "bad code"', err_code(pg) == 'bad_code' and 'bad code' in pg.inner_text('.ac-err'))
        pg.screenshot(path=os.path.join(SHOTS, 'signin_bad_code.png'))
        register(pg, 'zed_e2e', '123', 'e2e-code')
        ok('short key -> "longer key"', err_code(pg) == 'short_key')
        allow['on'] = False
        register(pg, 'zed_e2e', 'secret12', 'e2e-code')
        pg.wait_for_timeout(800)
        ok('registered -> signed in, server mode', j(pg, 'Store.mode()') == 'server' and not pg.is_visible('.ac-screen'))
        ok('home chip shows the username', pg.is_visible('.ac-chip') and pg.inner_text('.ac-chip .w') == 'zed_e2e')
        ok('BB_API.me is the account', j(pg, 'BB_API.ready.then(a => [a.online, a.me && a.me.name])') == [True, 'zed_e2e'])
        pg.screenshot(path=os.path.join(SHOTS, 'home_signed_in.png'))

        make_person(pg)
        figs = j(pg, 'Store.listFigures()')
        ok('person (Dice) saved to the server', len(figs) == 1, len(figs))
        fig_id = figs[0]['id'] if figs else None

        pg.evaluate("BrickBattle.go('parts')"); pg.wait_for_timeout(500)
        with pg.expect_file_chooser() as fc:
            pg.click('.screen-parts .add-tile')
        fc.value.set_files(photo)
        pg.wait_for_selector('.co-done', timeout=20000); pg.wait_for_timeout(1500)
        pg.click('.co-done')
        pg.wait_for_function("() => BrickBattle.state.parts.length > 0", timeout=20000); pg.wait_for_timeout(800)
        parts = j(pg, 'Store.listParts()')
        ok('photo part uploaded through the cutout', len(parts) == 1 and parts[0].get('rev'), [(x['slot'], x.get('bytes')) for x in parts])
        part_id = parts[0]['id'] if parts else ''
        url = j(pg, 'Store.partUrl(BrickBattle.state.parts[0])')
        ok('partUrl -> /api/img/<id>?v=rev', url.startswith('/api/img/' + part_id + '?v='), url)
        nat = j(pg, f"new Promise(r=>{{const i=new Image();i.onload=()=>r(i.naturalWidth);i.onerror=()=>r(-1);i.src='{url}'}})")
        ok('part image loads in the page', nat > 0, nat)

        # settings: reading level through the gear, mission progress through the store
        pg.evaluate("BrickBattle.go('home')"); pg.wait_for_timeout(300)
        pg.click('.screen-home button[aria-label=set]'); pg.wait_for_timeout(300)
        pg.click('.modal .btn.level >> nth=0'); pg.wait_for_timeout(300)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.evaluate("Store.getSettings().then(s=>{s.progress=Object.assign({},s.progress||{},{coins:777});return Store.saveSettings(s)})"); pg.wait_for_timeout(400)
        s = j(pg, 'Store.getSettings()')
        ok('settings saved on the server', s['readingLevel'] == 1 and s['progress']['coins'] == 777, (s['readingLevel'], s.get('progress', {}).get('coins')))

        # UI export
        pg.click('.ac-chip'); pg.wait_for_timeout(300)
        ok('account sheet: out, export, import, delete', all(pg.is_visible(f'.modal .ac-{k}') for k in ['out', 'export', 'import', 'delete']))
        pg.screenshot(path=os.path.join(SHOTS, 'account_sheet.png'))
        with pg.expect_download() as dl:
            pg.click('.modal .ac-export')
        exp_path = os.path.join(data_dir, 'export.json'); dl.value.save_as(exp_path)
        exp = json.load(open(exp_path))
        ok('export file has the person and the part image', exp['format'] == 'brickbattle-export' and len(exp['figures']) == 1 and len(exp['parts']) == 1 and len(exp['parts'][0]['png']) > 100)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(200)

        # sign out
        pg.click('.ac-chip'); pg.wait_for_timeout(300)
        pg.click('.modal .ac-out'); pg.wait_for_timeout(1500)
        ok('sign out -> sign-in screen', pg.is_visible('.ac-screen') and j(pg, 'Store.account().mode') == 'signin')
        allow['on'] = True
        sign_in(pg, 'zed_e2e', 'not-it')
        ok('wrong key -> "wrong key"', err_code(pg) == 'wrong_key' and pg.input_value('.ac-f-key input') == '')
        pg.screenshot(path=os.path.join(SHOTS, 'signin_wrong_key.png'))
        allow['on'] = False
        ctx.close()

        # ============ 2. fresh browser context: sign in, everything is there
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx); pg = ctx.new_page(); watch(pg, 'zed2')
        boot(pg)
        sign_in(pg, 'ZED_E2E', 'secret12'); pg.wait_for_timeout(800)
        ok('fresh context: signed in', j(pg, 'Store.mode()') == 'server')
        figs = j(pg, 'Store.listFigures()'); parts = j(pg, 'Store.listParts()')
        ok('fresh context: the person is there', [f['id'] for f in figs] == [fig_id])
        ok('fresh context: the part is there', [x['id'] for x in parts] == [part_id])
        s = j(pg, 'Store.getSettings()')
        ok('fresh context: mission progress + reading level kept', s['progress']['coins'] == 777 and s['readingLevel'] == 1)
        ok('fresh context: app state loaded (reading level applied)', j(pg, "document.body.classList.contains('rl-1')"))
        pg.evaluate("BrickBattle.go('people')"); pg.wait_for_timeout(1200)
        imgs = j(pg, "Array.from(document.querySelectorAll('.fig-card img')).filter(i=>i.complete&&i.naturalWidth>0).length")
        ok('roster renders the person', imgs >= 1, imgs)
        # the session ends under the player (expired / reset by the admin) -> sign-in comes back
        pg.evaluate("fetch('/api/logout',{method:'POST',headers:{'X-BB':'1','Content-Type':'application/json'},body:'{}'})"); pg.wait_for_timeout(300)
        allow['on'] = True
        pg.evaluate("Store.listFigures().catch(()=>0)"); pg.wait_for_timeout(500)
        allow['on'] = False
        ok('session gone -> sign-in screen appears', pg.is_visible('.ac-screen'))
        ctx.close()

        # ============ 3. second account sees nothing of the first; UI import; UI delete
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx); pg = ctx.new_page(); watch(pg, 'friend')
        boot(pg)
        allow['on'] = True
        register(pg, 'zed_e2e', 'whatever1', 'e2e-code')
        ok('name taken -> "name taken"', err_code(pg) == 'name_taken')
        allow['on'] = False
        pg.fill('.ac-f-name input', 'friend_e2e'); pg.click('.ac-go'); pg.wait_for_timeout(1800)
        ok('second account signed in', j(pg, 'Store.account().name') == 'friend_e2e')
        ok('second account: no people, no parts', j(pg, 'Store.listFigures()') == [] and j(pg, 'Store.listParts()') == [])
        allow['on'] = True
        st = j(pg, f"fetch('/api/img/{part_id}').then(r=>r.status)")
        st2 = j(pg, f"fetch('/api/figures/{fig_id}').then(r=>r.status)")
        allow['on'] = False
        ok('second account: first account\'s image and person refused (404)', st == 404 and st2 == 404, (st, st2))
        s = j(pg, 'Store.getSettings()')
        ok('second account: own default settings', s['readingLevel'] == 2 and (s.get('progress') is None or s['progress'].get('coins') != 777))
        pg.wait_for_timeout(300)
        pg.click('.ac-chip'); pg.wait_for_timeout(300)
        with pg.expect_file_chooser() as fc:
            pg.click('.modal .ac-import')
        fc.value.set_files(exp_path); pg.wait_for_timeout(600)
        pg.click('.modal button[aria-label=yes]'); pg.wait_for_timeout(1800)
        ok('UI import into the second account', len(j(pg, 'Store.listFigures()')) == 1 and len(j(pg, 'Store.listParts()')) == 1)
        n_img = j(pg, f"fetch(Store.partUrl((BrickBattle.state.parts||[])[0]||{{}})).then(r=>r.status)")
        ok('imported part image served to the second account', n_img == 200, n_img)
        # delete account: sure? -> key -> delete
        pg.click('.ac-chip'); pg.wait_for_timeout(300)
        pg.click('.modal .ac-delete'); pg.wait_for_timeout(300)
        pg.click('.modal button[aria-label=yes]'); pg.wait_for_timeout(400)
        pg.fill('.modal .ac-input', 'whatever1'); pg.screenshot(path=os.path.join(SHOTS, 'delete_confirm.png'))
        pg.click('.modal .ac-del-go'); pg.wait_for_timeout(1800)
        ok('account deleted -> sign-in screen', pg.is_visible('.ac-screen'))
        allow['on'] = True
        r = j(pg, "fetch('/api/login',{method:'POST',headers:{'X-BB':'1','Content-Type':'application/json'},body:JSON.stringify({name:'friend_e2e',password:'whatever1'})}).then(r=>r.status)")
        allow['on'] = False
        ok('deleted account cannot sign in', r == 401, r)
        ctx.close()

        # ============ 4. guest mode saves locally
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx); pg = ctx.new_page(); watch(pg, 'guest')
        boot(pg)
        pg.click('.ac-tab[data-tab=guest]'); pg.wait_for_timeout(600)
        ok('guest -> plays, local mode, guest chip', not pg.is_visible('.ac-screen') and j(pg, 'Store.mode()') == 'local' and pg.is_visible('.ac-chip.guest'))
        pg.screenshot(path=os.path.join(SHOTS, 'home_guest.png'))
        make_person(pg)
        pg.reload(); pg.wait_for_timeout(1500)
        ok('guest: no sign-in screen on return, person kept on this device', not pg.is_visible('.ac-screen') and len(j(pg, 'Store.listFigures()')) == 1)
        pg.click('.ac-chip'); pg.wait_for_timeout(300)
        ok('guest sheet: in, export, import (no delete)', pg.is_visible('.modal .ac-in') and pg.is_visible('.modal .ac-export') and not pg.is_visible('.modal .ac-delete'))
        with pg.expect_download() as dl:
            pg.click('.modal .ac-export')
        gexp = json.load(open(dl.value.path()))
        ok('guest export works', gexp['format'] == 'brickbattle-export' and len(gexp['figures']) == 1)
        pg.click('.modal .ac-in'); pg.wait_for_timeout(400)
        sign_in(pg, 'zed_e2e', 'secret12'); pg.wait_for_timeout(1200)
        ok('guest -> sign in: account data, guest person not mixed in', [f['id'] for f in j(pg, 'Store.listFigures()')] == [fig_id])
        n_local = j(pg, 'Store.localCount()')
        ok('guest person offered for moving to the account (cloud arrow)', n_local == 1 and pg.is_visible('.screen-home button[aria-label=cloud]'), n_local)
        ctx.close()

        # ============ 5. speech on the website: voices -> hear; no voice -> look, then spell
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx)
        ctx.add_init_script("try{speechSynthesis.getVoices=function(){return []};}catch(e){}")
        pg = ctx.new_page(); watch(pg, 'novoice'); boot(pg)
        pg.click('.ac-tab[data-tab=guest]'); pg.wait_for_timeout(400)
        pg.evaluate("BrickBattle.state.mrun=null; BrickBattle.startMission('m1')"); pg.wait_for_timeout(600)
        look = pg.query_selector('.w-hear[aria-label=look]') is not None
        lw = j(pg, "BrickBattle.progress().lastWord['m1']")
        ok('website, speechSynthesis with no voices -> "look, then spell"', look and pg.inner_text('.w-look') == lw, (look, lw))
        ctx.close()
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx)
        ctx.add_init_script("try{speechSynthesis.getVoices=function(){return [{name:'x',lang:'en-US'}]};}catch(e){}")
        pg = ctx.new_page(); watch(pg, 'voice'); boot(pg)
        pg.click('.ac-tab[data-tab=guest]'); pg.wait_for_timeout(400)
        pg.evaluate("BrickBattle.state.mrun=null; BrickBattle.startMission('m1')"); pg.wait_for_timeout(600)
        ok('website, a voice exists -> "hear" (speechSynthesis fallback)', pg.query_selector('.w-hear[aria-label=hear]') is not None and j(pg, 'Speech.available()'))
        said = j(pg, "new Promise(r=>{const o=speechSynthesis.speak.bind(speechSynthesis);speechSynthesis.speak=u=>{r(u.text)};document.querySelector('.w-hear').click();setTimeout(()=>r(null),1500)})")
        ok('the hear button speaks through speechSynthesis', bool(said), said)
        pg.evaluate("BrickBattle.go('home')"); pg.wait_for_timeout(300)
        said = j(pg, "new Promise(r=>{speechSynthesis.speak=u=>{r(u.text)};document.querySelector('.ac-chip').click();setTimeout(()=>r(null),1000)})")
        ok('labels are spoken on tap (account chip says "guest")', said == 'guest', said)
        ctx.close()

        # ============ 6. phone 740x360 sign-in layout
        for tab in ['in', 'new']:
            ctx = b.new_context(viewport={'width': 740, 'height': 360}, has_touch=True, is_mobile=True, device_scale_factor=2); offline(ctx)
            pg = ctx.new_page(); watch(pg, 'phone'); boot(pg)
            pg.tap(f'.ac-tab[data-tab={tab}]'); pg.wait_for_timeout(300)
            pg.screenshot(path=os.path.join(SHOTS, f'phone_signin_{tab}.png'))
            boxes = j(pg, """Array.from(document.querySelectorAll('.ac-tab, .ac-field, .ac-go')).filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,r.width,r.height]})""")
            inside = all(b0[0] >= 0 and b0[1] >= 0 and b0[2] <= 740 and b0[3] <= 360 for b0 in boxes)
            big = all(b0[4] >= 56 and b0[5] >= 56 for b0 in boxes)
            no_scroll = j(pg, "document.querySelector('.ac-screen').scrollHeight <= document.querySelector('.ac-screen').clientHeight + 1")
            ok(f'phone 740x360 "{tab}": all controls on screen, >=56px, no scrolling', inside and big and no_scroll, (len(boxes), inside, big, no_scroll))
            ctx.close()

        # ============ 7. the artifact / plain static path is untouched: no probe, no chip, no export
        st_port = free_port()
        st = subprocess.Popen([sys.executable, '-m', 'http.server', str(st_port), '--bind', '127.0.0.1'], cwd='/home/claude/brickbattle',
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.8)
        try:
            for fake_claude in (False, True):
                ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx)
                if fake_claude:   # like the artifact before claude.use() resolves
                    ctx.add_init_script("window.claude={use:function(){return new Promise(function(){})}};")
                pg = ctx.new_page(); tag = 'static-claude' if fake_claude else 'static'; watch(pg, tag)
                reqs = []
                pg.on('request', lambda r: reqs.append(r.url))
                pg.goto(f'http://127.0.0.1:{st_port}/index.html'); pg.wait_for_timeout(1500)
                api_reqs = [u for u in reqs if '/api/' in u]
                ok(f'{tag}: no /api request, no sign-in, no account chip', not api_reqs and not pg.is_visible('.ac-screen') and not pg.query_selector('.ac-chip'), api_reqs)
                ok(f'{tag}: Store.account() is plain local, export hidden in the artifact', j(pg, 'Store.account().mode') == 'local' and j(pg, 'Store.canExport()') == (not fake_claude))
                ok(f'{tag}: BB_API.online false', j(pg, 'window.BB_API && BB_API.online') is False)
                ctx.close()
        finally:
            st.terminate()


        # ============ 9. website voice picker (fake device voices)
        VOICES = "[{name:'Fred',lang:'en-US',localService:true},{name:'Google US English',lang:'en-US',localService:false},{name:'Daniel',lang:'en_GB',localService:true},{name:'Anna',lang:'de-DE'},{name:'Samantha (Enhanced)',lang:'en-US',localService:true},{name:'Zarvox',lang:'en-US'}]"
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx)
        ctx.add_init_script("try{Object.defineProperty(SpeechSynthesisUtterance.prototype,'voice',{configurable:true,get(){return this.__v||null},set(v){this.__v=v}});}catch(e){}try{const V=" + VOICES + ";speechSynthesis.getVoices=function(){return V};window.__said=[];const o=speechSynthesis.speak.bind(speechSynthesis);speechSynthesis.speak=function(u){window.__said.push([u.text,u.voice&&u.voice.name,u.rate,u.volume]);};}catch(e){}")
        pg = ctx.new_page(); watch(pg, 'voicepick'); boot(pg)
        pg.click('.ac-tab[data-tab=guest]'); pg.wait_for_timeout(400)
        ok('voice: best English voice chosen automatically (Enhanced > Google US > en-US > joke voices)', j(pg, 'Speech.voice().name') == 'Samantha (Enhanced)', j(pg, 'Speech.voice()'))
        ok('voice: list has only English voices, best first', j(pg, 'Speech.voices().map(v=>v.name)') == ['Samantha (Enhanced)', 'Google US English', 'Fred', 'Daniel', 'Zarvox'], j(pg, 'Speech.voices().map(v=>v.name)'))
        pg.click('.screen-home button[aria-label=set]'); pg.wait_for_timeout(400)
        ok('voice: "voice" button in the gear panel', pg.is_visible('.modal .set-voice'))
        pg.click('.modal .set-voice'); pg.wait_for_timeout(400)
        ok('voice: picker lists auto + 5 voices with a hear button each', j(pg, "document.querySelectorAll('.voice-pick .voice-row').length") == 6 and j(pg, "document.querySelectorAll('.voice-pick .voice-hear').length") == 6)
        pg.screenshot(path=os.path.join(SHOTS, 'voice_picker.png'))
        pg.evaluate("window.__said=[]")
        pg.click('.voice-pick .voice-row:nth-child(4) .voice-hear'); pg.wait_for_timeout(300)
        said = j(pg, "window.__said.filter(x=>x[3]!==0)")
        ok('voice: "hear" plays a sample in that voice', len(said) >= 1 and said[-1][1] == 'Fred', said)
        ok('voice: hearing does not change the choice', j(pg, 'Speech.voice().name') == 'Samantha (Enhanced)')
        pg.click('.voice-pick .voice-row:nth-child(5) .voice-name'); pg.wait_for_timeout(200)
        pg.click('.voice-pick .voice-slow'); pg.wait_for_timeout(400)
        ok('voice: picked Daniel, slow', j(pg, 'Speech.voice()') == {'name': 'Daniel', 'lang': 'en_GB', 'auto': False, 'speed': 'slow'}, j(pg, 'Speech.voice()'))
        pg.evaluate("window.__said=[]; Speech.say('hello there')"); pg.wait_for_timeout(300)
        said = j(pg, "window.__said")
        ok('voice: speech uses the choice and the slow rate', said and said[-1][1] == 'Daniel' and abs(said[-1][2] - 0.72) < 0.01, said)
        long_text = 'One two three four five. ' * 20
        pg.evaluate("window.__said=[]; Speech.say(%s)" % json.dumps(long_text)); pg.wait_for_timeout(200)
        ok('voice: long text is chunked', len(j(pg, "window.__said")) == 1 and len(j(pg, "window.__said")[0][0]) <= 180, j(pg, "window.__said.map(x=>x[0].length)"))
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        ok('voice: saved in Settings', j(pg, 'Store.getSettings().then(s=>s.voice)') == {'name': 'Daniel', 'speed': 'slow'})
        pg.reload(); pg.wait_for_timeout(1500)
        ok('voice: choice kept after reload', j(pg, 'Speech.voice().name') == 'Daniel')
        ctx.close()

        # ============ 10. first-run safety: registration closed (no ADMIN_PASSWORD) -> lock + "soon"
        p2 = free_port()
        closed = start(p2, dict(DATABASE_URL='pglite:memory', SESSION_SECRET='c' * 40, INVITE_CODES='e2e-code'))
        try:
            for vw, vh in ((1280, 720), (740, 360)):
                ctx = b.new_context(viewport={'width': vw, 'height': vh}, has_touch=vw < 800); offline(ctx); pg = ctx.new_page(); watch(pg, 'closed')
                pg.goto(f'http://127.0.0.1:{p2}/'); pg.wait_for_timeout(1200)
                ok(f'closed {vw}: sign-in screen still shown (existing players can sign in)', pg.is_visible('.ac-screen') and pg.is_visible('.ac-f-name'))
                pg.click('.ac-tab[data-tab=new]'); pg.wait_for_timeout(300)
                ok(f'closed {vw}: "new" shows a lock + "soon", no fields', pg.is_visible('.ac-closed') and pg.inner_text('.ac-closed') == 'soon' and not pg.is_visible('.ac-f-name') and not pg.is_visible('.ac-go'))
                pg.screenshot(path=os.path.join(SHOTS, f'registration_closed_{vw}.png'))
                pg.click('.ac-tab[data-tab=in]'); pg.wait_for_timeout(200)
                ok(f'closed {vw}: "in" shows the fields again', pg.is_visible('.ac-f-name') and pg.is_visible('.ac-go') and not pg.is_visible('.ac-closed'))
                pg.click('.ac-tab[data-tab=guest]'); pg.wait_for_timeout(500)
                ok(f'closed {vw}: guest play works', not pg.is_visible('.ac-screen') and j(pg, 'Store.mode()') == 'local')
                ctx.close()
        finally:
            closed.terminate()

        # ============ 11. first-run safety: no database at all -> plain guest play, no sign-in, no errors
        p3 = free_port()
        nodb = start(p3, {})
        try:
            ctx = b.new_context(viewport={'width': 1280, 'height': 720}); offline(ctx); pg = ctx.new_page(); watch(pg, 'nodb')
            reqs = []
            pg.on('response', lambda r: reqs.append((r.url, r.status)) if '/api/' in r.url else None)
            pg.goto(f'http://127.0.0.1:{p3}/'); pg.wait_for_timeout(1500)
            ok('no db: /api/me answered 200 (never an error)', reqs and all(st == 200 for _, st in reqs), reqs)
            ok('no db: no sign-in screen, no account chip, plain local play', not pg.is_visible('.ac-screen') and not pg.query_selector('.ac-chip') and j(pg, 'Store.account().mode') == 'local')
            ok('no db: BB_API.online false', j(pg, 'BB_API.ready.then(a => [a.online, a.me])') == [False, None])
            make_person(pg)
            ok('no db: people save on the device', len(j(pg, 'Store.listFigures()')) == 1)
            ctx.close()
        finally:
            nodb.terminate()

        # ============ 8. admin page
        ctx = b.new_context(viewport={'width': 1280, 'height': 800}); offline(ctx); pg = ctx.new_page(); watch(pg, 'admin')
        pg.goto(BASE + '/admin'); pg.wait_for_timeout(800)
        pg.fill('#login-form input[name=name]', 'dad'); pg.fill('#login-form input[name=password]', 'dad-password-123')
        pg.click('#login-form button'); pg.wait_for_timeout(800)
        names = j(pg, "Array.from(document.querySelectorAll('#users tbody tr td:first-child')).map(t=>t.textContent)")
        ok('admin page lists users', 'zed_e2e' in names and 'friend_e2e' not in names, names)
        pg.click('#users tbody tr:has-text("zed_e2e") button:has-text("images")'); pg.wait_for_timeout(800)
        ok('admin sees the uploaded image', j(pg, "Array.from(document.querySelectorAll('#grid img')).filter(i=>i.naturalWidth>0).length") == 1)
        pg.screenshot(path=os.path.join(SHOTS, 'admin.png'), full_page=True)
        ctx.close()
        b.close()
finally:
    srv.terminate()
    try: out = srv.communicate(timeout=5)[0].decode()
    except Exception: out = ''
    shutil.rmtree(data_dir, ignore_errors=True)

print('server log:\n' + '\n'.join('  ' + l for l in out.strip().splitlines()[-8:]))
for e in errs: print('ERR', e)
ok('no console errors', not errs, len(errs))
n = sum(res.values()); print(f'SUMMARY {n} pass / {len(res)}')
sys.exit(0 if n == len(res) else 1)
