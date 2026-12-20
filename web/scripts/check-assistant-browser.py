"""Run Riri's built UI with a recording-only Android action bridge and no outbound requests."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / 'dist'
BASE = 'https://localhost/'
blocked = []

def serve(route):
    url = route.request.url
    if url.startswith(BASE):
        file = (DIST / (unquote(urlsplit(url).path).lstrip('/') or 'index.html')).resolve()
        if file.is_relative_to(DIST) and file.is_file():
            return route.fulfill(path=file)
    blocked.append(url)
    route.abort()

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    page = browser.new_page(viewport={'width':360, 'height':790}, service_workers='block')
    page.route('**/*', serve)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda exc:errors.append(str(exc)))
    page.add_init_script("""
    window.records=[];
    window.Capacitor={
      PluginHeaders:[{name:'RiriActions',methods:['status','score','open','findApps','addListener'].map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))}],
      nativePromise:async(plugin,method,input)=>{
        if(plugin!=='RiriActions')throw Error('wrong plugin');
        if(method==='open'){records.push(input);return;}
        if(method==='status')return {battery:72,volume:25,charging:false,network:'Offline'};
        if(method==='score')return {dimensions:16,scores:input.options.map((a,i)=>i===2?.8:.1)};
        if(method==='findApps')return {apps:[{name:'Example One',pkg:'local.one'},{name:'Example Two',pkg:'local.two'}]};
        throw Error('unsupported');
      },
      nativeCallback:()=>1
    };
    Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return []},cancel(){},speak(u){setTimeout(()=>u.onend?.(),1)}}});
    """)
    button = lambda label: page.get_by_role('button',name=label,exact=True)
    def ask(query):
        button('Ask').click()
        page.get_by_label('Request',exact=True).fill(query)
        button('Submit request').click()

    page.goto(BASE)
    ask('check battery then network then set a timer for five minutes')
    expect(page.locator('.see-reply')).to_contain_text('72% battery. Offline')
    expect(button('Confirm action')).to_be_visible()
    button('Discard').click()
    expect(button('Confirm action')).to_have_count(0)
    assert page.evaluate('records.length') == 0
    button('Open YouTube').click()
    button('Example Two · local.two').click()
    expect(page.locator('.see-reply')).to_contain_text('Open Example Two')
    assert page.evaluate('records.length') == 0
    button('Confirm action').click()
    expect(button('Confirm action')).to_have_count(0)
    assert page.evaluate('records.map(r=>r.value)') == ['local.two']
    button('Test offline tool matching').click()
    expect(page.locator('.see-reply')).to_contain_text('Offline matches. Read')
    button('Set a timer for 5 minutes').click()
    button('Stop all').click()
    expect(button('Confirm action')).to_have_count(0)
    assert page.evaluate('records.length') == 1
    page.goto(BASE)
    ask('open stories')
    page.wait_for_url('**/#/media?view=stories')
    ask('read handwriting')
    page.wait_for_url('**/#/read?mode=handwriting')
    page.wait_for_load_state('networkidle')
    assert not errors, errors
    assert not blocked, blocked
    print('PASS chained requests, discard, app choice and confirmation, suggestion, Stop, story and handwriting routes')
    browser.close()
