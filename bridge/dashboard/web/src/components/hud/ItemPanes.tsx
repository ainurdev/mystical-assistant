/* What an item tab (lib/itemtabs) shows in the Main area, in place of the chat:
 * a file in the editor, alone (EditorTab `single`: FILES in the rail is its
 * explorer, the strip its tabs); a document beside your comments on it (DocsPanel
 * DocTab); a commit told in full (CommitTab); a design board (DesignPane, as the
 * chat's side view draws it); a chart, table or diagram (DataView, as EXPAND
 * draws it, read back from the project's saved views); a picture; a terminal
 * (XtermPane, TERMINALS' rows), whose tab closes itself when its shell ends.
 * A terminal unmounted (past the cap, or a reload) shows its screen again from
 * the bridge's replay when it comes back. A sub-agent's run (AgentRunPane), as the
 * chat draws a turn. An automation's editor, or the New automation tab (AutoTab),
 * whose draft lives in lib/autos so it outlives this pane. A chat's review report (CouncilPanel, GIT ▸ Review's Full
 * report), drawn by App through `councilTab`, since its pushes and sends need the
 * chat's project, branch and composer.
 *
 * Every item tab this window has shown stays mounted, hidden while another tab
 * is up, so what you were doing survives switching tabs: an edit you haven't
 * saved, a board's page, tool and comments, a diagram's pan and zoom, a table's
 * filter and sort, a commit's open files. App caps how many (the oldest shown
 * goes first). A line asked for again (FILES' search, a hit in a file already
 * open) goes to the mounted editor through its bus rather than remounting it. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useKeepScroll } from "../../lib/keepscroll";
import { useQuery } from "@tanstack/react-query";
import { itemOf } from "../../lib/itemtabs";
import { ChatImagesScope } from "../../lib/chatimages";
import { chatViews, listViews } from "../../lib/readapi";
import { DocTab, type DocSend } from "../DocsPanel";
import { DesignPane } from "../DesignPane";
import { DataView } from "../DataView";
import { InspectionPane } from "./InspectionPane";
import { CommitTab } from "./CommitTab";
import { AgentRunPane } from "../AgentRun";
import { AutoTab } from "../AutoTab";
import type { HudSettings } from "../../lib/theme";
import { EditorTab } from "./EditorTab";
import { XtermPane } from "./XtermPane";
import { code, main, reread } from "../../lib/queries";

export type Jump = { line?: number; mode?: "changes"; n: number };

function FilePane({ id, project, branch, path, jump, edited, onOpenOther, onAsk }: {
  id: string; project: string; branch?: string; path: string; jump?: Jump; edited?: Set<string>;
  onOpenOther: (path: string, line?: number) => void; onAsk?: (text: string, close?: boolean) => void;
}) {
  const bus = useRef<{ palette?: () => void; goto?: (path: string, line?: number) => void }>({});
  const first = useRef(jump);
  const seen = useRef(jump?.n ?? 0);
  useEffect(() => {
    if (!jump || jump.n === seen.current) return;
    seen.current = jump.n;
    bus.current.goto?.(path, jump.line);
  }, [jump, path]);
  return (
    <EditorTab key={id} single project={project} branch={branch ?? ""} initialFile={path} initialLine={first.current?.line}
      initialMode={first.current?.mode} bus={bus} edited={edited} onAsk={onAsk} onOpenOther={onOpenOther} />
  );
}

/** A saved view, read back by its id from the chat's project (bridge/saved_views). An id
 *  `seq:<n>` is a view the chat drew and nobody saved (PROJECT ▸ Views' In this chat), read
 *  back from the chat by the seq that names it there. */
function ViewPane({ session, id }: { session: string; id: string }) {
  if (id.startsWith("seq:")) return <DrawnPane session={session} seq={Number(id.slice(4))} />;
  return <SavedPane session={session} id={id} />;
}

function DrawnPane({ session, seq }: { session: string; seq: number }) {
  const q = useQuery({ queryKey: ["chat-views", session], queryFn: () => chatViews(session) });
  const d = q.data?.views.find((x) => x.seq === seq);
  if (q.isPending) return <div className="ct-note">Reading the view…</div>;
  if (q.isError) return <div className="ct-note">Couldn't read the chat's views: {q.error.message}</div>;
  if (!d) return <div className="ct-note">This view isn't in the chat any more.</div>;
  return <DataView ev={d.view} savedId={d.saved || undefined} inTab />;
}

function SavedPane({ session, id }: { session: string; id: string }) {
  const q = useQuery({ queryKey: ["saved-views", session], queryFn: () => listViews(session) });
  const v = q.data?.views.find((x) => x.id === id)?.view;
  if (q.isPending) return <div className="ct-note">Reading the view…</div>;
  if (q.isError) return <div className="ct-note">Couldn't read the project's views: {q.error.message}</div>;
  if (!v) return <div className="ct-note">This view was removed from the project's saved views.</div>;
  return <DataView ev={v} savedId={id} inTab />;
}

/** A picture, fit to the pane; a click shows it at its own size, scrolling. */
function ImagePane({ src, name }: { src: string; name?: string }) {
  const [fit, setFit] = useState(true);
  const [size, setSize] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <div className="it-img">
      <div className="it-img-bar">
        <b title={name ?? src}>{name ?? src.split(/[/?=]/).filter(Boolean).pop()}</b>
        {size ? <span>{size}</span> : null}
        <span className="ct-grow" />
        <button type="button" className="ct-btn" onClick={() => setFit((f) => !f)}>{fit ? "Actual size" : "Fit"}</button>
        <a className="ct-btn" href={src} target="_blank" rel="noreferrer" style={{ display: "inline-grid", placeItems: "center", textDecoration: "none" }}>Open</a>
      </div>
      <div className="it-img-stage" data-fit={fit || undefined}>
        {bad ? <p className="ct-note">This picture is gone (uploads are cleared after a while).</p>
          : <img src={src} alt={name ?? ""} onClick={() => setFit((f) => !f)} onError={() => setBad(true)}
              onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />}
      </div>
    </div>
  );
}

/** A terminal: its shell's own screen. Closing the tab leaves the shell running (TERMINALS ends
 *  it); the shell ending closes the tab, and its list is read again at once. */
function TermPane({ node, id, shown, focus, onEnded }: { node: string; id: string; shown: boolean; focus: boolean; onEnded: () => void }) {
  const machine = useQuery({ ...main.nodes(), enabled: !!node, select: (d) => d.remotes.find((r) => r.id === node)?.name }).data;
  return (
    <div className="it-term">
      <div className="it-term-box">
        <XtermPane id={id} node={node} machine={machine} active={shown} focus={focus}
          onEnded={() => { void reread([node ? code.nodeTerminals.route : code.terminals.route]); onEnded(); }} />
      </div>
    </div>
  );
}

/** One item's box: hidden while another tab of its pane shows, its scroll kept for when it's back (lib/keepscroll). */
function PaneBox({ hidden, kind, style, split, onPress, children }: {
  hidden: boolean; kind: string; style?: CSSProperties; split: boolean; onPress?: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useKeepScroll(ref, !hidden);
  return (
    <div ref={ref} className="mtab-pane" hidden={hidden} data-kind={kind} style={style}
      data-split={split ? "" : undefined} onPointerDownCapture={onPress}>
      {children}
    </div>
  );
}

export function ItemPanes({ ids, active, jumps, hud, editedIn, onOpenFile, onAsk, sendDocFor, designSend, councilTab, onClose, place, onFocusPane }: {
  ids: string[]; active: string | null; jumps: Record<string, Jump>;
  /** How the chat is drawn: a sub-agent's run reads it, as the transcript does. */
  hud?: HudSettings;
  /** This session's writes, for the project they're in (✦ in the editor). */
  editedIn: (project: string) => Set<string> | undefined;
  onOpenFile: (project: string, branch: string | undefined, path: string, line?: number) => void;
  onAsk?: (text: string, close?: boolean) => void;
  /** Sending a document read through this chat to a teammate, while there's someone to send to. */
  sendDocFor?: (session: string) => DocSend | undefined;
  /** A board's feedback, into the chat it belongs to. */
  designSend: (session: string, text: string) => void;
  /** A chat's review report, in full (CouncilPanel). */
  councilTab?: (session: string) => ReactNode;
  onClose: (id: string) => void;
  /** In a split tab (lib/splits): where each pane sits, or null for one not on screen. Absent: one at a time, `active`. */
  place?: (id: string) => CSSProperties | null;
  /** A press inside a pane of a split makes it the one you're working in. */
  onFocusPane?: (id: string) => void;
}) {
  return (
    <>
      {ids.map((id) => {
        const it = itemOf(id);
        if (!it) return null;
        const at = place?.(id);
        return (
          <PaneBox key={id} hidden={place ? !at : id !== active} kind={it.kind} style={at ?? undefined}
            split={!!place} onPress={place && id !== active ? () => onFocusPane?.(id) : undefined}>
            {it.kind === "file" ? (
              <FilePane id={id} project={it.project} branch={it.branch} path={it.path} jump={jumps[id]} edited={editedIn(it.project)}
                onOpenOther={(p, line) => onOpenFile(it.project, it.branch, p, line)} onAsk={onAsk} />
            ) : it.kind === "inspect" ? (
              <InspectionPane file={it} visible={place ? !!at : id === active} />
            ) : it.kind === "doc" ? (
              <DocTab session={it.session} docKey={it.key} onSend={sendDocFor?.(it.session)} />
            ) : it.kind === "commit" ? (
              <CommitTab project={it.project} branch={it.branch} sha={it.sha} />
            ) : it.kind === "design" ? (
              <ChatImagesScope session={it.session}>
                <DesignPane board={it.board} inTab onClose={() => onClose(id)} onSend={(text) => designSend(it.session, text)} />
              </ChatImagesScope>
            ) : it.kind === "view" ? (
              <ChatImagesScope session={it.session}><ViewPane session={it.session} id={it.id} /></ChatImagesScope>
            ) : it.kind === "agent" ? (
              <ChatImagesScope session={it.session}><AgentRunPane sessionId={it.session} agentKey={it.agent} hud={hud} /></ChatImagesScope>
            ) : it.kind === "auto" ? (
              <AutoTab id={it.id} onClose={() => onClose(id)} />
            ) : it.kind === "council" ? (
              <div className="rv-tab">{councilTab?.(it.session)}</div>
            ) : it.kind === "term" ? (
              <TermPane node={it.node} id={it.id} shown={place ? !!at : id === active} focus={id === active} onEnded={() => onClose(id)} />
            ) : (
              <ImagePane src={it.src} name={it.name} />
            )}
          </PaneBox>
        );
      })}
    </>
  );
}
