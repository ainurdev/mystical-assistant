/* One task over the whole screen, and the review of the words to start on it. It reads the whole task only when asked. */
import { View } from "react-native";
import {
  dueLine, implementSteps, implementWhy, issueLine, LIST_PRESS, requestLine, sayTasksProblem, wideLine, workEffects, workSteps, WRITTEN_BY_OTHERS,
  type BoardTask, type Draft, type Place, type TaskDetail, type TasksDesk, type TasksView, type WorkReview,
} from "../../../shared/rivendellTasks/index.ts";
import { Button, useLook } from "../sidebar";
import { Fact, Head, Note, Page, Quote, Steps, Told } from "./parts";

export interface TaskPageProps { desk: TasksDesk; v: TasksView; place: Place; draft?: Draft; onDrafted?: () => void; onChat?: (chatId: string, nodeId: string) => void }

export function TaskPage({ desk, v, place, draft, onDrafted, onChat }: TaskPageProps) {
  const { c } = useLook(), open = v.open;
  if (v.review) return <Reviewed desk={desk} v={v} r={v.review} draft={draft} onDrafted={onDrafted} />;
  if (!open) return null;
  const { task: t, detail } = open, from = v.listed?.connections.find((x) => x.id === t.connectionId), request = requestLine(t), ran = t.request?.chatId;
  return (
    <Page title={t.name} sub={[t.key, t.board].filter(Boolean).join(", ")} back="Back to the tasks" onBack={desk.closeTask}>
      {v.problem && <Note say tone="bad">{sayTasksProblem(v.problem, place.desktop)}</Note>}
      {t.stale && <Note tone="care">Its Rivendell connection didn't answer. This is what was last known.</Note>}
      {request && <View style={{ gap: 9, alignItems: "flex-start" }}><Note tone={t.request?.asks || t.request?.status === "failed" ? "care" : "quiet"}>{`${request}.`}</Note>{ran && onChat && <Button label="Open its chat" onPress={() => onChat(ran, place.nodeId)} />}</View>}
      <Fact name="Board" value={t.column ? `${t.board || "Not named"}, in ${t.column}` : t.board || "Not named"} />
      <Fact name="Rivendell connection" value={from?.name ?? "Not named"} />
      <Fact name="Assigned to" value={t.people.join(", ") || "Nobody"} />
      {(t.due || t.priority) && <Fact name="Due and priority" value={[dueLine(t.due, new Date()) ?? (t.due ? t.due : "No date"), t.priority ? `${t.priority} priority` : ""].filter(Boolean).join(", ")} />}
      {t.url && <Fact name="In Rivendell" value={t.url} mono copy />}
      <View style={{ height: 1, backgroundColor: c.line }} />
      {detail ? <Whole d={detail} /> : (
        <Told says={[issueLine(place, false)]} label="Read the whole task" busy={v.busy === "detail" ? "Reading…" : undefined} disabled={v.busy !== null} onPress={() => void desk.readDetail()} />
      )}
      <View style={{ height: 1, backgroundColor: c.line }} />
      {draft ? <>
        <Head>Work on it</Head>
        <Note>{`It puts words for the agent in the message box of “${place.chat}”. You read them first.`}</Note>
        <Told says={[wideLine(place, "work"), ...(detail ? [issueLine(place, true)] : [])]} label={LIST_PRESS.work} busy={v.busy === "review" ? "Reading…" : undefined} primary disabled={v.busy !== null || t.stale} onPress={() => void desk.review()} /></>
        : <><Head>Work on it, at the desktop</Head><Steps of={workSteps(place, t, v.listed)} /></>}
      <Head>Implement, at the desktop</Head>
      <Note>{implementWhy(place.desktop)}</Note>
      <Steps of={implementSteps(place, t, v.listed)} />
    </Page>
  );
}

function Whole({ d }: { d: TaskDetail }) {
  const s = d.spec, about = [d.list && `List: ${d.list}`, d.by && `Made by ${d.by}`, d.estimate && `Estimate: ${d.estimate} minutes`, d.tags.length && `Tags: ${d.tags.join(", ")}`].filter(Boolean).join(". ");
  return (
    <>
      <Head>Description</Head>
      {d.description ? <Quote>{d.description}</Quote> : <Note>It has none.</Note>}
      {d.cut && <Note tone="care">This is only the first part. Read the rest at the desktop.</Note>}
      {!!about && <Note>{`${about}.`}</Note>}
      {s && (
        <>
          <Head>{`Spec, ${s.ref}`}</Head>
          {s.elsewhere ? <Note>This GitHub issue is in another repository, so its words aren't shown here.</Note> : <>
            {(s.title || s.state) && <Note>{[s.title, s.state?.toLowerCase()].filter(Boolean).join(", ")}</Note>}
            {s.opening ? <Quote>{s.opening}</Quote> : <Note>The desktop couldn't read the issue.</Note>}</>}
          <Fact name="Address" value={s.url} mono copy />
        </>
      )}
    </>
  );
}

function Reviewed({ desk, v, r, draft, onDrafted }: { desk: TasksDesk; v: TasksView; r: WorkReview; draft?: Draft; onDrafted?: () => void }) {
  const t: BoardTask = r.task, busy = v.busy !== null, underWay = t.request?.status === "queued" || t.request?.status === "running";
  const go = async () => { if (!draft) return; const got = await desk.confirm(r, draft); if (got.ok) onDrafted?.(); };
  return (
    <Page title="Put this in the message box?" sub={r.place.desktop} back="Back to the task" onBack={desk.closeReview}>
      {v.problem && <Note say tone="bad">{sayTasksProblem(v.problem, r.place.desktop)}</Note>}
      <Fact name="Task" value={[t.key, t.name].filter(Boolean).join(", ")} />
      <Fact name="Board" value={t.column ? `${t.board || "Not named"}, in ${t.column}` : t.board || "Not named"} />
      <Fact name="Rivendell project and connection" value={`${r.projects.join(", ")}, by the connection ${r.connection}`} />
      <Fact name="Chat" value={r.place.chat} />
      <Fact name="Project, repository and folder" value={`${r.place.project}\n${r.repos.join(", ")} on GitHub\n${r.place.chatFolder}${r.place.chatBranch ? `\non ${r.place.chatBranch}` : ""}`} mono />
      <Fact name="Agent and mode" value={`${r.agent || "Not known"}, ${r.mode ?? "mode not known"}`} />
      {r.free !== "no" && <Note tone="care">{r.free === "yes" ? "In this mode the agent runs commands without asking. You can change it by the message box first." : "It isn't known whether the agent asks before it runs commands. Look at the mode by the message box first."}</Note>}
      {underWay && <Note tone="care">An agent is already set to this task. Two at once can get in each other's way.</Note>}
      {workEffects(r).map((s) => <Note key={s}>{s}</Note>)}
      {!r.detail && <Note>You didn't read the whole task, so its description isn't in the words.</Note>}
      <Head>The exact words</Head>
      <Quote>{r.text.trimEnd()}</Quote>
      <Note tone="care">{WRITTEN_BY_OTHERS}</Note>
      <Told says={[wideLine(r.place, "put"), ...(r.detail ? [issueLine(r.place, true)] : [])]} label={LIST_PRESS.put} busy={v.busy === "draft" ? "Reading…" : undefined} primary disabled={busy || !draft} onPress={() => void go()} />
      <Button label="Not now" onPress={desk.closeReview} />
    </Page>
  );
}
