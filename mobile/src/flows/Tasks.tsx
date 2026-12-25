/* The project's work list, and one task. The list belongs to the project, so every chat of it shows
   the same one, and an edit made here can start a task that waited: the review says so. */
import { useState } from "react";
import { View } from "react-native";
import { flowName, GROUPS, TASK_KINDS, taskWords, waitsFor, type Board, type Desk, type Task, type TaskKind, type WorkList } from "../../../shared/flows/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook, type Machine } from "../sidebar";
import type { Step } from "./Pages";
import { Buttons, Cares, Danger, Fact, Field, machineWords, Note, Page, Row, Segments } from "./parts";

export const newKey = (l: WorkList): string => `task-new ${l.root}`;
export const editKey = (l: WorkList, id: string): string => `task ${l.root} ${id}`;
const refineKey = (l: WorkList, id: string): string => `refine ${l.root} ${id}`;

export function TaskList({ board: b, list: l, desk, onStep }: { board: Board; list: WorkList; desk: Desk; onStep: (s: Step) => void }) {
  return (
    <>
      <Note>{`The work list of ${l.project} on ${b.desktop}. Nothing on it starts until somebody presses Start.`}</Note>
      <Buttons><Button grow label={desk.draft(b.nodeId, newKey(l)) ? "Go on with your new task" : "Add a task"} onPress={() => onStep({ at: "form", id: "" })} /></Buttons>
      {GROUPS.map(([g, label]) => {
        const of = l.items.filter((t) => t.group === g);
        return of.length > 0 && <View key={g}><Label>{label}</Label><Group>{of.map((t, i) => <Row key={t.id} first={!i} title={t.title} tone={g === "needs" ? "care" : g === "building" ? "ok" : undefined}
          sub={`${taskWords(t, l.items)}${desk.draft(b.nodeId, editKey(l, t.id)) ? ". You have unsaved changes" : ""}`} onPress={() => onStep({ at: "task", id: t.id })} />)}</Group></View>;
      })}
      {!l.items.length && <Note>Nothing is on it yet.</Note>}
    </>
  );
}

const KIND: Record<TaskKind, string> = { build: "Grills the plan with you, then builds it in parts.", fix: "Finds the cause, fixes it and reviews the fix.", design: "Draws it for your approval before anything is built." };
interface At { board: Board; list: WorkList; desk: Desk; machine: Machine; first: boolean; onBack: () => void; onStep: (s: Step) => void; onOpenChat?: (id: string) => void }

export function TaskPage({ board: b, list: l, desk, machine, first, task: t, onBack, onStep, onOpenChat }: At & { task: Task }) {
  const { c } = useLook(), [kind, setKind] = useState<TaskKind>(t.kind ?? "build"), key = refineKey(l, t.id), said = desk.draft(b.nodeId, key)?.text ?? "";
  const ask = (x: Extract<Step, { at: "review" }>["ask"], draft?: string) => onStep({ at: "review", ask: x, draft });
  const act = desk.act(b.nodeId, `task:${l.root}:${t.id}`), live = t.group === "building", fresh = t.state === "todo" && !t.session_id, by = waitsFor(t, l.items);
  const order = l.items.filter((x) => x.group === "next").map((x) => x.id), at = order.indexOf(t.id);
  const move = (by: number) => { const o = order.filter((x) => x !== t.id); o.splice(at + by, 0, t.id); ask({ do: "task-move", seen: t, order: o }); };
  const s = b.settings.ok ? b.settings.value : null, off = !s ? "Its flows can't be read now." : !s.on ? `Flows are switched off on ${b.desktop}, so a task can't run its steps.` : !s.flows.find((f) => f.id === kind)?.on ? `${flowName(kind)} is switched off on ${b.desktop}.` : null;
  const foot = act ? <Button grow label={act.phase === "sending" ? "Waiting for its answer" : "See what became of it"} onPress={() => onStep({ at: "ended", target: act.plan.target })} />
    : t.session_id && onOpenChat ? <Button grow primary label="Open its chat" onPress={() => onOpenChat(t.session_id!)} />
      : fresh && !t.armed ? <Button grow primary label={by.length ? `Start as ${flowName(kind)} when it can` : `Start as ${flowName(kind)}`} disabled={!!off} onPress={() => ask({ do: "task-start", seen: t, kind })} /> : undefined;
  return (
    <Page step={`task ${t.id}`} title={t.title} where={`${machineWords(machine)}, ${l.project}, ${t.id}`} first={first} onBack={onBack} foot={foot}>
      <Fact label="Now" value={taskWords(t, l.items)} tone={t.group === "needs" ? "care" : undefined} />
      <Fact label="What to do" value={t.detail} />
      {!!t.source && <Fact label="From" value={[t.source.kind, t.source.ref, t.source.url].filter(Boolean).join(" ")} />}
      {!!t.branch && <Fact mono label="Branch" value={t.branch} />}
      {t.depends_on.length > 0 && <Fact label="Waits for" value={t.depends_on.map((d) => { const x = l.items.find((y) => y.id === d); return x ? `${x.title}, ${x.state === "done" ? "done" : x.state === "dropped" ? "dropped" : "not done"}` : `${d}, gone`; }).join("\n")} />}
      {!!t.parts?.length && <View><Label>Its parts</Label><Group>{t.parts.map((p, i) => <Row key={p.n} first={!i} title={`#${p.n} ${p.title}`} sub={{ done: "Done", running: "At work", queued: "Waits its turn" }[p.status as "done"] ?? "Needs a look, in its chat"} tone={p.status === "done" ? "ok" : undefined} onPress={p.session_id && onOpenChat ? () => onOpenChat(p.session_id) : undefined} />)}</Group></View>}
      {fresh && !t.armed && !act && <View style={{ gap: 8 }}><Segments label="Start it as" on={kind} of={TASK_KINDS.map((k) => [k, flowName(k)] as const)} onPick={setKind} /><Note>{off ?? KIND[kind]}</Note></View>}
      {t.state === "todo" && (
        <View style={{ gap: 8 }}>
          <Label>Clear it up first</Label>
          {t.refine?.messages.map((m, i) => (
            <View key={i} style={{ gap: 6, padding: 12, borderWidth: 1, borderColor: c.line, borderRadius: 8 }}>
              <Txt size={13} w="600" color={m.role === "error" ? c.err : c.txd}>{m.role === "user" ? "You" : m.role === "agent" ? "The agent" : "It didn't answer"}</Txt>
              <Txt lead={1.45}>{m.text}</Txt>
              {m.options?.map((o) => <Button key={o} label={o} disabled={!!act || t.refining} onPress={() => desk.putDraft(b.nodeId, key, { text: o })} />)}
              {m.proposal && <><Fact label="It suggests" value={[m.proposal.title, m.proposal.detail].filter(Boolean).join("\n\n")} />{m.used ? <Note>Used.</Note> : <Button label="Use this" disabled={!!act} onPress={() => ask({ do: "refine-use", seen: t, at: i })} />}</>}
            </View>
          ))}
          {t.refining ? <Note say>It is answering.</Note> : <>
            <Field tall label="Ask or change something" value={said} maxLength={4000} onChange={(text) => desk.putDraft(b.nodeId, key, { text })} />
            <Buttons><Button grow label="Send" disabled={!said.trim() || !!act} onPress={() => ask({ do: "refine", seen: t, text: said }, key)} /></Buttons>
          </>}
        </View>
      )}
      {!live && !act && (
        <View>
          <Label>More</Label>
          <Buttons>
            <Button grow label="Edit" onPress={() => onStep({ at: "form", id: t.id })} />
            {at > 0 && <Button grow label="Move up" onPress={() => move(-1)} />}
            {at >= 0 && at < order.length - 1 && <Button grow label="Move down" onPress={() => move(1)} />}
            {t.state !== "done" && <Button grow label="Mark as done" onPress={() => ask({ do: "task-state", seen: t, state: "done" })} />}
            {t.state === "todo" || t.state === "blocked" ? <Button grow label="Drop" onPress={() => ask({ do: "task-state", seen: t, state: "dropped" })} /> : null}
            {t.state !== "todo" && !t.session_id && <Button grow label="Put it back" onPress={() => ask({ do: "task-state", seen: t, state: "todo" })} />}
            <Danger label="Remove" onPress={() => ask({ do: "task-remove", seen: t })} />
          </Buttons>
        </View>
      )}
      {live && <Note>Its chat moves this task on. Stop or steer it there.</Note>}
    </Page>
  );
}

const FIELDS = (t: Task): string => JSON.stringify([t.title, t.detail, t.depends_on]);
export function TaskForm({ board: b, list: l, desk, machine, first, task: t, onBack, onStep }: At & { task: Task | null }) {
  const key = t ? editKey(l, t.id) : newKey(l), d = desk.draft(b.nodeId, key) ?? (t ? { title: t.title, detail: t.detail, deps: t.depends_on.join(" "), was: FIELDS(t) } : { title: "", detail: "" }) as Record<string, string>;
  const put = (x: Record<string, string>) => desk.putDraft(b.nodeId, key, { ...d, ...x }), deps = (d.deps ?? "").split(" ").filter(Boolean), moved = !!t && d.was !== FIELDS(t);
  const others = l.items.filter((x) => x.id !== t?.id && (deps.includes(x.id) || !["done", "dropped"].includes(x.state)));
  const go = () => onStep({ at: "review", draft: key, ask: t ? { do: "task-edit", seen: t, title: d.title!, detail: d.detail!, depends_on: deps } : { do: "task-add", title: d.title!, detail: d.detail! } });
  return (
    <Page step={`form ${t?.id ?? "new"}`} title={t ? "Edit this task" : "Add a task"} where={`${machineWords(machine)}, ${l.project}${t ? `, ${t.id}` : ""}`} first={first} onBack={onBack}
      foot={<Button grow primary label={t ? "Save" : "Add it"} disabled={!d.title?.trim() || moved} onPress={go} />}>
      {moved && <View style={{ gap: 8 }}>
        <Cares of={[`It was changed on ${b.desktop} since you began. It reads now: “${t.title}”${t.detail ? `. ${t.detail}` : ""}`]} />
        <Buttons><Button grow label="Go on with mine" onPress={() => put({ was: FIELDS(t) })} /><Button grow label="Drop mine" onPress={() => { desk.putDraft(b.nodeId, key, null); onBack(); }} /></Buttons>
      </View>}
      <Field label="Title" value={d.title ?? ""} maxLength={200} onChange={(title) => put({ title })} />
      <Field tall label="What to do" value={d.detail ?? ""} maxLength={8000} onChange={(detail) => put({ detail })} />
      {t && others.length > 0 && <View><Label>Waits for</Label><Group>{others.map((x, i) => <PickRow key={x.id} first={!i} kind="switch" label={x.title} sub={`${x.id}, ${taskWords(x, l.items)}`} on={deps.includes(x.id)} onPress={() => put({ deps: (deps.includes(x.id) ? deps.filter((y) => y !== x.id) : [...deps, x.id]).join(" ") })} />)}</Group></View>}
      <Note>What you type stays on this phone, in memory, until you save it.</Note>
    </Page>
  );
}
