// Run: node src/lib/queuerow.check.ts. Same file in both apps.
import { inRunOrder, may, noticeLine, noticeText, type QueueRow } from "./queuerow.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAIL: ${what}: ${JSON.stringify(got)}`);
};
const news: QueueRow = { id: "n", automatic: true, can: [], label: "#14 “Fix the login” stopped",
  text: "[mystical] A task of yours moved:\n\n#14 “Fix the login” [stopped]" };
const typed: QueueRow = { id: "t", automatic: false, can: ["steer", "move", "remove", "rewrite"], text: "[mystical] is a prefix I typed" };

for (const op of ["steer", "move", "remove", "rewrite", "bump", "reorder", "cancel", "retry"] as const)
  eq(may(news, op), false, `an automatic row offers no ${op}`);
eq(may({ ...news, can: ["remove"] }, "remove"), false, "whatever else it is told");
eq([may(typed, "rewrite"), may(typed, "retry")], [true, false], "your row offers what the server takes, whatever its words");
eq(may({ id: "o", text: "hi" }, "steer"), true, "an older bridge sends no list: an ordinary row");
eq(may({ id: "o", text: "hi" }, "rewrite"), false, "but it can't be trusted with an edit");
eq(may({ ...typed, can: ["remove"] }, "rewrite"), false, "nor can a row that doesn't offer it");

eq(noticeLine(news), "#14 “Fix the login” stopped", "the label is the line");
eq(noticeText(news), "A task of yours moved:\n\n#14 “Fix the login” [stopped]", "all of it, without the tag");
eq(noticeLine({ ...news, label: null }), "A task of yours moved:", "no label: its first line");

const q = (id: string, automatic: boolean, status = "queued") => ({ id, automatic, status });
eq(inRunOrder([q("a", true), q("b", false), q("c", true), q("d", false)]).map((x) => x.id).join(""), "bdac", "yours run first, each kind in its own order");
eq(inRunOrder([q("a", true, "running"), q("b", false)]).map((x) => x.id).join(""), "ab", "one that runs or ran keeps its place");
