/**
 * The Rivendell tasks of one chat's project as this phone knows them, and the words to start on one.
 *
 * In memory only, and nothing is logged. All of a desktop goes at once when it says this phone may not read
 * it, when another machine answers or when the pairing ends; an answer still on its way then is dropped.
 * Silence erases nothing: what is there stays, marked as the last read.
 *
 * Nothing here asks by itself. Every read makes the desktop ask Rivendell with its owner's token, and the list
 * can reach further than this project (client.ts). So a visit takes two acts of a person: `find` shows which
 * checkout it is about and asks Rivendell nothing, `agree` says yes to listing for that very place.
 *
 * That yes is good for one list. `refresh`, `review` and `confirm` read it again, and by then the link can be gone,
 * so each is a yes of its own: the screen says what may be fetched right above the button (words.ts wideLine), and
 * the press lets exactly one list request through. A list that turns out to be about every project is thrown away
 * and takes the visit's yes with it. The visit ends by a no, when the panel closes, when the app is left, when the access or the place changes and
 * when the pairing ends. From then on not one request leaves.
 *
 * Nothing here changes anything at the desktop or in Rivendell. Work on it hands reviewed words to the app's
 * composer, once, after reading all of it again; the person sends them there, or doesn't.
 */
import { ASKS_NOTHING, type DesktopClient, type Level, type NodeLink } from "../node/index.ts";
import { createTasksClient, endsAccess, no, stop, type Place, type TasksClient, type TasksProblem, type TasksResult } from "./client.ts";
import { workWords } from "./draft.ts";
import { refOf, type BoardTask, type BranchTask, type Listed, type TaskDetail } from "./wire.ts";

export interface WorkReview {
  place: Place;
  /** The repositories the desktop asked about, and the Rivendell projects of this connection that link them. */
  repos: string[]; projects: string[];
  /** The connection's name. Its id is in the task. */
  connection: string;
  task: BoardTask;
  /** Null: the whole task wasn't read, so its description isn't in the words. */
  detail: TaskDetail | null;
  text: string;
  agent: string;
  /** Null: the desktop didn't say. */
  mode: string | null;
  /** Its mode runs commands without asking, or nobody said which it has. */
  free: "yes" | "unknown" | "no";
}
export type Busy = "place" | "branch" | "list" | "detail" | "order" | "review" | "draft";
export interface TasksView {
  nodeId: string; chatId: string;
  place: Place | null;
  /** A person said yes to listing for this very place, in this visit. */
  agreed: boolean;
  /** A visit ended because the app was left, and none has begun since. */
  away: boolean;
  listed: Listed | null;
  /** Undefined: not asked. Null: the desktop had nothing to say. */
  branch: BranchTask | null | undefined;
  /** Refs in the order of Rivendell's todolists. Null: not asked. */
  order: readonly string[] | null;
  open: { task: BoardTask; detail: TaskDetail | null } | null;
  /** The last look got through. */
  fresh: boolean;
  problem: TasksProblem | null;
  busy: Busy | null;
  review: WorkReview | null;
  /** Words were put in the message box. */
  drafted: boolean;
}
/** What the app does with words for the chat's message box. occupied: anything at all is there or on its way. It looks
 * and fills in one step, without waiting for anything between, or a message could be put in after the look. */
export type Draft = (d: { nodeId: string; chatId: string; text: string }) => "placed" | "occupied" | "failed";

/** Everything but `get`, `subscribe` and `close` is only for a press. */
export interface TasksDesk {
  get(): TasksView;
  subscribe(changed: () => void): () => void;
  /** Which checkout this is about. Asks Rivendell nothing. */
  find(): Promise<void>;
  /** What the desktop knows about the task of this chat's branch. Never reaches past this repository. */
  checkBranch(): Promise<void>;
  /** Yes: list for the place on screen, also if that makes the desktop ask about every project. */
  agree(place: Place): Promise<void>;
  /** No, or enough. All that was read goes. */
  decline(): void;
  /** Reads the list again: beside wideLine. */
  refresh(): Promise<void>;
  readOrder(): Promise<void>;
  openTask(ref: string): void;
  closeTask(): void;
  /** The open task in full. */
  readDetail(): Promise<void>;
  /** Reads the place, the list and the chat again, and the whole task if it was read: beside wideLine. */
  review(): Promise<TasksResult<true>>;
  closeReview(): void;
  /** The one that was on screen. All of it is read again: beside wideLine. */
  confirm(r: WorkReview, draft: Draft): Promise<TasksResult<true>>;
  dismiss(): void;
  close(): void;
}
export interface TasksBook {
  open(nodeId: string, chatId: string): TasksDesk;
  /** The app learned this phone's level there some other way. Null: not known now, so a visit ends. */
  saw(nodeId: string, level: Level | null): void;
  /** The app left the screen: every visit ends. */
  suspend(): void;
  /** Null: every desktop. */
  forget(nodeId: string | null): void;
}
export interface TasksOptions {
  link: NodeLink;
  /** The app's own clients, for the chat's agent and mode: `app.desktop`. */
  desktop(nodeId: string): Pick<DesktopClient, "chats" | "controls">;
}
interface Seat { gone(p: TasksProblem | null): void; leave(): void }
/** `lists`: list requests a press has allowed and that haven't left. */
interface Stay { yes: boolean; lists: number; client: TasksClient }

export function createTasks(o: TasksOptions): TasksBook {
  const desks = new Map<string, Set<Seat>>();
  const seatsOf = (id: string) => { let s = desks.get(id); if (!s) desks.set(id, s = new Set()); return s; };
  const wipe = (nodeId: string, p: TasksProblem | null) => { for (const s of [...desks.get(nodeId) ?? []]) s.gone(p); };

  function open(nodeId: string, chatId: string): TasksDesk {
    const heard = new Set<() => void>(), seats = seatsOf(nodeId);
    const start = (): TasksView => ({ nodeId, chatId, place: null, agreed: false, away: false, listed: null, branch: undefined, order: null, open: null, fresh: false, problem: null, busy: null, review: null, drafted: false });
    let v = start(), closed = false, turn = 0, stay: Stay | null = null;
    const put = (more: Partial<TasksView>) => { v = { ...v, ...more }; for (const f of [...heard]) f(); };
    function end(problem: TasksProblem | null, away = false): void { stay = null; turn++; put({ ...start(), problem, away }); }
    const seat: Seat = { gone: (p) => end(p), leave: () => { if (v.away || stay) end(null, true); } };
    seats.add(seat);

    /** Puts a failure where it belongs. */
    function failed(p: TasksProblem): void {
      if (endsAccess(p)) wipe(nodeId, p);
      // The chat, its folder or how this phone is let in isn't what a person said yes to.
      else if (p.kind === "place" || p.kind === "refused" || p.kind === "not_found") end(p);
      else if (p.kind === "no_list") {
        // Also when a list was there before: whatever linked the repository is gone.
        if (stay) stay.yes = false;
        put({ agreed: false, listed: null, order: null, open: null, review: null, fresh: false, problem: p });
      } else put({ problem: p, ...(p.kind === "not_done" ? {} : { fresh: false }) });
    }
    /** One thing at a time. An answer counts only while the visit and what asked for it are still there. */
    async function run<T>(busy: Busy, act: (at: Stay, still: () => boolean) => Promise<TasksResult<T>>, took: (x: T) => void, lists: 0 | 1 = 0): Promise<TasksResult<true>> {
      const at = stay;
      if (closed || !at) return stop("left");
      if (v.busy) return stop("busy");
      const mine = ++turn, still = () => !closed && stay === at && turn === mine;
      at.lists = lists;
      put({ busy, problem: null });
      let got: TasksResult<T>;
      try { got = await act(at, still); } catch { got = no({ kind: "invalid", message: "something went wrong on this phone" }); }
      if (!still()) return stop("left");
      at.lists = 0;
      put({ busy: null });
      if (!got.ok) { failed(got.problem); return got; }
      took(got.value);
      return { ok: true, value: true };
    }
    /** Lets go of a read on its way. Its answer is dropped. */
    const drop = (): Partial<TasksView> => { turn++; if (stay) stay.lists = 0; return { busy: null }; };

    function tookList(listed: Listed): void {
      const was = v.open, task = was ? listed.tasks.find((t) => refOf(t) === refOf(was.task)) : undefined;
      put({ listed, fresh: true, open: was && task ? { task, detail: was.detail } : null, problem: was && !task ? stop("changed", "That task isn't in the list any more: it is done, or was moved.").problem : null });
    }
    const readList = () => run("list", (at) => at.client.within(v.place!, () => at.client.list(v.place!)), tookList, 1);

    /** What would be handed over, read just now. */
    async function gather(at: Stay, still: () => boolean, place: Place, ref: string, whole: boolean): Promise<TasksResult<{ listed: Listed; review: WorkReview }>> {
      return at.client.within(place, async () => {
        const listed = await at.client.list(place);
        if (!listed.ok) return listed;
        const task = listed.value.tasks.find((t) => refOf(t) === ref);
        if (!task) return stop("changed", "That task isn't in the list any more: it is done, or was moved.");
        if (task.stale) return stop("changed", "Its Rivendell connection didn't answer, so this is only what was last known of it. Try again when it is back.");
        // The chats and the mode go out by the app's own client, which knows nothing of this visit.
        if (!still()) return stop("left");
        const app = o.desktop(nodeId);
        const [detail, rows, set] = await Promise.all([whole ? at.client.detail(task, listed.value.repos) : null, app.chats(place.project), app.controls.settings(chatId)]);
        if (detail && !detail.ok) return detail;
        if (!rows.ok) return rows;
        if (!set.ok) return set.problem.kind === "unavailable" || set.problem.kind === "queue" ? stop("changed", "The desktop didn't say which mode the chat has.") : no(set.problem);
        const row = rows.value.sessions.find((c) => c.id === chatId);
        if (!row) return stop("changed", "That chat isn't in the desktop's list now.");
        const mode = set.value.permissionMode ?? row.permission_mode ?? null, d = detail ? detail.value : null;
        return { ok: true, value: { listed: listed.value, review: { place, repos: listed.value.repos, projects: listed.value.projects.filter((p) => p.connectionId === task.connectionId).map((p) => p.name),
          connection: listed.value.connections.find((x) => x.id === task.connectionId)?.name ?? "Rivendell", task, detail: d, text: workWords(task, d), agent: row.agent ?? "", mode, free: mode === null ? "unknown" : ASKS_NOTHING.has(mode) ? "yes" : "no" } } };
      });
    }

    return {
      get: () => v,
      subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
      async find() {
        if (closed || v.busy || v.agreed) return;
        const mine: Stay = { yes: false, lists: 0, client: createTasksClient(o.link, nodeId, (reach) => stay === mine && (reach === "list" ? mine.yes && mine.lists-- > 0 : reach !== "task" || mine.yes)) };
        stay = mine;
        put(start());
        await run("place", (at) => at.client.look(chatId), (place) => put({ place }));
        if (stay === mine && !v.place && !v.busy) stay = null;
      },
      async checkBranch() { const p = v.place; if (p) await run("branch", (at) => at.client.within(p, () => at.client.branch(p)), (branch) => put({ branch })); },
      async agree(place) {
        // The very one on screen: a place shown in an earlier visit doesn't count.
        if (closed || v.busy || !stay || stay.yes || v.place !== place) return;
        stay.yes = true;
        put({ agreed: true });
        const got = await readList();
        // A yes that brought no list isn't kept for later.
        if (!got.ok && v.agreed && !v.listed && stay) { stay.yes = false; put({ agreed: false }); }
      },
      decline() { if (!closed) end(null); },
      async refresh() { if (v.agreed && v.place) await readList(); },
      async readOrder() {
        const listed = v.listed;
        if (!v.agreed || !listed) return;
        await run("order", async (at) => at.client.within(v.place!, async () => {
          const got = await Promise.all(listed.projects.map(async (p) => ({ p, ids: await at.client.order(p) })));
          const bad = got.find((g) => !g.ids.ok);
          if (bad && !bad.ids.ok) return bad.ids;
          return { ok: true as const, value: [...new Set(got.flatMap((g) => (g.ids.ok ? g.ids.value.map((id) => refOf({ connectionId: g.p.connectionId, id })) : [])))] };
        }), (order) => {
          // A todolist is about the whole project: ids of anything that isn't in the list aren't kept.
          const here = new Set(v.listed?.tasks.map(refOf));
          put({ order: order.filter((r) => here.has(r)) });
        });
      },
      openTask(ref) {
        const task = v.listed?.tasks.find((t) => refOf(t) === ref);
        if (closed || !v.agreed || !task || v.busy === "detail" || v.busy === "review" || v.busy === "draft") return;
        put({ open: { task, detail: null }, review: null, problem: null, drafted: false });
      },
      closeTask() { if (!closed) put({ ...drop(), open: null, review: null, problem: null }); },
      async readDetail() {
        const was = v.open, listed = v.listed;
        if (!was || !listed || !v.agreed) return;
        await run("detail", (at) => at.client.within(v.place!, () => at.client.detail(was.task, listed.repos)), (detail) => put({ open: { task: was.task, detail } }));
      },
      async review() {
        const was = v.open, place = v.place;
        if (!was || !place || !v.agreed) return stop("left");
        return run("review", (at, still) => gather(at, still, place, refOf(was.task), was.detail !== null), ({ listed, review }) =>
          put({ listed, fresh: true, open: { task: review.task, detail: review.detail }, review, drafted: false }), 1);
      },
      closeReview() { if (!closed) put({ ...drop(), review: null, problem: null }); },
      async confirm(r, draft) {
        if (v.review !== r || !v.agreed) return stop("left");
        let placed = false;
        const got = await run<Listed>("draft", async (at, still) => {
          const got = await gather(at, still, r.place, refOf(r.task), r.detail !== null);
          if (!still()) return stop("left");
          if (!got.ok) { put({ review: null }); return got; }
          if (JSON.stringify(got.value.review) !== JSON.stringify(r)) {
            put({ review: got.value.review, listed: got.value.listed, open: { task: got.value.review.task, detail: got.value.review.detail } });
            return stop("changed", "Something changed on the desktop or in Rivendell. Read it again.");
          }
          // From here to the message box nothing waits.
          let did: ReturnType<Draft>;
          try { did = draft({ nodeId, chatId, text: r.text }); } catch { did = "failed"; }
          placed = did === "placed";
          return placed ? { ok: true, value: got.value.listed }
            : stop("draft", did === "occupied" ? "That chat's message box isn't free: something is in it, or a message is still on its way. Finish that first." : "The words couldn't be put in the chat's message box.");
        }, (listed) => put({ listed, fresh: true, review: null, drafted: true }), 1);
        // Showing the chat may have closed this panel already. The words are there all the same.
        return placed ? { ok: true, value: true } : got;
      },
      dismiss() { if (!closed) put({ drafted: false, problem: null }); },
      close() { closed = true; stay = null; turn++; seats.delete(seat); heard.clear(); v = start(); },
    };
  }

  return {
    open,
    saw(nodeId, level) {
      if (level === null) for (const s of [...desks.get(nodeId) ?? []]) s.leave();
      else if (level !== "admin") wipe(nodeId, { kind: "access", message: level });
    },
    suspend() { for (const d of desks.values()) for (const s of [...d]) s.leave(); },
    forget(nodeId) { for (const id of nodeId === null ? [...desks.keys()] : [nodeId]) wipe(id, null); },
  };
}
