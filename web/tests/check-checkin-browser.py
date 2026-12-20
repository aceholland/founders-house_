"""Offline UI checks. Test speech, vibration and positions are synthetic."""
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
        path = (DIST / relative).resolve()
        if path.is_relative_to(DIST) and path.is_file():
            route.fulfill(path=path)
            return
    route.abort()


STUBS = """
window.spoken = []; window.buzz = []; window.geos = 0; window.ends = 0;
window.reads = 0;
window.Capacitor={
  PluginHeaders:[{name:'RiriActions',methods:[{name:'status',rtype:'promise'},{name:'addListener',rtype:'callback'}]}],
  nativePromise:async(plugin,method)=>{
    if(plugin!=='RiriActions' || method!=='status')throw Error('unexpected bridge call');
    reads++;
    if(window.delayStatus)await new Promise(resolve=>{window.releaseStatus=resolve});
    return {battery:15,volume:25,charging:false,network:'Offline'};
  },
  nativeCallback:()=>1
};
window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
Object.defineProperty(window, 'speechSynthesis', {value:{
  getVoices(){return [{name:'Local',voiceURI:'local',localService:true,lang:'en-GB'},
                      {name:'Remote',voiceURI:'remote',localService:false,lang:'en-IN'}]},
  cancel(){}, speak(u){spoken.push([u.text,u.voice?.voiceURI]);setTimeout(()=>u.onend?.(),5)}
}});
Object.defineProperty(navigator,'vibrate',{value:p=>{buzz.push(p);return true}});
Object.defineProperty(navigator,'geolocation',{value:{
  watchPosition(cb){window.fix=cb;return ++geos},clearWatch(){ends++}
}});
window.SpeechRecognition=class {
  start(){if(window.mic) throw Error('concurrent microphones');window.mic=this;}
  abort(){if(window.mic===this)window.mic=null}
};
window.say=text=>mic.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
"""

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width': 360, 'height': 800}, service_workers='block')
    page.route('**/*', serve)
    page.add_init_script(STUBS)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def say(phrase):
        page.evaluate('t=>say(t)', phrase)
        page.wait_for_timeout(210)

    def button(label):
        return page.get_by_role('button', name=label, exact=True)

    page.goto(ORIGIN)
    button('Start voice control').click()
    page.wait_for_timeout(200)
    say('open settings')
    page.get_by_text('More output options',exact=True).click()
    page.locator('#speech-voice').select_option('local')
    expect(page.locator('#speech-voice option')).to_have_count(2)
    button('Test voice').click()
    assert page.evaluate("spoken.at(-1)[1]==='local'")
    page.wait_for_timeout(80)
    say('require wake phrase')
    expect(page.locator('.voice-pill')).to_contain_text('Say Hey Riri')
    say('open check ins')
    assert page.url.endswith('#/settings')
    say('Hey Riri')
    expect(page.locator('.voice-pill')).to_contain_text('Say one command')
    say('open check ins')
    expect(page.locator('#screen-title')).to_have_text('Check-ins')
    expect(page.locator('.voice-pill')).to_contain_text('Say Hey Riri')
    assert page.evaluate('geos===0 && document.documentElement.scrollWidth<=innerWidth')
    print('PASS local-only installed voice, playback request, closed and single-turn wake window')
    say('Hey Riri start check in')
    expect(button('Clear check-in')).to_be_visible()
    button('Enable battery cue').click()
    page.wait_for_function("()=>reads===1 && buzz.filter(p=>JSON.stringify(p)==='[200,120,200]').length===1")
    page.wait_for_timeout(100)
    say('Hey Riri name place local library')
    expect(page.get_by_label('Place name',exact=True)).to_have_value('local library')
    assert page.evaluate('geos===0')
    say('Hey Riri use my location for place alert')
    expect(button('Clear place alert')).to_be_visible()
    assert page.evaluate('geos===1 && ends===0')
    page.evaluate('window.delayStatus=true')
    button('Enable battery cue').click()
    page.wait_for_function('()=>!!window.releaseStatus')
    say('Hey Riri go home')
    page.evaluate('releaseStatus()')
    caption = page.locator('[data-reminder]')
    expect(caption).to_contain_text('Low battery')
    assert caption.evaluate('el=>getComputedStyle(el).pointerEvents')=='none'
    page.wait_for_timeout(100)
    say('Hey Riri open check ins')
    expect(caption).to_have_count(0)
    expect(button('Clear place alert')).to_be_visible()
    expect(button('Clear check-in')).to_be_visible()
    say('stop all')
    page.wait_for_url('**/#/stopped')
    assert page.evaluate("!window.mic && ends===1 && !JSON.stringify(localStorage).includes('local library')")
    page.goto(ORIGIN+'#/checkin')
    expect(button('Check in after 15 minutes')).to_be_visible()
    assert page.evaluate('geos===1')
    button('Check in after 15 minutes').click()
    page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
                    document.dispatchEvent(new Event('visibilitychange'))}""")
    expect(button('Check in after 15 minutes')).to_be_visible()
    assert not errors, errors
    print('PASS separate location consent, route persistence, non-blocking battery caption, Stop, privacy and hidden teardown')
    browser.close()
