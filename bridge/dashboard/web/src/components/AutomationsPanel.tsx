import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { autoRead } from "../lib/readapi";
import { openItemTab } from "../lib/itemtabs";
import { blank, clockWords, groupOf, lastTen, newDraft, nextWords, putNew, strip, triggerWords, type Auto, type Group, type Listing } from "../lib/autos";
import "./automations.css";

// AUTO in the rail: your automations (bridge/automations.py), as "what's going to run, and how did
// it go". A strip of the next 24 hours' runs, then Needs you / On / Off, each row with its trigger,
// its project, its last ten runs as ticks and when it runs next. A row opens its editor and + New
// the New tab, both main-area tabs (components/AutoTab), never a dialog, so a draft outlives
// leaving it. They aren't a project's or a chat's, so this looks the same wherever you open it;
// `project` is only what a New draft starts in.
//
// The dashboard's own copy: the Mini App keeps the older AutomationsPanel (a list and a dialog),
// which this file was a copy of until the rail rework (docs/superpowers/specs/right-rail-rework.md).

const errorOf = (e: unknown) => (e instanceof Error ? e.message : "That didn't work.");
const GROUPS: { id: Group; label: string }[] = [{ id: "needs", label: "Needs you" }, { id: "on", label: "On" }, { id: "off", label: "Off" }];
const projName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;

/** Open the New tab, starting it in `project` unless a draft is already under way. */
export function openNewAutomation(project: string) {
  const n = newDraft();
  if (!n || (!n.text.trim() && !n.d.prompt.trim() && !n.d.name.trim())) putNew({ text: n?.text ?? "", stage: "ask", d: blank(project), notes: [] });
  openItemTab({ kind: "auto", id: "new" }, "New automation");
}

function Strip({ autos, now }: { autos: Auto[]; now: number }) {
  const dots = strip(autos, now);
  const marks = [0, 0.25, 0.5, 0.75, 1].map((f) => clockWords(now + f * 86400, now).replace(/^\w{3} /, ""));
  return (
    <div className="au-day" aria-label={`Next 24 hours: ${dots.length} runs`}>
      <div className="au-day-h"><span>NEXT 24 H</span><span>{dots.length} run{dots.length === 1 ? "" : "s"}</span></div>
      <div className="au-tl">
        <span className="au-now" title="now" />
        {dots.map((d, i) => (
          <button type="button" key={`${d.id}-${i}`} className="au-ev" style={{ left: `${d.x * 100}%` }} title={`${d.name} · ${clockWords(d.at, now)}`}
            aria-label={`${d.name} at ${clockWords(d.at, now)}`} onClick={() => openItemTab({ kind: "auto", id: d.id }, d.name)} />
        ))}
      </div>
      <div className="au-tlx">{marks.map((m, i) => <span key={i}>{i === 0 ? `now ${m}` : m}</span>)}</div>
    </div>
  );
}

function Row({ a, now }: { a: Auto; now: number }) {
  const [next, under] = nextWords(a, now);
  const g = groupOf(a);
  const asks = g === "needs" && !a.running;
  return (
    <li>
      <button type="button" className="au-row2" onClick={() => openItemTab({ kind: "auto", id: a.id }, a.name)}>
        <span className="au-tx">
          <b>{a.name}</b>
          <small>{triggerWords(a.trigger)} · <span className="au-chip" title={a.project}>{projName(a.project)}</span></small>
          <span className="au-hist" aria-label="Last 10 runs">
            {lastTen(a.runs).map((t, i) => <i key={i} data-t={t} />)}
            <em>last 10</em>
          </span>
          {a.note ? <small className="au-note">⚠ {a.note}</small> : null}
        </span>
        <span className="au-nx" data-k={a.waiting || asks ? "ask" : !a.enabled ? "off" : "on"}>
          {a.waiting || asks ? "needs you" : next}
          {under && !a.waiting && !asks ? <small>{under}</small> : null}
        </span>
      </button>
    </li>
  );
}

export function AutomationsPanel({ project }: { project?: string | null; onOpen?: (sessionId: string) => void }) {
  const read = autoRead<Listing>();
  const q = useQuery({ ...read, refetchInterval: 5000 });
  const data = q.data ?? null;
  // The relative times move on their own between reads.
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now() / 1000), 30000); return () => window.clearInterval(t); }, []);
  useEffect(() => setNow(Date.now() / 1000), [q.dataUpdatedAt]);
  const autos = data?.automations ?? [];
  return (
    <div className="ds au au2">
      <div className="au-head">
        <span className="au-lab">AUTOMATIONS</span>
        <button type="button" className="dg-send au-new" disabled={!data} onClick={() => openNewAutomation(project ?? "")}><Plus size={13} /> New</button>
      </div>
      {q.error ? <p className="ds-err" role="alert">{errorOf(q.error)}</p> : null}
      {data ? <Strip autos={autos} now={now} /> : null}
      {data && !autos.length ? <p className="dg-empty">Nothing yet. An automation runs a prompt on a timer, some times a day, once at a set time, when a file changes, or when you send the bot a command.</p> : null}
      {GROUPS.map(({ id, label }) => {
        const rows = autos.filter((a) => groupOf(a) === id);
        if (!rows.length) return null;
        return (
          <section key={id} className="au-grp" data-group={id}>
            <div className="au-grp-h"><span>{label.toUpperCase()} · {rows.length}</span>{id === "on" ? <span>NEXT</span> : null}</div>
            <ul className="au-rows">{rows.map((a) => <Row key={a.id} a={a} now={now} />)}</ul>
          </section>
        );
      })}
    </div>
  );
}
