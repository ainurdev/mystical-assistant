/** What is still owed, by whom (bridge/butler_followups.py). Opening one reads it and settles nothing:
 *  only Resolve, with a result, does. A live card stays on its task and is never listed here. */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../api";
import { main } from "../lib/queries";
import { byOwner, changeOf, day, laterWord, morning, newsOf, originOf, type FollowPassage, type FollowUp, type FollowUps } from "../lib/followups";
import "./butlerFollowups.css";

const queryKey = (session: string) => ["butler-followups", session];
type Go = (session: string, turn?: string, seq?: number | null) => void;

export function ButlerFollowups({ session, onOpen, onBack, onChanged }: {
  session: string; onOpen: Go; onBack: () => void; onChanged: () => void;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null | undefined>();
  const [show, setShow] = useState({ later: false, resolved: false });
  const [skip, setSkip] = useState(0);
  const feed = useQuery({
    queryKey: [...queryKey(session), skip], queryFn: () => api.followups(session, skip),
    refetchInterval: 8000, retry: false, placeholderData: (was: FollowUps | undefined) => was,
  });
  const g = byOwner(feed.data?.items ?? []);
  const active = [...g.you, ...g.agent];
  // The first one starts open; after that, what you opened or shut stays as you left it.
  const shown = open === undefined ? active[0]?.id : open;
  const rows = (list: FollowUp[]) => list.map((f) => (
    <Row key={f.id} f={f} session={session} open={shown === f.id} onToggle={() => setOpen(shown === f.id ? null : f.id)} onOpen={onOpen}
      onDone={() => { onChanged(); void qc.invalidateQueries({ queryKey: queryKey(session) }); }} />
  ));
  const fold = (id: "later" | "resolved", word: string, n: number, list: ReactNode) => n > 0 && (
    <section aria-label={word}>
      <button type="button" className="fu-g" aria-expanded={show[id]} onClick={() => setShow({ ...show, [id]: !show[id] })}>
        {show[id] ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}{word} <span>{n}</span>
      </button>
      {show[id] && list}
    </section>
  );
  const err = feed.error as (Error & { status?: number }) | null;
  return <section className="fu" aria-label="Follow-ups">
    <button type="button" className="fu-b fu-back" onClick={onBack}>‹ Board</button>
    {err ? <p role="alert">{err.status === 404 ? "Follow-ups need a newer bridge: restart it (⟳ on the dashboard)." : err.message}</p>
      : feed.isPending ? <p role="status">Reading follow-ups…</p>
      : !active.length && <p>Nothing is owed right now. When finished work leaves you a step, or you save one from Updates, it stays here until you resolve it.</p>}
    {!!g.you.length && <section aria-label="You owe"><h3 className="fu-g">You owe <span>{g.you.length}</span></h3>{rows(g.you)}</section>}
    {!!g.agent.length && <section aria-label="Agents owe you"><h3 className="fu-g">Agents owe you <span>{g.agent.length}</span></h3>{rows(g.agent)}</section>}
    {fold("later", "Later", g.later.length, rows(g.later))}
    {fold("resolved", "Resolved", feed.data?.resolved ?? 0, <>
      {rows(g.resolved)}
      {(skip > 0 || feed.data?.more) && <div className="fu-acts fu-page">
        {skip > 0 && <button type="button" className="fu-b" onClick={() => setSkip(Math.max(0, skip - 20))}>‹ Newer</button>}
        {feed.data?.more && <button type="button" className="fu-b" onClick={() => setSkip(feed.data!.more!)}>Older ›</button>}
      </div>}
    </>)}
  </section>;
}

function Passage({ p, onOpen }: { p: FollowPassage; onOpen: Go }) {
  return p.session && p.turn
    ? <a className="fu-q" href={`#/s/${p.session}`} title="Show it in its chat"
        onClick={(e) => { e.preventDefault(); onOpen(p.session!, p.turn!, p.seq); }}>“{p.quote}”</a>
    : <span>“{p.quote}”</span>;
}

const ACT: Record<string, string> = { resolved: "Resolved", deferred: "Put off", reopened: "Reopened", saved: "Saved" };

function Row({ f, session, open, onToggle, onOpen, onDone }: {
  f: FollowUp; session: string; open: boolean; onToggle: () => void; onOpen: Go; onDone: () => void;
}) {
  const [step, setStep] = useState<"" | "resolve" | "later">("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const news = newsOf(f);
  const act = async (what: "defer" | "resolve" | "reopen", more: { until?: number | null; result?: string } = {}) => {
    setBusy(true);
    setErr("");
    try { await api.followup(session, what, f.id, more); setStep(""); setResult(""); onDone(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const past = f.log.filter((l) => l.act !== "saved");
  return <article className="fu-row" data-open={open || undefined}>
    <button type="button" className="fu-head" aria-expanded={open} onClick={onToggle}>
      {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
      <span>
        <strong>{f.title}</strong>
        {f.state === "resolved" ? <span className="fu-m">{day(f.at)} · {f.result}</span> : <>
          {!open && f.why && <span className="fu-m">{f.why}</span>}
          <span className="fu-m">{f.state === "later" ? `${laterWord(f)} · ` : ""}{originOf(f)}{f.asks.length > 1 ? ` · asked ${f.asks.length} times` : ""}
            {news && !open && <> · <b data-new={f.again || f.back || f.changed.length ? "" : undefined}>{news}</b></>}</span>
        </>}
      </span>
    </button>
    {open && <div className="fu-det">
      <dl>
        {f.state === "resolved" && <><dt>Result</dt><dd>{f.result}{f.by === "agent" && <span className="fu-m"> The agent’s own words.</span>}</dd></>}
        <dt>If it waits</dt><dd>{f.why || <span className="fu-m">Nobody said.</span>}</dd>
        {(f.changed.length > 0 || news) && <><dt>Since then</dt><dd>{(f.again || f.back || !f.changed.length) && <div>{news}</div>}{f.changed.map((c) => (
          <div key={c.task}>{changeOf(c)}{c.last && <>, last: <Passage p={c.last} onOpen={onOpen} /></>}</div>
        ))}</dd></>}
        <dt>{f.asks.length > 1 ? `Asked ${f.asks.length} times` : "From"}</dt>
        <dd>{[...f.asks].reverse().map((a, i) => (
          <div className="fu-ask" key={i}><span>{a.task ? `#${a.task} ` : ""}<Passage p={a} onOpen={onOpen} /></span><time title={new Date(a.at * 1000).toLocaleString()}>{day(a.at)}</time></div>
        ))}</dd>
        {past.length > 0 && <><dt>History</dt><dd>{past.map((l, i) => (
          <div key={i}>{ACT[l.act] ?? l.act} {day(l.at)}{l.text ? `: ${l.text}` : l.until ? ` until ${day(l.until)}` : ""}</div>
        ))}</dd></>}
      </dl>
      {f.in_retro && <p className="fu-m">It is also on your open Retro.</p>}
      {step === "resolve" ? (
        <form className="fu-form" onSubmit={(e) => { e.preventDefault(); if (result.trim()) void act("resolve", { result }); }}>
          <input autoFocus value={result} onChange={(e) => setResult(e.target.value)} maxLength={800} aria-label="How it ended"
            placeholder="How did it end? e.g. Tested, works" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setStep(""); } }} />
          <button type="submit" className="fu-b" data-pri="" disabled={busy || !result.trim()}>Resolve</button>
          <button type="button" className="fu-b" onClick={() => setStep("")}>Cancel</button>
        </form>
      ) : step === "later" ? (
        <div className="fu-acts" role="group" aria-label="Put it off until">
          <button type="button" className="fu-b" disabled={busy} onClick={() => void act("defer", { until: morning(1) })}>Tomorrow</button>
          <button type="button" className="fu-b" disabled={busy} onClick={() => void act("defer", { until: morning(7) })}>In a week</button>
          <button type="button" className="fu-b" disabled={busy} onClick={() => void act("defer", { until: null })}>No date</button>
          <button type="button" className="fu-b" onClick={() => setStep("")}>Cancel</button>
        </div>
      ) : (
        <div className="fu-acts">
          {f.state !== "resolved" && <>
            <button type="button" className="fu-b" data-pri="" onClick={() => setStep("resolve")}>Resolve…</button>
            <button type="button" className="fu-b" onClick={() => setStep("later")}>{f.state === "later" ? "Change date…" : "Later…"}</button>
          </>}
          {f.state !== "open" && <button type="button" className="fu-b" disabled={busy} onClick={() => void act("reopen")}>Reopen</button>}
          {f.task?.session && <button type="button" className="fu-b" onClick={() => onOpen(f.task!.session!)}>
            Open #{f.task.seq}{f.task.archived ? " (archived)" : ""} <ArrowUpRight size={14} aria-hidden /></button>}
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </div>}
  </article>;
}

/** Make a follow-up of one message. It asks for the step in your words: the message is only where it came from. */
export function SaveFollowUp({ session, source, task, onClose }: {
  session: string; source: string; task?: number | null; onClose: (saved: boolean) => void;
}) {
  const qc = useQueryClient();
  const had = useQuery({ queryKey: [...queryKey(session), 0], queryFn: () => api.followups(session, 0), retry: false });
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState("");
  const [owes, setOwes] = useState<"you" | "agent">("you");
  const [into, setInto] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const active = (had.data?.items ?? []).filter((f) => f.state !== "resolved");
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await api.followupSave(session, { source, ...(into ? { follow_up: into } : { title, why, owes }) });
      void qc.invalidateQueries({ queryKey: queryKey(session) });
      void qc.invalidateQueries({ queryKey: main.butler({ session }).queryKey });
      onClose(true);
    } catch (e) {
      setErr((e as { status?: number }).status === 404 ? "Follow-ups need a newer bridge: restart it (⟳ on the dashboard)." : (e as Error).message);
      setBusy(false);
    }
  };
  return <form className="fu-save" aria-label="Save as follow-up" onSubmit={(e) => { e.preventDefault(); void save(); }}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(false); } }}>
    {active.length > 0 && <label>Follow-up
      <select value={into} onChange={(e) => setInto(e.target.value)}>
        <option value="">A new one</option>
        {active.map((f) => <option key={f.id} value={f.id}>Same as: {f.title.slice(0, 80)}</option>)}
      </select></label>}
    {!into && <>
      <label>What is owed
        <input autoFocus value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder="Test it on the laptop after updating" /></label>
      <label>What waiting costs, if you know
        <input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></label>
      <div className="fu-acts" role="group" aria-label="Who owes it">
        <button type="button" className="fu-b" aria-pressed={owes === "you"} onClick={() => setOwes("you")}>I owe it</button>
        <button type="button" className="fu-b" aria-pressed={owes === "agent"} onClick={() => setOwes("agent")}>{task ? `#${task} owes it` : "The agent owes it"}</button>
      </div>
    </>}
    {err && <p role="alert">{err}</p>}
    <div className="fu-acts">
      <button type="submit" className="fu-b" data-pri="" disabled={busy || (!into && !title.trim())}>{into ? "Add to it" : "Save follow-up"}</button>
      <button type="button" className="fu-b" onClick={() => onClose(false)}>Cancel</button>
    </div>
  </form>;
}
