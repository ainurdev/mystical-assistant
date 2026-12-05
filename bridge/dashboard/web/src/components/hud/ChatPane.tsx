/* A chat in a split pane that isn't the one you're working in (lib/splits). The
 * chat you focus is the Main area's own (Terminal, with the full composer and
 * everything wired to App); every other chat in the tab is this: its transcript,
 * read on its own, and a small composer that steers its running turn or queues
 * the message behind it, as the queue's STEER does.
 *
 * It reads the same route App does (/local/sessions/:id: a tail on the first
 * read, then deltas from a cursor, merged by chat.mergeDelta), on its own
 * clock, not through the query cache: App's read of a session keeps its cursor
 * in the query's meta, and two observers of one key would share it. Every
 * 1.5 s while a turn runs, every 6 s otherwise, nothing while the page is
 * hidden. A question or permission waiting is answered from here too. */
import { useEffect, useRef, useState } from "react";
import { api, req, type Transcript as Read } from "../../api";
import { activeOf, mergeDelta, type Turn } from "../../chat";
import { urlOf } from "../../lib/queries";
import type { HudSettings } from "../../lib/theme";
import { ChatImagesScope } from "../../lib/chatimages";
import { Transcript } from "../Transcript";

const TAIL = 6;

export function ChatPane({ id, project, hud }: { id: string; project?: string | null; hud?: HudSettings }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [err, setErr] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // The first read came back: an empty transcript from here on is an empty chat, not one still loading.
  const [read, setRead] = useState(false);
  const cursor = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const active = activeOf(turns);
  const running = !!active;
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    let live = true, timer = 0;
    cursor.current = 0;
    setTurns([]);
    setRead(false);
    const read = async () => {
      window.clearTimeout(timer);
      if (!document.hidden) {
        try {
          const t = await req<Read>(urlOf("/local/sessions/:id", { id, cursor: cursor.current, ...(cursor.current ? {} : { tail: TAIL }) }), { read: true });
          if (!live) return;
          cursor.current = t.next_cursor;
          setTurns((p) => mergeDelta(p, t));
          setRead(true);
          setErr("");
        } catch (e) { if (live) setErr(e instanceof Error ? e.message : "Couldn't read this chat."); }
      }
      if (live) timer = window.setTimeout(read, runningRef.current ? 1500 : 6000);
    };
    kick.current = () => void read();
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id]);
  const runningRef = useRef(running);
  runningRef.current = running;
  useEffect(() => { kick.current(); }, [running]);

  // Stuck to the bottom while you're there, as the main chat is.
  const atEnd = useRef(true);
  useEffect(() => {
    const el = scroll.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const respond = (requestId: string, opts: { behavior?: "allow" | "deny"; answers?: unknown[] }) => {
    if (!active) return;
    void api.respond(active.id, { request_id: requestId, ...opts } as Parameters<typeof api.respond>[1]).then(() => kick.current(), () => {});
  };
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      // Into the running turn when there is one, else behind it in the queue.
      await api.queueOp("steer", { session_id: id, text: t }).catch(() =>
        api.queueEnqueue({ session_id: id, text: t, prompt: t, surface: "dashboard" }));
      setText("");
      atEnd.current = true;
      kick.current();
    } catch (e) { setErr(e instanceof Error ? e.message : "Couldn't send it."); }
    finally { setBusy(false); }
  };

  return (
    <ChatImagesScope session={id} project={project ?? undefined}>
      {/* data-bg / data-layout and the scroller's type: what the main chat (Terminal) sets, so a reply reads the same in a pane */}
      <div className="cpane" data-bg={hud?.chatBg ?? "none"} data-layout={hud?.layout === "compact" ? "compact" : "default"}>
        {/* data-style, data-isle: the main chat's transcript look (index.css and spine.css key it off the scroller) */}
        <div className="cpane-scroll mscroll mscroll-bare" data-style="dossier" data-isle="bar" ref={scroll}
          style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t13)", lineHeight: 1.6, overflowWrap: "break-word" }}
          onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
          {err && !turns.length ? <p className="cpane-note">{err}</p> : null}
          {!err && !read ? <p className="cpane-note">Reading the chat…</p> : null}
          <Transcript turns={turns} activeId={active?.id ?? null} onRespond={respond} hud={hud} sessionKey={id} project={project} />
        </div>
        <form className="cpane-ask" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <textarea rows={1} value={text} placeholder={running ? "Steer this turn…" : "Message this chat…"} aria-label="Message this chat"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button type="submit" className="cpane-send" disabled={!text.trim() || busy}>{running ? "Steer" : "Send"}</button>
        </form>
      </div>
    </ChatImagesScope>
  );
}
