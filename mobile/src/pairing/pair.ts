/* Pairing this phone with a desktop: what was typed, the one attempt, and how it ended.

   It lives above the sheet, so an attempt goes on when the sheet closes and its end is there when
   it opens again. The address and the code are secrets of a kind (whoever has both first gets in,
   and a Cloudflare address holds this phone's private route), so they are in this one object only:
   never kept, logged, or put in a message, and wiped as soon as nobody needs them.

   One tap is one attempt. When the desktop's last reply is lost, nobody here knows whether this
   phone is on its list. That is `unknown`, not a failure, and only a person looking at the desktop
   can end it. */
import { networkOf, parseAddress, parseCode, type AddressError, type Desktop, type DialAddress, type Mystical, type PairedNode, type PairProblem, type Problem, type Transport } from "../../../shared/node/index.ts";
import { createStore, type Store } from "./store.ts";

/** "storage": the phone's own secure storage can't be opened, so nothing was sent. */
export type PairFailure = Exclude<PairProblem["kind"], "uncertain"> | "storage";
export type FieldError = AddressError | "is_code" | "is_address" | "code_empty" | "code_shape";

export type PairPhase =
  | { k: "form"; failed?: PairFailure }
  | { k: "busy" }
  | { k: "unknown" }
  /** `hello`: what the desktop then said this phone may do; null while it is asked. */
  | { k: "paired"; node: PairedNode; again: boolean; hello: Desktop | Problem | null };

export interface PairState {
  net: Transport;
  address: string;
  code: string;
  wrong: { address?: FieldError; code?: FieldError };
  phase: PairPhase;
}

export interface Pair extends Store<PairState> {
  setNet(net: Transport): void;
  setAddress(text: string): void;
  setCode(text: string): void;
  /** One attempt. Also "the code is still open there, try it again", which takes a tap as well. */
  submit(): Promise<void>;
  /** Back to an empty form: a new code, or another desktop. */
  restart(): void;
  /** The sheet is on screen, or it left. */
  opened(): void;
  closed(): void;
}

const EMPTY: PairState = { net: "lan", address: "", code: "", wrong: {}, phase: { k: "form" } };

/** Whether an address field holds, or is about to hold, a private route. */
export const isPrivate = (text: string): boolean => /https:|\/node\/|#/i.test(text);

/** What to say about an address, or the address. */
export function readAddress(text: string, net: Transport): { ok: true; address: DialAddress } | { ok: false; error: FieldError } {
  if (parseCode(text) && !/[.:]/.test(text)) return { ok: false, error: "is_code" };
  return parseAddress(text, net);
}
export function readCode(text: string): { ok: true; code: string } | { ok: false; error: FieldError } {
  if (!text.trim()) return { ok: false, error: "code_empty" };
  if (isPrivate(text) || networkOf(text.trim())) return { ok: false, error: "is_address" };
  const code = parseCode(text);
  return code ? { ok: true, code } : { ok: false, error: "code_shape" };
}

export function createPair(app: Mystical, onPaired: (node: PairedNode, again: boolean) => void): Pair {
  const store = createStore(EMPTY);
  let open = false;
  const set = (part: Partial<PairState>) => store.set({ ...store.get(), ...part });
  const busy = () => store.get().phase.k === "busy";
  const WIPED = { address: "", code: "", wrong: {} };

  async function submit() {
    const s = store.get();
    if (busy()) return;
    const at = readAddress(s.address, s.net), code = readCode(s.code);
    if (!at.ok || !code.ok) {
      return set({ phase: { k: "form" }, wrong: { ...(at.ok ? {} : { address: at.error }), ...(code.ok ? {} : { code: code.error }) } });
    }
    set({ phase: { k: "busy" }, wrong: {} });
    let had: PairedNode[];
    try { had = await app.machines(); } catch { return set({ phase: { k: "form", failed: "storage" }, ...(open ? {} : WIPED) }); }
    const got = await app.pair({ address: at.address, code: code.code });
    if (got.ok) {
      const node = got.value, again = had.some((n) => n.id === node.id);
      const end = { k: "paired", node, again, hello: null } as const;
      set({ ...WIPED, phase: end });
      onPaired(node, again);
      const hello = await app.desktop(node.id).connect();
      if (store.get().phase === end) set({ phase: { ...end, hello: hello.ok ? hello.value : hello.problem } });
      return;
    }
    const kind = got.problem.kind;
    if (kind === "uncertain") return set({ phase: { k: "unknown" }, ...(open ? {} : WIPED) });
    // A closed code is of no more use, and over Cloudflare a new one comes with a new address.
    const spent = kind !== "closed" ? {} : s.net === "cloudflare" ? WIPED : { code: "" };
    set({ phase: { k: "form", failed: kind }, ...(open ? spent : WIPED) });
  }

  return {
    get: store.get, subscribe: store.subscribe, submit,
    setNet(net) { if (!busy()) set({ net, wrong: {}, phase: { k: "form" } }); },
    setAddress(address) { if (!busy()) set({ address, wrong: { ...store.get().wrong, address: undefined } }); },
    setCode(code) { if (!busy()) set({ code, wrong: { ...store.get().wrong, code: undefined } }); },
    restart() { if (!busy()) store.set({ ...EMPTY, net: store.get().net }); },
    opened() { open = true; },
    closed() {
      open = false;
      const { phase, net } = store.get();
      if (phase.k === "busy") return;                         // `submit` wipes when it ends
      if (phase.k === "unknown") set(WIPED);                  // still not known the next time
      else store.set({ ...EMPTY, net });
    },
  };
}
