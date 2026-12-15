/* The new-session screen: where a chat is set up before its first prompt.
 *
 * It replaces an intro (a face, a rotating quote, "awaiting your command") that
 * looked the same in every theme and let you change nothing. Everything a new
 * chat could only get from elsewhere, after it existed, is here instead:
 *
 *   - RUNS ON: the machine its turns run on (lib/nodes deviceChoices; the same
 *     switch as the composer's DEVICE drop, App pickNode). Only with a machine
 *     paired that has the project.
 *   - CHECKOUT: the worktree it works in. A pick moves the empty chat there
 *     (api.relocateSession: nothing to rewrite yet), + WORKTREE cuts a new one
 *     and moves it in. Not for a chat on another machine: its worktrees are that
 *     machine's, and the move is this one's.
 *   - RUNS WITH: the provider (Claude, Kimi, Codex: docs/superpowers/specs/provider-picker.md)
 *     and that provider's model. A provider pick binds the profile the bridge names for it
 *     (App pickProvider), so the model list follows. MORE SETTINGS opens the composer's own
 *     popover (mode, effort, git level, device, helpers) rather than a second copy of it.
 *   - KIND: a chat you work in, or a Butler (bridge/butler.py) that runs what you give it as
 *     tasks in sessions of their own. Only while Settings ▸ Experimental is on; a pick makes the
 *     empty chat one (POST butler/elevate) or has it step down.
 *   - START FROM: the project's open tasks in the WORK panel. A row goes into
 *     the prompt box as a draft; it never sends, the way LOCAL's starters don't.
 *   - LOCAL (FreshPanel, below): where the project stands, unchanged.
 *
 * Top-aligned, not centred: on the Linux window's narrow, big-text layout a
 * centred block pushed LOCAL under the composer. Colours are the theme's roles
 * only (--acc, --tx*, --info, --ask), so it reads in every family, paper ones too.
 * Design: .mystical/drafts/new-chat. */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ConciergeBell, Cpu, GitBranch, ListChecks, MessageSquare, Monitor, Plus, SlidersHorizontal } from "lucide-react";
import { api, type Worktree } from "../api";
import { ProjectTile } from "./ui/ProjectTile";
import { projectName } from "../lib/surfaces";

/** A machine the chat can run on: this one is id "". */
export type LaunchMachine = { id: string; label: string; offline?: boolean };
/** A task from the WORK panel (bridge/worklist.py), as much as a row needs. */
export type LaunchTask = { id: string; title: string; detail?: string; group: string };

export interface Launch {
  machines?: { choices: LaunchMachine[]; current: string; onPick: (id: string) => void };
  /** Absent for a chat whose turns run on another machine. */
  checkout?: { onPick: (branch: string) => Promise<void>; onNew: (branch: string) => Promise<void> };
  tasks?: { items: LaunchTask[]; onDraft: (text: string) => void; onOpenList: () => void };
  /** Provider and model. Absent on an older bridge and for a chat on another machine. */
  runsWith?: {
    providers: { id: string; label: string }[]; provider: string; lock: string | null; onProvider: (id: string) => void;
    models: { id: string; label: string }[]; model: string; onModel: (id: string) => void;
  };
  /** A chat or a Butler: absent while experimental features are off, and for a helper or a Butler's task. */
  butler?: { on: boolean; onPick: (on: boolean) => Promise<void> | void };
}

function Kind({ act }: { act: NonNullable<Launch["butler"]> }) {
  const [busy, setBusy] = useState(false);
  const pick = async (on: boolean) => {
    if (on === act.on || busy) return;
    setBusy(true);
    try { await act.onPick(on); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" style={chip(!act.on)} aria-pressed={!act.on} disabled={!act.on || busy}
        title="A chat you work in yourself" onClick={() => void pick(false)}>
        <MessageSquare size={13} aria-hidden style={{ flex: "none" }} /> Chat
      </button>
      <button type="button" style={chip(act.on)} aria-pressed={act.on} disabled={act.on || busy}
        title="A Butler: it runs the work you give it as tasks, each in a session of its own, and passes their questions on to you"
        onClick={() => void pick(true)}>
        <ConciergeBell size={13} aria-hidden style={{ flex: "none" }} /> Butler
      </button>
      {act.on && <span style={{ flexBasis: "100%", fontSize: "var(--t11)", color: "var(--txl)" }}>Tell it what needs doing: each piece starts as a task in a session of its own, on the board above the prompt box.</span>}
    </>
  );
}

function RunsWith({ act }: { act: NonNullable<Launch["runsWith"]> }) {
  const [busy, setBusy] = useState("");
  // The pick resolves when the bridge has bound it; the row shows it moving till then.
  useEffect(() => { setBusy(""); }, [act.provider]);
  return (
    <Row name="Runs with">
      {act.providers.length > 1 && act.providers.map((p) => {
        const on = p.id === act.provider;
        return (
          <button key={p.id} type="button" style={chip(on)} aria-pressed={on} disabled={on || !!act.lock || !!busy}
            title={on ? `This chat runs on ${p.label}` : act.lock ?? `Run this chat on ${p.label}`}
            onClick={() => { setBusy(p.id); act.onProvider(p.id); }}>
            <Cpu size={13} aria-hidden style={{ flex: "none" }} />
            <span style={clip}>{busy === p.id ? `${p.label}…` : p.label}</span>
          </button>
        );
      })}
      {act.models.length > 0 && (
        <label style={{ ...chip(false), cursor: "pointer", gap: 4, paddingRight: 4 }} title="The model this chat's turns run on">
          <span style={{ fontSize: "var(--t9)", letterSpacing: 1.5, color: "var(--txl)" }}>MODEL</span>
          <select aria-label="Model" value={act.model} onChange={(e) => act.onModel(e.target.value)}
            style={{ appearance: "none", border: 0, background: "transparent", color: "var(--txb)", font: "inherit", cursor: "pointer", maxWidth: 220, paddingRight: 14,
                     backgroundImage: "linear-gradient(45deg, transparent 50%, var(--txl) 50%), linear-gradient(135deg, var(--txl) 50%, transparent 50%)",
                     backgroundPosition: "right 6px center, right 2px center", backgroundSize: "4px 4px", backgroundRepeat: "no-repeat" }}>
            {!act.models.some((m) => m.id === act.model) && <option value={act.model}>{act.model || "default"}</option>}
            {act.models.map((m) => <option key={m.id} value={m.id} style={{ background: "var(--panel2)" }}>{m.label}</option>)}
          </select>
        </label>
      )}
      <button type="button" style={{ ...chip(false), borderStyle: "dashed" }} title="Mode, effort, git level, device and helpers: the prompt box's settings"
        onClick={() => window.dispatchEvent(new Event("mystical:open-preset"))}>
        <SlidersHorizontal size={13} aria-hidden /> more settings
      </button>
      {act.lock && <span style={{ flexBasis: "100%", fontSize: "var(--t11)", color: "var(--txl)" }}>{act.lock}</span>}
    </Row>
  );
}

const RULE = "color-mix(in srgb, var(--acc) 22%, transparent)";
const TASKS_SHOWN = 4;
const TREES_SHOWN = 5;
const GROUP_WORD: Record<string, string> = { needs: "needs you", building: "building", next: "up next" };

const label: CSSProperties = {
  flex: "none", width: 92, paddingTop: 7, fontSize: "var(--t9)", letterSpacing: 2, color: "var(--txl)", textTransform: "uppercase",
};
const chip = (on: boolean, tone = "var(--acc)"): CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, minHeight: 28, maxWidth: "100%", padding: "0 10px", boxSizing: "border-box",
  border: `1px solid ${on ? tone : RULE}`, borderRadius: "min(6px, var(--f-rad-s, 0px))", cursor: on ? "default" : "pointer",
  background: on ? `color-mix(in srgb, ${tone} 14%, transparent)` : "transparent",
  color: on ? "var(--txb)" : "var(--txm)", fontFamily: "var(--mono)", fontSize: "var(--t11)", whiteSpace: "nowrap",
});
const clip: CSSProperties = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="fl-row" style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 14px", borderTop: `1px solid ${RULE}` }}>
      <span style={label}>{name}</span>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>{children}</div>
    </div>
  );
}

function Checkout({ project, branch, act }: { project: string; branch?: string | null; act: NonNullable<Launch["checkout"]> }) {
  const [trees, setTrees] = useState<Worktree[] | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setTrees(null);
    api.worktrees(project).then((w) => live && setTrees(w.worktrees.filter((t) => !t.detached))).catch(() => live && setTrees([]));
    return () => { live = false; };
  }, [project]);
  const go = async (what: string, run: () => Promise<void>) => {
    setBusy(what); setErr("");
    try { await run(); } catch (e) { setErr((e as Error).message || "That didn't work."); }
    setBusy("");
  };
  const list = (trees ?? []).slice().sort((a, b) => Number(b.is_main) - Number(a.is_main) || Number(b.branch === branch) - Number(a.branch === branch));
  const shown = list.slice(0, TREES_SHOWN);
  return (
    <>
      {trees === null && <span style={{ ...chip(false), opacity: 0.5 }}>reading worktrees…</span>}
      {shown.map((t) => {
        const on = t.branch === (branch || list.find((x) => x.is_main)?.branch);
        return (
          <button key={t.path} type="button" style={chip(on)} disabled={on || !!busy} aria-pressed={on}
            title={on ? `This chat works in ${t.rel || t.path}` : `Work in ${t.rel || t.path} instead`}
            onClick={() => void go(t.branch, () => act.onPick(t.branch))}>
            <GitBranch size={13} aria-hidden style={{ flex: "none" }} />
            <span style={clip}>{busy === t.branch ? `moving to ${t.branch}…` : t.branch}</span>
            {t.is_main ? <span style={{ fontSize: "var(--t9)", color: "var(--txl)" }}>checkout</span> : null}
          </button>
        );
      })}
      {list.length > shown.length && <span style={{ ...chip(false), cursor: "default" }}>+{list.length - shown.length} more</span>}
      {naming === null ? (
        <button type="button" style={{ ...chip(false), borderStyle: "dashed" }} disabled={!!busy} onClick={() => setNaming("")}>
          <Plus size={13} aria-hidden /> worktree
        </button>
      ) : (
        <form style={{ display: "inline-flex", gap: 6, flex: "1 1 220px", minWidth: 0 }}
          onSubmit={(e) => { e.preventDefault(); const b = naming.trim(); if (b) void go("new", () => act.onNew(b)).then(() => setNaming(null)); }}>
          <input autoFocus value={naming} placeholder="new branch name" aria-label="New worktree's branch"
            onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setNaming(null); }}
            style={{ ...chip(true), flex: 1, minWidth: 0, cursor: "text", outline: "none" }} />
          <button type="submit" style={chip(false)} disabled={!naming.trim() || !!busy}>{busy === "new" ? "cutting…" : "cut"}</button>
        </form>
      )}
      {err && <span role="alert" style={{ flexBasis: "100%", fontSize: "var(--t11)", color: "var(--err)" }}>{err}</span>}
    </>
  );
}

export function FreshLaunch({ project, branch, step, launch, children }: {
  project: string | null;
  branch?: string | null;
  /** What a session being made waits on (a worktree being cut). */
  step?: string | null;
  launch?: Launch;
  /** LOCAL (FreshPanel), under the setup. */
  children?: ReactNode;
}) {
  const m = launch?.machines;
  const tasks = (launch?.tasks?.items ?? []).filter((t) => t.group in GROUP_WORD);
  const order = ["needs", "next", "building"];
  const shown = tasks.slice().sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)).slice(0, TASKS_SHOWN);
  return (
    <div className="fl" style={{ width: "min(620px, 100%)", margin: "0 auto", display: "flex", flexDirection: "column", gap: 16, textAlign: "left" }}>
      <div className="fl-card" style={{ border: `1px solid ${RULE}`, borderRadius: "var(--f-rad, 0px)", background: "color-mix(in srgb, var(--acc) 3%, transparent)" }}>
        {/* the project, and the prompt line: what this chat waits on */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 14px 12px" }}>
          {project && <span style={{ display: "inline-flex", flex: "none", transform: "scale(1.25)", transformOrigin: "left center", marginRight: 6 }}><ProjectTile project={project} /></span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "var(--t9)", letterSpacing: 2.5, color: "var(--txl)", textTransform: "uppercase" }}>New session</div>
            <div style={{ ...clip, whiteSpace: "nowrap", fontSize: "var(--t16)", fontWeight: 600, color: "var(--txb)" }}>{project ? projectName(project) : "workspace"}</div>
          </div>
          <span className="fl-await" style={{ flex: "none", display: "inline-flex", alignItems: "center", gap: 7, fontFamily: "var(--mono)", fontSize: "var(--t11)", color: "var(--txl)" }}>
            <span style={{ color: "var(--purple)" }}>❯</span>
            {step || "ready"}
            <span className="still-scene" style={{ width: 6, height: 13, background: "var(--acc)", animation: "caretbreath 1.5s steps(12) infinite" }} />
          </span>
        </div>
        {m && m.choices.length > 1 && (
          <Row name="Runs on">
            {m.choices.map((c) => {
              const on = c.id === m.current;
              return (
                <button key={c.id || "here"} type="button" style={chip(on, "var(--info, var(--acc))")} aria-pressed={on} disabled={on}
                  title={on ? `Its turns run on ${c.label}` : `Run its turns on ${c.label}`} onClick={() => m.onPick(c.id)}>
                  <Monitor size={13} aria-hidden style={{ flex: "none" }} />
                  <span style={clip}>{c.label}</span>
                  {c.offline && <span style={{ fontSize: "var(--t9)", color: "var(--err)" }}>offline</span>}
                </button>
              );
            })}
          </Row>
        )}
        {launch?.runsWith && <RunsWith act={launch.runsWith} />}
        {launch?.butler && (
          <Row name="Kind"><Kind act={launch.butler} /></Row>
        )}
        {project && (
          <Row name="Checkout">
            {launch?.checkout
              ? <Checkout project={project} branch={branch} act={launch.checkout} />
              : <span style={{ ...chip(true), cursor: "default" }} title="Its worktrees are on the machine it runs on">
                  <GitBranch size={13} aria-hidden /> {branch || "default branch"}
                </span>}
          </Row>
        )}
        {shown.length > 0 && launch?.tasks && (
          <div style={{ borderTop: `1px solid ${RULE}`, padding: "10px 14px 8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span style={{ ...label, width: "auto", paddingTop: 0 }}>Start from</span>
              <span style={{ flex: 1 }} />
              <button type="button" onClick={launch.tasks.onOpenList}
                style={{ appearance: "none", border: 0, background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5, fontSize: "var(--t10)", color: "var(--acc)" }}>
                <ListChecks size={13} aria-hidden /> work list{tasks.length > shown.length ? ` · ${tasks.length}` : ""}
              </button>
            </div>
            {shown.map((t) => (
              <button key={t.id} type="button" className="fl-task"
                title="Put it in the prompt box (nothing sends)"
                onClick={() => launch.tasks!.onDraft(t.detail ? `${t.title}\n\n${t.detail}` : t.title)}
                style={{ appearance: "none", display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 32, padding: "4px 6px", margin: "0 -6px", boxSizing: "content-box",
                         border: 0, borderRadius: "min(6px, var(--f-rad-s, 0px))", background: "transparent", cursor: "pointer", textAlign: "left", color: "var(--txh)", fontSize: "var(--t13)" }}>
                <span style={{ flex: "none", width: 7, height: 7, borderRadius: "50%", background: t.group === "needs" ? "var(--ask, var(--acc))" : t.group === "building" ? "var(--acc)" : "transparent",
                               border: t.group === "next" ? "1px solid var(--txl)" : 0 }} />
                <span style={{ ...clip, flex: 1, whiteSpace: "nowrap" }}>{t.title}</span>
                <span style={{ flex: "none", fontSize: "var(--t10)", color: t.group === "needs" ? "var(--ask, var(--acc))" : "var(--txl)" }}>{GROUP_WORD[t.group]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
