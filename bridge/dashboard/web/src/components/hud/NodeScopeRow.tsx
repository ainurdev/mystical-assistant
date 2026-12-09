import { ALL, HERE, type Scope } from "../../lib/nodescope";

/** The machine row, above Brand's cap while this machine has paired with another
 *  (lib/nodescope): ALL, then this machine, then each paired node. A pick puts the whole
 *  sidebar on that machine, as if you were using Mystical there: its projects, its
 *  workspaces in the cap below, its chats.
 *
 *  Each node says whether it answers, in words as well as colour: a hollow dot at 70%
 *  opacity alone went unnoticed. Online is a green dot; a node not answering gets a red
 *  ring and OFFLINE; one that removed this device gets REMOVED; one not asked yet (the
 *  first poll) a grey dot. It keeps its button either way: its chats listed here stay
 *  readable. */
/** Read by a screen reader, not drawn. */
const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

export type NodeState = "online" | "offline" | "removed" | "unknown";

export function NodeScopeRow({ scope, selfName, nodes, onPick }: {
  scope: Scope; selfName: string;
  nodes: { id: string; name: string; state: NodeState }[];
  onPick: (s: Scope) => void;
}) {
  const WORD: Record<NodeState, string> = {
    online: "online", offline: "not answering", removed: "removed this device", unknown: "checking…",
  };
  const items: { id: Scope; label: string; title: string; kind?: "here" | "node"; state?: NodeState }[] = [
    { id: ALL, label: "All", title: "Every machine: all their chats and projects" },
    { id: HERE, label: selfName || "This machine", title: "This machine: its own chats, projects and workspaces", kind: "here" },
    ...nodes.map((n) => ({
      id: n.id, label: n.name, kind: "node" as const, state: n.state,
      title: `${n.name} (${WORD[n.state]}): its chats, projects and workspaces, as it has them`,
    })),
  ];
  return (
    <div className="nodescope" role="radiogroup" aria-label="Machine">
      {items.map((it) => (
        <button key={it.id} type="button" role="radio" className="nsbtn" aria-checked={scope === it.id}
          data-kind={it.kind} data-state={it.state} title={it.title} onClick={() => onPick(it.id)}>
          {it.kind && <i className="nsdot" aria-hidden />}
          <span className="nsname">{it.label}</span>
          {(it.state === "offline" || it.state === "removed") && <span className="nsstate caps">{it.state}</span>}
          {it.state && it.state !== "online" && <span style={HIDDEN}>, {WORD[it.state]}</span>}
        </button>
      ))}
    </div>
  );
}
