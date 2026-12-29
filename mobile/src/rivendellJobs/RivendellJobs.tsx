/* A desktop's Rivendell jobs: what needs you, what runs, what waits its turn and how the rest ended.

   Only that one desktop's, always: another desktop is another panel. The panel reads and leads to a
   job's chat. Questions and approvals are answered on the chat's own cards, and whether a teammate's
   job may run is decided on the desktop (JobPage.tsx). */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ageWords, connectionName, connectionNote, gaps, kindName, laneOf, LANE_NAMES, LANES, sameJob, sayProblem, stateWords, titleOf,
  type Board, type Job, type RivendellJobsClient,
} from "../../../shared/rivendellJobs/index.ts";
import { Button, Group, Label, type Machine } from "../sidebar";
import { JobPage } from "./JobPage";
import { Note, Row } from "./parts";
import { useBoard } from "./useBoard";

export interface RivendellJobsProps {
  /** One for each desktop, kept while it is paired. */
  client: RivendellJobsClient;
  machine: Machine;
  /** Opens a chat of this same desktop, whose id comes along. Without it nothing offers to. */
  onOpenChat?: (chatId: string, nodeId: string) => void;
}

export function RivendellJobs(p: RivendellJobsProps) {
  // A client of another desktop is never drawn under this one's name, and nothing is carried over.
  return p.client.nodeId === p.machine.id ? <Panel key={p.machine.id} {...p} /> : <Note say tone="bad">These jobs are another desktop's.</Note>;
}

const SHOWN = 20;

function Panel({ client, machine, onOpenChat }: RivendellJobsProps) {
  const inset = useSafeAreaInsets(), desktop = machine.name, got = useBoard(client), { board: b, problem } = got;
  const [opened, setOpened] = useState<Job | null>(null), [ended, setEnded] = useState(SHOWN);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 12, paddingBottom: inset.bottom + 24, gap: 10 }}>
        {problem && (
          <View style={{ gap: 8, alignItems: "flex-start" }}>
            <Note say tone="bad">{`${sayProblem(problem, desktop)}${b && got.at ? ` What you see is from ${ageWords(got.at, Date.now() / 1000)}.` : ""}`}</Note>
            {!["access", "refused", "not_paired"].includes(problem.kind) && <Button label={got.loading ? "Looking…" : "Look again"} disabled={got.loading} onPress={got.reload} />}
          </View>
        )}
        {!b && !problem && <Note>{`Asking ${desktop}…`}</Note>}
        {b && <List board={b} desktop={desktop} ended={ended} onMore={() => setEnded((n) => n + SHOWN)} onOpen={setOpened} />}
      </ScrollView>
      {opened && <JobPage client={client} desktop={desktop} board={b} job={b && sameJob(b, opened)} trouble={problem} onClose={() => setOpened(null)} onOpenChat={onOpenChat} onLost={got.lose} />}
    </View>
  );
}

function List({ board: b, desktop, ended, onMore, onOpen }: { board: Board; desktop: string; ended: number; onMore: () => void; onOpen: (j: Job) => void }) {
  const now = Date.now() / 1000;
  return (
    <>
      {gaps(b, desktop).map((x) => <Note key={x} tone="care">{x}</Note>)}
      {LANES.map((lane) => {
        const all = b.jobs.filter((j) => laneOf(j) === lane), of = lane === "ended" ? all.slice(0, ended) : all;
        return of.length > 0 && (
          <View key={lane}>
            <Label>{`${LANE_NAMES[lane]} · ${all.length}`}</Label>
            <Group>
              {of.map((j, i) => {
                const s = stateWords(j);
                return <Row key={j.id} first={!i} title={titleOf(j)} state={s.text} tone={s.tone} sub={[kindName(j.kind, j.step), connectionName(b, j), j.where, ageWords(j.at, now)].filter(Boolean).join(" · ")} onPress={() => onOpen(j)} />;
              })}
            </Group>
            {of.length < all.length && <View style={{ paddingTop: 10, alignItems: "flex-start" }}><Button label={`Show more (${all.length - of.length})`} onPress={onMore} /></View>}
          </View>
        );
      })}
      {!b.jobs.length && <Note>{b.queue === "read" ? `${desktop} has no Rivendell jobs to show right now.` : `No Rivendell job has a chat on ${desktop}.`}</Note>}
      <Note>{connectionNote(desktop)}</Note>
      <Note>{`Jobs run on ${desktop}, not on this phone. A job that has just been accepted can be missing for a moment.`}</Note>
    </>
  );
}
