"""Visit every walkthrough destination from the actual bundle, without granting sensors."""
from pathlib import Path
import json,os
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright
web=Path(__file__).resolve().parents[1]
dist=Path(os.getenv('RIRI_TEST_DIST',web/'dist')).resolve()
origin='https://localhost/'
chapters=[json.loads(line.strip().rstrip(',')) for line in (web/'src/modules/tour/chapters.ts').read_text(encoding='utf8').splitlines() if line.strip().startswith('{"id":')]
assert len(chapters)==86
errors=[]
def local(route):
    url=route.request.url
    f=(dist/(unquote(urlsplit(url).path)[1:] or 'index.html')).resolve()
    if not (url.startswith(origin) and f.is_relative_to(dist) and f.is_file()):
        errors.append(url)
        return route.abort()
    return route.fulfill(path=f)
with sync_playwright() as api:
    browser=api.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    page=browser.new_page(viewport={'width':390,'height':855},service_workers='block')
    page.route('**/*',local)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(30000)
    page.add_init_script("""
      window.sensors=0;
      navigator.mediaDevices.getUserMedia=async()=>{sensors++;throw Error('Sensor opened without an explicit request')};
      navigator.geolocation.watchPosition=()=>{sensors++;throw Error('Unexpected GPS start')};
      window.speechSynthesis.cancel();
    """)
    page.goto(origin)
    page.locator('.tour-entry').wait_for()
    for i,c in enumerate(chapters):
        page.evaluate("id=>location.hash='/tour?at='+id",c['id'])
        page.locator('.tour-card h2').wait_for()
        assert page.locator('.tour-card h2').inner_text()==c['title'],c['id']
        page.locator('.tour-buttons button').last.click()
        page.wait_for_function("path=>location.hash==='#'+path && document.querySelector('.tour-bar') && !document.querySelector('main .loading') && !document.querySelector('.tour-card')",arg=c['path'])
        page.wait_for_function("()=>document.querySelector('main h1')||document.querySelector('#home-title')")
        assert page.evaluate('window.sensors===0'),c['id']
        if i+1==len(chapters) or c['group']!=chapters[i+1]['group']:
            print('PASS',c['group'],i+1,'destinations reached',flush=True)
        assert not errors,errors
    page.locator('.stop-all').click()
    page.wait_for_url('**/#/stopped')
    assert not page.locator('.tour-bar').count()
    browser.close()
assert not errors,errors
print('PASS 86/86 destinations. No camera, microphone, GPS or external requests.')
