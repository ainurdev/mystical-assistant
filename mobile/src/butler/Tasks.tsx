/* The task board and one task. */
import { Fragment, useRef, type ReactNode } from "react";
import { Linking, View } from "react-native";
import { answerThere, briefOf, cardLine, checksWord, COPY_HERE, finished, furtherWord, grouped, GROUPS, labelOf, lineOf, LOOK_WORD, lookOf, mayTask, NO_CHAT_HERE, overlapsOf, placeOf, planWord, tellWord, UNSUPPORTED, waitOf, type Step, type Task } from "../../../shared/butler/index.ts";
import { readTaskDesigns } from "../../../shared/designBoards/index.ts";
import { TaskDesigns } from "../designBoards";
import { Button, Group, Icon, Label, Txt, useLook } from "../sidebar";
import { Box, Buttons, Hint, LookDot, Prose, Row, Sure, useDead, usePanel, modeWord, when } from "./bits";

/** `children` go between what needs you and the rest, which can be long: every finished task is in it. */
export function TaskList({ onTask, children }: { onTask: (id: string) => void; children?: ReactNode }) {
  const { now } = usePanel(), board = now.board;
  if (!board) return null;
  const by = grouped(board.tasks);
  const drawn = GROUPS.map((g) => by[g.id].length > 0 && (
    <View key={g.id}>
      <Label>{`${g.word}, ${by[g.id].length}`}</Label>
      <Group label={g.word}>
        {by[g.id].map((t, i) => {
          const look = lookOf(t), line = t.cards[0] ? cardLine(t.cards[0]) : lineOf(t);
          return <Row key={t.id} first={!i} mark={<LookDot look={look} />} title={`#${t.seq} ${t.title}`} sub={[LOOK_WORD[look], line].filter(Boolean).join(". ")} count={planWord(t.plan).replace(/ steps$/, "")} onPress={() => onTask(t.id)} />;
        })}
      </Group>
    </View>
  ));
  return (
    <>
      {!board.tasks.length && <Hint>{board.note || UNSUPPORTED.add}</Hint>}
      {drawn.slice(0, 1)}
      {children}
      {drawn.slice(1)}
      {board.archived > 0 && <Hint>{`${board.archived} finished tasks are put away. Find them on the desktop.`}</Hint>}
    </>
  );
}

export function TaskView({ id }: { id: string }) {
  const { c } = useLook(), { desk, now, name, openChat, chatOf, chatName, drawSent } = usePanel(), dead = useDead();
  const t = now.board?.tasks.find((x) => x.id === id);
  if (!t) return <Hint>This task isn't on the board any more.</Hint>;
  const chat = chatOf(t.session ?? ""), asked = briefOf(t);
  const look = lookOf(t), wait = waitOf(t), after = t.after ? now.board?.tasks.find((x) => x.id === t.after) : undefined, clash = overlapsOf(now.overlap.value, t.id);
  const facts: [string, string][] = [
    ["Project", t.project_name || t.project], ["Runs on", placeOf(now, t.node_name, name).replace(/^the /, "The ")], ["Branch", t.branch], ["Waits for", after ? `#${after.seq} ${after.title}` : ""], ["Changed", t.updated ? when(t.updated) : ""],
  ];
  return (
    <View style={{ gap: 12, paddingTop: 12 }}>
      <View accessible style={{ gap: 5 }}>
        <Txt size={18} w="700" color={c.txb} lead={1.3}>{`#${t.seq} ${t.title}`}</Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><LookDot look={look} /><Txt size={13.5} color={c.txm} style={{ flex: 1 }}>{[LOOK_WORD[look], labelOf(t)].filter(Boolean).join(", ")}</Txt></View>
      </View>
      {t.cards.map((k) => (
        <Box key={`${k.job_id}/${k.request_id}`} hot>
          <Txt lead={1.4} color={c.txb}>{cardLine(k)}</Txt>
          {now.access.answer && now.elsewhere ? <Hint icon="monitor">{answerThere(t.seq, name)}</Hint> : now.access.answer ? <Buttons><Button label="Read and answer" primary grow disabled={dead} onPress={() => void desk.openCard(t, k)} /></Buttons> : <Hint icon="monitor">{UNSUPPORTED.answerTask}</Hint>}
        </Box>
      ))}
      {wait && (
        <View>
          <Label>Waiting for</Label>
          {wait.checks.map((k, i) => <Txt key={i} selectable mono size={13} lead={1.5} color={c.txh}>{k}</Txt>)}
          {!!wait.then && <Txt selectable lead={1.45} style={{ paddingTop: 6 }}>{`Then: ${wait.then}`}</Txt>}
        </View>
      )}
      {!!t.session && openChat && !chat && <Hint icon="monitor">{NO_CHAT_HERE}</Hint>}
      {!!t.session && openChat && !!chat && <Buttons><Button label={chat === "copy" ? "Read the copy of its chat" : "Open its chat"} grow onPress={() => openChat({ id: t.session!, title: chatName(t), seq: t.seq, project: t.project })} /></Buttons>}
      {!!t.session && openChat && chat === "copy" && <Hint>{COPY_HERE}</Hint>}
      {!!t.session && !openChat && <Hint icon="lock">{`This phone's access on ${name} doesn't include reading its chat.`}</Hint>}
      {asked && (
        <View>
          <Label>What was asked</Label>
          {drawSent ? <Fragment key={t.id}>{drawSent(asked)}</Fragment> : <Txt selectable lead={1.45}>{asked.text}</Txt>}
          {!drawSent && asked.cut && <Hint>{UNSUPPORTED.wholeBrief}</Hint>}
        </View>
      )}
      {!!(t.note || t.line) && <View><Label>Last word</Label><Prose text={[t.note, t.line].filter(Boolean).join("\n\n")} /></View>}
      {t.plan && t.plan.steps.length > 0 && (
        <View>
          <Label>{`Plan, ${planWord(t.plan)}`}</Label>
          <Group>
            {t.plan.steps.map((s, i) => <PlanStep key={s.id || i} s={s} first={!i} />)}
          </Group>
        </View>
      )}
      {t.pr && (
        <Box>
          <Txt w="600" color={c.txh}>{`Pull request #${t.pr.number}, ${t.pr.draft ? "draft" : t.pr.state}`}</Txt>
          {!!checksWord(t.pr.checks) && <Txt size={13} color={t.pr.checks.failed ? c.err : c.txm}>{`Checks: ${checksWord(t.pr.checks)}`}</Txt>}
          {/^https:\/\//.test(t.pr.url) && <Buttons><Button label="Open in the browser" grow onPress={() => void Linking.openURL(t.pr!.url).catch(() => {})} /></Buttons>}
        </Box>
      )}
      {clash.map((o) => <Hint key={o.other.id} icon="git-branch">{`Changes ${o.count} ${o.count === 1 ? "file" : "files"} that #${o.other.seq} ${o.other.title} also changes: ${o.files.slice(0, 5).join(", ")}${o.count > 5 ? " and more" : ""}`}</Hint>)}
      <View>
        <Label>Details</Label>
        <Group>{facts.filter(([, v]) => v).map(([k, v], i) => <View key={k} accessible style={{ gap: 2, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}><Txt size={13} color={c.txd}>{k}</Txt><Txt color={c.txh}>{v}</Txt></View>)}</Group>
      </View>
      {!!t.designs?.length && (openChat && chat && readTaskDesigns(t.designs).length
        // Feedback goes to the chat that made the design, never to the Butler.
        ? <View><Label>Designs</Label><TaskDesigns designs={t.designs} chatTitle={(chat) => (chat === t.session ? chatName(t) : null)} /></View>
        : <Hint icon="monitor">{UNSUPPORTED.designs}</Hint>)}
      {now.access.act && <Actions key={JSON.stringify([t.id, t.attempt, t.session, t.state, t.live])} t={t} />}
    </View>
  );
}

const STEP_WORD: Record<string, string> = { completed: "Done", in_progress: "Now", skipped: "Skipped" };
const stepWord = (status: string) => STEP_WORD[status] ?? "To do";

/** One step as the agent keeps it: what it found, and what the step is made of. */
function PlanStep({ s, first }: { s: Step; first: boolean }) {
  const { c } = useLook(), done = s.status === "completed", on = s.status === "in_progress";
  const said = [`${stepWord(s.status)}: ${s.title}`, s.note, ...s.substeps.map((x) => `${stepWord(x.status)}: ${x.title}`)].filter(Boolean).join(". ");
  return (
    <View accessible accessibilityLabel={said} style={{ flexDirection: "row", gap: 11, minHeight: 44, paddingHorizontal: 12, paddingVertical: 11, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ width: 16, height: 20, alignItems: "center", justifyContent: "center" }}>{done ? <Icon name="check" size={16} color={c.ok} /> : <LookDot look={on ? "working" : "queued"} />}</View>
      <View style={{ flex: 1, gap: 4 }}>
        <Txt color={on ? c.txb : done ? c.txm : c.tx}>{s.title}</Txt>
        {!!s.note && <Txt size={13} lead={1.4} color={c.txm}>{s.note}</Txt>}
        {s.substeps.map((x, i) => (
          <View key={i} style={{ flexDirection: "row", gap: 8 }}>
            <Txt size={13} color={x.status === "in_progress" ? c.txb : c.txm} style={{ flex: 1 }}>{x.title}</Txt>
            <Txt size={12.5} color={c.txd}>{stepWord(x.status)}</Txt>
          </View>
        ))}
      </View>
      <Txt size={12.5} color={c.txd}>{stepWord(s.status)}</Txt>
    </View>
  );
}

/** Its key has the attempt: a question that is open goes with the attempt it was about, however alike the next one looks. */
function Actions({ t }: { t: Task }) {
  const { desk, now, name } = usePanel(), asked = useRef(t);
  /** The second tap is about what the first one was. */
  const sure = { onAsk: () => { asked.current = t; } }, set = (to: "done" | "cancelled" | "queued") => void desk.setTask(asked.current, to);
  const where = placeOf(now, t.node_name, name), again = (t.state === "failed" || t.state === "cancelled"), may = (to: "done" | "cancelled" | "queued") => mayTask(now.access, t, to);
  if (!may(again ? "queued" : "cancelled")) return finished(t) && !again ? null : <Hint icon="lock">{furtherWord(where, name)}</Hint>;
  return (
    <View style={{ gap: 8 }}>
      {!t.attempt ? (!finished(t) || again) && <Hint icon="monitor">{UNSUPPORTED.attempt}</Hint> : <Buttons>
        {!finished(t) && <Sure {...sure} label="Mark done" ask={`Mark #${t.seq} done? Tasks that wait for it can start. Its chat isn't stopped.`} yes="Mark it done" onYes={() => set("done")} />}
        {!finished(t) && <Sure {...sure} label="Cancel task" ask={`Cancel #${t.seq}? Its running turn stops, and tasks that wait for it don't start.`} yes="Cancel the task" onYes={() => set("cancelled")} />}
        {again && <Sure {...sure} label="Run it again" ask={[`Run #${t.seq} again from the start? It gets a new chat, in ${t.project_name || t.project} on ${where}.`, modeWord(now.mode, where)].filter(Boolean).join(" ")} yes="Run it again" onYes={() => set("queued")} />}
      </Buttons>}
      {!finished(t) && <Hint>{tellWord(t)}</Hint>}
    </View>
  );
}
