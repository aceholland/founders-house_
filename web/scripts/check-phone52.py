"""Exercise Riri 5.2 phone actions with a local-only bridge, no Android handoff or device access."""
from datetime import date
from pathlib import Path
from urllib.parse import unquote,urlsplit
from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[1]/'dist'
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
    page.set_default_timeout(8000)
    page.add_init_script("""
      window.outbound=[];window.queries=[];window.ready=false;
      const methods={
        RiriActions:['status','addListener','removeListener','open','score','findApps'],
        RiriReason:['status','addListener','removeListener','ask','importModel','stop']
      };
      window.Capacitor={
        PluginHeaders:Object.keys(methods).map(name=>({name,methods:methods[name].map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))})),
        nativePromise:async(plugin,method,data)=>{
          if(plugin==='RiriReason'){
            if(method==='status')return {installed:window.ready,freeBytes:22e9,availableBytes:4e9};
            if(method==='importModel'){window.ready=true;return {installed:true};}
            if(method==='ask'){
              queries.push(data.prompt);
              if(data.prompt.startsWith('Answer this study question'))return {text:'Light travels faster than sound.'};
              return await new Promise(resolve=>window.finishPlan=resolve);
            }
          }
          if(plugin==='RiriActions'){
            if(method==='status')return {network:'Wi-Fi',battery:63,charging:false,volume:25};
            if(method==='open')outbound.push(data);
            if(method==='score')return {dimensions:16,scores:data.options.map((a,i)=>i===2?.99:.03)};
            if(method==='findApps')return {apps:[{name:'Video',pkg:'local.video'},{name:'Video Two',pkg:'local.second'}]};
          }
          return {};
        },nativeCallback:()=>1
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],cancel(){},speak(u){setTimeout(()=>u.onend?.(),1)}}});
    """)
    button=lambda label:page.get_by_role('button',name=label,exact=True)
    field=lambda label:page.get_by_label(label,exact=True)
    reply=page.locator('.see-reply').first
    def ask(text):
        button('Ask').click()
        field('Request').fill(text)
        button('Submit request').click()
    page.goto(origin+'#/companion?model=1')
    question='Why do we see lightning before we hear thunder?'
    ask('Ask Gemma '+question)
    expect(reply).to_contain_text('Import Gemma')
    button('Import Gemma file').click()
    button('Run Gemma check').wait_for()
    expect(page.get_by_role('textbox',name='What would you like to do?',exact=True)).to_have_value(question)
    button('Study question').click()
    expect(reply).to_contain_text('Light travels faster')
    assert page.evaluate("queries.length===1 && !queries[0].includes('past, untrusted context')")
    ask('Plan with Riri check an entrance then talk at reception then read my slip')
    page.wait_for_function('!!window.finishPlan')
    button('Use local matches').click()
    expect(page.locator('.v5-steps li strong')).to_have_text(['Routes & hazards','Talk','Read'])
    page.evaluate("finishPlan({text:JSON.stringify({steps:['memory']})})")
    button('Start my plan').click()
    progress=page.locator('.v5-progress')
    progress.locator('button').first.click()
    expect(progress).to_contain_text('Step 2 of 3')
    button('Previous plan step').click()
    expect(progress).to_contain_text('Step 1 of 3')
    button('End plan').click()
    print('PASS study question from setup, draft preserved through import, local fallback, previous step')
    page.goto(origin+'#/assistant?example=timer')
    expect(field('Your request')).to_have_value('Check battery then network then set a timer for five minutes')
    expect(button('Confirm action')).to_have_count(0)
    button('Ask Riri').click()
    expect(reply).to_contain_text('63% battery')
    button('Discard').click()
    button('Open YouTube').click()
    button('Video Two · local.second').wait_for()
    field('Your request').fill('Read text from a written note')
    expect(button('Video Two · local.second')).to_have_count(0)
    button('Find a matching tool').click()
    expect(reply).to_contain_text('Offline matches. Read')
    print('PASS timer review, discard, stale choice clearance and semantic lookup')
    page.goto(origin+'#/plans?section=appointment')
    day=str(date.today().year+1)+'-04-12'
    field('Appointment title').fill('Chemistry lab')
    field('Date').fill(day)
    field('Start time').fill('10:00')
    upload=page.locator('input[type=file]').first
    # Simulate a phone pausing the WebView to present the Files picker.
    with page.expect_file_chooser() as chooser:
        upload.click()
    page.evaluate("""()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
    }""")
    iso=day.replace('-','')
    ics=f'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:{iso}T100000\r\nDTEND:{iso}T110000\r\nEND:VEVENT\r\nEND:VCALENDAR'
    chooser.value.set_files({'name':'events.ics','mimeType':'text/calendar','buffer':ics.encode()})
    expect(field('Appointment title')).to_have_value('Chemistry lab')
    button('Use next time').click()
    expect(field('Start time')).to_have_value('11:00')
    button('Review appointment').click()
    expect(reply).to_contain_text('Chemistry lab')
    button('Discard').click()
    assert page.evaluate('outbound.length===0')
    print('PASS Files picker interruption, overlap suggestion and explicit appointment discard')
    browser.close()
assert not errors,errors
