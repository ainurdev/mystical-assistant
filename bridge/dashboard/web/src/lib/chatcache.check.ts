// Run: node --experimental-strip-types --no-warnings src/lib/chatcache.check.ts
import { cachedChat, keepChat, type CachedChat } from "./chatcache.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const older = { has: true, seq: 4, from: "t2", loading: true };
const chat = (cursor: number): CachedChat => ({ turns: [], cursor, older });

keepChat("unread", chat(0));
ok(cachedChat("unread") === undefined, "nothing read yet is not kept: a cursor of 0 reads the tail");

keepChat("a", chat(9));
ok(cachedChat("a")?.cursor === 9, "a chat comes back from where it was read to");
ok(cachedChat("a")?.older.loading === false, "never handed over mid-page: a page in flight belongs to the reader that asked");
ok(cachedChat("a")?.older.seq === 4, "the tail cut comes with it");

for (let i = 0; i < 20; i++) keepChat(`c${i}`, chat(i + 1));
ok(cachedChat("a") === undefined, "the oldest go first past the cap");
ok(cachedChat("c19") !== undefined, "the newest stay");

