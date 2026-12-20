"""Synthetic conversation and adaptive access checks for Riri 5. Fully local."""
import sys
import base64
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1]
DIST = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else WEB / 'dist'
ORIGIN = 'https://localhost/'
errors = []
external = []


def serve(route):
    url = route.request.url
    if url.startswith(ORIGIN):
        relative = unquote(urlsplit(url).path).lstrip('/') or 'index.html'
        for root in ([DIST] if DIST == WEB / 'dist' else [DIST, WEB / 'public']):
            resource = (root / relative).resolve()
            if resource.is_relative_to(root) and resource.is_file():
                route.fulfill(path=resource)
                return
    else:
        external.append(url)
    route.abort()


stubs = """
localStorage.setItem('riri.profile.v1',JSON.stringify({onboarded:true,speech:false,needs:['hearing'],wakeName:'Asha'}));
window.started=0;window.mic=null;window.spoken=[];window.cameras=0;
navigator.mediaDevices.getUserMedia=async()=>{cameras++;throw new DOMException('Denied','NotAllowedError')};
Object.defineProperty(window,'speechSynthesis',{value:{
  getVoices(){return []},cancel(){},speak(u){spoken.push(u.text);setTimeout(()=>u.onend?.(),1)}
}});
window.SpeechRecognition=class {
  start(){if(mic)throw Error('Two recognizers');window.mic=this;started++}
  abort(){if(window.mic===this)window.mic=null}
};
window.say=(t)=>mic.onresult({resultIndex:0,results:[Object.assign([{transcript:t}],{isFinal:true})]});
"""

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width': 320, 'height': 760}, service_workers='block')
    page.route('**/*', serve)
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.add_init_script(stubs)
    page.set_default_timeout(5000)

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def mode(name):
        page.get_by_role('radio', name=name, exact=True).click()

    def fit():
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), page.url

    page.goto(ORIGIN + '#/sound')
    page.get_by_text('Adjust individual sounds',exact=True).click()
    expect(page.get_by_role('slider', name='Siren nearby')).to_be_visible()
    fit()
    page.get_by_text('Alert when someone says', exact=False).first.click()
    page.wait_for_function('!!window.mic')
    page.evaluate("say('Asha please come to reception')")
    expect(page.locator('.sound-panel')).to_contain_text('Someone said your name')
    button('Switch to live captions').click()
    button('Stop captions').wait_for()
    assert page.evaluate("window.started===2&&!!window.mic")
    page.evaluate("say('Good morning');say('Good morning.')")
    expect(page.locator('.captions .cap-old')).to_have_count(1)
    expect(page.locator('.captions')).not_to_contain_text('reception')
    page.get_by_label('Reply',exact=True).fill('Yes')
    mode('Phrases')
    assert page.evaluate('!window.mic')
    button('Thank you').click()
    button('Add to reply').click()
    expect(page.get_by_label('Reply',exact=True)).to_have_value('Yes Thank you')
    expect(page.locator('.captions .cap-old')).to_have_count(1)
    assert page.evaluate('!window.mic&&spoken.length===0')
    fit()
    button('Speak reply').click()
    page.wait_for_function("spoken.includes('Yes Thank you')")
    page.get_by_text('Review conversation', exact=True).click()
    button('Open conversation in Notebook').click()
    expect(page.get_by_label('Notes or article')).to_have_value('Good morning\nYou: Yes Thank you')
    assert 'morning' not in page.url
    page.goto(ORIGIN + '#/talk')
    button('Start captions').wait_for()
    assert page.evaluate("!window.mic&&window.started===2")
    expect(page.locator('.captions .cap-old')).to_have_count(0)
    print('PASS word alert, one-use Talk handoff, no repeated captions, draft through phrase board, spoken and reviewed conversation into Notebook')

    page.goto(ORIGIN + '#/class')
    button('Caption the teacher').click()
    page.wait_for_function('!!window.mic')
    page.evaluate("say('Rain falls from clouds.');say('Rain falls from clouds.');say('Read this page.')")
    expect(page.locator('.captions .cap-old')).to_have_count(2)
    page.get_by_text('Class notes (2)',exact=True).click()
    page.get_by_role('checkbox', name='Class · Rain falls from clouds.').check()
    page.get_by_text('Study selected notes',exact=True).click()
    button('Open class notebook').click()
    expect(page.get_by_label('Notes or article')).to_have_value('Rain falls from clouds.')
    assert page.evaluate('!window.mic')
    print('PASS duplicate teacher captions dropped, only selected notes carried across, microphone released')

    page.goto(ORIGIN + '#/control')
    button('Calibrate my gestures').click()
    expect(page.get_by_text('Camera permission was denied.',exact=True)).to_be_visible()
    assert page.evaluate('cameras===1 && !window.mic')
    fit()
    page.goto(ORIGIN + '#/routes')
    page.locator('#aid-r').select_option('manual')
    page.wait_for_function("document.querySelectorAll('#from option').length>2")
    assert page.evaluate('cameras===1 && !window.mic')
    fit()
    fixture = b"""<osm version="0.6">
    <node id="1" lat="12.9" lon="77.6"><tag k="name" v="Gate"/></node>
    <node id="2" lat="12.901" lon="77.601"><tag k="name" v="School"/></node>
    <way id="77"><nd ref="1"/><nd ref="2"/><tag k="highway" v="footway"/>
    <tag k="width" v="2"/><tag k="surface" v="asphalt"/></way></osm>"""
    page.get_by_text('Map data',exact=True).click()
    page.locator('input[type=file][accept*=".osm"]').set_input_files({
        'name':'test.osm','mimeType':'application/xml','buffer':fixture,
    })
    page.locator('#from').select_option(label='Gate')
    page.locator('#to').select_option(label='School')
    button('Check entrance').click()
    sign = page.evaluate("""() => {
      const c = document.createElement('canvas');
      c.width=940; c.height=200;
      const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,940,200);
      ctx.fillStyle='black';ctx.font='bold 68px Arial';ctx.fillText('RAMP CLOSED',80,120);
      return c.toDataURL().split(',')[1];
    }""")
    page.locator('input[type=file][accept*="image/jpeg"]').set_input_files({
        'name':'sign.png','mimeType':'image/png','buffer':base64.b64decode(sign),
    })
    clue = page.get_by_role('button',name='Review sign text RAMP CLOSED')
    expect(clue).to_be_visible(timeout=42000)
    clue.click()
    expect(page.locator('#entrance-note')).to_have_value('RAMP CLOSED')
    saved = "() => Object.keys(localStorage).filter(k=>k.startsWith('riri.entrance.')).length"
    assert page.evaluate(saved)==0
    button('Confirm and save').click()
    expect(button('Edit entrance note')).to_be_visible()
    assert page.evaluate(saved)==1
    fit()
    button('Edit entrance note').click()
    page.locator('#entrance-note').fill('Side door lift')
    button('Confirm and save').click()
    expect(page.get_by_text('Side door lift',exact=False)).to_be_visible()
    page.once('dialog',lambda dialog:dialog.accept())
    button('Delete note').click()
    expect(button('Check entrance')).to_be_visible()
    assert page.evaluate(saved)==0
    print('PASS real local sign OCR, explicit save, edit, deletion and no automatic access claim')
    button('Roll with Riri').click()
    expect(page.get_by_text('Start to use the camera and GPS for this route.')).to_be_visible()
    assert page.evaluate('cameras===1 && !window.mic')
    print('PASS calibration decline, wheelchair route to Walk, 320px screens, no camera or microphone restart')
    assert not errors,errors
    assert not external,external
    browser.close()
