/* PROJECT ▸ Views (bridge/saved_views.py): a search over names and descriptions with a kind
 * filter, every view this chat drew (saved or not, SAVE on the unsaved), and the views saved in
 * the project, each with its description on a full row, the chat it was saved from, and Send to
 * Telegram, Export and Remove.
 *
 * Nothing here draws a view at full size: a click opens it in a main-area tab (ItemPanes
 * ViewPane, which pans and zooms a big diagram), a saved one by its id and an unsaved one by
 * `seq:<n>`. Send and Export need the view drawn to make a picture, so they mount it out of
 * sight for the one action (DataView `run`) and take it down when it's done. */
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight } from "lucide-react";
import type { DataEv } from "../../lib/dataview";
import { openItemTab } from "../../lib/itemtabs";
import { searchViews } from "../../lib/projectpane";
import { removeView, saveView, type SavedView } from "../../lib/readapi";
import { ChatImagesScope } from "../../lib/chatimages";
import { DataView } from "../DataView";
import { Find, Menu, ViewThumb } from "./bits";
import { errorOf, rereadViews, savedAt, shortDate, useDrawn, useSaved, useViewsEvent } from "./data";
import { useAnchor, type Anchor } from "./ProjectPanel";

const KINDS = [["", "All kinds"], ["chart", "Charts"], ["table", "Tables"], ["diagram", "Diagrams"], ["kanban", "Boards"], ["stats", "Stats"], ["diff", "Diffs"]] as const;
const KIND_WORD: Record<string, string> = { chart: "chart", table: "sheet", diagram: "diagram", kanban: "board", stats: "stats", diff: "diff" };
const EXPORTS = ["PNG image", "PDF", "Excel (.xlsx)", "CSV"];

export function ViewsPage({ chat, bar, anchor, onOpenChat }: {
  chat: string | null; project: string | null; bar: (a?: ReactNode) => ReactNode; anchor: Anchor; onOpenChat: (id: string) => void;
}) {
  useViewsEvent();
  const saved = useSaved(chat);
  const drawn = useDrawn(chat, 10000);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [said, setSaid] = useState<{ id: string; text: string } | null>(null);
  const [doing, setDoing] = useState<{ id: string; ev: DataEv; label: string } | null>(null);
  const [menu, setMenu] = useState<{ id: string; ev: DataEv; at: DOMRect } | null>(null);
  const [sure, setSure] = useState("");
  const chatRef = useAnchor(anchor, !!drawn.data);
  const mine = searchViews(drawn.data?.views ?? [], q, kind);
  const kept = searchViews(saved.data?.views ?? [], q, kind);
  const keptHere = (drawn.data?.views ?? []).filter((v) => v.saved).length;
  if (!chat) return <>{bar()}<div className="pj-body"><p className="dg-empty pj-pad">Open a chat in a project to see its views.</p></div></>;

  const tell = (id: string, text: string) => { setSaid({ id, text }); window.setTimeout(() => setSaid((s) => (s?.text === text ? null : s)), 4000); };
  const openSaved = (v: SavedView) => openItemTab({ kind: "view", session: chat, id: v.id }, v.view.title);
  const save = async (seq: number, ev: DataEv) => {
    try { await saveView(chat, ev); rereadViews(); tell(`seq:${seq}`, "Saved to this project's views"); }
    catch (e) { tell(`seq:${seq}`, errorOf(e)); }
  };
  const remove = (id: string) => { removeView(chat, id).then(() => { setSure(""); rereadViews(); }, (e) => tell(id, errorOf(e))); };
  const act = (id: string, ev: DataEv, label: string) => { setSaid({ id, text: label === "Send to Telegram" ? "Sending…" : "Drawing…" }); setDoing({ id, ev, label }); };

  return (
    <>
      {bar()}
      <div className="pj-tools pj-tools-row">
        <Find value={q} onChange={setQ} placeholder="Search views" />
        <select className="pj-select" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className="pj-body mscroll">
        {(drawn.data?.views.length ?? 0) > 0 ? (
          <section ref={chatRef} className="pj-card pj-chat" aria-label="In this chat">
            <header className="pj-card-h"><span className="pj-k">In this chat</span><span className="pj-quiet">{drawn.data!.views.length} drawn · {keptHere} saved</span></header>
            {mine.length ? (
              <div className="pj-strip">
                {mine.map((d) => (
                  <div key={d.seq} className="pj-tile" role="button" tabIndex={0} title={d.view.title}
                    onClick={() => openItemTab({ kind: "view", session: chat, id: d.saved || `seq:${d.seq}` }, d.view.title)}
                    onKeyDown={(e) => { if (e.key === "Enter") openItemTab({ kind: "view", session: chat, id: d.saved || `seq:${d.seq}` }, d.view.title); }}>
                    <ViewThumb kind={d.view.view} />
                    {!d.saved ? <button type="button" className="pj-save" onClick={(e) => { e.stopPropagation(); void save(d.seq, d.view); }}>SAVE</button> : null}
                    <b>{d.view.title || "Untitled"}</b>
                    <small>{said?.id === `seq:${d.seq}` ? said.text : `${KIND_WORD[d.view.view] ?? d.view.view} · ${d.saved ? "saved" : shortDate(d.at)}`}</small>
                  </div>
                ))}
              </div>
            ) : <p className="pj-quiet">None of them matches.</p>}
          </section>
        ) : anchor === "chat" && drawn.data ? <p ref={chatRef as never} className="pj-quiet pj-pad">This chat hasn't drawn a view.</p> : null}
        {drawn.error ? <p className="ds-err pj-pad" role="alert">{errorOf(drawn.error)}</p> : null}
        <section aria-label="Saved in this project">
          <h4 className="pj-gh">Saved in this project<span>{saved.data?.views.length ?? ""}</span></h4>
          {saved.error ? <p className="ds-err pj-pad" role="alert">{errorOf(saved.error)}</p> : null}
          {saved.data && !saved.data.views.length ? <p className="dg-empty pj-pad">Nothing kept for this project yet. Press SAVE on a chart, sheet, board or diagram in a chat.</p> : null}
          {saved.data?.views.length && !kept.length ? <p className="dg-empty pj-pad">No saved view matches.</p> : null}
          <ul className="pj-rows">
            {kept.map((v) => (
              <li key={v.id} className="pj-item">
                <button type="button" className="pj-item-b" onClick={() => openSaved(v)} title={`Open ${v.view.title} in a tab`}>
                  <ViewThumb kind={v.view.view} />
                  <span className="pj-item-h">
                    <b>{v.view.title || "Untitled"}</b>
                    <small>{[KIND_WORD[v.view.view] ?? v.view.view, shortDate(savedAt(v.id))].filter(Boolean).join(" · ")}</small>
                  </span>
                  <ArrowUpRight size={13} className="pj-item-go" aria-hidden />
                </button>
                {v.view.caption ? <p className="pj-item-d">{v.view.caption}</p> : null}
                {v.session && v.chat !== null && v.chat !== undefined ? (
                  <button type="button" className="pj-from" onClick={() => onOpenChat(v.session!)}>Saved from <b>{v.session === chat ? "this chat" : v.chat || "an untitled chat"}</b><ArrowUpRight size={11} aria-hidden /></button>
                ) : null}
                <div className="pj-acts">
                  <button type="button" className="pj-link" onClick={() => act(v.id, v.view, "Send to Telegram")}>Send to Telegram</button>
                  <button type="button" className="pj-link" aria-haspopup="menu" onClick={(e) => setMenu({ id: v.id, ev: v.view, at: e.currentTarget.getBoundingClientRect() })}>Export ▾</button>
                  {sure === v.id ? <button type="button" className="pj-link" data-danger="" onClick={() => remove(v.id)}>Really remove</button>
                    : <button type="button" className="pj-link" onClick={() => setSure(v.id)}>Remove</button>}
                  {said?.id === v.id ? <span className="pj-said" role="status">{said.text}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {menu ? <Menu at={menu.at} onClose={() => setMenu(null)} items={EXPORTS.map((label) => ({ label, run: () => act(menu.id, menu.ev, label) }))} /> : null}
      {doing ? createPortal(
        <div className="pj-offstage" aria-hidden>
          <ChatImagesScope session={chat}>
            <DataView key={`${doing.id}${doing.label}`} ev={doing.ev} inTab run={{ label: doing.label, done: (text) => { tell(doing.id, text); setDoing(null); } }} />
          </ChatImagesScope>
        </div>, document.body) : null}
    </>
  );
}
