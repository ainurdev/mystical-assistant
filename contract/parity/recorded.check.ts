/** check.py on what contract/ recorded: both shapes of an answers.json are read whole, and one it can't read is said, never skipped. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
function recorded(files: Record<string, unknown>, oneRoute: Record<string, string> = {}): { asked: string[]; yes: string[]; bad: string[]; seen: number } {
  const root = mkdtempSync(join(tmpdir(), "parity-"));
  try {
    for (const [name, x] of Object.entries(files)) {
      mkdirSync(join(root, "contract", name), { recursive: true });
      writeFileSync(join(root, "contract", name, "answers.json"), typeof x === "string" ? x : JSON.stringify(x));
    }
    const py = "import json,sys;sys.path.insert(0,sys.argv[1]);import check;a,y,b,s=check.recorded(sys.argv[2],{'one_route':json.loads(sys.argv[3])},{'figure'});print(json.dumps({'asked':sorted(a),'yes':sorted(y),'bad':sorted(b),'seen':s}))";
    return JSON.parse(execFileSync("python3", ["-B", "-c", py, HERE, root, JSON.stringify(oneRoute)], { encoding: "utf8" }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const row = (path: string, status: number, method = "GET") => ({ name: "x", method, path: `/node/api/${path}`, status, body: {} });

test("a bare list counts for as much as one under `answers`", () => {
  const rows = [row("queue?session=1", 200), row("run", 409, "POST"), row("made-up", 404)];
  const one = recorded({ a: rows });
  assert.deepEqual(one, { asked: ["GET queue", "POST run"], yes: ["GET queue"], bad: [], seen: 0 });
  assert.deepEqual(recorded({ a: { answers: rows } }), one);
});

test("rows without a path need the file's one route named, and then all count", () => {
  const rows = [{ name: "off", status: 409, body: {} }, { name: "on", status: 200, body: {} }];
  assert.deepEqual(recorded({ b: rows }, { "contract/b/answers.json": "GET chat/design-browser" }), { asked: ["GET chat/design-browser"], yes: ["GET chat/design-browser"], bad: [], seen: 0 });
  const unnamed = recorded({ b: rows });
  assert.equal(unnamed.bad.length, 2);
  assert.match(unnamed.bad[0]!, /contract\/b\/answers\.json: entry 0 names no path/);
});

test("something seen, and not asked for, is counted apart; with a status it was asked, and has to say of what", () => {
  const seen = { name: "what it did", body: { files: 0 } };
  assert.deepEqual(recorded({ c: [seen, row("queue", 200)] }), { asked: ["GET queue"], yes: ["GET queue"], bad: [], seen: 1 });
  assert.equal(recorded({ c: [{ ...seen, status: 200 }, row("queue", 200)] }).bad.length, 1);
});

test("what can't be read is said, and a good file beside it still counts", () => {
  for (const x of ["{", {}, [], "null", '"text"', { answers: {} }, [null], [["a"]], [{ path: 3, status: 200 }], [{ path: "/node/api/queue" }]]) {
    const got = recorded({ bad: x, good: [row("queue", 200)] });
    assert.equal(got.bad.length, 1, JSON.stringify(x));
    assert.match(got.bad[0]!, /^contract\/bad\/answers\.json: /);
    assert.deepEqual(got.yes, ["GET queue"]);
  }
});

test("an event that a chat kept was seen, with words for its path; anything else without a status is said", () => {
  const event = { type: "figure", images: [], seq: 0, turn_id: "t1", at: 1 };
  const words = { name: "read back", level: "admin", method: "GET", path: "a chat from its end", body: event };
  assert.deepEqual(recorded({ d: [words, row("queue", 200)] }), { asked: ["GET queue"], yes: ["GET queue"], bad: [], seen: 1 });
  assert.deepEqual(recorded({ d: [{ ...words, status: 200 }] }).asked, ["GET a chat from its end"]);
  const { turn_id: _turn, ...loose } = event;
  const broken = [
    { ...words, method: "POST" }, { ...words, sent: {} }, { ...words, body: {} }, { ...words, body: "done" }, { ...words, body: loose }, { ...words, body: { ...event, type: "sparkle" } },
    { ...words, body: { ...event, seq: true } }, { name: "notes", path: "notes about it", body: {} }, { ...words, status: null }, { ...words, path: "queue" }, { ...words, path: "/node/api/queue" },
  ];
  for (const x of broken) {
    const got = recorded({ d: [x] });
    assert.match(got.bad[0] ?? "", /entry 0 has no status/, JSON.stringify(x));
    assert.equal(got.seen, 0);
  }
});
