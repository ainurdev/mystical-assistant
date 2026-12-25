/**
 * node --test contract/cardDetails/cardDetails.check.ts
 *
 * What a card says, against made-up cards of every sort, and the few facts of the desktop's source
 * that it rests on. The way through a chat is session.check.ts, which comes with the wiring.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { asksForSecret, besidePlan, cardId, denyComputer, detailsOf, explainMark, explanationOf, guidanceOf, isCard, joined, MOST_WORDS, refuseAllow, refuseText, refuseWords, rows, sameAsk, seen } from "../../shared/cardDetails/index.ts";
import { commandOf, isUnclear } from "../../shared/cardDetails/shell.ts";
import { sameCard, type Card } from "../../shared/node/index.ts";
import { asCard, CARDS, commandCard, explained, LONG, SAID, TIDY, type SentCard } from "./fixtures.ts";

const refused = (c: SentCard) => refuseAllow(asCard(c), "Studio");
const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("the command reads as on the desktop, and is never changed", async () => {
  // By a name tsc doesn't follow: that file isn't held to this folder's strictness.
  const theirs = "../../bridge/dashboard/web/src/lib/shellview.ts", desk = await import(theirs) as typeof import("../../shared/cardDetails/shell.ts");
  const bits = ["&&", "|", ";", "'", '"', "`", "$(", ")", "${", "}", "<<EOF", "\nEOF\n", "\n", " ", "\\", "#", "a", "-b", "$x", "((", "\t", "é", "😀", "‮"];
  let seed = 11;
  const pick = () => bits[(seed = (seed * 48271) % 2147483647) % bits.length]!;
  for (const s of [TIDY, LONG, "", "echo 'open && x", ...Array.from({ length: 600 }, () => Array.from({ length: 40 }, pick).join(""))]) {
    for (const fit of [true, false]) { assert.equal(joined(rows(s, fit)), s); assert.deepEqual(rows(s, fit), desk.rows(s, fit)); }
    assert.deepEqual(seen(s), desk.seen(s));
  }
  for (const c of [...Object.values(CARDS), { request_id: "cx-1", kind: "permission", tool_name: "Bash", summary: "ls" }].map(asCard)) assert.deepEqual([commandOf(c), isUnclear(c)], [desk.commandOf(c), desk.isUnclear(c)]);
  assert.equal(rows(TIDY).length, 5);
});

test("an Allow needs all of a card that this app knows", () => {
  for (const c of [CARDS.plain, CARDS.tidy, CARDS.long, CARDS.masked, CARDS.codex, CARDS.reach, CARDS.git, CARDS.edit, CARDS.plan]) assert.equal(refused(c), null, c.request_id);
  for (const c of [CARDS.part, CARDS.acp, CARDS.delegate, CARDS.away, CARDS.secret, CARDS.computer, CARDS.signIn, CARDS.question, CARDS.broken, CARDS.unknown]) assert.ok(refused(c), c.request_id);
  assert.match(refused({ ...CARDS.plain, input: { command: "npm test && npm run publish-page" } })!, /another command/);
  assert.ok(refused({ ...CARDS.plain, cmd: { digest: "x" } as never }), "completeness that nobody stated");
  assert.ok(refused({ ...CARDS.plain, cmd: { complete: true } as never }), "a text without its name");
  assert.ok(refused({ request_id: "mock-old", kind: "permission", tool_name: "Bash", summary: "x".repeat(200) }), "an older desktop's cut text");
  assert.ok(refused({ request_id: "mock-none", kind: "permission", tool_name: "Edit" }), "nothing said at all");
  assert.ok(refused({ ...CARDS.edit, input: { new_string: "x".repeat(20_000) } }), "more than is drawn");
  assert.ok(refused(commandCard("x".repeat(200_001))));
  assert.deepEqual([null, 3, "x", {}, { request_id: "a" }, { kind: "permission" }, { request_id: 4, kind: "secret" }].map(isCard), Array(7).fill(false));
  assert.match(besidePlan(asCard(CARDS.plan))!, /run the tests/);
});

test("helpers never get a plain Allow, explained or not, and keep their Deny", () => {
  for (const c of [CARDS.delegate, CARDS.away, { ...CARDS.away, target: undefined }, { ...CARDS.away, tool_name: "newer" }, { ...CARDS.delegate, tool_name: "newer" }]) {
    for (const more of [{}, { cmd: { complete: true, digest: "d", explain: true }, explain: { state: "loading", digest: "d" } }]) {
      const d = detailsOf(asCard({ ...c, ...more } as SentCard), "Studio");
      assert.deepEqual([d.helpers, !!d.refuse, d.noWords, d.command, d.explanation], [true, true, null, null, null]);
    }
  }
  assert.equal(detailsOf(asCard(CARDS.git), "Studio").helpers, false);
});

test("an explanation belongs to one exact text, and nothing waits for it", () => {
  const { tidy } = CARDS, was = asCard(tidy);
  assert.equal(explanationOf(asCard(CARDS.plain)), null, "none is coming");
  assert.deepEqual(explanationOf(explained(tidy, "loading")), { state: "loading" });
  assert.equal(explanationOf(explained(tidy, "loading"), true)?.state, "none", "it isn't coming any more");
  const ready = explained(tidy, "ready", { text: SAID, by: "Claude Sonnet" });
  assert.deepEqual(explanationOf(ready), { state: "ready", text: SAID, by: "Claude Sonnet", note: "" });
  for (const c of [was, explained(tidy, "ready", { text: SAID, digest: CARDS.long.cmd!.digest }), explained(tidy, "ready"), explained(tidy, "a newer word", { text: SAID }), explained(tidy, "off")]) assert.equal(explanationOf(c)?.state, "none");
  assert.equal(explanationOf(explained({ ...tidy, cmd: { ...tidy.cmd!, complete: false } }, "ready", { text: SAID })), null, "never of a part");
  for (const c of [was, explained(tidy, "loading"), ready]) assert.equal(detailsOf(c, "Studio").refuse, null);
  const loose = explained(CARDS.part, "ready", { text: "Harmless." });
  assert.ok(refuseAllow(loose, "Studio"), "words about it don't stand in for the command");
  // It comes to the same card: the button keeps its key, and the chat hears of it.
  const ref = (card: Card) => ({ chatId: "c", jobId: "j", card });
  assert.ok(sameCard(ref(was), ref(ready)) && sameAsk(was, ready));
  assert.equal(cardId("n", ref(was)), cardId("n", ref(ready)));
  assert.notEqual(explainMark(was), explainMark(ready));
});

test("what a person read is compared, also what the card's identity leaves out", () => {
  const { tidy, away, secret } = CARDS;
  assert.ok(!sameAsk(asCard(tidy), asCard({ ...tidy, cmd: { ...tidy.cmd!, cwd: "/home/you/other" } })));
  assert.ok(!sameAsk(asCard(away), asCard({ ...away, target: { ...away.target, machine: "Cellar" } })));
  assert.ok(!sameAsk(asCard(secret), asCard({ ...secret, name: "OTHER_KEY" })));
  const ref = { chatId: "c", jobId: "j", card: asCard(tidy) };
  assert.equal(new Set([cardId("n", ref), cardId("m", ref), cardId("n", { ...ref, chatId: "d" }), cardId("n", { ...ref, jobId: "k" })]).size, 4);
});

test("words go with a Deny only where an agent gets them, and never a key", () => {
  assert.deepEqual([CARDS.plain, CARDS.git, CARDS.plan, CARDS.delegate, CARDS.signIn].map((c) => refuseWords(asCard(c))), Array(5).fill(null));
  for (const c of [CARDS.codex, CARDS.acp, CARDS.question, CARDS.secret]) assert.ok(refuseWords(asCard(c)), c.request_id);
  assert.equal(refuseWords(asCard({ ...CARDS.git, request_id: "cx-9", gateway: true })), null, "Mystical's own card in another agent's turn");
  assert.equal(refuseText("Use the staging folder instead."), null);
  assert.ok(refuseText("x".repeat(MOST_WORDS + 1)), "the desktop would cut it without a word");
  for (const key of ["sk-" + "a1".repeat(12), "gh" + "p_" + "a1".repeat(12), "AK" + "IA" + "A1".repeat(8), "-----BEGIN " + "PRIVATE KEY-----"]) assert.ok(refuseText(`use ${key} then`), key.slice(0, 6));
});

test("what only the desktop answers says so, and shows no sign-in address", () => {
  const kind = (c: SentCard) => guidanceOf(asCard(c), "Studio")?.kind ?? null;
  assert.deepEqual([CARDS.secret, CARDS.computer, CARDS.signIn, CARDS.broken, CARDS.unknown, CARDS.question, CARDS.paste, CARDS.plain].map(kind), ["secret", "computer", "sign_in", "broken", "unknown", null, null, null]);
  const secret = guidanceOf(asCard(CARDS.secret), "Studio")!;
  assert.match(secret.title, /SHOP_TEST_KEY/);
  assert.match(secret.why, /stock check/);
  assert.doesNotMatch(guidanceOf(asCard({ ...CARDS.secret, name: "a b‮" }), "Studio")!.title, /‮/);
  assert.doesNotMatch(JSON.stringify(guidanceOf(asCard(CARDS.signIn), "Studio")), /127\.0\.0\.1/);
  assert.deepEqual(denyComputer(asCard(CARDS.computer)), [{ header: "Computer", labels: ["Deny"] }, { header: "Also", labels: [] }]);
  assert.equal(denyComputer(asCard(CARDS.question)), null);
  assert.deepEqual([CARDS.paste.questions[0], CARDS.question.questions[0], { question: "Should a password reset run out after an hour?" }, null].map(asksForSecret), [true, false, false, false]);
});

test("the desktop's source still says what this rests on", () => {
  const runner = source("bridge/runner.py"), explain = source("bridge/cmdexplain.py"), gateway = source("bridge/gateway.py"), server = source("bridge/dashboard/server.py");
  assert.match(runner, /class AcpJob[\s\S]*?takes_notes = False/);
  assert.match(runner, /self\.driver\.answer\(self, request_id, behavior == "allow",\s*scope=/, "a note reaches no ACP or Codex agent");
  assert.match(gateway, /note = \(message or ""\)\.strip\(\)[\s\S]*?on_answer"\]\(allow, scope,/, "it does reach Mystical's own cards");
  assert.match(server, /behavior = "deny" if body\.get\("behavior"\) == "deny" else "allow"/);
  assert.match(server, /\.strip\(\)\[:4000\] if behavior == "deny"/);
  assert.match(server, /"noted": bool\(note or paths\) and job\.takes_notes/);
  assert.match(explain, /^TOTAL_S = 60\b/m);
  assert.deepEqual([...new Set([...explain.matchAll(/(?:state=|"state": )"(\w+)"/g)].map((m) => m[1]))].sort(), ["loading", "off", "ready", "unavailable"]);
  assert.match(source("bridge/gateway_tools.py"), /card_of_kind\(job, s, "secret", \{"name": name, "why": why\}/);
  const computer = source("bridge/computer.py");
  assert.match(computer, /^DENY = "Deny"$/m);
  assert.match(computer, /if ALLOW not in by\.get\("Computer", \[\]\):\s*return None/);
});
