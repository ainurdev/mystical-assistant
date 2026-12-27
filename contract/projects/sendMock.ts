/**
 * `send-target` and `send` for the mock desktops of contract/mock: a message held to where its chat runs.
 *
 * DEVELOPMENT AND TESTS ONLY. `addSendTargets(world)` stands in front of each desktop's `handle`, as mock.ts does, so nothing
 * in contract/mock changes. The answers have the shape and the refusals of bridge/run_target.py at 5d0e1c4c, which
 * sendPlace.check.ts asks for real. A message that passes goes on as the mock's own `run`, once. Without `addSendTargets`
 * the mock answers 501, which no desktop does: for one from before the two routes set `older` to "paired".
 */
import type { Reply } from "../mock/desktop.ts";
import type { MockWorld } from "../mock/world.ts";

export interface SendDesk {
  /** "paired": this desktop is from before the routes, "behind": the machine behind it is. */
  older: null | "paired" | "behind";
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
const no = (status: number, error: string, why?: string): Reply => ({ status, body: { error, ...(why ? { why } : {}) } });
const PLAIN = new Set(["session_id", "target", "prompt", "images", "pick_once", "force", "permission_mode"]);

export function addSendTargets(world: MockWorld): Map<string, SendDesk> {
  const all = new Map<string, SendDesk>();
  for (const [id, desk] of world.desktops) {
    const s: SendDesk = { older: null, at: new Map(), refuse: null, slow: false, took: [] }, real = desk.handle.bind(desk);
    all.set(id, s);
    desk.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), asks = method === "GET" && bare === "/node/api/send-target", sends = method === "POST" && bare === "/node/api/send";
      const got = !asks && !sends ? real(from, method, path, sent) : null;
      if (got) {
        if (bare === "/node/info" && got.status === 200 && s.older !== "paired") { const b = got.body as Body; b["features"] = [...((b["features"] as string[] | undefined) ?? []), "run_target"]; }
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
      // A phone at "run" isn't told folders, and a project outside the projects folder only by its name.
      if (asks) return { status: 200, body: { target, where: level === "run" ? { ...where, folder: null, project: where.project.startsWith("~") ? where.project.split("/").pop()! : where.project } : where, busy } };
      if (Object.keys(body).some((k) => !PLAIN.has(k))) return no(400, "Only a plain message can be sent this way. Nothing was sent.", "not_plain");
      const t = body["target"] as Body | undefined;
      if (t?.["v"] !== 1 || typeof t["stamp"] !== "string") return no(400, "The message doesn't say where it is for. Nothing was sent.", "bad_target");
      if (s.refuse) { const { status, error, why } = s.refuse; s.refuse = null; return no(status, error, why); }
      if (JSON.stringify(t) !== JSON.stringify(target)) return no(409, "Where this chat runs has changed. Nothing was sent. Look at where it runs now, then send again.", "target_changed");
      if (busy) return no(409, "This chat is in a turn. Nothing was sent or put in line.", "busy");
      const { target: _, ...plain } = body, ran = real(from, "POST", "/node/api/run", { ...plain, project: row.project });
      if (ran.status !== 200 || !(ran.body as Body)["job_id"]) return ran;
      s.took.push({ chat, prompt: String(body["prompt"]) });
      const started = !s.slow; s.slow = false;
      return { status: 200, body: { job_id: (ran.body as Body)["job_id"], session_id: chat, started } };
    };
  }
  return all;
}
