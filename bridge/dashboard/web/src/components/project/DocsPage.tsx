/* PROJECT ▸ Docs (bridge/project_docs.py): everything DOCS did, the shelves as filter chips (All,
 * Wiki, Guides, Specs, …, More ▾), Notes on docs as a row at the end, Generate (contents first,
 * then pages), the "files it's about changed since" flag with a banner that updates them all,
 * comments, sending a doc to a teammate and opening one in a main-area tab (DocTab).
 *
 * A row is the doc's name, its path in mono and its shelf, then its summary on a full row, then
 * when it changed, its notes and the stale flag. Search has three modes: Titles (DOCS' search),
 * Paths (folder and file names) and Text, a grep of the docs' contents through the bridge's own
 * files/grep limited to the docs' paths (git.grep paths). A Text hit opens the doc's file in the
 * editor at that line. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, MessageSquare, Sparkles } from "lucide-react";
import { req } from "../../api";
import { GenerateDialog, ICON, useComments, type DocComment, type DocSend, type Listing } from "../DocsPanel";
import { outlinePrompt, writePrompt } from "../../lib/docparts";
import { docsOf, search, sections, shelvesIn, SHELVES, type Doc, type Shelf } from "../../lib/docshelf";
import { hitsByDoc, marks, searchPaths, type GrepHit } from "../../lib/projectpane";
import { docsRead } from "../../lib/readapi";
import { ago } from "../../lib/surfaces";
import { Chips, Find, Segmented } from "./bits";
import { errorOf } from "./data";

type Mode = "titles" | "paths" | "text";
type ShelfPick = Shelf | "all";
const SHELF_KEY = "hud-docs-shelf";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function DocsPage({ chat, project, branch, bar, onAsk, onOpenDoc, onOpenFile, onSend }: {
  chat: string | null; project: string | null; branch: string; bar: (a?: ReactNode) => ReactNode;
  onAsk: (text: string) => void; onOpenDoc: (session: string, d: Doc) => void; onOpenFile: (path: string, line?: number) => void; onSend?: DocSend;
}) {
  const q = useQuery({ ...docsRead<Listing>(chat ?? ""), refetchInterval: 6000, enabled: !!chat });
  const data = q.data ?? null;
  const notes = useComments(chat);
  const [find, setFind] = useState("");
  const [mode, setMode] = useState<Mode>("titles");
  const [shelf, setShelfState] = useState<ShelfPick>(() => { try { return (localStorage.getItem(SHELF_KEY) as ShelfPick) || "all"; } catch { return "all"; } });
  const setShelf = (s: ShelfPick) => { setShelfState(s); try { localStorage.setItem(SHELF_KEY, s); } catch { /* private mode */ } };
  const [showNotes, setShowNotes] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [said, setSaid] = useState("");
  const ask = (text: string, note: string) => { onAsk(text); setSaid(note); };

  const gen = data?.generated ?? null;
  const docs = useMemo(() => docsOf(data?.found ?? [], gen?.pages ?? null, gen?.folder ?? ""), [data, gen]);
  const shelves = shelvesIn(docs);
  const byDoc = useMemo(() => {
    const m = new Map<string, DocComment[]>();
    for (const c of notes.comments) m.set(c.doc, [...(m.get(c.doc) ?? []), c]);
    return m;
  }, [notes.comments]);
  const cur: ShelfPick = shelf === "all" || shelves.some((s) => s.id === shelf) ? shelf : "all";
  const open = (d: Doc) => { if (chat) onOpenDoc(chat, d); };
  const unwritten = gen?.pages.filter((p) => !p.written) ?? [];
  const stale = gen?.pages.filter((p) => p.written && p.changed.length) ?? [];
  const typed = find.trim();
  const titled = typed && mode === "titles" ? search(docs, typed) : null;
  const pathed = typed && mode === "paths" ? searchPaths(docs, typed) : null;

  const generate = data ? <button type="button" className="pj-act" onClick={() => setChoosing(true)}><Sparkles size={12} aria-hidden />Generate</button> : null;
  if (!chat) return <>{bar()}<div className="pj-body"><p className="dg-empty pj-pad">Open a chat in a project to see its docs.</p></div></>;

  const row = (d: Doc) => {
    const n = byDoc.get(d.key)?.length ?? 0;
    const unwrittenPage = d.page && !d.page.written;
    const where = d.path ?? (d.folder ? `${d.folder}/${d.file}` : d.file);
    const tag = SHELVES.find((s) => s.id === d.shelf)?.label ?? "";
    return (
      <li key={d.key} className="pj-doc" data-unwritten={unwrittenPage || undefined}>
        <button type="button" className="pj-doc-b" disabled={!!unwrittenPage} title={where} onClick={() => open(d)}>
          <span className="pj-doc-i" aria-hidden>{ICON[d.shelf]}</span>
          <span className="pj-doc-h">
            <span className="pj-doc-n">{d.name}</span>
            <span className="pj-doc-p">{where}</span>
          </span>
          <span className="pj-tag">{tag}</span>
          {d.summary ? <span className="pj-doc-s">{d.summary}</span> : null}
          <span className="pj-doc-m">
            {d.at ? <span title={new Date(d.at * 1000).toLocaleString()}>{ago(d.at)} ago</span> : unwrittenPage ? <span>not written yet</span> : null}
            {n > 0 ? <span title={plural(n, "comment")}><MessageSquare size={10} aria-hidden /> {plural(n, "note")}</span> : null}
            {d.page?.written && d.page.changed.length ? <span className="pj-warn" title={d.page.changed.join(", ")}>⚠ {plural(d.page.changed.length, "file")} it's about changed since</span> : null}
          </span>
        </button>
        {unwrittenPage ? <button type="button" className="pj-link pj-doc-w" onClick={() => ask(writePrompt([d.page!.id]), `Asked the agent to write ${d.name}.`)}>Write</button> : null}
      </li>
    );
  };

  const listOf = (list: Doc[]) => <ul className="pj-docs">{list.map(row)}</ul>;
  let body: ReactNode;
  if (showNotes) body = <NotesList docs={docs} byDoc={byDoc} onOpen={open} onBack={() => setShowNotes(false)} />;
  else if (typed && mode === "text") body = <TextHits project={project} branch={branch} docs={docs} q={typed} onOpenFile={onOpenFile} />;
  else if (titled || pathed) {
    const list = (titled ?? pathed)!;
    body = <><p className="pj-quiet pj-pad">{list.length ? `${plural(list.length, "doc")} across every shelf` : "No doc matches."}</p>{listOf(list)}</>;
  } else if (data && docs.length) {
    const secs = cur === "all" ? null : sections(docs, cur);
    body = (
      <>
        {cur !== "all" ? (
          <p className="pj-quiet pj-pad">
            {SHELVES.find((x) => x.id === cur)?.hint}.
            {cur !== "wiki" ? " Found in the project: nobody has checked these against the code." : gen?.hidden ? " Hidden in .mystical, never in git." : ` In ${gen?.folder}.`}
          </p>
        ) : null}
        {cur === "wiki" && gen ? (
          <div className="pj-do pj-pad">
            {unwritten.length ? <button type="button" className="dg-send" onClick={() => ask(writePrompt(unwritten.map((p) => p.id)), `Asked the agent to write ${plural(unwritten.length, "page")}. They appear here as they're done.`)}>Write {unwritten.length === gen.pages.length ? "all" : `the other ${unwritten.length}`}</button> : null}
            <button type="button" className="dg-btn" onClick={() => setChoosing(true)}>Redo contents</button>
          </div>
        ) : null}
        {secs ? secs.map((sec) => (
          <section key={sec.label || "-"}>
            {sec.label ? <h5 className="pj-gh">{sec.label}<span>{sec.docs.length}</span></h5> : null}
            {listOf(sec.docs)}
          </section>
        )) : shelves.map((s) => {
          const on = docs.filter((d) => d.shelf === s.id);
          return <section key={s.id}><h5 className="pj-gh">{s.label}<span>{on.length}</span></h5>{listOf(on)}</section>;
        })}
        {notes.comments.length ? (
          <button type="button" className="pj-row pj-notes" onClick={() => setShowNotes(true)}>
            <MessageSquare size={14} aria-hidden /><span className="pj-row-n">Notes on docs</span><span className="pj-row-v">{notes.comments.length}</span><ChevronRight size={13} aria-hidden />
          </button>
        ) : null}
      </>
    );
  }

  return (
    <>
      {bar(generate)}
      <div className="pj-tools">
        <Find value={find} onChange={setFind} placeholder={mode === "text" ? "Search the docs' text" : mode === "paths" ? "Find a folder or file" : "Search docs"}
          count={!typed && docs.length ? plural(docs.length, "doc") : undefined}
          onEnter={() => { const first = (titled ?? pathed)?.[0]; if (first && !(first.page && !first.page.written)) open(first); }} />
        <Segmented<Mode> label="Search by" value={mode} onPick={setMode} options={[{ id: "titles", label: "Titles" }, { id: "paths", label: "Paths" }, { id: "text", label: "Text" }]} />
        {!typed && !showNotes && shelves.length > 0 ? (
          <Chips<ShelfPick> label="Shelves" value={cur} onPick={setShelf} more={4} chips={[
            { id: "all", label: "All", n: docs.length }, ...shelves.map((s) => ({ id: s.id as ShelfPick, label: s.label, n: s.count, title: s.hint }))]} />
        ) : null}
      </div>
      <div className="pj-body mscroll">
        {q.error ? <p className="ds-err pj-pad" role="alert">{errorOf(q.error)}</p> : null}
        {!data && !q.error ? <p className="dg-empty pj-pad">Looking through this project…</p> : null}
        {said ? <p className="ds-said pj-pad" role="status" onClick={() => setSaid("")}>{said}</p> : null}
        {stale.length && !typed && !showNotes ? (
          <div className="pj-banner" role="status">
            <span>⚠ {plural(stale.length, "wiki page")} {stale.length === 1 ? "is" : "are"} out of date</span>
            <button type="button" className="dg-btn" onClick={() => ask(writePrompt(stale.map((p) => p.id)), `Asked the agent to update ${plural(stale.length, "page")}.`)}>Update {stale.length}</button>
          </div>
        ) : null}
        {data && !docs.length ? (
          <div className="dk-none">
            <BookOpen size={22} strokeWidth={1.4} />
            <p>This project has no docs yet.</p>
            <button type="button" className="dg-send" onClick={() => setChoosing(true)}>Generate docs</button>
          </div>
        ) : null}
        {body}
      </div>
      {choosing ? <GenerateDialog onClose={() => setChoosing(false)} onGo={(where) => { setChoosing(false); ask(outlinePrompt(where), "Asked the agent to read the project and propose the contents. It'll appear on the Wiki shelf."); setShelf("wiki"); }} /> : null}
    </>
  );
}

function NotesList({ docs, byDoc, onOpen, onBack }: { docs: Doc[]; byDoc: Map<string, DocComment[]>; onOpen: (d: Doc) => void; onBack: () => void }) {
  const byKey = new Map(docs.map((d) => [d.key, d]));
  const keys = [...byDoc.keys()].sort((a, b) => Math.max(...byDoc.get(b)!.map((c) => c.at)) - Math.max(...byDoc.get(a)!.map((c) => c.at)));
  return (
    <>
      <div className="pj-sub"><button type="button" className="pj-link" onClick={onBack}>← All docs</button><b>Notes on docs</b></div>
      <p className="pj-quiet pj-pad">Your comments on this project's documents. Only you see them unless you send one.</p>
      {keys.map((k) => {
        const d = byKey.get(k);
        return (
          <section key={k} className="dk-sec dk-notes pj-pad">
            <h5>
              {d ? <button type="button" className="dk-open" onClick={() => onOpen(d)}>{d.name}</button> : <span title="This document isn't in the project any more">{k.replace(/^(path|page):/, "")} (gone)</span>}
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
}

/** Text: the bridge's files/grep over the docs' own files, grouped by doc, lines with their numbers. */
function TextHits({ project, branch, docs, q, onOpenFile }: { project: string | null; branch: string; docs: Doc[]; q: string; onOpenFile: (path: string, line?: number) => void }) {
  const [typed, setTyped] = useState(q);
  useEffect(() => { const t = window.setTimeout(() => setTyped(q), 280); return () => window.clearTimeout(t); }, [q]);
  const paths = useMemo(() => [...new Set(docs.map((d) => d.path).filter((p): p is string => !!p))], [docs]);
  const r = useQuery({
    queryKey: ["docs-grep", project, branch, typed, paths.join("\n")], enabled: !!project && typed.length > 1 && paths.length > 0,
    queryFn: () => req<{ hits: GrepHit[] }>(`/local/files/grep?${new URLSearchParams({ project: project ?? "", branch, q: typed, hidden: "1", ignored: "1", paths: paths.join("\n") })}`),
  });
  const groups = useMemo(() => hitsByDoc(r.data?.hits ?? [], docs), [r.data, docs]);
  if (typed.length < 2) return <p className="pj-quiet pj-pad">Type two letters or more to search inside every doc.</p>;
  if (r.isPending) return <p className="dg-empty pj-pad">Searching…</p>;
  if (r.error) return <p className="ds-err pj-pad" role="alert">{errorOf(r.error)}</p>;
  const n = groups.reduce((s, g) => s + g.hits.length, 0);
  const capped = (r.data?.hits.length ?? 0) >= 200;
  return (
    <>
      <p className="pj-k pj-pad pj-hits-h">{n ? `${n}${capped ? "+" : ""} ${n === 1 ? "match" : "matches"} in ${plural(groups.length, "doc")}` : "No doc says that."}<span>all shelves</span></p>
      {groups.map((g) => {
        const cut = g.path.lastIndexOf("/");
        return (
          <section key={g.path} className="pj-hit">
            <button type="button" className="pj-hit-f" title={g.doc.name} onClick={() => onOpenFile(g.path, g.hits[0]?.line)}>
              <span aria-hidden>{ICON[g.doc.shelf]}</span>
              <span className="pj-hit-p">{cut >= 0 ? <i>{g.path.slice(0, cut + 1)}</i> : null}<b>{g.path.slice(cut + 1)}</b></span>
              <span className="pj-hit-n">{g.hits.length}</span>
            </button>
            {g.hits.map((h) => (
              <button key={h.line} type="button" className="pj-hit-l" onClick={() => onOpenFile(g.path, h.line)}>
                <span className="pj-hit-ln">{h.line}</span>
                <span className="pj-hit-t">{marks(h.text, typed).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</span>
              </button>
            ))}
          </section>
        );
      })}
      <p className="pj-note pj-pad">Text search greps every doc on every shelf with the bridge's files/grep, limited to the docs' paths. A line opens its file at that line.</p>
    </>
  );
}
