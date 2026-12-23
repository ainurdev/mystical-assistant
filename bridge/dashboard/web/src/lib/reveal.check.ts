// reveal.ts: one find at a time, and what replaces it.
import { clearFind, getFind, onFind, requestReveal, setFind } from "./reveal.ts";

let told = 0;
const off = onFind(() => { told++; });
const hit = { session: "s", turn: "t", seq: 4, q: "word" };
const a = setFind(hit);
console.assert(getFind() === a && told === 1, "set, and said so");
const b = setFind(hit);
console.assert(b !== a && b.n > a.n && getFind() === b, "the same hit again is a new find");
requestReveal("t", 9);
console.assert(getFind() === b, "asking for a pin leaves it to the jump (App jumpTo) to clear");
clearFind();
console.assert(getFind() === null, "cleared");
const n = told;
clearFind();
console.assert(told === n, "nothing to clear says nothing");
off();
