/**
 * Chats whose answers name files, and what a desktop says of where they work.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. Everything here is invented.
 *
 * `namedChats` is for the demo desktops, before the world is made. `MockNamedFiles` stands in front of one desktop's
 * `handle` and gives a chat's row the folder and the worktree its agent went to, and the list of
 * worktrees where nobody else has it. With `addProjects` (#70) on the world first, folders and
 * worktrees are that one's, and only `went` is added here.
 */
import type { StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";

const BASE = "/home/you/work";
export interface MockTree { path: string; branch: string; detached: boolean; is_main: boolean; rel: string | null; head: string }
/** Every one on the same commit unless said otherwise: a head tells no checkout from another. */
export const treeAt = (project: string, branch: string, more: Partial<MockTree> = {}): MockTree => {
  const path = more.path ?? (more.is_main ? `${BASE}${project}` : `${BASE}/.worktrees/${project.slice(1)}/${branch.replace(/[^\w.-]+/g, "-")}`);
  return { path, branch, detached: !branch, is_main: false, rel: path.slice(BASE.length), head: "c0ffee1234", ...more };
};

export class MockNamedFiles {
  /** Project → its checkouts. */
  readonly trees = new Map<string, MockTree[]>();
  /** Chat → fields over its row: `cwd`, `work_cwd`, `project`, … */
  readonly rows = new Map<string, Record<string, unknown>>();
  /** Once each, right before the nth request from now is answered. */
  readonly soon: { in: number; act: () => void }[] = [];

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent): Reply => {
      for (const s of [...this.soon]) if (s.in-- <= 0) { this.soon.splice(this.soon.indexOf(s), 1); s.act(); }
      const got = inner(from, method, path, sent), list = /^\/node\/api\/git\/worktrees\?project=([^&]*)$/.exec(path);
      if (got.status === 501 && list) {
        if (desktop.device?.level === "run") return { status: 403, body: { error: "this device's access (run) doesn't include that" } };
        return { status: 200, body: { worktrees: this.trees.get(decodeURIComponent(list[1]!)) ?? [], merged: [] } };
      }
      const row = (got.body as { session?: Record<string, unknown> } | null)?.session;
      if (got.status !== 200 || !row || !path.startsWith("/node/api/sessions/")) return got;
      return { ...got, body: { ...(got.body as object), session: { cwd: `${BASE}${String(row.project)}`, work_cwd: null, ...row, ...this.rows.get(String(row.id)) } } };
    };
  }
}

/** Two chats with the same answer, for the demo's Studio: one in the main checkout, one to be put in a worktree. `old`: a failure as a desktop before 9e6a2f92 stored it, without a flag. */
export const NAMED = { main: "f11e0001".padEnd(32, "a"), tree: "f11e0002".padEnd(32, "b"), old: "f11e0004".padEnd(32, "d") } as const;
const ANSWER = [
  "I moved the sum to `src/basket.ts:12`. `src/rules/round.ts` is as it was.",
  "",
  "- `src/rules/stock.ts:401` holds the last row",
  "- `basket.ts` names no folder, and `src/gone.ts` isn't there",
  "- `../outside.ts` and `~/notes.md` stay shut",
  "",
  "> `src/quoted.ts` in a quote is left alone, and so is [a link](docs/a.md)",
].join("\n");
export function namedChats(now: number, project = "/shop"): MockChat[] {
  return ([[NAMED.main, "Files it named", ANSWER], [NAMED.tree, "Files it named, in a worktree", ANSWER], ["f11e0003".padEnd(32, "c"), "One file it named", "The sum is in `src/basket.ts:12`."], [NAMED.old, "An old error that named a file", "Error: can't read `src/basket.ts:12`"]] as const).map(([id, title, text], i) => {
    const turn: Turn = { id: `${id.slice(0, 31)}f`, seq: 0, prompt: "Where is the sum made?", status: "done", started: now - 600 - i, elapsed: 9, cost: 0, sent_by: null, attachments: [] };
    const events: StoredEvent[] = [{ type: "text", text, seq: 0, turn_id: turn.id, at: now - 595 }, { type: "result", result: text, cost: 0, elapsed: 9, ...(id === NAMED.old ? {} : { is_error: false }), seq: 1, turn_id: turn.id, at: now - 591 }];
    return { chat: { id, title, project, origin: "dashboard", created: now - 600, updated: now - 590 - i, asked: now - 600, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null, overrides: [] }, turns: [turn], events };
  });
}
