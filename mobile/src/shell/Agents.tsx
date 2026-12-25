/* What the app adds for agents, on pages of their own: Agent Tools, Plugins, and the accounts of a desktop. One page at a
   time for one desktop, over everything. It is gone for good once that desktop is unpaired. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChatRef } from "../../../shared/tools/index.ts";
import type { ProvidersBook } from "../../../shared/providers/index.ts";
import { Go } from "../chatManagement";
import { useStore, type PhoneControls } from "../controls";
import { ProvidersPage } from "../providers";
import type { ChatContext, Machine } from "../sidebar";
import { AgentToolsPage, PluginsPage, type AgentTools } from "../tools";
import { chatRefOf } from "./agentTools.ts";

export type AgentPanel = { nodeId: string } & ({ k: "tools"; chat?: ChatRef } | { k: "plugins" } | { k: "providers" });
export interface Panels { now: AgentPanel | null; on: boolean; open: (p: AgentPanel) => void; close: () => void; /** Closes this one first: an iPhone shows one page at a time. */ then: (go: () => void) => void }
const GONE_MS = 400;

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

export function AgentPanels({ panels, tools, providers, machines, nameAt, onProfiles }: { panels: Panels; tools: AgentTools; providers: ProvidersBook; machines: readonly Machine[]; nameAt: (nodeId: string) => string; onProfiles: (nodeId: string) => void }) {
  const { now, on, open, close, then } = panels, nodeId = now?.nodeId ?? "";
  const cut = useSyncExternalStore(tools.subscribe, () => tools.cut(nodeId));
  if (!now) return null;
  const desktop = nameAt(nodeId);
  // It stays while it is shut, so that a change which ends meanwhile is told when it is opened again.
  if (now.k === "tools") return <AgentToolsPage client={tools.at(nodeId)} desktop={desktop} cut={cut} chat={now.chat} open={on} onClose={close} onPlugins={() => then(() => open({ k: "plugins", nodeId }))} />;
  if (now.k === "providers") {
    // Closed it is gone, and with it every review: opening it reads anew.
    const machine = on ? machines.find((m) => m.id === nodeId) : undefined;
    return machine ? <ProvidersPage key={nodeId} machine={machine} book={providers} links={{ profiles: (id) => then(() => onProfiles(id)) }} onClose={close} /> : null;
  }
  return <PluginsPage desktop={desktop} open={on} onClose={close} />;
}

/** Under a chat's "Manage chat". Only at full access, and only once the desktop's list said what kind of chat it is. */
export function ToolsRow({ at, controls, onOpen }: { at: ChatContext; controls: PhoneControls; onOpen: (p: AgentPanel) => void }) {
  const { machine: nodeId, id } = at.ref, row = useStore(controls.rowOf(nodeId, id)), chat = row && chatRefOf(row);
  return chat && <Go icon="puzzle" label="Agent Tools" sub="The rules that count in this chat, and what agents share" onPress={() => onOpen({ k: "tools", nodeId, chat })} />;
}
