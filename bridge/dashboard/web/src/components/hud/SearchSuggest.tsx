/** The sidebar search's suggestions (lib/sidesearch): under the box while you type, three
 *  sections, each only when it has something.
 *
 *  - PROJECTS: heads whose name, key or folder matches. Picking one completes the box to its
 *    name, so the list below narrows to it.
 *  - CHATS: chats in this sidebar whose title matches (or branch, or project). Picking opens it.
 *  - IN TRANSCRIPTS: what was said, from TRANSCRIPT_MIN letters on and once typing rests
 *    (GET /local/chats-search). Asked lazily, a few rows at a time, so a needle that matches
 *    hundreds of chats never waits on all of them; MORE asks for a longer page. Picking one
 *    goes to the message it was found in and lights the words (App openHit); a chat listed
 *    under CHATS for its title still gets its row here, since that one only opens it.
 *
 *  The input keeps the keyboard (SessionsPanel): ↑/↓ move, Enter picks, Tab completes the box
 *  to the highlighted row's name, Esc shuts this and a second Esc clears the box. Rows pick on
 *  mousedown so the input never loses focus first. */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { main } from "../../lib/queries";
import { ago } from "../../lib/surfaces";
import { hitTarget, rank, TRANSCRIPT_DEBOUNCE_MS, TRANSCRIPT_MIN } from "../../lib/sidesearch";
import { Spinner } from "../ui";
import type { SessionBrief } from "../../api";
import type { ProjectGroup } from "./ProjectsPanel";

export type Suggestion =
  | { k: "project"; id: string; label: string; sub: string; g: ProjectGroup }
  | { k: "chat"; id: string; label: string; sub: string; s: SessionBrief }
  | { k: "said"; id: string; label: string; sub: string; at: number; s: SessionBrief; hit: ReturnType<typeof hitTarget> };

const FIRST_PAGE = 8;
const MORE_PAGE = 40;

/** The rows for `raw` (the box as typed), in the order the arrows walk them. */
export function useSuggestions(raw: string, open: boolean, groups: ProjectGroup[], sessions: SessionBrief[],
                               pathOf: ((rel: string) => string | null) | undefined, nameOf: (rel: string) => string) {
  const q = raw.trim().toLowerCase();
  const [asked, setAsked] = useState("");
  const [limit, setLimit] = useState(FIRST_PAGE);
  // Shut, the box keeps what it asked: opened again on the same needle, the rows are there at once.
  const want = q.length >= TRANSCRIPT_MIN ? q : "";
  useEffect(() => {
    setLimit(FIRST_PAGE);
    const t = window.setTimeout(() => setAsked(want), want ? TRANSCRIPT_DEBOUNCE_MS : 0);
    return () => clearTimeout(t);
  }, [want]);
  const said = useQuery({ ...main.chatsSearch({ q: asked, limit }), enabled: open && !!asked, staleTime: 15_000,
    // A longer page keeps the shorter one up; another needle's rows never stand in for this one's.
    placeholderData: (prev, was) => ((was?.queryKey[1] as { q?: string } | undefined)?.q === asked ? prev : undefined) });

  const local = useMemo(() => {
    if (!q) return [] as Suggestion[];
    const ps = rank(groups, q, (g) => g.name, (g) => `${g.rel}\n${pathOf?.(g.rel) ?? ""}`, 5)
      .map((g): Suggestion => ({ k: "project", id: `p:${g.rel}`, label: g.name, sub: pathOf?.(g.rel)?.split("\n")[0] ?? g.rel, g }));
    const cs = rank(sessions, q, (s) => s.title || "untitled", (s) => `${s.branch ?? ""}\n${s.project}\n${nameOf(s.project)}`, 5)
      .map((s): Suggestion => ({ k: "chat", id: `c:${s.id}`, label: s.title || "untitled", sub: nameOf(s.project), s }));
    return [...ps, ...cs];
  }, [q, groups, sessions, pathOf, nameOf]);

  const current = !!want && asked === want;
  const hits = current ? said.data?.hits ?? [] : [];
  const items = useMemo(() => {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const more = hits.map((h): Suggestion => ({
      k: "said", id: `t:${h.session_id}`, label: h.snippet, sub: `${h.title} · ${nameOf(h.project)}`, at: h.at, hit: hitTarget(h, asked),
      // A chat the sidebar doesn't list (another workspace, archived): its id is enough to open it.
      s: byId.get(h.session_id) ?? ({ id: h.session_id, title: h.title, project: h.project, updated: h.at } as SessionBrief),
    }));
    return [...local, ...more];
  }, [local, hits, sessions, nameOf, asked]);

  return {
    q, items,
    said: {
      short: open && q.length > 0 && q.length < TRANSCRIPT_MIN,
      busy: !!want && (!current || said.isFetching),
      error: current && said.isError,
      more: current && hits.length >= limit && limit < MORE_PAGE ? () => setLimit(MORE_PAGE) : null,
      empty: current && !said.isFetching && hits.length === 0,
    },
  };
}

const LABEL = { project: "PROJECTS", chat: "CHATS", said: "IN TRANSCRIPTS" } as const;

/** `text` with each `q` in it lit. */
function Lit({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const low = text.toLowerCase();
  const out: React.ReactNode[] = [];
  let i = 0;
  for (let j = low.indexOf(q); j >= 0 && out.length < 20; j = low.indexOf(q, i)) {
    if (j > i) out.push(text.slice(i, j));
    out.push(<b key={j} style={{ color: "var(--acc)", fontWeight: 600 }}>{text.slice(j, j + q.length)}</b>);
    i = j + q.length;
  }
  out.push(text.slice(i));
  return <>{out}</>;
}

export function SearchSuggest({ sug, at, onHover, onPick }: {
  sug: ReturnType<typeof useSuggestions>;
  at: number;
  onHover: (i: number) => void;
  onPick: (x: Suggestion) => void;
}) {
  const { q, items, said } = sug;
  const sectionHead = (label: string, extra?: React.ReactNode) => (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 9px 4px", fontSize: "var(--t8)", letterSpacing: ".18em", color: "var(--txl)" }}>
      <span>{label}</span>{extra}
    </div>
  );
  const saidHead = items.some((x) => x.k === "said") || said.busy || said.short || said.empty || said.error;
  if (!items.length && !saidHead) return null;
  let prev = "";
  return (
    <div role="listbox" aria-label="Search suggestions" onMouseDown={(e) => e.preventDefault()}
         style={{ position: "absolute", top: "calc(100% + 3px)", left: 0, right: 0, zIndex: 97, maxHeight: "min(62vh, 520px)", overflowY: "auto",
                  border: "1px solid color-mix(in srgb, var(--acc) 28%, transparent)", background: "var(--panel)",
                  boxShadow: "0 8px 22px var(--shadow-pop)", padding: "2px 3px 4px", animation: "mslide .16s ease backwards" }}>
      {items.map((x, i) => {
        const head = x.k !== prev ? sectionHead(LABEL[x.k], x.k === "said" && said.busy ? <Spinner /> : null) : null;
        prev = x.k;
        const on = i === at;
        return (
          <div key={x.id}>
            {head}
            <div role="option" aria-selected={on} id={`sug-${i}`}
                 onMouseEnter={() => onHover(i)} onClick={() => onPick(x)}
                 style={{ cursor: "pointer", padding: "5px 9px", display: "grid", gap: 2,
                          background: on ? "color-mix(in srgb, var(--acc) 12%, transparent)" : "transparent",
                          borderLeft: `2px solid ${on ? "var(--acc)" : "transparent"}` }}>
              <span style={{ fontSize: x.k === "said" ? "var(--t10)" : "var(--t11)", color: on ? "var(--txb)" : "var(--txd)",
                             overflow: "hidden", textOverflow: "ellipsis", whiteSpace: x.k === "said" ? "normal" : "nowrap",
                             display: x.k === "said" ? "-webkit-box" : undefined, WebkitLineClamp: x.k === "said" ? 2 : undefined, WebkitBoxOrient: "vertical" }}>
                <Lit text={x.label} q={q} />
              </span>
              <span style={{ fontSize: "var(--t9)", color: "var(--txl)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {x.k === "project" ? <Lit text={x.sub} q={q} /> : x.sub}{x.k === "said" && x.at ? ` · ${ago(x.at)}` : ""}
              </span>
            </div>
          </div>
        );
      })}
      {!items.some((x) => x.k === "said") && saidHead && (
        <>
          {sectionHead(LABEL.said, said.busy ? <Spinner /> : null)}
          <div style={{ padding: "3px 9px 6px", fontSize: "var(--t9)", color: "var(--txl)" }}>
            {said.short ? `Type ${TRANSCRIPT_MIN} letters to search what was said`
              : said.error ? "Couldn't search transcripts"
              : said.busy ? "Searching…" : "Nothing said matches"}
          </div>
        </>
      )}
      {said.more && (
        <button onClick={said.more}
                style={{ display: "block", width: "100%", textAlign: "left", appearance: "none", border: 0, background: "transparent", cursor: "pointer",
                         padding: "5px 9px", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: ".1em", color: "var(--acc)" }}>
          MORE IN TRANSCRIPTS ↓
        </button>
      )}
    </div>
  );
}
