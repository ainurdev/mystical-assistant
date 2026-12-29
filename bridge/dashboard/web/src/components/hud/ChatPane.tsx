/* A chat in a split pane that isn't the one you're working in (lib/splits). The
 * chat you focus is the Main area's own (Terminal, wired to App); every other
 * chat in the tab is this: its transcript, read on its own, and the same
 * Composer under it, for its own session (App builds it: `composer`). The pane
 * holds what is that session's alone and live: whether a turn runs, its queue,
 * and its model / mode / effort picks, which it saves to the session as the
 * main chat does (api.setRunSettings). A Composer here is `secondary`: it never
 * takes the focus or the window's typed letters from the main one.
 *
 * It reads the same route App does (/local/sessions/:id: a tail on the first
 * read, then deltas from a cursor, merged by chat.mergeDelta), on its own
 * clock, not through the query cache: App's read of a session keeps its cursor
 * in the query's meta, and two observers of one key would share it. Every
 * 1.5 s while a turn runs, every 6 s otherwise, nothing while the page is
 * hidden. A question or permission waiting is answered from here too. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { anchorAt, forget, recall, remember, type Anchor } from "../../lib/scrollmem";
import { api, req, type SessionBrief, type Transcript as Read } from "../../api";
import { useSessionQueue } from "../design/useSessionQueue";
import { activeOf, mergeDelta, type Turn } from "../../chat";
import { urlOf } from "../../lib/queries";
import type { HudSettings } from "../../lib/theme";
import { ChatImagesScope } from "../../lib/chatimages";
import { cachedChat, keepChat, type Older } from "../../lib/chatcache";
import { leanAsk, settle, type Rows } from "../../lib/leanread";
import { hideQuiet } from "../../lib/butler";
import { Transcript } from "../Transcript";
import { ChatChromeContext } from "../../lib/chatchrome";
import { ProjectTile } from "../ui/ProjectTile";
import { projectName } from "../../lib/surfaces";
import { hairline } from "../../lib/shell";

const TAIL = 6;

/** What a pane's Composer needs that only the pane knows (App's `composer` builds the rest). */
export type PaneChat = {
  id: string;
  running: boolean;
  /** The running turn's id: Stop interrupts it. */
  activeId: string | null;
  queue: ReturnType<typeof useSessionQueue>;
  picks: { model: string; perm: string; effort: string };
  /** A model / mode / effort pick, shown at once and saved to the session. */
  pick: (half: "model" | "permission_mode" | "effort", value: string) => void;
  /** Read the chat again now (after a send, a stop). */
  kick: () => void;
};

export function ChatPane({ id, fresh, project, hud, brief, composer }: {
  id: string; project?: string | null; hud?: HudSettings; brief?: SessionBrief;
  /** Just joined the split: it opens on its latest rather than where it was left. */
  fresh?: boolean;
  composer: (c: PaneChat) => ReactNode;
}) {
  // Started from what this window last had of the chat (lib/chatcache): the Main area's
  // transcript hands it over when you focus another pane, so this pane is never blank.
  const [rawTurns, setTurns] = useState<Turn[]>(() => cachedChat(id)?.turns ?? []);
  const turns = useMemo(() => hideQuiet(rawTurns), [rawTurns]);
  const [err, setErr] = useState("");
  // The first read came back: an empty transcript from here on is an empty chat, not one still loading.
  const [read, setRead] = useState(() => !!cachedChat(id));
  const cursor = useRef(0);
  const rows = useRef<Rows | null>(null);
  const older = useRef<Older>({ has: false, seq: null, from: null, loading: false });
  const scroll = useRef<HTMLDivElement>(null);
  const active = activeOf(turns);
  const running = !!active;
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    let live = true, timer = 0;
    const kept = cachedChat(id);
    cursor.current = kept?.cursor ?? 0;
    rows.current = kept?.rows ?? null;
    older.current = kept?.older ?? { has: false, seq: null, from: null, loading: false };
    setTurns(kept?.turns ?? []);
    setRead(!!kept);
    const read = async () => {
      window.clearTimeout(timer);
      if (!document.hidden) {
        try {
          const asked = rows.current;
          const got = await req<Read>(urlOf("/local/sessions/:id", { id, cursor: cursor.current, ...leanAsk(asked), ...(cursor.current ? {} : { tail: TAIL }) }), { read: true });
          if (!live) return;
          const { t, rows: now } = settle(got, asked);
          rows.current = now;
          if (!cursor.current && t.has_older !== undefined)
            older.current = { has: !!t.has_older, seq: t.oldest_seq ?? null, from: t.tail_from ?? null, loading: false };
          cursor.current = t.next_cursor;
          setTurns((p) => mergeDelta(p, t));
          setRead(true);
          setErr("");
        } catch (e) { if (live) setErr(e instanceof Error ? e.message : "Couldn't read this chat."); }
      }
      if (live) timer = window.setTimeout(read, runningRef.current ? 1500 : 6000);
    };
    kick.current = () => void read();
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id]);
  const runningRef = useRef(running);
  runningRef.current = running;
  useEffect(() => { kick.current(); }, [running]);

  // Handed back to the Main area when you focus this pane (lib/chatcache).
  useEffect(() => {
    if (read) keepChat(id, { turns: rawTurns, cursor: cursor.current, older: older.current, rows: rows.current });
  }, [id, rawTurns, read]);

  // Where you were reading, kept in the same place the main chat keeps it (lib/scrollmem): a
  // pane is remounted every time its tab of the split is shown again, and the chat swaps
  // between this pane and the Main area's as you move between them. Back on the turn at the
  // top of the pane, as far into it as you were; the latest when that's where you were, or
  // when the chat has only just joined the split.
  const [place] = useState<Anchor | undefined>(() => { if (fresh) forget(id); return fresh ? undefined : recall(id); });
  const pending = useRef(place && place !== "bottom" ? place : null);
  // Stuck to the bottom while you're there, as the main chat is.
  const atEnd = useRef(!pending.current);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const a = pending.current;
    if (a) {
      const row = el.querySelector<HTMLElement>(`[data-key="${CSS.escape(a.turn)}"]`);
      if (!row) return;
      el.scrollTop = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop + a.off;
      pending.current = null;
      return;
    }
    if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [turns]);
  const keep = useRef(0);
  const onScroll = (el: HTMLDivElement) => {
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (pending.current || keep.current) return;
    keep.current = requestAnimationFrame(() => {
      keep.current = 0;
      if (atEnd.current) { remember(id, "bottom"); return; }
      const origin = el.getBoundingClientRect().top - el.scrollTop;
      const rows = [...el.querySelectorAll<HTMLElement>("[data-key]")].map((r) => {
        const b = r.getBoundingClientRect();
        return { key: r.getAttribute("data-key") ?? "", start: b.top - origin, end: b.bottom - origin };
      });
      const a = anchorAt(rows, el.scrollTop);
      if (a) remember(id, a);
    });
  };
  useEffect(() => () => cancelAnimationFrame(keep.current), []);

  const respond = (requestId: string, opts: { behavior?: "allow" | "deny"; answers?: unknown[] }) => {
    if (!active) return;
    void api.respond(active.id, { request_id: requestId, ...opts } as Parameters<typeof api.respond>[1]).then(() => kick.current(), () => {});
  };
  const queue = useSessionQueue(id);
  // The session's own picks, as the bridge has them; a pick here shows at once.
  const [picks, setPicks] = useState({ model: brief?.model ?? "", perm: brief?.permission_mode ?? "", effort: brief?.effort ?? "" });
  useEffect(() => {
    setPicks({ model: brief?.model ?? "", perm: brief?.permission_mode ?? "", effort: brief?.effort ?? "" });
  }, [id, brief?.model, brief?.permission_mode, brief?.effort]);
  const pick: PaneChat["pick"] = (half, value) => {
    const next = { ...picks, ...(half === "model" ? { model: value } : half === "permission_mode" ? { perm: value } : { effort: value }) };
    setPicks(next);
    void api.setRunSettings(id, { model: next.model, permission_mode: next.perm || undefined, effort: next.effort, pick: half })
      .then((r) => { if (half === "effort" && r.effort !== undefined) setPicks((p) => ({ ...p, effort: r.effort ?? "" })); })
      .catch(() => {});
  };
  const sent = () => { atEnd.current = true; kick.current(); };
  const compact = hud?.layout === "compact";
  // One line, as the main chat's nameplate is in the COMPACT layout: tile, title, branch.
  const plate = (
    <div className="nameplate" style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 1 auto", minWidth: 0 }}
      data-ctx-type={brief?.parent_session ? undefined : "session"} data-ctx-id={brief?.parent_session ? undefined : id} data-ctx-label={brief?.title || undefined}>
      {project && <span title={projectName(project)} style={{ display: "inline-flex", flex: "none" }}><ProjectTile project={project} /></span>}
      <span className="np-title" style={{ fontSize: "var(--t13)", lineHeight: "16px", letterSpacing: ".3px", color: "var(--txb)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
        {brief?.title || (brief?.parent_session ? "helper" : "new session")}
      </span>
      {brief?.branch && <>
        <span className="np-sep" style={hairline(9)} />
        <span className="np-branch" style={{ flex: "0 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--mono)", fontSize: "var(--t9)", color: "var(--purple-d)" }}>⎇ {brief.branch}</span>
      </>}
    </div>
  );

  return (
    <ChatImagesScope session={id} project={project ?? undefined}>
      {/* data-bg / data-layout and the scroller's type: what the main chat (Terminal) sets, so a reply reads the same in a pane */}
      <div className="cpane" data-bg={hud?.chatBg ?? "none"} data-layout={hud?.layout === "compact" ? "compact" : "default"}>
        {/* data-style, data-isle: the main chat's transcript look (index.css and spine.css key it off the scroller) */}
        <div className="cpane-scroll mscroll mscroll-bare" data-style="dossier" data-isle="bar" ref={scroll}
          style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t13)", lineHeight: 1.6, overflowWrap: "break-word" }}
          onScroll={(e) => onScroll(e.currentTarget)}>
          {err && !turns.length ? <p className="cpane-note">{err}</p> : null}
          {!err && !read ? <p className="cpane-note">Reading the chat…</p> : null}
          <Transcript turns={turns} activeId={active?.id ?? null} onRespond={respond} hud={hud} sessionKey={id} project={project} />
        </div>
        <div className="cpane-composer">
          {/* The COMPACT layout heads the composer with its chat's name, as the main chat's does (Terminal's nameplate);
              right-click on it is the session's menu (data-ctx-*). */}
          <ChatChromeContext.Provider value={{ compact, lead: compact ? plate : null, sendKey: hud?.sendKey ?? "enter" }}>
            {composer({ id, running, activeId: active?.id ?? null, queue, picks, pick, kick: sent })}
          </ChatChromeContext.Provider>
        </div>
      </div>
    </ChatImagesScope>
  );
}
