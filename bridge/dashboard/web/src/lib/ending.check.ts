// Run: node --experimental-strip-types src/lib/ending.check.ts  (from web/)
//
// How a turn ended, for the lookout scene: the same rule as store.ending.
import { turnEnding } from "./ending.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const t = (status: string, types: string[] = [], code?: string) =>
  ({ status, events: types.map((type) => ({ type })), outcome: code ? { code, label: "", detail: "" } : null });

ok(turnEnding(t("running", ["stopped"])) === null, "a running turn has no ending yet");
ok(turnEnding(t("done")) === null, "an answered turn has no ending to mark");
ok(turnEnding(t("done", ["text", "stopped"])) === "interrupted", "a stop is interrupted");
ok(turnEnding(t("error", [], "crashed")) === "failed", "a crash is failed");
ok(turnEnding(t("error")) === "failed", "an error with no outcome is failed");
ok(turnEnding(t("error", [], "restarted")) === "interrupted", "the bridge going down is a stop, not a failure");
ok(turnEnding(t("error", [], "delivered")) === null, "an answer that arrived is no failure");
ok(turnEnding(t("error", [], "limit")) === null && turnEnding(t("error", [], "credits")) === null, "limit and credits have their own cards");
