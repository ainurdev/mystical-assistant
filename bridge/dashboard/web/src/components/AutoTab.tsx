/* An automation in a main-area tab (lib/itemtabs "auto"): the New tab, or one automation's editor.
 *
 * New starts from a sentence. "Set it up ↵" sends it to automations/parse (bridge/autoparse.py:
 * rules, and a haiku call only for what they can't read), and the answer becomes a preview, nothing
 * saved yet: what it will do as a sentence of tokens you can change, the next three runs
 * (automations/preview), a test run of the draft (automations/try) with what a run tends to use,
 * then Create or the full form. Starters fill the sentence for you. The full form is every field
 * there is, every trigger kind and option the old dialog had.
 *
 * The editor reads like a document: the name, on/off and Run now; one sentence of tokens (when,
 * model, project, may, chat); the prompt as the main thing; "Only run if", the timer's check, with
 * the agent-drafted script and Test the check; and on the right this week's runs, the last runs
 * (what each said and the tokens it used, each opening its chat), the use per run and per month,
 * Duplicate and Delete. It saves as you go, debounced, and says when a save fails.
 *
 * Both keep their draft in lib/autos's store, not here: this component can be unmounted (the cap on
 * mounted item tabs, a reload) and the draft has to be there when you come back. Tokens, not
 * dollars, for what a run uses: see bridge/automations.py. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, Zap, Copy, Trash2, Activity, FolderOpen, ShieldCheck, Terminal, Plus } from "lucide-react";
import { autoCall, autoRead } from "../lib/readapi";
import { openItemTab } from "../lib/itemtabs";
import { openSession } from "../lib/devicerun";
import {
  DAY_SHORT, KINDS, MODES, blank, clockWords, editDraft, fromAuto, fromParsed, newDraft, putEdit, putNew, runsPerDay, tickOf, toBody, toTrigger,
  tokenWords, triggerWords, typicalTokens, useAutoDrafts, week, type Auto, type Draft, type Listing, type NewDraft, type Parsed,
} from "../lib/autos";
import "./automations.css";

const errorOf = (e: unknown) => (e instanceof Error ? e.message : "That didn't work.");
const projName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
const nowS = () => Date.now() / 1000;
const SAVE_MS = 800;

function useListing() {
  const read = autoRead<Listing>();
  const q = useQuery({ ...read, refetchInterval: 5000 });
  const qc = useQueryClient();
  const put = (r: Partial<Listing>) => { if (r.automations) qc.setQueryData(read.queryKey, r); else void qc.invalidateQueries({ queryKey: read.queryKey }); };
  return { q, data: q.data ?? null, put };
}

// --- The pieces both tabs use ------------------------------------------------------------------

type SetD = (patch: Partial<Draft>) => void;

/** When it runs: the kind, then that kind's fields. A timer's check is CheckFields'. */
function WhenFields({ d, set }: { d: Draft; set: SetD }) {
  return (
    <div className="au-when">
      <div className="ds-chips" role="radiogroup" aria-label="When">
        {KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={d.kind === k.id} className="dg-chip" onClick={() => set({ kind: k.id })}>{k.label}</button>)}
      </div>
      {d.kind === "timer" ? (
        <div className="au-row">
          <span>Every</span>
          <input type="number" min={1} value={d.every} aria-label="How often" onChange={(e) => set({ every: Math.max(1, Number(e.target.value) || 1) })} />
          <select value={d.unit} aria-label="Unit" onChange={(e) => set({ unit: Number(e.target.value) })}><option value={1}>minutes</option><option value={60}>hours</option><option value={1440}>days</option></select>
        </div>
      ) : null}
      {d.kind === "daily" ? (
        <>
          <div className="au-row">
            <input type="number" min={1} max={48} value={d.count} aria-label="Times a day" onChange={(e) => set({ count: Math.min(48, Math.max(1, Number(e.target.value) || 1)) })} />
            <span>{d.count === 1 ? "time a day, at" : "times a day, from"}</span>
            <input type="time" value={d.start} aria-label="First time" onChange={(e) => set({ start: e.target.value })} />
            {d.count > 1 ? <><span>to</span><input type="time" value={d.end} aria-label="Last time" onChange={(e) => set({ end: e.target.value })} /></> : null}
          </div>
          <div className="au-row" role="group" aria-label="On these days">
            <span>On</span>
            {DAY_SHORT.map((w, i) => {
              const on = !d.days.length || d.days.includes(i);
              return <button key={w} type="button" className="dg-chip au-dayc" aria-pressed={on}
                onClick={() => { const all = d.days.length ? d.days : [0, 1, 2, 3, 4, 5, 6]; const next = on ? all.filter((x) => x !== i) : [...all, i].sort(); if (next.length) set({ days: next.length === 7 ? [] : next }); }}>{w}</button>;
            })}
          </div>
        </>
      ) : null}
      {d.kind === "once" ? (
        <label className="ds-f"><span>Date and time, on this machine's clock</span>
          <input type="datetime-local" value={d.at} onChange={(e) => set({ at: e.target.value })} />
          <small className="au-hint">It runs one time, then switches itself off. If this machine is asleep then, it runs on waking, up to 12 hours late.</small>
        </label>
      ) : null}
      {d.kind === "path" ? <label className="ds-f"><span>Files or folders to watch, one per line, from the project or absolute</span><textarea rows={3} value={d.paths} placeholder={"src/\nnotes/inbox.md"} onChange={(e) => set({ paths: e.target.value })} /></label> : null}
      {d.kind === "telegram" ? <label className="ds-f"><span>Command for the bot. Anything after it reaches the agent</span><input value={d.word} placeholder="standup" onChange={(e) => set({ word: e.target.value })} /></label> : null}
    </div>
  );
}

/** A timer's check: a command or a script, an agent to draft one with you, and a test. */
function CheckFields({ d, set, onDraftScript, none }: { d: Draft; set: SetD; onDraftScript: (wanted: string) => Promise<void>; none?: boolean }) {
  const [wanted, setWanted] = useState("");
  const [tested, setTested] = useState("");
  const [err, setErr] = useState("");
  const test = async () => {
    setTested("Running it…");
    try {
      const r = await autoCall<{ go: boolean; why: string; output: string; error?: string }>("test", { project: d.project, trigger: toTrigger(d) });
      setTested(`${r.go ? "Yes, it would run" : "No, it wouldn't run"} (${r.why}).${r.output ? `\n${r.output.slice(-500)}` : ""}${r.error ? `\n${r.error}` : ""}`);
    } catch (e) { setTested(errorOf(e)); }
  };
  return (
    <div className="au-check">
      <div className="ds-chips" role="radiogroup" aria-label="Check with">
        {([...(none ? [["none", "No, just run"]] as const : []), ["command", "A command"], ["script", "A script"]] as const).map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={d.check === id} className="dg-chip" onClick={() => set({ check: id })}>{label}</button>)}
      </div>
      {d.check === "command" ? <label className="ds-f"><span>Command. Exit 0 means run</span><input value={d.command} placeholder="curl -sf https://example.com/status | grep -q down" onChange={(e) => set({ command: e.target.value })} /></label> : null}
      {d.check === "script" ? (
        <>
          <label className="ds-f"><span>Script file. Exit 0 means run, and what it prints reaches the agent</span><input value={d.script} placeholder="scripts/check-stock.sh" onChange={(e) => set({ script: e.target.value })} /></label>
          <label className="ds-f"><span>Don't have one? Say what it should check, and an agent drafts it with you</span><textarea rows={2} value={wanted} placeholder="Has the AAPL price dropped more than 3% today?" onChange={(e) => setWanted(e.target.value)} /></label>
          <div className="au-acts2">
            <button type="button" className="dg-btn" disabled={!wanted.trim() || !d.script.trim() || !d.project} onClick={() => { setErr(""); onDraftScript(wanted).catch((e) => setErr(errorOf(e))); }}>Draft it in a chat</button>
            <small className="au-hint">You go back and forth in that chat, and it saves to the path above when you say so. This automation waits for the file.</small>
          </div>
        </>
      ) : null}
      {d.check !== "none" ? <button type="button" className="dg-btn" disabled={!d.project} onClick={() => void test()}>Test the check</button> : null}
      {tested ? <pre className="au-tested" role="status">{tested}</pre> : null}
      {err ? <p className="ds-err" role="alert">{err}</p> : null}
    </div>
  );
}

/** One sentence of tokens: each part of the settings, changed where it's said. */
function Sentence({ d, set, projects, models, lead, unsure }: { d: Draft; set: SetD; projects: string[]; models: string[]; lead: "runs" | "will"; unsure?: boolean }) {
  const [when, setWhen] = useState(false);
  const words = triggerWords(toTrigger(d));
  const mode = MODES.find((m) => m.id === d.mode);
  return (
    <>
      <p className="au-sentence">
        {lead === "runs" ? "Runs " : ""}
        <button type="button" className="au-tok" data-warn={unsure || undefined} aria-expanded={when} onClick={() => setWhen((w) => !w)}>
          {lead === "runs" ? words[0].toLowerCase() + words.slice(1) : words}
        </button>
        {lead === "runs" ? " with " : ", run "}
        <select className="au-tok" value={d.model} aria-label="Model" onChange={(e) => set({ model: e.target.value })}>
          <option value="">the default model</option>
          {models.map((m) => <option key={m} value={m}>{m[0].toUpperCase() + m.slice(1)}</option>)}
        </select>
        {" in "}
        <select className="au-tok" value={d.project} aria-label="Project" data-warn={!d.project || undefined} onChange={(e) => set({ project: e.target.value })}>
          <option value="">pick a project</option>
          {projects.map((p) => <option key={p} value={p}>{projName(p)}</option>)}
        </select>
        {lead === "runs" ? ", may " : ", "}
        <select className="au-tok" value={d.mode} aria-label="What it may do" data-warn={d.mode === "bypassPermissions" || undefined} onChange={(e) => set({ mode: e.target.value })}>
          {MODES.map((m) => <option key={m.id} value={m.id}>{m.short}</option>)}
        </select>
        {lead === "runs" ? ", and keeps " : ", in "}
        <select className="au-tok" value={d.chat} aria-label="Where runs go" onChange={(e) => set({ chat: e.target.value as Draft["chat"] })}>
          <option value="new">a new chat each time</option>
          <option value="same">one chat that continues</option>
        </select>
        .
      </p>
      {mode?.id === "bypassPermissions" ? <small className="au-hint" data-warn>{mode.note}</small> : null}
      {when ? <div className="au-pop"><WhenFields d={d} set={set} /></div> : null}
    </>
  );
}

/** Every field, the old dialog's form in a tab. */
function FullForm({ d, set, projects, models, onDraftScript }: { d: Draft; set: SetD; projects: string[]; models: string[]; onDraftScript: (wanted: string) => Promise<void> }) {
  const mode = MODES.find((m) => m.id === d.mode);
  return (
    <div className="au-form2">
      <label className="ds-f"><span>Name</span><input value={d.name} placeholder="Morning weather" onChange={(e) => set({ name: e.target.value })} /></label>
      <label className="ds-f"><span>Project, for the agent to work in</span>
        <select value={d.project} onChange={(e) => set({ project: e.target.value })}>
          <option value="">Pick a project</option>
          {projects.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <div className="ds-f"><span>When</span><WhenFields d={d} set={set} /></div>
      {d.kind === "timer" ? (
        <div className="ds-f"><span>Then check first?</span><CheckFields d={d} set={set} onDraftScript={onDraftScript} none /></div>
      ) : null}
      <label className="ds-f"><span>What should the agent do?</span><textarea rows={5} value={d.prompt} placeholder="Check the forecast and tell me if I need an umbrella." onChange={(e) => set({ prompt: e.target.value })} /></label>
      <label className="ds-f"><span>What may it do?</span>
        <select value={d.mode} onChange={(e) => set({ mode: e.target.value })}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <small className="au-hint" data-warn={d.mode === "bypassPermissions" || undefined}>{mode?.note}</small>
      </label>
      <label className="ds-f"><span>Model</span>
        <select value={d.model} onChange={(e) => set({ model: e.target.value })}>
          <option value="">The default</option>
          {models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <div className="ds-f"><span>Where do runs go?</span>
        <div className="ds-chips" role="radiogroup">
          <button type="button" role="radio" aria-checked={d.chat === "new"} className="dg-chip" onClick={() => set({ chat: "new" })}>A new chat each time</button>
          <button type="button" role="radio" aria-checked={d.chat === "same"} className="dg-chip" onClick={() => set({ chat: "same" })}>One chat that continues</button>
        </div>
        <small className="au-hint">{d.chat === "same" ? "The agent remembers earlier runs, and each run costs more than the last." : "Runs stay independent and cheap."}</small>
      </div>
    </div>
  );
}

/** "~12k tokens a run · ~360k a month", or nothing when no run has said. */
function spendWords(tokens: number | null, d: Draft): string {
  if (tokens == null) return "";
  const day = runsPerDay(toTrigger(d));
  return `~${tokenWords(tokens)} tokens a run${day ? ` · ~${tokenWords(tokens * day * 30)} a month` : ""}`;
}

// --- New ---------------------------------------------------------------------------------------

const STARTERS: { icon: ReactNode; name: string; what: string; tag: string; text: string }[] = [
  { icon: <Activity size={16} />, name: "Daily standup", what: "Yesterday's commits and what's waiting", tag: "weekdays 09:00 · read only",
    text: "Every weekday at 9, look at yesterday's commits and anything waiting on me, and tell me what to start with. Don't change anything." },
  { icon: <FolderOpen size={16} />, name: "Watch a folder", what: "React when files land in a folder", tag: "on change · edits",
    text: "When inbox/ changes, read the new files, sort them into the right folders and tell me what came in." },
  { icon: <ShieldCheck size={16} />, name: "Nightly tests", what: "Run the suite, say what's red", tag: "daily 02:00 · edits",
    text: "Daily at 02:00, run the tests. If anything fails, run it alone, and tell me what's still red and why." },
  { icon: <Zap size={16} />, name: "Only if something changed", what: "A check decides; the agent runs only on yes", tag: "every 6 h · with a check",
    text: "Every 6 hours, look at what changed on the main branch since the last run and summarise it." },
  { icon: <Terminal size={16} />, name: "Bot command", what: "/standup on Telegram runs it", tag: "on /command",
    text: "On /standup, summarise what I did today across my projects. Don't change anything." },
];

function NewTab({ onClose }: { onClose: () => void }) {
  const { data, put } = useListing();
  const store = useAutoDrafts();
  const n: NewDraft = store.new ?? { text: "", stage: "ask", d: blank(""), notes: [] };
  const projects = data?.projects ?? [];
  const models = data?.models ?? [];
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [next, setNext] = useState<{ at?: number[]; err?: string }>({});
  const [tried, setTried] = useState<string | null>(null);
  const update = (patch: Partial<NewDraft>) => putNew({ ...(newDraft() ?? n), ...patch });
  const set: SetD = (patch) => update({ d: { ...(newDraft() ?? n).d, ...patch } });
  const d = n.d;
  const allRuns = useMemo(() => (data?.automations ?? []).flatMap((a) => a.runs), [data]);
  const estimate = spendWords(typicalTokens(allRuns), d);

  const setUp = async (text = n.text) => {
    if (!text.trim()) return;
    setBusy("Reading it…");
    setErr("");
    try {
      const p = await autoCall<Parsed>("parse", { text, project: d.project });
      update({ text, stage: "preview", d: fromParsed(p, d.project), notes: p.unparsed, found: p.found, by: p.by });
    } catch (e) { setErr(errorOf(e)); }
    setBusy("");
  };

  // The next three runs, from the bridge, as the draft's when changes.
  const sig = JSON.stringify([toTrigger(d), d.project]);
  useEffect(() => {
    if (n.stage === "ask") return;
    const t = toTrigger(d);
    if (t.kind === "path" || t.kind === "telegram") { setNext({ at: [] }); return; }
    const h = window.setTimeout(() => {
      autoCall<{ next: number[] }>("preview", { project: d.project, trigger: t }).then((r) => setNext({ at: r.next }), (e) => setNext({ err: errorOf(e) }));
    }, 300);
    return () => window.clearTimeout(h);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `sig` is the trigger and project
  }, [sig, n.stage]);

  const create = async () => {
    setBusy("Creating…");
    setErr("");
    try {
      const r = await autoCall<Listing & { automation: Auto }>("save", toBody(d));
      put(r);
      putNew(null);
      onClose();
      window.setTimeout(() => openItemTab({ kind: "auto", id: r.automation.id }, r.automation.name), 0);
    } catch (e) { setErr(errorOf(e)); }
    setBusy("");
  };
  const tryIt = async () => {
    setErr("");
    setTried("starting");
    try { setTried((await autoCall<{ session_id: string }>("try", toBody(d))).session_id); } catch (e) { setTried(null); setErr(errorOf(e)); }
  };
  const draftScript = async (wanted: string) => {
    const r = await autoCall<{ session_id: string }>("script", { project: d.project, description: wanted, path: d.script });
    const saved = await autoCall<Listing & { automation: Auto }>("save", toBody({ ...d, name: d.name || `Check: ${wanted.slice(0, 40)}`, prompt: d.prompt || wanted }));
    put(saved);
    putNew(null);
    openSession(r.session_id);
  };
  const discard = () => { putNew({ text: "", stage: "ask", d: blank(d.project), notes: [] }); setNext({}); setTried(null); setErr(""); };

  const starters = (
    <>
      <div className="au-or">OR START FROM ONE OF THESE</div>
      <div className="au-gal">
        {STARTERS.map((s) => (
          <button key={s.name} type="button" className="au-gc" onClick={() => { update({ text: s.text }); void setUp(s.text); }}>
            <span className="au-gi">{s.icon}</span><b>{s.name}</b><small>{s.what}</small><span className="au-w">{s.tag}</span>
          </button>
        ))}
        <button type="button" className="au-gc" data-blank onClick={() => update({ stage: "form", d: { ...blank(d.project), prompt: n.text } })}>
          <span className="au-gi"><Plus size={16} /></span><b>Blank</b><small>Fill every field yourself</small>
        </button>
      </div>
    </>
  );

  if (n.stage === "form") {
    return (
      <div className="au-tab">
        <div className="au-center">
          <div className="au-bar"><b>New automation</b><span className="au-grow" /><button type="button" className="dg-btn" onClick={() => update({ stage: n.text.trim() ? "preview" : "ask" })}>← Back</button></div>
          <FullForm d={d} set={set} projects={projects} models={models} onDraftScript={draftScript} />
          {err ? <p className="ds-err" role="alert">{err}</p> : null}
          <div className="au-end">
            <button type="button" className="dg-btn" onClick={discard}>Discard</button>
            <button type="button" className="dg-send" disabled={!!busy} onClick={() => void create()}>{busy || "Create"}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="au-tab">
      <div className="au-center">
        <p className="au-ask">What should run on its own?</p>
        <p className="au-asksub">Say it the way you'd tell a person. It fills in the when, where and how; you see the same preview as the form, test it, and only then create it.</p>
        <div className="au-big">
          <textarea value={n.text} rows={4} aria-label="What should run, and when" autoFocus
            placeholder="Every weekday at 9, look at yesterday's commits and tell me what to start with. Don't change anything."
            onChange={(e) => update({ text: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void setUp(); } }} />
          <div className="au-row2b">
            <small className="au-hint">Shift+Enter for a new line.</small>
            <span className="au-grow" />
            {n.stage === "preview" || n.text.trim() ? <button type="button" className="dg-btn" onClick={discard}>Discard</button> : null}
            <button type="button" className="dg-send" disabled={!n.text.trim() || !!busy} onClick={() => void setUp()}>{busy || "Set it up ↵"}</button>
          </div>
        </div>
        {err ? <p className="ds-err" role="alert">{err}</p> : null}
        {n.stage === "preview" ? (
          <div className="au-parse">
            <h6>PREVIEW · NOTHING SAVED YET{n.by === "model" ? <span> · read by haiku</span> : null}</h6>
            {n.notes.length ? <ul className="au-notes" role="status">{n.notes.map((x) => <li key={x}>{x}</li>)}</ul> : null}
            <div className="au-pvg">
              <div className="au-box au-will">
                <h5>IT WILL</h5>
                <Sentence d={d} set={set} projects={projects} models={models} lead="will" unsure={!(n.found ?? []).includes("when")} />
                <label className="au-named"><span>Called</span><input value={d.name} aria-label="Name" onChange={(e) => set({ name: e.target.value })} /></label>
                <label className="au-named au-asks"><span>Asking</span><textarea rows={3} value={d.prompt} aria-label="The prompt" onChange={(e) => set({ prompt: e.target.value })} /></label>
              </div>
              <div className="au-box">
                <h5>NEXT RUNS</h5>
                <div className="au-runs">
                  {next.err ? <span className="ds-err">{next.err}</span>
                    : d.kind === "path" || d.kind === "telegram" ? <span>{triggerWords(toTrigger(d))}</span>
                    : next.at?.length ? next.at.map((t) => <span key={t}>{new Date(t * 1000).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} · {clockWords(t, t)}</span>)
                    : next.at ? <span>No run to come: pick a later time.</span> : <span>…</span>}
                </div>
              </div>
              <div className="au-box">
                <h5>TEST RUN</h5>
                <button type="button" className="dg-btn au-full" disabled={tried === "starting" || !d.project} onClick={() => void tryIt()}><Play size={12} /> Run it once now</button>
                {tried && tried !== "starting" ? <button type="button" className="au-link" onClick={() => openSession(tried)}>It's running in a new chat ↗</button> : null}
                <small className="au-est">{estimate ? `${estimate}, going by your other automations` : "What a run uses shows after its first run."}</small>
              </div>
            </div>
            <div className="au-end">
              <button type="button" className="dg-btn" onClick={() => update({ stage: "form" })}>Open the full form</button>
              <button type="button" className="dg-send" disabled={!!busy} onClick={() => void create()}>{busy === "Creating…" ? busy : "Create"}</button>
            </div>
          </div>
        ) : null}
        {starters}
      </div>
    </div>
  );
}

// --- The editor --------------------------------------------------------------------------------

function ago(sec: number, now: number) {
  const s = now - sec;
  if (s < 10) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  return clockWords(sec, now);
}

function Editor({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, q, put } = useListing();
  const store = useAutoDrafts();
  const a = data?.automations.find((x) => x.id === id);
  const pending = store.edits[id];
  const d = pending ?? (a ? fromAuto(a) : null);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [all, setAll] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [now, setNow] = useState(nowS);
  useEffect(() => { const t = window.setInterval(() => setNow(nowS()), 30000); return () => window.clearInterval(t); }, []);
  const projects = data?.projects ?? [];
  const models = data?.models ?? [];

  // Autosave: what you changed goes to the bridge once you stop for a moment.
  const latest = useRef(pending);
  latest.current = pending;
  useEffect(() => {
    if (!pending) return;
    const h = window.setTimeout(() => {
      setSaving(true);
      autoCall<Listing & { automation: Auto }>("save", toBody(pending)).then((r) => {
        if (latest.current === pending) putEdit(id, null);    // nothing new came in while it saved
        put(r);
        setErr("");
        setSaved(nowS());
      }, (e) => setErr(errorOf(e))).finally(() => setSaving(false));
    }, SAVE_MS);
    return () => window.clearTimeout(h);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new draft object is a new edit
  }, [pending]);

  if (!d || !a) {
    if (q.isPending) return <div className="au-tab"><p className="dg-empty au-pad">Reading it…</p></div>;
    return (
      <div className="au-tab"><div className="au-pad">
        <p className="dg-empty">{q.error ? errorOf(q.error) : "This automation is gone: it was deleted."}</p>
        <button type="button" className="dg-btn" onClick={() => { putEdit(id, null); onClose(); }}>Close the tab</button>
      </div></div>
    );
  }
  const set: SetD = (patch) => putEdit(id, { ...(editDraft(id) ?? d), ...patch });
  const act = (path: string, body: Record<string, unknown>) =>
    autoCall<Listing & { session_id?: string }>(path, body).then((r) => { put(r); setErr(""); return r; }, (e) => { setErr(errorOf(e)); return null; });
  const draftScript = async (wanted: string) => {
    const r = await autoCall<{ session_id: string }>("script", { project: d.project, description: wanted, path: d.script });
    openSession(r.session_id);
  };
  const duplicate = async () => {
    const r = await act("save", { ...toBody(d), id: undefined, name: `${d.name} copy`.slice(0, 80), enabled: false }) as (Listing & { automation?: Auto }) | null;
    if (r?.automation) openItemTab({ kind: "auto", id: r.automation.id }, r.automation.name);
  };
  const runs = [...a.runs].reverse();
  const wk = week(a.runs, now);
  const tok = typicalTokens(a.runs);
  const use = spendWords(tok, d);
  const timer = d.kind === "timer";
  const gate = timer && d.check !== "none";
  const status = err ? "" : saving ? "Saving…" : pending ? "Unsaved" : saved ? `Saved ${ago(saved, now)}` : "Saved";

  return (
    <div className="au-tab au-ed">
      <div className="au-edl">
        <div className="au-ename">
          <input className="au-h2" value={d.name} aria-label="Name" onChange={(e) => set({ name: e.target.value })} />
          <button type="button" className="au-switch" role="switch" aria-checked={a.enabled} aria-label={`${a.name} on or off`} onClick={() => void act("toggle", { id, on: !a.enabled })}><i /></button>
          <button type="button" className="dg-btn" disabled={a.running} onClick={() => void act("run", { id }).then((r) => { if (r?.session_id) openSession(r.session_id); })}>
            <Play size={11} /> {a.running ? "Running" : "Run now"}
          </button>
        </div>
        {a.note ? <p className="au-note" role="status">⚠ {a.note}</p> : null}
        <Sentence d={d} set={set} projects={projects} models={models} lead="runs" />
        <div className="au-pbox">
          <textarea value={d.prompt} aria-label="What the agent should do" placeholder="What should the agent do?" onChange={(e) => set({ prompt: e.target.value })} />
          <div className="au-pf">
            <span className="au-grow" />
            {err ? <span className="ds-err" role="alert">Not saved: {err}</span> : <span className="au-saved" role="status">{status}</span>}
          </div>
        </div>
        <div className="au-gate" data-on={gate || undefined}>
          <div className="au-gt">
            <Zap size={14} /> Only run if <span className="au-grow" />
            <button type="button" className="au-switch" role="switch" aria-checked={gate} aria-label="Only run if a check says yes" disabled={!timer}
              onClick={() => set({ check: gate ? "none" : "command" })}><i /></button>
          </div>
          {!timer ? <small className="au-hint">Only a timer checks first. Make it a timer (the first token above) to add a command or script that decides.</small>
            : !gate ? <small className="au-hint">Add a command or script; the agent starts only when it exits 0, and gets what it printed.</small>
            : <CheckFields d={d} set={set} onDraftScript={draftScript} />}
        </div>
      </div>
      <aside className="au-edr">
        <div className="au-h5"><span>THIS WEEK</span><span>{wk.reduce((n, x) => n + x.n, 0)} runs</span></div>
        <div className="au-wk">
          {wk.map((x, i) => (
            <div key={i} title={`${DAY_SHORT[i]}: ${x.n} run${x.n === 1 ? "" : "s"}`}>
              {DAY_SHORT[i][0]}<i><b data-t={x.worst} style={{ height: `${Math.min(100, x.n * 25)}%` }} /></i>
            </div>
          ))}
        </div>
        <div className="au-h5"><span>LAST RUNS</span>{runs.length > 5 ? <button type="button" className="au-link" onClick={() => setAll((v) => !v)}>{all ? "fewer" : `all ${runs.length}`} ↗</button> : null}</div>
        {!runs.length ? <p className="dg-empty">No runs yet.</p> : null}
        <ul className="au-lruns">
          {(all ? runs : runs.slice(0, 5)).map((r) => (
            <li key={`${r.at}-${r.session_id}`}>
              <button type="button" onClick={() => openSession(r.session_id)} title="Open its chat">
                <span className="au-s" data-t={tickOf(r)} />
                <span className="au-t">{clockWords(r.at, now)}</span>
                <span className="au-w">{r.status === "running" ? "running now" : r.said || r.why}</span>
                {typeof r.tokens === "number" ? <span className="au-c">{tokenWords(r.tokens)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {use ? <><div className="au-h5"><span>USE</span><span /></div><p className="au-use">{use}</p></> : null}
        <div className="au-two">
          <button type="button" className="dg-btn" onClick={() => void duplicate()}><Copy size={12} /> Duplicate</button>
          {confirm ? <button type="button" className="dg-btn dg-danger" onClick={() => void act("delete", { id }).then((r) => { if (r) { putEdit(id, null); onClose(); } })}>Really delete</button>
            : <button type="button" className="dg-btn au-del" onClick={() => setConfirm(true)}><Trash2 size={12} /> Delete</button>}
        </div>
      </aside>
    </div>
  );
}

export function AutoTab({ id, onClose }: { id: string; onClose: () => void }) {
  return id === "new" ? <NewTab onClose={onClose} /> : <Editor id={id} onClose={onClose} />;
}
