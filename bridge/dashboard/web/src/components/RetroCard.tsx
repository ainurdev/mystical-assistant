import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Clock, Copy, ImagePlus, RotateCcw, Send, X } from "lucide-react";
import { api, type RetroItem, type RetroView, type RetroEdit } from "../api";
import { main } from "../lib/queries";
import { openSession } from "../lib/devicerun";
import {
  groups, handled, KIND_WORD, LATER_WORD, laterUntil, laterWord, nextOpen, ordered, pick, SECTION_HUE, SECTION_MID,
  SECTION_SHORT, SECTION_WORD, stateAfter, type LaterChoice,
} from "../lib/retro";
import { Markdown } from "./Markdown";
import { DataView } from "./DataView";
import { CommandView, UnclearNote } from "./CommandView";
import { commandOf } from "../lib/shellview";
import "./retro.css";

/** A Butler's Retrospective (bridge/retro.py), one item at a time: a strip of the sections (one tinted
 *  box each, with what is still open), the item in focus with its source copied in, the answer
 *  type (presets with the recommended one on top, as the question card has them, or your
 *  words), a reply box that is always open, and Skip that turns Next once the item is handled. A pick
 *  doesn't move on: you may still want to add a note (2026-12-17, the user's call).
 *
 *  It takes the board's place while it is open (ButlerBoard): the board above the composer is where
 *  the Butler's "needs you" already lives, and a card in the transcript would scroll away.
 *
 *  Every change is saved on the bridge as you make it (POST butler/retro/item), so the dashboard and
 *  the Mini App edit one draft; the reply is saved 600 ms after you stop typing. Read every 3 s. */
export function RetroCard({ session, narrow = false, onBoard }: { session: string; narrow?: boolean; onBoard: () => void }) {
  const read = main.retro({ session });
  const q = useQuery(read);
  const qc = useQueryClient();
  const v = q.data;
  const items = useMemo(() => v?.items ?? [], [v]);
  const [idx, setIdx] = useState(0);
  const [end, setEnd] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  // Your typing, ahead of the bridge: shown over its copy until saved, so a poll never eats a keystroke.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const seeded = useRef("");
  // A retro opens on its first open item.
  useEffect(() => {
    if (!v?.retro || seeded.current === v.retro.id || !items.length) return;
    seeded.current = v.retro.id;
    const k = nextOpen(items, 0);
    setIdx(k < 0 ? 0 : k);
    setEnd(false);
  }, [v?.retro, items]);
  const k = Math.min(idx, Math.max(0, items.length - 1));
  const it = items[k];

  const put = useCallback((got: RetroItem) => {
    qc.setQueryData(read.queryKey, (old: RetroView | undefined) => old && {
      ...old, items: old.items.map((x) => (x.id === got.id ? got : x)),
      handled: old.items.filter((x) => (x.id === got.id ? handled(got) : handled(x))).length,
    });
  }, [qc, read.queryKey]);
  const save = useCallback(async (edit: RetroEdit) => {
    setErr("");
    try {
      put(await api.retroItem(session, edit));
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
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
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);
  const flush = async () => {
    for (const [id, text] of Object.entries(drafts)) {
      clearTimeout(timers.current[id]);
      const x = items.find((i) => i.id === id);
      if (x) await save({ item: id, reply: text, state: stateAfter({ ...x, reply: text }) });
    }
    setDrafts({});
  };

  const go = (n: number) => {
    if (n >= items.length) { setEnd(true); return; }
    setEnd(false);
    setIdx(Math.max(0, n));
  };
  const choose = (x: RetroItem, n: number) => {
    const picks = pick(x, n);
    void save({ item: x.id, picks, none: false, state: stateAfter({ ...x, picks, none: false, reply: replyOf(x) }) });
  };
  const none = (x: RetroItem) => {
    const on = !x.none;
    void save({ item: x.id, none: on, picks: [], state: stateAfter({ ...x, none: on, picks: [], reply: replyOf(x) }) });
  };
  const mark = (x: RetroItem, state: "done" | "open") => void save({ item: x.id, state });
  const later = (x: RetroItem, c: LaterChoice) => void save({ item: x.id, later_until: laterUntil(c) });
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
      void qc.invalidateQueries({ queryKey: read.queryKey });
      void qc.invalidateQueries({ queryKey: main.butler({ session }).queryKey });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const submit = () => void run("submit", () => api.retroSubmit(session), onBoard);
  const dismiss = () => void run("dismiss", () => api.retroDismiss(session), onBoard);
  const start = (scope: "since-last" | "24h" | "open") => void run("start", () => api.retroStart(session, scope));

  // Keys, while the card has the focus and you aren't typing: 1-9 pick, e got it, h later, ⏎/→ next, ← back.
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    if (!it || end || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "BUTTON" && e.key === "Enter") return;
    if (tag === "TEXTAREA" || tag === "INPUT") {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(k + 1); }
      return;
    }
    const n = Number(e.key);
    if (n >= 1 && n <= 9 && n <= it.presets.length && !handledOut(it)) { e.preventDefault(); choose(it, ordered(it.presets)[n - 1].k); }
    else if (e.key === "e" && (it.kind === "ack" || it.kind === "action")) { e.preventDefault(); mark(it, it.state === "done" ? "open" : "done"); }
    else if (e.key === "h") { e.preventDefault(); later(it, "tomorrow"); }
    else if (e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); go(k + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); end ? setEnd(false) : go(k - 1); }
  };

  const r = v?.retro;
  const n = items.length;
  const h = items.filter(handled).length;
  const head = (
    <div className="rt-h">
      <RotateCcw size={13} aria-hidden className="rt-ic" />
      <span className="caps rt-k">Retro{r ? ` #${r.seq}` : ""}</span>
      {r?.since && !narrow ? <span className="rt-span">since {sinceWord(r.since)}</span> : null}
      <span className="rt-sp" />
      {n > 1 ? <span className="rt-prog" title={`${h} of ${n} handled`}><b>{h}</b>/{n}</span> : null}
      <button type="button" className="bb-act" onClick={onBoard} title="Back to the board; the retro keeps its draft">Board</button>
    </div>
  );

  if (!v) return <div className="rt">{head}<p className="rt-note">{q.error ? (q.error as Error).message : "Reading…"}</p></div>;
  if (!r || (r.state !== "building" && r.state !== "ready")) return (
    <div className="rt">{head}<StartPanel busy={busy === "start"} onStart={start} err={err} /></div>
  );
  const building = r.state === "building";
  const progress = building && (
    <div className="rt-review">
      <span className="rt-building" role="status"><i aria-hidden />{r.note || "Reviewing conversations…"}</span>
      {r.can_stop ? (
        <button type="button" className="bb-act" disabled={!!busy}
          onClick={() => void run("stop", () => api.retroStop(session, r.id))}>{busy === "stop" ? "Stopping…" : "Stop review"}</button>
      ) : <button type="button" className="bb-act" onClick={dismiss} disabled={!!busy}>Dismiss</button>}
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
                <button type="button" className="bb-act" disabled={!!busy} onClick={() => void run("start", async () => {
                  await api.retroDismiss(session);
                  await api.retroStart(session, retryScope);
                })}>{incomplete ? "Retry review" : "Review everything open"}</button>
              ) : null}
              <button type="button" className="bb-act" disabled={!!busy} onClick={dismiss}>Close</button>
            </div>
          </div>
        )}
        {err ? <p className="bb-err" role="alert">{err}</p> : null}
      </div>
    );
  }

  const single = n === 1;
  const gs = groups(items);
  const sec = it.section;
  const inSec = items.filter((x) => x.section === sec);
  return (
    <div className="rt" ref={box} tabIndex={-1} onKeyDown={onKey} data-narrow={narrow || undefined}>
      {head}
      {progress}
      {!building && (r.lede || r.note) ? <p className="rt-lede">{r.lede || r.note}</p> : null}
      {!single && (
        <div className="rt-strip" role="tablist" aria-label="Sections">
          {gs.map((g) => {
            const on = !end && g.id === sec;
            return (
              <div key={g.id} role="tab" aria-selected={on} tabIndex={0} className="rt-g" data-on={on || undefined} data-clear={!g.open || undefined}
                style={{ "--h": SECTION_HUE[g.id], "--n": g.items.length } as React.CSSProperties}
                title={`${SECTION_WORD[g.id]}: ${g.open} open of ${g.items.length}`}
                onClick={() => { const first = items.indexOf(g.items.find((x) => !handled(x)) ?? g.items[0]); go(first); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); go(items.indexOf(g.items[0])); } }}>
                <div className="rt-gl">
                  <span className="rt-nm">{narrow ? SECTION_SHORT[g.id] : SECTION_MID[g.id]}</span>
                  <span className="rt-ct">{g.open || <Check size={10} strokeWidth={3} aria-label="all handled" />}</span>
                  {!narrow && g.open > 0 && (g.id === "done" || g.id === "miss") ? (
                    <button type="button" className="rt-all" title={`Mark all ${g.items.length} seen`}
                      onClick={(e) => { e.stopPropagation(); g.items.filter((x) => x.state === "open").forEach((x) => mark(x, "done")); }}>✓ all</button>
                  ) : null}
                </div>
                <div className="rt-tk">
                  {g.items.map((x) => {
                    const j = items.indexOf(x);
                    return <i key={x.id} data-h={handled(x) || undefined} data-l={x.state === "later" || undefined} data-c={(!end && j === k) || undefined}
                      title={x.title} onClick={(e) => { e.stopPropagation(); go(j); }} />;
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {end ? (
        <EndPanel items={items} busy={busy} onFirst={() => go(Math.max(0, nextOpen(items, 0)))} onSubmit={submit} onDismiss={dismiss} />
      ) : (
        <>
          <div className="rt-sec" style={{ color: SECTION_HUE[sec] }}>
            {SECTION_WORD[sec]}
            <span className="rt-dim rt-of">· {inSec.length > 1 ? `${inSec.indexOf(it) + 1} of ${inSec.length}` : "just this one"}</span>
            {!single ? <span className="rt-n">{k + 1} / {n}</span> : null}
          </div>
          <Focus it={it} reply={replyOf(it)} narrow={narrow} onPick={(j) => choose(it, j)} onNone={() => none(it)}
            onType={(t) => type(it, t)} onImage={(f) => void addImage(it, f)} onUnImage={(j) => void save({ item: it.id, remove_image: j })}
            onReopen={() => void save({ item: it.id, state: "open" })} />
          <div className="rt-nav">
            {!single ? <button type="button" className="bb-act rt-big" disabled={k === 0} onClick={() => go(k - 1)} aria-label="Back"><ArrowLeft size={13} aria-hidden />{narrow ? "" : "Back"}</button> : null}
            {(it.kind === "ack" || it.kind === "action") && it.state !== "later" ? (
              <button type="button" className="bb-act rt-big" aria-pressed={it.state === "done"} onClick={() => mark(it, it.state === "done" ? "open" : "done")}>
                <Check size={13} aria-hidden />{it.kind === "ack" ? "Got it" : "Done"}{narrow ? null : <kbd>e</kbd>}
              </button>
            ) : null}
            <LaterMenu it={it} narrow={narrow} onLater={(c) => later(it, c)} onClear={() => void save({ item: it.id, state: stateAfter({ ...it, state: "open", reply: replyOf(it) }) })} />
            <span className="rt-sp" />
            {single ? (
              <>
                <button type="button" className="bb-act" onClick={dismiss} disabled={!!busy}>Dismiss</button>
                <button type="button" className="bb-act rt-big" data-pri="" disabled={!handled(it) && !replyOf(it).trim() || !!busy} onClick={submit}>
                  <Send size={12} aria-hidden />{busy === "submit" ? "Sending…" : "Send to Butler"}
                </button>
              </>
            ) : (
              <button type="button" className="bb-act rt-big" data-pri={handled(it) || undefined} onClick={() => go(k + 1)}>
                {handled(it) ? "Next" : "Skip"}<ArrowRight size={13} aria-hidden />
              </button>
            )}
          </div>
          {!single && (
            <div className="rt-foot">
              <span className="rt-dim">{Object.keys(drafts).length ? "Saving…" : "Draft saves as you go"}</span>
              <span className="rt-sp" />
              <button type="button" className="bb-act" onClick={dismiss} disabled={!!busy} title="Close without sending. Retro checks open items again next time.">Dismiss</button>
              <button type="button" className="bb-act" onClick={submit} disabled={!h || !!busy}>{busy === "submit" ? "Sending…" : `Submit ${h} now`}</button>
            </div>
          )}
        </>
      )}
      {err ? <p className="bb-err" role="alert">{err}</p> : null}
    </div>
  );
}

const handledOut = (x: RetroItem) => x.state === "done" || x.state === "later";

function sinceWord(ts: number): string {
  const d = new Date(ts * 1000);
  const days = (Date.now() - d.getTime()) / 86400000;
  return d.toLocaleString(undefined, days < 6 ? { weekday: "long", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function Focus({ it, reply, narrow, onPick, onNone, onType, onImage, onUnImage, onReopen }: {
  it: RetroItem; reply: string; narrow: boolean; onPick: (k: number) => void; onNone: () => void; onType: (t: string) => void;
  onImage: (f: File) => void; onUnImage: (k: number) => void; onReopen: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const closed = handledOut(it);
  const seq = it.ref.seq;
  const ph = it.kind === "text" ? "Type your answer. Markdown works; paste or drop images."
    : it.kind === "permission" ? (it.picks[0] === 1 ? `Why not? #${seq ?? ""} reads this.` : `A note for #${seq ?? ""} (optional)…`)
    : it.picks.length || it.none ? (it.none ? "Your own answer…" : "Add a note to your answer (optional)…")
    : "Reply about this, or add context. Markdown and images work.";
  const choices = (it.kind === "choice" || it.kind === "multi" || it.kind === "permission") && it.presets.length > 0;
  return (
    <div className="rt-fc" data-state={it.state}>
      <div className="rt-l1">
        {seq ? (
          it.ref.session ? (
            <button type="button" className="bb-link rt-task" onClick={() => openSession(it.ref.session!)} title="Open its chat">#{seq}<ArrowUpRight size={11} aria-hidden /></button>
          ) : <span className="rt-task">#{seq}</span>
        ) : null}
        {it.ref.improvement ? <span className="rt-src">Optional improvement</span>
          : it.ref.promised ? <span className="rt-src">Follow-up</span> : null}
        {it.source === "butler" ? <span className="rt-src" title="The Butler added this from its replies">from the Butler</span> : null}
        <span className="rt-sp" />
        {it.state !== "open" ? <span className="rt-st" data-s={it.state}>{it.state === "later" ? `later · back ${laterWord(it.later_until)}` : it.state}</span> : null}
      </div>
      <h3 className="rt-title">{it.title}</h3>
      {it.body ? <div className="rt-body"><Markdown>{it.body}</Markdown></div> : null}
      {it.why ? <p className="rt-why"><span className="caps">Why it matters</span>{it.why}</p> : null}
      {it.embed ? <Embed e={it.embed} /> : null}
      <div className="caps rt-type">{KIND_WORD[it.kind]}</div>
      {choices && !closed ? (
        <div className="rt-opts" role={it.kind === "multi" ? "group" : "radiogroup"}>
          {ordered(it.presets).map(({ p, k }, n) => (
            <button key={k} type="button" className="rt-opt" role={it.kind === "multi" ? "checkbox" : "radio"} aria-checked={it.picks.includes(k)}
              data-sel={it.picks.includes(k) || undefined} onClick={() => onPick(k)}>
              <span className="rt-dot" data-multi={it.kind === "multi" || undefined} aria-hidden />
              <span className="rt-ot">
                <span className="rt-ol">{p.label.replace(/\s*\(recommended\)\s*$/i, "")}{p.recommended ? <span className="rt-rec">recommended</span> : null}</span>
                {p.description ? <span className="rt-od">{p.description}</span> : null}
              </span>
              {!narrow && n < 9 ? <kbd>{n + 1}</kbd> : null}
            </button>
          ))}
          {it.kind !== "permission" ? (
            <button type="button" className="rt-opt rt-none" role="checkbox" aria-checked={it.none} data-sel={it.none || undefined} onClick={onNone}>
              <span className="rt-dot" aria-hidden /><span className="rt-ol">None of these, my own answer below</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {closed ? (
        <p className="rt-dim rt-closed">{it.state === "done" ? (it.kind === "action" ? "Marked done." : "Marked seen.") : `Set aside: back ${laterWord(it.later_until)}.`}
          <button type="button" className="bb-link" onClick={onReopen}>Undo</button></p>
      ) : (
        <div className="rt-reply" data-big={it.kind === "text" || undefined}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")).forEach(onImage); }}>
          <textarea value={reply} placeholder={ph} aria-label="Your reply" onChange={(e) => onType(e.target.value)}
            onPaste={(e) => { const fs = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/")); if (fs.length) { e.preventDefault(); fs.forEach(onImage); } }} />
          <div className="rt-rb">
            {it.images.map((p, j) => (
              <span key={p} className="rt-thumb"><img src={api.attachmentUrl(p)} alt={`image ${j + 1}`} />
                <button type="button" aria-label="Remove image" onClick={() => onUnImage(j)}><X size={10} aria-hidden /></button></span>
            ))}
            <span className="rt-sp" />
            <button type="button" className="bb-link" onClick={() => file.current?.click()}><ImagePlus size={12} aria-hidden />image</button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImage(f); e.target.value = ""; }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The cited passage or the live card, so you can answer here. */
function Embed({ e }: { e: NonNullable<RetroItem["embed"]> }) {
  const card = e.card;
  return (
    <div className="rt-embed">
      <div className="rt-eh"><Copy size={11} aria-hidden />copied from {e.from}
        <span className="rt-sp" />
        {e.session ? <button type="button" className="bb-link" onClick={() => openSession(e.session!)}>open there<ArrowUpRight size={11} aria-hidden /></button> : null}
      </div>
      <div className="rt-eb">
        {e.md ? <Markdown>{e.md}</Markdown> : null}
        {(e.views ?? []).map((ev, i) => <DataView key={i} ev={ev} />)}
        {card?.kind === "permission" && card.cmd ? <CommandView cmd={commandOf(card)!} /> : card?.kind === "permission" ? (
          <>
            <p className="rt-cmd-h">{card.tool_name}{card.summary ? ` · ${card.summary}` : ""}</p>
            {card.input ? <pre className="rt-cmd">{cmdOf(card.input)}</pre> : null}
            {card.unclear ? <UnclearNote /> : null}
          </>
        ) : card?.questions?.length ? (
          card.questions.map((qq, i) => (
            <div key={i} className="rt-q">
              <b>{qq.header ? `${qq.header} · ` : ""}{qq.question}</b>
              {card.questions!.length > 1 && qq.options?.length ? <span className="rt-dim"> ({qq.options.map((o) => o.label).join(" / ")})</span> : null}
            </div>
          ))
        ) : null}
      </div>
    </div>
  );
}

function cmdOf(input: Record<string, unknown>): string {
  if (typeof input.command === "string") return `$ ${input.command}`;
  return JSON.stringify(input, null, 2).slice(0, 2000);
}

function LaterMenu({ it, narrow, onLater, onClear }: { it: RetroItem; narrow: boolean; onLater: (c: LaterChoice) => void; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  const on = it.state === "later";
  return (
    <span className="rt-later">
      <button type="button" className="bb-act rt-big" aria-expanded={open} aria-pressed={on} onClick={() => setOpen((o) => !o)}>
        <Clock size={13} aria-hidden />Later{narrow ? null : <kbd>h</kbd>}
      </button>
      {open && (
        <div className="rt-menu" role="menu" onMouseLeave={() => setOpen(false)}>
          {(Object.keys(LATER_WORD) as LaterChoice[]).map((c) => (
            <button key={c} type="button" role="menuitem" onClick={() => { onLater(c); setOpen(false); }}>{LATER_WORD[c]}</button>
          ))}
          {on ? <button type="button" role="menuitem" onClick={() => { onClear(); setOpen(false); }}>Not later</button> : null}
        </div>
      )}
    </span>
  );
}

function EndPanel({ items, busy, onFirst, onSubmit, onDismiss }: {
  items: RetroItem[]; busy: string; onFirst: () => void; onSubmit: () => void; onDismiss: () => void;
}) {
  const n = items.length;
  const h = items.filter(handled).length;
  const l = items.filter((x) => x.state === "later").length;
  const left = n - h;
  return (
    <div className="rt-end">
      <h3>{left ? `${left} left untouched` : "All handled"}</h3>
      <p className="rt-dim">{left ? "Retro will check whether they still need you next time." : "Send it, and the Butler acts on each answer."}</p>
      <div className="rt-tot"><span><b>{h - l}</b>answered or seen</span><span><b>{l}</b>later</span><span><b>{left}</b>open</span></div>
      <div className="rt-row">
        {left ? <button type="button" className="bb-act" onClick={onFirst}>Go to the first open one</button> : null}
        <button type="button" className="bb-act" onClick={onDismiss} disabled={!!busy}>Dismiss</button>
        <button type="button" className="bb-act" data-pri="" onClick={onSubmit} disabled={!h || !!busy}><Send size={12} aria-hidden />{busy === "submit" ? "Sending…" : "Submit to Butler"}</button>
      </div>
    </div>
  );
}

/** Before a retro: what it reads, and how far back. The separate review can take several calls. */
export function StartPanel({ busy, err, off, onStart, onCancel }: {
  busy: boolean; err: string; off?: string; onStart: (scope: "since-last" | "24h" | "open") => void; onCancel?: () => void;
}) {
  const [scope, setScope] = useState<"since-last" | "24h" | "open">("since-last");
  // The Butler's machine runs a Mystical without Retro (bridge/butler.py retro_off): say so, no Start.
  if (off) return (
    <div className="rt-start">
      <p role="status">{off}</p>
      {onCancel ? <div className="rt-row"><button type="button" className="bb-act" onClick={onCancel}>Back to the board</button></div> : null}
    </div>
  );
  return (
    <div className="rt-start">
      <p>Retro reads both sides of the Butler and task chats to find open decisions, follow-ups and optional improvements. It runs separately using the Butler’s model. Long histories take several calls. You can stop anytime.</p>
      <div className="rt-scope" role="radiogroup" aria-label="How far back">
        {([["since-last", "Since the last retro"], ["24h", "The last 24 hours"], ["open", "Everything still open"]] as const).map(([id, word]) => (
          <button key={id} type="button" role="radio" aria-checked={scope === id} data-sel={scope === id || undefined} onClick={() => setScope(id)}>{word}</button>
        ))}
      </div>
      <div className="rt-row">
        {onCancel ? <button type="button" className="bb-act" onClick={onCancel}>Cancel</button> : null}
        <button type="button" className="bb-act" data-pri="" disabled={busy} onClick={() => onStart(scope)}><RotateCcw size={12} aria-hidden />{busy ? "Starting…" : "Start the retro"}</button>
      </div>
      {err ? <p className="bb-err" role="alert">{err}</p> : null}
    </div>
  );
}
