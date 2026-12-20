"""Exercise the packaged model and daily tools. Use local fixtures and a recording Android bridge."""
from datetime import date
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / 'dist'


class LocalFiles(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def check(api, base):
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width': 320, 'height': 780}, service_workers='block')
    page.set_default_timeout(5000)
    errors, blocked = [], []

    def filter_request(route):
        if route.request.url == base:
            # Load the exact packaged HTML even on hosts that inject extensions into HTTP pages.
            route.fulfill(path=DIST / 'index.html')
        elif route.request.url.startswith(base):
            route.continue_()
        else:
            blocked.append(route.request.url)
            route.abort()

    page.route('**/*', filter_request)
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.add_init_script("""
      window.records=[];
      window.Capacitor={
        PluginHeaders:[{name:'RiriActions',methods:['open','status','addListener'].map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))}],
        nativePromise:async(plugin,method,input)=>{
          if(plugin!=='RiriActions') throw Error('unexpected plugin');
          if(method==='open'){records.push(input);return;}
          if(method==='status')return {battery:72,volume:25,charging:false,network:'Offline'};
          throw Error('unsupported');
        },
        nativeCallback:()=>1
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return []},cancel(){},speak(u){setTimeout(()=>u.onend?.(),1)}}});
    """)

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def fill(name, text):
        page.get_by_label(name, exact=True).fill(text)

    def check_width():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url

    def upload(name, mime, content):
        page.locator('input[type=file]').set_input_files({'name': name, 'mimeType': mime, 'buffer': content.encode()})

    page.goto(base + '#/notebook')
    button('Use example').click()
    button('Ask about notes').click()
    expect(page.locator('.see-reply')).to_contain_text('Possible answer from passage 1. Chennai', timeout=30000)
    expect(page.locator('blockquote')).to_contain_text('Maya studies physics in Chennai.')
    page.get_by_text('Save a copy on this phone', exact=True).click()
    fill('Notebook title', 'Study')
    button('Save notebook').click()
    expect(button('Resume Study')).to_be_visible()
    check_width()
    button('New notebook').click()
    page.reload()
    button('Resume Study').click()
    expect(page.locator('.see-reply')).to_contain_text('Chennai')
    button('Delete Study').click()
    expect(button('Resume Study')).to_have_count(0)
    fill('Notes or article', 'Passcode example')
    expect(page.get_by_text('Remove private details first.')).to_be_visible()
    expect(button('Ask about notes')).to_be_disabled()
    print('PASS DistilBERT extraction, quote, opt-in save, reload, resume, deletion and privacy guard')

    page.goto(base + '#/library')
    upload('notes.txt', 'text/plain', 'Rain falls from clouds. Sunlight warms water.')
    button('Open this document').click()
    button('Ask about this text').click()
    expect(page.get_by_label('Notes or article')).to_have_value('Rain falls from clouds. Sunlight warms water.')
    assert 'Rain' not in page.url
    print('PASS document handoff into Notebook')

    page.goto(base + '#/plans')
    button('Use morning example').click()
    button('Save routine').click()
    expect(button('Review Morning')).to_be_visible()
    page.reload()
    page.get_by_text('Keep action history',exact=True).click()
    button('Ask').click()
    fill('Request','run routine morning')
    button('Submit request').click()
    expect(page.locator('.see-reply')).to_contain_text('Review Morning')
    assert 'morning' not in page.url.lower()
    assert page.evaluate('records.length') == 0
    button('Run these steps').click()
    expect(page.locator('.see-reply')).to_contain_text('72% battery. Offline')
    assert page.evaluate('records.length') == 0
    page.goto(base + '#/plans')
    fill('Appointment title', 'Lab')
    day = str(date.today().year + 1) + '-04-12'
    fill('Date', day)
    fill('Start time', '10:00')
    iso = day.replace('-', '')
    upload('busy.ics', 'text/calendar', f'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:{iso}T100000\r\nDTEND:{iso}T110000\r\nEND:VEVENT\r\nEND:VCALENDAR')
    expect(page.get_by_text('1 checked · 0 skipped · 1 overlapping')).to_be_visible()
    check_width()
    button('Review appointment').click()
    expect(page.locator('.see-reply')).to_contain_text('1 possible conflict')
    button('Discard').click()
    expect(button('Confirm action')).to_have_count(0)
    assert page.evaluate('records.length') == 0
    print('PASS saved morning routine, status request, calendar conflict, discard and no external action')
    page.goto(base + '#/plans')
    expect(page.get_by_text('Calendar · Discarded',exact=False)).to_be_visible()
    page.get_by_text('Keep action history',exact=True).click()
    assert page.evaluate("localStorage.getItem('riri.activity.v1')") is None

    page.goto(base + '#/updates')
    page.locator('#updates-sample').click()
    expect(page.locator('#updates-example')).to_contain_text('2 active alerts')
    expect(page.locator('#updates-example')).to_contain_text('Routes unavailable')
    check_width()
    page.goto(base + '#/errands?kind=shop')
    page.locator('#errands-sample').click()
    expect(page.locator('#errands-example')).to_contain_text('61.10')
    check_width()
    page.goto(base + '#/reports')
    page.get_by_text('Start a private spending session',exact=True).click()
    page.locator('#report-amount').fill('20.15')
    button('Preview entry').click()
    button('Confirm entry').click()
    expect(page.locator('.report-summary')).to_contain_text('1 counted')
    check_width()
    button('Close previews and clear entries').click()
    expect(page.locator('.report-summary')).to_have_count(0)
    assert page.evaluate('records.length') == 0
    assert not errors, errors
    assert not blocked, blocked
    print('PASS sample digest and basket, spending review and clearing, 320px fit and local requests only')
    browser.close()


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(LocalFiles, directory=str(DIST))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                check(p, f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
