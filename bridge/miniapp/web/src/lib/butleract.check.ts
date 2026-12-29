import { deepStrictEqual as eq, ok } from "node:assert";
import { botLine, botMore, botWords } from "./butleract.ts";
import { segmentsOf } from "./segments.ts";
import { hideQuiet } from "./butler.ts";

const words = (action: string, more = {}) => { const w = botWords({ action, ...more }); return [w.verb, w.why]; };
eq(words("started"), ["Started", "New session"]);
eq(words("started", { after: 4 }), ["Started", "#4 is done"]);
eq(words("started", { retry: true }), ["Started again", "New session"]);
eq(words("queued", { after: 4 }), ["Queued", "Waits for #4"]);
eq(words("queued"), ["Queued", "Waits for a free place"]);
eq(words("resumed", { was: "done" }), ["Resumed", "It had finished"]);
eq(words("resumed"), ["Resumed", "Its turn was over"]);
eq(words("answered", { by: "you" }), ["Answered", "With your answer"]);
eq(words("failed", { what: "start" })[0], "Couldn't start");
eq(words("unsure"), ["May not have arrived", "Its machine didn't answer"]);
eq(words("something newer")[0], "Updated");
// Words that haven't reached the agent never read as sent, and are drawn as waiting.
for (const action of ["queued", "added", "held"]) {
  eq(botWords({ action }).tone, "wait");
  ok(!/sent|messaged|delivered|started\b/i.test(botWords({ action }).verb), action);
}

eq(botLine({ said: "\n\n  First.\nSecond." }), "First.");
eq(botLine({ said: "" }), "");
eq(botLine({ qa: [{ q: "Which date?", a: "Closed on\nIn local time." }] }), "Closed on");
eq([botMore({ said: "One line.\n" }), botMore({ said: "a\nb" }), botMore({ qa: [{ q: "q", a: "a" }] })], [false, true, true]);

// A card is a row of its own (RunStream MULTI_ROW puts it in the flow), never inside the folded steps.
const card = { type: "butler_activity" };
eq(segmentsOf([{ type: "tool" }, card, card, { type: "tool" }], 0, (i) => i === 1 || i === 2).map((s) => s.kind), ["steps", "prose", "prose", "steps"]);

// A check-in that ends quietly keeps its turn for the card, and the marker still doesn't draw.
const [t] = hideQuiet<{ sent_by: string; status: string; quiet?: boolean; events: { type: string; text?: string; result?: string }[] }>([{ sent_by: "mystical:butler-follow", status: "done", events: [card, { type: "text", text: "[butler:quiet]" }, { type: "result", result: "[butler:quiet]" }] }]);
eq([t.quiet, t.events.map((e) => e.type)], [false, ["butler_activity", "quiet", "quiet"]]);
