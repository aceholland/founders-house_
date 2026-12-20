"""Check Riri 5.2 against walkthrough actions on the offline packaged web assets.
Chrome uses the local models, mock microphone audio and haptic logging.
"""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright,expect
import os
dist=Path(os.getenv("RIRI_TEST_DIST",Path(__file__).resolve().parents[1]/'dist')).resolve()
assert (dist/'index.html').is_file()
origin='https://localhost/'
errors=[]
def local(route):
    url=route.request.url
    relative=unquote(urlsplit(url).path).lstrip('/') or 'index.html'
    path=(dist/relative).resolve()
    if url.startswith(origin) and path.is_relative_to(dist) and path.is_file():
        return route.fulfill(path=path)
    errors.append(url)
    route.abort()

with sync_playwright() as api:
    browser=api.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking'])
    page=browser.new_page(viewport={'width':390,'height':850},service_workers='block')
    page.set_default_timeout(25000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',local)
    page.add_init_script("""
      localStorage.setItem('riri.profile.v1',JSON.stringify({speech:false,voiceControl:false}));
      window.pulses=[];window.requests=0;window.sources=[];
      Object.defineProperty(navigator,'vibrate',{value:p=>{pulses.push(p);return true}});
      for(const method of ['watchPosition','getCurrentPosition'])navigator.geolocation[method]=()=>{window.requests++;throw Error('GPS must stay off')};
      navigator.mediaDevices.getUserMedia=async options=>{
        window.requests++;
        if(!options.audio||options.video)throw Error('Unexpected camera request');
        const ctx=new AudioContext({sampleRate:48000});
        const dest=ctx.createMediaStreamDestination();
        const oscillator=ctx.createOscillator(),gain=ctx.createGain();
        oscillator.frequency.value=784;gain.gain.value=.35;
        oscillator.connect(gain);gain.connect(dest);oscillator.start();await ctx.resume();
        window.sources.push(dest.stream.getAudioTracks()[0]);
        return dest.stream;
      };
    """)
    go=lambda path:page.goto(origin+'#/'+path)
    button=lambda name:page.get_by_role('button',name=name,exact=True)
    tap=lambda name:button(name).click()
    text=lambda name:page.get_by_text(name,exact=True)
    go('routes')
    tap('Try school route')
    expect(page.locator('#aid-r')).to_have_value('manual')
    expect(page.locator('#from option:checked')).to_have_text('Garden gate')
    expect(page.locator('#to option:checked')).to_have_text('School')
    page.get_by_text('Mapped surfaces include',exact=False).first.wait_for()
    tap('Read route aloud')
    assert button('Follow with GPS').count()==0 and button('Roll with Riri').count()==0
    page.get_by_role('radio',name='Hazard',exact=True).click()
    tap('Rough surface')
    tap('Mark selected start')
    tap('Confirm report')
    text('Hazard reports (1)').click()
    tap('Check entrance')
    tap('Read sample entrance sign')
    button('Review sign text RAMP CLOSED').click(timeout=65000)
    tap('Confirm and save')
    button('Edit entrance note').wait_for()
    tap('Exit practice map')
    text('Hazard reports (0)').wait_for()
    assert page.evaluate("requests===0 && !Object.keys(localStorage).some(k=>k.startsWith('riri.entrance.'))")
    print('PASS real wheelchair routes, surface details and OCR entrance check in practice with isolated reports')
    go('talk?mode=tosign')
    tap('Try a greeting')
    page.locator('canvas[aria-label^="Sign avatar signing:"]').first.wait_for()
    field=page.get_by_label('Text to sign',exact=True)
    field.fill('डॉक्टर')
    tap('Show signs')
    page.locator('canvas[aria-label="Sign avatar signing: doctor"]').first.wait_for()
    tap('Replay signs')
    field.fill('qwertyunknown')
    tap('Show signs')
    page.get_by_text('Not in the vocabulary yet',exact=False).first.wait_for()
    assert page.locator('canvas[aria-label^="Sign avatar signing:"]').count()==0
    print('PASS greeting, Hindi sign lookup, replay and unknown input')
    go('class')
    tap('Read sample board')
    button('Add sample to class notes').wait_for(timeout=65000)
    text('Class notes (0)').wait_for()
    tap('Add sample to class notes')
    text('Class notes (1)').click()
    page.get_by_role('checkbox',name='Board · Rain falls from clouds.').check()
    text('Study selected notes').click()
    page.get_by_label('Ask about these notes',exact=True).fill('Rain')
    tap('Find answer in notes')
    tap('Open class notebook')
    expect(page.get_by_role('textbox',name='Notes or article',exact=True)).to_have_value('Rain falls from clouds.',timeout=25000)
    go('library')
    tap('Sample document')
    tap('Open this document')
    tap('Ask about this text')
    expect(page.get_by_role('textbox',name='Notes or article',exact=True)).to_have_value('Rain falls from clouds. Sunlight warms water. Water evaporates and forms clouds again.',timeout=25000)
    go('library')
    tap('Sample article')
    tap('Open this document')
    tap('Next section')
    tap('Clear selection')
    tap('Sample photo')
    tap('Describe this photo')
    page.locator('.library-photo').wait_for(timeout=90000)
    assert page.evaluate("requests===0")
    print('PASS real board and photo OCR, explicit note selection and local document handoff')
    go('media?view=stories')
    text('Read your own text').click()
    tap('Try a sample story')
    tap('Open this story')
    tap('Next sentence')
    tap('Next word')
    tap('Braille word')
    page.locator('#btext').wait_for()
    page.locator('#btext').fill('bus stop')
    tap('Next cell')
    tap('Next word')
    page.get_by_role('radio',name='Quick').click()
    tap('Vibrate word')
    page.wait_for_function('pulses.some(p=>Array.isArray(p)&&p.length>1)')
    tap('Open touch reader')
    button('Previous cell').last.wait_for()
    print('PASS passage, sentence and word navigation, Braille handoff and vibration requests')
    go('sound')
    tap('Start listening')
    button('Stop listening').wait_for(timeout=45000)
    text('Teach a new sound').click()
    tap('Teach a sound')
    page.get_by_label('Name of the sound').fill('Practice tone')
    for n in range(1,4):
        tap('Record example '+str(n))
    tap('Save sound')
    button('Delete Practice tone').wait_for()
    tap('Stop listening')
    assert page.evaluate("requests===1 && sources.length===1 && sources[0].readyState==='ended'")
    tap('Delete Practice tone')
    print('PASS sound learning on 48 kHz synthetic input, three examples, release and removal')
    browser.close()
assert not errors,errors
