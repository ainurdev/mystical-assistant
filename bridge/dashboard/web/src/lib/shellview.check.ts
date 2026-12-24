// Run: node bridge/dashboard/web/src/lib/shellview.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { commandOf, isUnclear, joined, rows, scan, seen } from "./shellview.ts";

const HEREDOC = `git commit -m "$(cat <<'EOF'
it's a "quoted" line && not an operator | here ; nor here, however long this line gets to be
\tindented   twice
EOF
)" && git push origin HEAD
`;
const SAMPLES = [
  "ls", "", "\n", "a\n\n\nb\n", "\r\n x", "echo 'unclosed && x", 'echo "a $(b "c;d" | e) f" && g; h | i |& j || k & l &> m 2>&1 >| n',
  HEREDOC, "cat <<-X\n\ta\n\tX\necho $((1<<2)) ${a:-\"}\"} `b | c` $'it\\'s' # note ; x\n", "case $x in a|b) echo 1 ;; esac",
  "f() { a; b; }; (cd x && y) <(z) >(w)", "a <<A <<B\n1\nA\n2\nB\nc", "cat <<EOF\nnever closed", "$(".repeat(500), "\\", "x \\\n  --flag \\\n  y",
  "echo \u202e hi\u200b", "for f in *.ts; do echo \"$f\"; done", "((i++)) && a=(1 2) b", "'", '"', "`", "${", "$", "<<", "a <<'", "&&", ")",
];

test("the rows put back together are the command, whatever it is", () => {
  const bits = ["&&", "|", ";", "'", '"', "`", "$(", ")", "${", "}", "<<EOF", "\nEOF\n", "\n", " ", "\\", "#", "a", "-b", "$x", "((", "\t", "é", "😀"];
  let seed = 7;
  const pick = () => bits[(seed = (seed * 48271) % 2147483647) % bits.length];
  const all = [...SAMPLES, ...Array.from({ length: 3000 }, () => Array.from({ length: 40 }, pick).join(""))];
  for (const s of all) for (const fit of [true, false]) assert.equal(joined(rows(s, fit)), s);
  assert.deepEqual(rows("a\nb", false).map((r) => r.n), [1, 2]);
});

test("a long line breaks after its own operators, never inside quotes or a heredoc", () => {
  const line = "cd /srv/app && git add -A && git commit -m 'one; two && three' | tee log; git push origin HEAD --force-with-lease";
  assert.deepEqual(rows(line).map((r) => r.toks.map((t) => t.text).join("")),
    ["cd /srv/app && ", "git add -A && ", "git commit -m 'one; two && three' | ", "tee log; ", "git push origin HEAD --force-with-lease"]);
  assert.deepEqual(rows(line).map((r) => r.n), [1, null, null, null, null]);
  assert.equal(rows("cd x && ls").length, 1, "a short line stays one");
  const grouped = `\tpsql "$DATABASE_URL" --single-transaction --file "$f" || { echo "failed: $f"; exit 1; } && echo ok`;
  assert.deepEqual(rows(grouped).map((r) => [r.toks.map((t) => t.text).join("").slice(0, 6), r.in]), [["\tpsql ", 4], ["{ echo", 4], ["echo o", 4]]);
  const at = scan(HEREDOC).breaks;
  assert.deepEqual(at.map((i) => HEREDOC.slice(i, i + 8)), ["git push"]);
});

test("unsure, it breaks nothing", () => {
  for (const s of ["echo 'unclosed && x", "case $x in a|b) echo 1 ;; esac", "cat <<EOF && x\nnever closed", "echo $(a && b"])
    assert.deepEqual(scan(s).breaks, [], s);
});

test("what a command does is told apart", () => {
  const cls = (s: string, w: string) => rows(s).flatMap((r) => r.toks).find((t) => t.text.trim() === w)?.cls;
  const s = `FOO=1 git push --force "$BRANCH" 'x y' # why`;
  assert.equal(cls(s, "git"), "tok-command");
  assert.equal(cls(s, "push"), "");
  assert.equal(cls(s, "--force"), "tok-flag");
  assert.equal(cls(s, "$BRANCH"), "tok-variableName");
  assert.equal(cls(s, "'x y'"), "tok-string");
  assert.equal(cls(s, "# why"), "tok-comment");
});

test("characters you can't see are named", () => {
  assert.deepEqual(seen("rm \u202ex\r\u200b"), ["rm ", { code: "U+202E" }, "x", { code: "U+000D" }, { code: "U+200B" }]);
  assert.deepEqual(seen("a\tb c"), ["a\tb c"]);
});

test("a card's command, and what an older card can't claim", () => {
  const meta = { complete: true, digest: "d", cwd: "/w" };
  assert.equal(commandOf({ tool_name: "Run", summary: "ma", detail: "make\npush", cmd: meta })?.text, "make\npush");
  assert.equal(commandOf({ tool_name: "Run", summary: "make", cmd: meta })?.text, "make");
  assert.equal(commandOf({ tool_name: "mcp__x__y", summary: "a", detail: "b" }), null);
  assert.equal(commandOf({ tool_name: "Bash", request_id: "r", summary: "ls" })?.complete, true);
  assert.equal(commandOf({ tool_name: "Bash", request_id: "r", summary: "l", detail: "x".repeat(16000) })?.complete, false);
  assert.equal(commandOf({ tool_name: "Bash", request_id: "cx-1", summary: "ls" })?.complete, false);
  // An ACP agent's title makes nothing a command, whatever it reads like.
  for (const name of ["Bash", "npm test && …"]) assert.equal(commandOf({ tool_name: name, request_id: "acp-1", summary: "npm test" }), null);
  assert.equal(isUnclear({ request_id: "acp-1" }), true);
  assert.equal(isUnclear({ request_id: "acp-1", unclear: false }), false, "a file edit");
  assert.equal(isUnclear({ request_id: "acp-1", cmd: meta }), false);
  assert.equal(isUnclear({ request_id: "toolu_1" }), false);
  const git = commandOf({ tool_name: "Bash", request_id: "gw-1", summary: "x".repeat(200), detail: "needs your OK" });
  assert.ok(git && !git.complete && git.reason === "needs your OK" && git.text.length === 200);
});

test("the Mini App's copies are the same files", () => {
  for (const f of ["lib/shellview.ts", "components/CommandView.tsx", "components/commandview.css",
    "lib/cmdexplain.ts", "components/commandexplain.css"]) {
    const read = (app: string) => readFileSync(new URL(`../../../../${app}/web/src/${f}`, import.meta.url), "utf8");
    assert.equal(read("miniapp"), read("dashboard"), f);
  }
});
