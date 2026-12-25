/* The Terminals tab beside a chat: what is open on that chat's desktop, and a new one in exactly
   the folder the chat works in.

   Coming here opens nothing and attaches to nothing. The folder is the one the desktop named for the
   chat; it is looked up among the project's checkouts, and again when New is pressed. When it isn't
   there any more there is no button, and no other folder in its stead. */
import { useEffect, useReducer, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { inTarget, isAt, markOf, nameOfCheckout, nameOfTarget, namesOf, sayProblem, type Checkout, type Target, type Terminal, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { Button, Group, Icon, IconButton, Label, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { guess } from "./Grid";
import { Again, Buttons, Care, EndIt, Note, Trouble, useRead } from "./parts";
import type { Shield } from "./Protected";
import { BASE_SIZE, TerminalPage, type Opened } from "./TerminalPage";

export interface TerminalsDetailProps {
  /** One for each desktop, kept: a `create` nobody heard back from is remembered in it. */
  client: TerminalsClient;
  machine: Machine; project: Project;
  /** The folder of the chat this opened from, as the desktop said it (`cwd`). Null: not known. */
  folder: string | null;
  /** Hides the screen while a protected line is open. Without it, screenshots show its dots and what is above. */
  shield?: Shield;
}

const EVERY_MS = 15_000;

export function TerminalsDetail(p: TerminalsDetailProps) {
  // Another desktop, project or folder is another panel: nothing of the last one is carried over.
  if (p.client.nodeId !== p.machine.id) return <View style={{ padding: 16 }}><Note tone="bad">These terminals are another desktop's.</Note></View>;
  return <Panel key={JSON.stringify([p.machine.id, p.project.id, p.folder])} {...p} />;
}

function Panel({ client, machine, project, folder, shield }: TerminalsDetailProps) {
  const { c, width, height, scale } = useLook(), inset = useSafeAreaInsets(), desktop = machine.name, { streams } = client;
  const list = useRead<Terminal[]>(client.list, EVERY_MS);
  const place = useRead<Checkout>(async () => (folder === null ? { ok: false, problem: { kind: "invalid", message: `${desktop} hasn't said which folder this chat works in.` } } : client.target(project.id, folder)));
  const [opened, setOpened] = useState<Opened | null>(null), [ending, setEnding] = useState<string | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<string | null>(null);
  const [found, setFound] = useState<Terminal[] | null>(null), [, bump] = useReducer((n: number) => n + 1, 0), here = useRef(true);
  useEffect(() => { here.current = true; const off = client.subscribe(bump); return () => { here.current = false; off(); }; }, [client]);

  const all = list.value ?? [], names = namesOf(all), unsettled = client.unsettled();
  const again = () => { setSaid(null); list.reload(); place.reload(); };
  const show = (t: Terminal, doubt: string | null = null) => { setSaid(null); setEnding(null); setOpened({ terminal: t, name: names.get(t.id) ?? t.title, shared: t.attached > 0, doubt }); };
  const create = async (t: Target) => {
    if (busy) return;
    setBusy(true); setSaid(null); setFound(null);
    const size = guess(width, height, Math.round(BASE_SIZE * scale)), got = await client.create(t, size, { confirmed: true });
    if (!here.current) return;       // it is in the list next time
    setBusy(false);
    list.reload();
    if (got.ok) return setOpened({ terminal: { nodeId: client.nodeId, id: got.value.id, ...size, where: got.value.cwd }, name: got.value.shell, shared: false, doubt: got.value.doubt });
    if (got.problem.kind === "moved") place.reload();
    if (got.problem.kind !== "uncertain") setSaid(sayProblem(got.problem, desktop));
  };
  const look = async () => {
    if (busy) return;
    setBusy(true); setSaid(null);
    const got = await client.look();
    if (!here.current) return;
    setBusy(false);
    if (got.ok) setFound(got.value); else setSaid(sayProblem(got.problem, desktop));
  };
  const settle = () => { client.settle(); setFound(null); };

  // The ones the question above shows are not listed twice.
  const at = place.value, asked = unsettled ? found ?? [] : [], shown = all.filter((t) => !asked.some((f) => f.id === t.id));
  const mine = at ? shown.filter((t) => inTarget(t, at)) : [], rest = shown.filter((t) => !mine.includes(t));
  // `asked`: one that may be the lost one. Somewhere else, it says so before anything is shown or typed.
  const rows = (ts: Terminal[], asked?: Target) => ts.map((t, i) => {
    const astray = asked && !isAt(t, asked) ? `Its shell is in ${t.where}, which isn't the folder you asked for. It may also be somebody else's.` : null;
    const name = names.get(t.id) ?? t.title, about = [asked && markOf(t), astray && "not in the folder you asked for", t.where, t.branch && `opened on ${t.branch}`, t.by && `from ${t.by}`, t.attached > 0 && "shown in a window", `since ${since(t.created)}`].filter(Boolean).join(", ");
    return (
      <View key={t.id} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Tap label={`${name}, ${about}`} hint={streams ? "Shows this terminal" : undefined} disabled={!streams} onPress={() => show(t, astray)} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingLeft: 12, paddingVertical: 8 }}>
            <Icon name="square-terminal" size={20} color={streams ? c.acc : c.txl} />
            <View style={{ flex: 1, gap: 2 }}><Txt mono w="600" size={14} color={c.txh}>{name}</Txt><Txt size={13} color={c.txd}>{about}</Txt></View>
          </Tap>
          <IconButton icon="x" size={18} label={`End ${name}, asks first`} onPress={() => setEnding(ending === t.id ? null : t.id)} />
        </View>
        {ending === t.id && <View style={{ padding: 10 }}><EndIt client={client} desktop={desktop} terminal={t} name={name} onKeep={() => setEnding(null)} onOver={() => { setEnding(null); list.reload(); }} /></View>}
      </View>
    );
  });
  const now = opened && all.find((t) => t.id === opened.terminal.id), can = !!streams && !busy && !unsettled && !!list.value;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: inset.bottom + 24, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt w="700" color={c.txb} accessibilityRole="header">{`Terminals on ${desktop}`}</Txt>
            <Txt size={13} color={c.txd}>They run there, also when this phone is away.</Txt>
          </View>
          <Again label="Read the terminals again" busy={list.loading || place.loading} onPress={again} />
        </View>

        {!streams && <Note tone="care">This version of the app can't show or open a terminal yet: its live connection isn't built in. You can see what is open, and end it.</Note>}
        {list.problem ? <Trouble problem={list.problem} desktop={desktop} onRetry={again} /> : (
          <>
            {unsettled && (
              <Care title="Did it open?">
                {found === null ? <Note say tone="care">{`${desktop} didn't answer when you asked for a terminal in the ${nameOfTarget(unsettled.target)}. It may be there. Nothing was asked again.`}</Note>
                  : found.length ? <><Note say>New there since you asked. Before you end one, check its folder and time: it may be somebody else's.</Note><Group>{rows(found, unsettled.target)}</Group></>
                    : <Note say>{"Nothing new is there. A slow request can still arrive, so look once more if you aren't sure."}</Note>}
                <Buttons>
                  <Button primary={found === null} label={busy ? "Looking…" : found === null ? "Look now" : "Look again"} disabled={busy} onPress={() => void look()} />
                  {found !== null && <Button primary label="Done" disabled={busy} onPress={settle} />}
                </Buttons>
              </Care>
            )}
            {said && <Note say tone="bad">{said}</Note>}
            {at ? (
              <View style={{ gap: 6 }}>
                <Button primary label={busy ? `Asking ${desktop}…` : `New terminal in this ${at.main ? "checkout" : "worktree"}`} disabled={!can} onPress={() => void create(at)} />
                <Txt size={13} color={c.txm}>{`${project.name}, ${nameOfCheckout(at)}`}</Txt>
                <Txt mono size={12.5} lead={1.45} color={c.txd} selectable>{at.path}</Txt>
              </View>
            ) : place.loading ? <Note>{`Asking ${desktop} for this chat's folder…`}</Note>
              : <Note tone="bad">{`${place.problem ? sayProblem(place.problem, desktop) : ""} So no terminal can be opened in it.`}</Note>}
            <Button label="New terminal in the home folder" disabled={!can} onPress={() => void create({ k: "home", nodeId: client.nodeId })} />

            {!list.value ? <Note>{`Asking ${desktop}…`}</Note> : !all.length ? <Note>No terminals open.</Note> : (
              <>
                {mine.length > 0 && <View><Label>{`Opened in this ${at!.main ? "checkout" : "worktree"}`}</Label><Group>{rows(mine)}</Group></View>}
                {rest.length > 0 && <View><Label>{mine.length || at ? `Elsewhere on ${desktop}` : `Open on ${desktop}`}</Label><Group>{rows(rest)}</Group></View>}
              </>
            )}
          </>
        )}
      </ScrollView>
      {opened && streams && <TerminalPage key={`${opened.terminal.nodeId} ${opened.terminal.id}`} client={client} streams={streams} desktop={desktop} at={opened} name={names.get(opened.terminal.id) ?? opened.name} where={now?.where ?? opened.terminal.where} shield={shield} onClose={() => { setOpened(null); list.reload(); }} />}
    </View>
  );
}

function since(at: number): string {
  const d = new Date(at * 1000), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : `${two(d.getDate())}/${two(d.getMonth() + 1)} ${time}`;
}
