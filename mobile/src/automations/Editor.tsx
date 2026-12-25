/* Writing an automation: a sentence to begin with, then every field. Each change is kept on the
   desk as it is typed, so Back, another tab or a lost connection costs nothing. Only the review
   that follows can send it. */
import { useEffect, useState } from "react";
import { View } from "react-native";
import { ASKS_NOTHING, blank, bound, DAYS, faults, fromAuto, fromParsed, KINDS, MODES, momentWords, parseWords, sayProblem, whenFault, zoneName, type Ask, type Auto, type AutomationsClient, type Board, type Desk, type Draft, type DraftEntry, type Kind } from "../../../shared/automations/index.ts";
import { Button, Group, PickRow, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { Buttons, Cares, Choice, Field, machineWords, Note, Page } from "./parts";

const UNITS = [["1", "minutes"], ["60", "hours"], ["1440", "days"]] as const;

export function Editor({ client, desk, machine, id, row, board: b, project, first, onBack, onAsk }: {
  client: AutomationsClient; desk: Desk; machine: Machine; id: string; row: Auto | null; board: Board; project: Project; first: boolean; onBack: () => void; onAsk: (a: Ask) => void;
}) {
  const desktop = machine.name, l = b.listing, nodeId = machine.id;
  // As it was when this page opened: a later read of the list must not move what an edit is held to.
  const [start] = useState<DraftEntry>(() => ({ draft: row ? fromAuto(row) : blank(l.projects.includes(project.id) ? project.id : ""), base: row, text: "", notes: [] }));
  const e = desk.draft(nodeId, id) ?? start, d = e.draft, isNew = id === "new";
  const [on, setOn] = useState(true), [tried, setTried] = useState(false), [wanted, setWanted] = useState(""), [reading, setReading] = useState(false), [said, setSaid] = useState<string | null>(null);
  const put = (n: DraftEntry) => (n.base && JSON.stringify(n.draft) === JSON.stringify(fromAuto(n.base)) ? desk.dropDraft(nodeId, id) : desk.putDraft(nodeId, id, n));
  const set = (part: Partial<Draft>) => put({ ...e, draft: { ...d, ...part } });
  const wrong = faults(d, l), bad = (f: string) => (tried ? wrong.find((x) => x.field === f)?.message ?? null : null);
  const go = (ask: Ask) => { setTried(true); if (!wrong.length) onAsk(ask); };

  const parse = () => {
    const text = e.text;
    setReading(true); setSaid(null);
    void client.parse(text, d.project || project.id).then((r) => {
      setReading(false);
      if (!r.ok) return setSaid(sayProblem(r.problem, desktop));
      const now = desk.draft(nodeId, id);
      // Typed on, or dropped, meanwhile: the answer is about something else.
      if (now?.text === text && JSON.stringify(now.draft) === JSON.stringify(d)) desk.putDraft(nodeId, id, { ...now, draft: fromParsed(r.value, d.project), notes: [...r.value.unparsed, ...(r.value.draft.mode === ASKS_NOTHING ? [`${desktop} read "Do anything" in your sentence. That isn't filled in: pick it yourself under "It may" if you mean it.`] : [])] });
      else setSaid("You changed the form meanwhile, so it was left as it is.");
    });
  };

  const f = b.follows[id], held = !!f && (!f.ok || bound(f.place));
  const title = isNew ? "New automation" : `Edit ${e.base?.name ?? "automation"}`, projects = l.projects.map((p) => ({ key: p, label: b.names[p] ?? p, ...(b.names[p] ? { sub: p } : {}) }));
  return (
    <Page step={`form ${id}`} title={title} where={machineWords(machine)} first={first} onBack={onBack} foot={
      <>
        {tried && wrong.length > 0 && <Note say tone="bad">{wrong[0]!.message}</Note>}
        <Buttons>
          <Button grow label="Look at a single run" onPress={() => go({ do: "try", draft: d })} />
          <Button grow primary label="Review" onPress={() => go(e.base ? { do: "save", base: e.base, draft: d } : { do: "create", draft: d, on })} />
        </Buttons>
      </>
    }>
      {!isNew && !row && <Cares of={[`It was removed on ${desktop}. Your text is still here, but it can't be saved to it.`]} />}
      {isNew && (
        <View style={{ gap: 8 }}>
          <Field tall label="Say it in a sentence" hint="Every weekday at 9, look at yesterday's commits. Don't change anything." value={e.text} onChange={(text) => put({ ...e, text })} />
          <Note>{`${parseWords(desktop)} What it finds replaces the form below.`}</Note>
          <Button label={reading ? `Asking ${desktop}…` : "Fill in the form"} disabled={reading || !e.text.trim()} onPress={parse} />
          {said && <Note say tone="bad">{said}</Note>}
          <Cares of={e.notes} />
        </View>
      )}
      <Field label="Name" value={d.name} onChange={(name) => set({ name })} wrong={bad("name")} />
      <Choice label="Project" on={d.project} of={projects} onPick={(p) => set({ project: p })} wrong={bad("project")} />
      <Choice label="When" on={d.kind} of={(Object.keys(KINDS) as Kind[]).filter((k) => l.kinds.includes(k)).map((k) => ({ key: k, label: KINDS[k] }))} onPick={(kind) => set({ kind })} />
      <When d={d} set={set} wrong={bad("when")} />
      <NextTimes client={client} board={b} desktop={desktop} d={d} />
      {d.kind === "timer" && (
        <View style={{ gap: 12 }}>
          <Choice label="Look first whether it should run" on={d.check} of={[{ key: "none", label: "No, run every time" }, { key: "command", label: "Run a command", sub: "It runs when the command says yes" }, { key: "script", label: "Run a script", sub: "A file in the project" }]} onPick={(check) => set({ check })} />
          {d.check === "command" && <Field plain tall label="Command" hint="git log --since=1h | grep -q ." value={d.command} onChange={(command) => set({ command })} wrong={bad("check")} />}
          {d.check === "script" && <Field plain label="Script" hint="scripts/new-orders.sh" value={d.script} onChange={(script) => set({ script })} wrong={bad("check")} />}
          {d.check !== "none" && <Note tone="care">{`${desktop} runs it as it is, each time, in the main checkout, with its owner's rights and whatever the agent may do. The button below shows what would run first, and runs nothing yet.`}</Note>}
          {d.check !== "none" && <Button label="Look at a test of the check" onPress={() => onAsk({ do: "test", draft: d })} />}
          {d.check === "script" && <Field tall label="No script yet? Say what it should check" value={wanted} onChange={setWanted} />}
          {d.check === "script" && !!wanted.trim() && <Button label="Look at asking an agent for it" onPress={() => onAsk({ do: "script", draft: d, wanted })} />}
        </View>
      )}
      <Field tall label="What the agent should do" value={d.prompt} onChange={(prompt) => set({ prompt })} wrong={bad("prompt")} />
      <Choice label="It may" on={d.mode} of={l.modes.map((m) => ({ key: m, label: MODES[m]?.label ?? m, ...(MODES[m] ? { sub: MODES[m].note } : {}) }))} onPick={(mode) => set({ mode })} wrong={bad("mode")} />
      <Choice label="Its chat" on={d.chat} of={[{ key: "new", label: "A new chat each time", sub: "In the project's main checkout" }, { key: "same", label: "One chat it goes on in", sub: e.base?.session_id ? (held ? "Not while this is on: its chat works in a worktree, or its folder isn't certain" : "In that chat's own folder") : "Made by its first run, in the project's main checkout" }]} onPick={(chat) => set({ chat })} />
      {d.chat === "same" && !!e.base?.session_id && d.project !== e.base.project && <Note tone="care">It keeps going on in the chat it has, which belongs to the project it had.</Note>}
      <Choice label="Model" on={d.model || "default"} of={[{ key: "default", label: `${desktop}'s default` }, ...l.models.map((m) => ({ key: m, label: m }))]} onPick={(m) => set({ model: m === "default" ? "" : m })} wrong={bad("model")} />
      {isNew && <Group><PickRow first kind="switch" label="Turn it on when it is made" on={on} onPress={() => setOn(!on)} /></Group>}
      {desk.draft(nodeId, id) && <Button label={isNew ? "Drop this draft" : "Drop my changes"} onPress={() => { desk.dropDraft(nodeId, id); onBack(); }} />}
    </Page>
  );
}

function When({ d, set, wrong }: { d: Draft; set: (p: Partial<Draft>) => void; wrong: string | null }) {
  const { c, theme } = useLook(), row = { flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "flex-start" } as const;
  const day = (i: number) => { const all = d.days.length ? d.days : [0, 1, 2, 3, 4, 5, 6], next = all.includes(i) ? all.filter((x) => x !== i) : [...all, i]; if (next.length) set({ days: next.length === 7 ? [] : next.sort((a, b) => a - b) }); };
  return (
    <View style={{ gap: 12 }}>
      {d.kind === "timer" && (
        <View style={{ gap: 12 }}>
          <Field label="Every" keyboardType="number-pad" value={d.every} onChange={(every) => set({ every })} />
          <Choice label="Unit" on={String(d.unit) as "1" | "60" | "1440"} of={UNITS.map(([key, label]) => ({ key, label }))} onPick={(u) => set({ unit: Number(u) as Draft["unit"] })} />
        </View>
      )}
      {d.kind === "daily" && (
        <>
          <View style={row}>
            <Field label="Times a day" keyboardType="number-pad" value={d.count} onChange={(count) => set({ count })} />
            <Field plain label={d.count.trim() === "1" ? "At" : "First at"} hint="09:00" value={d.start} onChange={(start) => set({ start })} />
            {d.count.trim() !== "1" && <Field plain label="Last at" hint="18:00" value={d.end} onChange={(end) => set({ end })} />}
          </View>
          <View accessibilityLabel="Days" style={{ ...row, gap: 6 }}>
            {DAYS.map((name, i) => {
              const yes = !d.days.length || d.days.includes(i);
              return <Tap key={name} role="checkbox" state={{ checked: yes }} label={name} onPress={() => day(i)} style={{ minWidth: 48, minHeight: 48, flexGrow: 1, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: yes ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: yes ? c.sel : "transparent" }}><Txt size={14} w="600" color={yes ? c.txb : c.txd}>{name}</Txt></Tap>;
            })}
          </View>
        </>
      )}
      {d.kind === "once" && (
        <View style={row}>
          <Field plain label="Date" hint="2026-12-31" value={d.at.split("T")[0] ?? ""} onChange={(x) => set({ at: `${x.trim()}T${d.at.split("T")[1] ?? ""}` })} />
          <Field plain label="Time" hint="09:00" value={d.at.split("T")[1] ?? ""} onChange={(x) => set({ at: `${d.at.split("T")[0] ?? ""}T${x.trim()}` })} />
        </View>
      )}
      {d.kind === "path" && <Field plain tall label="Files and folders to watch, one on each line" hint={"src/\npackage.json"} value={d.paths} onChange={(paths) => set({ paths })} />}
      {d.kind === "telegram" && <Field plain label="Command for the bot" hint="deploycheck" value={d.word} onChange={(word) => set({ word })} />}
      {!!wrong && <Note say tone="bad">{wrong}</Note>}
    </View>
  );
}

/** What the desktop makes of the schedule, asked a moment after the last key. */
function NextTimes({ client, board: b, desktop, d }: { client: AutomationsClient; board: Board; desktop: string; d: Draft }) {
  const [got, setGot] = useState<{ of: string; words: string } | null>(null), clock = d.kind === "timer" || d.kind === "daily" || d.kind === "once", of = JSON.stringify([d.kind, d.every, d.unit, d.count, d.start, d.end, d.days, d.at]);
  const bad = whenFault(d);
  useEffect(() => {
    if (!clock || bad) return;
    let live = true;
    const t = setTimeout(() => void client.preview(d).then((r) => {
      if (live) setGot({ of, words: !r.ok ? sayProblem(r.problem, desktop) : r.value.length ? `Next: ${r.value.map((x) => momentWords(x, b.listing.now, b.zone)).join(", ")}` : "That time has gone by there." });
    }), 500);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `of` is every field of `d` this reads
  }, [of, clock, bad, client]);
  if (!clock) return null;
  return <Note>{`${!bad && got?.of === of ? got.words : "Next: …"}\nBy ${desktop}'s clock${b.zone ? `, ${zoneName(b.zone.offset)}` : ""}.`}</Note>;
}
