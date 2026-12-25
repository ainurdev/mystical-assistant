/**
 * Keeps a chat in its worktree when that worktree is taken away.
 *
 * A prompt to a chat whose folder is gone runs in the project's main checkout, without a word
 * (runner.py _finalize_run_context). Only a request that names the folder is refused, with a
 * 410 (server.py _run). So this link remembers which chats work in a linked worktree and adds
 * that folder to their prompts. It sits under every client, changes nothing else, and sends
 * each request once, as the link it wraps does.
 *
 * It learns by itself, from the chat rows that pass, and keeps what it knows: at "run" a
 * desktop never lists a chat again.
 *
 * shortcut: `POST run` only. A queued prompt names no folder and the desktop takes none for it
 * (contract/projects/README.md, P5).
 */
import type { NodeLink } from "../node/index.ts";
import type { PlacedChat } from "./wire.ts";

/** AsyncStorage's own names. */
export interface PinStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
export const PINS_KEY = "mystical.pins.1";
const MOST = 500;

export interface Pins {
  link: NodeLink;
  /** The worktree a chat works in, or null: the main checkout, or not known. */
  folderOf(nodeId: string, chatId: string): Promise<string | null>;
  /** With every unpairing. */
  forget(nodeId: string): Promise<void>;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function pinWorktrees(link: NodeLink, store?: PinStore): Pins {
  /** "<desktop>/<chat>" → folder. The newest last. */
  const pins = new Map<string, string>();
  const bases = new Map<string, string>();
  const ready = (async () => {
    try {
      const kept: unknown = JSON.parse(await store?.getItem(PINS_KEY) ?? "null");
      if (Array.isArray(kept)) for (const [k, v] of kept as [unknown, unknown][]) if (typeof k === "string" && typeof v === "string") pins.set(k, v);
    } catch { /* unreadable: what passes from here on is learned again */ }
  })();
  let writing = Promise.resolve();
  const save = () => (writing = writing.then(() => store?.setItem(PINS_KEY, JSON.stringify([...pins].slice(-MOST)))).catch(() => { /* this run of the app still knows */ }));

  /** A linked worktree under the projects folder. One outside it would be refused there although it exists. */
  const linked = (nodeId: string, cwd: string, project: string): boolean => {
    const base = bases.get(nodeId);
    return base ? cwd.startsWith(`${base}/`) && cwd !== `${base}${project}` : cwd.includes("/.worktrees/");
  };
  function learn(nodeId: string, rows: unknown[]) {
    let news = false;
    for (const r of rows as PlacedChat[]) {
      if (!isObject(r) || typeof r.id !== "string" || typeof r.cwd !== "string" || r.mirror) continue;
      const key = `${nodeId}/${r.id}`, folder = linked(nodeId, r.cwd, r.project) ? r.cwd : undefined;
      if (pins.get(key) === folder) continue;
      news = true;
      pins.delete(key);
      if (folder) pins.set(key, folder);
    }
    return news ? save() : undefined;
  }

  return {
    async folderOf(nodeId, chatId) { await ready; return pins.get(`${nodeId}/${chatId}`) ?? null; },
    async forget(nodeId) {
      await ready;
      for (const k of [...pins.keys()]) if (k.startsWith(`${nodeId}/`)) pins.delete(k);
      bases.delete(nodeId);
      await save();
    },
    link: {
      ...(link.bytes ? { bytes: link.bytes.bind(link) } : {}),
      async request(req) {
        await ready;
        const sub = req.path.split("?", 1)[0]!.replace("/node/api/", ""), body = req.body;
        const folder = req.method === "POST" && sub === "run" && isObject(body) && !body.cwd ? pins.get(`${req.nodeId}/${String(body.session_id)}`) : undefined;
        const got = await link.request(folder ? { ...req, body: { ...(body as object), cwd: folder } } : req);
        if (got.status === 200 && isObject(got.body)) {
          if (sub === "projects" && typeof got.body.base === "string") bases.set(req.nodeId, got.body.base);
          if (sub === "sessions") await learn(req.nodeId, Array.isArray(got.body.sessions) ? got.body.sessions : [got.body.session]);
        }
        return got;
      },
    },
  };
}
