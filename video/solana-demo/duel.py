"""Claude v Claude: turn two real `claude -p` stream-json runs (timestamped per line) into duel.json for duel.html.

  python3 duel.py <mine.jsonl> <mate.jsonl>     -> duel.json (events per pane, real order, idle gaps compressed)

Each event is what Claude Code shows: the prompt, a tool call, the first lines of its result, Claude's reply.
"""
import json, sys

MAX_GAP, MIN_GAP = 2.2, 0.5  # long waits on the network are shortened, but every step stays on screen a moment


def short(v):
    s = json.dumps(v) if not isinstance(v, str) else json.dumps(v)
    return s if len(s) < 40 else s[:37] + '…"'


def events(path, prompt):
    out, t0 = [{"k": "prompt", "text": prompt, "t": 0.0}], None
    for raw in open(path):
        row = json.loads(raw)
        t, line = row["t"], row["line"]
        if not line.strip():
            continue
        m = json.loads(line)
        t0 = t0 or t
        rel = t - t0
        if m.get("type") == "assistant":
            for c in m["message"]["content"]:
                if c["type"] == "tool_use" and c["name"].startswith("mcp__terrace"):
                    name = c["name"].split("__")[-1]
                    args = ", ".join(f"{k}: {short(v)}" for k, v in c["input"].items())
                    out.append({"k": "tool", "text": f"terrace-solana - {name} (MCP)({args})", "t": rel})
                elif c["type"] == "text" and c["text"].strip():
                    out.append({"k": "say", "text": c["text"].strip(), "t": rel})
        elif m.get("type") == "user":
            for c in m["message"]["content"]:
                if isinstance(c, dict) and c.get("type") == "tool_result":
                    body = c["content"] if isinstance(c["content"], str) else " ".join(x.get("text", "") for x in c["content"] if isinstance(x, dict))
                    first = body.split("\n\n")[0].strip().replace("\n", " ")
                    if first and "ToolSearch" not in first and not first.startswith("Tool loaded"):
                        out.append({"k": "result", "text": first[:150] + ("…" if len(first) > 150 else ""), "t": rel})
    # compress idle time
    t, prev = 0.0, 0.0
    for e in out[1:]:
        gap = e["t"] - prev
        prev = e["t"]
        t += min(MAX_GAP, max(MIN_GAP, gap))
        e["t"] = round(t, 2)
    return out


if __name__ == "__main__":
    # mine.jsonl prompt  mate.jsonl prompt  [mate-followup.jsonl prompt]
    mine, p1, mate, p2 = sys.argv[1:5]
    a, b = events(mine, p1), events(mate, p2)
    if len(sys.argv) > 6:
        more = events(sys.argv[5], sys.argv[6])
        for e in more:
            e["t"] = round(e["t"] + b[-1]["t"] + 1.6, 2)
        b += more
    json.dump({"mine": a, "mate": b}, open("duel.json", "w"), indent=1)
    print(len(a), len(b), a[-1]["t"], b[-1]["t"])
