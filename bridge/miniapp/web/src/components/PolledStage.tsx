import { useEffect, useRef, useState } from "react";
import { designCall } from "../lib/readapi";

// A live page on the phone, in the design browser's streamed engine (bridge/design_browser.py).
// The Mini App has no socket to the bridge, so this long-polls chat/design-browser op=frame for
// the newest screencast frame and sends taps, swipes and typing back as op=input batches. The
// phone sees the same tab, sign-ins and storage the desktop and the chat's agents do.
//
// shortcut: the design tools (comment, draw, tweak) don't reach a polled page: their messages
// ride the desktop's socket. Pointing at a live page stays a desktop thing for now.

type St = { url: string; title: string; loading: boolean; mode: string };

export function PolledStage({ session, url, onState }: { session: string; url: string; onState?: (s: St) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState("");
  const [err, setErr] = useState("");
  const [typing, setTyping] = useState("");
  const queue = useRef<Record<string, unknown>[]>([]);
  const sending = useRef(false);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const said = useRef(onState);
  said.current = onState;

  const flush = () => {
    if (sending.current || !queue.current.length) return;
    sending.current = true;
    const events = queue.current.splice(0, 50);
    designCall(session, "design-browser", { op: "input", events })
      .catch((e) => setErr(e instanceof Error ? e.message : "Couldn't reach the browser."))
      .finally(() => { sending.current = false; flush(); });
  };
  const send = (...evs: Record<string, unknown>[]) => { queue.current.push(...evs); flush(); };

  useEffect(() => {
    let dead = false;
    let seq = 0;
    let first = true;
    let back = 0;
    (async () => {
      while (!dead) {
        const r = box.current?.getBoundingClientRect();
        try {
          const got = await designCall<St & { seq: number; frame: string }>(session, "design-browser", {
            op: "frame", seq, url: first ? url : undefined,
            w: Math.round(r?.width || 390), h: Math.round(r?.height || 700), dpr: Math.min(window.devicePixelRatio || 1, 2),
          });
          first = false;
          back = 0;
          setErr("");
          if (got.frame) { seq = got.seq; setSrc(`data:image/jpeg;base64,${got.frame}`); }
          said.current?.({ url: got.url, title: got.title, loading: got.loading, mode: got.mode });
        } catch (e) {
          setErr(e instanceof Error ? e.message : "Couldn't reach the browser.");
          await new Promise((ok) => setTimeout(ok, Math.min(1000 * 2 ** back++, 8000)));
        }
      }
    })();
    return () => { dead = true; };
  }, [session, url]);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div className="ps">
      <div className="ps-box" ref={box}
        onPointerDown={(e) => { touch.current = { ...at(e), moved: false }; }}
        onPointerMove={(e) => {
          const t = touch.current;
          if (!t) return;
          const p = at(e);
          const dy = t.y - p.y, dx = t.x - p.x;
          if (Math.abs(dy) + Math.abs(dx) < 8) return;
          t.moved = true;
          send({ t: "wheel", x: p.x, y: p.y, dx, dy });
          touch.current = { ...p, moved: true };
        }}
        onPointerUp={(e) => {
          const t = touch.current;
          touch.current = null;
          if (!t || t.moved) return;
          const p = at(e);
          send({ t: "mouse", type: "move", ...p, buttons: 0 }, { t: "mouse", type: "down", ...p, button: 0, buttons: 1, clicks: 1 },
            { t: "mouse", type: "up", ...p, button: 0, buttons: 0, clicks: 1 });
        }}
        style={{ touchAction: "none" }}>
        {src ? <img className="ps-img" src={src} alt="The page" draggable={false} /> : <div className="ps-note">Opening the page…</div>}
        {err ? <div className="ps-note ps-err">{err}</div> : null}
      </div>
      <form className="ps-type" onSubmit={(e) => { e.preventDefault(); if (typing) send({ t: "insert", text: typing }); setTyping(""); }}>
        <input value={typing} placeholder="Type into the page (tap a field first)" aria-label="Type into the page" onChange={(e) => setTyping(e.target.value)} />
        <button type="submit" className="dg-btn" disabled={!typing}>Type</button>
        <button type="button" className="dg-btn" title="Backspace" aria-label="Backspace" onClick={() => send({ t: "key", type: "down", key: "Backspace", code: "Backspace", keyCode: 8 }, { t: "key", type: "up", key: "Backspace", code: "Backspace", keyCode: 8 })}>⌫</button>
        <button type="button" className="dg-btn" title="Enter" aria-label="Enter" onClick={() => send({ t: "key", type: "down", key: "Enter", code: "Enter", keyCode: 13, text: "\r" }, { t: "key", type: "up", key: "Enter", code: "Enter", keyCode: 13 })}>↵</button>
      </form>
    </div>
  );
}
