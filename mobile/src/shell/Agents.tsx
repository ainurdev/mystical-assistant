/* What the app adds for agents, on pages of their own: Agent Tools, Plugins and the accounts of a desktop, and making a Butler. One page at a
   time for one desktop, over everything. It is gone for good once that desktop is unpaired. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChatRef } from "../../../shared/tools/index.ts";
import { isButlerRow } from "../../../shared/butler/index.ts";
import type { MadeChat, Role } from "../../../shared/butlerSetup/index.ts";
import type { ProvidersBook } from "../../../shared/providers/index.ts";
import { useButler } from "../butler";
import { ButlerRole, ButlerRoleRow, NewButler, type ButlerSetups } from "../butlerSetup";
import { Go } from "../chatManagement";
import { useStore, type PhoneControls } from "../controls";
import { ProvidersPage } from "../providers";
import { useChatSession } from "../sessions";
import type { ChatContext, Machine } from "../sidebar";
import { AgentToolsPage, PluginsPage, type AgentTools } from "../tools";
import { chatRefOf } from "./agentTools.ts";

export type AgentPanel = { nodeId: string } & ({ k: "tools"; chat?: ChatRef } | { k: "plugins" } | { k: "providers" } | { k: "newButler"; project: string; worktree: string | null } | { k: "role"; chatId: string; to: Role });
export interface Panels { now: AgentPanel | null; on: boolean; open: (p: AgentPanel) => void; close: () => void; /** Closes this one first: an iPhone shows one page at a time. */ then: (go: () => void) => void }
const GONE_MS = 400;
/** Which page it is, desktop first: a fault on one is never another's. */
export const panelPlace = (p: AgentPanel): string[] => [p.nodeId, "panel", p.k, ...(p.k === "role" ? [p.chatId, p.to] : p.k === "newButler" ? [p.project, p.worktree ?? ""] : p.k === "tools" && p.chat ? [p.chat.id] : [])];

export function useAgentPanels(machines: readonly Machine[]): Panels {
  const [at, setAt] = useState<{ panel: AgentPanel; on: boolean } | null>(null), waits = useRef<ReturnType<typeof setTimeout>>(undefined), live = useRef(machines);
  useEffect(() => { live.current = machines; });
  useEffect(() => () => clearTimeout(waits.current), []);
  const nodeId = at?.panel.nodeId, gone = nodeId !== undefined && !machines.some((m) => m.id === nodeId);
  useEffect(() => { if (gone) { clearTimeout(waits.current); setAt(null); } }, [gone]);
  const close = () => { clearTimeout(waits.current); setAt((a) => a && { ...a, on: false }); };
  return {
    now: gone ? null : at?.panel ?? null, on: !gone && !!at?.on, close,
    open(panel) { clearTimeout(waits.current); setAt({ panel, on: true }); },
    then(go) { close(); waits.current = setTimeout(() => { if (nodeId !== undefined && live.current.some((m) => m.id === nodeId && m.state !== "removed")) go(); }, GONE_MS); },
  };
}

export function AgentPanels({ panels, tools, setups, providers, machines, nameAt, onProfiles, usageAt, onUsage, onLogins, onMade, onLists, onRole }: { panels: Panels; tools: AgentTools; setups: ButlerSetups; /** Go to the Butler that was made. */ onMade: (made: MadeChat) => void; /** That desktop's lists changed, or may have. */ onLists: (nodeId: string) => void; /** The same of one chat. */ onRole: (chat: { nodeId: string; chatId: string }) => void; providers: ProvidersBook; machines: readonly Machine[]; nameAt: (nodeId: string) => string; onProfiles: (nodeId: string) => void; /** The desktop of the open chat, whose Usage tab can be opened. */ usageAt: string | null; onUsage: (nodeId: string) => void; /** The accounts page was left: a login there may be off or on now. */ onLogins: (nodeId: string) => void }) {
  const { now, on, open, close, then } = panels, nodeId = now?.nodeId ?? "";
  const cut = useSyncExternalStore(tools.subscribe, () => tools.cut(nodeId));
  if (!now) return null;
  const desktop = nameAt(nodeId);
  // It stays while it is shut, so that a change which ends meanwhile is told when it is opened again.
  if (now.k === "tools") return <AgentToolsPage client={tools.at(nodeId)} desktop={desktop} cut={cut} chat={now.chat} open={on} onClose={close} onPlugins={() => then(() => open({ k: "plugins", nodeId }))} />;
  if (now.k === "providers") {
    // Closed it is gone, and with it every review: opening it reads anew.
    const machine = on ? machines.find((m) => m.id === nodeId) : undefined;
    const leave = (go?: () => void) => { if (go) then(go); else close(); onLogins(nodeId); };
    return machine ? <ProvidersPage key={nodeId} machine={machine} book={providers} links={{ profiles: (id) => leave(() => onProfiles(id)), ...(usageAt === nodeId ? { usage: (id: string) => leave(() => onUsage(id)) } : {}) }} onClose={() => leave()} /> : null;
  }
  if (now.k === "newButler") return <NewButler key={nodeId} open={on} setups={setups} nodeId={nodeId} desktop={desktop} project={now.project} worktree={now.worktree} onClose={close} onOpen={(m) => then(() => onMade(m))} onChanged={onLists} />;
  if (now.k === "role") return <ButlerRole key={nodeId} open={on} setups={setups} nodeId={nodeId} chatId={now.chatId} desktop={desktop} to={now.to} onClose={close} onChanged={onRole} />;
  return <PluginsPage desktop={desktop} open={on} onClose={close} />;
}

/** Under a chat's "Manage chat". Only at full access, and only once the desktop's list said what kind of chat it is. */
export function ToolsRow({ at, controls, onOpen }: { at: ChatContext; controls: PhoneControls; onOpen: (p: AgentPanel) => void }) {
  const { machine: nodeId, id } = at.ref, row = useStore(controls.rowOf(nodeId, id)), chat = row && chatRefOf(row);
  return chat && <Go icon="puzzle" label="Agent Tools" sub="The rules that count in this chat, and what agents share" onPress={() => onOpen({ k: "tools", nodeId, chat })} />;
}

/** The same place, and the only one: a Butler of this chat, or an ordinary chat again. Not for a chat this phone only reads; every other reason why not
 *  is on the page itself. Where the desktop's list doesn't say which it is, its board does, and only one that this phone may act on. */
export function RoleRow({ at, controls, onOpen }: { at: ChatContext; controls: PhoneControls; onOpen: (p: AgentPanel) => void }) {
  const { machine: nodeId, id } = at.ref, row = useStore(controls.rowOf(nodeId, id)), said = row && isButlerRow(row), chat = useChatSession(nodeId, id);
  const board = useButler(said === null ? nodeId : null, said === null ? id : null)?.now, is = said ?? (board?.board && board.access.why === null ? !board.board.butler.former : null);
  return typeof is !== "boolean" || !chat.session || chat.now.access !== "drive" ? null : <ButlerRoleRow isButler={is} onPress={(to) => onOpen({ k: "role", nodeId, chatId: id, to })} />;
}
