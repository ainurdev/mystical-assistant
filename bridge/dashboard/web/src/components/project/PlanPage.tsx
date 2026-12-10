/* PROJECT ▸ This chat's plan (bridge/chatplan.py): built for a plan of hundreds of steps. A search,
 * Open / Done / All, the steps grouped NOW, UP NEXT and DONE, and long runs folded into one line
 * that says what it holds (lib/projectpane planGroups). Each step is WorkPanel's PlanStepRow, so
 * marking, editing and its menu work as they did in WORK; its screens (change a step, ask about
 * it, change the plan) take over the page as they took over the tab. */
import { useState, type ReactNode } from "react";
import { ChevronRight, MessageSquare } from "lucide-react";
import { PlanAsk, PlanChange, PlanStepRow, useWork, type PlanStep as Step, type Screen } from "../WorkPanel";
import { planGroups, type PlanFilter } from "../../lib/projectpane";
import { Find, Chips } from "./bits";

const hm = (sec?: number | null) => (sec ? new Date(sec * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");

export function PlanPage({ chat, project, bar }: { chat: string | null; project: string | null; bar: (a?: ReactNode) => ReactNode }) {
  const [screen, setScreen] = useState<Screen>({ k: "list" });
  const work = useWork(chat, project);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<PlanFilter>("open");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [said, setSaid] = useState("");
  const plan = work.data?.plan ?? null;
  const steps = (plan?.steps ?? []) as Step[];
  const back = () => setScreen({ k: "list" });
  const failed = work.error ? <p className="ds-err wl-err" role="alert">{work.error}</p> : null;

  if (screen.k === "plan-change" || screen.k === "plan-ask" || screen.k === "plan-whole") {
    const step = screen.k === "plan-whole" ? undefined : steps.find((s) => s.id === screen.step);
    const n = step ? steps.indexOf(step) + 1 : undefined;
    if (screen.k === "plan-whole" || step) return (
      <>
        {bar()}
        <div className="pj-body mscroll ds wl" data-sheet="">
          {failed}
          {screen.k === "plan-change" && step ? <PlanChange key={step.id} step={step} n={n!} call={work.call} back={back} /> : <PlanAsk step={step} n={n} call={work.call} back={back} />}
        </div>
      </>
    );
  }

  const done = steps.filter((s) => s.status === "completed" || s.status === "skipped").length;
  const groups = planGroups(steps, filter, q, open);
  const onPlan = async (kind: string, step: Step) => {
    setSaid("");
    if (kind === "change") setScreen({ k: "plan-change", step: step.id });
    else if (kind === "ask") setScreen({ k: "plan-ask", step: step.id });
    else if (kind === "task") { if (await work.call("plan/task", { step: step.id })) setSaid(`"${step.title}" is on the work list now.`); }
    else void work.call(`plan/${kind}`, { step: step.id });
  };
  const sent = plan?.pending[plan.pending.length - 1];
  const at = steps.findIndex((s) => s.status === "in_progress");
  const mins = plan?.started ? Math.max(1, Math.round((Date.now() / 1000 - plan.started) / 60)) : 0;
  return (
    <>
      {bar()}
      {steps.length ? (
        <div className="pj-tools">
          <Find value={q} onChange={setQ} placeholder="Find a step" count={`${done}/${steps.length}`} />
          <Chips<PlanFilter> label="Which steps" value={filter} onPick={setFilter} chips={[
            { id: "open", label: "Open", n: steps.length - done }, { id: "done", label: "Done", n: done }, { id: "all", label: "All" }]} />
        </div>
      ) : null}
      <div className="pj-body mscroll ds wl">
        {failed}
        {!work.data && !work.error ? <p className="dg-empty pj-pad">Reading the plan…</p> : null}
        {work.data && !steps.length ? <p className="dg-empty pj-pad">This chat has no plan yet. An agent writes one with chat_plan as it works, or its task list shows here by itself.</p> : null}
        {steps.length ? <p className="pj-quiet pj-pad">{done} of {steps.length} done{at >= 0 ? ` · on step ${at + 1}` : ""}{mins ? ` · ${mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`} so far` : ""}</p> : null}
        {sent ? <p className="pl-sent pj-pad" role="status"><b>Sent {hm(sent.at)},</b> waiting for the agent to update its plan.</p> : null}
        {said ? <p className="pl-sent pj-pad" role="status">{said}</p> : null}
        {steps.length && !groups.length ? <p className="dg-empty pj-pad">{q ? "No step matches." : filter === "done" ? "Nothing done yet." : "Every step is done."}</p> : null}
        {groups.map((g) => (
          <section key={g.key} className="pj-group" aria-label={g.label}>
            <h4 className="pj-gh" data-g={g.key}>{g.label}<span>{g.count}</span></h4>
            <ol className="pl-steps pj-steps">
              {g.rows.map((r) => r.k === "fold" ? (
                <li key={`fold-${r.id}`} className="pj-fold">
                  <button type="button" onClick={() => setOpen((s) => new Set(s).add(r.id))}><ChevronRight size={12} aria-hidden />{r.label}</button>
                </li>
              ) : (
                <li key={r.step.id} className="pj-num">
                  <span className="pj-n" aria-hidden>{r.n}</span>
                  <ol className="pl-steps"><PlanStepRow step={r.step} n={r.n} onPlan={(k, st) => void onPlan(k, st as Step)}
                    waiting={(plan?.pending ?? []).filter((x) => x.step === r.step.id).map((x) => x.summary)} /></ol>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {steps.length ? (
        <div className="pj-foot">
          <small>You and the agent both edit this plan.</small>
          <button type="button" className="dg-btn wl-i" onClick={() => setScreen({ k: "plan-whole" })}><MessageSquare size={13} aria-hidden />Change the plan</button>
        </div>
      ) : null}
    </>
  );
}
