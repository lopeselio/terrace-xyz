"""Drive the real app in a phone-sized Chromium (own profile, signed in once by hand) and record it.

  .venv/bin/python live.py login            open the window; sign in by hand; it waits until you're in
  .venv/bin/python live.py run <scene>      play one scripted scene, recording frames to live/<scene>/

Frames come from the DevTools screencast (JPEG, ~30 fps, 2x), so the window may sit behind others.
"""
import json, sys, time, base64, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).parent
PROFILE = ROOT / ".profile"
URL = "https://solana.terrace.social"
VIEW = {"width": 442, "height": 832}


def ctx(p, desktop=False):
    if desktop:
        return p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=False, viewport={"width": 1440, "height": 900},
            device_scale_factor=1, args=["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"])
    return p.chromium.launch_persistent_context(
        str(PROFILE), channel="chrome", headless=False, viewport=VIEW, device_scale_factor=2, is_mobile=True, has_touch=True,
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
        args=["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--window-size=470,960"],
    )


def login():
    with sync_playwright() as p:
        c = ctx(p)
        pg = c.pages[0] if c.pages else c.new_page()
        pg.goto(URL)
        print("sign in in the window…", flush=True)
        for _ in range(900):
            if pg.evaluate("localStorage.getItem('terrace.signedInHere')") == "1":
                print("signed in", flush=True)
                time.sleep(3)
                break
            time.sleep(1)
        c.close()


if __name__ == "__main__":
    if sys.argv[1] == "login":
        login()
    else:
        import scenes
        scenes.run(sys.argv[2], ctx)
