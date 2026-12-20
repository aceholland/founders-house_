"""Mount Riri from source with a test-only event sender. Never package this sender in the app."""
from pathlib import Path
from urllib.parse import urlsplit, unquote
import subprocess
from playwright.sync_api import sync_playwright, expect

web=Path(__file__).resolve().parents[1]
origin='https://localhost/'
assets=(web/'dist').resolve()
# Provide the same modules as the app with one synthetic alert source. No
# TCP listener, external sites, physical camera, mic or payment handler.
script="""
const build = require('esbuild').buildSync({
  stdin:{contents:`
    import {createRoot} from 'react-dom/client';
    import {App} from './src/App';
    import {feedback,Priority} from './src/core/feedback';
    import {beginJourney} from './src/modules/companion/session';
    window.plan=()=>beginJourney(['see','talk'],'Routine');
    window.alertTest=on=>feedback.replace('test-sender',on?[{
      key:'test-obstacle',risk:1000,priority:Priority.DANGER,
      message:'STOP, test obstacle ahead',haptic:'stop',pan:0
    }]:[]);
    createRoot(document.getElementById('root')).render(<App/>);
  `,resolveDir:process.cwd(),loader:'tsx'},
  format:'esm',bundle:true,write:false,jsx:'automatic',minify:true,
  define:{'import.meta.env.BASE_URL':'"/"','process.env.NODE_ENV':'"production"'},
  loader:{'.css':'empty','.vtt':'text'}
});
process.stdout.write(build.outputFiles[0].contents);
"""
app=subprocess.check_output(['node','-e',script],cwd=web)
errors=[]
def serve(route):
    if not route.request.url.startswith(origin):
        errors.append('External URL')
        return route.abort()
    path=unquote(urlsplit(route.request.url).path).lstrip('/')
    if not path:return route.fulfill(content_type='text/html',body='<div id="root"></div><script type="module" src="/test.js"></script>')
    if path=='test.js':return route.fulfill(content_type='text/javascript',body=app)
    f=(assets/path).resolve()
    if f.is_relative_to(assets) and f.is_file():return route.fulfill(path=f)
    errors.append(path)
    route.abort()

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    page=browser.new_page(service_workers='block')
    page.route('**/*',serve)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(8000)
    page.add_init_script("""
      localStorage.setItem('riri.profile.v1', JSON.stringify({speech:false,voiceControl:false}));
      window.Capacitor={PluginHeaders:[{name:'RiriBank',methods:[{name:'review',rtype:'promise'}]}],
        nativePromise:async()=>{throw Error('No payment request expected')}};
      window.BarcodeDetector=class{async detect(){return [{rawValue:'upi://pay?pa=sample@invalid&pn=Test&am=200&cu=INR'}]}};
      const view=document.createElement('canvas');
      view.height=480;view.width=640;
      const c=view.getContext('2d');
      setInterval(()=>{c.fillStyle='#ddd';c.fillRect(0,0,640,480)},70);
      navigator.mediaDevices.getUserMedia=async()=>{window.camera=view.captureStream(12);return camera};
    """)
    page.goto(origin)
    page.wait_for_function('!!window.plan')
    page.evaluate('plan()')
    button=lambda name:page.get_by_role('button',name=name,exact=True)
    progress=page.locator('.v5-progress')
    button('Start camera').click()
    button('Scan & pay').click()
    page.locator('.bank-review').wait_for()
    expect(progress).to_contain_text('Step 1 of 2')
    page.evaluate('alertTest(true)')
    page.get_by_role('alertdialog').wait_for()
    expect(progress).to_have_count(0)
    expect(page.locator('.bank-review')).to_have_count(0)
    page.evaluate('alertTest(false)')
    expect(progress).to_contain_text('Step 1 of 2')
    expect(page.locator('.see-reply')).to_contain_text('Payment review cancelled')
    page.wait_for_timeout(1400)
    assert page.evaluate("camera.getTracks()[0].readyState==='live'")
    expect(page.locator('.bank-review')).to_have_count(0)
    page.evaluate('alertTest(true)')
    button('Stop camera').click()
    page.wait_for_function("camera.getTracks()[0].readyState==='ended'")
    page.evaluate('alertTest(false)')
    expect(progress).to_contain_text('Step 1 of 2')
    progress.locator('button').first.click()
    expect(progress).to_contain_text('Step 2 of 2')
    button('Stop all').click()
    expect(progress).to_have_count(0)
    browser.close()
assert not errors,errors
print('PASS danger interrupts checkout, keeps approved steps, dismisses private details and permits camera-only stop. Global Stop clears the plan.')
