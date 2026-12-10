import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookMarked, BookOpen, Compass, FileText, Folder, History, ListChecks, MessageSquare, Package, Pencil, Scale, Send, Trash2 } from "lucide-react";
import { docParts, outlinePrompt, writePrompt, type DocPage } from "../lib/docparts";
import { docsOf, search, sections, shelvesIn, SHELVES, type Doc, type FoundDoc, type Shelf } from "../lib/docshelf";
import { designCall, docsRead, useRefSession } from "../lib/readapi";
import { ago } from "../lib/surfaces";
import { isMac } from "../lib/shortcuts";
import { DataView } from "./DataView";
import { Dialog } from "./DesignSystem";
import { Markdown } from "./Markdown";
import { PanelTabs } from "./hud/PanelTabs";
import { TabKick } from "./hud/TabKick";

/* The Docs tab (bridge/project_docs.py): a project's documents on shelves by
 * what they are for (lib/docshelf: Wiki, Guides, Specs, Plans, Decisions,
 * Changes, Releases, Other), as tabs in the Tab strip's look (PanelTabs), each
 * document shown by its own title with its file and folder under it, what its
 * first paragraph says, and when it last changed. One search runs across every
 * shelf. Nothing is written unless you ask, and a document nobody generated
 * says once, on its shelf, that it hasn't been checked against the code.
 *
 * You can comment on any document, on a passage you select in it or on the
 * whole: your notes, kept on the bridge in the project's .mystical (never in
 * git, project_docs.doc_comments). NOTES lists them all. With Rivendell's team
 * on (App passes onSend), a comment goes to a teammate with the document it's
 * on (team.py, kind "file", the comment as its note), and remembers who it went to.
 *
 * Asking for pages goes to the chat you're in, so you can watch and steer it.
 * The Mini App keeps the earlier one-list Docs tab (miniapp/web/src/components/DocsPanel.tsx).
 * The dashboard's PROJECT ▸ Docs page (components/project/DocsPage.tsx) is built from the parts
 * exported here; DocTab is what a document opens in. */

export type Gen = { title: string; folder: string; hidden: boolean; pages: DocPage[] };
export type Listing = { found: FoundDoc[]; generated: Gen | null };
export type DocComment = { id: string; doc: string; text: string; quote: string; at: number; edited?: number; sent: { to: string; name: string; at: number }[] };
export type Tab = Shelf | "notes";

export const ICON: Record<Tab, React.ReactNode> = {
  wiki: <BookMarked size={13} strokeWidth={1.8} />, guides: <Compass size={13} strokeWidth={1.8} />, specs: <FileText size={13} strokeWidth={1.8} />,
  plans: <ListChecks size={13} strokeWidth={1.8} />, decisions: <Scale size={13} strokeWidth={1.8} />, changes: <History size={13} strokeWidth={1.8} />,
  releases: <Package size={13} strokeWidth={1.8} />, other: <Folder size={13} strokeWidth={1.8} />, notes: <MessageSquare size={13} strokeWidth={1.8} />,
};
const TAB_KEY = "hud-docs-shelf";
const errorOf = (e: unknown) => (e instanceof Error ? e.message : "That didn't work.");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Send a document to a teammate with a note; `done` hears who it went to. */
export type DocSend = (path: string, note: string, done: (to: { id: string; name: string }) => void) => void;

export function useComments(session: string | null) {
  const qc = useQueryClient();
  const key = ["doc-comments", session] as const;
  const q = useQuery({ queryKey: key, queryFn: () => designCall<{ comments: DocComment[] }>(session ?? "", "doc-comments"), enabled: !!session, refetchInterval: 15000 });
  const change = async (body: Record<string, unknown>) => {
    const r = await designCall<{ comments: DocComment[] }>(session ?? "", "doc-comments", body);
    qc.setQueryData(key, r);
    return r;
  };
  return { comments: q.data?.comments ?? [], error: q.error ? errorOf(q.error) : "", change };
}

export function DocsPanel({ onAsk, onSend, onOpenDoc }: { onAsk?: (text: string) => void; onSend?: DocSend;
  /** Open a document in a Main-area tab of its own (App); without it, a dialog. */
  onOpenDoc?: (session: string, doc: Doc) => void }) {
  const session = useRefSession();
  // The agent writes pages as you watch, so the contents keep up.
  const q = useQuery({ ...docsRead<Listing>(session ?? ""), refetchInterval: 6000, enabled: !!session });
  const data = q.data ?? null;
  const error = q.error ? errorOf(q.error) : "";
  const notes = useComments(session);
  const [open, setOpenState] = useState<Doc | null>(null);
  const setOpen = (d: Doc | null) => { if (d && onOpenDoc && session) onOpenDoc(session, d); else setOpenState(d); };
  const [choosing, setChoosing] = useState(false);
  const [said, setSaid] = useState("");
  const [find, setFind] = useState("");
  const [tab, setTabState] = useState<Tab>(() => { try { return (localStorage.getItem(TAB_KEY) as Tab) || "guides"; } catch { return "guides"; } });
  const setTab = (t: Tab) => { setTabState(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* private mode */ } };
  const ask = (text: string, note: string) => { onAsk?.(text); setSaid(note); };

  const gen = data?.generated ?? null;
  const docs = useMemo(() => docsOf(data?.found ?? [], gen?.pages ?? null, gen?.folder ?? ""), [data, gen]);
  const shelves = shelvesIn(docs);
  const byDoc = useMemo(() => {
    const m = new Map<string, DocComment[]>();
    for (const c of notes.comments) m.set(c.doc, [...(m.get(c.doc) ?? []), c]);
    return m;
  }, [notes.comments]);
  // The tab you were on, unless its shelf is empty here: then the first that isn't.
  const cur: Tab = tab === "notes" ? (notes.comments.length ? "notes" : shelves[0]?.id ?? "guides")
    : shelves.some((s) => s.id === tab) ? tab : shelves[0]?.id ?? "guides";
  const found = find.trim() ? search(docs, find) : null;

  if (!session) return <div className="ds dk"><p className="dg-empty">Open a chat in a project to see its docs.</p></div>;
  const unwritten = gen?.pages.filter((p) => !p.written) ?? [];
  const stale = gen?.pages.filter((p) => p.written && p.changed.length) ?? [];

  const row = (d: Doc) => {
    const n = byDoc.get(d.key)?.length ?? 0;
    const unwrittenPage = d.page && !d.page.written;
    return (
      <li key={d.key} className="dk-item" data-unwritten={unwrittenPage || undefined}>
        <button type="button" className="dk-row" disabled={!!unwrittenPage} title={d.path ?? d.file} onClick={() => setOpen(d)}>
          <span className="dk-l1">
            <span className="dk-name">{d.name}</span>
            {n > 0 && <span className="dk-n" title={plural(n, "comment")}><MessageSquare size={11} strokeWidth={2} />{n}</span>}
            {d.at ? <span className="dk-at" title={new Date(d.at * 1000).toLocaleString()}>{ago(d.at)}</span> : null}
          </span>
          <span className="dk-file">{d.folder && <span className="dk-dir">{d.folder}/</span>}{d.file}</span>
          {d.summary ? <span className="dk-sum">{d.summary}</span> : null}
          {d.page?.written && d.page.changed.length ? <span className="dk-stale" title={d.page.changed.join(", ")}>⚠ {plural(d.page.changed.length, "file")} it's about changed since</span> : null}
        </button>
        {unwrittenPage && onAsk ? <button type="button" className="au-link dk-write" onClick={() => ask(writePrompt([d.page!.id]), `Asked the agent to write ${d.name}.`)}>Write</button> : null}
      </li>
    );
  };

  const shelfBody = (s: Shelf) => (
    <>
      <p className="dk-hint">
        {SHELVES.find((x) => x.id === s)?.hint}.
        {s !== "wiki" ? " Found in the project: nobody has checked these against the code." : gen?.hidden ? " Hidden in .mystical, never in git." : ` In ${gen?.folder}.`}
      </p>
      {s === "wiki" && onAsk && (
        <div className="ds-do dk-do">
          {unwritten.length ? <button type="button" className="dg-send" onClick={() => ask(writePrompt(unwritten.map((p) => p.id)), `Asked the agent to write ${plural(unwritten.length, "page")}. They appear here as they're done.`)}>Write {unwritten.length === gen?.pages.length ? "all" : `the other ${unwritten.length}`}</button> : null}
          {stale.length ? <button type="button" className="dg-btn" onClick={() => ask(writePrompt(stale.map((p) => p.id)), `Asked the agent to update ${plural(stale.length, "page")}.`)}>Update {stale.length} out of date</button> : null}
          <button type="button" className="dg-btn" onClick={() => setChoosing(true)}>Redo contents</button>
        </div>
      )}
      {sections(docs, s).map((sec) => (
        <section key={sec.label || "-"} className="dk-sec">
          {sec.label ? <h5>{sec.label}<span>{sec.docs.length}</span></h5> : null}
          <ul>{sec.docs.map(row)}</ul>
        </section>
      ))}
    </>
  );

  const notesBody = () => {
    const byKey = new Map(docs.map((d) => [d.key, d]));
    const keys = [...byDoc.keys()].sort((a, b) => Math.max(...byDoc.get(b)!.map((c) => c.at)) - Math.max(...byDoc.get(a)!.map((c) => c.at)));
    return (
      <>
        <p className="dk-hint">Your comments on this project's documents. Only you see them unless you send one.</p>
        {keys.map((k) => {
          const d = byKey.get(k);
          return (
            <section key={k} className="dk-sec dk-notes">
              <h5>
                {d ? <button type="button" className="dk-open" onClick={() => setOpen(d)}>{d.name}</button> : <span title="This document isn't in the project any more">{k.replace(/^(path|page):/, "")} (gone)</span>}
                <span>{byDoc.get(k)!.length}</span>
              </h5>
              <ul>
                {byDoc.get(k)!.map((c) => (
                  <li key={c.id} className="dk-note">
                    {c.quote ? <q>{c.quote}</q> : null}
                    <p>{c.text}</p>
                    <small>{ago(c.at)}{c.sent.length ? ` · sent to ${[...new Set(c.sent.map((x) => x.name))].join(", ")}` : ""}</small>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </>
    );
  };

  return (
    <div className="panel dk">
      <TabKick name="DOCS"
        chip={gen ? <span className="dk-where" title={gen.folder}>{gen.title || (gen.hidden ? "Hidden wiki" : gen.folder)}</span> : undefined}
        tools={onAsk && !gen && data ? <button type="button" className="dg-btn dk-gen" onClick={() => setChoosing(true)}>Generate</button> : undefined} />
      <div className="sess-search fv-find">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flex: "none" }} aria-hidden="true">
          <circle cx="5" cy="5" r="3.6" stroke="var(--txl)" strokeWidth="1.3" />
          <line x1="7.8" y1="7.8" x2="11" y2="11" stroke="var(--txl)" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <input value={find} placeholder="Find a doc" aria-label="find a doc" spellCheck={false}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (find) setFind(""); else e.currentTarget.blur(); } else if (e.key === "Enter" && found?.[0] && !(found[0].page && !found[0].page.written)) setOpen(found[0]); }} />
        <span className="fv-count">{found ? `${found.length}` : docs.length ? plural(docs.length, "doc") : ""}</span>
      </div>
      {!found && shelves.length > 0 && (
        <PanelTabs<Tab> label="Kinds of document" value={cur} onPick={setTab} tabs={[
          ...shelves.map((s) => ({ id: s.id as Tab, label: s.label, icon: ICON[s.id], count: s.count, title: `${s.label}: ${s.hint}` })),
          ...(notes.comments.length ? [{ id: "notes" as Tab, label: "Notes", icon: ICON.notes, count: notes.comments.length, title: "Your comments" }] : []),
        ]} />
      )}
      <div className={`ptab-body mscroll dk-body${found ? " dk-found" : ""}`}>
        {error ? <p className="ds-err" role="alert">{error}</p> : null}
        {!data && !error ? <p className="dg-empty">Looking through this project…</p> : null}
        {said ? <p className="ds-said" role="status" onClick={() => setSaid("")}>{said}</p> : null}
        {data && !docs.length ? (
          <div className="dk-none">
            <BookOpen size={22} strokeWidth={1.4} />
            <p>This project has no docs yet.</p>
            {onAsk ? <button type="button" className="dg-send" onClick={() => setChoosing(true)}>Generate docs</button> : null}
          </div>
        ) : null}
        {found ? (
          <>
            <p className="dk-hint">{found.length ? `${plural(found.length, "document")} across every shelf` : "No document matches."}</p>
            <ul className="dk-sec">{found.map(row)}</ul>
          </>
        ) : cur === "notes" ? notesBody() : docs.length ? shelfBody(cur) : null}
      </div>
      {open ? (
        <Dialog title={open.name} onClose={() => setOpenState(null)} wide>
          <Reader doc={open} session={session} comments={byDoc.get(open.key) ?? []} change={notes.change} onSend={onSend} />
        </Dialog>
      ) : null}
      {choosing ? <GenerateDialog onClose={() => setChoosing(false)} onGo={(where) => { setChoosing(false); ask(outlinePrompt(where), "Asked the agent to read the project and propose the contents. It'll appear on the Wiki shelf."); setTab("wiki"); }} /> : null}
    </div>
  );
}

export function GenerateDialog({ onClose, onGo }: { onClose: () => void; onGo: (where: string) => void }) {
  const [where, setWhere] = useState<"hidden" | "project">("hidden");
  const [folder, setFolder] = useState("docs");
  return (
    <Dialog title="Generate docs" onClose={onClose}>
      <div className="au-form">
        <p className="dc-intro">An agent reads the project and proposes a table of contents, which shows up on the Wiki shelf. You look it over, then have it write all the pages or just some.</p>
        <div className="ds-f"><span>Where should they live?</span>
          <div className="ds-chips" role="radiogroup">
            <button type="button" role="radio" aria-checked={where === "hidden"} className="dg-chip" onClick={() => setWhere("hidden")}>Hidden, in .mystical</button>
            <button type="button" role="radio" aria-checked={where === "project"} className="dg-chip" onClick={() => setWhere("project")}>In the project</button>
          </div>
          <small className="au-hint">{where === "hidden" ? "Only you and your agents see them, and they never reach git." : "Plain Markdown in a folder, for you to commit and share."}</small>
        </div>
        {where === "project" ? <label className="ds-f"><span>Folder</span><input value={folder} onChange={(e) => setFolder(e.target.value)} /></label> : null}
        <div className="ds-do au-save">
          <button type="button" className="dg-send" disabled={where === "project" && !folder.trim()} onClick={() => onGo(where === "hidden" ? "hidden" : folder.trim())}>Start with the contents</button>
        </div>
      </div>
    </Dialog>
  );
}

/** A document in a Main-area tab (App, lib/itemtabs): found by its key in the
 *  chat's Docs listing, read beside your comments on it. */
export function DocTab({ session, docKey, onSend }: { session: string; docKey: string; onSend?: DocSend }) {
  const q = useQuery({ ...docsRead<Listing>(session), enabled: !!session });
  const notes = useComments(session);
  const doc = useMemo(() => {
    const d = q.data;
    return d ? docsOf(d.found, d.generated?.pages ?? null, d.generated?.folder ?? "").find((x) => x.key === docKey) ?? null : null;
  }, [q.data, docKey]);
  if (q.error) return <div className="dk-tab"><p className="ds-err" role="alert">{errorOf(q.error)}</p></div>;
  if (!q.data) return <div className="dk-tab"><p className="dg-empty">Opening…</p></div>;
  if (!doc) return <div className="dk-tab"><p className="dg-empty">This document isn't in the project any more. Close the tab, or open another from DOCS.</p></div>;
  return (
    <div className="dk-tab">
      <Reader doc={doc} session={session} comments={notes.comments.filter((c) => c.doc === doc.key)} change={notes.change} onSend={onSend} />
    </div>
  );
}

/** A document, read, beside your comments on it. Select a passage to comment on it. */
function Reader({ doc, session, comments, change, onSend }: {
  doc: Doc; session: string; comments: DocComment[];
  change: (body: Record<string, unknown>) => Promise<unknown>; onSend?: DocSend;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [quote, setQuote] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    designCall<{ text: string }>(session, "doc-read", doc.page ? { id: doc.page.id } : { path: doc.path }).then((r) => setText(r.text), (e) => setError(errorOf(e)));
  }, [session, doc]);
  const parts = useMemo(() => (text === null ? [] : docParts(text)), [text]);
  const where = doc.page ? { page: doc.page.id } : { path: doc.path };

  // A selection made in the document becomes the passage the next comment is on.
  const takeSelection = () => {
    const sel = window.getSelection();
    const s = sel?.toString().trim() ?? "";
    if (s && sel?.anchorNode && bodyRef.current?.contains(sel.anchorNode)) { setQuote(s.slice(0, 300)); boxRef.current?.focus({ preventScroll: true }); }
  };
  const act = async (body: Record<string, unknown>, after?: () => void) => {
    setBusy(true); setNote("");
    try { await change(body); after?.(); } catch (e) { setNote(errorOf(e)); }
    setBusy(false);
  };
  const add = () => { if (draft.trim()) void act({ put: { ...where, text: draft, quote } }, () => { setDraft(""); setQuote(""); }); };
  const send = (c: DocComment) => {
    if (!onSend || !doc.path) return;
    const head = `On "${doc.name}"${c.quote ? `, where it says "${c.quote}"` : ""}:`;
    onSend(doc.path, `${head}\n\n${c.text}`, (to) => { void change({ sent: { id: c.id, to: to.id, name: to.name } }); });
  };

  return (
      <div className="dk-reader">
        <div className="dk-doc">
          <div className="dk-meta">
            <span className="dk-file">{doc.folder && <span className="dk-dir">{doc.folder}/</span>}{doc.file}</span>
            {doc.at ? <span>changed {ago(doc.at)} ago</span> : null}
          </div>
          {!doc.page ? <p className="dc-warn" role="note">⚠ Found in the project, and nobody has checked it against the code, so it might not be accurate.</p> : null}
          {doc.page?.changed.length ? <p className="dc-warn" role="note">⚠ {doc.page.changed.length} of the files this page is about changed since it was written: {doc.page.changed.slice(0, 4).join(", ")}.</p> : null}
          {error ? <p className="ds-err" role="alert">{error}</p> : null}
          {text === null && !error ? <p className="dg-empty">Opening…</p> : null}
          <div ref={bodyRef} className="dc-read dk-text" onMouseUp={takeSelection} onKeyUp={takeSelection}>
            {parts.map((p, i) => ("view" in p ? <DataView key={i} ev={p.view} /> : <Markdown key={i}>{p.md}</Markdown>))}
          </div>
        </div>
        <aside className="dk-side" aria-label="Comments">
          <h4>Comments <span>{comments.length || ""}</span></h4>
          <p className="dk-hint">Yours, kept on this computer, never in git.{onSend ? " Send one to a teammate with the document." : ""} Select text in the document to comment on it.</p>
          <ul className="dk-cmts">
            {comments.map((c) => (
              <li key={c.id} className="dk-cmt">
                {c.quote ? <q>{c.quote}</q> : null}
                {editing?.id === c.id ? (
                  <>
                    <textarea value={editing.text} onChange={(e) => setEditing({ id: c.id, text: e.target.value })} rows={3} autoFocus
                      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void act({ edit: editing }, () => setEditing(null)); if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }} />
                    <div className="dk-cmt-do">
                      <button type="button" className="dg-send" disabled={busy || !editing.text.trim()} onClick={() => void act({ edit: editing }, () => setEditing(null))}>Save</button>
                      <button type="button" className="dg-btn" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </>
                ) : <p>{c.text}</p>}
                <div className="dk-cmt-foot">
                  <small title={new Date(c.at * 1000).toLocaleString()}>{ago(c.at)}{c.edited ? " · edited" : ""}</small>
                  {c.sent.length ? <small className="dk-sent" title={c.sent.map((s) => `${s.name}, ${new Date(s.at * 1000).toLocaleString()}`).join("\n")}>sent to {[...new Set(c.sent.map((s) => s.name))].join(", ")}</small> : null}
                  <span className="dk-cmt-acts">
                    {onSend && doc.path ? <button type="button" title="Send to a teammate, with this document" aria-label="Send to a teammate" onClick={() => send(c)}><Send size={12} strokeWidth={2} /></button> : null}
                    <button type="button" title="Edit" aria-label="Edit" onClick={() => setEditing({ id: c.id, text: c.text })}><Pencil size={12} strokeWidth={2} /></button>
                    <button type="button" title="Remove" aria-label="Remove" onClick={() => void act({ drop: c.id })}><Trash2 size={12} strokeWidth={2} /></button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="dk-new">
            {quote ? <div className="dk-quote"><q>{quote}</q><button type="button" aria-label="Comment on the whole document instead" title="On the whole document instead" onClick={() => setQuote("")}>×</button></div> : null}
            <textarea ref={boxRef} value={draft} rows={3} placeholder={quote ? "Your comment on this passage" : "A comment on this document"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }} />
            <div className="dk-cmt-do">
              <small>{note || `${isMac() ? "⌘↵" : "Ctrl+↵"} to add`}</small>
              <button type="button" className="dg-send" disabled={busy || !draft.trim()} onClick={add}>Comment</button>
            </div>
          </div>
        </aside>
      </div>
  );
}
