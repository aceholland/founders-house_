"""Exercise the actual 5.2 browser bundle, including the practice input to on-device models."""
import os,re
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright,expect

web=Path(__file__).resolve().parents[1]
dist=Path(os.getenv('RIRI_TEST_DIST',web/'dist')).resolve()
origin='https://localhost/'
errors=[]
seen=set()
def serve(route):
    url=route.request.url
    f=(dist/(unquote(urlsplit(url).path)[1:] or 'index.html')).resolve()
    if not url.startswith(origin) or not f.is_relative_to(dist) or not f.is_file():
        errors.append(url);return route.abort()
    seen.add(f.name)
    if f.suffix=='.m4a':return route.fulfill(path=f,content_type='audio/mp4')
    route.fulfill(path=f)

with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    page=browser.new_page(viewport={'width':390,'height':844},service_workers='block')
    page.set_default_timeout(20000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.add_init_script("""
      window.devices=0; window.played=0;
      const stream=HTMLCanvasElement.prototype.captureStream;
      window.tracks=[];
      HTMLCanvasElement.prototype.captureStream=function(fps){
        const feed=stream.call(this,fps);tracks.push(...feed.getTracks());return feed;
      };
      navigator.mediaDevices.getUserMedia=async()=>{devices++;throw Error('Physical sensor attempted')};
      document.addEventListener('playing',e=>{if(e.target.tagName==='AUDIO')played++},true);
      localStorage.setItem('riri.profile.v1',JSON.stringify({speech:false,voiceControl:false,readSteadyPrint:true}));
      window.SpeechRecognition=class {
        start(){window.mic=this} abort(){window.mic=null} stop(){window.mic=null}
      };
      window.say=text=>window.mic.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
    """)
    button=lambda title:page.get_by_role('button',name=title,exact=True)
    reply=page.locator('.see-reply')
    def launch(key,practice=True):
        page.goto(origin+'#/tour?at='+key)
        page.locator('.tour-card').wait_for()
        button('Try sample' if practice else 'Open this step').click()
        page.locator('.tour-bar').wait_for()
        if practice:expect(page.locator('.tour-status')).to_contain_text('Practice image')
    def stop():
        page.locator('.stop-all').click()
        page.wait_for_url('**/#/stopped')
        expect(page.locator('.tour-bar')).to_have_count(0)
        page.wait_for_function('tracks.every(t=>t.readyState==="ended")')
        assert page.evaluate('devices')==0
    def say(text):
        page.wait_for_function('!!window.mic?.onresult')
        page.evaluate('t=>say(t)',text)
        page.wait_for_timeout(300)
    def screenshot(file):
        if os.environ.get('RIRI5_PREVIEW'):
            page.screenshot(path=str(Path(os.environ['RIRI5_PREVIEW'])/file))
    page.goto(origin)
    page.locator('.tour-entry').click()
    page.locator('.tour-card').wait_for()
    page.get_by_label('Find a step').fill('01:18')
    page.locator('.tour-list button').first.click()
    expect(page.locator('.tour-card h2')).to_have_text('Read without tapping')
    screenshot('tour.png')
    button('Play narration').click()
    expect(button('Stop audio')).to_be_visible()
    page.wait_for_timeout(550)
    expect(button('Stop audio')).to_be_visible()
    button('Stop audio').click()
    assert '11.m4a' in seen
    page.set_viewport_size({'width':320,'height':740})
    page.evaluate("document.documentElement.classList.add('large')")
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.evaluate("document.documentElement.classList.remove('large')")
    page.set_viewport_size({'width':390,'height':844})
    print('PASS narration, timestamp lookup, accessible layout',flush=True)
    button('Try sample').click()
    button('Start camera').click()
    expect(reply).to_contain_text('204',timeout=48000)
    assert page.evaluate('tracks.length===1')
    screenshot('clinic.png')
    button('Next demo').click()
    expect(page.locator('.tour-top')).to_contain_text('Find a button')
    page.get_by_role('navigation').get_by_role('button',name='Ask',exact=True).click()
    page.get_by_label('Request',exact=True).fill('Find button Reception')
    button('Submit request').click()
    expect(reply).to_contain_text('middle left',timeout=38000)
    assert page.evaluate('tracks.length===1')
    stop()
    print('PASS on-device clinic OCR and Ask button location in one sample session',flush=True)
    launch('see05')
    button('Start camera and voice').click()
    page.locator('.see-meter').wait_for()
    say('alerts only')
    say('remember scenes')
    say('set place Blue desk')
    say('teach my wallet')
    expect(reply).to_contain_text('Center your wallet')
    for i in range(3):
        say('capture view')
        expect(reply).to_contain_text('View '+str(i+1)+' saved' if i<2 else 'Three views ready',timeout=24000)
        page.wait_for_timeout(450)
    say('save item')
    button('Next demo').click()
    page.wait_for_timeout(5900)
    say('where did I leave my wallet')
    expect(reply).to_contain_text(re.compile('blue desk',re.I),timeout=15000)
    stop()
    assert not page.evaluate('JSON.stringify(localStorage).toLowerCase().includes("blue desk")')
    print('PASS wallet training with real MobileNet features, recall, temporary storage and session stop',flush=True)
    launch('see13')
    page.get_by_role('radio',name='Handwriting',exact=True).click()
    page.get_by_role('radio',name='Single line',exact=True).click()
    button('Open camera').click()
    page.wait_for_timeout(750)
    button('Read this page').click()
    expect(page.locator('.ocr-text')).to_contain_text('HELLO',timeout=55000)
    stop()
    print('PASS handwritten sample via live frame and local model',flush=True)
    launch('see16',False)
    button('Scan sample code').click()
    page.get_by_label('Amount in rupees',exact=True).fill('200')
    button('Review amount').click()
    button('Cancel review').click()
    expect(reply).to_contain_text('cancelled')
    button('Scan sample code').click()
    page.get_by_label('Amount in rupees',exact=True).fill('300')
    button('Review amount').click()
    button('Finish practice review').click()
    expect(reply).to_contain_text('₹0 sent')
    stop()
    print('PASS decoded local QR, cancellation and zero-value review without any bank app',flush=True)
    assert not errors,errors
    browser.close()
