"""Exercise two fresh installations, including a 320 px screen and the portable HTML.
Usage from web: python -B scripts/check-prototype.py [path/to/Riri-Prototype.html]
"""
from pathlib import Path
from urllib.parse import urlsplit, unquote
import sys
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[1] / 'dist'
file = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
url = file.as_uri() if file else 'https://localhost/'
errors = []

def local(route):
    req = urlsplit(route.request.url)
    path = (base / (unquote(req.path).lstrip('/') or 'index.html')).resolve()
    if req.netloc == 'localhost' and path.is_relative_to(base) and path.is_file():
        route.fulfill(path=path)
    else:
        errors.append(route.request.url)
        route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--mute-audio'])
    for width in [320,390]:
        page = browser.new_page(viewport={'width':width,'height':844},service_workers='block')
        page.set_default_timeout(5000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script("""
        window.requests=0;
        if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia=()=>{
          requests++;
          return new Promise(resolve=>{
            window.permit=()=>{
              const stream=document.createElement('canvas').captureStream(1);
              window.track=stream.getTracks()[0];resolve(stream);
            }
          })
        };
        """)
        if not file:
            page.route('**/*',local)
        page.goto(url)

        def click(text):
            page.get_by_text(text,exact=True).first.click()

        def check(label):
            overflow = page.evaluate('document.documentElement.scrollWidth-innerWidth')
            assert overflow <= 1, (label, width, overflow)
            assert page.locator('.stop-all').is_visible()
        def stop():
            page.locator('.stop-all').click()
            page.get_by_text('All stopped.',exact=True).wait_for()
            click('Back home')

        click('Plan my trip')
        click('Confirm & find a route')
        page.get_by_text('Kerb reported').wait_for()
        check('map')
        page.locator('.visit-toggle').click()
        page.get_by_text('Entrance unknown').wait_for()
        page.locator('.visit-toggle').click()
        click('Try an urgent warning')
        check('alert')
        click('Return to route review')
        click('I’m at reception')
        click('Show sample caption')
        click('Show my reply')
        page.locator('#visit-reply').fill('Please write it down for me.')
        click('Show without speaking')
        page.get_by_text('Please write it down for me.',exact=True).first.wait_for()
        click('Next stop · Shop')
        click('Cancel')
        page.get_by_text('Practice cancelled.').wait_for()
        click('Try again')
        page.locator('.pay-button.pink').click()
        page.get_by_text('Practice complete.').wait_for()
        page.get_by_text('₹0',exact=True).wait_for()
        check('receipt')
        stop()
        click('Sound alerts')
        click('Horn')
        page.get_by_text('Example · Vehicle horn nearby').wait_for()
        click('Siren')
        page.get_by_text('Example · Siren nearby').wait_for()
        click('My name')
        page.get_by_text('Example · Asha, please come to reception.').wait_for()
        check('sample alerts')
        page.get_by_label('Your name',exact=True).fill('Asha')
        assert page.get_by_label('Your name',exact=True).input_value()=='Asha'
        stop()
        page.get_by_text('Hello, Asha.').wait_for()
        assert page.evaluate('requests')==0
        if not file:
            for path in ['sound','control']:
                page.goto(url+'#/'+path)
                click('Start listening' if path=='sound' else 'Turn on hands-free control')
                page.wait_for_function('!!window.permit')
                stop()
                page.evaluate('permit(); window.permit=null')
                page.wait_for_function("track.readyState==='ended'")
            click('All tools')
            daily = page.locator('.riri-group').filter(has=page.get_by_role('heading', name='Daily tools', exact=True))
            assert daily.locator('button').count()==2
            assert page.locator('.riri-group').filter(has_not=page.get_by_role('heading',name='Daily tools',exact=True)).locator('button').count()==13
            for path in ['guide','scene','read','memory','social','kiosk','sound','talk','media','class','control','routes','braille','settings','setup','howto']:
                page.goto(url+'#/'+path)
                page.locator('#screen-title').wait_for()
                page.wait_for_timeout(130)
                check(path)
                assert page.evaluate('requests')==2, path
            page.locator('.skip').focus()
            page.keyboard.press('Enter')
            assert page.url.endswith('#/howto')
        page.close()
        print(width,'px practice trip, warning, written reply, cancel, receipt, sound and Stop passed')
    browser.close()
assert not errors,errors
