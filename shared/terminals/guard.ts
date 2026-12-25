/**
 * Sending something private, like a password a program asks for: one message, for one yes, to the
 * terminal a person was just shown.
 *
 * The app can't see whether a program hides what it is given. It can see what runs in front there
 * (`title`), so that is shown before the yes and read again after it. If something else runs by
 * then, or its shell is elsewhere, or the connection is another one, nothing leaves. A shell at its
 * own prompt would show the words, run them and may keep them in its history: `atPrompt` says so.
 *
 * What stays open: the program can still change between that last look and the keys' arrival, and
 * behind ssh or tmux only "ssh" or "tmux" is seen. Nothing here keeps the text, or says it back.
 */
import type { Attached } from "./attach.ts";
import type { TerminalProblem, TerminalResult, TerminalsClient } from "./client.ts";
import { badLine } from "./keys.ts";

export interface Asking {
  nodeId: string;
  id: string;
  /** What runs in front there. */
  title: string;
  /** That is the shell itself: nothing asks for anything, as far as can be seen. */
  atPrompt: boolean;
  where: string;
  /** Windows that show this terminal, this one included. */
  attached: number;
  /** The connection it was read over: AttachedState.link. */
  link: number;
}
export type ProtectedEnd =
  | { k: "sent" }
  /** Something else is there now. Nothing was sent; show this and ask again. */
  | { k: "changed"; now: Asking }
  /** The connection went, or the person left. Nothing was sent. */
  | { k: "left" }
  | { k: "bad"; why: "break" | "control" | "long" }
  | { k: "no"; problem: TerminalProblem };

const live = (to: Attached, link: number): boolean => { const s = to.get(); return s.phase.k === "live" && s.link === link; };

/** What a protected send would go to now. Null: not connected. */
export async function whoAsks(client: Pick<TerminalsClient, "nodeId" | "list">, to: Attached): Promise<TerminalResult<Asking | null>> {
  if (client.nodeId !== to.nodeId) return { ok: false, problem: { kind: "invalid", message: "that terminal is on another desktop" } };
  const { link } = to.get();
  if (!live(to, link)) return { ok: true, value: null };
  const got = await client.list();
  if (!got.ok) return got;
  const t = got.value.find((x) => x.id === to.id);
  if (!t) return { ok: false, problem: { kind: "not_found", message: "that terminal isn't there for this phone any more" } };
  if (!live(to, link)) return { ok: true, value: null };
  return { ok: true, value: { nodeId: t.nodeId, id: t.id, title: t.title, atPrompt: !t.title || t.title === t.shell, where: t.where, attached: t.attached, link } };
}

/** `still`: false once the person left the field, switched or put the app away. Asked right before the keys go. */
export async function sendProtected(client: Pick<TerminalsClient, "nodeId" | "list">, to: Attached, text: string, seen: Asking, still: () => boolean): Promise<ProtectedEnd> {
  const why = badLine(text);
  if (why) return { k: "bad", why };
  if (!text || seen.nodeId !== to.nodeId || seen.id !== to.id || !live(to, seen.link)) return { k: "left" };
  const got = await whoAsks(client, to);
  if (!got.ok) return { k: "no", problem: got.problem };
  const now = got.value;
  if (!still() || !now || now.link !== seen.link) return { k: "left" };
  if (now.title !== seen.title || now.where !== seen.where || now.attached > seen.attached) return { k: "changed", now };
  return to.line(text) ? { k: "sent" } : { k: "left" };
}
