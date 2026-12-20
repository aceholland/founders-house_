"""Offline checks for Riri's task lifecycle, private drafts and Stop all.
Run from web after npm run build:contest. Requires Playwright and Chrome.
"""
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright
import os

root = Path(__file__).resolve().parents[1]
dist = (root / os.environ.get('RIRI_TEST_DIST', 'dist')).resolve()
assert (dist / 'index.html').is_file()
origin = 'https://localhost'
errors = []

def serve(route):
    url = route.request.url
    local_path = unquote(urlsplit(url).path).lstrip('/') or 'index.html'
    path = (dist / local_path).resolve()
    if url.startswith(origin + '/') and path.is_relative_to(dist) and path.is_file():
        route.fulfill(path=path)
    else:
        errors.append(url)
        route.abort()

init = """
window.calls = 0;
Object.defineProperty(window,'speechSynthesis',{value:{
    getVoices(){return []}, cancel(){}, speak(u){setTimeout(()=>u.onend?.(),5)}
}});
navigator.mediaDevices.getUserMedia = () => {
    window.calls++;
    return new Promise(resolve => {
        window.allowCamera = () => {
            const canvas = document.createElement('canvas');
            const pending = canvas.captureStream(1);
            window.track = pending.getVideoTracks()[0];
            resolve(pending);
        }
    })
};
"""

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--disable-background-networking'])
    for width in [320, 390]:
        page = browser.new_page(viewport={'width': width, 'height': 844}, service_workers='block')
        page.add_init_script(init)
        page.set_default_timeout(4500)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.route('**/*', serve)

        def click(name):
            page.get_by_text(name, exact=True).first.click()

        def open_tool(tool, title):
            page.goto(origin + '/#/' + tool)
            page.get_by_role('heading', name=title, exact=True).first.wait_for()
            fits(tool)

        def fits(key):
            overflow = page.evaluate('document.body.scrollWidth - innerWidth')
            assert overflow <= 1, (width, key, overflow)

        def stop():
            page.locator('.stop-all').click()
            page.wait_for_url('**/#/stopped')

        def ask(request):
            page.get_by_role('textbox', name='Request').fill(request)
            page.get_by_role('button', name='Submit request').click()

        open_tool('read', 'Read')
        click('Ask')
        ask('Read my unread notifications')
        assert page.locator('.reply').inner_text().startswith('Sorry')
        ask('Read or describe')
        assert page.locator('.reply').inner_text().startswith('Choose')
        ask('Yes, the second one')
        page.wait_for_url('**/#/scene')
        assert page.evaluate('window.calls') == 0
        click('Help')
        click('Preview call request')
        click('Discard draft')
        page.get_by_role('button', name='Draft a message').click()
        page.get_by_text('Draft only', exact=False).first.wait_for()
        page.get_by_role('dialog').get_by_role('button', name='Stop all').click()
        page.wait_for_url('**/#/stopped')

        open_tool('social', 'Faces')
        click('I understand, continue')
        click('Start')
        page.wait_for_function('!!window.allowCamera')
        stop()
        page.evaluate('allowCamera()')
        page.wait_for_function("window.track.readyState === 'ended'")

        open_tool('braille', 'Braille')
        page.get_by_role('button', name='Open touch reader').click()
        page.locator('.touch-reader').wait_for()
        fits('touch reader')
        page.locator('.touch-reader').get_by_role('button', name='Next cell').click()
        page.locator('.touch-reader').get_by_role('button', name='Stop all').click()
        page.wait_for_url('**/#/stopped')

        open_tool('class', 'Classroom')
        page.get_by_label('Type a class note').fill('My private note')
        click('Save note')
        page.locator('.more summary').filter(has_text='Class notes (').click()
        click('Edit')
        page.get_by_label('Edit note').fill('Edited only on this phone')
        click('Save change')
        page.locator('.list-row input[type=checkbox]').check()
        click('Review selected')
        assert page.get_by_label('Private class notes').input_value() == 'Edited only on this phone'
        fits('private preview')
        stop()

        open_tool('media', 'Signed media')
        page.wait_for_function("document.querySelector('.player > video')?.readyState >= 1")
        page.evaluate("async () => {window.lesson=document.querySelector('.player > video');await lesson.play()}")
        page.wait_for_function("!lesson.paused")
        page.wait_for_function("document.querySelector('.caption-big')?.textContent.trim()==='Hello'")
        stop()
        assert page.evaluate('lesson.paused')
        page.close()
        print(width, 'px, Ask choices, drafts, delayed camera, Braille, notes and lesson playback passed')
    browser.close()

assert not errors, errors
