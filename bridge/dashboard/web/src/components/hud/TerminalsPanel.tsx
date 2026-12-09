/* TERMINALS: the right rail's list of every terminal open on this machine and the machines it
   paired with (bridge/terminals.py, through bridge/node_peer.py for a node's), and the way to
   open another. A terminal opens as a tab of the Main area (lib/itemtabs TermItem), which a
   row's drag puts in a split instead; closing that tab leaves the shell running, and only a
   row's × (asked first) or the shell's own exit (Ctrl+D, `exit`) ends it.

   NEW TERMINAL opens on the machine the open chat's work is on, in its project's folder (its
   branch's worktree) while the box under it is ticked, else in the home folder. With a machine
   paired, the list is grouped by machine and each group's + opens one there; a machine without
   the project opens it in its home folder and says so. Reads poll while the panel is shown, so
   a terminal ended anywhere leaves the list.

   Not here, on purpose: history (a terminal lives as long as the bridge runs it), renaming, and
   a terminal for a chat's helper: the user's terminals, not the agents'. */
import { useEffect, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Monitor, Plus, Server, SquareTerminal, X } from "lucide-react";
import { api, type TermInfo, type TermList } from "../../api";
import { code } from "../../lib/queries";
import { itemDrag } from "../../lib/itemdrag";
import { itemId } from "../../lib/itemtabs";
import { splitRemoteKey, type MergedProject, type NodeRemote } from "../../lib/nodes";
import { projectName, projectOn, shortWhere } from "../../lib/termtabs";
import { askConfirm } from "../ui/Ask";
import { TabKick } from "./TabKick";

const IN_PROJECT = "hud-term-in-project";

/** What a terminal's row and tab say: what runs in it now, else its shell. */
export const termTitle = (t: TermInfo | undefined) => t?.title || t?.shell || "terminal";

type Box = { node: string; name: string; local: boolean; list?: TermList; why?: string; can: boolean };

export function TerminalsPanel({ project, branch, merged, nodes, selfName, onOpen, onKilled, shown, tabbed }: {
  /** The open chat's project: this machine's path, or "@<node>/<its path there>" (lib/nodes). */
  project: string | null;
  /** Its branch, for its worktree (this machine's chats only). */
  branch?: string;
  merged: MergedProject[];
  /** The machines this one paired with. */
  nodes: NodeRemote[];
  selfName?: string;
  onOpen: (node: string, id: string, label: string) => void;
  onKilled: (node: string, id: string) => void;
  /** The terminal tab on screen, and every terminal that has a tab (item ids). */
  shown: string | null;
  tabbed: ReadonlySet<string>;
}) {
  const [inProject, setInProject] = useState(() => {
    try { return localStorage.getItem(IN_PROJECT) !== "0"; } catch { return true; }
  });
  useEffect(() => { try { localStorage.setItem(IN_PROJECT, inProject ? "1" : "0"); } catch { /* private mode */ } }, [inProject]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const localQ = useQuery(code.terminals({}));
  // Terminals need "work" access there (bridge/node_peer.py ALLOW); a node at "run" lists none.
  const reach = (n: NodeRemote) => n.online !== false && !n.refused && n.level !== "run";
  const nodeQs = useQueries({ queries: nodes.map((n) => ({ ...code.nodeTerminals({ id: n.id }), enabled: reach(n) })) });

  const boxes: Box[] = [
    { node: "", name: "This computer", local: true, list: localQ.data,
      why: localQ.isError ? "Couldn't read this computer's terminals." : localQ.data && localQ.data.v !== 2
        ? "The bridge running now is older than TERMINALS: restart it with ⟳ (above the changelog)." : undefined,
      can: localQ.data?.v === 2 },
    ...nodes.map((n, i): Box => {
      const q = nodeQs[i];
      const why = n.refused ? "It no longer knows this computer."
        : n.online === false ? "Offline."
        : n.level === "run" ? "Terminals there need work access."
        : q?.isError ? "Can't reach it."
        : q?.data && q.data.v !== 2 ? "Its Mystical is older than TERMINALS." : undefined;
      return { node: n.id, name: n.name, local: false, list: q?.data, why, can: !why && q?.data?.v === 2 };
    }),
  ];

  // NEW TERMINAL: the open chat's machine (lib/nodes remoteKey), this one when it has no other.
  const remote = project ? splitRemoteKey(project) : null;
  const chatNode = remote?.node ?? "";
  const main = boxes.find((b) => b.node === chatNode) ?? boxes[0];
  const grouped = nodes.length > 0;
  const name = project ? projectName(remote?.rel ?? project) : "";

  /** Where a new terminal on `node` opens: the project's folder there, else the home folder. */
  const placeOn = (node: string) => {
    const path = inProject ? projectOn(node, project, merged) : null;
    return path ? { project: path, ...(node === "" && !chatNode && branch ? { branch } : {}) } : { home: true as const };
  };

  async function open(box: Box) {
    if (busy || !box.can) return;
    setBusy(box.node || "local");
    setError("");
    try {
      const r = await api.openTerminal(box.node, placeOn(box.node));
      if (r.error || !r.id) setError(r.error || "Couldn't open a terminal.");
      else onOpen(box.node, r.id, r.shell || "terminal");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function kill(box: Box, t: TermInfo) {
    const where = t.where ? ` in ${t.where}` : "";
    const on = box.local ? "" : ` on ${box.name}`;
    if (!(await askConfirm(`Kill ${termTitle(t)}${where}${on}? Anything running in it stops.`, { ok: "Kill terminal", danger: true }))) return;
    try {
      const r = await api.killTerminal(box.node, t.id);
      if (!r.ok && r.error !== "no such terminal") { setError(r.error || "Couldn't kill it."); return; }
      onKilled(box.node, t.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const plusTitle = (box: Box) => {
    const where = inProject && project && !projectOn(box.node, project, merged)
      ? `, in its home folder: ${name} isn't there` : inProject && project ? `, in ${name}` : ", in its home folder";
    return `New terminal on ${box.local ? "this computer" : box.name}${where}`;
  };

  const rows = (box: Box) => {
    const list = box.list?.terminals ?? [];
    if (!list.length) return grouped && !box.why ? <div className="tp-none">No terminals</div> : null;
    return list.map((t) => {
      const id = itemId({ kind: "term", node: box.node, id: t.id });
      const title = termTitle(t);
      const where = shortWhere(t.where);
      return (
        <div key={t.id} className="trow tp-row" role="button" tabIndex={0}
          data-shown={id === shown ? "" : undefined} data-tab={tabbed.has(id) ? "" : undefined}
          title={`${title}${t.where ? ` · ${t.where}` : ""}${t.branch ? ` · ⎇ ${t.branch}` : ""}${t.by ? ` · opened from ${t.by}` : ""}\nClick to show it in a tab, or drag it into the Main area for a split`}
          onClick={() => onOpen(box.node, t.id, title)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(box.node, t.id, title); } }}
          // Dragged into the Main area: a pane of the tab on screen (lib/itemdrag).
          onPointerDown={(e) => { if (!(e.target as Element).closest("button")) itemDrag(e, { kind: "term", node: box.node, id: t.id }, title); }}>
          <SquareTerminal size={14} strokeWidth={1.8} className="tp-ico" aria-hidden />
          <b>{title}</b>
          <span className="tp-where">{where}</span>
          {t.venv && <span className="tp-tag" title={`${t.venv} is activated in this shell`}>{t.venv}</span>}
          {t.by && <span className="tp-tag" title={`Opened from ${t.by}`}>{t.by}</span>}
          <button type="button" className="gp-ib tp-kill" title="Kill this terminal" aria-label={`Kill ${title}`}
            onClick={(e) => { e.stopPropagation(); void kill(box, t); }}>
            <X size={13} strokeWidth={2} aria-hidden />
          </button>
        </div>
      );
    });
  };

  const total = boxes.reduce((n, b) => n + (b.list?.terminals.length ?? 0), 0);
  return (
    <div className="panel gp" style={{ border: "1px solid color-mix(in srgb, var(--acc) 16%, transparent)", background: "color-mix(in srgb, var(--panel) 86%, transparent)", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <TabKick name="TERMINALS" chip={total ? <span className="tp-count">{total}</span> : undefined} />
      <div className="tp-head">
        <button type="button" className="tp-new" disabled={!main.can || !!busy} onClick={() => void open(main)}
          title={main.can ? plusTitle(main) : main.why}>
          <Plus size={13} strokeWidth={2.4} aria-hidden /><span className="caps">{busy ? "Opening…" : "New terminal"}</span>
          {!main.local && <span className="tp-on">on {main.name}</span>}
        </button>
        <label className="tp-check" title={inProject ? "Unticked, a new terminal opens in the home folder" : "Ticked, a new terminal opens in the open chat's project"}>
          <input type="checkbox" checked={inProject} onChange={(e) => setInProject(e.target.checked)} />
          <span>Open in the project folder</span>
          <em>{inProject && name ? <>{name}{branch && !chatNode ? <i> ⎇ {branch}</i> : null}</> : "~ the home folder"}</em>
        </label>
        {error && (
          <div className="tp-err" role="alert">
            <span>{error}</span>
            <button type="button" className="gp-ib" aria-label="Dismiss" onClick={() => setError("")}><X size={12} strokeWidth={2} aria-hidden /></button>
          </div>
        )}
      </div>
      <div className="mscroll tp-list">
        {boxes.map((box) => (!grouped && !box.local ? null : (
          <section key={box.node || "local"} className="tp-box">
            {grouped && (
              <div className="tp-mach" data-away={box.local ? undefined : ""}>
                {box.local ? <Monitor size={12} strokeWidth={2} aria-hidden /> : <Server size={12} strokeWidth={2} aria-hidden />}
                <b className="caps" title={box.local ? selfName : undefined}>{box.name}</b>
                {box.list?.terminals.length ? <span className="tp-n">{box.list.terminals.length}</span> : null}
                <button type="button" className="gp-ib" disabled={!box.can || !!busy} onClick={() => void open(box)}
                  title={box.can ? plusTitle(box) : box.why} aria-label={`New terminal on ${box.name}`}>
                  <Plus size={13} strokeWidth={2.2} aria-hidden />
                </button>
              </div>
            )}
            {box.why && <div className="tp-none" data-why="">{box.why}</div>}
            {rows(box)}
          </section>
        )))}
        {!grouped && !total && !boxes[0].why && (
          <div className="tp-empty">No terminals open. A terminal stays open when you close its tab, until you kill it here or exit its shell.</div>
        )}
      </div>
    </div>
  );
}
