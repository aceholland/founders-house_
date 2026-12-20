"""Packaged Riri 5 test. A simulated Android bridge records requests and
returns fixed model output, so this test never imports a file or opens sensors."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os
from playwright.sync_api import expect, sync_playwright

dist = Path(__file__).resolve().parents[1] / 'dist'
base = 'https://localhost/'
out = os.getenv('RIRI5_PREVIEW')
blocked, errors = [], []

def serve(route):
    url=route.request.url
    path=(dist/(unquote(urlsplit(url).path).lstrip('/') or 'index.html')).resolve()
    if url.startswith(base) and path.is_relative_to(dist) and path.is_file():
        return route.fulfill(path=path)
    blocked.append(url)
    route.abort()

with sync_playwright() as api:
    browser=api.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page(viewport={'width':390,'height':850}, service_workers='block')
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('**/*',serve)
    page.set_default_timeout(4500)
    page.add_init_script("""
      window.calls=[];window.hasFile=false;window.words=null;window.slow=false;window.routed=[];
      window.Capacitor={
        PluginHeaders:['RiriActions','RiriReason'].map(name=>({name,methods:['ask','status','stop','importModel','removeModel','addListener','removeListener'].map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))})),
        nativePromise:async(plugin,method,input)=>{
          if(plugin==='RiriActions'&&method==='status')return {battery:72,network:'Wi-Fi',charging:false};
          if(plugin!=='RiriReason'){routed.push([plugin,method]);return {};}
          if(method==='status')return {installed:hasFile,freeBytes:12e9,availableBytes:4e9};
          if(method==='importModel'){window.hasFile=true;return {installed:true};}
          if(method==='removeModel'){window.hasFile=false;return;}
          if(method==='ask'){
            calls.push(input.prompt);
            if(window.slow)return await new Promise(r=>window.complete=r);
            return {text:window.words||JSON.stringify({steps:['routes','talk','read'],reply:'Do something unchecked'})};
          }
        },
        nativeCallback:()=>1
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],cancel(){},speak(u){setTimeout(()=>u.onend?.(),1)}}});
    """)
    button=lambda text:page.get_by_role('button',name=text,exact=True)
    field=page.get_by_label('What would you like to do?')
    def go(path):
        page.goto(base+'#/'+path)
        page.wait_for_timeout(180)
    def fit(name):
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),name
        if out:
            page.screenshot(path=str(Path(out)/(name+'.png')))
    go('')
    page.locator('.v5-modes').wait_for()
    fit('home')
    for idx,name in enumerate(['Vision','Hearing','Mobility','Touch']):
        page.locator('.v5-modes button').nth(idx).click()
        expect(page.get_by_role('heading',name=name,exact=True)).to_be_visible()
        fit(name)
        go('')
    page.locator('.v5-planner').click()
    field.wait_for()
    fit('planner')
    button('Use example').click()
    button('Make a plan').click()
    expect(page.get_by_text('Offline match',exact=True)).to_be_visible()
    button('Start my plan').click()
    expect(page.locator('.v5-progress')).to_contain_text('Step 1 of')
    page.locator('.v5-progress button').first.click()
    expect(page.locator('.v5-progress')).to_contain_text('Step 2 of')
    button('End plan').click()
    expect(page.locator('.v5-progress')).to_have_count(0)
    print('PASS four access areas, offline planning, cross-tool navigation and exit')
    go('')
    button('Gemma setup').click()
    expect(page.get_by_role('heading',name='Gemma 4 E4B')).to_be_visible()
    assert page.get_by_role('heading',name='Gemma 4 E4B').bounding_box()['y'] < field.bounding_box()['y']
    button('Import Gemma file').click()
    expect(button('Run Gemma check')).to_be_visible()
    field.fill('check battery then network')
    button('Make a plan').click()
    expect(page.locator('.see-reply')).to_contain_text('72% battery')
    assert page.evaluate('calls.length')==0
    field.fill('My bank OTP is 123456')
    button('Make a plan').click()
    expect(page.locator('.see-reply')).to_contain_text('private')
    assert page.evaluate('calls.length')==0
    field.fill('Prepare for my appointment')
    button('Make a plan').click()
    expect(page.get_by_text('Gemma 4 E4B',exact=True).first).to_be_visible()
    expect(page.locator('.v5-steps li')).to_have_count(3)
    assert 'unchecked' not in page.locator('body').inner_text()
    assert 'appointment' not in page.url
    fit('plan')
    field.fill('Check this unknown task')
    page.evaluate("""window.words=JSON.stringify({steps:['pay','https://test.invalid/']})""")
    button('Make a plan').click()
    expect(page.locator('.see-reply')).to_contain_text('could not match')
    expect(button('Start my plan')).to_have_count(0)
    page.evaluate("window.words='Chennai'")
    button('Run Gemma check').click()
    expect(page.locator('.see-reply')).to_contain_text('passed')
    button('Remove model').click()
    button('Keep model').click()
    button('Study question').click()
    expect(page.locator('.see-reply')).to_have_text('Chennai')
    print('PASS simulated import, read-only shortcut, privacy, tool allowlist, model check and answer')
    page.evaluate('window.slow=true')
    field.fill('Find my class')
    button('Make a plan').click()
    page.wait_for_function('!!window.complete')
    button('Cancel request').click()
    page.evaluate("""window.complete({text:'{"steps":["talk"]}'})""")
    page.wait_for_timeout(250)
    expect(button('Start my plan')).to_have_count(0)
    page.evaluate('window.slow=false;window.words=null')
    go('')
    button('Ask').click()
    page.get_by_label('Request',exact=True).fill('Plan with Riri check an entrance then speak at reception')
    button('Submit request').click()
    expect(page.locator('.v5-steps li strong')).to_have_text(['Routes & hazards','Talk'])
    button('Start my plan').click()
    expect(page.locator('.v5-progress')).to_be_visible()
    button('Stop all').click()
    expect(page.locator('.v5-progress')).to_have_count(0)
    go('check')
    button('Test alert logic').click()
    expect(page.get_by_text('9 of 9 synthetic scenes passed.',exact=True)).to_be_visible()
    fit('alerts')
    print('PASS walking alerts replay with nine synthetic scenes')
    for path in ['','access?mode=touch','companion','access?mode=mobility']:
        go(path)
        page.set_viewport_size({'width':320,'height':735})
        page.evaluate("document.documentElement.classList.add('large')")
        fit('narrow-'+path.split('?')[0])
    assert not page.evaluate('routed'),page.evaluate('routed')
    assert not blocked,blocked
    assert not errors,errors
    print('PASS late cancellation, Ask route, global Stop, 320px large type, no external calls')
    browser.close()
