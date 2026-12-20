"""Riri 5.1 launcher checks. Offline Chrome, no Android bridge, actual camera or payments."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os
from playwright.sync_api import sync_playwright

dist = Path(os.environ.get('RIRI_TEST_DIST',Path(__file__).resolve().parents[1]/'dist')).resolve()
assert (dist/'index.html').is_file(), 'Build the web assets first'
origin = 'https://localhost'
errors = []

def serve(route):
    url = route.request.url
    target = (dist/(unquote(urlsplit(url).path).lstrip('/') or 'index.html')).resolve()
    if not url.startswith(origin+'/') or not target.is_relative_to(dist) or not target.is_file():
        errors.append(url)
        route.abort()
    else:
        route.fulfill(path=target)

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width':320,'height':780},service_workers='block')
    page.set_default_timeout(7000)
    page.route('**/*',serve)
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    page.on('popup',lambda _:errors.append('unexpected popup'))
    page.add_init_script("""
        localStorage.setItem('riri.profile.v1',JSON.stringify({speech:false,voiceControl:false}));
        window.camStarts=0;
        navigator.mediaDevices.getUserMedia=async()=>{
          window.camStarts++;
          throw new DOMException('Denied','NotAllowedError');
        };
    """)
    page.goto(origin+'/#/tools')
    def button(label):
        return page.get_by_role('button',name=label,exact=True)
    def ask(command):
        button('Ask').click()
        page.locator('dialog[open] input').fill(command)
        button('Submit request').click()

    ask('scan and pay')
    page.wait_for_url('**/#/checkout')
    button('Scan UPI QR').wait_for()
    assert button('Scan UPI QR').is_disabled()
    assert page.evaluate('document.body.scrollWidth <= innerWidth + 1')
    assert page.evaluate('camStarts === 0')
    ask('practice checkout')
    page.wait_for_url('**/#/pay')
    page.locator('.pay-amount').wait_for()
    button('Cancel').click()
    page.get_by_role('heading',name='Practice cancelled.').wait_for()
    button('Payment options').click()
    page.wait_for_url('**/#/checkout')
    button('Practice checkout').click()
    page.locator('.pay-amount').wait_for()
    button('Scan QR').click()
    button('Retry scan').wait_for()
    before=page.evaluate('camStarts')
    assert before>0
    button('Retry scan').click()
    page.wait_for_function('n => camStarts > n',arg=before)
    button('Use ₹200 sample').click()
    page.locator('.pay-amount').wait_for()
    page.locator('.pay-button.pink').click()
    page.get_by_role('heading',name='Practice complete.').wait_for()
    page.get_by_text('₹0',exact=True).wait_for()
    browser.close()
assert not errors,errors
print('Payment launcher, Ask, web-only guard, cancellation, simulated camera denial/retry and practice receipt passed.')
