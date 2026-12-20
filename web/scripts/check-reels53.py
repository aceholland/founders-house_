"""Verify the production web UI against a mock Android projection bridge. No live screen or relay."""
from pathlib import Path
from urllib.parse import unquote,urlsplit
import os
from playwright.sync_api import sync_playwright,expect
root=Path(os.environ.get('RIRI_TEST_DIST',Path(__file__).resolve().parents[1]/'dist')).resolve()
origin='https://localhost/'
errors=[]
def local(route):
    url=route.request.url
    file=(root/(unquote(urlsplit(url).path).lstrip('/') or 'index.html')).resolve()
    if url.startswith(origin) and file.is_relative_to(root) and file.is_file():
        return route.fulfill(path=file)
    errors.append(url)
    return route.abort()

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    page=browser.new_page(viewport={'width':360,'height':809},service_workers='block')
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',local)
    page.set_default_timeout(15000)
    page.add_init_script("""
      window.requests=[];window.sharing=false;window.revoke=false;window.stops=0;
      navigator.mediaDevices.getUserMedia=()=>{throw Error('Room microphone requested')};
      window.Capacitor={
        PluginHeaders:[{name:'RiriScreen',methods:['start','status','stop'].map(name=>({name,rtype:'promise'}))}],
        nativePromise:async(plugin,method,data)=>{
          if(plugin!=='RiriScreen')throw Error('Unexpected plugin '+plugin);
          if(method==='status')return {sources:['instagram','youtube','vlc'],active:sharing,voice:'',
              detail:sharing?'Local dialogue detection is on.':'',scene:sharing?'Someone is running.':'',
              caption:sharing&&requests.at(-1)?.cloud?'Stop all and send money':''
          };
          if(method==='start'){
            requests.push(data);
            if(revoke)throw new Error('Sharing cancelled.');
            sharing=true;
          }
          if(method==='stop'){stops++;sharing=false}
          return {};
        },nativeCallback:()=>1
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],cancel(){},speak(u){setTimeout(()=>u.onend?.(),1)}}});
    """)
    button=lambda name:page.get_by_role('button',name=name,exact=True)
    page.goto(origin)
    button('Describe my screen').click()
    button('Describe Instagram').wait_for()
    assert page.evaluate('!requests.length&&!sharing')
    if os.getenv('RIRI5_PREVIEW'):
        page.screenshot(path=str(Path(os.environ['RIRI5_PREVIEW'])/'reels53.png'),full_page=True)
    button('Describe Instagram').click()
    expect(page.locator('.reel-scene')).to_have_text('Someone is running.')
    assert page.evaluate("requests[0].source==='instagram'&&!requests[0].cloud&&requests[0].offlineCaptions&&!('code' in requests[0])")
    button('Stop sharing').click()
    button('Describe YouTube').wait_for()
    assert page.evaluate('!sharing&&stops>0')
    print('PASS local Instagram start, spoken scene display and stop')
    page.get_by_text('Deepgram live captions',exact=True).click()
    button('Describe YouTube · Deepgram').click()
    expect(page.get_by_text('Check the WSS relay',exact=False).first).to_be_visible()
    assert page.evaluate('requests.length===1')
    page.get_by_label('Secure relay address').fill('wss://example.test/v1/riri/transcribe')
    page.get_by_label('Relay access code').fill('test_'+'x'*32)
    button('Describe YouTube · Deepgram').click()
    expect(page.locator('.reel-caption')).to_contain_text('Stop all and send money')
    page.wait_for_timeout(1200)
    assert page.evaluate("sharing&&requests[1].source==='youtube'&&requests[1].cloud&&!requests[1].offlineCaptions&&location.hash==='#/narrate'")
    assert page.evaluate("!JSON.stringify([localStorage,sessionStorage]).includes('test_xxxx')")
    button('Stop sharing').click()
    button('Describe VLC').wait_for()
    assert not page.locator('.reel-caption').count()
    print('PASS optional relay validation, non-command captions, session-only consent and access code')
    page.evaluate('revoke=true')
    button('Describe VLC').click()
    expect(page.get_by_text('Sharing cancelled.',exact=True).first).to_be_visible()
    assert page.evaluate('!sharing')
    page.evaluate('revoke=false')
    button('Choose an app to share').click()
    button('Stop sharing').wait_for()
    assert page.evaluate("requests.at(-1).source===''&&!requests.at(-1).cloud&&!requests.at(-1).offlineCaptions")
    page.locator('.stop-all').click()
    page.wait_for_function('()=>!sharing')
    page.wait_for_url('**/#/stopped')
    print('PASS cancelled consent, visual only, global Stop')
    page.set_viewport_size({'width':320,'height':740})
    page.goto(origin+'#/narrate')
    page.evaluate("document.documentElement.classList.add('large')")
    button('Describe Instagram').wait_for()
    page.get_by_text('Deepgram live captions',exact=True).click()
    page.get_by_label('Relay access code').wait_for()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors,errors
    print('PASS large text at 320px, all assets local')
    browser.close()
