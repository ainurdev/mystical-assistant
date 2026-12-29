/**
 * Two chats of teammates on a pretend desktop, as bridge/team.py and bridge/device_view.py store them: rows
 * beside its own ones, events and all. Everything in them says MARK, so a check can show that none of it got out.
 */
import type { RunEvent, StoredEvent } from "../../shared/node/wire.ts";
import type { DesktopSpec, MockChat } from "./desktop.ts";

export const MARK = "INVENTED-TEAMMATE";
export const TEAM_CHAT = "7ea".padEnd(32, "0"), DEVICE_RUN = "de1".padEnd(32, "0");

function theirs(id: string, title: string, origin: string, at: number): MockChat {
  const turn = `${id.slice(0, 3)}f`.padEnd(32, "0");
  const said: RunEvent[] = [{ type: "text", text: `${MARK} reads its settings` }, { type: "tool", id: "t1", name: "Bash", summary: `cat .env # ${MARK}` }, { type: "tool_done", id: "t1", ms: 3, is_error: false, output: `KEY=${MARK}` }, { type: "result", result: `${MARK} is done`, cost: 0, elapsed: 3, is_error: false }];
  return { chat: { id, title, project: "/", origin, created: at, updated: at, asked: at, archived: 0, agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto" },
    turns: [{ id: turn, seq: 0, prompt: `${MARK} asks for a build`, status: "done", started: at, elapsed: 3, cost: 0 }],
    events: said.map((e, seq) => ({ ...e, seq, turn_id: turn, at }) as StoredEvent) };
}

/** `instance`: the Rivendell the origins name. */
export function addReceived(spec: DesktopSpec, instance = "sample"): DesktopSpec {
  const at = Date.UTC(2026, 11, 25, 8, 30) / 1000;
  spec.chats.push(theirs(TEAM_CHAT, "Kiln door drawings", `team:${instance}`, at), theirs(DEVICE_RUN, "Test the kiln timer", `device-run:${instance}`, at - 60));
  return spec;
}
