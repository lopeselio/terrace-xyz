"""
Terrace on Solana demo: speak script.json, time every shot to its voice-over, write timeline.js and the voice track.

  python3 build.py            speak what changed (cached by a hash of the text), then time and mix
  python3 build.py --no-voice time from cached clips only (missing ones are estimated at 2.6 words/s)

Voice: ElevenLabs v4 through the Vercel AI Gateway (AI_GATEWAY_API_KEY in .env, gitignored).
"""
import hashlib, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SPEAK = "/Users/lopeselio/Desktop/Development/GameDev/Q1/navigators-explainers/scripts/speak.mjs"
MODEL, VOICE = "elevenlabs/eleven-v4", "EXAVITQu4vr4xnSDxMaL"
LEAD, GAP, TAIL = 0.5, 0.55, 1.0  # silence before the first line, between shots, after the last


def env():
    e = dict(os.environ)
    for line in open(os.path.join(HERE, ".env")):
        k, _, v = line.strip().partition("=")
        if k and v:
            e[k] = v
    return e


def dur(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True).stdout
    return float(out.strip())


def main():
    shots = json.load(open(os.path.join(HERE, "script.json")))
    os.makedirs(os.path.join(HERE, "vo"), exist_ok=True)
    for s in shots:
        s["clip"] = os.path.join(HERE, "vo", hashlib.sha1(s["vo"].encode()).hexdigest()[:12] + ".mp3")
    todo = [{"text": s["vo"], "out": s["clip"]} for s in shots if not os.path.exists(s["clip"])]
    if todo and "--no-voice" not in sys.argv:
        job = os.path.join(HERE, "vo", "job.json")
        json.dump(todo, open(job, "w"))
        print(f"speaking {len(todo)} line(s)…", flush=True)
        subprocess.run(["node", SPEAK, job, MODEL, VOICE], env=env(), check=True)

    t = LEAD
    for s in shots:
        d = dur(s["clip"]) if os.path.exists(s["clip"]) else len(s["vo"].split()) / 2.6
        s["voT0"], s["voT1"] = t, t + d
        s["t0"] = 0 if s is shots[0] else round(t - GAP / 2, 3)
        t += d + GAP
    for a, b in zip(shots, shots[1:]):
        a["t1"] = b["t0"]
    shots[-1]["t1"] = round(shots[-1]["voT1"] + shots[-1].get("tail", TAIL), 3)
    total = shots[-1]["t1"]

    out = [{k: v for k, v in s.items() if k != "clip"} for s in shots]
    with open(os.path.join(HERE, "timeline.js"), "w") as f:
        f.write("window.TIMELINE = " + json.dumps({"dur": total, "shots": out}, indent=1) + ";\n")

    # voice track: every clip at its time, as one wav the length of the film
    have = [s for s in shots if os.path.exists(s["clip"])]
    if have:
        args = ["ffmpeg", "-v", "error", "-y"]
        for s in have:
            args += ["-i", s["clip"]]
        parts = [f"[{i}]adelay={int(s['voT0'] * 1000)}:all=1[a{i}]" for i, s in enumerate(have)]
        mix = "".join(f"[a{i}]" for i in range(len(have)))
        fc = ";".join(parts) + f";{mix}amix=inputs={len(have)}:normalize=0,apad,atrim=0:{total}[v]"
        os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
        subprocess.run(args + ["-filter_complex", fc, "-map", "[v]", "-ar", "48000", os.path.join(HERE, "out", "vo.wav")], check=True)
    print(f"{len(shots)} shots, {total:.1f} s ({int(total // 60)}:{int(total % 60):02d}); voiced {len(have)}/{len(shots)}")
    for s in shots:
        print(f"  {s['t0']:6.1f}–{s['t1']:6.1f}  {s['id']:9s} {s['voT1'] - s['voT0']:4.1f}s  {len(s['vo'].split())} words")


main()
