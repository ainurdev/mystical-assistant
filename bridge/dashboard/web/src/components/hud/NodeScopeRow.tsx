import { ALL, HERE, type Scope } from "../../lib/nodescope";

/** The machine row, above Brand's cap while this machine has paired with another
 *  (lib/nodescope): ALL, then this machine, then each paired node. A pick puts the whole
 *  sidebar on that machine, as if you were using Mystical there: its projects, its
 *  workspaces in the cap below, its chats. A node that isn't answering keeps its button,
 *  dimmed: its chats listed here stay readable. */
export function NodeScopeRow({ scope, selfName, nodes, onPick }: {
  scope: Scope; selfName: string;
  nodes: { id: string; name: string; online?: boolean }[];
  onPick: (s: Scope) => void;
}) {
  const items: { id: Scope; label: string; title: string; kind?: "here" | "node"; offline?: boolean }[] = [
    { id: ALL, label: "All", title: "Every machine: all their chats and projects" },
    { id: HERE, label: selfName || "This machine", title: "This machine: its own chats, projects and workspaces", kind: "here" },
    ...nodes.map((n) => ({
      id: n.id, label: n.name, kind: "node" as const, offline: n.online === false,
      title: `${n.name}: its chats, projects and workspaces, as it has them${n.online === false ? " (not answering)" : ""}`,
    })),
  ];
  return (
    <div className="nodescope" role="radiogroup" aria-label="Machine">
      {items.map((it) => (
        <button key={it.id} type="button" role="radio" className="nsbtn" aria-checked={scope === it.id}
          data-kind={it.kind} data-offline={it.offline || undefined} title={it.title} onClick={() => onPick(it.id)}>
          {it.kind && <i className="nsdot" aria-hidden />}
          <span className="nsname">{it.label}</span>
        </button>
      ))}
    </div>
  );
}
