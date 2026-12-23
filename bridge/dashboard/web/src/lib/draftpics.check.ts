// Run: node --experimental-strip-types --no-warnings src/lib/draftpics.check.ts
import { pageable } from "./draftpics.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`FAIL: ${what}: ${a}, not ${b}`);
  console.log(`ok - ${what}`);
};

eq(pageable(["a", "b", "c"], 1), { all: ["a", "b", "c"], at: 1 }, "the second one opens, the rest beside it");
eq(pageable(["a", null, "b"], 2), { all: ["a", "b"], at: 1 }, "a file chip before it doesn't shift which opens");
eq(pageable(["a", null, "b"], 1), null, "a file chip opens nothing");
eq(pageable(["a", "b", "a"], 2), { all: ["a", "b", "a"], at: 2 }, "the same picture twice opens the copy clicked");
eq(pageable([], 0), null, "nothing there");
