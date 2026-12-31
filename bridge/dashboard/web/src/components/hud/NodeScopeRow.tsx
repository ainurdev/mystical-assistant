import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ALL, HERE, type Scope } from "../../lib/nodescope";
import { reading, type NodeState, type Reading } from "../../lib/nodevitals";
import { rail } from "../../lib/queries";
import { AllCard, MachineCard, NodeRing, type Machine } from "./NodeVitals";

/** The machine row, above Brand's cap while this machine has paired with another
 *  (lib/nodescope): ALL, then this machine, then each paired node. A pick puts the whole
 *  sidebar on that machine, as if you were using Mystical there: its projects, its
 *  workspaces in the cap below, its chats.
 *
 *  Each machine leads with a ring that fills with how busy it is (lib/nodevitals), the number
 *  inside. A node not answering, or one that removed this device, has a red ring with a cross:
 *  a hollow one alone went unnoticed, and the word OFFLINE left its name one letter. It keeps
 *  its button either way: its chats listed here stay readable.
 *
 *  Pointing at a machine, tabbing to it or tapping it opens its card (NodeVitals); All opens
 *  one table of them all. The card hangs from the page, because the row scrolls and would clip
 *  it. The reads live here, not in App, so a tick redraws the row alone. */

/** Read by a screen reader, not drawn. */
const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;
const OPEN_MS = 120, CLOSE_MS = 250;   // a pointer crossing the row opens nothing; one going to the card gets there
const CARD = "node-card";

const words = (got: Reading): string => got.kind === "vitals" ? `${got.busy}% busy`
  : { wait: "checking…", none: "online, no readings", offline: "not answering", removed: "doesn't let this machine in" }[got.kind];

export function NodeScopeRow({ scope, selfName, nodes, onPick }: {
  scope: Scope; selfName: string;
  /** `why`: its own words, when it answers and refuses this machine for another reason than having removed it. */
  nodes: { id: string; name: string; state: NodeState; why?: string }[];
  onPick: (s: Scope) => void;
}) {
  const here = useQuery(rail.sysinfo());
  const there = useQueries({ queries: nodes.map((n) => ({ ...rail.nodeSysinfo({ id: n.id }), enabled: n.state === "online" })) });
  const machines: Machine[] = [
    { id: HERE, name: selfName || "This machine", here: true, got: reading("online", here.data, here.isError) },
    ...nodes.map((n, i) => ({ id: n.id, name: n.name, why: n.why, got: reading(n.state, there[i]?.data, !!there[i]?.isError) })),
  ];

  const row = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null), timer = useRef(0);
  const [open, setOpen] = useState<{ id: Scope; left: number; top: number } | null>(null);
  const show = (id: Scope | null) => {
    clearTimeout(timer.current);
    const at = id && row.current?.getBoundingClientRect();
    setOpen(at ? { id: id!, left: at.left + 8, top: at.bottom + 4 } : null);
  };
  const soon = (id: Scope | null) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => show(id), id === null ? CLOSE_MS : open ? 0 : OPEN_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => t instanceof Node && (row.current?.contains(t) || card.current?.contains(t));
    const away = (e: PointerEvent) => { if (!inside(e.target)) show(null); };
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']");
      if (e.key !== "Escape" || typing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.stopPropagation();
      show(null);
    };
    const moved = () => show(null);
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", moved);
    };
  }, [open]);

  const shown = open && machines.find((m) => m.id === open.id);
  const button = (id: Scope, name: string, m?: Machine) => (
    <button key={id} type="button" role="radio" className="nsbtn" aria-checked={scope === id} data-state={m?.got.kind}
      data-short={[...name].length < 9 || undefined} data-open={open?.id === id || undefined}
      aria-describedby={open?.id === id ? CARD : undefined}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") soon(id); }} onPointerLeave={(e) => { if (e.pointerType === "mouse") soon(null); }}
      onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) show(id); }} onBlur={() => { if (!card.current?.matches(":hover")) soon(null); }}
      onClick={() => { onPick(id); show(id); }}>
      {m && <NodeRing got={m.got} />}
      {/* Its own direction, so a Persian name is cut at its end, not its start. */}
      <span className="nsname" dir="auto">{name}</span>
      {m && <span style={HIDDEN}>, {words(m.got)}</span>}
    </button>
  );
  return (
    <div className="nodescope" role="radiogroup" aria-label="Machine" ref={row}>
      {button(ALL, "All")}
      {machines.map((m) => button(m.id, m.name, m))}
      {open && (open.id === ALL || shown) && createPortal(
        <div ref={card} id={CARD} role="tooltip" className="nodecard" data-wide={open.id === ALL || undefined}
          style={{ left: open.left, top: open.top, maxHeight: `calc(100vh - ${open.top + 8}px)` }}
          onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={(e) => { if (e.pointerType === "mouse") soon(null); }}>
          {shown ? <MachineCard m={shown} /> : <AllCard machines={machines} />}
        </div>, document.body)}
    </div>
  );
}
