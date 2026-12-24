import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { QueueRow } from "../lib/queuerow";
import { dirty, dropEdit, editNote, focused, phaseOf, saveEdit, settle, typeEdit, type EditApi, type QueueEdit } from "../lib/queueedit";

/** A queued prompt open to change, in its row's place on WORK. The dashboard's twin is QueueEditor in
 *  its QueueRow.tsx; what they do is lib/queueedit. Return is a new line: nothing in here sends. */
export function QueueEditor({ session, edit, row, ready, api, chat }: {
  session: string; edit: QueueEdit; row?: QueueRow; ready: boolean; api: EditApi; chat: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const within = !!box.current?.contains(document.activeElement);   // before this draw takes a button away
  const [copied, setCopied] = useState("");
  const noteId = useId();
  const phase = phaseOf(edit, row, ready);
  const note = editNote(edit, phase);
  const files = row?.files ?? 0;
  useEffect(() => settle(session, row, ready), [session, edit, row, ready]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [edit.text]);
  useEffect(() => {
    if (!edit.fresh) return;
    const el = area.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    focused(session);
  }, [edit.fresh, session]);
  useLayoutEffect(() => {
    const el = box.current;
    const id = edit.item;
    return () => {
      if (el?.contains(document.activeElement))
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-queue-edit="${CSS.escape(id)}"]`)?.focus());
    };
  }, [edit.item]);
  // A press meant for Save must not land on what took its place, and the focus it had isn't lost.
  useLayoutEffect(() => {
    if (within && document.activeElement === document.body) area.current?.focus();
  }, [phase]);

  const save = () => void saveEdit(api, session, row, ready);
  const replace = () => void saveEdit(api, session, row, ready, true);
  const copy = () => void navigator.clipboard.writeText(edit.text).then(() => setCopied("Copied"), () => {
    area.current?.select();
    setCopied("Couldn't copy. The text is selected, so copy it yourself.");
  });
  const button = "min-h-11 flex-1 border px-3 text-[13px] font-medium active:opacity-70 disabled:opacity-40 aria-disabled:opacity-40";
  const quiet = `${button} border-border-bright text-foreground`;
  const primary = `${button} border-transparent bg-[var(--tg-button)] text-[var(--tg-button-text)]`;
  return (
    <div ref={box} className="border border-[var(--brand)] bg-[var(--tg-secondary-bg)] px-3 py-2.5"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }   // saveEdit takes it only while nothing is in the way
        else if (e.key === "Escape" && !edit.busy && !dirty(edit)) dropEdit(session);
      }}>
      <div className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
        <span className="font-medium text-[var(--brand)]">{phase === "gone" ? "Not in the queue any more" : "Editing this prompt"}</span>
        {files > 0 && <span className="text-[var(--tg-hint)]">{files === 1 ? "1 attachment stays" : `${files} attachments stay`} with it</span>}
      </div>
      <div className="mt-0.5 truncate text-[9.5px] tracking-wider text-[var(--brand-soft)]">{chat.toUpperCase()}</div>
      {/* 16px: under that a phone zooms the page to the field */}
      <textarea ref={area} rows={3} value={edit.text} readOnly={edit.busy || phase === "gone"} aria-label="Queued prompt"
        aria-describedby={note ? noteId : undefined} onChange={(e) => typeEdit(session, e.target.value)}
        className="mt-2 block max-h-[40vh] min-h-24 w-full resize-none overflow-y-auto overscroll-contain border border-input bg-[var(--background)] px-3 py-2 text-[16px] leading-normal text-foreground outline-none focus:border-[var(--brand)]" />
      {note && <p id={noteId} role="alert" className="mt-2 text-[12px] leading-snug text-[var(--warning)]">{note}</p>}
      {phase === "changed" && (
        <div tabIndex={0} role="region" aria-label="What the prompt says now"
          className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap border-l-2 border-[var(--warning)] px-2.5 py-1 text-[12px] leading-relaxed [overflow-wrap:anywhere]">{row?.text}</div>
      )}
      <p role="status" className="mt-2 text-[11px] leading-snug text-[var(--tg-hint)]">
        {copied || (edit.busy ? "Saving…" : phase === "unread" ? "Reading the queue…" : phase === "open" || phase === "changed" ? "If it starts before you save, it runs as it was." : "")}
      </p>
      <div className="mt-2 flex gap-2">
        {phase === "gone" || phase === "blocked" ? <>
          <button key="drop" type="button" className={quiet} onClick={() => dropEdit(session)}>Discard</button>
          <button key="copy" type="button" className={primary} onClick={copy}>Copy text</button>
        </> : <>
          <button key="cancel" type="button" className={quiet} disabled={edit.busy} onClick={() => dropEdit(session)}>Cancel edit</button>
          {phase === "changed" ? <button key="replace" type="button" className={primary} aria-disabled={!edit.text.trim()} onClick={replace}>Replace with mine</button>
          : <button key="save" type="button" className={primary} aria-disabled={edit.busy || phase !== "open" || !edit.text.trim()} onClick={save}>Save</button>}
        </>}
      </div>
    </div>
  );
}
