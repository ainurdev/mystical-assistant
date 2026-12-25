/* Each paired desktop's connection: what it last said about this phone, its one saved address, and
   the two things a person can do here: give it another address, and forget the desktop.

   Three things that look alike stay apart:
    - this phone's address for a desktop, which is changed here (`move`);
    - the networks the desktop lets this phone in over, which are changed at the desktop only;
    - this phone's place on the desktop's list, which `forget` leaves as it is.

   Nothing here tries another address by itself. A new one is saved by the native side, and only
   once the same desktop answered there and let this phone in; on any other end the old one stays,
   and it is read back rather than assumed. A desktop that doesn't answer erases nothing. */
import { DEFAULT_PORT, parseAddress, parseTunnelHost, type Desktop, type DialAddress, type Mystical, type PairedNode, type PairProblem, type Problem, type Transport } from "../../../shared/node/index.ts";
import { readAddress, type FieldError } from "./pair.ts";
import { createStore, type Store } from "./store.ts";

export interface Edit {
  net: Transport;
  text: string;
  wrong?: FieldError;
  busy: boolean;
  /** Why the new address wasn't saved. */
  failed?: PairProblem["kind"];
}

export interface Connection {
  /** What this phone has saved. Undefined until read; null when it holds no pairing for it. */
  node?: PairedNode | null;
  /** The desktop's last answer. Old news unless `link` is "ok". */
  said?: Desktop;
  link: "unasked" | "asking" | "ok" | Problem;
  edit?: Edit;
  /** A new address was just saved. */
  moved?: boolean;
  forget?: "sure" | "busy" | "failed";
}

export interface Connections extends Store<Readonly<Record<string, Connection>>> {
  at(id: string): Connection;
  check(id: string): Promise<void>;
  edit(id: string, net?: Transport): void;
  type(id: string, text: string): void;
  cancel(id: string): void;
  move(id: string): Promise<void>;
  askForget(id: string, on: boolean): void;
  forget(id: string): Promise<void>;
  /** The sheet is on screen, or it left: then a typed address goes. */
  opened(id: string): void;
  closed(id: string): void;
  /** Paired again: whatever was known of it is of the old pairing. */
  drop(id?: string): void;
}

const NEW: Connection = { link: "unasked" };

/** The address the desktop named for a network, as a suggestion to look at. */
export function suggested(c: Connection, net: Transport): string {
  const now = c.node?.endpoint, host = net === "cloudflare" ? undefined : c.said?.info.addresses?.[net];
  if (!host || now?.transport === net) return "";
  const port = now && now.transport !== "cloudflare" ? now.port : DEFAULT_PORT;
  return port === DEFAULT_PORT ? host : host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

/** Within the same tunnel its hostname is enough; native keeps the route it has. */
function read(text: string, net: Transport, now: Transport | undefined): { ok: true; address: DialAddress } | { ok: false; error: FieldError } {
  if (!text.trim()) return { ok: false, error: "empty" };
  if (net === "cloudflare" && now === "cloudflare" && !/\/node\/|#/.test(text)) return parseTunnelHost(text);
  return net === "cloudflare" ? parseAddress(text, net) : readAddress(text, net);
}

export function createConnections(app: Mystical, on: { changed: (id: string) => void; forgotten: (id: string) => void }): Connections {
  const store = createStore<Readonly<Record<string, Connection>>>({});
  const open = new Set<string>(), asked = new Map<string, number>();
  const at = (id: string) => store.get()[id] ?? NEW;
  const set = (id: string, part: Partial<Connection>) => store.set({ ...store.get(), [id]: { ...at(id), ...part } });
  const setEdit = (id: string, part: Partial<Edit>) => { const e = at(id).edit; if (e) set(id, { edit: { ...e, ...part } }); };
  /** The phone's own list decides what is saved. When it can't be read, the last one stands. */
  const saved = async (id: string) => {
    try { return (await app.machines()).find((n) => n.id === id) ?? null; } catch { return at(id).node; }
  };
  /** Answers to an older question, or about an older address, are dropped. */
  const next = (id: string) => { const n = (asked.get(id) ?? 0) + 1; asked.set(id, n); return () => asked.get(id) === n; };
  const drop = (id?: string) => {
    if (id === undefined) { for (const k of Object.keys(store.get())) next(k); return store.set({}); }
    next(id);
    const { [id]: _, ...rest } = store.get();
    store.set(rest);
  };

  async function check(id: string) {
    const mine = next(id);
    set(id, { link: "asking" });
    const node = await saved(id);
    if (!mine()) return;
    set(id, { node });
    if (node === null) return set(id, { link: { kind: "not_paired", message: "" } });
    const got = await app.desktop(id).connect();
    if (mine()) set(id, got.ok ? { link: "ok", said: got.value } : { link: got.problem });
  }

  async function move(id: string) {
    const { edit, node, forget } = at(id);
    if (!edit || edit.busy || forget === "busy") return;
    const to = read(edit.text, edit.net, node?.endpoint.transport);
    if (!to.ok) return setEdit(id, { wrong: to.error, failed: undefined });
    setEdit(id, { busy: true, wrong: undefined, failed: undefined });
    const got = await app.move({ nodeId: id, address: to.address });
    if (got.ok) {
      set(id, { node: got.value, edit: undefined, moved: true });
      on.changed(id);
      return check(id);
    }
    const now = await saved(id);
    if (!at(id).edit) return;                                 // paired again meanwhile
    set(id, { node: now });
    if (open.has(id)) setEdit(id, { busy: false, failed: got.problem.kind });
    else set(id, { edit: undefined });
  }

  async function forget(id: string) {
    if (at(id).forget === "busy" || at(id).edit?.busy) return;
    set(id, { forget: "busy" });
    try { await app.forget(id); } catch { return set(id, { forget: "failed" }); }
    drop(id);
    on.forgotten(id);
  }

  return {
    get: store.get, subscribe: store.subscribe, at, check, move, forget, drop,
    edit(id, net) {
      const c = at(id), to = net ?? c.edit?.net ?? c.node?.endpoint.transport ?? "lan";
      if (c.edit?.busy || (c.edit && c.edit.net === to)) return;
      set(id, { moved: false, forget: undefined, edit: { net: to, text: suggested(c, to), busy: false } });
    },
    type(id, text) { if (!at(id).edit?.busy) setEdit(id, { text, wrong: undefined }); },
    cancel(id) { if (!at(id).edit?.busy) set(id, { edit: undefined }); },
    askForget(id, yes) { if (at(id).forget !== "busy") set(id, { forget: yes ? "sure" : undefined }); },
    opened(id) { open.add(id); void check(id); },
    closed(id) {
      open.delete(id);
      const c = store.get()[id];
      if (c) set(id, { moved: false, edit: c.edit?.busy ? c.edit : undefined, forget: c.forget === "busy" ? "busy" : undefined });
    },
  };
}

