// The live row's floor (lib/liverow.ts): one card draws, the newest, and the one before returns when it goes.
import { Claims } from "./liverow.ts";

const ok = (c: boolean, m: string) => { if (!c) throw new Error(m); };

const c = new Claims();
const a = {}, b = {}, d = {};
const heard: boolean[][] = [];
const watch = (...keys: object[]) => c.subscribe(() => heard.push(keys.map((k) => c.owns(k))));

ok(!c.owns(a), "nobody holds the floor before a card mounts");

// three leftovers and the live card: the live one mounted last, so only it draws
c.add(a); c.add(b); c.add(d);
ok(!c.owns(a) && !c.owns(b) && c.owns(d), "the newest card is the only one that draws");

// the live card is replaced by its successor (a new step): one card at every moment
const e = {};
c.drop(d); c.add(e);
ok(c.owns(e) && !c.owns(d), "a replacement takes over from the card it follows");

// a card that goes while it holds the floor hands it to the one mounted before it
c.drop(e);
ok(c.owns(b) && !c.owns(a), "the floor goes back to the previous card, not to the oldest");

// dropping what isn't there, or twice, is harmless
c.drop(e); c.drop({});
ok(c.owns(b), "an unknown or repeated drop changes nothing");

// every add and drop is heard, until the listener leaves
const off = watch(a, b);
c.drop(b);
ok(heard.length === 1 && heard[0][0] === true && heard[0][1] === false, "a drop is heard, with the floor already handed over");
off();
c.drop(a);
ok(heard.length === 1, "a listener that left hears nothing more");
ok(![a, b, d, e].some((k) => c.owns(k)), "with every card gone nobody holds the floor");

console.log("liverow ok");
