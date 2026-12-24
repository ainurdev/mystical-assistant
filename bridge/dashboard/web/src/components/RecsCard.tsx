import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, ConciergeBell, CornerDownRight, Play, Undo2, X } from "lucide-react";
import { api } from "../api";
import { main } from "../lib/queries";
import { openSession } from "../lib/devicerun";
import { ago } from "../lib/surfaces";
import { findingWord, fromChat, openRecs, opening, startedWord, whyOf, type Origin, type Rec, type RecCards } from "../lib/recs";
import { saveNotes } from "../lib/recnotes";
import { Markdown } from "./Markdown";
import { RecNote } from "./RecNote";

/** Why a row is worth your time, or that nobody said. The Spin-off card's rows say it the same way. */
export function Why({ why }: { why: string | undefined }) {
  const w = whyOf(why);
  return <p className="rc-why" data-missing={w.missing || undefined}>{w.text}</p>;
}

const when = (at: number) => { const a = ago(at); return a === "now" ? "just now" : `${a} ago`; };

/** Where a row came from: the task, a link to its session, and which of its messages; else the chat. */
export function From({ o, here }: { o: Origin; here: string }) {
  const t = o.task;
  return (
    <div className="so-t2 rc-from">
      {t ? (
        <>
          <span>From</span>
          {t.session ? <button type="button" className="so-link" title={`Open task #${t.seq}: ${t.title}`} onClick={() => openSession(t.session)}>#{t.seq} {t.title}</button>
            : <span className="so-ct">#{t.seq} {t.title}</span>}
          {o.finding ? <span className="rc-n">· {findingWord(o)}</span> : null}
        </>
      ) : <span className="so-ct">{fromChat(o, o.chat === here)}</span>}
      {o.at ? <span className="so-dim rc-n">· {when(o.at)}</span> : null}
    </div>
  );
}

/** A Butler's recommended tasks (butler_recommend, bridge/butler_recs.py): optional work in its own
 *  project, under the reply that found it, in the Spin-off card's frame. Nothing runs until you press
 *  Start as Butler task, which makes it one task on this board; the row then links to it. Each row says
 *  why and where from without a click; the title opens the evidence and the brief its task gets. Each can
 *  carry your note (RecNote): one still being typed is saved before its row starts or is dismissed. */
export function RecsCard({ session, card }: { session: string; card: string }) {
  const read = main.recs({ session });
  const q = useQuery({ ...read, refetchInterval: (qq) =>
    qq.state.data?.cards.find((c) => c.id === card)?.rows.some(opening) ? 4000 : false });
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = q.data?.cards.find((c) => c.id === card)?.rows ?? [];
  if (!rows.length) return q.error ? <p className="so-err" role="alert">The recommendations didn't load: {q.error.message}</p> : null;
  const left = openRecs(rows);
  const act = async (run: (() => Promise<RecCards>) | null, noted: Rec[]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // A note that can't be saved stops here, so nothing starts without it.
      const put = async (got: RecCards) => { await qc.cancelQueries({ queryKey: read.queryKey }); qc.setQueryData(read.queryKey, got); return got; };
      await saveNotes(session, noted, async (id, text, rev) => put(await api.recsNote(session, id, text, rev)));
      if (run) await put(await run());
    } catch (e) {
      setError((e as Error).message);
      void qc.invalidateQueries({ queryKey: read.queryKey });     // refetch() alone may answer from a read just made
    } finally {
      setBusy(false);
    }
  };
  const start = (picks: Rec[]) => void act(() => api.recsStart(session, picks.map((r) => r.id)), picks);
  const note = (r: Rec) => <RecNote session={session} r={r} busy={busy} save={() => act(null, [r])} />;
  return (
    <div className="so">
      <div className="so-card" role="group" aria-label="Recommended tasks">
        <div className="so-h">
          <ConciergeBell size={15} aria-hidden />
          <b>Recommended tasks</b>
          <span>{left.length ? "nothing starts until you do" : "all decided"}</span>
        </div>
        {rows.map((r) => r.state === "open" ? (
          <div key={r.id} className="so-item">
            <div className="so-row">
              <div className="so-tx">
                <button type="button" className="so-t1 rc-t" aria-expanded={open === r.id} onClick={() => setOpen((o) => (o === r.id ? null : r.id))}>
                  {open === r.id ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}<span>{r.title}</span>
                </button>
                <div className="rc-b">
                  <Why why={r.why} />
                  <From o={r.origin} here={session} />
                  {r.after || r.node_name ? (
                    <div className="so-t2">
                      {r.after ? <span className="so-after"><CornerDownRight size={12} aria-hidden />after {r.after}</span> : null}
                      {r.node_name ? <span>runs on {r.node_name}</span> : null}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="so-ctl rc-ctl">
                <button type="button" className="so-btn" disabled={busy} aria-label={`Dismiss ${r.title}`} onClick={() => void act(() => api.recsDismiss(session, r.id, true), [r])}>
                  <X size={14} aria-hidden />Dismiss
                </button>
                <button type="button" className="so-btn" data-pri="" disabled={busy || !q.data?.can_start} aria-label={`Start as Butler task: ${r.title}`}
                  title={q.data?.can_start ? "One task on this Butler's board" : "This chat isn't a Butler any more"} onClick={() => start([r])}>
                  <Play size={12} aria-hidden />Start as Butler task
                </button>
              </div>
            </div>
            {note(r)}
            {open === r.id ? <Details r={r} /> : null}
          </div>
        ) : (
          <div key={r.id} className="so-item">
            <div className="so-row rc-over" data-off="">
              <span className="so-lead" aria-hidden>{r.state === "started" ? <Check size={14} className="rc-ok" /> : <X size={14} />}</span>
              <div className="so-tx">
                <div className="so-t1" data-plain="">{r.title}</div>
                <div className="so-t2">
                  {r.task ? r.task.session ? (
                    <button type="button" className="so-link" onClick={() => openSession(r.task!.session)}>{startedWord(r.task)}</button>
                  ) : <span>{startedWord(r.task)}</span> : <span>Dismissed</span>}
                  {r.task?.session ? <ArrowUpRight size={12} aria-hidden /> : null}
                  {r.task?.state === "failed" && r.task.note ? <span className="so-warn" title={r.task.note}>{r.task.note}</span> : null}
                </div>
              </div>
              {r.state === "dismissed" ? (
                <button type="button" className="so-btn" disabled={busy} aria-label={`Put back ${r.title}`} onClick={() => void act(() => api.recsDismiss(session, r.id, false), [])}>
                  <Undo2 size={13} aria-hidden />Put back
                </button>
              ) : null}
            </div>
            {note(r)}
          </div>
        ))}
        {error || left.length > 1 ? (
          <div className="so-f">
            {error ? <span className="so-warn rc-err" role="alert">{error}</span> : null}
            <span className="so-sp" />
            {left.length > 1 ? (
              <button type="button" className="so-btn" disabled={busy || !q.data?.can_start} onClick={() => start(left)}>
                <Play size={12} aria-hidden />Start all {left.length} as Butler tasks
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The evidence it cites, then what its task gets. */
function Details({ r }: { r: Rec }) {
  const links = r.sources.filter((s) => s.url), named = r.sources.filter((s) => !s.url);
  return (
    <div className="so-brief">
      {r.origin.finding ? <blockquote className="rc-q">{r.origin.finding.quote}</blockquote> : null}
      {links.length || named.length ? (
        <div className="so-src rc-src">
          {links.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer noopener">{s.ref || s.url.replace(/^https?:\/\//, "")} ↗</a>)}
          {named.map((s, i) => <span key={`n${i}`}>{[s.kind, s.ref].filter(Boolean).join(" ")}</span>)}
        </div>
      ) : null}
      <div className="rc-k">What the task gets</div>
      {r.brief ? <Markdown className="so-md">{r.brief}</Markdown> : <p>Only its title and the reason above: no brief was written.</p>}
    </div>
  );
}
