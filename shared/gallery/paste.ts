/**
 * A picture pasted while a desktop's Send images says "in the text": saved in that chat's project at
 * once, and its address goes into the message. The other mode, attached, is #69's tray and needs
 * nothing of this.
 *
 * Read off dashboard/web Composer.tsx embedFile at 89bc66d1, and held to what the real handlers
 * answered (contract/gallery/answers.json):
 *  - who asks names the chat before the first wait, and the answer says it again. Whichever chat is
 *    open by then, the address belongs to that one: in another project it means nothing;
 *  - the mode is asked, never guessed, by GET chat-images: it answers `mode` and `shown` and nothing
 *    else, and only `mode` is read. Not by `state` or a System route, which carry far more. Below admin a phone may not read it, and the upload doesn't
 *    tell either: the desktop takes one in both modes;
 *  - nothing turns into an attachment here. A failure says what happened, and a person picks;
 *  - nothing is sent twice by itself. It goes under a name made of its own bytes, and the desktop
 *    answers the same bytes under the same name with the same file, so Try again after a lost reply
 *    makes no second copy.
 * One at a time in each chat, so several land in the order they were pasted.
 */
import { FILE_MAX_BYTES, linkCode, type LinkResponse, type NodeLink } from "../node/index.ts";
import { textPictures, type LocalPicture } from "./events.ts";
import { bytesOf, headOf } from "./head.ts";
import type { Place } from "./store.ts";

export type PasteWhy =
  | "kind"          // not one of the four kinds the app can also show
  | "too_big" | "gone"
  | "level"         // not a chat this phone may write to, or no chat yet
  | "experimental"
  | "refused" | "removed"
  | "declined"      // the desktop didn't save it, or didn't say
  | "offline"       // nothing left this phone
  | "unsure"        // it may be saved there; trying again is safe
  | "forgotten"     // this pairing ended meanwhile
  | "wrong_machine" | "not_paired" | "address";
export type Pasted = { at: Place } & (
  /** `markdown` goes at the caret of `at`'s own draft; `address` is what it holds. */
  | { ok: true; address: string; markdown: string }
  | { ok: false; why: PasteWhy });
/** `mode` null: the desktop didn't say, and why. Neither way is taken then: ask with `sayMode`. */
export type SendMode = { mode: "attachment" | "inline" } | { mode: null; why: PasteWhy };

export interface Pastes {
  mode(nodeId: string): Promise<SendMode>;
  /** Never rejects. */
  inline(at: Place, p: LocalPicture): Promise<Pasted>;
  /** The copy still on this phone, for `withLocal`: below admin the desktop never gives one back. */
  find(at: Place, address: string): LocalPicture | null;
  /** With every pairing and unpairing, as Pictures.forget. */
  forget(nodeId: string | null): void;
}

const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" } as const;
/** Characters of base64 kept, over all chats: the newest. */
const KEEP = 24 * 1024 * 1024;

export function createPastes({ link }: { link: Pick<NodeLink, "request"> }): Pastes {
  const lines = new Map<string, Promise<unknown>>(), kept = new Map<string, { nodeId: string; name: string; mime: string; base64: string }>();
  const ages = new Map<string, number>();
  let all = 0;
  const ageOf = (nodeId: string) => `${all} ${ages.get(nodeId) ?? 0}`;
  const keyOf = (at: Place, address: string) => `${at.nodeId}\n${at.chatId}\n${address}`;

  async function send(at: Place, p: LocalPicture, base64: string | null, age: string): Promise<Pasted> {
    const no = (why: PasteWhy): Pasted => ({ at, ok: false, why });
    if (age !== ageOf(at.nodeId)) return no("forgotten");
    if (!base64) return no("gone");
    if (bytesOf(base64) > FILE_MAX_BYTES) return no("too_big");
    const head = headOf(base64);
    if (!head) return no("kind");
    let got: LinkResponse;
    try {
      got = await link.request({ nodeId: at.nodeId, method: "POST", path: "/node/api/chat-images/upload",
        body: { session_id: at.chatId, name: `phone-${markOf(base64)}.${EXT[head.mime]}`, data: `data:${head.mime};base64,${base64}` } });
    } catch (e) {
      return no(age === ageOf(at.nodeId) ? failed(e, true) : "forgotten");
    }
    if (age !== ageOf(at.nodeId)) return no("forgotten");
    if (got.status !== 200) return no(refused(got));
    const markdown = (got.body as { markdown?: unknown } | null)?.markdown, own = typeof markdown === "string" ? textPictures(markdown, "", "") : [];
    const source = own[0]?.source;
    // Saved, but where, nobody can read.
    if (typeof markdown !== "string" || own.length !== 1 || source?.from !== "text") return no("unsure");
    const key = keyOf(at, source.address);
    kept.delete(key);
    kept.set(key, { nodeId: at.nodeId, name: p.name, mime: head.mime, base64 });
    let sum = 0;
    for (const k of kept.values()) sum += k.base64.length;
    for (const [old, k] of kept) { if (sum <= KEEP) break; sum -= k.base64.length; kept.delete(old); }
    return { at, ok: true, address: source.address, markdown };
  }

  return {
    async mode(nodeId) {
      try {
        const got = await link.request({ nodeId, method: "GET", path: "/node/api/chat-images" });
        const mode = got.status === 200 ? (got.body as { mode?: unknown } | null)?.mode : null;
        return mode === "inline" || mode === "attachment" ? { mode } : { mode: null, why: got.status === 200 || got.status > 500 ? "declined" : refused(got) };
      } catch (e) {
        return { mode: null, why: failed(e, false) };
      }
    },
    inline(at, p) {
      // Read now: a tray or a clipboard may have let go of it by its turn.
      const place = { ...at }, key = keyOf(place, ""), age = ageOf(place.nodeId), base64 = p.read();
      const done = (lines.get(key) ?? Promise.resolve()).then(() => send(place, p, base64, age));
      lines.set(key, done);
      void done.then(() => { if (lines.get(key) === done) lines.delete(key); });
      return done;
    },
    find(at, address) {
      const key = keyOf(at, address), k = kept.get(key);
      return k ? { id: key, name: k.name, mime: k.mime, read: () => kept.get(key)?.base64 ?? null } : null;
    },
    forget(nodeId) {
      if (nodeId === null) all++; else ages.set(nodeId, (ages.get(nodeId) ?? 0) + 1);
      for (const [key, k] of kept) if (nodeId === null || k.nodeId === nodeId) kept.delete(key);
      // What waits behind a lost request in the old pairing mustn't hold up the new one.
      for (const key of [...lines.keys()]) if (nodeId === null || key.startsWith(`${nodeId}\n`)) lines.delete(key);
    },
  };
}

function refused({ status, body }: LinkResponse): PasteWhy {
  if (status === 401) return (body as { why?: unknown } | null)?.why === "unpaired" ? "removed" : "refused";
  if (status === 403) return "level";
  if (status === 409) return "experimental";
  // Its own 500 means the disk refused; 502 and 504 are the node port's, which may have passed it on.
  return status > 500 ? "unsure" : "declined";
}
function failed(e: unknown, write: boolean): PasteWhy {
  const code = linkCode(e);
  if (code === "wrong_machine" || code === "not_paired" || code === "address") return code;
  return code === "not_sent" || !write ? "offline" : "unsure";
}

/** Two 32-bit sums over the base64: the same bytes, the same name. Other bytes under it get a name of their own there. */
function markOf(s: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

/** For a mode that isn't known: what to say above "Attach it" and "Leave it out". Attaching works in both modes. */
export function sayMode(why: PasteWhy, desktop: string): string {
  switch (why) {
    case "level": return `${desktop} doesn't tell this phone whether it sends pictures attached or in the text. You can attach this one.`;
    case "offline": case "declined": return `${desktop} didn't say whether it sends pictures attached or in the text. You can attach this one.`;
    default: return sayPaste(why, desktop).text;
  }
}

/** `again`: the same button is safe. `attach`: attaching it instead is worth offering, never done unasked. */
export function sayPaste(why: PasteWhy, desktop: string): { text: string; again: boolean; attach: boolean } {
  const say = (text: string, again = false, attach = false) => ({ text, again, attach });
  switch (why) {
    case "kind": return say("Only PNG, JPEG, GIF and WebP pictures go into the text. This one can be attached.", false, true);
    case "too_big": return say("This picture is over 10 MB, so it can't be sent.");
    case "gone": return say("This picture isn't on this phone any more.");
    case "level": return say(`This phone's access on ${desktop} doesn't let it put a picture into the text of this chat.`, false, true);
    case "experimental": return say(`Pictures in the text are one of ${desktop}'s Experimental features, and they are off there.`, false, true);
    case "refused": return say(`${desktop} didn't let this phone in. Its connection page says why.`, true);
    case "removed": return say(`${desktop} removed this phone. Pair it again to go on.`);
    case "declined": return say(`${desktop} didn't save this picture.`, true, true);
    case "offline": return say(`Can't reach ${desktop}, so the picture wasn't sent.`, true);
    case "unsure": return say(`No answer came back. ${desktop} may have saved the picture; trying again makes no second copy.`, true);
    case "forgotten": return say(`The pairing with ${desktop} ended before the picture was in the text.`);
    case "wrong_machine": return say(`Another machine answers at ${desktop}'s address. The picture wasn't sent.`);
    case "not_paired": return say(`This phone isn't paired with ${desktop} any more.`);
    case "address": return say(`${desktop}'s saved address needs a look, under its connection.`);
  }
}
