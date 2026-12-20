"""Live item flow with a synthetic video stream. Model and browser storage are real."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import expect, sync_playwright

dist=Path(__file__).resolve().parents[1]/'dist'
origin='https://localhost/'
def serve(route):
    name=unquote(urlsplit(route.request.url).path).lstrip('/') or 'index.html'
    path=(dist/name).resolve()
    if route.request.url.startswith(origin) and path.is_relative_to(dist) and path.is_file():
        return route.fulfill(path=path)
    route.abort()

with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome',headless=True)
    page=b.new_page(viewport={'width':390,'height':844},service_workers='block')
    page.set_default_timeout(13000)
    page.route('**/*',serve)
    errors=[]
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    page.add_init_script("""
    window.shift=0;
    const frame=document.createElement('canvas');frame.width=640;frame.height=480;
    const c=frame.getContext('2d');
    window.drawItem=()=>{
      c.fillStyle='#ead2a4';c.fillRect(0,0,640,480);
      c.save();c.translate(320,240);c.rotate(shift*.06);
      c.fillStyle='#4159ca';c.fillRect(-93,-52,186,104);
      c.fillStyle='#171629';c.fillRect(21,-17,74,34);
      c.fillStyle='#eaac14';c.beginPath();c.arc(49,0,10,0,2*Math.PI);c.fill();
      c.restore();
    };
    setInterval(drawItem,100);
    navigator.mediaDevices.getUserMedia=async()=>frame.captureStream(10);
    Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return []},cancel(){},speak(u){setTimeout(()=>u.onend?.(),5)}}});
    """)
    page.goto(origin+'#/see')
    def button(s):return page.get_by_role('button',name=s,exact=True)
    button('Start camera').click()
    page.locator('.see-meter').wait_for()
    page.get_by_text('Read steady print aloud',exact=True).click()
    page.get_by_text('Remember steady scenes',exact=True).click()
    page.get_by_label('Current place (optional)').fill('Blue desk')
    page.locator('summary').filter(has_text='My items').click()
    button('wallet').click()
    for i,angle in enumerate([0,1,-1]):
        page.evaluate('n=>{shift=n;drawItem()}',angle)
        page.wait_for_timeout(430)
        button('Capture view '+str(i+1)+' of 3 · wallet').click()
        page.wait_for_timeout(350)
        print(page.locator('.see-reply').all_text_contents(),flush=True)
        if i<2:expect(button('Capture view '+str(i+2)+' of 3 · wallet')).to_be_visible(timeout=5000)
    button('Save wallet examples').click()
    page.wait_for_function("()=>JSON.parse(localStorage.getItem('guide.memory.v1')||'[]').some(m=>m.objects.includes('wallet')&&m.place==='Blue desk')",timeout=22000)
    assert page.evaluate("JSON.parse(localStorage.getItem('riri.personal.items.v1')).wallet.every(v=>v.length===1024&&v.every(Number.isFinite))")
    page.get_by_label('Question or note').fill('Where is my wallet?')
    page.locator('.button-row').get_by_role('button',name='Ask',exact=True).click()
    expect(page.locator('.see-reply')).to_contain_text('Blue desk')
    button('Remove wallet examples').click()
    assert page.evaluate("!localStorage.getItem('riri.personal.items.v1')")
    button('End session').click()
    expect(button('Start camera')).to_be_visible()
    assert not errors,errors
    print('PASS real MobileNet, three generated wallet views, steady match, saved camera evidence and recall, template removal, End session')
    b.close()
