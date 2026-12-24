import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Check, Copy, Folder, Maximize2, TriangleAlert, X } from "lucide-react";
import { rows, seen, type Command, type CommandOf } from "../lib/shellview";
import "./commandview.css";

/* The command a permission card asks about, all of it, laid out to be read
   (lib/shellview). It never grows past its box, so Allow and Deny stay where they are
   however long the command is; the bar under the box says how much is below and jumps
   to the end, and Expand gives it the whole screen. "Original" is the text exactly as
   sent, unbroken; Copy always takes that, whichever is showing.

   An explanation of the command goes in the `explain` slot: a strip of a fixed height,
   drawn from the first paint and scrolling inside, so nothing below it moves when the
   text arrives. `of` names the waiting card for whoever fills it (bridge/askcmd.py find)
   and is absent on an answered one. The Mini App's copy of this file and its css are
   this file (lib/shellview.check.ts). */

async function toClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no clipboard here (http, an old webview): the old way */ }
  const t = document.createElement("textarea");
  t.value = text;
  t.style.cssText = "position:fixed;opacity:0";
  document.body.append(t);
  t.select();
  const ok = document.execCommand("copy");
  t.remove();
  return ok;
}

function CopyCommand({ cmd }: { cmd: Command }) {
  const [said, setSaid] = useState<"" | "Copied" | "Can't copy here">("");
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 1600); return () => clearTimeout(t); }, [said]);
  return (
    <button type="button" className="cv-btn" onClick={() => void toClipboard(cmd.text).then((ok) => setSaid(ok ? "Copied" : "Can't copy here"))}
      title={!cmd.complete ? "Copy this summary" : cmd.masked ? "Copy the command, its protected values as ***" : "Copy the command exactly as sent"}>
      {said === "Copied" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      <span className="cv-lbl" aria-live="polite">{said || "Copy"}</span>
    </button>
  );
}

function Text({ t }: { t: string }) {
  return <>{seen(t).map((p, i) => typeof p === "string" ? p
    : <span key={i} className="cv-unseen" title="A character you can't see, named by its code">{p.code}</span>)}</>;
}

function Lines({ text, original }: { text: string; original: boolean }) {
  const rs = useMemo(() => {
    const all = rows(text, !original);
    return all.length > 1 && !all.at(-1)!.toks.length ? all.slice(0, -1) : all;   // the last newline isn't a line
  }, [text, original]);
  const many = rs.some((r) => (r.n ?? 1) > 1);
  return (
    <div className="cv-code" data-original={original ? "" : undefined} style={{ ["--cv-n" as string]: `${many ? String(rs.at(-1)?.n ?? rs.length).length : 1}ch` }}>
      {rs.map((r, i) => (
        <div key={i} className="cv-row" data-more={r.n === null ? "" : undefined} style={r.n === null && r.in ? { ["--cv-in" as string]: `${r.in}ch` } : undefined}>
          <i className="cv-n" aria-hidden data-n={r.n === null ? "" : many ? r.n : "$"} />
          <span className="cv-t">{r.toks.map((t, k) => original || !t.cls ? <Text key={k} t={t.text} /> : <span key={k} className={t.cls}><Text t={t.text} /></span>)}</span>
        </div>
      ))}
    </div>
  );
}

/** The scrolling box and the bar that says what's out of sight. */
function Box({ text, original, label }: { text: string; original: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState<number | null>(null);   // rows under the edge; null: it all fits
  const measure = useCallback(() => {
    const b = box.current;
    if (!b) return;
    if (b.scrollHeight <= b.clientHeight + 2) return setBelow(null);
    const edge = b.scrollTop + b.clientHeight;
    if (edge >= b.scrollHeight - 2) return setBelow(0);
    const all = b.firstElementChild!.children as HTMLCollectionOf<HTMLElement>;
    let lo = 0;
    let hi = all.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (all[m].offsetTop + all[m].offsetHeight > edge + 4) hi = m; else lo = m + 1; }
    setBelow(Math.max(1, all.length - lo));
  }, []);
  useLayoutEffect(() => {
    measure();
    const o = new ResizeObserver(measure);
    o.observe(box.current!);
    o.observe(box.current!.firstElementChild!);
    return () => o.disconnect();
  }, [measure, text, original]);
  const go = () => { const b = box.current!; b.scrollTo({ top: below ? b.scrollHeight : 0 }); };
  return (
    <>
      <div ref={box} className="cv-box" tabIndex={0} role="region" aria-label={label} onScroll={measure} data-below={below ? "" : undefined}>
        <Lines text={text} original={original} />
      </div>
      {below !== null && (
        <button type="button" className="cv-jump" onClick={go}>
          {below ? <><ArrowDown size={12} aria-hidden />{below} more {below === 1 ? "line" : "lines"} · go to the end</>
            : <><ArrowUp size={12} aria-hidden />That's the end · back to the top</>}
        </button>
      )}
    </>
  );
}

export function CommandView({ cmd, of, explain }: { cmd: Command; of?: CommandOf; explain?: ReactNode }) {
  const [original, setOriginal] = useState(false);
  const [full, setFull] = useState(false);
  const text = cmd.text;
  const lines = text.replace(/\n$/, "").split("\n");
  // A short line reads the same either way: no switch for it.
  const two = text.length <= 200_000 && lines.some((l) => l.length > 60);
  const label = cmd.complete ? "The full command" : "A summary of the command";
  const close = useCallback(() => setFull(false), []);
  const tools = (
    <>
      {two && (
        <span className="cv-seg" role="group" aria-label="How it's shown">
          <button type="button" aria-pressed={!original} onClick={() => setOriginal(false)} title="Long lines broken after && | ; so they can be read. The text is the same.">Readable</button>
          <button type="button" aria-pressed={original} onClick={() => setOriginal(true)} title="Exactly as sent, line for line">Original</button>
        </span>
      )}
      <CopyCommand cmd={cmd} />
    </>
  );
  const size = !cmd.complete ? "Summary only" : lines.length > 1 ? `${lines.length} lines` : text.length > 200 ? `${text.length.toLocaleString("en")} characters` : "";
  const notes = (
    <>
      {!cmd.complete && <IncompleteNote />}
      {cmd.masked && <p className="cv-note">Protected values are shown as ***.</p>}
      {cmd.argv && <p className="cv-note">Sent as separate arguments, quoted here the way a shell would need them.</p>}
    </>
  );
  return (
    <div className="cv" data-job={of?.job} data-request={of?.request}>
      {cmd.reason && <p className="cv-why"><Text t={cmd.reason} /></p>}
      <div className="cv-frame" data-bare={!two && !size && !cmd.cwd ? "" : undefined}>
        <div className="cv-h">
          {cmd.cwd ? <span className="cv-cwd" title={`Runs in ${cmd.cwd}`}><Folder size={12} aria-hidden /><span className="cv-path"><bdi dir="ltr"><Text t={cmd.cwd} /></bdi></span></span> : null}
          {size && <span className="cv-size">{size}</span>}
          <span className="cv-sp" />
          {tools}
          {(lines.length > 6 || text.length > 400) && (
            <button type="button" className="cv-btn" onClick={() => setFull(true)} title="Read it on the whole screen" aria-label="Expand"><Maximize2 size={13} aria-hidden /></button>
          )}
        </div>
        <Box text={text} original={original} label={label} />
      </div>
      {notes}
      {explain !== undefined && <div className="cv-explain">{explain}</div>}
      {full && <Full label={label} size={size} tools={tools} notes={notes} onClose={close}><Box text={text} original={original} label={label} /></Full>}
    </div>
  );
}

/** Beside a command that came without its whole text. */
export function IncompleteNote() {
  return <p className="cv-note" data-warn=""><TriangleAlert size={13} aria-hidden /><span>The full command isn't on this card, only this summary. What runs may be longer.</span></p>;
}

/** Under a card that isn't known to be a command, and may be one (lib/shellview isUnclear). */
export function UnclearNote() {
  return <div className="cv cv-unclear"><p className="cv-note" data-warn=""><TriangleAlert size={13} aria-hidden /><span>This came without its full details, so there may be more to it than is shown here.</span></p></div>;
}

function Full({ label, size, tools, notes, onClose, children }: { label: string; size: string; tools: ReactNode; notes: ReactNode; onClose: () => void; children: ReactNode }) {
  const shut = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    shut.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); was?.focus?.(); };
  }, [onClose]);
  return createPortal(
    <div className="cv-scrim" onClick={onClose}>
      <div className="cv cv-full" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <div className="cv-h">
          <b className="cv-title">{label}</b>
          {size && <span className="cv-size">{size}</span>}
          <span className="cv-sp" />
          {tools}
          <button ref={shut} type="button" className="cv-btn" onClick={onClose} aria-label="Close" title="Back to the card"><X size={15} aria-hidden /></button>
        </div>
        {children}
        {notes}
      </div>
    </div>,
    document.body,
  );
}
