import os
from pathlib import Path
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=browser.new_page()
    p.set_content('<img class="fx-back-image" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22600%22 height=%22900%22/%3E">')
    p.add_style_tag(path=str(Path(__file__).resolve().parents[1]/'src/css/styles.css'))
    for width,height,limit in [(390,800,130),(1280,1000,210)]:
        p.set_viewport_size(dict(width=width,height=height))
        fit,h,w=p.evaluate("()=>{const el=document.querySelector('img');return [getComputedStyle(el).objectFit,el.offsetHeight,el.offsetWidth]}")
        assert fit=='contain' and limit-1<=h<=limit+10 and 0<w<=width,(fit,h,w)
    browser.close()
