import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { PenLine } from "lucide-react";
import { changed, clash, current, draftOf, NOTE_MAX, noteKey, onDrafts, openDraft, setDraft, takesNotes, tidyNote } from "../lib/recnotes";
import type { Rec } from "../lib/recs";

/** Your note on a recommendation, for the agent that gets it. It sits apart from the Butler's reason and
 *  evidence, in your colour, and saving it starts nothing. What you type is a draft in lib/recnotes, which
 *  the card saves before any Start. Once started it is there to read: more words go to the task itself. */
export function RecNote({ session, r, busy, save }: { session: string; r: Rec; busy: boolean; save: () => Promise<void> }) {
  const key = noteKey(session, r.id);
  const draft = useSyncExternalStore(onDrafts, () => draftOf(key));
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null), pen = useRef<HTMLButtonElement>(null);
  const focus = useRef<"" | "box" | "pen">("");     // only after your own click: a restored draft takes no focus
  useEffect(() => {
    const el = focus.current === "box" ? box.current : focus.current === "pen" ? pen.current : null;
    if (!el) return;
    focus.current = "";
    el.focus();
    if (el !== box.current) return;
    box.current.setSelectionRange(el.value.length, el.value.length);
    // aria-expanded on the button lets a transcript held at its end stay put (App's follow policy); this
    // brings in what the editor added below the fold.
    requestAnimationFrame(() => requestAnimationFrame(() => el.closest(".rn")?.scrollIntoView({ block: "nearest" })));
  });
  if (!takesNotes(r)) return null;
  const d = draft && current(draft, r);
  const dirty = !!draft && changed(draft, r);

  if (r.state === "dismissed") return r.note || dirty ? <div className="rn-line">Your note is kept.</div> : null;
  if (r.state === "started") return (
    <>
      {r.note ? <div className="rn"><div className="rn-h"><b>Your note</b><span>sent with the task</span></div><p>{r.note}</p></div> : null}
      {d && dirty ? (
        <div className="rn" data-warn="">
          <div className="rn-h"><b>Not sent</b><span>the task started before you saved this</span>
            <button type="button" className="rn-b" onClick={() => setDraft(key, null)}>Discard</button></div>
          <p>{d.text}</p>
        </div>
      ) : null}
    </>
  );
  if (!d || !draft) {
    const open = () => { focus.current = "box"; setDraft(key, openDraft(r)); };
    return r.note ? (
      <div className="rn">
        <div className="rn-h"><b>Your note</b><span>goes to this task's agent on Start</span>
          <button ref={pen} type="button" className="rn-b" aria-expanded={false} aria-label={`Edit your note on ${r.title}`} onClick={open}>Edit</button></div>
        <p>{r.note}</p>
      </div>
    ) : (
      <button ref={pen} type="button" className="rn-b rn-add" aria-expanded={false} aria-label={`Add a note to ${r.title}`} onClick={open}>
        <PenLine size={12} aria-hidden />Add note
      </button>
    );
  }
  const close = () => { focus.current = "pen"; setDraft(key, null); };
  const keep = (text: string, rev = d.rev) => { focus.current = "pen"; setDraft(key, { ...d, text, rev }); void save(); };
  const over = tidyNote(d.text).length - NOTE_MAX;
  const theirs = clash(draft, r);
  return (
    <div className="rn">
      <label className="rn-h" htmlFor={id}><b>Your note</b><span>goes to this task's agent on Start. Saving it starts nothing.</span></label>
      <textarea ref={box} id={id} rows={3} value={d.text} readOnly={busy} aria-describedby={`${id}s`} aria-invalid={over > 0 || undefined}
        placeholder="What should the agent know or watch out for?"
        onChange={(e) => setDraft(key, { ...d, text: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !theirs) { e.preventDefault(); keep(d.text); }
          else if (e.key === "Escape" && !dirty) close();      // never throws away what you typed
        }} />
      {theirs ? (
        <div className="rn-clash" role="alert">
          <span>{r.note ? "It was changed somewhere else to:" : "It was cleared somewhere else."}</span>
          {r.note ? <p>{r.note}</p> : null}
        </div>
      ) : null}
      <div className="rn-f">
        <span id={`${id}s`} role="status">{over > 0 ? `${over.toLocaleString("en")} characters too long` : dirty ? "Not saved yet" : ""}</span>
        {theirs ? (
          <>
            <button type="button" className={BTN} disabled={busy} onClick={close}>{r.note ? "Use that one" : "Leave it cleared"}</button>
            <button type="button" className={BTN} disabled={busy || over > 0} onClick={() => keep(d.text, r.note_rev)}>Keep mine</button>
          </>
        ) : (
          <>
            {r.note ? <button type="button" className={BTN} disabled={busy} onClick={() => keep("")}>Clear note</button> : null}
            <button type="button" className={BTN} disabled={busy} onClick={close}>{dirty ? "Discard changes" : "Cancel"}</button>
            <button type="button" className={BTN} disabled={busy || over > 0} onClick={() => keep(d.text)}>Save note</button>
          </>
        )}
      </div>
    </div>
  );
}
const BTN = "so-btn";
