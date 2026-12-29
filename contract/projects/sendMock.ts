/**
 * `send-target` and `send` for the mock desktops of contract/mock: a message held to where its chat runs.
 *
 * DEVELOPMENT AND TESTS ONLY. `addSendTargets(world)` stands in front of each desktop's `handle`, as mock.ts does, so nothing
 * in contract/mock changes. The answers have the shape and the refusals of bridge/run_target.py and only_if.py at 60aacdac, which
 * sendPlace.check.ts asks for real. A message that passes goes on as the mock's own `run`, once. Without `addSendTargets`
 * the mock answers 501, which no desktop does: for one from before the two routes set `older` to "paired".
 */
import type { Reply } from "../mock/desktop.ts";
import type { MockWorld } from "../mock/world.ts";

export interface SendDesk {
  /** "paired": this desktop is from before the routes, "behind": the machine behind it is. */
  /** "condition": it has the two routes and checks nothing that was reviewed, as 5d0e1c4c. */
  older: null | "paired" | "behind" | "condition";
  /** Another place than the chat's row says, by chat. A change here is a move: an earlier target is refused. */
  at: Map<string, { folder?: string; branch?: string; machine?: string }>;
  /** Refuse the next `send` with this. `settings_changed` (409) comes from the machine behind it. */
  refuse: { status: number; error: string; why: string } | null;
  /** Take the next `send` and say that its turn hasn't begun: `started: false`. */
  slow: boolean;
  /** What `send` carried and let through, by chat and words. */
  took: { chat: string; prompt: string }[];
}
type Body = Record<string, unknown>;
/** The place on the screen, as the message box hands it over with a tap: null while it isn't known, and then nothing leaves. */
export const placeOn = (s: { getSnapshot(): { place: { state: string; key?: string } | null } }): string | null => { const { place } = s.getSnapshot(); return place?.state === "known" ? place.key! : null; };
/** A message that left: a new chat's first one by `run`, any other by `send`. */
export const isPrompt = (r: { method: string; path: string }): boolean => r.method === "POST" && /\/api\/(run|send)$/.test(r.path);
const no = (status: number, error: string, why?: string): Reply => ({ status, body: { error, ...(why ? { why } : {}) } });
const PLAIN = new Set(["session_id", "target", "prompt", "images", "pick_once", "force", "permission_mode"]), REVIEWED = new Set(["session_id", "target", "prompt", "pick_once", "force", "permission_mode", "only_if"]);

/** A world that has them gets them once more in front of whatever was added since, with the same state. */
const had = new WeakMap<MockWorld, Map<string, SendDesk>>();

export function addSendTargets(world: MockWorld): Map<string, SendDesk> {
  const all = had.get(world) ?? new Map<string, SendDesk>();
  had.set(world, all);
  for (const [id, desk] of world.desktops) {
    const s: SendDesk = all.get(id) ?? { older: null, at: new Map(), refuse: null, slow: false, took: [] }, real = desk.handle.bind(desk);
    all.set(id, s);
    desk.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), asks = method === "GET" && bare === "/node/api/send-target", sends = method === "POST" && bare === "/node/api/send";
      const got = !asks && !sends ? real(from, method, path, sent) : null;
      if (got) {
        if (bare === "/node/info" && got.status === 200 && s.older !== "paired") { const b = got.body as Body; b["features"] = [...new Set([...((b["features"] as string[] | undefined) ?? []), "run_target", ...(s.older === "condition" ? [] : ["send_only_if"])])]; }
        return got;
      }
      const who = real(from, "GET", "/node/info", undefined);
      if (who.status !== 200) return who;
      const { level } = who.body as { level: string };
      if (s.older === "paired") return level === "admin" ? no(404, "not found") : no(403, `this device's access (${level}) doesn't include that`);
      const body = (sent ?? {}) as Body, chat = asks ? decodeURIComponent(/(?:^|&)session_id=([^&]*)/.exec(search)?.[1] ?? "") : String(body["session_id"] ?? "");
      const row = (desk as unknown as { chats: Map<string, { chat: { origin?: string | null; project: string; cwd?: string | null; node?: string | null; butler?: unknown } }> }).chats.get(chat)?.chat;
      if (!row) return no(404, "This chat isn't there any more. Nothing was sent.", "no_chat");
      const origin = row.origin ?? "";
      if (origin.startsWith("mirror:")) return no(403, "This is a copy of another machine's chat. Nothing was sent.", "copy");
      if (level !== "admin" && origin !== `node:${from.deviceId}`) return no(403, "This device may not send in this chat. Nothing was sent.", "denied");
      const page = real(from, "GET", `/node/api/sessions/${chat}?tail=1`, undefined), seen = page.status === 200 ? (page.body as { session: typeof row }).session : row;
      let away = "";
      try { away = seen.node ? String((JSON.parse(seen.node) as { id?: unknown }).id ?? "") : ""; } catch { return no(409, "It isn't clear which machine this chat runs on. Nothing was sent.", "unverified"); }
      if (away && s.older === "behind") return no(409, "That machine's Mystical can't check where a message runs. Update it, or send from the desktop.", "unsupported");
      const set = s.at.get(chat) ?? {}, folder = set.folder ?? (away ? `/home/you/there${row.project}` : seen.cwd || `/home/you/work${row.project}`), branch = set.branch ?? "main";
      const where = { machine: { id: away || id, name: away ? set.machine ?? "Far" : desk.spec.name, here: !away }, project: row.project, folder, branch, butler: !!seen.butler };
      const stamp = JSON.stringify([chat, where, level]), target = { v: 1, stamp, ...(away ? { there: `there ${folder} ${branch}` } : {}) };
      const busy = desk.turnsOf(chat).at(-1)?.status === "running";
      const brief = () => (desk as unknown as { brief(c: unknown): Body }).brief(row), newest = desk.turnsOf(chat).at(-1);
      const runs = () => { const b = brief(); return { mode: b["permission_mode"], is: `runs ${JSON.stringify(["profile_id", "agent", "account", "model", "permission_mode", "effort"].map((k) => b[k] ?? null))}` }; };
      const word = () => ({ v: 1, turn: newest?.id ?? null, at: `at ${newest?.id} ${newest?.status}`, runs: runs().is });
      const asked = asks && s.older !== "condition" && /(?:^|&)only_if=1(?:&|$)/.test(search);
      if (asked && away) return no(409, "This chat runs on another machine, which can't check what you read. Nothing was sent.", "elsewhere");
      if (asked && busy) return no(409, "This chat's last turn isn't over. Nothing was sent or put in line.", "busy");
      // A phone at "run" isn't told folders, and a project outside the projects folder only by its name.
      if (asks) return { status: 200, body: { target, where: level === "run" ? { ...where, folder: null, project: where.project.startsWith("~") ? where.project.split("/").pop()! : where.project } : where, busy, ...(asked ? { only_if: word() } : {}) } };
      const c = body["only_if"] as Body | undefined, known = c && s.older !== "condition" ? REVIEWED : PLAIN;
      if (Object.keys(body).some((k) => !known.has(k))) return no(400, "Only a plain message can be sent this way. Nothing was sent.", "not_plain");
      const t = body["target"] as Body | undefined;
      if (t?.["v"] !== 1 || typeof t["stamp"] !== "string") return no(400, "The message doesn't say where it is for. Nothing was sent.", "bad_target");
      if (s.refuse) { const { status, error, why } = s.refuse; s.refuse = null; return no(status, error, why); }
      if (JSON.stringify(t) !== JSON.stringify(target)) return no(409, "Where this chat runs has changed. Nothing was sent. Look at where it runs now, then send again.", "target_changed");
      if (busy) return no(409, "This chat is in a turn. Nothing was sent or put in line.", "busy");
      if (c) {
        const now = word(), design = c["design"] as { board: string; pages: { name: string; version: number | null; hash: string }[] } | undefined;
        if (!("turn" in c) || typeof body["permission_mode"] !== "string" || body["pick_once"] !== true || (c["turn"] === null && !design)) return no(400, "The message doesn't say what it depends on. Nothing was sent.", "bad_condition");
        if (c["turn"] !== now.turn || c["at"] !== now.at) return no(409, "Something else happened in this chat since you looked. Nothing was sent. Look at it, then send again.", "turn_changed");
        if (c["runs"] !== now.runs || body["permission_mode"] !== runs().mode) return no(409, "This chat's mode, model, profile, login or tools changed since you looked. Nothing was sent.", "run_changed");
        for (const p of design?.pages ?? []) {
          const page = real(from, "POST", "/node/api/chat/design", { session_id: chat, board: design!.board, page: p.name }), is = page.body as Body;
          if (page.status !== 200 || is["hash"] !== p.hash || (p.version !== null && is["version"] !== p.version)) return no(409, "This design, or a page of it, changed since you looked. Nothing was sent.", "page_changed");
        }
      }
      const { target: _, only_if: _c, ...plain } = body, ran = real(from, "POST", "/node/api/run", { ...plain, project: row.project });
      if (ran.status !== 200 || !(ran.body as Body)["job_id"]) return ran;
      s.took.push({ chat, prompt: String(body["prompt"]) });
      const started = !s.slow; s.slow = false;
      return { status: 200, body: { job_id: (ran.body as Body)["job_id"], session_id: chat, started } };
    };
  }
  return all;
}

/**
 * The desktop's line for a device (`queue_rows`, real in queueRows.check.ts): this device's own rows, and one more put in it for the place shown. The other
 * routes under send/queue say 404. Goes in front of addSendTargets. Without it a mock is a desktop whose queue takes nothing from this app.
 */
export function addQueueRows(world: MockWorld): void {
  for (const desk of world.desktops.values()) {
    const real = desk.handle.bind(desk), mine = new Set<string>();
    desk.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2);
      if (!bare.startsWith("/node/api/send/queue")) {
        const got = real(from, method, path, sent), b = got.body as Body;
        if (bare === "/node/info" && got.status === 200) b["features"] = [...new Set([...((b["features"] as string[] | undefined) ?? []), "queue_rows"])];
        return got;
      }
      const body = (sent ?? {}) as Body, chat = String(body["session_id"] ?? /(?:^|&)session_id=([^&]*)/.exec(search)?.[1] ?? ""), all = real(from, "GET", `/node/api/queue?session=${chat}`, undefined);
      if (all.status !== 200 || bare !== "/node/api/send/queue") return all.status === 200 ? no(404, "not found") : all;
      const line = (is: Reply, more: Body = {}): Reply => {
        const last = desk.turnsOf(chat).at(-1), { items, ...rest } = is.body as Body & { items: (Body & { id: string })[] };
        return { status: 200, body: { ...rest, ...more, turn: last?.status === "running" ? last.id : null, items: items.filter((x) => mine.has(x.id)).map((x) => ({ ...x, rev: `rev ${x.id}` })) } };
      };
      if (method === "GET") return line(all);
      const asked = real(from, "GET", `/node/api/send-target?session_id=${chat}`, undefined);
      if (asked.status !== 200) return asked;
      if (JSON.stringify((asked.body as Body)["target"]) !== JSON.stringify(body["target"])) return no(409, "Where this chat runs has changed. Nothing was saved.", "target_changed");
      const got = real(from, "POST", "/node/api/queue/enqueue", { session_id: chat, text: body["prompt"], images: body["images"] ?? [] });
      if (got.status !== 200) return got;
      const id = String((got.body as Body)["item_id"]);
      mine.add(id);
      return line(got, { item_id: id });
    };
  }
}
