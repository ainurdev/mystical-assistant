/* PROJECT ▸ Design (bridge/design_board.py, design_system.py). In order: the boards this chat
 * made, the project's design language, every board, and the address field.
 *
 * The design language is everything the DESIGN tab's top showed (DesignSystem), laid out to be
 * read rather than browsed: DESIGN.md's feel and avoid words, the colours found as named swatches,
 * type, radius and theme, the counts of CSS variables and components (open for the lists and the
 * component finder), the systems found or linked tagged by kind, and Open / Redraft from code /
 * Link or import, or Create when there is none. A board row names the chat that made it, from
 * the listing (design_board.listed session/chat); a board from before that names none. */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Palette } from "lucide-react";
import { openItemTab } from "../../lib/itemtabs";
import { designCall } from "../../lib/readapi";
import { askConfirm } from "../ui/Ask";
import { Bring, Create, DRAFT, KIND, type Found } from "../DesignSystem";
import { FileRef } from "../FileRef";
import { BoardThumb, MoreMenu } from "./bits";
import { errorOf, rereadBoards, shortDate, useBoards, type Board } from "./data";
import { useAnchor, type Anchor } from "./ProjectPanel";

type View = (path: string, line?: number, at?: { x: number; y: number }) => void;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function DesignPage({ chat, bar, anchor, onAsk, onOpenChat, onView }: {
  chat: string | null; project: string | null; bar: (a?: ReactNode) => ReactNode; anchor: Anchor;
  onAsk: (text: string) => void; onOpenChat: (id: string) => void; onView?: View;
}) {
  const boards = useBoards(chat, 8000);
  const [address, setAddress] = useState("");
  const [bad, setBad] = useState("");
  const list = boards.data ?? [];
  const mine = list.filter((b) => chat && b.session === chat);
  const chatRef = useAnchor(anchor, !!boards.data);
  const openBoard = (b: Board) => { if (chat) openItemTab({ kind: "design", session: chat, board: b.id }, b.title); };
  const remove = async (b: Board) => {
    if (!chat || !(await askConfirm(`Delete the board "${b.title}"? Its pages and comments go with it.`, { ok: "Delete", danger: true }))) return;
    void designCall(chat, "design-delete", { board: b.id }).then(rereadBoards, (e) => setBad(errorOf(e)));
  };
  if (!chat) return <>{bar()}<div className="pj-body"><p className="dg-empty pj-pad">Open a chat in a project to see its design.</p></div></>;
  return (
    <>
      {bar()}
      <div className="pj-body mscroll">
        {mine.length ? (
          <section ref={chatRef} className="pj-card pj-chat" aria-label="In this chat">
            <header className="pj-card-h"><span className="pj-k">In this chat</span><span className="pj-quiet">{plural(mine.length, "board")}</span></header>
            <div className="pj-strip">
              {mine.map((b) => (
                <button key={b.id} type="button" className="pj-tile" onClick={() => openBoard(b)} title={b.title}>
                  <BoardThumb /><b>{b.title}</b><small>{plural(b.pages.length, "page")}{b.open ? ` · ${b.open} unsent` : ""}</small>
                </button>
              ))}
            </div>
          </section>
        ) : anchor === "chat" && boards.data ? <p ref={chatRef as never} className="pj-quiet pj-pad">This chat hasn't made a board.</p> : null}
        <Language chat={chat} onAsk={onAsk} onView={onView} />
        <section aria-label="Boards">
          <h4 className="pj-gh">Boards<span>{list.length}</span></h4>
          {boards.error ? <p className="ds-err pj-pad" role="alert">{errorOf(boards.error)}</p> : null}
          {boards.data && !list.length ? <p className="dg-empty pj-pad">No designs in this project yet. Ask an agent to design something, and its boards will be kept here.</p> : null}
          <ul className="pj-rows">
            {list.map((b) => (
              <li key={b.id} className="pj-item">
                <button type="button" className="pj-item-b" onClick={() => openBoard(b)} title={`Open ${b.title} in a tab`}>
                  <BoardThumb />
                  <span className="pj-item-h">
                    <b>{b.title}{chat && b.session === chat ? <span className="pj-tag pj-tag-acc">This chat</span> : null}</b>
                    <small>{[plural(b.pages.length, "page"), b.open ? `${b.open} unsent` : "", shortDate(b.updated)].filter(Boolean).join(" · ")}</small>
                  </span>
                </button>
                <MoreMenu label={`More for ${b.title}`} items={[{ label: "Open in a tab", run: () => openBoard(b) }, { label: "Delete", danger: true, run: () => void remove(b) }]} />
                {b.description ? <p className="pj-item-d">{b.description}</p> : null}
                {b.session && b.chat !== null && b.chat !== undefined && b.session !== chat ? (
                  <button type="button" className="pj-from" onClick={() => onOpenChat(b.session!)}>From <b>{b.chat || "an untitled chat"}</b><ArrowUpRight size={11} aria-hidden /></button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        <form className="dg-open pj-pad pj-addr" onSubmit={(e) => {
          e.preventDefault();
          if (!address.trim()) return;
          void designCall<{ board: string }>(chat, "design-url", { url: address }).then((r) => {
            setAddress(""); rereadBoards(); openItemTab({ kind: "design", session: chat, board: r.board });
          }, (err) => setBad(errorOf(err)));
        }}>
          <input value={address} placeholder="Open an address to point at" aria-label="Open an address" spellCheck={false} onChange={(e) => { setAddress(e.target.value); setBad(""); }} />
          <button type="submit" className="dg-btn" disabled={!address.trim()}>Open</button>
        </form>
        {bad ? <p className="ds-err pj-pad" role="alert">{bad}</p> : null}
      </div>
    </>
  );
}

/** Dark or light, from the ground colour the CSS names. */
const themeOf = (hex?: string) => {
  const m = hex && /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "";
  const n = parseInt(m[1], 16), lum = 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 110 ? "dark" : "light";
};

function Language({ chat, onAsk, onView }: { chat: string; onAsk: (text: string) => void; onView?: View }) {
  const q = useQuery({ queryKey: ["design-system", chat], queryFn: () => designCall<Found>(chat, "design-system") });
  const [dialog, setDialog] = useState<"create" | "bring" | null>(null);
  const [said, setSaid] = useState("");
  const [all, setAll] = useState(false);
  const [find, setFind] = useState("");
  const found = q.data;
  const comps = useMemo(() => (found?.components ?? []).filter((c) => !find || c.name.toLowerCase().includes(find.toLowerCase())), [found, find]);
  const done = (text: string) => { setDialog(null); setSaid(text); void q.refetch(); };
  const unlink = (id: string) => { void designCall(chat, "design-system-unlink", { id }).then(() => q.refetch(), (e) => setSaid(errorOf(e))); };
  if (q.error) return <p className="ds-err pj-pad" role="alert">{errorOf(q.error)}</p>;
  if (!found) return <p className="dg-empty pj-pad">Reading the design language…</p>;
  const doc = found.systems.find((s) => s.kind === "doc");
  const none = !found.systems.length && !found.links.length;
  const theme = themeOf(found.guess.ground);
  const colors = all ? found.colors : found.colors.slice(0, 8);
  const facts: [string, ReactNode][] = [
    ["Type", found.guess.font || ""], ["Radius", found.guess.radius !== undefined ? `${found.guess.radius} px` : ""],
    ["Theme", theme ? `${theme}${found.guess.ground ? ` (${found.guess.ground})` : ""}` : ""],
  ];
  return (
    <section className="pj-card pj-lang ds" aria-label="Design language">
      <header className="pj-card-h">
        <span className="pj-lang-t"><Palette size={13} aria-hidden />Design language</span>
        {doc ? <span className="pj-tag">{doc.name}</span> : null}
      </header>
      {none ? <p className="pj-quiet">This project doesn't have a design system yet, so agents work from the CSS alone{found.tokens_total ? "" : ", and there's little of it to go on"}.</p> : null}
      {found.feel?.length || found.avoid?.length ? (
        <div className="pj-words">
          {(found.feel ?? []).map((w) => <span key={`f${w}`} className="pj-word">{w}</span>)}
          {(found.avoid ?? []).map((w) => <span key={`a${w}`} className="pj-word" data-t="avoid" title="Avoid">{w}</span>)}
        </div>
      ) : null}
      {found.colors.length ? (
        <div className="pj-swatches">
          {colors.map((c) => <span key={c.name} className="pj-sw" title={`${c.name}: ${c.value}`}><i style={{ background: c.value }} /><small>{c.name.replace(/^--/, "")}</small></span>)}
          {found.colors.length > 8 ? <button type="button" className="pj-link" onClick={() => setAll((v) => !v)}>{all ? "Fewer" : `${found.colors.length - 8} more`}</button> : null}
        </div>
      ) : null}
      <dl className="pj-facts">
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div><dt>Found</dt><dd>
          <details className="pj-found">
            <summary>{plural(found.tokens_total, "CSS variable")} · {plural(found.components_total, "component")}</summary>
            {found.css.length ? (
              <ul className="ds-files">
                {found.css.map((c) => <li key={c.path}><FileRef address={c.path} md={c.path} onView={onView}><span className="ds-path" title={c.path}>{c.path}</span></FileRef><small>{c.vars ? `${c.vars} var${c.vars === 1 ? "" : "s"}` : `${c.lines} lines`}</small></li>)}
                {found.css_total > found.css.length ? <li><small>and {found.css_total - found.css.length} more</small></li> : null}
              </ul>
            ) : null}
            {found.components.length > 12 ? <input className="ds-find" type="search" placeholder="Find a component" aria-label="Find a component" value={find} onChange={(e) => setFind(e.target.value)} /> : null}
            {found.components.length ? (
              <ul className="ds-files">
                {comps.map((c) => <li key={c.path}><FileRef address={c.path} md={c.path} onView={onView}><span className="ds-path" title={c.path}>{c.name}</span></FileRef></li>)}
                {found.components_total > found.components.length && !find ? <li><small>and {found.components_total - found.components.length} more</small></li> : null}
              </ul>
            ) : null}
          </details>
        </dd></div>
      </dl>
      {found.systems.length || found.links.length ? (
        <ul className="pj-systems">
          {found.systems.map((s) => (
            <li key={`${s.kind}${s.path}`} title={s.note}>
              <span className="pj-kind">{KIND[s.kind] ?? "•"}</span>
              {s.path ? <FileRef address={s.path} md={s.path} onView={onView}>{s.name}</FileRef> : <span>{s.name}</span>}
            </li>
          ))}
          {found.links.map((l) => (
            <li key={l.id} title={`Linked, not in this project: ${l.source}`}>
              <span className="pj-kind">LINK</span><span>{l.name}</span>
              <button type="button" className="pj-link" onClick={() => unlink(l.id)}>Unlink</button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="pj-do">
        {doc ? <button type="button" className="dg-btn" onClick={(e) => onView?.(doc.path, undefined, { x: e.clientX, y: e.clientY })}>Open</button>
          : <button type="button" className="dg-send" onClick={() => setDialog("create")}>Create</button>}
        <button type="button" className="dg-btn" title="An agent reads the code and writes DESIGN.md from what's really there" onClick={() => { onAsk(DRAFT); setSaid("Asked the agent to draft one from the code."); }}>✦ {doc ? "Redraft" : "Draft"} from code</button>
        <button type="button" className="dg-btn" onClick={() => setDialog("bring")}>Link or import</button>
      </div>
      {said ? <p className="ds-said" role="status">{said}</p> : null}
      {dialog === "create" ? <Create session={chat} guess={found.guess} hasDoc={found.has_doc} onDone={done} onClose={() => setDialog(null)} /> : null}
      {dialog === "bring" ? <Bring session={chat} onDone={done} onClose={() => setDialog(null)} /> : null}
    </section>
  );
}
