"""Rehearse the packaged web checkout offline. Uses Playwright + Chrome, no devices."""
from pathlib import Path
import os
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright


dist = Path(os.environ.get('RIRI_TEST_DIST', Path(__file__).resolve().parents[1] / 'dist')).resolve()
assert (dist / 'index.html').exists(), 'Run npm run build:contest first.'
origin = 'https://localhost'
errors = []

def serve(route):
    # Intercept every request. Android's local host is emulated from the built files.
    url = route.request.url
    path = unquote(urlsplit(url).path).lstrip('/') or 'index.html'
    target = (dist / path).resolve()
    if not url.startswith(origin + '/') or not target.is_relative_to(dist) or not target.is_file():
        errors.append(path)
        route.abort()
    else:
        route.fulfill(path=target)

fake_inputs = """
Object.defineProperty(window,'speechSynthesis',{value:{
  getVoices(){return []},cancel(){},speak(text){
    window.spoken=text.text;
    if (window.holdUtterance) window.heldSpeech=text;
    else setTimeout(()=>text.onend(),10);
  }
}});
window.SpeechRecognition = class {
  start(){window.mic=this;window.starts=(window.starts||0)+1}
  stop(){window.mic=null}
  abort(){window.mic=null}
};
window.say=(transcript)=>{
  const words = Object.assign([{transcript}],{isFinal:true});
  window.mic.onresult({resultIndex:0,results:[words]});
};
navigator.mediaDevices.getUserMedia = async () => {
  if (!window.sample) throw new DOMException('Denied','NotAllowedError');
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=580;
  const image=new Image();
  image.src='riri-sample.svg';
  await image.decode();
  canvas.getContext('2d').drawImage(image,0,0);
  window.stream=canvas.captureStream(5);
  return window.stream;
};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    for size in (390, 320):
        page = browser.new_page(viewport={'width': size, 'height': 844}, service_workers='block')
        page.set_default_timeout(5000)
        page.add_init_script(fake_inputs)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('**/*', serve)
        page.on('popup', lambda _: errors.append('Opened a popup'))
        page.goto(origin + '/#/pay')

        def click(text):
            page.get_by_text(text, exact=True).first.click()

        def fits():
            assert page.evaluate('document.body.scrollWidth <= innerWidth + 1')

        def check_receipt(label):
            page.get_by_role('heading', name=label).wait_for()
            page.get_by_text('₹0', exact=True).wait_for()
            fits()

        page.locator('.pay-amount').wait_for()
        fits()
        if os.getenv('RIRI_PAYMENT_SHOTS'):
            page.screenshot(path=Path(os.environ['RIRI_PAYMENT_SHOTS']) / f'payment-{size}.png')
        click('Cancel')
        check_receipt('Practice cancelled.')
        click('Try again')
        page.locator('.pay-button.pink').click()
        check_receipt('Practice complete.')
        click('Try again')
        click('Edit amount')
        fits()
        page.locator('.pay-ticket input').fill('200.001')
        click('Review amount')
        page.locator('.pay-ticket [role=alert]').wait_for()
        page.locator('.pay-ticket input').fill('10.02')
        page.locator('.pay-ticket select').select_option('pending')
        click('Review amount')
        page.get_by_text('₹10.02', exact=True).wait_for()
        page.locator('.pay-button.pink').click()
        check_receipt('Practice pending.')
        click('Try again')
        click('Use voice')
        page.wait_for_function('!!window.mic')
        page.evaluate("say('yes')")
        page.get_by_text('Please include the exact amount.', exact=False).wait_for()
        click('Use voice')
        page.wait_for_function('!!window.mic')
        page.evaluate("say('yes confirm two hundred')")
        check_receipt('Practice complete.')
        click('Try again')
        click('Scan QR')
        page.get_by_text('Camera permission was denied.', exact=False).wait_for()
        click('Use ₹200 sample')
        page.evaluate('window.sample=true')
        click('Scan QR')
        page.locator('.pay-amount').wait_for()
        assert page.evaluate("window.stream.getTracks().every(t=>t.readyState==='ended')")
        page.evaluate("dispatchEvent(new Event('blur'))")
        check_receipt('Practice stopped.')
        click('Try again')
        page.locator('[aria-label="Repeat review"]').click()
        page.wait_for_function("window.spoken.includes('Practice. Pay')")
        page.get_by_role('button', name='Ask', exact=True).click()
        page.locator('dialog[open]').wait_for()
        page.keyboard.press('Escape')
        check_receipt('Practice stopped.')
        page.add_init_script("""localStorage.setItem('riri.profile.v1',JSON.stringify({theme:'dark',speech:false}))""")
        page.reload()
        page.locator('.pay-amount').wait_for()
        page.wait_for_selector('html[data-theme=dark]')
        assert page.evaluate("""getComputedStyle(document.querySelector('.pay-practice'), '::before').backgroundImage === 'none'""")
        page.evaluate("""document.documentElement.style.fontSize='200%'""")
        fits()
        if os.getenv('RIRI_PAYMENT_SHOTS'):
            page.evaluate("""document.documentElement.style.fontSize='100%'""")
            page.screenshot(path=Path(os.environ['RIRI_PAYMENT_SHOTS']) / f'payment-dark-{size}.png')
        page.evaluate('window.holdUtterance=true')
        click('Use voice')
        page.wait_for_function('!!window.heldSpeech')
        page.locator('.riri-dock .stop-all').click()
        page.wait_for_url('**/#/stopped')
        page.evaluate('heldSpeech.onend()')
        page.wait_for_function('!document.querySelector(".pay-practice")')
        assert page.evaluate('!window.starts'), 'Microphone opened after Stop'
        page.close()
    browser.close()
assert not errors, errors
print('Two checkout rehearsals passed. No external requests, popups or page errors.')
