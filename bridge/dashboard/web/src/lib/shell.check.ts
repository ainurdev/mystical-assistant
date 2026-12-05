// Run: node --experimental-strip-types src/lib/shell.check.ts  (from web/)
//
// Dragging a side column: under its floor it folds, over its share of the window it stops.
import { SIDES, sideWidth } from "./shell.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

eq(sideWidth("left", 300.4, 1500), { fold: false, w: 300 }, "between the floor and the ceiling: where you let go, whole");
eq(sideWidth("left", SIDES.left.min - 1, 1500), { fold: true, w: SIDES.left.min }, "under the floor the sessions column folds");
eq(sideWidth("left", 900, 1500), { fold: false, w: 450 }, "the sessions column stops at 30% of the window");
eq(sideWidth("right", 900, 1500), { fold: false, w: 600 }, "the panel stops at 40%");
eq(sideWidth("right", 100, 1500), { fold: true, w: SIDES.right.min }, "and shuts under its floor");
eq(sideWidth("right", 240, 400), { fold: false, w: 230 }, "a window too narrow for both keeps the floor");
