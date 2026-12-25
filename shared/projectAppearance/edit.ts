/**
 * Changing a project's name or mark on one desktop: read, review, one write, read back.
 *
 * The desktop has no version on either: it takes the last write, whatever was there. So `confirm`
 * reads who this phone is there and the project once more, compares it with what was reviewed, and
 * stops on any difference. Between that read and the write a change made at the desktop can still
 * be overwritten; only the desktop could close that gap.
 *
 * One request holds one of the two and nothing else of the project's settings. The route saves the
 * name before it looks at the mark, so both together could be refused with half of it done.
 *
 * Never sent: `cwd` and `cwd_rel`, which the route would follow in place of the project, and
 * `GET project/settings`, which answers for the desktop's active project when it doesn't know the
 * one asked for, and holds its commands and addresses.
 */
import { problemOf, type Method, type Problem, type RefusalWhy } from "../node/index.ts";
import type { AppearanceBook } from "./book.ts";
import { COLOR, folderName, folderPath, goodPath, ICON, isObject, LOGO, mayChange, readListing, readMark, type Mark, type Plate } from "./wire.ts";

export const NAME_MAX = 60;

/** One project as its desktop just described it. */
export interface Sheet {
  readonly nodeId: string; readonly key: string;
  readonly path: string; readonly folder: string;
  /** Null: it goes by its folder's name. */
  readonly given: string | null;
  readonly mark: Mark | null;
  /** What that desktop can store. */
  readonly can: { name: boolean; mark: boolean };
  /** The names of its other projects there. */
  readonly others: readonly string[];
  readonly print: string; readonly era: number;
}
export const nameOn = (s: Pick<Sheet, "given" | "folder">): string => s.given ?? s.folder;

export type MarkWish =
  | { kind: "letters"; color?: string }
  | { kind: "icon"; icon: string; color?: string }
  /** `repo` missing: the picture it has now. */
  | { kind: "logo"; repo?: string; color?: string; plate?: Plate };
export type Change =
  /** Null: back to the folder's name. */
  | { what: "name"; name: string | null }
  | { what: "mark"; mark: MarkWish };

export interface Review {
  readonly sheet: Sheet; readonly change: Change;
  readonly from: string; readonly to: string;
  /** Exactly what goes out. */
  readonly body: Readonly<Record<string, unknown>>;
  /** The desktop drops its own copy of the logo that goes, unless something else there wears it. */
  readonly dropsLogo: boolean;
  /** The desktop chose what is there now, and will leave the project alone from here on. */
  readonly takesOver: boolean;
  /** The repository's own icon is worn by itself, and nothing brings that back. */
  readonly endsAuto: boolean;
  /** Another project there has this name already. */
  readonly twin: boolean;
}

export type EditProblem = Problem
  /** That desktop is from before this. Nothing was changed. */
  | { kind: "unavailable"; message: string }
  /** It isn't what was on screen any more. Nothing was sent. */
  | { kind: "changed"; message: string; now: Sheet | null };
export type EditResult<T> = { ok: true; value: T } | { ok: false; problem: EditProblem };

export type Saved =
  /** Read back from its list. */
  | { seen: true; sheet: Sheet }
  /** It said yes, and its list couldn't be read or says something else. */
  | { seen: false; sheet: Sheet | null };

export interface RepoPicture { path: string; logo: string }

export interface AppearanceEditor {
  /** Always asks the desktop. */
  read(nodeId: string, key: string): Promise<EditResult<Sheet>>;
  /** The pictures the repository tracks that are named for an icon, a logo or a brand. At most 24, and none of them is loaded by this. */
  pictures(sheet: Sheet): Promise<EditResult<RepoPicture[]>>;
  /** Null for no change at all. A string: why it won't do. */
  review(sheet: Sheet, change: Change): Review | string | null;
  /** One tap, one write. A review can be confirmed once, also when nobody knows how that ended. */
  confirm(review: Review, sure: { confirmed: true }): Promise<EditResult<Saved>>;
}

/** Why a name won't do, or null. The desktop cuts at 60 characters without a word, and prints what it gets. */
export function badName(name: string): string | null {
  if (!name.trim()) return "Give it a name, or go back to the folder's.";
  if ([...name.trim()].length > NAME_MAX) return `Use at most ${NAME_MAX} characters.`;
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩]/u.test(name.trim())) return "It holds a character that can't be shown.";
  return null;
}

const colorOf = (c?: string): string => (c ? `, ${c.startsWith("var(") ? "a theme colour" : c.toLowerCase()}` : "");
/** A mark in words. */
export function sayMark(m: Mark | null): string {
  if (!m || m.kind === "letters") return `Letters${colorOf(m?.color)}`;
  if (m.kind === "icon") return `Icon "${m.icon ?? "?"}"${colorOf(m.color)}`;
  return `${m.repo ? `Picture ${m.repo}` : "Logo stored on the desktop"}${colorOf(m.color)}${m.plate ? `, ${m.plate === "none" ? "no" : m.plate} background` : ""}`;
}
/** What of a mark a person chooses. */
const wished = (m: Mark | null) => JSON.stringify(m ? [m.kind, m.color?.toLowerCase() ?? "", m.kind === "icon" ? m.icon : m.kind === "logo" ? m.repo ?? m.logo : "", (m.kind === "logo" && m.plate) || ""] : ["letters", "", "", ""]);

const no = (problem: EditProblem): { ok: false; problem: EditProblem } => ({ ok: false, problem });
const GONE = "this phone's pairing or access there changed meanwhile";

export function createAppearanceEditor(book: AppearanceBook): AppearanceEditor {
  const { link } = book, reviews = new WeakSet<Review>(), writing = new Set<string>();

  async function ask(nodeId: string, method: Method, path: string, body?: unknown): Promise<EditResult<Record<string, unknown>>> {
    const write = method === "POST";
    let got;
    try { got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) }); } catch (e) { return no(problemOf(e, write)); }
    const b = isObject(got.body) ? got.body : {}, message = typeof b.error === "string" ? b.error : `HTTP ${got.status}`;
    if (got.status === 200) return isObject(got.body) ? { ok: true, value: got.body } : no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    if (got.status === 401) return no({ kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === b.why) ?? "signature", message });
    if (got.status === 403) return no({ kind: "access", message });
    if (got.status === 404) return no({ kind: "not_found", message });
    if (got.status === 409) return no({ kind: "conflict", message });
    // The node port says 502 when its own dashboard went quiet after it had passed the request on.
    return no(got.status >= 400 && got.status < 500 ? { kind: "invalid", message } : { kind: write ? "uncertain" : "desktop", message });
  }

  async function list(nodeId: string, key: string): Promise<EditResult<Sheet>> {
    const era = book.era(nodeId), got = await ask(nodeId, "GET", "/node/api/projects");
    if (!got.ok) return got;
    if (book.era(nodeId) !== era) return no({ kind: "changed", message: GONE, now: null });
    const all = readListing(got.value), e = all?.entries.get(key);
    if (!all) return no({ kind: "desktop", message: "an answer this app can't read" });
    if (!e) return no({ kind: "changed", message: "that project isn't on that desktop's list any more", now: null });
    return { ok: true, value: { nodeId, key, path: folderPath(all.base, key), folder: folderName(key), given: e.given, mark: e.mark, print: e.print, era,
      can: { name: all.names, mark: all.marks }, others: [...all.entries].filter(([k]) => k !== key).map(([k, x]) => x.given ?? folderName(k)) } };
  }
  /** Who this phone is there, asked now. */
  async function admin(nodeId: string): Promise<EditResult<null>> {
    const got = await ask(nodeId, "GET", "/node/info");
    if (!got.ok) return got;
    if (got.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    return mayChange(got.value.level as never) ? { ok: true, value: null } : no({ kind: "access", message: `this device's access (${String(got.value.level)}) doesn't include that` });
  }

  return {
    read: list,
    async pictures(sheet) {
      if (sheet.era !== book.era(sheet.nodeId)) return no({ kind: "changed", message: GONE, now: null });
      const got = await ask(sheet.nodeId, "GET", `/node/api/project-mark/repo?project=${encodeURIComponent(sheet.key)}`);
      if (!got.ok) return got.problem.kind === "not_found" ? no({ kind: "unavailable", message: "that desktop can't list a repository's pictures" }) : got;
      if (sheet.era !== book.era(sheet.nodeId)) return no({ kind: "changed", message: GONE, now: null });
      if (!Array.isArray(got.value.images)) return no({ kind: "desktop", message: "an answer this app can't read" });
      return { ok: true, value: (got.value.images as unknown[]).flatMap((x) => (isObject(x) && goodPath(x.path) && typeof x.logo === "string" && LOGO.test(x.logo) ? [{ path: x.path, logo: x.logo }] : [])).slice(0, 24) };
    },
    review(sheet, change) {
      const cur = sheet.mark, base = { sheet, change, dropsLogo: false, takesOver: false, endsAuto: false, twin: false };
      let made: Review;
      if (change.what === "name") {
        if (!sheet.can.name) return "That desktop is too old to give projects a name.";
        const name = change.name === null ? null : change.name.trim(), why = name === null ? null : badName(name);
        if (why) return why;
        if (name === sheet.given) return null;
        const to = name ?? sheet.folder;
        made = { ...base, change: { what: "name", name }, from: nameOn(sheet), to, twin: sheet.others.includes(to), body: { project: sheet.key, name: name ?? "" } };
      } else {
        const w = change.mark;
        if (!sheet.can.mark) return "That desktop is too old to store an icon or a colour.";
        if (cur?.odd) return "That desktop stores something here this app doesn't know. Change it on the desktop, so nothing of it is lost.";
        if (w.color !== undefined && !COLOR.test(w.color)) return "A colour is # and six digits or letters a to f.";
        const color = w.color ? { color: w.color.startsWith("#") ? w.color.toLowerCase() : w.color } : {};
        let mark: Mark;
        if (w.kind === "icon") {
          if (!ICON.test(w.icon)) return "Pick an icon.";
          mark = { kind: "icon", icon: w.icon, ...color };
        } else if (w.kind === "logo") {
          const it = w.repo !== undefined ? (goodPath(w.repo) ? { repo: w.repo } : null)
            : cur?.kind !== "logo" ? null : cur.repo ? { repo: cur.repo } : cur.logo ? { logo: cur.logo } : null;
          if (!it) return "Pick a picture.";
          mark = { kind: "logo", ...it, ...color, ...(w.plate ? { plate: w.plate } : {}) };
        } else mark = { kind: "letters", ...color };
        if (wished(mark) === wished(cur)) return null;
        made = { ...base, from: sayMark(cur), to: sayMark(mark), body: { project: sheet.key, mark: mark.kind === "letters" && !mark.color ? null : { ...mark } },
          dropsLogo: cur?.kind === "logo" && !cur.repo && !!cur.logo && cur.logo !== mark.logo, takesOver: !!cur?.machine, endsAuto: !!cur?.auto };
      }
      reviews.add(Object.freeze(made));
      return made;
    },
    async confirm(review, sure) {
      const { nodeId, key, era, print } = review.sheet, at = `${nodeId}\n${key}`;
      if (sure.confirmed !== true || !reviews.has(review)) return no({ kind: "invalid", message: "this was already sent or never reviewed: read the project again" });
      if (writing.has(at)) return no({ kind: "conflict", message: "another change of this project is on its way" });
      reviews.delete(review);
      writing.add(at);
      try {
        const may = await admin(nodeId);
        if (!may.ok) return may;
        const now = await list(nodeId, key);
        if (!now.ok) return now;
        if (book.era(nodeId) !== era) return no({ kind: "changed", message: GONE, now: null });
        if (now.value.print !== print) return no({ kind: "changed", message: "it was changed meanwhile", now: now.value });
        const got = await ask(nodeId, "POST", "/node/api/project/settings", review.body);
        // Also after no answer: a list asked for before this may tell of the time before it.
        book.outdate(nodeId);
        if (!got.ok) return got;
        const field = review.change.what;
        if (!Object.hasOwn(got.value, field)) return got.value.ok === true ? no({ kind: "unavailable", message: "that desktop is too old for this and left it as it was" })
          : no({ kind: "uncertain", message: "an answer this app can't read" });
        const back = await list(nodeId, key), sheet = back.ok ? back.value : null, sent = review.body;
        const seen = !!sheet && (field === "name" ? (sheet.given ?? "") === sent.name : wished(sheet.mark) === wished(readMark(sent.mark)));
        return { ok: true, value: seen ? { seen, sheet } : { seen: false, sheet } };
      } finally {
        writing.delete(at);
      }
    },
  };
}
