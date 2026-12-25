/**
 * The one way past `withholdReceived` (shared/node/received.ts), and only for the team shares' own reads.
 *
 * That lock answers a teammate's chat with an empty page, so none of their words can reach the chats, search or
 * Git. A person may still ask for the copy a share brought. This link lets exactly those requests go: the list, the
 * page of one copy, and what came before it. shared/teamShares shows a page only when it names that very share.
 * What sharing one of your own chats would include goes by the guarded link, which refuses a teammate's.
 * Nothing else leaves by it, and no write at all.
 */
import type { NodeLink } from "../../../shared/node/index.ts";

const LIST = /^\/node\/api\/rivendell\/team$/, THEIRS = /^\/node\/api\/(?:rivendell\/team\/earlier\?id=[\w-]{1,100}|sessions\/[\w-]{1,64}\?tail=\d{1,2}(?:&before=\d+)?)$/, OWN = /^\/node\/api\/rivendell\/team\/preview\?session=[\w-]{1,64}$/;

/** `quiet`: quietLink(…), before anything withholds. `guarded`: the link everything else has. */
export function sharesLink(quiet: NodeLink, guarded: NodeLink): NodeLink {
  return {
    request(r) {
      const to = r.method !== "GET" ? null : LIST.test(r.path) || THEIRS.test(r.path) ? quiet : OWN.test(r.path) ? guarded : null;
      return to ? to.request(r) : Promise.reject(Object.assign(new Error("the team shares don't ask that"), { code: "not_sent" }));
    },
  };
}
