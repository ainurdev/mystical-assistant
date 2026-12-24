import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Bot, ChevronRight, Pencil } from "lucide-react";
import { may, noticeLine, noticeText, type QueueRow } from "../lib/queuerow";
import { beginEdit, dirty, dropEdit, editNote, editOf, focused, onEdits, phaseOf, saveEdit, settle, typeEdit, type EditApi, type QueueEdit } from "../lib/queueedit";
import { SteerIcon } from "./Composer";
import "./queuerow.css";

// What a queued row says and offers, once for the three places the composer lists the queue: the
// deck above the box, its "+ N more" list, and the plain box's chips. The place draws the frame.

/** Your prompt's words, or the Butler update's line, which opens to all of it. */
export function QueueWords({ q, className }: { q: QueueRow; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!q.automatic) return <span className={`qr-tx ${className ?? ""}`} title={q.text}>{q.text}</span>;
  return (
    <>
      <button type="button" className="qr-auto" aria-expanded={open} aria-controls={open ? id : undefined}
        title={open ? "Show less" : "Mystical queued this for the Butler. Show all of it"} onClick={() => setOpen(!open)}>
        <Bot size={13} strokeWidth={2} aria-hidden />
        <span className="qr-lab">Butler update</span>
        <span className="qr-tx">{noticeLine(q)}</span>
        <ChevronRight size={13} className="qr-chev" aria-hidden />
      </button>
      {open && <div className="qr-full" id={id} tabIndex={0} role="region" aria-label="The whole Butler update">{noticeText(q)}</div>}
    </>
  );
}

/** What you can do to a row: nothing at all to a Butler update. Hand in only what this chat supports.
 *  `held`: another row's edit has changes in it, which a second one would drop. */
export function QueueActs({ q, onEdit, held, onSteer, onEject, onCancel }: {
  q: QueueRow; onEdit?: (q: QueueRow) => void; held?: boolean;
  onSteer?: (id: string) => void; onEject?: (id: string) => void; onCancel?: (id: string) => void;
}) {
  if (q.automatic) return null;
  return (
    <span className="qr-acts">
      {onEdit && may(q, "rewrite") && <button type="button" data-queue-edit={q.id} disabled={held} onClick={() => onEdit(q)} aria-label="Edit prompt"
        title={held ? "Save or cancel the edit that's open first" : "Edit. It keeps its place in the queue"}><Pencil size={12} strokeWidth={2} aria-hidden /></button>}
      {onSteer && may(q, "steer") && <button type="button" onClick={() => onSteer(q.id)} aria-label="Steer" title="Steer — fold this into the turn that's running now"><SteerIcon size={12} /></button>}
      {onEject && may(q, "move") && <button type="button" onClick={() => onEject(q.id)} aria-label="Run in a new session" title="Run in a new session">↗</button>}
      {onCancel && may(q, "remove") && <button type="button" onClick={() => onCancel(q.id)} aria-label="Remove from queue" title="Remove from queue">✕</button>}
    </span>
  );
}

/** This chat's open edit, kept in line with its queue. */
export function useQueueEdit(session: string | null | undefined, rows: QueueRow[] | undefined, ready: boolean) {
  const edit = useSyncExternalStore(onEdits, () => editOf(session));
  const row = edit ? rows?.find((q) => q.id === edit.item) : undefined;
  useEffect(() => { if (session) settle(session, row, ready); }, [session, edit, row, ready]);
  return { edit, row, held: !!edit && (!!edit.busy || dirty(edit)), begin: (q: QueueRow) => !!session && beginEdit(session, q) };
}

/** A queued prompt's own row, open to change. Enter is a new line: nothing in here sends. */
export function QueueEditor({ session, edit, row, ready, api }: {
  session: string; edit: QueueEdit; row?: QueueRow; ready: boolean; api: EditApi;
}) {
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const within = !!box.current?.contains(document.activeElement);   // before this draw takes a button away
  const [copied, setCopied] = useState("");
  const phase = phaseOf(edit, row, ready);
  const note = editNote(edit, phase);
  const files = row?.files ?? 0;
  const noteId = useId();
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [edit.text]);
  // Opened by hand: the caret goes to the end of the words. After a reload the message box keeps it.
  useEffect(() => {
    if (!edit.fresh) return;
    const el = area.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    focused(session);
  }, [edit.fresh, session]);
  // Closed with the keyboard in it: back to the row's pencil, never to the top of the page.
  useLayoutEffect(() => {
    const el = box.current;
    const id = edit.item;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const back = document.querySelector<HTMLElement>(`[data-queue-edit="${CSS.escape(id)}"]`);
        if (back) back.focus(); else window.dispatchEvent(new Event("ask:focus"));
      });
    };
  }, [edit.item]);

  // A press meant for Save must not land on what took its place, and the focus it had isn't lost.
  useLayoutEffect(() => {
    if (within && document.activeElement === document.body) area.current?.focus();
  }, [phase]);

  const save = () => void saveEdit(api, session, row, ready);
  const replace = () => void saveEdit(api, session, row, ready, true);
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }   // saveEdit takes it only while nothing is in the way
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!edit.busy && !dirty(edit)) dropEdit(session);    // with changes in it, only Cancel edit drops them
    }
  };
  const copy = () => void navigator.clipboard.writeText(edit.text).then(() => setCopied("Copied"), () => {
    area.current?.select();
    setCopied("Couldn't copy. The text is selected, so copy it yourself.");
  });
  return (
    <div ref={box} className="qe" onKeyDown={keys}>
      <div className="qe-top">
        <span className="qe-lab">{phase === "gone" ? "Not in the queue any more" : "Editing this prompt"}</span>
        {files > 0 && <span className="qe-files">{files === 1 ? "1 attachment stays" : `${files} attachments stay`} with it</span>}
      </div>
      <textarea ref={area} rows={2} value={edit.text} readOnly={edit.busy || phase === "gone"} aria-label="Queued prompt"
        aria-describedby={note ? noteId : undefined} onChange={(e) => typeEdit(session, e.target.value)} />
      {note && <p className="qe-note" id={noteId} role="alert">{note}</p>}
      {phase === "changed" && <div className="qe-theirs" tabIndex={0} role="region" aria-label="What the prompt says now">{row?.text}</div>}
      <div className="qe-foot">
        <span className="qe-hint" role="status">{copied || (edit.busy ? "Saving…" : phase === "unread" ? "Reading the queue…" : phase === "open" || phase === "changed" ? "If it starts before you save, it runs as it was." : "")}</span>
        {phase === "gone" || phase === "blocked" ? <>
          <button key="drop" type="button" className="qe-btn" onClick={() => dropEdit(session)}>Discard</button>
          <button key="copy" type="button" className="qe-btn qe-pri" onClick={copy}>Copy text</button>
        </> : <>
          <button key="cancel" type="button" className="qe-btn" disabled={edit.busy} onClick={() => dropEdit(session)}>Cancel edit</button>
          {phase === "changed" ? <button key="replace" type="button" className="qe-btn qe-pri" aria-disabled={!edit.text.trim()} onClick={replace}
            title="Put your words over the ones shown above">Replace with mine</button>
          : <button key="save" type="button" className="qe-btn qe-pri" aria-disabled={edit.busy || phase !== "open" || !edit.text.trim()} onClick={save}
            title={edit.text.trim() ? "Save (Ctrl+Enter). It keeps its place in the queue" : "A prompt needs some words. To drop it, cancel and remove it"}>
            Save</button>}
        </>}
      </div>
    </div>
  );
}
