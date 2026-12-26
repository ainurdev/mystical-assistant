/* The support summary: what the self-check found, as text a person may share with whoever helps them.

   Every word in it is written here. What the app knows only picks between them, and a value that
   isn't on its list, whatever it is, reads "not known". So nothing a desktop, a person or an error
   wrote can get in. Desktops are numbered in the page's order. Left out on purpose: names, addresses,
   ids, times (only "now" or "earlier"), and a desktop's version, which is that desktop's own text.
   The one value that is copied is this app's version, and only as three short numbers.

   What is reviewed is the text itself, and that same string is what `confirm` hands over. It is made
   again right then: if it reads differently, or is about other desktops, nothing is shared. */
import type { Level, Transport } from "../../../shared/node/index.ts";
import type { Words } from "../pairing/words.ts";
import { createStore, type Store } from "../pairing/store.ts";
import type { Evidence, Service } from "./book.ts";
import { desktopReport, lanNow, type Code, type Here, type Paired, type PhoneNet, type Vault } from "./report.ts";

const UNKNOWN = "not known", UNUSABLE = "gave an answer this app can't use";
const STATUS: Record<Code, string> = {
  works: "works", answers: "answers, its chats weren't checked", down: "answers, but the part with its chats doesn't", silent: "answers, but its list of projects didn't arrive", fault: "answers its list of projects with an error",
  app_old: "needs a newer version of this app", answered_before: "answered earlier, not known now", failed_before: "failed earlier, not known now", offline: "not known, this phone is offline", unchecked: "not checked since the app started",
  unpaired: "removed this phone", not_paired: "this phone has no pairing for it", unreachable: "can't be reached", wrong_machine: "another machine answers at its address", address: "its address needs a look",
  network: "doesn't let this phone in over this connection", clock: "the two clocks are too far apart", signature: "didn't accept this phone's signature",
  uncertain: UNUSABLE, access: UNUSABLE, not_found: UNUSABLE, conflict: UNUSABLE, invalid: UNUSABLE, desktop: UNUSABLE,
};
const NETWORK: Record<NonNullable<PhoneNet>, string> = { off: "none", wifi: "Wi-Fi", mobile: "mobile data", other: "connected" };
const SYSTEM: Record<Here["system"], string> = { ios: "iPhone", android: "Android" };
const VAULT: Record<Vault, string> = { ok: "can be opened", broken: "can't be opened", erasing: "being erased", failed: "couldn't be erased" };
const OVER: Record<Transport, string> = { lan: "local network", tailscale: "Tailscale", cloudflare: "Cloudflare Tunnel" };
const CHATS: Record<Service, string> = { runs: "running", down: "not answering", silent: "no whole answer", fault: "an error" };
const ACCESS: Record<Level, string> = { run: "its own chats", work: "all chats, files, Git and terminals", admin: "everything" };
/** Types don't hold for what came over a wire, so the list itself decides. */
const pick = (list: Readonly<Record<string, string>>, key: unknown): string => (typeof key === "string" && Object.hasOwn(list, key) ? list[key]! : UNKNOWN);

export interface Summary {
  readonly text: string;
  /** Which desktops it is about. Compared, and never shared. */
  readonly of: string;
}
export interface Known extends Here {
  version: string | null; vault: Vault;
  /** Null: the pairings weren't read yet. */
  paired: number | null;
  machines: readonly Paired[];
  all: Readonly<Record<string, Evidence>>;
}
export function supportSummary(k: Known): Summary {
  const lines = [
    "Mystical app, support summary",
    `App version: ${typeof k.version === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(k.version) ? k.version : UNKNOWN}`,
    `Phone: ${pick(SYSTEM, k.system)}`,
    `Network: ${pick(NETWORK, k.net)}`,
    `Saved pairings: ${pick(VAULT, k.vault)}`,
    `Local network permission: ${lanNow(k.machines, k.all, k) ? "works" : UNKNOWN}`,
    `Paired desktops: ${k.vault === "ok" && Number.isSafeInteger(k.paired) ? k.paired : UNKNOWN}`,
    ...k.machines.flatMap((m, i) => {
      const e = k.all[m.id], said = e?.said?.value, one = said?.perDevice;
      return ([
        ["status", pick(STATUS, desktopReport(m, e, k).code)],
        ["connects over", pick(OVER, m.via)],
        ["chats, last known", pick(CHATS, e?.service?.value)],
        ["access, last known", pick(ACCESS, said?.level)],
        ["connection setting, last known", one === true ? "one for each device" : one === false ? "one for all devices, an older Mystical" : UNKNOWN],
      ] as const).map(([name, value]) => `Desktop ${i + 1}, ${name}: ${value}`);
    }),
  ];
  return { text: lines.join("\n"), of: JSON.stringify(k.machines.map((m) => m.id)) };
}

export type Told = "changed" | "left" | "opened" | "failed";
/** The phone's answer isn't used for more than this: opening or closing the choices says nothing of what was sent. */
export const TOLD: Record<Told, { tone: "ok" | "warn"; words: Words }> = {
  changed: { tone: "warn", words: { title: "The summary changed", body: "What it says is different now, so it was closed. Nothing was shared. Look at the new one first." } },
  left: { tone: "warn", words: { title: "The summary was closed", body: "You left the app. Nothing was shared." } },
  opened: { tone: "ok", words: { title: "Your phone took the text for its share choices", body: "This app can't tell whether it was sent, or to whom." } },
  failed: { tone: "warn", words: { title: "Your phone's share choices didn't work", body: "This app can't tell more. You can look at the summary and try again." } },
};

export interface SupportShare extends Store<{ review: Summary | null; told: Told | null }> {
  open(now: Summary): void;
  /** What the summary would be by now. Closes a review it no longer fits. */
  update(now: Summary): void;
  /** Cancel, Back, and when the page goes. */
  close(): void;
  /** The app is no longer in front. */
  left(): void;
  /** A person pressed Share under the review. False: nothing was handed over. */
  confirm(now: Summary): boolean;
}
/** A double tap on what opens the review may land on its Share button. */
export const SETTLE_MS = 500;
/** `send` opens the phone's share choices. It gets the reviewed text, once for each `confirm` that holds. */
export function createSupportShare(send: (text: string) => unknown, clock: () => number = Date.now): SupportShare {
  const store = createStore<{ review: Summary | null; told: Told | null }>({ review: null, told: null });
  let turn = 0, since = 0;
  const set = (review: Summary | null, told: Told | null = null) => { turn++; store.set({ review, told }); };
  function holds(now: Summary): Summary | null {
    const { review } = store.get();
    if (!review || (review.text === now.text && review.of === now.of)) return review;
    set(null, "changed");
    return null;
  }
  return {
    get: store.get, subscribe: store.subscribe,
    open(now) { since = clock(); set(now); },
    update(now) { holds(now); },
    close() { set(null); },
    left() { if (store.get().review) set(null, "left"); },
    confirm(now) {
      const waited = clock() - since, review = holds(now);
      if (!review || (waited >= 0 && waited < SETTLE_MS)) return false;
      set(null);
      const mine = turn, tell = (told: Told) => { if (turn === mine) set(null, told); };
      new Promise((ok) => { ok(send(review.text)); }).then(() => tell("opened"), () => tell("failed"));
      return true;
    },
  };
}
