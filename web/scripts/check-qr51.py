"""Offline payment flow with real QR pixels and a simulated camera/Capacitor bridge.
Usage: python -B scripts/check-qr51.py (requires Playwright, Chrome and OpenCV).
Nothing opens an external app. The test bridge always declines the handoff.
"""
import base64
import os
from pathlib import Path
from urllib.parse import unquote, urlsplit
import cv2
from playwright.sync_api import sync_playwright

dist=Path(os.environ.get('RIRI_TEST_DIST',Path(__file__).resolve().parents[1]/'dist')).resolve()
assert (dist/'index.html').is_file(), 'Build the web assets first'
errors=[]
origin='https://localhost'
plain='upi://pay?pa=sample@invalid&pn=Offline%20Sample&cu=INR'

def qr(code):
    matrix=cv2.QRCodeEncoder_create().encode(code)
    success,image=cv2.imencode('.png',matrix)
    assert success
    return 'data:image/png;base64,'+base64.b64encode(image).decode('ascii')

def serve(route):
    url=route.request.url
    path=unquote(urlsplit(url).path).lstrip('/') or 'index.html'
    target=(dist/path).resolve()
    if not url.startswith(origin+'/') or not target.is_relative_to(dist) or not target.is_file():
        errors.append(url)
        route.abort()
    else:
        if path.endswith(('.onnx','.tflite','.task')):errors.append('Unexpected model in QR-only mode: '+path)
        route.fulfill(path=target)

mock="""
localStorage.setItem('riri.profile.v1',JSON.stringify({speech:false,voiceControl:false}));
window.alerts=[];
window.records=[];
window.cancelled=[];
window.streams=[];
window.SpeechRecognition=class {
    start(){window.mic=this}
    stop(){window.mic=null}
    abort(){window.mic=null}
};
window.say=transcript=>{
    const result=Object.assign([{transcript}],{isFinal:true});
    window.mic.onresult({resultIndex:0,results:[result]});
};
window.BarcodeDetector=undefined; // exercise the bundled pixel decoder
window.Capacitor={
    PluginHeaders:[
        {name:'RiriBank',methods:[{name:'review',rtype:'promise'},{name:'cancelReview',rtype:'promise'}]},
        {name:'VoiceCheck',methods:[{name:'status',rtype:'promise'}]}
    ],
    async nativePromise(plugin,method,payload){
        if(plugin==='VoiceCheck' && method==='status')return {state:'off'};
        if(plugin==='RiriBank' && method==='review'){
            window.records.push(payload);
            if(window.holdReview)return new Promise(resolve=>{window.finishReview=resolve});
            return {opened:false};
        }
        if(plugin==='RiriBank' && method==='cancelReview'){
            window.cancelled.push(payload.nonce);
            if(window.finishReview)window.finishReview({opened:false});
            return {};
        }
        throw Error('Unexpected native method');
    }
};
new MutationObserver(()=>{
    if(document.querySelector('.see-danger,.shield[role=alertdialog]'))alerts.push('danger');
}).observe(document,{subtree:true,childList:true});
window.showCode=async src=>{
    const img=new Image();
    img.src=src;
    await img.decode();
    const size=img.width*10;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,640,480);
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(img,320-size/2,240-size/2,size,size);
};
window.allReleased=()=>streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'));
navigator.mediaDevices.getUserMedia=async opts=>{
    if(!opts.video || opts.audio)throw Error('Only the camera should start');
    window.canvas=document.createElement('canvas');
    canvas.width=640;canvas.height=480;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,640,480);
    const stream=canvas.captureStream(10);
    streams.push(stream);
    return stream;
};
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--mute-audio'])
    page=browser.new_page(viewport={'width':360,'height':840},service_workers='block')
    page.set_default_timeout(11000)
    page.route('**/*',serve)
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    page.on('popup',lambda _:errors.append('Unexpected popup'))
    page.add_init_script(mock)
    page.goto(origin+'/#/')

    def button(label):
        return page.get_by_role('button',name=label,exact=True).first

    def scan(label,code):
        count=page.evaluate('streams.length')
        button(label).click()
        page.wait_for_url('**/#/see')
        page.wait_for_function('n=>streams.length>n && document.querySelector("video")?.readyState>=2',arg=count)
        # Leave the camera on a blank scene for several scanning cycles.
        page.wait_for_timeout(1500)
        assert page.evaluate('!allReleased() && alerts.length===0')
        page.evaluate('src=>showCode(src)',qr(code))

    def review():
        page.get_by_role('heading',name='Review UPI request').wait_for()
        assert page.evaluate('allReleased()'), 'Camera remained live during review'
        assert page.evaluate('alerts.length===0')
        assert page.locator('.bank-review').inner_text().find('sample@invalid')>=0

    button('Scan & pay').click()
    page.wait_for_url('**/#/checkout')
    assert page.evaluate('streams.length===0')
    scan('Scan UPI QR',plain)
    review()
    amount=page.get_by_label('Amount in rupees',exact=True)
    amount.fill('200.001')
    button('Review amount').click()
    page.locator('.bank-review [role=alert]').wait_for()
    amount.fill('200.50')
    button('Review amount').click()
    page.locator('.bank-review').get_by_text('₹200.50',exact=False).wait_for()
    button('Change amount').click()
    assert amount.input_value()==''
    button('Use voice for this review').click()
    page.wait_for_function('!!window.mic')
    page.evaluate("say('amount 275.25 rupees')")
    page.locator('.bank-review').get_by_text('₹275.25',exact=False).wait_for()
    page.evaluate("say('yes')")
    page.locator('.bank-review [role=alert]').wait_for()
    assert page.evaluate('records.length===0')
    button('Cancel review').click()
    page.wait_for_function('!window.mic')
    assert page.evaluate('records.length===0')
    scan('Scan again',plain+'&tr=order')
    page.get_by_text('order or special payment terms',exact=False).first.wait_for()
    assert page.evaluate('records.length===0')
    assert not page.locator('.bank-review').count()
    scan('Scan again',plain+'&am=120.25')
    review()
    assert not button('Change amount').count()
    assert page.evaluate('records.length===0')
    button('Use voice for this review').click()
    page.wait_for_function('!!window.mic')
    page.evaluate("say('review payment')")
    page.wait_for_function('records.length===1')
    page.locator('.bank-review').wait_for(state='detached')
    assert page.evaluate("""records.length===1 && !window.mic && allReleased() && alerts.length===0 &&
        records[0].amount==='120.25' && records[0].pa==='sample@invalid' &&
        records[0].purpose===[records[0].nonce,'sample@invalid','Offline Sample','120.25'].join('|')""")
    page.reload()
    page.wait_for_selector('main h1')
    assert page.evaluate('streams.length===0 && records.length===0')
    # Cancel must not turn off voice control that the user previously enabled.
    page.goto(origin+'/#/')
    button('Start voice control').click()
    page.wait_for_function('!!window.mic')
    button('Scan & pay').click()
    scan('Scan UPI QR',plain)
    review()
    assert not button('Use voice for this review').count()
    page.evaluate("say('amount २००.०५ रुपये')")
    page.locator('.bank-review').get_by_text('₹200.05',exact=False).wait_for()
    button('Cancel review').click()
    page.locator('.bank-review').wait_for(state='detached')
    assert page.evaluate('!!window.mic && records.length===0')
    # A pending Android confirmation must not survive a global Stop.
    page.evaluate('window.holdReview=true')
    scan('Scan again',plain+'&am=75.00')
    review()
    button('Review in UPI app').click()
    page.wait_for_function('records.length===1 && !!window.finishReview')
    assert page.evaluate('cancelled.length===0')
    page.locator('.riri-dock .stop-all').click()
    page.wait_for_url('**/#/stopped')
    page.wait_for_function('cancelled.length===1')
    assert page.evaluate('cancelled[0]===records[0].nonce && records.length===1 && !window.mic && allReleased()')
    browser.close()
assert not errors,errors
print('QR-only route, delayed QR, camera release, simulated speech, mic release, cancel, retries, order refusal, mocked handoff and pending-dialog Stop passed.')
