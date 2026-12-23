import { useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Clock, ListPlus, Play, Split } from "lucide-react";
import { request } from "../lib/api";
import { useChat } from "../lib/chat";
import { fromChat, whyOf, type Origin } from "../lib/recs";

type Row = {
  n: number; title: string; project: string; clone: string; state: string; session: string;
  repeat: { project: string; session: string; title: string } | null;
  /** Why it matters and where it came from; absent from an older bridge. */
  why?: string; origin?: Origin; butler_task?: number;
  /** A started row's session as it stands (bridge/spinoff_follow.py); absent from an older bridge. */
  live?: { state: "working" | "needs" | "parked" | "done" | "failed"; branch: string; base: string; line: string; asks: string;
    pr: { number: number; url: string; checks: { passed: number; failed: number; pending: number } } | null };
};
const LIVE: Record<string, string> = { working: "working", needs: "needs you", parked: "parked on a limit", done: "done", failed: "failed" };
/** A started row's live words: state, branch (flagged when it is the default one), PR and its checks. */
const liveText = (l: NonNullable<Row["live"]>) => [
  LIVE[l.state] ?? l.state,
  l.branch ? (l.branch === l.base ? `on ${l.base}!` : l.branch) : "",
  l.pr ? `PR #${l.pr.number}${l.pr.checks.failed ? " ✗" : l.pr.checks.pending ? " …" : l.pr.checks.passed ? " ✓" : ""}` : "",
].filter(Boolean).join(" · ");
/** `own`: a Butler's own project, whose rows start as tasks on its board. */
type Cards = { cards: { id: string; rows: Row[]; startable: number }[]; own?: string };

const read = (session: string) =>
  queryOptions({ queryKey: ["/api/spinoffs", session], queryFn: () => request<Cards>(`/api/spinoffs?session=${encodeURIComponent(session)}`),
    // while one is still working, so its line keeps up
    refetchInterval: (q) => (q.state.data?.cards.some((c) => c.rows.some((r) => r.live?.state === "working")) ? 15000 : false) });
const name = (rel: string) => rel.replace(/\/+$/, "").split("/").pop() || rel;
const GONE = new Set(["started", "waiting", "parked"]);

/** A reply that offered spin-offs (bridge/spinoffs.py). The card is the dashboard's: here it is one bar,
 *  ▶ Start all for the rows that can go as they are, and Open for the rows. Start all leaves repeats and
 *  rows with no checkout to the dashboard: the phone never clones. */
export function SpinOffBar({ session, card }: { session: string; card: string }) {
  const q = useQuery(read(session));
  const qc = useQueryClient();
  const { openSessionInProject } = useChat();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = q.data?.cards.find((c) => c.id === card);
  const rows = shown?.rows ?? [];
  if (!rows.length) return null;
  const can = shown?.startable ?? 0;   // the bridge's one rule for what Start all starts (bridge/spinoffs.py _startable)
  const own = q.data?.own ?? "";
  const went = rows.filter((r) => GONE.has(r.state)).length;
  const startAll = async () => {
    setBusy(true);
    setError("");
    try {
      qc.setQueryData(read(session).queryKey, await request<Cards>("/api/spinoffs/start-all", { method: "POST", body: { session_id: session, card } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="dg-card so-bar" role="group" aria-label="Spin-offs">
      <div className="so-bar-h">
        <Split size={14} aria-hidden />
        <span>{went ? `Spun off ${went} of ${rows.length}` : "Spin-offs"}</span>
        {!went ? <span className="so-bar-n">{rows.length}</span> : null}
        <span className="so-bar-sp" />
        {can ? <button type="button" className="dg-send" disabled={busy} onClick={() => void startAll()}><Play size={11} aria-hidden /> Start all {can}</button> : null}
        <button type="button" className="dg-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Open"}</button>
      </div>
      {error ? <p className="so-bar-err" role="alert">{error}</p> : null}
      {open ? (
        <ul className="so-bar-rows">
          {rows.map((r) => {
            const sid = r.session || r.repeat?.session || "";
            const where = r.project || r.repeat?.project || "";
            const state = r.live ? liveText(r.live) : r.repeat ? "already in a session" : r.butler_task ? `task #${r.butler_task} on this board` : r.state === "open" ? (r.project ? (r.project === own ? "starts as a Butler task" : "") : r.clone ? "no checkout: on the dashboard" : "no project: on the dashboard")
              : r.state === "waiting" ? "waits for the one before" : r.state === "parked" ? "parked" : r.state === "started" ? "" : r.state;
            return (
              <li key={r.n}>
                {sid ? (
                  <button type="button" onClick={() => void openSessionInProject(where, sid)}>{r.title}<ArrowUpRight size={12} aria-hidden /></button>
                ) : <span>{r.title}</span>}
                <small>
                  {where ? name(where) : ""}{where && state ? " · " : ""}
                  {r.state === "waiting" ? <Clock size={11} aria-hidden /> : r.state === "parked" ? <ListPlus size={11} aria-hidden /> : null}{state}
                </small>
                {r.origin && !GONE.has(r.state) ? (
                  <>
                    <p className="rc-why" data-missing={whyOf(r.why).missing || undefined}>{whyOf(r.why).text}</p>
                    <small>{r.origin.task ? `From #${r.origin.task.seq} ${r.origin.task.title}` : fromChat(r.origin, r.origin.chat === session)}</small>
                  </>
                ) : null}
                {r.live && (r.live.state === "needs" ? r.live.asks : r.live.line) ? (
                  <small className="so-bar-line" data-state={r.live.state}>{r.live.state === "needs" ? r.live.asks : r.live.line}</small>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
