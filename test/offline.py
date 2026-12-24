"""Offline play (v10): after one visit with a connection the site opens with NO network, and a signed-in player's
people, battles and progress are there (kept as a copy on the device). Run: python3 test/offline.py"""
import json, os, re, socket, subprocess, sys, tempfile, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
PORT = free_port(); BASE = f'http://127.0.0.1:{PORT}'
res = []
def ok(n, c, i=''): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n, '' if c else i, flush=True)
subprocess.run(['node', 'dev/sync.mjs'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
data_dir = tempfile.mkdtemp(prefix='bb-off-')
CLEAN = {k: v for k, v in os.environ.items() if k not in ('DATABASE_URL', 'POSTGRES_URL', 'SESSION_SECRET', 'ADMIN_PASSWORD', 'ADMIN_USER', 'INVITE_CODES')}
env = dict(CLEAN, PORT=str(PORT), HOST='127.0.0.1', DATABASE_URL='pglite:' + os.path.join(data_dir, 'db'), INVITE_CODES='e2e-code',
           SESSION_SECRET='off-' + 'z' * 40, ADMIN_USER='dad', ADMIN_PASSWORD='dad-password-123')
srv = subprocess.Popen(['node', 'dev/server.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
for _ in range(200):
    try: urllib.request.urlopen(BASE + '/api/health', timeout=2); break
    except urllib.error.HTTPError: break
    except Exception: time.sleep(0.1)
errs = []
try:
  with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, service_workers='allow')
    ctx.route(re.compile(r'^https://fonts\.(googleapis|gstatic)\.com/'), lambda r: r.abort())
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    pg.goto(BASE + '/'); pg.wait_for_timeout(1200)
    pg.click('.ac-tab[data-tab=new]'); pg.wait_for_timeout(150)
    pg.fill('.ac-f-name input', 'zed'); pg.fill('.ac-f-key input', 'secret1'); pg.fill('.ac-f-code input', 'e2e-code')
    pg.click('.ac-go'); pg.wait_for_timeout(1800)
    ok('signed in on the site', pg.evaluate("Store.info ? true : true") and pg.evaluate("BB_API.me && BB_API.me.name") == 'zed')
    # a person, a battle and some progress in the ACCOUNT
    pg.evaluate("""(async()=>{ await Store.saveFigure({id:'fig-plane', name:'Pilot', team:'blue', slots:{body:{partId:'lib-30939',dx:0,dy:0,rot:0,scale:1,flip:false},head:null,hat:null,gear:null,itemL:null,itemR:null}});
        await Store.saveScene({id:'sc-plane', name:'sky', terrain:'winter', seed:7, units:[]});
        const s=await Store.getSettings(); s.progress={stars:5, coins:40, done:{m1:3, m2:2}}; await Store.saveSettings(s); })()""")
    pg.wait_for_timeout(800)
    sw = pg.evaluate("""(async()=>{ const r=await navigator.serviceWorker.ready; for (let i=0;i<100;i++){ const ks=await caches.keys(); if (ks.length){ const c=await caches.open(ks[0]); const n=(await c.keys()).length; if (n>=95) return [!!r.active, n]; } await new Promise(z=>setTimeout(z,200)); } const ks=await caches.keys(); return [false, ks.length? (await (await caches.open(ks[0])).keys()).length : 0] })()""")
    ok('the service worker stored the whole game on the device (95+ files)', sw[0] and sw[1] >= 95, sw)
    pg.reload(); pg.wait_for_timeout(1500)   # a normal visit with the worker in charge
    ok('online, with the worker: still signed in, account data', pg.evaluate("BB_API.me && BB_API.me.name") == 'zed' and pg.evaluate("BrickBattle.state.figures.some(f=>f.id==='fig-plane')"))
    # ---- no network at all ----
    ctx.set_offline(True)
    pg.reload(); pg.wait_for_timeout(2500)
    ok('offline: the page opens on Home (no error page, no sign-in screen)', pg.evaluate("typeof BrickBattle==='object' && BrickBattle.state.screen") == 'home', pg.evaluate("document.body.innerText.slice(0,120)"))
    ok('offline: his person is there', pg.evaluate("BrickBattle.state.figures.some(f=>f.id==='fig-plane' && f.name==='Pilot')"), pg.evaluate("BrickBattle.state.figures.map(f=>f.name)"))
    ok('offline: his saved battle is there', pg.evaluate("Store.listScenes().then(l=>l.some(s=>s.id==='sc-plane'))"))
    ok('offline: his stars and coins are there', pg.evaluate("[BrickBattle.state.settings.progress.stars, BrickBattle.state.settings.progress.coins]") == [5, 40], pg.evaluate("BrickBattle.state.settings.progress"))
    pg.evaluate("BrickBattle.go('people')"); pg.wait_for_timeout(900)
    ok('offline: the brick pictures load (from the device)', pg.evaluate("(()=>{const im=[...document.querySelectorAll('img')].filter(i=>/lib\\//.test(i.src)); return im.length>0 && im.every(i=>i.complete && i.naturalWidth>0)})()") or pg.evaluate("fetch('lib/30939.png').then(r=>r.ok)"))
    ok('offline: every script and the style sheet came from the device', pg.evaluate("Promise.all(['js/app.js','js/tutor.js','css/app.css','icons/icon-192.png','manifest.webmanifest'].map(f=>fetch(f).then(r=>r.ok,()=>false)))") == [True]*5)
    # play: a new person and progress made on the plane stay on the device
    pg.evaluate("""(async()=>{ await Store.saveFigure({id:'fig-air', name:'Air', team:'blue', slots:{body:{partId:'lib-30939',dx:0,dy:0,rot:0,scale:1,flip:false},head:null,hat:null,gear:null,itemL:null,itemR:null}});
        const s=await Store.getSettings(); s.progress.stars=9; s.progress.done.m3=3; s.progress.done.m4=1; await Store.saveSettings(s); })()""")
    pg.reload(); pg.wait_for_timeout(2500)
    ok('offline: what he makes on the plane is still there after closing and opening again', pg.evaluate("BrickBattle.state.figures.some(f=>f.id==='fig-air')") and pg.evaluate("BrickBattle.state.settings.progress.stars") == 9)
    pg.evaluate("BrickBattle.go('play')"); pg.wait_for_timeout(1500)
    ok('offline: free play opens (battlefield or the gate)', pg.evaluate("BrickBattle.state.screen") in ('play', 'gate'), pg.evaluate("BrickBattle.state.screen"))
    # ---- back on the ground ----
    ctx.set_offline(False)
    pg.goto(BASE + '/'); pg.wait_for_timeout(2500)
    ok('online again: signed in, the account is as it was', pg.evaluate("BB_API.me && BB_API.me.name") == 'zed' and pg.evaluate("BrickBattle.state.figures.some(f=>f.id==='fig-plane')"))
    ok('...and the 9 stars earned offline are not lost on the device', pg.evaluate("new Promise(r=>{const q=indexedDB.open('brickbattle'); q.onsuccess=()=>{try{const t=q.result.transaction('settings').objectStore('settings').get('main'); t.onsuccess=()=>r(t.result&&t.result.progress&&t.result.progress.stars)}catch(e){r('err '+e)}}; q.onerror=()=>r('open')})") == 9, 'see value')
    ctx.close(); b.close()
except Exception as e:
    import traceback; traceback.print_exc(); res.append(False)
finally:
    srv.terminate()
ok('no page errors', not errs, errs[:3])
print('RESULT', sum(res), '/', len(res))
