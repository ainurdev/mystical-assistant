/**
 * The docs of one chat's project as this phone knows them, and the few changes it can make.
 *
 * In memory only, and nothing is logged. All of a desktop goes at once when it says this phone may not
 * read it, when another machine answers or when the pairing ends; an answer still on its way then is
 * dropped. Silence erases nothing: what is there stays, marked as the last read.
 *
 * Nothing here asks a desktop for anything by itself. The desktop's own listing may overwrite or show files
 * when somebody else made the project, so each visit takes two acts of a person: `find` asks which folder on which
 * machine the docs come from, and asks no docs route; `agree` says yes to that very place. The visit ends
 * when they say no, when the panel closes, when the app is left, when the access or the place changes and
 * when the pairing ends. From then on not one request leaves, also not the rest of a look that had begun.
 * `outcome` alone outlives a visit: a change nobody knows about.
 *
 * A change has a review and one confirm. The confirm reads the source, the list, the document and the
 * comments again; anything different sends nothing. Then one request goes out. A lost reply is looked up
 * once and never repeated: until it is found, or a person lets it go, the same change can't be made again.
 *
 * Asking an agent for pages sends nothing at all: the reviewed words are handed to the app's composer.
 */
import { ASKS_NOTHING, type DesktopClient, type Level, type NodeLink } from "../node/index.ts";
import { outdated, promptFor, unwritten, type Ask } from "./ask.ts";
import { createDocsClient, endsAccess, no, stop, type DocsClient, type DocsProblem, type DocsResult, type Source } from "./client.ts";
import { pageOf, passagesOf, placesOf, quoteFor, type Block, type Passages } from "./read.ts";
import type { Doc } from "./shelf.ts";
import { COMMENT_MAX, plain, READ_MAX, type DocComment, type Listed } from "./wire.ts";

export interface OpenDoc {
  doc: Doc;
  /** Null: on its way. */
  text: string | null;
  blocks: readonly Block[];
  passages: Passages;
  /** The desktop stopped reading at its limit, or the phone at its own: there is more. */
  cut: boolean;
  /** It reads differently from when it was opened. */
  changed: boolean;
}
export type Change =
  /** `quote` "": on the whole document. */
  | { k: "add"; doc: Doc; text: string; quote: string }
  | { k: "edit"; doc: Doc; was: DocComment; text: string }
  | { k: "drop"; doc: Doc; was: DocComment };
export interface AskReview {
  ask: Ask; text: string; source: Source;
  /** Where files would be written: a folder in the main checkout. */
  into: string;
  agent: string;
  /** Null: the desktop didn't say. */
  mode: string | null;
  /** Its mode runs commands without asking, or nobody said which it has. */
  free: "yes" | "unknown" | "no";
}
export type Review = { k: "change"; change: Change; source: Source } | ({ k: "ask" } & AskReview);
export type Outcome =
  | { k: "done"; what: Change["k"]; /** Its reply was lost, and a look showed it. */ found: boolean }
  | { k: "drafted" }
  /** Nobody knows. `looked`: seconds since the epoch of the last look, which didn't show it. */
  | { k: "unsure"; change: Change; looked: number };

export interface DocsView {
  nodeId: string; chatId: string;
  source: Source | null;
  /** A person said yes to reading this very place, in this visit. */
  agreed: boolean;
  /** A visit ended because the app was left, and none has begun since. */
  away: boolean;
  listed: Listed | null;
  comments: readonly DocComment[];
  open: OpenDoc | null;
  /** The last look got through. */
  fresh: boolean;
  looking: boolean;
  problem: DocsProblem | null;
  busy: null | "review" | "send";
  review: Review | null;
  outcome: Outcome | null;
}
/** What the app does with words for the chat's message box. occupied: anything at all is there or on its way. It looks
 * and fills in one step, without waiting for anything between, or a message could be put in after the look. */
export type Draft = (d: { nodeId: string; chatId: string; text: string }) => "placed" | "occupied" | "failed";

export interface DocsDesk {
  get(): DocsView;
  subscribe(changed: () => void): () => void;
  /** Only for a press. Where the docs would come from. Asks no docs route. */
  find(): Promise<void>;
  /** Only for a press. Yes, this project is trusted: read from the source on screen. */
  agree(source: Source): Promise<void>;
  /** No, or enough. All that was read goes. Sends nothing. */
  decline(): void;
  /** Only for a press, and only inside a visit: read again what is on screen. */
  refresh(): Promise<void>;
  openDoc(key: string): Promise<void>;
  closeDoc(): void;
  /** What a comment on this block would quote, or null when its words name no single place. */
  quote(block: number): string | null;
  /** Reads only. */
  review(c: Change): Promise<DocsResult<true>>;
  reviewAsk(a: Ask): Promise<DocsResult<true>>;
  closeReview(): void;
  /** The one that was on screen. */
  confirm(r: Review, draft?: Draft): Promise<DocsResult<Outcome>>;
  /** One more look for a change whose reply was lost, inside a visit. Changes nothing. */
  check(): Promise<void>;
  /** Stop waiting for it. It may still turn up. Also closes a finished outcome. */
  dismiss(): void;
  close(): void;
}
export interface DocsBook {
  open(nodeId: string, chatId: string): DocsDesk;
  /** The app learned this phone's level there some other way. Null: not known now, so a visit ends. */
  saw(nodeId: string, level: Level | null): void;
  /** The app left the screen: every visit ends, and a change not sent yet stays here. */
  suspend(): void;
  /** Null: every desktop. */
  forget(nodeId: string | null): void;
}
export interface DocsOptions {
  link: NodeLink;
  /** The app's own clients, for the chat's agent and mode: `app.desktop`. */
  desktop(nodeId: string): Pick<DesktopClient, "chats" | "controls">;
  now?(): number;
}

type Unsure = { change: Change; folder: string; known: ReadonlySet<string>; looked: number };
interface Desk { open: Set<{ gone(p: DocsProblem | null): void; leave(): void }>; busy: boolean; unsure: Map<string, Unsure> }
const EMPTY: Passages = { all: "", at: [] };
/** As it reads. Who it went to isn't part of it. */
const same = (a: DocComment, b: DocComment) => a.id === b.id && a.doc === b.doc && a.text === b.text && a.quote === b.quote;
const wordsOf = (s: string) => plain(s).trim();

/** Whether the comments hold what this change was to do. */
function landed(c: Change, rows: readonly DocComment[], known: ReadonlySet<string>): boolean {
  if (c.k === "drop") return !rows.some((r) => r.id === c.was.id);
  if (c.k === "edit") return rows.some((r) => r.id === c.was.id && r.text === c.text);
  return rows.some((r) => !known.has(r.id) && r.doc === c.doc.key && r.text === c.text && r.quote === c.quote);
}

export function createDocs(o: DocsOptions): DocsBook {
  const desks = new Map<string, Desk>(), now = o.now ?? Date.now;
  const deskOf = (id: string): Desk => {
    let d = desks.get(id);
    if (!d) desks.set(id, d = { open: new Set(), busy: false, unsure: new Map() });
    return d;
  };
  function wipe(nodeId: string, problem: DocsProblem | null) {
    const d = desks.get(nodeId);
    if (!d) return;
    desks.delete(nodeId);
    for (const x of [...d.open]) x.gone(problem);
  }

  function open(nodeId: string, chatId: string): DocsDesk {
    let d = deskOf(nodeId), closed = false, asked = 0, visit = 0, base = "";
    const heard = new Set<() => void>();
    /** The visit. No request leaves for one that isn't this any more. */
    let stay: { yes: boolean; client: DocsClient } | null = null;
    const start = (): DocsView => ({ nodeId, chatId, source: null, agreed: false, away: false, listed: null, comments: [], open: null, fresh: false, looking: false, problem: null, busy: null, review: null, outcome: null });
    let v = start();
    const put = (more: Partial<DocsView>) => { v = { ...v, ...more }; for (const f of [...heard]) f(); };
    const here = (then: Desk) => !closed && d === then && desks.get(nodeId) === then;
    const unsureOutcome = (u: Unsure | undefined): Outcome | null => (u ? { k: "unsure", change: u.change, looked: u.looked } : null);
    const me = {
      gone(problem: DocsProblem | null) { d = deskOf(nodeId); d.open.add(me); end(problem); },
      leave() { end(null, v.away || v.agreed); },
    };
    function end(problem: DocsProblem | null, away = false): void {
      stay = null; visit++; asked++;
      put({ ...start(), problem, away, outcome: unsureOutcome(d.unsure.get(chatId)) });
    }
    d.open.add(me);
    v = { ...v, outcome: unsureOutcome(d.unsure.get(chatId)) };

    /** Puts a failure where it belongs. */
    function failed(then: Desk, p: DocsProblem): void {
      if (!here(then)) return;
      if (endsAccess(p)) wipe(nodeId, p);
      // The chat, its folder, the place or how this phone is let in isn't what a person said yes to.
      else if (p.kind === "source" || p.kind === "unavailable" || p.kind === "refused") end(p);
      else if (p.kind === "gone" && v.open) put({ open: null, review: null, fresh: false, problem: p });
      else put({ fresh: false, problem: p });
    }
    /** The document as it was read just now, kept apart from one of another name. */
    function shown(doc: Doc, text: string, fresh: boolean): OpenDoc {
      const had = v.open?.doc.key === doc.key && !fresh ? v.open : null;
      if (had?.text === text) return { ...had, doc };
      const page = pageOf(text);
      let points = text.length;
      if (points >= READ_MAX) { points = 0; for (const _ of text) points++; }
      return { doc, text, blocks: page.blocks, passages: passagesOf(page.blocks), cut: page.cut || points >= READ_MAX, changed: !!had && had.text !== null };
    }

    /** Everything on screen, in one hold of the same source. */
    async function gather(client: DocsClient, source: Source, doc: Doc | null): Promise<DocsResult<{ listed: Listed; comments: DocComment[]; doc: Doc | null; text: string | null }>> {
      return client.within(source, async () => {
        const [listed, comments, text] = await Promise.all([client.list(chatId), client.comments(chatId), doc ? client.read(chatId, doc) : null]);
        if (!listed.ok) return listed;
        if (!comments.ok) return comments;
        const there = doc && (listed.value.docs.find((x) => x.key === doc.key && (!x.page || x.page.written)) ?? null);
        if (doc && !there) return no({ kind: "gone", message: doc.path });
        if (text && !text.ok) return text;
        return { ok: true, value: { listed: listed.value, comments: comments.value, doc: there, text: text ? text.value : null } };
      });
    }
    function took(g: { listed: Listed; comments: DocComment[]; doc: Doc | null; text: string | null }, fresh = false) {
      put({ listed: g.listed, comments: g.comments, fresh: true, problem: null, ...(g.doc && g.text !== null ? { open: shown(g.doc, g.text, fresh) } : {}) });
    }
    async function load(key: string | null, fresh: boolean): Promise<void> {
      const then = d, mine = stay, source = v.source, turn = ++asked;
      if (!mine?.yes || !source) return;
      put({ looking: true });
      const got = await gather(mine.client, source, key === null ? null : v.listed?.docs.find((x) => x.key === key) ?? v.open?.doc ?? null);
      if (!here(then) || stay !== mine || turn !== asked) return;
      put({ looking: false });
      if (got.ok) took(got.value, fresh); else failed(then, got.problem);
    }
    async function find(): Promise<void> {
      if (closed || v.busy || v.looking || v.agreed) return;
      const then = d, mine: NonNullable<typeof stay> = { yes: false, client: createDocsClient(o.link, nodeId, (docs) => stay === mine && (!docs || mine.yes)) };
      stay = mine;
      put({ source: null, looking: true, problem: null });
      const got = await mine.client.look(chatId);
      if (!here(then) || stay !== mine) return;
      put({ looking: false });
      if (got.ok) return put({ source: got.value });
      stay = null;
      failed(then, got.problem);
    }

    /** One thing at a time to a desktop, on this phone. */
    async function alone<T>(busy: "review" | "send", act: (then: Desk, client: DocsClient, still: () => boolean) => Promise<DocsResult<T>>): Promise<DocsResult<T>> {
      const then = d, mine = visit, at = stay;
      if (closed || !at?.yes) return stop("left");
      if (then.busy) return stop("busy");
      then.busy = true;
      asked++;                                    // a look from before must not write over what this one finds
      put({ busy, looking: false });
      try {
        const got = await act(then, at.client, () => here(then) && visit === mine);
        if (!got.ok && stay === at && !["not_done", "invalid", "uncertain"].includes(got.problem.kind)) failed(then, got.problem);
        return got;
      } finally {
        then.busy = false;
        if (here(then)) put({ busy: null });
      }
    }
    /** Why this change can't be made on what was just read, or null. */
    function off(c: Change, doc: Doc, rows: readonly DocComment[], text: string): string | null {
      if (c.k !== "add") { const at = rows.find((r) => r.id === c.was.id); return at && same(at, c.was) ? null : "That comment was changed or removed on the desktop."; }
      if (base !== text) return "The document changed since you read it. Look whether your comment still fits.";
      const quotes = c.quote ? placesOf(shown(doc, text, false).passages, c.quote).length : 1;
      return quotes === 1 ? null : "The passage isn't in the document exactly once any more.";
    }

    const review: DocsDesk["review"] = (raw) => alone("review", async (then, client, still) => {
      const c: Change = raw.k === "drop" ? raw : { ...raw, text: wordsOf(raw.text) };
      if (c.k !== "drop" && !c.text) return stop("words", "Write something first.");
      if (c.k !== "drop" && c.text.length > COMMENT_MAX) return stop("words", `A comment has at most ${COMMENT_MAX.toLocaleString("en")} characters.`);
      if (c.k !== "drop" && /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(c.text)) return stop("words", "There is a character in it that can't be sent.");
      if (c.k === "edit" && c.text === c.was.text) return stop("words", "It says that already.");
      if (then.unsure.has(chatId)) return stop("waiting");
      const source = v.source, seen = v.open;
      if (!source || !v.agreed || seen?.doc.key !== c.doc.key || seen.text === null) return stop("changed", "That document isn't open.");
      base = seen.text;
      const got = await gather(client, source, c.doc);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      const { doc, comments, text } = got.value, why = off(c, doc!, comments, text!);
      took(got.value);
      if (why) return stop("changed", why);
      put({ review: { k: "change", change: { ...c, doc: doc! }, source } });
      return { ok: true, value: true };
    });

    /** Who would read the words, and in which mode. The composer asks again when they are sent. */
    async function askOf(client: DocsClient, still: () => boolean, a: Ask, source: Source): Promise<DocsResult<AskReview>> {
      const got = await gather(client, source, null);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      const wiki = got.value.listed.wiki, app = o.desktop(nodeId), text = promptFor(a);
      if (a.k !== "contents") {
        const open = a.k === "write" ? unwritten(wiki?.pages ?? []) : outdated(wiki?.pages ?? []);
        if (!a.ids.length || !a.ids.every((id) => open.some((p) => p.id === id))) { took(got.value); return stop("changed", "Those pages changed on the desktop. Look at the list again."); }
      }
      const [rows, set] = await Promise.all([app.chats(), app.controls.settings(chatId)]);
      if (!rows.ok) return rows;
      const row = rows.value.sessions.find((c) => c.id === chatId);
      if (!row) return stop("changed", "That chat isn't in the desktop's list now.");
      const mode = (set.ok ? set.value.permissionMode : null) ?? row.permission_mode ?? null;
      const into = a.k === "contents" ? a.folder ?? ".mystical/wiki" : wiki!.folder;
      return { ok: true, value: { ask: a, text, source, into, agent: row.agent ?? "", mode, free: mode === null ? "unknown" : ASKS_NOTHING.has(mode) ? "yes" : "no" } };
    }
    const reviewAsk: DocsDesk["reviewAsk"] = (a) => alone("review", async (_, client, still) => {
      if (!v.source || !v.agreed) return stop("changed", "The docs aren't open.");
      const got = await askOf(client, still, a, v.source);
      if (!got.ok) return got;
      if (!still()) return stop("left");
      put({ review: { k: "ask", ...got.value } });
      return { ok: true, value: true };
    });

    const confirm: DocsDesk["confirm"] = (r, draft) => alone<Outcome>("send", async (then, client, still) => {
      if (v.review !== r) return stop("left");
      const drop = <T,>(x: T): T => { if (still()) put({ review: null }); return x; };
      if (r.k === "ask") {
        const got = await askOf(client, still, r.ask, r.source);
        if (!got.ok) return drop(got);
        if (!still() || v.review !== r) return stop("left");
        const { k: _, ...was } = r;
        if (JSON.stringify(got.value) !== JSON.stringify(was)) { put({ review: { k: "ask", ...got.value } }); return stop("changed", "Something changed on the desktop. Read it again."); }
        const put_ = draft ? draft({ nodeId, chatId, text: r.text }) : "failed";
        if (put_ !== "placed") return stop("words", put_ === "occupied" ? "That chat's message box isn't free: something is in it, or a message is still on its way. Finish that first." : "The words couldn't be put in the chat's message box.");
        const outcome: Outcome = { k: "drafted" };
        if (still()) put({ review: null, outcome });
        return { ok: true, value: outcome };
      }
      const c = r.change, got = await gather(client, r.source, c.doc);
      if (!got.ok) return drop(got);
      if (!still() || v.review !== r) return stop("left");
      const why = off(c, got.value.doc!, got.value.comments, got.value.text!);
      took(got.value);
      if (why) return drop(stop("changed", why));
      const known = new Set(got.value.comments.map((x) => x.id)), u: Unsure = { change: c, folder: r.source.folder, known, looked: now() / 1000 };
      then.unsure.set(chatId, u);                 // before it leaves: whatever happens now, it isn't sent twice
      const sent = await (c.k === "add" ? client.put(chatId, c.doc, c.text, c.quote) : c.k === "edit" ? client.edit(chatId, c.was.id, c.text) : client.drop(chatId, c.was.id));
      let rows = sent.ok ? sent.value : null;
      if (!sent.ok && sent.problem.kind !== "uncertain") { then.unsure.delete(chatId); return drop(sent); }
      // Not once the visit is over: then it stays unsure until a person looks for it in another.
      if (!rows) { const again = await client.within(r.source, () => client.comments(chatId)); rows = again.ok ? again.value : null; }
      const done = !!rows && landed(c, rows, known);
      if (done) then.unsure.delete(chatId); else u.looked = now() / 1000;
      const outcome: Outcome = done ? { k: "done", what: c.k, found: !sent.ok } : { k: "unsure", change: c, looked: u.looked };
      if (still()) put({ review: null, outcome, ...(rows ? { comments: rows } : {}) });
      else if (here(then)) put({ outcome: done ? null : outcome });
      return { ok: true, value: outcome };
    });
    async function check(): Promise<void> {
      await alone<true>("send", async (then, client, still) => {
        const u = then.unsure.get(chatId);
        if (!u) return { ok: true, value: true };
        const at = await client.look(chatId);
        if (!at.ok) return at;
        if (at.value.folder !== u.folder) return stop("changed", "The chat's docs come from another folder now, so this can't be looked up from here.");
        const got = await client.within(at.value, () => client.comments(chatId));
        if (!got.ok) return got;
        u.looked = now() / 1000;
        const done = landed(u.change, got.value, u.known);
        if (done) then.unsure.delete(chatId);
        if (still()) put({ comments: got.value, problem: null, outcome: done ? { k: "done", what: u.change.k, found: true } : unsureOutcome(u) });
        return { ok: true, value: true };
      });
    }

    return {
      get: () => v,
      subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
      find,
      async agree(source) {
        // The very one on screen: a place shown in an earlier visit doesn't count.
        if (closed || v.busy || !stay || stay.yes || v.source !== source) return;
        stay.yes = true;
        put({ agreed: true, away: false });
        await load(null, true);
      },
      decline() { if (!closed) end(null); },
      async refresh() { if (!closed && !v.busy) await load(v.open?.doc.key ?? null, false); },
      async openDoc(key) {
        const doc = v.listed?.docs.find((x) => x.key === key);
        if (closed || v.busy || !v.agreed || !doc || (doc.page && !doc.page.written)) return;
        put({ open: { doc, text: null, blocks: [], passages: EMPTY, cut: false, changed: false }, review: null, problem: null });
        await load(key, true);
      },
      closeDoc() { if (v.busy === "send") return; asked++; put({ open: null, review: null, looking: false, problem: null }); },
      quote: (n) => (v.open ? quoteFor(v.open.passages, v.open.blocks, n) : null),
      review, reviewAsk, confirm, check,
      closeReview() { visit++; if (v.busy !== "send") put({ review: null }); },
      dismiss() { if (v.busy) return; d.unsure.delete(chatId); put({ outcome: null }); },
      close() { closed = true; stay = null; visit++; asked++; d.open.delete(me); heard.clear(); v = start(); },
    };
  }

  return {
    open,
    saw(nodeId, level) {
      if (level === null) for (const x of [...desks.get(nodeId)?.open ?? []]) x.leave();
      else if (level !== "admin") wipe(nodeId, { kind: "access", message: level });
    },
    suspend() { for (const d of desks.values()) for (const x of [...d.open]) x.leave(); },
    forget(nodeId) { for (const id of nodeId === null ? [...desks.keys()] : [nodeId]) wipe(id, null); },
  };
}
