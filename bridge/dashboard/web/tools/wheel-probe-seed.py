"""The long chat tools/wheel-probe.mjs scrolls: N finished turns (default 120) with what
makes a transcript jumpy, in rotation: screenshots shown as figures, show_data charts,
tables and diffs, a picture and a table written into the answer, code blocks. Seeded
(random.Random(7)), so two runs build the same chat.

Into a throwaway bridge only, never the live DB:
    python3 .claude/skills/bridge-eyes/throwaway.py start --dist <build> --port 8798
    python3 bridge/dashboard/web/tools/wheel-probe-seed.py <its "dir"> [N]   # prints the session id
"""
import json, os, random, sys, sqlite3, time
root = sys.argv[1]
os.environ.update({"HOME": f"{root}/home", "BRIDGE_DB": f"{root}/state/bridge.db", "BASE_PATH": f"{root}/base",
                   "DASH_TOKEN": "", "TELEGRAM_BOT_TOKEN": "", "ALLOWED_CHAT_IDS": "1", "DASH_CHAT_ID": "1",
                   "ACCOUNTS_DIR": f"{root}/accounts", "MYSTICAL_UX_DIR": f"{root}/ux", "MCP_SERVERS": ""})
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
sys.path.insert(0, REPO); sys.path.insert(0, os.path.join(REPO, ".claude/skills/bridge-eyes"))
from throwaway import CHAT, _png
from bridge import config, data_views, store
rnd = random.Random(7)
proj = "/apex"
os.makedirs(config.BASE_PATH + proj, exist_ok=True)
s = store.create_session(CHAT, proj, origin="dashboard", cwd=config.BASE_PATH + proj)
N = int(sys.argv[2]) if len(sys.argv) > 2 else 120
lorem = ("The transcript holds rich blocks that change height after mount, so a wheel tick that "
         "should move exactly one notch sometimes moves further. ")
for t in range(N):
    turn = f"{s['id'][:8]}t{t:03d}"
    up = os.path.join(config.UPLOAD_DIR, turn); os.makedirs(up, exist_ok=True)
    store.start_turn(s["id"], turn, f"Prompt {t}: " + lorem * rnd.randint(1, 4), [], model="claude-opus-5-5")
    evs = []
    for k in range(rnd.randint(1, 4)):
        evs += [{"type": "tool", "id": f"b{k}", "name": "Bash", "summary": f"ls step {k}", "input": {"command": "ls"}},
                {"type": "tool_done", "id": f"b{k}", "output": "a\nb\nc"}]
    kind = t % 6
    if kind == 0:
        w, h = rnd.choice([(320, 180), (800, 600), (400, 900), (1200, 400)])
        p = os.path.join(up, "shot.png"); open(p, "wb").write(_png(w, h, (rnd.randrange(255), 90, 140)))
        evs += [{"type": "tool", "id": "s1", "name": "mcp__verify__Screenshot", "summary": "page"},
                {"type": "tool_done", "id": "s1", "images": [p]},
                {"type": "figure", "kind": "shown", "images": [p], "caption": f"Figure {t}"}]
    if kind == 1:
        v, _ = data_views.build({"view": "chart", "kind": "bar", "title": f"Chart {t}", "x": "w",
                                 "series": ["v"], "rows": [{"w": f"W{i}", "v": rnd.randint(1, 99)} for i in range(8)]})
        evs.append({**v, "ref": "v1"})
    if kind == 2:
        v, _ = data_views.build({"view": "table", "title": f"Table {t}", "columns": [{"key": "a", "label": "A"}, {"key": "n", "label": "N", "type": "number"}],
                                 "rows": [{"a": f"row {i}", "n": i} for i in range(rnd.randint(3, 30))]})
        evs.append({**v, "ref": "v1"})
    if kind == 3:
        v, _ = data_views.build({"view": "diff", "title": f"Diff {t}", "files": [{"path": "a.py", "old": "x = 1\ny = 2\n" * 10, "new": "x = 2\ny = 2\n" * 12}]})
        evs.append({**v, "ref": "v1"})
    md = lorem * rnd.randint(1, 6)
    if kind == 4:
        p = os.path.join(config.BASE_PATH + proj, f"pic{t}.png")
        open(p, "wb").write(_png(rnd.choice([300, 600, 900]), rnd.choice([200, 500, 700]), (40, 200, 90)))
        md += f"\n\n![pic](pic{t}.png)\n\n| a | b |\n|---|---|\n" + "".join(f"| {i} | {lorem[:40]} |\n" for i in range(rnd.randint(2, 12)))
    if kind == 5:
        md += "\n\n```python\n" + "print('hello')\n" * rnd.randint(3, 25) + "```\n"
    if kind in (1, 2, 3):
        md += "\n\n[[view:v1]]"
    evs += [{"type": "text", "text": md}, {"type": "result", "result": "ok"}]
    for ev in evs:
        store.append_event(s["id"], turn, ev)
    store.finish_turn(turn, "done", 0.01, 3)
with sqlite3.connect(config.BRIDGE_DB) as c:
    c.execute("UPDATE sessions SET title=? WHERE id=?", ("Long rich chat", s["id"]))
print(s["id"])
