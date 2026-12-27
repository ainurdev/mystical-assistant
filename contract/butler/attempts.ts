/**
 * DEVELOPMENT AND TESTS ONLY. A pretend desktop from a00f9003 on, whose board names the attempt of each task and which takes
 * butler/attempt: put over one that has its Butlers already (mock.ts). Without this, that desktop is one from before it.
 *
 * It stands apart so that the shared pretend desktops stay as they are. Whoever keeps those can call it where they are made.
 */
import { IDS } from "../mock/index.ts";
import type { MockWorld } from "../mock/world.ts";

type Row = { id: string; seq: number; state: string; attempt?: string };
export interface Attempts {
  /** Someone at the desktop runs it again. Every other field of its row stays as it is, unless the caller changes it. */
  again(taskId: string): void;
  /** A message to the task woke it after its end: at work again in the same chat, and what names its attempt goes on after a dot. The row is the caller's to change. */
  woken(taskId: string): void;
}
export function addAttempts(world: MockWorld, desktopId: string = IDS.studio): Attempts {
  const d = world.desktop(desktopId), plain = d.handle.bind(d), tries = new Map<string, string>(); let n = 1;
  const of = (id: string) => tries.get(id) ?? `${id}~1`, again = (id: string) => { tries.set(id, `${id}~${++n}`); };
  const woken = (id: string) => { tries.set(id, `${of(id).split(".")[0]}.${++n}`); };
  const no = (status: number, body: object) => ({ status, body });
  const told = (got: ReturnType<typeof plain>) => {
    const b = got.body as { butler?: unknown; tasks?: Row[] } | null;
    return got.status === 200 && b?.butler && Array.isArray(b.tasks) ? { ...got, body: { ...b, tasks: b.tasks.map((t) => ({ ...t, attempt: of(t.id) })) } } : got;
  };
  d.handle = (from, method, path, sent) => {
    if (method !== "POST" || path !== "/node/api/butler/attempt") return told(plain(from, method, path, sent));
    const b = sent as { session_id: string; task: string; attempt: string; state: string };
    // Who may and whether it is a Butler come first, in the desktop's own words, from a write that changes nothing.
    const may = plain(from, "POST", "/node/api/butler/read", { session_id: b.session_id, ids: [] });
    if (may.status !== 200) return may;
    const board = plain(from, "GET", `/node/api/butler?session=${b.session_id}`, undefined).body as { tasks: Row[] }, t = board.tasks.find((x) => x.id === b.task);
    if (!t) return no(400, { error: "No such task on this board." });
    if (of(t.id) !== b.attempt) return no(409, { error: `Task #${t.seq} was started again since, so nothing was changed: look at it again.`, stale: true });
    const over = ["done", "failed", "cancelled"].includes(t.state);
    if (b.state === "queued" ? t.state !== "failed" && t.state !== "cancelled" : over) return no(409, { error: `Task #${t.seq} is ${t.state} now, so nothing was changed: look at it again.`, stale: true });
    const got = plain(from, "POST", "/node/api/butler/task", { session_id: b.session_id, task: b.task, state: b.state });
    if (got.status === 200 && b.state === "queued") again(t.id);
    return told(got);
  };
  return { again, woken };
}
