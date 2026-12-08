"""Scripted scenes of the real app, recorded from the DevTools screencast into live/<scene>/.

Each scene drives solana.terrace.social as the signed-in fan: real bets, swipes, trades. A dot shows every
tap. After recording, frames are resampled to a steady 30 fps into clips/<scene>/%05d.jpg.
"""
import base64, json, re, subprocess, time
from pathlib import Path

ROOT = Path(__file__).parent
URL = "https://solana.terrace.social"

# a soft dot wherever the fan touches, so taps read on video
TOUCH = """
addEventListener('pointerdown', (e) => {
  const d = document.createElement('div');
  d.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;
    background:rgba(255,255,255,.55);box-shadow:0 0 0 3px rgba(255,255,255,.35);z-index:2147483647;pointer-events:none;
    transition:transform .45s ease-out, opacity .45s ease-out;`;
  document.documentElement.appendChild(d);
  requestAnimationFrame(() => { d.style.transform = 'scale(1.8)'; d.style.opacity = '0'; });
  setTimeout(() => d.remove(), 600);
}, true);
"""


class Rec:
    def __init__(self, page, name):
        self.page, self.dir = page, ROOT / "live" / name
        self.dir.mkdir(parents=True, exist_ok=True)
        for f in self.dir.glob("*.jpg"):
            f.unlink()
        self.frames = []
        self.cdp = page.context.new_cdp_session(page)
        self.cdp.on("Page.screencastFrame", self.on_frame)

    def on_frame(self, ev):
        n = len(self.frames)
        (self.dir / f"{n:05d}.jpg").write_bytes(base64.b64decode(ev["data"]))
        self.frames.append(ev["metadata"]["timestamp"])
        self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})

    def start(self):
        self.t0 = time.time()
        self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 88, "maxWidth": 1440 if self.dir.name.startswith("desktop") else 884, "maxHeight": 1664, "everyNthFrame": 1})

    def stop(self):
        self.t1 = time.time()
        self.cdp.send("Page.stopScreencast")
        time.sleep(0.3)

    def to_clip(self):
        """Hold each frame until the next one (the screencast only sends changes), resampled to 30 fps."""
        if not self.frames:
            return 0
        lines, ts = [], self.frames + [self.t1]
        for i in range(len(self.frames)):
            lines += [f"file '{self.dir / f'{i:05d}.jpg'}'", f"duration {max(0.001, ts[i + 1] - ts[i]):.4f}"]
        lines.append(f"file '{self.dir / f'{len(self.frames) - 1:05d}.jpg'}'")
        (self.dir / "list.txt").write_text("\n".join(lines) + "\n")
        out = ROOT / "clips" / self.dir.name
        out.mkdir(parents=True, exist_ok=True)
        for f in out.glob("*.jpg"):
            f.unlink()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(self.dir / "list.txt"),
                        "-vf", "fps=30,scale=1440:900" if self.dir.name.startswith("desktop") else "fps=30,scale=884:1664:force_original_aspect_ratio=decrease,pad=884:1664:(ow-iw)/2:0:color=0x0a0a0a",
                        "-q:v", "3", "-start_number", "1", str(out / "%05d.jpg")], check=True)
        n = len(list(out.glob("*.jpg")))
        print(f"{self.dir.name}: {n} frames ({n / 30:.1f} s)")
        return n


# ---------------------------------------------------------------- helpers

def scroll(pg, dy, dur=1.2):
    """Eased scroll by dy px over dur seconds, like a thumb flick."""
    pg.evaluate("""([dy, dur]) => new Promise((done) => {
      const y0 = scrollY, t0 = performance.now();
      const ease = (x) => x < .5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3) / 2;
      const step = (now) => { const k = Math.min(1, (now - t0) / (dur * 1000)); scrollTo(0, y0 + dy * ease(k)); k < 1 ? requestAnimationFrame(step) : done(); };
      requestAnimationFrame(step);
    })""", [dy, dur])


def scroll_to_text(pg, text, offset=90, dur=1.2):
    y = pg.evaluate("""([t]) => { const e = [...document.querySelectorAll('body *')].find((x) => x.children.length === 0 && (x.innerText || '').trim().toUpperCase().startsWith(t.toUpperCase()) && x.getBoundingClientRect().height > 0);
      return e ? e.getBoundingClientRect().top : null; }""", [text])
    if y is not None:
        scroll(pg, y - offset, dur)


def tap(pg, locator, pause=0.5):
    loc = locator.first
    loc.scroll_into_view_if_needed()
    box = loc.bounding_box()
    pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    time.sleep(0.15)
    loc.click()
    time.sleep(pause)


def swipe(pg, x0, y0, dx, dur=0.45):
    pg.mouse.move(x0, y0)
    pg.mouse.down()
    steps = 18
    for i in range(1, steps + 1):
        pg.mouse.move(x0 + dx * i / steps, y0 + abs(dx) * 0.08 * i / steps)
        time.sleep(dur / steps)
    pg.mouse.up()


def wait(s):
    time.sleep(s)


# ---------------------------------------------------------------- scenes

def home(pg):
    pg.goto(URL + "/"); wait(5)
    yield
    wait(1.5)
    scroll(pg, 380, 1.6); wait(1.2)
    scroll_to_text(pg, "Next up", 70, 1.4); wait(1.4)
    scroll_to_text(pg, "Fans are backing", 70, 1.6); wait(1.6)
    scroll_to_text(pg, "World markets", 70, 1.4); wait(1.5)


def markets(pg):
    pg.goto(URL + "/markets"); wait(5)
    yield
    wait(1.0)
    scroll(pg, 520, 1.4); wait(0.8)
    tap(pg, pg.locator("button:visible:has-text('YES')"), 1.2)
    tap(pg, pg.get_by_role("button", name=re.compile("^Place bet")), 0.2)
    wait(5)


def swipe_deck(pg):
    pg.goto(URL + "/swipe"); wait(5)
    yield
    wait(1.5)
    swipe(pg, 221, 420, 330); wait(1.6)
    tap(pg, pg.get_by_role("button", name=re.compile("^Place bet")), 0.2)
    wait(4)
    swipe(pg, 221, 420, -330); wait(1.8)


def pmamm(pg):
    pg.goto(URL + "/m/1635696"); wait(6)
    scroll_to_text(pg, "Live price", 60, 0.1); wait(1)
    yield
    wait(1.5)
    tap(pg, pg.locator("button:has-text('$5')"), 0.5)
    tap(pg, pg.locator("text=/^YES/").first, 0.3)
    wait(7)
    scroll(pg, 300, 1.2); wait(2)


def take(pg):
    pg.goto(URL + "/take?match=1635618"); wait(5)
    yield
    wait(1)
    box = pg.get_by_placeholder("e.g. Haaland scores in the first half")
    tap(pg, box, 0.3)
    pg.keyboard.type("Aston Villa and PSG score 4 or more goals", delay=55)
    wait(0.8)
    tap(pg, pg.locator("button:has-text('See how it settles')"), 0.2)
    wait(6)
    scroll(pg, 260, 1.0); wait(1)
    tap(pg, pg.locator("button:has-text('Publish market')"), 0.2)
    wait(8)


def chat(pg):
    """A take typed in the match chat becomes a market: Make it a market, read the rule, publish."""
    pg.goto(URL + "/m/1635610"); wait(6)
    tap(pg, pg.get_by_role("tab", name="Chat").or_(pg.locator("button:has-text('Chat')")), 1.5)
    yield
    wait(1)
    box = pg.locator("input[placeholder^='Your take']")
    tap(pg, box, 0.3)
    pg.keyboard.type("Both Arsenal and Real Madrid score", delay=55)
    pg.keyboard.press("Enter")
    wait(2.5)
    tap(pg, pg.locator("button:has-text('Make it a market')").last, 0.3)
    wait(6.5)
    tap(pg, pg.locator("button:has-text('Publish market')"), 0.2)
    wait(7)


def desktop_home(pg):
    pg.goto(URL + "/"); wait(6)
    yield
    wait(2)
    scroll(pg, 500, 2.2); wait(1.5)
    scroll(pg, 500, 2.2); wait(1.5)


def desktop_resolver(pg):
    pg.goto(URL + "/resolver"); wait(6)
    yield
    wait(2)
    scroll(pg, 450, 2.2); wait(1.5)
    tap(pg, pg.locator("button:has-text('Chainlink CRE')"), 2.5)


def desktop_repo(pg):
    """The open-source resolver on GitHub: the folders, then the README."""
    pg.goto("https://github.com/lopeselio/terrace-resolver"); wait(5)
    yield
    wait(1.8)
    y = pg.evaluate("""() => { const h=[...document.querySelectorAll('h2')].find(e => e.textContent.trim().startsWith('Any API can report')); return h ? h.getBoundingClientRect().top : null }""")
    scroll(pg, (y or 1400) - 30, 2.6); wait(3.6)
    scroll(pg, 240, 1.6); wait(3.0)
    scroll(pg, 280, 1.6); wait(2.6)


def gameday(pg):
    pg.goto(URL + "/live"); wait(5)
    yield
    wait(1.5)
    scroll(pg, 500, 2.0); wait(1.2)
    scroll(pg, 500, 2.0); wait(1.5)


def duel(pg):
    pg.goto(URL + "/challenges"); wait(5)
    yield
    wait(1)
    tap(pg, pg.locator("text=Pick a match and a call"), 1.2)
    tap(pg, pg.locator(".call-fixture:has-text('Liverpool') button").first, 1.0)
    tap(pg, pg.get_by_role("button", name=re.compile("Send challenge")), 0.2)
    wait(7)


def parlay(pg):
    pg.goto(URL + "/acca"); wait(6)
    yield
    wait(1)
    rows = pg.locator("button:has-text('Both teams to score')")
    tap(pg, rows.nth(0), 0.6)
    tap(pg, pg.locator("button:has-text('Over 2.5 goals')").nth(2), 0.6)
    tap(pg, pg.locator("button:has-text('-leg parlay')"), 1.2)
    tap(pg, pg.locator("button:has-text('Place parlay')"), 0.2)
    wait(7)


def leagues(pg):
    pg.goto(URL + "/l/0"); wait(6)
    yield
    wait(1.2)
    for tab in ["Picks", "Votes", "Table"]:
        tap(pg, pg.get_by_role("button", name=tab).or_(pg.get_by_role("tab", name=tab)), 1.6)
    scroll(pg, 400, 1.4); wait(1.5)


def social(pg):
    pg.goto(URL + "/social"); wait(6)
    yield
    wait(1.2)
    scroll(pg, 420, 1.6); wait(1.4)
    scroll(pg, 420, 1.6); wait(1.2)
    tap(pg, pg.locator("button:has-text('Top fans')"), 2.2)


def profile(pg):
    pg.goto(URL + "/me"); wait(6)
    yield
    wait(1.5)
    scroll(pg, 330, 1.8); wait(2.5)


def resolver(pg):
    pg.goto(URL + "/resolver"); wait(6)
    yield
    wait(1.2)
    scroll(pg, 300, 1.8); wait(1.2)
    scroll_to_text(pg, "Recent questions", 80, 1.6); wait(0.8)
    tap(pg, pg.locator("button:has-text('Chainlink CRE')"), 2.5)


def flash(pg):
    """In-play: call the next moment in the live match chat, publish it, and it opens in Flash with a countdown."""
    pg.goto(URL + "/flash"); wait(8)
    yield
    wait(1.5)
    href = pg.evaluate("""() => { const a=[...document.querySelectorAll("a[href^='/m/']")][0]; return a ? a.getAttribute('href') : null }""")
    if href:
        pg.goto(URL + href); pg.locator("button:has-text('Chat')").first.wait_for(timeout=30000); wait(1.5)
    else:
        tap(pg, pg.locator("a:has-text('Call the next moment')"), 3)
    tap(pg, pg.locator("button:has-text('Chat')").first, 1.2)
    box = pg.locator("input[placeholder^='Your take']")
    tap(pg, box, 0.3)
    pg.keyboard.type("Ronaldo scores before half-time", delay=45)
    pg.keyboard.press("Enter")
    mk = pg.locator("button:has-text('Make it a market')").last
    mk.wait_for(timeout=60000)
    wait(0.8)
    tap(pg, mk, 0.3)
    pub = pg.locator("button:has-text('Publish market')")
    pub.wait_for(timeout=60000)
    wait(2.5)
    tap(pg, pub, 0.2)
    pg.locator("text=Putting it on the board").wait_for(state="detached", timeout=60000)
    wait(2.5)
    pg.screenshot(path="live/flash-end.png")
    tap(pg, pg.locator("button[aria-label='Back'], a[aria-label='Back']").first, 0.5)
    pg.goto(URL + "/flash"); pg.locator("text=Flash markets").first.wait_for(timeout=30000); wait(5)
    pg.screenshot(path="live/flash-board.png")


def world(pg):
    """World's live football prices beside Terrace's own markets (local app with the World API key)."""
    pg.goto("http://localhost:3200/markets"); wait(10)
    for _ in range(3):  # the local app isn't signed in: dismiss the sign-up sheet before recording
        x = pg.locator("text=Look around first")
        if x.count() and x.first.is_visible():
            x.first.click(); wait(1.5)
        cl = pg.locator("button[aria-label='Close']")
        if cl.count() and cl.first.is_visible():
            cl.first.click(); wait(1.0)
    wait(2)
    if pg.locator("input[type='email']").count() or pg.get_by_text("We sent a").count():
        raise SystemExit("sign-up sheet still open: not recording")
    pg.add_style_tag(content="nextjs-portal{display:none!important}")
    yield
    wait(1.5)
    scroll_to_text(pg, "World markets", 110, 2.4); wait(3.5)
    scroll(pg, 260, 1.6); wait(3)
    scroll(pg, 260, 1.6); wait(2.5)


SCENES = {f.__name__: f for f in [world, desktop_repo, chat, desktop_home, desktop_resolver, home, markets, swipe_deck, pmamm, take, gameday, duel, parlay, leagues, social, profile, resolver, flash]}


def run(name, ctx):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        c = ctx(p, desktop=name.startswith("desktop"))
        c.add_init_script(TOUCH)
        pg = c.pages[0] if c.pages else c.new_page()
        gen = SCENES[name](pg)
        next(gen)  # set-up done, page loaded: start recording
        rec = Rec(pg, name)
        rec.start()
        try:
            for _ in gen:
                pass
        except Exception as e:
            print(f"{name}: stopped early: {str(e).splitlines()[0]}")
            pg.screenshot(path=str(ROOT / "live" / f"{name}-error.png"))
        rec.stop()
        rec.to_clip()
        c.close()
