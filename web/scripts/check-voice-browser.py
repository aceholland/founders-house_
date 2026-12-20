"""Local browser flow test. Speech and haptics are synthetic, all outbound requests blocked."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import sys

from playwright.sync_api import sync_playwright, expect

WEB = Path(__file__).resolve().parents[1]
DIST = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else WEB / 'dist'
ORIGIN = 'https://localhost/'


def serve(route):
    url = route.request.url
    if url.startswith(ORIGIN):
        relative = unquote(urlsplit(url).path).lstrip('/') or 'index.html'
        # Isolated QA builds can omit copies of the large local assets. A real
        # release must serve everything from its own distribution directory.
        for root in ([DIST] if DIST == WEB / 'dist' else [DIST, WEB / 'public']):
            path = (root / relative).resolve()
            if path.is_relative_to(root) and path.is_file():
                route.fulfill(path=path)
                return
    route.abort()


STUBS = """
window.voices = []; window.buzz = []; window.requests = 0; window.starts = 0;
Object.defineProperty(window, 'speechSynthesis', {value:{
  getVoices(){return []}, cancel(){}, speak(u){voices.push(u.text); setTimeout(()=>u.onend?.(),5)}
}});
Object.defineProperty(navigator,'vibrate',{value:pattern=>{buzz.push(pattern);return true}});
navigator.mediaDevices.getUserMedia=async ()=>{requests++; throw new DOMException('Denied','NotAllowedError')};
window.SpeechRecognition=class {
  start(){if(window.mic) throw Error('concurrent microphones');window.mic=this;starts++}
  abort(){if(window.mic===this)window.mic=null}
};
window.say=text=>{
  if (!window.mic?.onresult) throw Error('No active microphone for '+text);
  mic.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
};
"""

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True,
                                  args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, service_workers='block')
    page.route('**/*', serve)
    page.add_init_script(STUBS)
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def say(phrase):
        page.evaluate('t=>say(t)', phrase)
        page.wait_for_timeout(180)

    def button(label):
        return page.get_by_role('button', name=label, exact=True)

    def profile():
        return page.evaluate("JSON.parse(localStorage.getItem('riri.profile.v1'))")

    def stopped():
        page.wait_for_url('**/#/stopped')
        page.wait_for_timeout(520)
        assert not page.evaluate('!!window.mic')
        assert not profile()['voiceControl']

    page.goto(ORIGIN)
    expect(button('Start voice control')).to_be_focused()
    assert page.evaluate('starts===0 && requests===0 && voices.length===0')
    page.keyboard.press('Enter')
    page.wait_for_function('()=>!!window.mic')
    page.wait_for_timeout(120)
    say('set up Riri')
    say('seeing')
    say('continue')
    say('my name is Asha Rao')
    say('contact name is Dev')
    say('contact number 9876543210')
    say('keep listening')
    say('finish')
    p = profile()
    assert p['wakeName'] == 'Asha Rao' and p['contactName'] == 'Dev' and p['contactPhone'] == '9876543210'
    assert p['needs'] == ['vision'] and p['voiceControl']
    say('turn on high contrast')
    assert page.evaluate("document.documentElement.classList.contains('contrast')")
    say('open all 13 tools')
    assert page.url.endswith('#/tools')
    say('plan my trip')
    page.wait_for_selector('#screen-title')
    say('read slip')
    assert page.url.endswith('#/trip') and 'Sample appointment' in page.evaluate('voices.at(-1)')
    say('open settings')
    say('add alert word SOS')
    assert page.evaluate("localStorage.getItem('riri.alertWords.v1')") == 'sos'
    print('PASS cold launch focus, opt-in, hands-free setup, preferences, tools and contextual read slip')

    say('open Talk')
    button('Start captions').wait_for()
    say('start captions')
    say('Hello teacher. S O S')
    expect(page.locator('.banner-text')).to_contain_text('Heard SOS')
    expect(page.locator('.caption-card canvas')).to_be_visible()
    assert page.evaluate('buzz.some(p=>Array.isArray(p)&&p.length>0)')
    say('stop everything')
    stopped()
    print('PASS Talk avatar, custom SOS word alert, vibration request and spoken Stop during captions')

    page.goto(ORIGIN + '#/class')
    button('Caption the teacher').click()
    say('Please wait at the bus stop')
    say('Asha Rao, please come in.')
    expect(page.locator('.banner-text')).to_contain_text('Someone said your name')
    say('stop')
    stopped()
    notes = page.evaluate("JSON.parse(localStorage.getItem('guide.classnotes.v1'))")
    assert [x['text'] for x in notes] == ['Please wait at the bus stop', 'Asha Rao, please come in.']
    print('PASS Class name alert and no Stop saved to notes')

    page.goto(ORIGIN + '#/sound')
    page.get_by_text('Alert when someone says', exact=False).first.click()
    say('Sasha, hello.')
    assert not page.locator('.sound-panel').get_by_text('Someone said your name').count()
    say('SOS')
    expect(page.locator('.sound-panel')).to_contain_text('Heard SOS')
    say('stop all')
    stopped()
    page.goto(ORIGIN + '#/setup')
    button('Set up by voice').click()
    page.wait_for_timeout(100)
    say('my name is Riya')
    say('continue')
    say('finish')
    assert profile()['wakeName'] == 'Riya' and not profile()['voiceControl']
    assert not page.evaluate('!!window.mic')
    print('PASS Sound word alerts and optional setup without continued listening')
    page.reload()
    page.wait_for_timeout(300)
    assert page.evaluate('starts===0 && requests===0')
    assert not errors, errors
    print('PASS no microphone restart after reload, no page errors')
    browser.close()
