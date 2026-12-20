"""Run against a built web directory with Python Playwright and Chrome.

The hand-drawn canvas is a synthetic stroke fixture. It checks the real offline
model and UI integration, not recognition accuracy across different writers.
"""
import base64
from pathlib import Path
import sys
from urllib.parse import unquote, urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "https://localhost/"
STROKES = """
() => {
  const c = document.createElement('canvas');
  c.width = 492; c.height = 125;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0,0,c.width,c.height);
  ctx.strokeStyle = '#1e2b6c'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 6.2;
  ctx.stroke(new Path2D(
    'M20 25 Q18 66 20 93 M64 19 Q63 51 61 94 M21 57 L62 54 ' +
    'M92 27 L87 92 L127 90 M87 61 L119 59 M89 27 L125 25 M147 26 Q145 60 144 92 L179 90 ' +
    'M198 20 L196 90 L234 91 M266 23 C241 18 234 82 257 92 C296 99 302 15 266 23 ' +
    'M344 96 L347 22 C387 10 403 51 349 57 L391 91 M406 36 L404 94 M404 20 L406 18 ' +
    'M429 93 L431 42 Q432 71 448 46 Q455 38 457 42 M474 43 L471 91 M473 23 L474 20'));
  return c.toDataURL().split(',')[1];
}
"""
fetched = set()


def serve(route):
    url = route.request.url
    if url.startswith(ORIGIN):
        rel = unquote(urlsplit(url).path).lstrip("/") or "index.html"
        file = (ROOT / rel).resolve()
        if file.is_relative_to(ROOT) and file.is_file():
            fetched.add(rel)
            if file.suffix == ".mjs":
                route.fulfill(path=file, content_type="application/javascript")
            else:
                route.fulfill(path=file)
            return
    route.abort()


with sync_playwright() as api:
    browser = api.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
    page = browser.new_page(viewport={"width":390,"height":844}, service_workers="block")
    page.route("**/*",serve)
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.add_init_script("""
        Object.defineProperty(window,'speechSynthesis',{value:{
          getVoices(){return []},cancel(){},speak(u){setTimeout(()=>u.onend?.(),12)}
        }});
    """)
    page.set_default_timeout(30000)
    page.goto(ORIGIN+"#/read?mode=handwriting")

    def click(label):
        page.get_by_role("button",name=label,exact=True).click()

    def scan():
        page.locator("input[type=file]").set_input_files({
            "name":"sample.png","mimeType":"image/png",
            "buffer":base64.b64decode(page.evaluate(STROKES))
        })

    page.get_by_role("radio",name="Single line").click()
    scan()
    expect(page.locator(".ocr-text")).to_have_text("HELLO Riri",timeout=30000)
    assert "paddleocr/english.onnx" in fetched and "paddleocr/english.vocab" in fetched
    assert "paddleocr/detector.onnx" not in fetched
    page.get_by_text("HELLO",exact=True).click()
    page.get_by_label("Correct “HELLO” to").fill("Hi")
    click("Apply correction")
    expect(page.locator(".ocr-text")).to_have_text("Hi Riri")
    click("Clear reading")
    page.get_by_role("radio",name="Whole page").click()
    scan()
    expect(page.locator(".ocr-text")).to_have_text("HELLO Riri",timeout=30000,use_inner_text=True)
    assert "paddleocr/detector.onnx" in fetched
    assert not any(path.startswith("tesseract/") for path in fetched)
    click("Clear reading")
    click("Enter text to study")
    page.locator("#reading-draft").fill("Saturn has rings.\nVenus is hot.\nPluto is small.")
    click("Use this text")
    page.get_by_label("Ask about this reading").fill("Which planet has rings?")
    click("Find passages")
    expect(page.locator(".reader-answer")).to_contain_text("Passage 1. Saturn has rings.")
    click("Read key passages")
    expect(page.locator(".reader-answer")).to_contain_text("Passage 3.")
    click("Edit text")
    page.locator("#reading-draft").fill("The planet Mercury is small.")
    click("Use this text")
    expect(page.locator(".reader-answer")).to_have_count(0)
    click("Clear reading")
    scan()
    click("Cancel scan")
    page.wait_for_timeout(2000)
    expect(page.locator(".ocr-text")).to_have_count(0)
    assert not errors,errors
    print("PASS real PP-OCRv5 line and page, corrections, study, outline, stale results, cancellation.")
    browser.close()
