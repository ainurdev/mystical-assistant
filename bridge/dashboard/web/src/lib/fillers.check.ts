// Run: node --experimental-strip-types src/lib/fillers.check.ts  (from web/)
//
// The page's copy of the filler rules against the cases it shares with bridge/fillers.py.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { follows, leaveOut } from "./fillers.ts";

const { cases, follows: edits } = JSON.parse(readFileSync(new URL("./fillers.cases.json", import.meta.url), "utf8")) as { cases: [string, string | null, string, string][]; follows: [string, string, boolean][] };

test("every shared case, and once is enough", () => {
  assert.ok(cases.length > 40);
  for (const [chosen, heard, said, left] of cases) {
    assert.equal(leaveOut(said, chosen, heard), left, said);
    assert.equal(leaveOut(left, chosen, heard), left, left);
  }
});
test("while it is still being said, a sound isn't on show and the words before it stay put", () => {
  const said = "Please implement for, uh, Telegram";
  const seen = said.split(" ").map((_, i, w) => leaveOut(w.slice(0, i + 1).join(" "), "en"));
  assert.deepEqual(seen, ["Please", "Please implement", "Please implement for,", "Please implement for", "Please implement for Telegram"]);
});
test("an edit is told from another text", () => {
  for (const [said, edited, ok] of edits) assert.equal(follows(said, edited), ok, edited);
});
