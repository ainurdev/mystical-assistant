/**
 * What this app never asks a desktop, whoever in it wants to.
 *
 * At 89bc66d1 `GET acp/agents` answers with every agent's whole command and part of its key, and
 * `GET accounts` with a sign-in link that still works, after asking the providers. Leaving those
 * fields out afterwards is too late: they would have crossed the network and stood in memory. So the
 * connection refuses both before anything is sent, and what an agent can be set to is told from what
 * the app knows itself. Codex's modes are the desktop's own fixed four (bridge/providers.py), and
 * models and efforts of an agent other than Claude aren't on offer here.
 *
 * shortcut: goes once shared/node reads those lists from a route without secrets. The refusal stays.
 */
import type { Choices, DesktopClient, Mystical, NodeLink } from "../../../shared/node/index.ts";
import { modeView } from "../../../shared/profiles/index.ts";

const NEVER = /^\/*node\/+api\/+(?:acp\/+agents|accounts)(?![\w-])/i;
/** The path as a server may read it: escapes and dot parts undone. One that can't be read counts as refused. */
function refused(path: string): boolean {
  try { return NEVER.test(decodeURIComponent(new URL(path, "http://desktop.invalid").pathname)); } catch { return true; }
}

/** Give this one to everything that talks to a desktop. */
export function quietLink(link: NodeLink): NodeLink {
  const off = () => Promise.reject(Object.assign(new Error("this app doesn't ask that"), { code: "not_sent" }));
  const made: NodeLink = { request: (r) => (refused(r.path) ? off() : link.request(r)) };
  if (link.bytes) made.bytes = (r) => (refused(r.path) ? off() : link.bytes!(r));
  return made;
}

const CODEX = ["read-only", "ask", "auto", "full-access"];
/** Whether models and efforts can be offered for this agent. */
export const listsFor = (agent: string | undefined): boolean => !agent || agent === "claude";
export const NO_LISTS = "This app doesn't read this from a desktop yet for agents other than Claude. Choose it there.";
const known = (agent: string): Choices => ({
  agent, models: [], efforts: [], defaultMode: agent === "codex" ? "auto" : null,
  modes: agent === "codex" ? CODEX.map((id) => ({ id, label: modeView("codex", id, true).label })) : [],
});

/** The same desktops, with `choices` answered here for every agent but Claude. */
export function quietApp(app: Mystical): Mystical {
  const made = new WeakMap<DesktopClient, DesktopClient>();
  return {
    ...app,
    desktop(nodeId) {
      const base = app.desktop(nodeId);
      let c = made.get(base);
      if (!c) made.set(base, c = { ...base, controls: { ...base.controls, choices: async (chat) => (listsFor(chat.agent) ? base.controls.choices(chat) : { ok: true, value: known(chat.agent!) }) } });
      return c;
    },
  };
}
