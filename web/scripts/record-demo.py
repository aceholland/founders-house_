"""Record the interactive portable build for a silent, captioned presentation."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess
import sys
from tempfile import TemporaryDirectory

out = Path(sys.argv[1] if len(sys.argv)>1 else "release").resolve()
app = out / "Riri-Prototype.html"
assert app.is_file()
chapters = [
    ["A day with Riri.", "One clinic visit, from reading an appointment slip to practising a payment.", "#f8b8d7"],
    ["Check the visit.", "Asha checks the time and place on a sample slip before Riri plans her route.", "#f9df75"],
    ["Find another way.", "Two sample reports flag a kerb. Asha compares the side entrance and checks what remains unknown.", "#c5d396"],
    ["Pause for a hazard.", "A practice warning interrupts the directions. Asha can repeat it, return to the route or stop.", "#f8b8d7"],
    ["At reception.", "A sample name alert gets Asha’s attention. She reads the caption and chooses how to reply.", "#b8dcfa"],
    ["Choose what to share.", "Asha shows a single sentence to the receptionist without having to speak.", "#f9df75"],
    ["Review the amount.", "Riri reads back the fictional shop and ₹200. Asha cancels, starts over and tries a sample confirmation.", "#f8b8d7"],
    ["Check the receipt.", "The receipt shows ₹0 sent. This rehearsal never opens a banking app.", "#c5d396"],
    ["Stop with one tap.", "Stop all ends the session. A fresh start is always within reach.", "#b8dcfa"]
]

def record(folder):
    wrapper = folder / "stage.html"
    wrapper.write_text("""<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{--t:#f8b8d7;margin:0;color:#1c191b;background:#fcf6e9;
    font-family:'Segoe UI',Arial,sans-serif;height:1080px;width:1920px;overflow:hidden}
    main {position:absolute;left:192px;top:121px;bottom:120px;width:824px;display:flex;flex-direction:column;justify-content:space-between}
    body:before{content:'';position:absolute;width:1150px;height:1150px;right:-204px;bottom:-195px;border-radius:50%;background:var(--t);transition:background .6s}
    header{display:flex;align-items:center;gap:14px;font-size:65px;font-weight:700;letter-spacing:-4px}
    header small{font-size:20px;letter-spacing:.12em;text-transform:uppercase;margin-left:auto;font-weight:600}
    h1{font:normal 118px/1.02 Georgia,serif;margin:28px 0 36px;letter-spacing:-.062em}
    p{font-size:39px;line-height:1.4;max-width:805px;letter-spacing:-.02em;margin:0;color:#403c3a}
    article{height:465px;display:flex;flex-direction:column;justify-content:center}
    footer{display:flex;align-items:center;gap:13px;font-size:24px;font-weight:650;font-variant-numeric:tabular-nums}
    footer span{margin-right:17px}footer i{flex:1;height:11px;border-radius:11px;background:#ded8cf}
    .on{background:#1c191b}iframe{position:absolute;right:258px;top:60px;width:414px;height:872px;border:9px solid #1c191b;
    border-radius:47px;background:#fcf6e9;transform-origin:top right;transform:scale(1.1);box-shadow:0 35px 60px -26px #21121966}
    </style><main><header>Riri<small>Prototype walkthrough</small></header>
    <article><h1></h1><p></p></article><footer><span></span></footer></main>
    <iframe src=\"""" + app.as_uri() + """\"></iframe>""", encoding='utf-8')
    with sync_playwright() as api:
        b = api.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking'])
        dims = {'width':1920,'height':1080}
        ctx = b.new_context(viewport=dims, record_video_dir=folder, record_video_size=dims, service_workers='block')
        page=ctx.new_page()
        page.set_default_timeout(6000)
        page.goto(wrapper.as_uri())
        frame=page.frames[-1]
        frame.locator('.hero-task').wait_for()
        svg=frame.locator('.riri-head svg').first.evaluate('s=>s.outerHTML')
        page.evaluate("""s=>{document.querySelector('header').insertAdjacentHTML('afterbegin',s);
                  document.querySelector('header svg').setAttribute('width','66');
                  document.querySelector('header svg').setAttribute('height','66');
                  document.querySelector('header svg path').setAttribute('stroke','#fcf6e9');
                  document.querySelector('footer').insertAdjacentHTML('beforeend','<i></i>'.repeat(9))}""",svg)
        frame.add_style_tag(content="""*{cursor:none!important;scrollbar-width:none!important} .tap-ring{position:fixed;z-index:9999;width:39px;height:39px;border:2px solid #29192d;border-radius:100%;background:#ffbdde8c;pointer-events:none;animation:tap .46s both}
        @keyframes tap{0%{transform:translate(-50%,-50%) scale(.36)}70%{opacity:1}100%{transform:translate(-50%,-50%) scale(1.28);opacity:0}}""")
        def chapter(index):
            page.evaluate("""([n,c])=>{
                document.querySelector('h1').textContent=c[0]; document.querySelector('p').textContent=c[1];
                document.querySelector('footer span').textContent='0'+(n+1)+' / 09';
                document.body.style.setProperty('--t',c[2]);
                document.querySelectorAll('footer i').forEach((e,i)=>e.classList.toggle('on',i<=n));
                document.querySelector('article').animate([{opacity:.2,transform:'translateY(16px)'},{opacity:1,transform:'none'}],{duration:300});
            }""",[index,chapters[index]])
        def click(text, wait, next_chapter=None):
            page.wait_for_timeout(wait)
            target = frame.locator(text) if text.startswith('.') else frame.get_by_text(text,exact=True).first
            target.scroll_into_view_if_needed()
            target.evaluate("""node=>{let r=node.getBoundingClientRect(),circle=document.createElement('div');circle.className='tap-ring';
            Object.assign(circle.style,{left:(r.left+r.width/2)+'px',top:(r.top+r.height/2)+'px'});
            document.body.append(circle); setTimeout(()=>circle.remove(),550)}""")
            page.wait_for_timeout(250)
            target.click()
            if next_chapter is not None:
                chapter(next_chapter)

        chapter(0)
        page.wait_for_timeout(650)
        page.screenshot(path=out/'Riri-Preview.png')
        click('.hero-task',2800,1)
        click('Confirm & find a route',3950,2)
        click('Try an urgent warning',5250,3)
        click('Return to route review',3700)
        click('I’m at reception',1450,4)
        click('Show sample caption',2750)
        click('Show my reply',2850,5)
        click('Show without speaking',2350)
        click('Next stop · Shop',2800,6)
        click('Cancel',3650)
        click('Try again',1650)
        click('.pay-button.pink',2250,7)
        frame.get_by_text('₹0',exact=True).wait_for()
        click('.stop-all',4050,8)
        click('Back home',2550)
        page.wait_for_timeout(2200)
        video = page.video
        ctx.close()
        b.close()
        return video.path()

with TemporaryDirectory() as d:
    raw = record(Path(d))
    subprocess.run(['ffmpeg','-loglevel','error','-y','-ss','0.6','-i',str(raw),'-an','-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-crf','17','-movflags','+faststart',str(out/'Riri-Walkthrough.mp4')],check=True)
