"""Render the Terrace on Solana demo from demo.html (window.seek(t) is a pure function of time).

  .venv/bin/python render.py probe 3 12 40         -> out/probe.png (contact sheet at those seconds)
  .venv/bin/python render.py all                   -> out/Terrace-Solana-Demo.mp4 (+ -silent.mp4)

Frames stream straight into ffmpeg in 4 parallel parts (never PNG folders), then concat + voice + music bed.
"""
import http.server, json, re, socketserver, subprocess, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).parent
OUT = ROOT / "out"
FPS, W, H = 30, 1920, 1080
DUR = json.loads(re.search(r"=\s*(\{.*\});", (ROOT / "timeline.js").read_text(), re.S).group(1))["dur"]
MUSIC = ROOT.parent / "called-it" / "audio" / "m190.mp3"


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), lambda *a, **k: Quiet(*a, directory=str(ROOT), **k))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def page_at(p, port):
    b = p.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none", "--disable-threaded-animation"])
    pg = b.new_page(viewport={"width": W, "height": H})
    pg.goto(f"http://127.0.0.1:{port}/demo.html?render=1")
    pg.wait_for_function("window.ready === true", timeout=60_000)
    return b, pg


def grab(pg, t):
    pg.evaluate(f"window.seek({t})")
    pg.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    return pg.screenshot(clip={"x": 0, "y": 0, "width": W, "height": H})


def ff(*a):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)


def probe(times):
    d = OUT / "probe"; d.mkdir(parents=True, exist_ok=True)
    httpd, port = serve()
    with sync_playwright() as p:
        b, pg = page_at(p, port)
        for i, t in enumerate(times):
            (d / f"{i:02d}.png").write_bytes(grab(pg, t))
        b.close()
    httpd.shutdown()
    rows = (len(times) + 1) // 2
    ff("-i", str(d / "%02d.png"), "-vf", f"scale=960:-1,tile=2x{rows}:padding=8:color=0x333333", "-frames:v", "1", str(OUT / "probe.png"))
    print(OUT / "probe.png")


def stream(a, b, dest):
    httpd, port = serve()
    enc = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "png", "-i", "-",
                            "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-color_range", "tv", "-colorspace", "bt709",
                            "-c:v", "libx264", "-crf", "17", "-preset", "medium", "-g", "60", str(dest)], stdin=subprocess.PIPE)
    with sync_playwright() as p:
        br, pg = page_at(p, port)
        for n in range(a, b):
            enc.stdin.write(grab(pg, n / FPS))
        br.close()
    httpd.shutdown()
    enc.stdin.close(); enc.wait()


def all_parts(parts=4):
    n = int(DUR * FPS)
    step = -(-n // parts)
    procs = [subprocess.Popen([sys.executable, __file__, "part", str(i * step), str(min(n, (i + 1) * step)), f"part{i}.mp4"]) for i in range(parts)]
    for pr in procs:
        assert pr.wait() == 0
    (OUT / "parts.txt").write_text("".join(f"file 'part{i}.mp4'\n" for i in range(parts)))
    ff("-f", "concat", "-safe", "0", "-i", str(OUT / "parts.txt"), "-c", "copy", str(OUT / "Terrace-Solana-Demo-silent.mp4"))
    # voice at -16 LUFS over the music bed at -27 LUFS, faded out at the end
    fc = (f"[1]loudnorm=I=-16:TP=-1.5,aresample=48000[v];"
          f"[2]aloop=loop=-1:size=2e9,atrim=0:{DUR},loudnorm=I=-27,afade=t=in:d=1.5,afade=t=out:st={DUR - 3}:d=3,aresample=48000[m];"
          f"[v][m]amix=inputs=2:normalize=0[a]")
    ff("-i", str(OUT / "Terrace-Solana-Demo-silent.mp4"), "-i", str(OUT / "vo.wav"), "-i", str(MUSIC), "-filter_complex", fc,
       "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(OUT / "Terrace-Solana-Demo.mp4"))
    print(OUT / "Terrace-Solana-Demo.mp4")


def page_frames(page, out):
    """Render a seek(t) page (e.g. duel.html) to clips/<out>/%05d.jpg at 30 fps."""
    d = ROOT / "clips" / out
    d.mkdir(parents=True, exist_ok=True)
    for f in d.glob("*.jpg"): f.unlink()
    httpd, port = serve()
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": W, "height": H})
        pg.goto(f"http://127.0.0.1:{port}/{page}?render=1")
        pg.wait_for_function("window.ready === true", timeout=60_000)
        dur = pg.evaluate("window.DUR()")
        for n in range(int(dur * FPS)):
            pg.evaluate(f"window.seek({n / FPS})")
            (d / f"{n + 1:05d}.jpg").write_bytes(pg.screenshot(type="jpeg", quality=88))
        b.close()
    httpd.shutdown()
    print(f"{out}: {int(dur * FPS)} frames ({dur:.1f} s)")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    m = sys.argv[1]
    if m == "probe": probe([float(x) for x in sys.argv[2:]])
    elif m == "part": stream(int(sys.argv[2]), int(sys.argv[3]), OUT / sys.argv[4])
    elif m == "all": all_parts()
    elif m == "frames": page_frames(sys.argv[2], sys.argv[3])
