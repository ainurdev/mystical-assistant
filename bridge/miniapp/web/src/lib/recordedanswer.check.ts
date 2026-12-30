// Run: node bridge/miniapp/web/src/lib/recordedanswer.check.ts
import assert from "node:assert/strict";
import { recordedAnswer } from "./recordedanswer.ts";

const unnamed = { header: "", labels: ["Yes"] };
const named = { header: "Network", labels: ["Office"] };
// A question can come with no header, and nobody has answered it yet: the card crashed the page on that.
assert.equal(recordedAnswer(undefined, 0, undefined), undefined);
assert.equal(recordedAnswer([unnamed], 0, undefined), unnamed);
assert.equal(recordedAnswer([named], 0, undefined), undefined);
// With a header, its own place first (headers repeat), then wherever that header is.
const again = { header: "Network", labels: ["Home"] };
assert.equal(recordedAnswer([named, again], 1, "Network"), again);
assert.equal(recordedAnswer([named], 1, "Network"), named);
assert.equal(recordedAnswer([named], 0, "Colour"), undefined);

console.log("recordedanswer.check: ok");
