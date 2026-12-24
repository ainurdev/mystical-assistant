import { useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, ConciergeBell, Play, Undo2, X } from "lucide-react";
import { api } from "../lib/api";
import { useChat } from "../lib/chat";
import { findingWord, fromChat, openRecs, opening, startedWord, whyOf, type Rec, type RecCards } from "../lib/recs";
import { saveNotes } from "../lib/recnotes";
import { Markdown } from "./Markdown";
import { RecNote } from "./RecNote";

const read = (session: string, card: string) =>
  queryOptions({ queryKey: ["/api/butler/recs", session], queryFn: () => api.recs(session),
    refetchInterval: (q) => (q.state.data?.cards.find((c) => c.id === card)?.rows.some(opening) ? 5000 : false) });

/** A Butler's recommended tasks (bridge/butler_recs.py), as on the dashboard (its components/RecsCard): what,
 *  why and where from in view, the evidence and brief a tap away, and your note (RecNote), Start or Dismiss on
 *  each. A note still being typed is saved before its row starts or is dismissed. */
export function RecsCard({ session, card }: { session: string; card: string }) {
  const q = useQuery(read(session, card));
  const qc = useQueryClient();
  const { openSessionInProject } = useChat();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = q.data?.cards.find((c) => c.id === card)?.rows ?? [];
  if (!rows.length) return q.error ? <p className="so-bar-err" role="alert">The recommendations didn't load: {q.error.message}</p> : null;
  const left = openRecs(rows);
  const can = !!q.data?.can_start;
  const act = async (run: (() => Promise<RecCards>) | null, noted: Rec[]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // A note that can't be saved stops here, so nothing starts without it.
      const { queryKey } = read(session, card);
      const put = async (got: RecCards) => { await qc.cancelQueries({ queryKey }); qc.setQueryData(queryKey, got); return got; };
      await saveNotes(session, noted, async (id, text, rev) => put(await api.recsNote(session, id, text, rev)));
      if (!run) return;
      await put(await run());
      void qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes("butler") && x.queryKey[0] !== "/api/butler/recs" });
    } catch (e) {
      setError((e as Error).message);
      void q.refetch();
    } finally {
      setBusy(false);
    }
  };
  const note = (r: Rec) => <RecNote session={session} r={r} busy={busy} save={() => act(null, [r])} />;
  const go = (r: Rec, sid: string) => void openSessionInProject(r.project, sid);
  return (
    <div className="dg-card so-bar" role="group" aria-label="Recommended tasks">
      <div className="so-bar-h">
        <ConciergeBell size={14} aria-hidden />
        <span>Recommended tasks</span>
        <span className="so-bar-sp" />
        {left.length > 1 ? (
          <button type="button" className="dg-btn" disabled={busy || !can} onClick={() => void act(() => api.recsStart(session, left.map((r) => r.id)), left)}>Start all {left.length}</button>
        ) : null}
      </div>
      {error ? <p className="so-bar-err" role="alert">{error}</p> : null}
      <ul className="so-bar-rows rc-rows">
        {rows.map((r) => {
          const w = whyOf(r.why), from = r.origin.task;
          if (r.state !== "open") return (
            <li key={r.id} data-over="">
              <span className="rc-t">{r.state === "started" ? <Check size={13} aria-hidden /> : <X size={13} aria-hidden />}{r.title}</span>
              {r.task?.session ? <button type="button" onClick={() => go(r, r.task!.session)}>{startedWord(r.task)}<ArrowUpRight size={12} aria-hidden /></button>
                : r.task ? <small>{startedWord(r.task)}</small>
                : <button type="button" disabled={busy} aria-label={`Put back ${r.title}`} onClick={() => void act(() => api.recsDismiss(session, r.id, false), [])}><Undo2 size={12} aria-hidden />Dismissed. Put back</button>}
              {note(r)}
            </li>
          );
          return (
            <li key={r.id}>
              <button type="button" className="rc-t" aria-expanded={open === r.id} onClick={() => setOpen((o) => (o === r.id ? null : r.id))}>
                {open === r.id ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}{r.title}
              </button>
              <p className="rc-why" data-missing={w.missing || undefined}>{w.text}</p>
              {from?.session ? (
                <button type="button" className="rc-from" onClick={() => go(r, from.session)}>From #{from.seq} {from.title}{r.origin.finding ? ` · ${findingWord(r.origin)}` : ""}<ArrowUpRight size={12} aria-hidden /></button>
              ) : <small>{from ? `From #${from.seq} ${from.title}` : fromChat(r.origin, r.origin.chat === session)}</small>}
              {r.after ? <small>After {r.after}</small> : null}
              {r.node_name ? <small>Runs on {r.node_name}</small> : null}
              {open === r.id ? (
                <div className="rc-more">
                  {r.origin.finding ? <blockquote>{r.origin.finding.quote}</blockquote> : null}
                  {r.sources.map((s, i) => s.url ? <a key={i} href={s.url} target="_blank" rel="noreferrer noopener">{s.ref || s.url.replace(/^https?:\/\//, "")} ↗</a>
                    : <small key={i}>{[s.kind, s.ref].filter(Boolean).join(" ")}</small>)}
                  <small>What the task gets</small>
                  {r.brief ? <Markdown>{r.brief}</Markdown> : <p>Only its title and the reason above: no brief was written.</p>}
                </div>
              ) : null}
              {note(r)}
              <div className="rc-act">
                <button type="button" className="dg-btn" disabled={busy} aria-label={`Dismiss ${r.title}`} onClick={() => void act(() => api.recsDismiss(session, r.id, true), [r])}>Dismiss</button>
                <button type="button" className="dg-send" disabled={busy || !can} aria-label={`Start as Butler task: ${r.title}`} onClick={() => void act(() => api.recsStart(session, [r.id]), [r])}><Play size={11} aria-hidden /> Start as Butler task</button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
