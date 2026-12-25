/**
 * What this phone knows about each desktop's usage, in memory only.
 *
 * One record for each desktop, so figures of two can't meet. A read that fails keeps the last
 * figures and says so (`fresh` false, `at` when they came). A read that is refused takes them away:
 * what this phone may not see now, it doesn't show from before either. Every such clearing starts a
 * new `era`, and an answer to a question from an older one is dropped.
 *
 * `refresh` is what opening the panel does. It never reads the limits: see client.ts.
 */
import type { Level, NodeLink } from "../node/index.ts";
import { createUsageClient, type Context, type Limits, type Spent, type UsageClient, type UsageProblem, type UsageResult, type Week } from "./client.ts";

export interface Slot<T> {
  value: T | null;
  /** Phone's clock, ms: when `value` came. */
  at: number | null;
  /** `value` is from the last read there was. */
  fresh: boolean;
  loading: boolean;
  problem: UsageProblem | null;
}
export interface Usage {
  /** Null: not known, or not since the last refusal. */
  level: Level | null;
  checking: boolean;
  /** Why the desktop couldn't be asked at all. */
  problem: UsageProblem | null;
  chatId: string | null;
  /** `value.chat` null: the desktop doesn't list the chat. */
  context: Slot<{ chat: Context | null }>;
  spent: Slot<Spent>;
  week: Slot<Week>;
  lastWeek: Slot<Week>;
  limits: Slot<Limits>;
}
type SlotName = "context" | "spent" | "week" | "lastWeek" | "limits";
type ValueOf<K extends SlotName> = NonNullable<Usage[K]["value"]>;

export interface UsageBook {
  get(nodeId: string): Usage;
  subscribe(changed: () => void): () => void;
  /** Checks this phone's access, then reads the chat and the week. No provider is asked. */
  refresh(nodeId: string, chat: { id: string; project: string } | null, which: "this" | "last"): Promise<void>;
  /** A person tapped the button that says providers are asked. One at a time for a desktop. */
  readLimits(nodeId: string, sure: { asked: true }): Promise<void>;
  /** The app heard this phone's level there some other way. Lower than before: what it covered goes. */
  saw(nodeId: string, level: Level): void;
  /** Unpaired, or paired anew. */
  forget(nodeId: string): void;
  forgetAll(): void;
}

const EMPTY: Slot<never> = Object.freeze({ value: null, at: null, fresh: false, loading: false, problem: null });
const BLANK: Usage = Object.freeze({ level: null, checking: false, problem: null, chatId: null, context: EMPTY, spent: EMPTY, week: EMPTY, lastWeek: EMPTY, limits: EMPTY });
/** This phone isn't let in, or it isn't that desktop. Silence and a desktop's own failure aren't that. */
const shut = (p: UsageProblem): boolean => p.kind === "refused" || p.kind === "not_paired" || p.kind === "wrong_machine" || p.kind === "access";

export function createUsageBook(link: NodeLink, now: () => number = Date.now): UsageBook {
  const pages = new Map<string, Usage>(), clients = new Map<string, UsageClient>(), eras = new Map<string, number>(), turns = new Map<string, number>();
  const checks = new Map<string, { era: number; done: Promise<boolean> }>();
  const heard = new Set<() => void>();
  const get = (id: string) => pages.get(id) ?? BLANK, era = (id: string) => eras.get(id) ?? 0;
  const put = (id: string, part: Partial<Usage>) => { pages.set(id, { ...get(id), ...part }); heard.forEach((f) => f()); };
  const client = (id: string) => { let c = clients.get(id); if (!c) clients.set(id, c = createUsageClient(link, id)); return c; };
  /** Nothing asked before this may still land. */
  const wipe = (id: string, part: Partial<Usage>) => { eras.set(id, era(id) + 1); put(id, { ...BLANK, ...part }); };

  function apply(id: string, level: Level) {
    const was = get(id);
    if (level === was.level) return;
    // More than before takes nothing away. Not known before: nothing is there that this level doesn't cover.
    const lower = was.level !== null && (level === "run" || was.level === "admin");
    if (lower) wipe(id, { level, ...(level === "work" ? { chatId: was.chatId, context: { ...was.context, loading: false }, spent: { ...was.spent, loading: false } } : {}) });
    else put(id, { level });
  }
  /** True when this phone is let in, and the answer still counts. Two that ask at once share one look. */
  function check(id: string): Promise<boolean> {
    const had = checks.get(id);
    if (had?.era === era(id)) return had.done;
    const mine = { era: era(id), done: look(id).finally(() => { if (checks.get(id) === mine) checks.delete(id); }) };
    checks.set(id, mine);
    return mine.done;
  }
  async function look(id: string): Promise<boolean> {
    const of = era(id);
    put(id, { checking: true });
    const got = await client(id).level();
    if (of !== era(id)) return false;
    if (!got.ok) {
      if (shut(got.problem)) wipe(id, { problem: got.problem });
      else put(id, { checking: false, problem: got.problem, ...stale(id) });
      return false;
    }
    apply(id, got.value);
    put(id, { checking: false, problem: null });
    return true;
  }
  /** Nobody answered, so everything on screen is from before. */
  const stale = (id: string) => { const u = get(id), old = <T,>(s: Slot<T>): Slot<T> => ({ ...s, fresh: false }); return { context: old(u.context), spent: old(u.spent), week: old(u.week), lastWeek: old(u.lastWeek), limits: old(u.limits) }; };
  const next = (id: string, what: string): number => { const n = (turns.get(`${id}/${what}`) ?? 0) + 1; turns.set(`${id}/${what}`, n); return n; };

  async function read<K extends SlotName>(id: string, name: K, ask: (c: UsageClient) => Promise<UsageResult<ValueOf<K>>>): Promise<void> {
    const of = era(id), turn = next(id, name), set = (s: Slot<unknown>) => put(id, { [name]: s });
    set({ ...get(id)[name], loading: true });
    const got = await ask(client(id));
    if (of !== era(id) || turn !== turns.get(`${id}/${name}`)) return;
    if (got.ok) return set({ value: got.value, at: now(), fresh: true, loading: false, problem: null });
    if (shut(got.problem)) return wipe(id, { problem: got.problem });
    set({ ...get(id)[name], fresh: false, loading: false, problem: got.problem });
  }

  const forget = (id: string) => { wipe(id, {}); pages.delete(id); clients.delete(id); heard.forEach((f) => f()); };

  return {
    get,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    async refresh(id, chat, which) {
      // Another chat's figures don't stand under this one while its own are read.
      if (get(id).chatId !== (chat?.id ?? null)) { next(id, "context"); next(id, "spent"); put(id, { chatId: chat?.id ?? null, context: EMPTY, spent: EMPTY }); }
      if (!(await check(id))) return;
      const { level, chatId } = get(id), same = chat && chat.id === chatId ? chat : null;
      if (level === "run") return;
      await Promise.all([
        same && read(id, "context", async (c) => { const got = await c.context(same.id, same.project); return got.ok ? { ok: true, value: { chat: got.value } } : got; }),
        same && read(id, "spent", (c) => c.spent(same.id)),
        level === "admin" && read(id, which === "last" ? "lastWeek" : "week", (c) => c.week(which)),
      ]);
    },
    async readLimits(id, sure) {
      if (sure?.asked !== true || get(id).limits.loading) return;
      put(id, { limits: { ...get(id).limits, loading: true } });
      // Who answers and what this phone may do there, right before: the access may be another by now.
      // A refusal, a lower level or an unpairing on the way has reset `loading`, and this stops there.
      const ok = await check(id);
      if (!get(id).limits.loading) return;
      if (ok && get(id).level === "admin") return read(id, "limits", (c) => c.limits(sure));
      // Nothing was asked.
      put(id, { limits: { ...get(id).limits, loading: false, problem: get(id).problem } });
    },
    saw: apply,
    forget,
    forgetAll() { [...pages.keys()].forEach(forget); },
  };
}
