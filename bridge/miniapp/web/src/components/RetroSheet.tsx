import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Clock, Copy, ImagePlus, RotateCcw, Send, X } from "lucide-react";
import { api } from "../lib/api";
import {
  groups, handled, KIND_WORD, LATER_WORD, laterUntil, laterWord, nextOpen, ordered, pick, SECTION_HUE, SECTION_SHORT,
  SECTION_WORD, stateAfter, type LaterChoice, type RetroEdit, type RetroItem, type RetroView,
} from "../lib/retro";
import { Markdown } from "./Markdown";
import { DataView } from "./DataView";
import { CommandView, UnclearNote } from "./CommandView";
import { commandOf } from "../lib/shellview";
import "./retro.css";

/* A Butler's Retrospective on the phone (bridge/retro.py): the dashboard's card (dashboard
   components/RetroCard, design C of .mystical/drafts/butler-retro) inside the Butler sheet, with the
   strip's short labels, buttons that fill the row, and no keys. One item at a time; a pick doesn't
   move on, so a note can follow it, and Skip turns Next once the item is handled. The draft lives on
   the bridge (POST butler/retro/item as you go), so a retro started here continues on the dashboard.
   Read every 3 s while the sheet is open. */

const KEY = (session: string) => ["retro", session] as const;

export function RetroSheet({ session, off, onBoard, onOpenChat }: {
  session: string; off?: string; onBoard: () => void; onOpenChat: (sid: string) => void;
}) {
  // `off`: the Butler's machine runs a Mystical without Retro (bridge/butler.py retro_off); nothing to read.
  const q = useQuery({ queryKey: KEY(session), queryFn: () => api.retro(session), refetchInterval: 3000, retry: false, enabled: !off });
  const qc = useQueryClient();
  const v = q.data;
  const items = useMemo(() => v?.items ?? [], [v]);
  const [idx, setIdx] = useState(0);
  const [end, setEnd] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const seeded = useRef("");
  useEffect(() => {
    if (!v?.retro || seeded.current === v.retro.id || !items.length) return;
    seeded.current = v.retro.id;
    const k = nextOpen(items, 0);
    setIdx(k < 0 ? 0 : k);
    setEnd(false);
  }, [v?.retro, items]);
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);
  const k = Math.min(idx, Math.max(0, items.length - 1));
  const it = items[k];

  const put = useCallback((got: RetroItem) => {
    qc.setQueryData(KEY(session), (old: RetroView | undefined) => old && { ...old, items: old.items.map((x) => (x.id === got.id ? got : x)) });
  }, [qc, session]);
  const save = useCallback(async (edit: RetroEdit) => {
    setErr("");
    try { put(await api.retroItem(session, edit)); return true; }
    catch (e) { setErr((e as Error).message); return false; }
  }, [put, session]);
  const replyOf = (x: RetroItem) => drafts[x.id] ?? x.reply;
  const type = (x: RetroItem, text: string) => {
    setDrafts((d) => ({ ...d, [x.id]: text }));
    clearTimeout(timers.current[x.id]);
    timers.current[x.id] = setTimeout(() => {
      void save({ item: x.id, reply: text, state: stateAfter({ ...x, reply: text }) }).then((ok) => {
        if (ok) setDrafts((d) => { const n = { ...d }; if (n[x.id] === text) delete n[x.id]; return n; });
      });
    }, 600);
  };
  const flush = async () => {
    for (const [id, text] of Object.entries(drafts)) {
      clearTimeout(timers.current[id]);
      const x = items.find((i) => i.id === id);
      if (x) await save({ item: id, reply: text, state: stateAfter({ ...x, reply: text }) });
    }
    setDrafts({});
  };
  const go = (n: number) => { if (n >= items.length) { setEnd(true); return; } setEnd(false); setIdx(Math.max(0, n)); };
  const choose = (x: RetroItem, n: number) => {
    const picks = pick(x, n);
    void save({ item: x.id, picks, none: false, state: stateAfter({ ...x, picks, none: false, reply: replyOf(x) }) });
  };
  const none = (x: RetroItem) => {
    const on = !x.none;
    void save({ item: x.id, none: on, picks: [], state: stateAfter({ ...x, none: on, picks: [], reply: replyOf(x) }) });
  };
  const mark = (x: RetroItem, state: "done" | "open") => void save({ item: x.id, state });
  const addImage = async (x: RetroItem, file: File) => {
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
    await save({ item: x.id, add_image: data });
  };
  const run = async (what: string, fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(what); setErr("");
    try {
      await flush();
      await fn();
      after?.();
      void qc.invalidateQueries({ queryKey: KEY(session) });
      void qc.invalidateQueries({ queryKey: ["butler", session] });
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(""); }
  };
  const submit = () => void run("submit", () => api.retroSubmit(session), onBoard);
  const dismiss = () => void run("dismiss", () => api.retroDismiss(session), onBoard);
  const start = (scope: "since-last" | "24h" | "open") => void run("start", () => api.retroStart(session, scope));

  const r = v?.retro;
  const n = items.length;
  const h = items.filter(handled).length;
  const head = (
    <div className="rt-h">
      <RotateCcw size={13} aria-hidden className="rt-ic" />
      <span className="rt-k">Retro{r ? ` #${r.seq}` : ""}</span>
      <span className="rt-sp" />
      {n > 1 ? <span className="rt-prog"><b>{h}</b>/{n}</span> : null}
      <button type="button" className="dg-btn" onClick={onBoard}>Board</button>
    </div>
  );
  if (off) return <div className="rt">{head}<p className="rt-note" role="status">{off}</p></div>;
  if (!v) return <div className="rt">{head}<p className="rt-note">{q.error ? (q.error as Error).message : "Reading…"}</p></div>;
  if (!r || (r.state !== "building" && r.state !== "ready")) return <div className="rt">{head}<StartPanel busy={busy === "start"} err={err} onStart={start} /></div>;
  const building = r.state === "building";
  const progress = building && (
    <div className="rt-review">
      <span className="rt-building" role="status"><i aria-hidden />{r.note || "Reviewing conversations…"}</span>
      {r.can_stop ? (
        <button type="button" className="dg-btn" disabled={!!busy}
          onClick={() => void run("stop", () => api.retroStop(session, r.id))}>{busy === "stop" ? "Stopping…" : "Stop review"}</button>
      ) : <button type="button" className="dg-btn" onClick={dismiss} disabled={!!busy}>Dismiss</button>}
    </div>
  );
  if (!n) {
    const incomplete = r.note && r.note !== "nothing";
    const retryScope = incomplete && (r.scope === "24h" || r.scope === "since-last") ? r.scope : "open";
    return (
      <div className="rt">
        {head}
        {progress}
        {building ? <p className="rt-note">You can keep chatting with the Butler while Retro runs.</p> : (
          <div className="rt-end">
            <h3>{incomplete ? "Review incomplete" : "Nothing needs your attention"}</h3>
            <p className="rt-dim">{incomplete ? r.note : "No open decisions or follow-ups surfaced in this review."}</p>
            <div className="rt-row">
              {incomplete || r.scope !== "open" ? (
                <button type="button" className="dg-btn" disabled={!!busy} onClick={() => void run("start", async () => {
                  await api.retroDismiss(session);
                  await api.retroStart(session, retryScope);
                })}>{incomplete ? "Retry review" : "Review everything open"}</button>
              ) : null}
              <button type="button" className="dg-btn" disabled={!!busy} onClick={dismiss}>Close</button>
            </div>
          </div>
        )}
        {err ? <p className="rt-err" role="alert">{err}</p> : null}
      </div>
    );
  }

  const single = n === 1;
  return (
    <div className="rt" data-narrow="">
      {head}
      {progress}
      {!building && (r.lede || r.note) ? <p className="rt-lede">{r.lede || r.note}</p> : null}
      {!single && (
        <div className="rt-strip">
          {groups(items).map((g) => {
            const on = !end && g.id === it.section;
            return (
              <button type="button" key={g.id} className="rt-g" data-on={on || undefined} data-clear={!g.open || undefined}
                style={{ "--h": SECTION_HUE[g.id], "--n": g.items.length } as React.CSSProperties}
                aria-label={`${SECTION_WORD[g.id]}: ${g.open} open of ${g.items.length}`}
                onClick={() => go(items.indexOf(g.items.find((x) => !handled(x)) ?? g.items[0]))}>
                <span className="rt-gl"><span className="rt-nm">{SECTION_SHORT[g.id]}</span>
                  <span className="rt-ct">{g.open || <Check size={10} strokeWidth={3} aria-hidden />}</span></span>
                <span className="rt-tk">
                  {g.items.map((x) => <i key={x.id} data-h={handled(x) || undefined} data-l={x.state === "later" || undefined}
                    data-c={(!end && items.indexOf(x) === k) || undefined} />)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {end ? (
        <div className="rt-end">
          <h3>{n - h ? `${n - h} left untouched` : "All handled"}</h3>
          <p className="rt-dim">{n - h ? "Retro will check them again next time." : "Send it, and the Butler acts on each answer."}</p>
          <div className="rt-row">
            {n - h ? <button type="button" className="dg-btn" onClick={() => go(Math.max(0, nextOpen(items, 0)))}>First open one</button> : null}
            <button type="button" className="dg-btn" onClick={dismiss} disabled={!!busy}>Dismiss</button>
            <button type="button" className="dg-send" onClick={submit} disabled={!h || !!busy}>{busy === "submit" ? "Sending…" : "Submit to Butler"}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="rt-sec" style={{ color: SECTION_HUE[it.section] }}>{SECTION_WORD[it.section]}
            {!single ? <span className="rt-n">{k + 1} / {n}</span> : null}</div>
          <Focus it={it} reply={replyOf(it)} onPick={(j) => choose(it, j)} onNone={() => none(it)} onType={(t) => type(it, t)}
            onImage={(f) => void addImage(it, f)} onUnImage={(j) => void save({ item: it.id, remove_image: j })}
            onReopen={() => void save({ item: it.id, state: "open" })} onOpenChat={onOpenChat} />
          <div className="rt-nav">
            {!single ? <button type="button" className="dg-btn rt-big" disabled={k === 0} onClick={() => go(k - 1)} aria-label="Back"><ArrowLeft size={14} aria-hidden /></button> : null}
            {(it.kind === "ack" || it.kind === "action") && it.state !== "later" ? (
              <button type="button" className="dg-btn rt-big" aria-pressed={it.state === "done"} onClick={() => mark(it, it.state === "done" ? "open" : "done")}>
                <Check size={13} aria-hidden />{it.kind === "ack" ? "Got it" : "Done"}</button>
            ) : null}
            <LaterMenu it={it} onLater={(c) => void save({ item: it.id, later_until: laterUntil(c) })}
              onClear={() => void save({ item: it.id, state: stateAfter({ ...it, state: "open", reply: replyOf(it) }) })} />
            {single ? (
              <button type="button" className="dg-send rt-big" disabled={(!handled(it) && !replyOf(it).trim()) || !!busy} onClick={submit}>
                <Send size={12} aria-hidden /> {busy === "submit" ? "Sending…" : "Send"}</button>
            ) : (
              <button type="button" className={`${handled(it) ? "dg-send" : "dg-btn"} rt-big`} onClick={() => go(k + 1)}>
                {handled(it) ? "Next" : "Skip"}<ArrowRight size={13} aria-hidden /></button>
            )}
          </div>
          <div className="rt-foot">
            <span className="rt-dim">{Object.keys(drafts).length ? "Saving…" : "Saved as you go"}</span>
            <span className="rt-sp" />
            <button type="button" className="dg-btn" onClick={dismiss} disabled={!!busy}>Dismiss</button>
            {!single && <button type="button" className="dg-btn" onClick={submit} disabled={!h || !!busy}>{busy === "submit" ? "Sending…" : `Submit ${h}`}</button>}
          </div>
        </>
      )}
      {err ? <p className="rt-err" role="alert">{err}</p> : null}
    </div>
  );
}

function Focus({ it, reply, onPick, onNone, onType, onImage, onUnImage, onReopen, onOpenChat }: {
  it: RetroItem; reply: string; onPick: (k: number) => void; onNone: () => void; onType: (t: string) => void;
  onImage: (f: File) => void; onUnImage: (k: number) => void; onReopen: () => void; onOpenChat: (sid: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const closed = it.state === "done" || it.state === "later";
  const ph = it.kind === "text" ? "Type your answer. Markdown and images work."
    : it.picks.length || it.none ? (it.none ? "Your own answer…" : "Add a note (optional)…") : "Reply about this, or add context.";
  const choices = (it.kind === "choice" || it.kind === "multi" || it.kind === "permission") && it.presets.length > 0;
  return (
    <div className="rt-fc">
      <div className="rt-l1">
        {it.ref.seq ? (it.ref.session ? <button type="button" className="rt-task rt-link" onClick={() => onOpenChat(it.ref.session!)}>#{it.ref.seq} ↗</button>
          : <span className="rt-task">#{it.ref.seq}</span>) : null}
        {it.ref.improvement ? <span className="rt-src">Optional improvement</span>
          : it.ref.promised ? <span className="rt-src">Follow-up</span> : null}
        {it.source === "butler" ? <span className="rt-src">from the Butler</span> : null}
        <span className="rt-sp" />
        {it.state !== "open" ? <span className="rt-st" data-s={it.state}>{it.state === "later" ? `later · ${laterWord(it.later_until)}` : it.state}</span> : null}
      </div>
      <h3 className="rt-title">{it.title}</h3>
      {it.body ? <div className="rt-body"><Markdown>{it.body}</Markdown></div> : null}
      {it.why ? <p className="rt-why"><span>Why it matters</span>{it.why}</p> : null}
      {it.embed ? (
        <div className="rt-embed">
          <div className="rt-eh"><Copy size={11} aria-hidden />copied from {it.embed.from}</div>
          <div className="rt-eb">
            {it.embed.md ? <Markdown>{it.embed.md}</Markdown> : null}
            {(it.embed.views ?? []).map((ev, i) => <DataView key={i} ev={ev} />)}
            {it.embed.card?.kind === "permission" && it.embed.card.cmd ? <CommandView cmd={commandOf(it.embed.card)!} /> : it.embed.card?.kind === "permission" ? (
              <>
                <p className="rt-cmd-h">{it.embed.card.tool_name}{it.embed.card.summary ? ` · ${it.embed.card.summary}` : ""}</p>
                {it.embed.card.input ? <pre className="rt-cmd">{typeof it.embed.card.input.command === "string" ? `$ ${it.embed.card.input.command}` : JSON.stringify(it.embed.card.input, null, 2).slice(0, 2000)}</pre> : null}
                {it.embed.card.unclear ? <UnclearNote /> : null}
              </>
            ) : (it.embed.card?.questions ?? []).map((qq, i) => <p key={i} className="rt-q"><b>{qq.question}</b></p>)}
          </div>
        </div>
      ) : null}
      <div className="rt-type">{KIND_WORD[it.kind]}</div>
      {choices && !closed ? (
        <div className="rt-opts">
          {ordered(it.presets).map(({ p, k }) => (
            <button key={k} type="button" className="rt-opt" role={it.kind === "multi" ? "checkbox" : "radio"} aria-checked={it.picks.includes(k)}
              data-sel={it.picks.includes(k) || undefined} onClick={() => onPick(k)}>
              <span className="rt-dot" data-multi={it.kind === "multi" || undefined} aria-hidden />
              <span className="rt-ot"><span className="rt-ol">{p.label.replace(/\s*\(recommended\)\s*$/i, "")}{p.recommended ? <span className="rt-rec">recommended</span> : null}</span>
                {p.description ? <span className="rt-od">{p.description}</span> : null}</span>
            </button>
          ))}
          {it.kind !== "permission" ? (
            <button type="button" className="rt-opt rt-none" aria-checked={it.none} role="checkbox" data-sel={it.none || undefined} onClick={onNone}>
              <span className="rt-dot" aria-hidden /><span className="rt-ol">None of these, my own answer below</span></button>
          ) : null}
        </div>
      ) : null}
      {closed ? (
        <p className="rt-dim rt-closed">{it.state === "done" ? (it.kind === "action" ? "Marked done." : "Marked seen.") : `Back ${laterWord(it.later_until)}.`}
          <button type="button" className="dg-btn" onClick={onReopen}>Undo</button></p>
      ) : (
        <div className="rt-reply" data-big={it.kind === "text" || undefined}>
          <textarea value={reply} placeholder={ph} aria-label="Your reply" onChange={(e) => onType(e.target.value)} />
          <div className="rt-rb">
            {it.images.map((p, j) => <Thumb key={p} path={p} onRemove={() => onUnImage(j)} />)}
            <span className="rt-sp" />
            <button type="button" className="dg-btn" onClick={() => file.current?.click()}><ImagePlus size={13} aria-hidden />image</button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImage(f); e.target.value = ""; }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** An image you attached: fetched with the init-data header (an <img src> can't carry it). */
function Thumb({ path, onRemove }: { path: string; onRemove: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let gone = false, made = "";
    api.attachmentUrl(path).then((u) => { made = u; if (!gone) setUrl(u); }).catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return (
    <span className="rt-thumb">{url ? <img src={url} alt="" /> : null}
      <button type="button" aria-label="Remove image" onClick={onRemove}><X size={10} aria-hidden /></button></span>
  );
}

function LaterMenu({ it, onLater, onClear }: { it: RetroItem; onLater: (c: LaterChoice) => void; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="rt-later">
      <button type="button" className="dg-btn rt-big" aria-expanded={open} aria-pressed={it.state === "later"} onClick={() => setOpen((o) => !o)}>
        <Clock size={13} aria-hidden />Later</button>
      {open && (
        <span className="rt-menu" role="menu">
          {(Object.keys(LATER_WORD) as LaterChoice[]).map((c) => (
            <button key={c} type="button" role="menuitem" onClick={() => { onLater(c); setOpen(false); }}>{LATER_WORD[c]}</button>
          ))}
          {it.state === "later" ? <button type="button" role="menuitem" onClick={() => { onClear(); setOpen(false); }}>Not later</button> : null}
        </span>
      )}
    </span>
  );
}

function StartPanel({ busy, err, onStart }: { busy: boolean; err: string; onStart: (s: "since-last" | "24h" | "open") => void }) {
  const [scope, setScope] = useState<"since-last" | "24h" | "open">("since-last");
  return (
    <div className="rt-start">
      <p>Retro reads both sides of the Butler and task chats to find open decisions, follow-ups and optional improvements. It runs separately using the Butler’s model. Long histories take several calls. You can stop anytime.</p>
      <div className="rt-scope" role="radiogroup" aria-label="How far back">
        {([["since-last", "Since last retro"], ["24h", "Last 24 h"], ["open", "All open"]] as const).map(([id, word]) => (
          <button key={id} type="button" role="radio" aria-checked={scope === id} data-sel={scope === id || undefined} onClick={() => setScope(id)}>{word}</button>
        ))}
      </div>
      <div className="rt-row"><button type="button" className="dg-send" disabled={busy} onClick={() => onStart(scope)}>{busy ? "Starting…" : "Start the retro"}</button></div>
      {err ? <p className="rt-err" role="alert">{err}</p> : null}
    </div>
  );
}
