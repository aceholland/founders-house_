"""Offline See/Talk checks. Real bundled models, fake camera, audio and speech APIs.

Run python scripts/check-see-browser.py [path/to/build] after a contest build.
No microphone, external connection, real QR, or payment app is needed.
"""
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


WEB = Path(__file__).resolve().parents[1]
DIST = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else WEB / 'dist'
ORIGIN = 'https://localhost/'
ASSETS = set()


def serve(route):
    url = route.request.url
    if url.startswith(ORIGIN):
        relative = unquote(urlsplit(url).path).lstrip('/') or 'index.html'
        # The release build must include the assets. Isolated QA builds can
        # reference the same files in public without duplicating large models.
        for root in ([DIST] if DIST == WEB / 'dist' else [DIST, WEB / 'public']):
            path = (root / relative).resolve()
            if path.is_relative_to(root) and path.is_file():
                ASSETS.add(relative)
                route.fulfill(path=path)
                return
    route.abort()


INPUTS = """
window.voices = []; window.videos = []; window.mics = [];
Object.defineProperty(window, 'speechSynthesis', {value:{
  getVoices(){return []}, cancel(){}, speak(u){voices.push(u.text); setTimeout(()=>u.onend?.(),10)}
}});
window.SpeechRecognition=class {
  start(){if(window.mic)throw Error('concurrent microphones'); window.mic=this}
  abort(){if(window.mic===this)window.mic=null}
};
window.say=text=>{
  if (!window.mic?.onresult) throw Error('No active microphone for '+text);
  mic.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
};
const card=document.createElement('canvas'); card.width=960; card.height=720;
function paint() {
  const c=card.getContext('2d'); c.fillStyle='#fff'; c.fillRect(0,0,960,720);
  c.font='bold 68px Arial'; c.fillStyle='#111';
  c.fillText('LOTUS CLINIC',90,175); c.fillText('Room 204',90,320); c.fillText('Reception',90,455);
}
paint(); setInterval(paint,110);
navigator.mediaDevices.getUserMedia=async opts=>{
  if (opts.video) {
    const stream=card.captureStream(10); videos.push(...stream.getTracks()); return stream;
  }
  if (opts.audio) {
    const ctx=new AudioContext(), dest=ctx.createMediaStreamDestination();
    const sine=ctx.createOscillator(), gain=ctx.createGain(); gain.gain.value=.001;
    sine.connect(gain); gain.connect(dest); sine.start();
    mics.push(...dest.stream.getTracks()); return dest.stream;
  }
  throw Error('Unknown input');
};
"""

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, service_workers='block')
    page.route('**/*', serve)
    page.add_init_script(INPUTS)
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    reply = page.locator('.see-reply')

    def say(phrase):
        page.wait_for_timeout(100)
        page.evaluate('phrase=>say(phrase)', phrase)

    def stopped():
        page.wait_for_url('**/#/stopped')
        page.wait_for_timeout(500)
        assert page.evaluate("!window.mic && [...videos,...mics].every(t=>t.readyState==='ended')")

    page.goto(ORIGIN)
    expect(page.get_by_role('button', name='Start voice control', exact=True)).to_be_focused()
    page.keyboard.press('Enter')
    page.wait_for_function('()=>!!window.mic')
    say('start seeing')
    expect(page.locator('.see-meter')).to_contain_text('Voice on')
    assert page.evaluate("videos.length===1 && videos[0].readyState==='live'"),page.evaluate("({tracks:videos.map(t=>t.readyState),spoken:voices,last:document.body.innerText.slice(0,500)})")
    page.wait_for_function("()=>voices.some(v=>/lotus clinic.*room 204/i.test(v))", timeout=25000)
    assert 'tessdata/eng.traineddata' in ASSETS
    assert 'models/efficientdet_lite0_int8.tflite' in ASSETS
    say('quiet walking')
    expect(reply).to_contain_text('Alerts only')
    say('do not stop walking')
    say('guide me')
    page.evaluate('voices.length = 0')
    say('read text')
    page.wait_for_function("()=>voices.some(v=>/room 204.*reception/i.test(v))")
    assert page.url.endswith('#/see')
    assert page.evaluate("videos.length===1 && videos[0].readyState==='live'")
    print('PASS live camera, quiet walking, no duplicate stream, automatic + requested OCR')

    say('remember my keys are on the kitchen table')
    expect(reply).to_contain_text('Saved')
    say('where did I leave my keys')
    expect(reply).to_contain_text('kitchen table')
    expect(reply).to_contain_text('unverified')
    say('find button Reception')
    expect(reply).to_contain_text('middle left')
    say('faces')
    expect(reply).to_contain_text('permission')
    say('scan and pay')
    expect(reply).to_contain_text('No payment code found',timeout=7500)
    assert page.url.endswith('#/see')
    say('stop everything')
    stopped()
    print('PASS memory with source, locate label, face consent prompt, no-QR response, spoken Stop')

    page.goto(ORIGIN + '#/see')
    page.get_by_role('button', name='Start camera', exact=True).click()
    page.get_by_text('Road sound alerts', exact=True).click()
    expect(page.get_by_text('Listening for horns, sirens and alarms', exact=True)).to_be_visible()
    page.wait_for_timeout(3300)
    expect(page.get_by_text('Listening for horns, sirens and alarms', exact=True)).to_be_visible()
    assert 'models/yamnet.tflite' in ASSETS
    assert page.evaluate("!window.mic && mics.length===1 && mics[0].readyState==='live'")
    page.locator('.stop-all').click()
    stopped()
    print('PASS YAMNet on synthetic audio, exclusive input and track release')

    page.goto(ORIGIN+'#/')
    page.get_by_role('button',name='Ask',exact=True).click()
    page.get_by_label('Request',exact=True).fill('read text')
    page.get_by_role('button',name='Submit request',exact=True).click()
    expect(reply).to_contain_text('Room 204',timeout=15000)
    assert page.evaluate("videos.filter(t=>t.readyState==='live').length===1 && !window.mic")
    page.get_by_role('button',name='Scan & pay',exact=True).click()
    page.get_by_role('button',name='Cancel scan',exact=True).click()
    expect(reply).to_contain_text('Scan cancelled.')
    page.wait_for_timeout(3500)
    expect(reply).to_contain_text('Scan cancelled.')
    page.locator('.stop-all').click()
    stopped()
    print('PASS typed read command from Home, no microphone, QR cancel without late timeout')

    page.goto(ORIGIN + '#/talk')
    page.get_by_role('button', name='Start captions', exact=True).click()
    say('Hello teacher unknownword')
    canvas = page.locator('.caption-card canvas')
    expect(canvas).to_have_attribute('aria-label', re.compile(r'hello, teacher$', re.I))
    assert 'signs/reference_templates.bin' in ASSETS
    first = canvas.evaluate('el=>el.toDataURL()')
    page.wait_for_function("data=>document.querySelector('.caption-card canvas').toDataURL()!==data", arg=first)
    expect(page.locator('.captions')).to_contain_text('unknownword')
    say('unrecognizedword')
    expect(page.get_by_text('No matching signs for this caption.', exact=True)).to_be_visible()
    expect(canvas).to_have_count(0)
    say('stop all')
    stopped()
    assert not errors, errors
    print('PASS local sign templates, animated caption avatar and unknown-word fallback')
    browser.close()
