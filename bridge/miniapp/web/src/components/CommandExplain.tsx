import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { api } from "../lib/api";
import { explainBy, explainNote, follow, LOADING, type Explain } from "../lib/cmdexplain";
import type { Command, CommandOf } from "../lib/shellview";
import "./commandexplain.css";

/* What a waiting command does, in CommandView's `explain` slot. The bridge works it out
   beside the card (bridge/cmdexplain.py) and this only reads it, so two places showing the
   same card, or a reload, ask no model again. The slot is there from the first draw and
   keeps its height, so Allow and Deny stay put; words that don't fit scroll inside it, under
   a bar that says so. A model's words: plain text, never markup. */

// Settled ones, by card and text, so a card drawn again doesn't go back to loading.
// shortcut: never emptied, a few hundred bytes for each command explained until the page reloads.
const settled = new Map<string, Explain>();

/** The slot's content, or undefined (no slot) when this card has no explanation coming:
 *  the setting is off, the card is answered, or the bridge is older than this. */
export function explainOf(cmd: Command | null | undefined, of: CommandOf | undefined, board?: { explain?: Explain }) {
  if (!cmd?.explain || !of?.job) return undefined;
  return <CommandExplain key={JSON.stringify([of.session, of.job, of.request, cmd.digest])} digest={cmd.digest} of={of} board={board} />;
}

/** `board`: a Butler's board brings the explanation with each read, from the machine that has
 *  the job, so there is nothing to follow here. */
function CommandExplain({ digest, of, board }: { digest: string; of: CommandOf; board?: { explain?: Explain } }) {
  const key = JSON.stringify([of.session, of.job, of.request, digest]);
  const [got, setGot] = useState<Explain>(() => settled.get(key) ?? LOADING);
  const { job, request } = of;
  const follows = !board;
  useEffect(() => {
    if (!follows || settled.has(key)) return;
    return follow(() => api.runStatus(job, 1_000_000_000).then((s) => s.pending), request, digest,
      (e) => { settled.set(key, e); setGot(e); });
  }, [follows, key, job, request, digest]);
  const e: Explain = !board ? got : board.explain?.digest === digest ? board.explain : { state: "unavailable", digest };
  const note = explainNote(e);
  return (
    <div className="cvx" data-state={e.state}>
      <p className="cvx-h"><b>What it does</b>{e.state === "ready" && <span>{explainBy(e)}</span>}</p>
      <Words busy={e.state === "loading"}>
        {e.state === "loading" ? <p className="cvx-wait"><i aria-hidden />Explaining this command…</p>
          : <>{e.state === "ready" && <p className="cvx-t" dir="auto">{e.text}</p>}{note && <p className="cvx-by">{note}</p>}</>}
      </Words>
    </div>
  );
}

/** The words, and when they don't all fit, the bar that says there is more. The bar takes its
 *  room from the words, inside the slot, so nothing under the slot moves. */
function Words({ busy, children }: { busy: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<"" | "below" | "end">("");      // "": it all fits
  const measure = useCallback(() => {
    const b = box.current;
    if (b) setMore(b.scrollHeight <= b.clientHeight + 2 ? "" : b.scrollTop + b.clientHeight >= b.scrollHeight - 2 ? "end" : "below");
  }, []);
  useLayoutEffect(() => {
    measure();
    const o = new ResizeObserver(measure);
    o.observe(box.current!);
    o.observe(box.current!.firstElementChild!);
    return () => o.disconnect();
  }, [measure]);
  const go = () => { const b = box.current!; b.scrollTo({ top: more === "below" ? b.scrollTop + b.clientHeight * 0.8 : 0 }); };
  return (
    <>
      <div ref={box} className="cvx-box" onScroll={measure} {...(more ? { tabIndex: 0, role: "region", "aria-label": "What the command does" } : {})}>
        <div role="status" aria-busy={busy}>{children}</div>
      </div>
      {more && (
        <button type="button" className="cvx-more" onClick={go}>
          {more === "below" ? <><ArrowDown size={12} aria-hidden />More below</> : <><ArrowUp size={12} aria-hidden />That's the end · back to the top</>}
        </button>
      )}
    </>
  );
}
