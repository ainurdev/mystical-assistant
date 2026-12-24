import { SavedViews } from "../components/SavedViews";
import { AutomationsPanel } from "../components/AutomationsPanel";
import { WorkPanel } from "../components/WorkPanel";
import { DocsPanel } from "../components/DocsPanel";
import { DesignBoards } from "../components/DesignPane";
import { useExperimental } from "../lib/multi";
import { Fragment, useId, useState, useSyncExternalStore } from "react";
import { createRoute, useNavigate } from "@tanstack/react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, ChevronRight, Pencil, RefreshCw, X } from "lucide-react";
import { rootRoute } from "./root";
import { api, type Issue, type NextUpItem, type QueueSnapshot } from "../lib/api";
import { inRunOrder, may, noticeLine, noticeText, type QueueRow } from "../lib/queuerow";
import { allEdits, beginEdit, dirty, onEdits, type EditApi } from "../lib/queueedit";
import { QueueEditor } from "../components/QueueEditor";
import { useChat } from "../lib/chat";
import { Skeleton } from "../components/ui";

/* WORK — everything you could hand Claude next, in one tab: prompts already
   queued, the ranked next steps the scout found, and the repo's open issues.
   All three end the same way — text in a chat — so they share a screen. */

type Tab = "queue" | "next" | "issues" | "views" | "design" | "auto" | "docs" | "list";

function ago(sec: number | null | undefined): string {
  if (!sec) return "";
  const s = Math.max(0, Date.now() / 1000 - sec);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const btnGhost =
  "flex items-center justify-center border border-border-bright/70 px-2.5 py-2 text-[9px] tracking-[1.5px] text-[var(--brand-soft)] active:opacity-70 disabled:opacity-40";

function WorkPage() {
  const [tab, setTab] = useState<Tab>("queue");
  const experimental = useExperimental();
  const { runPrompt, selectSession } = useChat();
  const navigate = useNavigate();
  const queues = useQuery({
    queryKey: ["queues"],
    queryFn: () => api.getQueues(),
    refetchInterval: 5000,
  });
  const issues = useQuery({
    queryKey: ["issues"],
    queryFn: () => api.getIssues(),
    refetchInterval: 60000,
  });
  // NEXT UP hides with its AI switch — the board's own read says which way it is.
  const nextup = useQuery({ queryKey: ["nextup"], queryFn: () => api.getNextUp() });
  const queued = (queues.data?.queues ?? []).reduce(
    (n, q) => n + q.items.filter((i) => i.status === "queued").length,
    0,
  );

  const TABS: { id: Tab; label: string }[] = [
    { id: "queue", label: `QUEUE${queued ? ` · ${queued}` : ""}` },
    ...(nextup.data?.enabled ? [{ id: "next" as Tab, label: "NEXT UP" }] : []),
    { id: "issues", label: `ISSUES${issues.data?.open_count ? ` · ${issues.data.open_count}` : ""}` },
    ...(experimental ? [{ id: "list" as Tab, label: "LIST" }, { id: "views" as Tab, label: "SAVED" }, { id: "design" as Tab, label: "DESIGN" }, { id: "auto" as Tab, label: "AUTO" }, { id: "docs" as Tab, label: "DOCS" }] : []),
  ];

  return (
    <div className="space-y-3 pb-6">
      <div className="flex items-baseline gap-2.5">
        <span className="text-[13px] tracking-[3px] text-foreground-bright">WORK</span>
        <span className="text-[10px] tracking-wider text-[var(--tg-hint)]">
          FEED CLAUDE FROM ANYWHERE
        </span>
      </div>

      <div className="flex">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 border py-2.5 text-center text-[10px] tracking-[2px] active:opacity-70 ${
              i > 0 ? "border-l-0" : ""
            } ${
              tab === t.id
                ? "border-border-bright bg-[var(--ac-06)] text-foreground-bright"
                : "border-border text-[var(--tg-hint)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "queue" && <QueueTab queues={queues.data?.queues ?? []} loading={queues.isLoading} ready={queues.isSuccess} />}
      {tab === "next" && <NextUpTab />}
      {tab === "issues" && <IssuesTab />}
      {tab === "views" && <SavedViews />}
      {tab === "list" && <WorkPanel onAsk={(text) => { void runPrompt(text, []); }} onOpen={(id) => { selectSession(id); void navigate({ to: "/" }); }} />}
      {tab === "docs" && <DocsPanel onAsk={(text) => { void runPrompt(text, []); }} />}
      {tab === "auto" && <AutomationsPanel onOpen={(id) => { selectSession(id); void navigate({ to: "/" }); }} />}
      {tab === "design" && <DesignBoards onAsk={(text) => { void runPrompt(text, []); }} />}
    </div>
  );
}

/* ---------------------------------- QUEUE --------------------------------- */

function QueueTab({ queues, loading, ready }: { queues: QueueSnapshot[]; loading: boolean; ready: boolean }) {
  const qc = useQueryClient();
  const { sessionId, sessions, effort } = useChat();
  const [text, setText] = useState("");
  const target = sessions.find((s) => s.id === sessionId);

  const refresh = () => qc.invalidateQueries({ queryKey: ["queues"] });

  async function add() {
    const prompt = text.trim();
    if (!prompt || !sessionId) return;
    setText("");
    try {
      await api.queueOp({
        op: "enqueue",
        session_id: sessionId,
        prompt,
        effort: effort || undefined,     // model + mode: the session's, when it runs
      });
    } catch {
      setText(prompt); // put it back rather than lose it
    }
    void refresh();
  }

  // A reply carries its queue as it is now: shown at once, before a poll already on its way.
  async function show(snap: Partial<QueueSnapshot> | undefined) {
    await qc.cancelQueries({ queryKey: ["queues"] });
    if (snap?.items) qc.setQueryData<{ queues: QueueSnapshot[] }>(["queues"], (d) =>
      d && { queues: d.queues.map((q) => (q.session_id === snap.session_id ? { ...q, ...snap } : q)) });
    void refresh();
  }
  const editApi: EditApi = {
    edit: (session_id, item_id, words, was) => api.queueOp({ op: "rewrite", session_id, item_id, text: words, was })
      .then(async (s) => { await show(s); return s; }, async (e: unknown) => { await show((e as { data?: Partial<QueueSnapshot> }).data); throw e; }),
    rows: async (session_id) => (await api.getQueues()).queues.find((q) => q.session_id === session_id)?.items ?? [],
  };
  const edits = useSyncExternalStore(onEdits, allEdits);
  const editIn = (sid: string) => edits.find(([s]) => s === sid)?.[1];
  // One whose prompt has left the queue still holds your words: it goes on top. This browser may hold
  // words from another login's chat, so only once the bridge has shown its chat to be yours. Asked by
  // chat, since the chat list leaves out archived and old ones.
  const left = ready ? edits.filter(([sid, e]) => !queues.some((q) => q.session_id === sid && q.items.some((it) => it.id === e.item))) : [];
  const asked = left.map(([sid]) => sid).filter((sid) => !queues.some((q) => q.session_id === sid));
  const mine = useQueries({ queries: asked.map((sid) => ({ queryKey: ["queue-edit-chat", sid], queryFn: async () => (await api.getSession(sid, 0, { tail: 1 })).session })) });
  const chatOf = (sid: string) => queues.find((q) => q.session_id === sid) ?? mine[asked.indexOf(sid)]?.data ?? undefined;
  const loose = left.filter(([sid]) => chatOf(sid));

  async function op(
    o: "remove" | "bump" | "resume" | "clear_updates",
    session_id: string,
    item_id?: string,
  ) {
    try {
      await api.queueOp({ op: o, session_id, item_id });
    } catch {
      /* the poll reconciles */
    }
    void refresh();
  }

  // Flat list across chats — the queue is per session, but you think about it as
  // one pile of prompts waiting their turn.
  const rows = queues.flatMap((q) => inRunOrder(q.items).map((it) => ({ q, it })));
  const pending = rows.filter((r) => r.it.status === "queued");
  // A Butler update has no ✕: a chat's completed ones are cleared together, under that chat's
  // rows. Never a failed one, a prompt of yours, or another chat's.
  const completed = (q: QueueSnapshot) => q.items.filter((it) => it.automatic && it.status === "done").length;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 border border-input py-1 pl-3 pr-1">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void add();
            }
          }}
          placeholder="Queue a task…"
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-[var(--tg-hint)]"
        />
        <span className="shrink-0 truncate border border-border px-2 py-1 text-[9px] tracking-wider text-[var(--brand-soft)]">
          {(target?.title || target?.project || "NO CHAT").toUpperCase()}
        </span>
        <button
          onClick={() => void add()}
          disabled={!text.trim() || !sessionId}
          aria-label="Queue"
          className="flex h-9 w-9 shrink-0 items-center justify-center bg-[var(--tg-button)] text-lg text-[var(--tg-button-text)] active:opacity-70 disabled:opacity-40"
        >
          +
        </button>
      </div>
      <div className="px-0.5 text-[10px] tracking-wide text-[var(--muted-2)]">
        QUEUED PROMPTS SEND WHEN THEIR CHAT FREES UP
      </div>
      {loose.map(([sid, e]) => (
        <QueueEditor key={e.item} session={sid} edit={e} ready={ready} api={editApi}
          chat={chatOf(sid)?.title || "CHAT"} />
      ))}

      {loading ? (
        <Skeleton className="h-16 w-full" />
      ) : rows.length === 0 ? loose.length > 0 ? null : (
        <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">
          Nothing queued. Type above while a run is going.
        </div>
      ) : (
        rows.map(({ q, it }, i) => {
          const n = rows[i + 1]?.q === q ? 0 : completed(q);     // under the chat's last row
          const done = it.status === "done" || it.status === "failed";
          const edit = editIn(q.session_id);
          return (
            <Fragment key={it.id}>
            {edit?.item === it.id ? (
              <QueueEditor session={q.session_id} edit={edit} row={it.status === "queued" ? it : undefined} ready={ready} api={editApi}
                chat={q.title || q.project || "CHAT"} />
            ) : (
            <div
              className={`flex ${it.automatic ? "items-start" : "items-center"} gap-2.5 border px-3 py-2.5 ${
                done ? "border-border/50 bg-[var(--card)] opacity-60" : "border-border bg-[var(--tg-secondary-bg)]"
              }`}
            >
              {it.automatic ? (
                <Bot size={16} className="mt-px shrink-0 text-[var(--blue)]" aria-hidden />
              ) : (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center border border-border-bright">
                  {done && <Check size={10} className="text-[var(--brand-soft)]" aria-hidden />}
                </span>
              )}
              <span className="min-w-0 flex-1">
                {it.automatic ? <Notice q={it} /> : (
                  <span className={`block text-[13px] leading-snug ${done ? "line-through text-[var(--tg-hint)]" : ""}`}>
                    {it.text}
                  </span>
                )}
                <span className="mt-0.5 block truncate text-[9.5px] tracking-wider text-[var(--brand-soft)]">
                  {(q.title || q.project || "CHAT").toUpperCase()}
                  {it.status === "running" && <span className="text-amber-400"> · RUNNING</span>}
                  {it.status === "queued" && q.paused && <span className="text-amber-400"> · PAUSED</span>}
                  {it.status === "queued" && !q.paused && (
                    <span className="text-amber-400"> · WAITING FOR RUN TO END</span>
                  )}
                  {done && (
                    <span className="text-[var(--muted-2)]">
                      {" "}
                      · {it.status === "failed" ? "FAILED" : "SENT"} {ago(it.started).toUpperCase()}
                    </span>
                  )}
                </span>
              </span>
              {it.status === "queued" && may(it, "rewrite") && (
                <button onClick={() => beginEdit(q.session_id, it)} disabled={!!edit && (!!edit.busy || dirty(edit))} data-queue-edit={it.id}
                  aria-label="Edit prompt" className="-my-2.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center text-[var(--brand-soft)] active:opacity-70 disabled:opacity-40">
                  <Pencil size={15} aria-hidden />
                </button>
              )}
              {it.status === "queued" && may(it, "bump") && (
                <button onClick={() => void op("bump", q.session_id, it.id)} className={btnGhost}>
                  SEND NOW
                </button>
              )}
              {it.status !== "running" && may(it, "remove") && (
                <button
                  onClick={() => void op("remove", q.session_id, it.id)}
                  aria-label="Remove"
                  className="shrink-0 p-1 text-[var(--tg-hint)] active:opacity-70"
                >
                  <X size={14} aria-hidden />
                </button>
              )}
            </div>
            )}
            {n > 0 && (
              <button onClick={() => void op("clear_updates", q.session_id)} className={`${btnGhost} min-h-11 w-full`}
                aria-label={`Clear ${n} completed Butler ${n === 1 ? "update" : "updates"} from ${q.title || q.project || "this chat"}`}>
                CLEAR {n} COMPLETED BUTLER {n === 1 ? "UPDATE" : "UPDATES"}
              </button>
            )}
            </Fragment>
          );
        })
      )}

      {pending.length > 0 && (
        <button
          onClick={() => {
            for (const sid of new Set(pending.map((r) => r.q.session_id))) void op("resume", sid);
          }}
          className="flex w-full items-center justify-center bg-[var(--tg-button)] py-3 text-[11px] font-medium tracking-[2px] text-[var(--tg-button-text)] shadow-[0_0_18px_var(--brand-glow)] active:opacity-70"
        >
          FEED ALL · {pending.length}
        </button>
      )}
    </div>
  );
}

/** A Butler update in the list: its one line, which opens to all of it. Nothing here changes it. */
function Notice({ q }: { q: QueueRow }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={open ? id : undefined}
        className="-my-2.5 flex min-h-11 w-full items-center gap-2 py-2.5 text-left active:opacity-70">
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium text-[var(--blue)]">Butler update</span>
          <span className={`block text-[13px] leading-snug text-[var(--tg-hint)] ${open ? "" : "line-clamp-2"}`}>{noticeLine(q)}</span>
        </span>
        <ChevronRight size={14} className={`shrink-0 text-[var(--tg-hint)] ${open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {open && (
        <span id={id} className="mb-1.5 mt-3 block max-h-[45vh] overflow-y-auto overscroll-contain whitespace-pre-wrap text-[12px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
          {noticeText(q)}
        </span>
      )}
    </>
  );
}

/* --------------------------------- NEXT UP -------------------------------- */

const EFFORT_DOTS: Record<string, string> = { small: "·", medium: "··", large: "···" };

function NextUpTab() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { setDraft } = useChat();
  const { data, isLoading } = useQuery({
    queryKey: ["nextup"],
    queryFn: () => api.getNextUp(),
    refetchInterval: (q) => (q.state.data?.refreshing ? 4000 : false),
  });

  function start(item: NextUpItem) {
    setDraft(item.prompt);
    void navigate({ to: "/" });
  }

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (data && !data.enabled)
    return (
      <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">
        NEXT UP is off. Turn it on in the dashboard's AI features.
      </div>
    );

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 px-0.5">
        <span className="text-[9px] tracking-wider text-[var(--muted-2)]">
          {data?.repos.length ?? 0} REPOS
          {data?.generated ? ` · SCOUTED ${ago(data.generated).toUpperCase()}` : ""}
        </span>
        <button
          onClick={async () => {
            await api.refreshNextUp().catch(() => {});
            void qc.invalidateQueries({ queryKey: ["nextup"] });
          }}
          disabled={data?.refreshing}
          className="ml-auto flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-[9px] tracking-[1.5px] text-[var(--tg-hint)] active:opacity-70 disabled:opacity-40"
        >
          <RefreshCw size={11} className={data?.refreshing ? "animate-spin" : ""} aria-hidden />
          {data?.refreshing ? "SCOUTING" : "REFRESH"}
        </button>
      </div>

      {(data?.items ?? []).length === 0 ? (
        <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">
          Nothing scouted yet — hit refresh.
        </div>
      ) : (
        data?.items.map((item, i) => (
          <button
            key={item.id}
            onClick={() => start(item)}
            className={`block w-full p-3 text-left active:opacity-70 ${
              i === 0
                ? "panel border border-border-bright/70 bg-[var(--card)]"
                : "border border-border bg-[var(--tg-secondary-bg)]"
            }`}
          >
            <div className="flex items-center gap-2">
              <span className={`text-[9.5px] tracking-wider ${i === 0 ? "text-[var(--brand-soft)]" : "text-[var(--tg-hint)]"}`}>
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="truncate border border-border px-1.5 py-px text-[9px] tracking-wider text-[var(--brand-soft)]">
                {item.repo.toUpperCase()}
              </span>
              <span
                className="ml-auto text-[11px] tracking-[2px] text-[var(--tg-hint)]"
                title={`${item.effort} effort`}
              >
                {EFFORT_DOTS[item.effort] ?? "··"}
              </span>
            </div>
            <div className="mt-2 text-[13.5px] leading-snug text-foreground-bright">{item.title}</div>
            {item.why && (
              <div className="mt-1 text-[11px] leading-relaxed text-[var(--tg-hint)]">{item.why}</div>
            )}
            {i === 0 && (
              <div className="mt-2.5 flex items-center justify-center border border-border-bright py-2.5 text-[10px] tracking-[2px] text-[var(--brand-soft)]">
                START →
              </div>
            )}
          </button>
        ))
      )}
    </div>
  );
}

/* --------------------------------- ISSUES --------------------------------- */

/** Compose a prompt that hands a GitHub issue to Claude. */
function issuePrompt(i: Issue): string {
  return `Work on GitHub issue #${i.number}: ${i.title}\n\n${
    i.body?.trim() || "(no description provided)"
  }\n\n${i.url}`;
}

function IssuesTab() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { setDraft, sessionId, effort } = useChat();
  const { data, isLoading } = useQuery({
    queryKey: ["issues"],
    queryFn: () => api.getIssues(),
    refetchInterval: 60000,
  });

  // Prefill the composer with the issue and jump to the chat to review/send.
  function feed(i: Issue) {
    setDraft(issuePrompt(i));
    void navigate({ to: "/" });
  }

  async function queue(i: Issue) {
    if (!sessionId) return;
    try {
      await api.queueOp({
        op: "enqueue",
        session_id: sessionId,
        prompt: issuePrompt(i),
        effort: effort || undefined,     // model + mode: the session's, when it runs
      });
      void qc.invalidateQueries({ queryKey: ["queues"] });
    } catch {
      /* nothing queued — the tab still shows the issue */
    }
  }

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (data && !data.has_remote)
    return <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">No GitHub remote.</div>;
  if (data && !data.gh_ok)
    return (
      <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">
        GitHub CLI unavailable.
        {data.error ? <div className="mt-1 font-mono text-[11px]">{data.error}</div> : null}
      </div>
    );

  return (
    <div className="space-y-2">
      <div className="flex gap-3 px-0.5 text-[11px]">
        <span className="text-[var(--brand-soft)]">● {data?.open_count ?? 0} OPEN</span>
        <span className="text-[var(--tg-hint)]">✓ {data?.closed_count ?? 0} CLOSED</span>
        <span className="ml-auto truncate text-[var(--muted-2)]">{data?.slug}</span>
      </div>

      {data?.issues.map((i) => (
        <div key={i.number} className="border border-border bg-[var(--tg-secondary-bg)] p-3">
          <a href={i.url} target="_blank" rel="noreferrer" className="block text-[13.5px] leading-snug">
            {i.title}
          </a>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] text-[var(--tg-hint)]">#{i.number}</span>
            {i.labels.map((l) => (
              <span
                key={l.name}
                className="rounded-full px-2 text-[10px]"
                style={{
                  color: `#${l.color}`,
                  background: `#${l.color}22`,
                  border: `1px solid #${l.color}55`,
                }}
              >
                {l.name}
              </span>
            ))}
          </div>
          <div className="mt-2.5 flex gap-2">
            <button
              onClick={() => feed(i)}
              className="flex flex-1 items-center justify-center gap-1.5 bg-[var(--tg-button)] py-2.5 text-[10px] tracking-[1.5px] text-[var(--tg-button-text)] active:opacity-70"
            >
              FEED TO CLAUDE →
            </button>
            <button onClick={() => void queue(i)} disabled={!sessionId} className={btnGhost}>
              ↥ QUEUE
            </button>
          </div>
        </div>
      ))}

      {data && data.issues.length === 0 && (
        <div className="pt-8 text-center text-sm text-[var(--tg-hint)]">No open issues.</div>
      )}
    </div>
  );
}

export const workRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/work",
  component: WorkPage,
});
