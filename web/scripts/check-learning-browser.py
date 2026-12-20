"""Offline read-along checks. Synthetic enrollment fixture tests lookup and playback only."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import sys
from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1]
DIST = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else WEB / 'dist'
ORIGIN = 'https://localhost/'


def serve(route):
    if route.request.url.startswith(ORIGIN):
        relative = unquote(urlsplit(route.request.url).path).lstrip('/') or 'index.html'
        for root in ([DIST] if DIST == WEB / 'dist' else [DIST, WEB / 'public']):
            path = (root / relative).resolve()
            if path.is_relative_to(root) and path.is_file():
                route.fulfill(path=path)
                return
    route.abort()


FIXTURE = """
window.pulses=[];
Object.defineProperty(navigator,'vibrate',{value:pattern=>{window.pulses.push(pattern);return true}});
const point = { x:.1, y:.1, z:.1 };
const frame = { pose:Array(11).fill(point), left:null, right:{ wrist:point, palmScale:.4, shape:Array(21).fill(point) } };
const sample = { frames:Array(32).fill(frame), durationMs:1000 };
localStorage.setItem('guide.signs.v1',JSON.stringify([{id:'fixture',label:'Mina',examples:[sample,sample]}]));
window.SpeechRecognition=class {
  start(){ window.mic=this; }
  abort(){ window.mic=null; }
};
window.say=text=>mic.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
"""

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width':390,'height':844}, service_workers='block')
    page.set_default_timeout(5000)
    page.route('**/*', serve)
    page.add_init_script(FIXTURE)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))

    def click(label):
        page.get_by_text(label,exact=True).first.click()

    def selected(value):
        expect(page.locator('.story-word strong')).to_have_text(value)

    def avatar(value):
        expect(page.locator('canvas[aria-label^="Sign avatar signing:"]').first).to_have_attribute(
            'aria-label', 'Sign avatar signing: ' + value)

    page.goto(ORIGIN+'#/media?view=stories')
    selected('Good morning')
    avatar('good morning')
    click('Next sentence')
    selected('Mina')
    avatar('Mina')
    click('Next word')
    selected('sees')
    click('Previous sentence')
    selected('Good morning')
    click('Starting to read')
    selected('सुबह')
    click('Next sentence')
    selected('वहाँ')
    click('Read your own text')
    page.get_by_label('Story text', exact=True).fill('नमस्ते दोस्त। Mina loves rainbows.')
    click('Open this story')
    selected('नमस्ते')
    avatar('hello')
    click('Next sentence')
    selected('Mina')
    click('Play story')
    selected('loves')
    click('Pause')
    click('Vibrate word')
    page.wait_for_function('()=>pulses.filter(p=>p?.length===12).length>=2')
    click('Braille word')
    expect(page.locator('#btext')).to_have_value('loves')
    assert 'loves' not in page.url
    print('PASS bilingual stories, sentence navigation, imported text, personal avatar, tactile word and private Braille handoff')

    page.goto(ORIGIN+'#/media')
    click('Lesson captions')
    page.locator('.reading-transcript button').nth(1).click()
    selected('Teacher')
    avatar('teacher')
    click('Close words')
    page.locator('input[accept*=".vtt"]').set_input_files({
        'name':'personal.vtt','mimeType':'text/vtt',
        'buffer':b'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nMina\n'
    })
    custom = page.locator('.reading-transcript button').filter(has_text='Mina')
    custom.wait_for(state='attached')
    if not custom.is_visible():
        click('Lesson captions')
    custom.click()
    selected('Mina')
    avatar('Mina')
    click('Close words')
    click('Sign dictionary')
    page.get_by_label('Search signs', exact=True).fill('डॉक्टर')
    click('doctor')
    click('Example 2')
    expect(page.locator('.dict-player video')).to_have_attribute('src', ORIGIN+'signs/doctor_alt.mp4')
    print('PASS supplied and custom lesson cues, Hindi dictionary search and second reference clip')

    page.goto(ORIGIN+'#/class')
    click('Caption the teacher')
    page.evaluate('say("Mina studies chemistry")')
    avatar('Mina')
    click('Explore caption words')
    selected('Mina')
    click('Next word')
    selected('studies')
    click('Teach this sign')
    expect(page.get_by_label('Phrase',exact=True)).to_have_value('studies')
    assert 'studies' not in page.url
    assert not page.evaluate('!!window.mic')
    print('PASS Classroom taught sign and private teaching handoff without camera activation')

    page.goto(ORIGIN+'#/braille')
    page.locator('#btext').fill('household next')
    click('Next word')
    expect(page.locator('.bcell-focus')).to_contain_text('Letter n')
    click('Previous word')
    expect(page.locator('.bcell-focus')).to_contain_text('Letter h')
    click('Vibrate word')
    expect(page.locator('.screen')).to_contain_text('Cell 1 of 9')
    page.locator('.stop-all').click()
    page.wait_for_url('**/#/stopped')
    before = page.evaluate('pulses.length')
    page.wait_for_timeout(2000)
    assert before == page.evaluate('pulses.length')
    assert not errors, errors
    print('PASS whole-word Braille and cancellation of all pending pulses on Stop')
    browser.close()
