/** A task message survives both a quiet Butler follow-up and Clear finished.
 * Reading is explicit. Polling, filtering and opening a task never acknowledge other entries. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronRight, Search } from "lucide-react";
import { api } from "../lib/api";
import { sourceKey } from "../lib/followups";
import { SaveFollowUp } from "./ButlerFollowups";
import { Markdown } from "./Markdown";
import "./butlerUpdates.css";

export function ButlerUpdates({ session, onRead, onOpen, onBack, highlights = false, canSave = false }: {
  /** The bridge has follow-ups to save one to. */
  canSave?: boolean;
  highlights?: boolean;
  session: string; onRead: () => void; onOpen: (sid: string) => void; onBack: () => void;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState(highlights ? "highlights" : "all");
  const [pages, setPages] = useState<number[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [follow, setFollow] = useState<{ id: number; saved: boolean } | null>(null);
  const before = pages.at(-1) ?? 0;
  useEffect(() => {
    const id = setTimeout(() => { setPages([]); setQuery(input.trim()); }, 240);
    return () => clearTimeout(id);
  }, [input]);
  const feed = useQuery({
    queryKey: ["butler-updates", session, mode, query, before],
    queryFn: () => api.butlerUpdates(session, mode, query, before),
    refetchInterval: before || open !== null ? false : 5000,
    retry: false,
  });
  const items = feed.data?.items ?? [];
  const older = feed.data?.before;
  const unread = items.filter(x => !x.read);
  const read = async (ids: number[]) => {
    setSaving(true);
    setError("");
    try {
      await api.butlerRead(session, ids);
      onRead();
      if (mode === "unread") setOpen(null);
      await feed.refetch();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  return <section className="bu-list" aria-label="Task updates">
    <div className="bu-tools">
      <button type="button" onClick={onBack}>‹ Board</button>
      <label><Search size={14} aria-hidden />
        <input type="search" aria-label="Search task updates" placeholder="Search updates or #task" value={input}
          onChange={e => { setInput(e.target.value); setOpen(null); }} />
      </label>
    </div>
    {mode === "highlights" && <p role="status">Unread reports & findings</p>}
    <div className="bu-bar">
      {["all", "reports", "unread"].map(k => <button key={k} type="button" aria-pressed={mode === k}
        onClick={() => { setPages([]); setMode(k); setOpen(null); }}>
        {k === "reports" ? "Reports & findings" : k === "all" ? "All" : "Unread"}
      </button>)}
      {!!unread.length && <button type="button" className="bu-read" disabled={saving}
        onClick={() => void read(unread.map(x => x.id))}>Mark page read</button>}
    </div>
    {error || feed.error ? <p role="alert">{error || feed.error?.message}</p>
      : feed.isPending ? <p role="status">Reading updates…</p>
      : !items.length ? <p>{query ? "No matching updates." : mode === "unread" ? "You’re caught up." : "No updates here yet."}</p> : null}
    {items.map(x => {
      const shown = x.id === open;
      const name = x.heading || (x.kind === "text" ? "Message" : x.kind === "result" ? "Result" : x.kind);
      return <article key={x.id} data-unread={!x.read || undefined}>
        <button type="button" className="bu-head" aria-expanded={shown} onClick={() => setOpen(shown ? null : x.id)}>
          {shown ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
          <span>
            <span className="bu-ref">{!x.read && <b>New</b>} #{x.task} · {x.title}</span>
            <strong>{name}</strong>
            {!shown && x.body && <span className="bu-snip">{x.body.slice(0, 360)}</span>}
          </span>
          <time title={new Date(x.at * 1000).toLocaleString()}>{new Date(x.at * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>
        </button>
        {shown && <div className="bu-detail">
          {x.path && <code>{x.path}</code>}
          {x.body && <Markdown>{x.body}</Markdown>}
          <div className="bu-bar">
            <button type="button" onClick={() => onOpen(x.session)}>Open task <ArrowUpRight size={14} aria-hidden /></button>
            {!x.read && <button type="button" disabled={saving} onClick={() => void read([x.id])}>Mark read</button>}
            {canSave && follow?.id !== x.id && <button type="button" onClick={() => setFollow({ id: x.id, saved: false })}>Save as follow-up…</button>}
            {follow?.id === x.id && follow.saved && <span role="status">Saved to Follow-ups.</span>}
          </div>
          {follow?.id === x.id && !follow.saved && <SaveFollowUp session={session} source={sourceKey(x.turn, x.seq)} task={x.task}
            onClose={(saved) => setFollow(saved ? { id: x.id, saved } : null)} />}
        </div>}
      </article>;
    })}
    {(before > 0 || older) && <div className="bu-bar">
      {before > 0 && <button type="button" onClick={() => { setPages(pages.slice(0, -1)); setOpen(null); }}>‹ Newer</button>}
      {older && <button type="button" onClick={() => { setPages([...pages, older]); setOpen(null); }}>Older ›</button>}
    </div>}
  </section>;
}
