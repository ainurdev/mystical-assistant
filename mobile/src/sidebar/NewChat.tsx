/* A new chat: which desktop runs it, in which of its projects, where it edits, and what to do.

   The draft lives in `useNewChat`, above the sheet, so closing the sheet by accident keeps the
   words. It is kept in memory only. A start that fails keeps them too, and nothing here tries
   again by itself: whether the desktop got the message is the app's to know, so the line shown
   is the one `onStart` threw. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, TextInput, View } from "react-native";
import { useLook } from "./look";
import { wordsInto } from "./nav";
import { ownWorktree, routeOf, scopeOf, workspacesOf } from "./model";
import { Button, Icon, kindIcon, ProjectTile, Tap, Txt } from "./parts";
import { Group, Label, PickRow } from "./sheets";
import type { ChatRef, Machine, Project, Scope, SidebarData, SidebarPrefs, StartRequest } from "./types";

export interface NewChat {
  text: string; setText: (s: string) => void;
  machine: Machine | null; project: Project | null; worktree: boolean;
  /** Picked beside Start: it counts instead of `worktree`. */
  place: { name: string; main: boolean } | null;
  pick: (part: { machine?: string; project?: string; worktree?: boolean }) => void;
  projects: Project[];
  busy: boolean; error: string; ready: boolean;
  start: () => void;
}

const NOTHING: KeptStart = {};
const canStart = (m: Machine) => m.state === "online" && m.canStart !== false;

interface Picked { machine?: string; project?: string; worktree?: boolean }

/** A desktop's projects: the sidebar's workspace first, then by when you last used them. */
function projectsOn(machine: string | undefined, data: SidebarData, scope: Scope): Project[] {
  const last = new Map<string, number>();
  for (const c of data.chats) if (c.machine === machine) last.set(c.project, Math.max(last.get(c.project) ?? 0, c.at));
  const here = (p: Project) => Number(scope.machine === machine && p.workspace === scope.workspace);
  return data.projects.filter((p) => p.machine === machine)
    .sort((a, b) => here(b) - here(a) || (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || a.name.localeCompare(b.name));
}

/** Fills in what isn't picked yet: the sidebar's desktop when it can start a chat, else the first
 *  that can, and its first project. What is picked stays, also when it stops answering. */
function settle(p: Picked, data: SidebarData, scope: Scope): Picked {
  const has = (m: Machine) => data.projects.some((x) => x.machine === m.id);
  const machine = p.machine ?? (data.machines.find((m) => m.id === scope.machine && canStart(m))
    ?? data.machines.find((m) => canStart(m) && has(m)) ?? data.machines.find(canStart))?.id;
  const project = p.project ?? projectsOn(machine, data, scope)[0]?.id;
  return machine === p.machine && project === p.project ? p : { ...p, machine, project };
}

/** Where the sheet was opened from. `words` fill a message that is empty, once, and are sent by the person as any others. */
interface Seed { machine?: string; project?: string; words?: string }
/** What outlives the screen. `sending`: a start had left when the screen went, so how it ended was never shown. */
export interface KeptStart { text?: string; picked?: Picked; seed?: Seed | null; sending?: boolean }

/** `seed` is where the sheet was opened from. A new seed is a new pick; the words stay, and so
 *  does a failed start's line, which may have come while the sheet was closed. */
export function useNewChat({ data, prefs, seed, onStart, onStarted, placeOf, kept = NOTHING }: {
  data: SidebarData; prefs: SidebarPrefs; seed: Seed | null;
  onStart: (r: StartRequest) => Promise<ChatRef>;
  onStarted: (chat: ChatRef, r: StartRequest) => void;
  placeOf?: (machine: string, project: string) => { name: string; main: boolean } | null;
  kept?: KeptStart;
}): NewChat {
  const [text, setText] = useState(kept.text ?? ""), [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => (kept.sending ? "The screen was built anew while this was being started. Look for it in the list before you start it again." : ""));
  const [picked, setPicked] = useState<Picked>(kept.picked ?? {});
  // Rebuilt under an open sheet, the same seed isn't a new pick.
  const [from, setFrom] = useState(() => (kept.seed && seed && kept.seed.machine === seed.machine && kept.seed.project === seed.project && kept.seed.words === seed.words ? seed : kept.seed === undefined ? seed : null));
  useEffect(() => { if (kept !== NOTHING) Object.assign(kept, { text, picked, seed: from }); });
  const scope = useMemo(() => scopeOf(data.machines, prefs), [data.machines, prefs]);
  // The desktop and project are settled once, when the sheet opens (or when the lists arrive).
  // Worked out afresh each time, a desktop dropping out or a chat finishing would move the work
  // to another computer or repo between reading the button and pressing it.
  let next = picked;
  if (seed && seed !== from) { setFrom(seed); next = { machine: seed.machine, project: seed.project }; const now = wordsInto(text, busy, seed.words); if (now !== text) { setText(now); setError(""); } }
  if (seed) next = settle(next, data, scope);
  if (next !== picked) setPicked(next);
  const machine = data.machines.find((m) => m.id === picked.machine) ?? null;
  const projects = useMemo(() => projectsOn(picked.machine, data, scope), [picked.machine, data, scope]);
  const project = projects.find((p) => p.id === picked.project) ?? null;
  const worktree = ownWorktree(machine, project, picked.worktree);
  const place = (machine && project && !project.talk && placeOf?.(machine.id, project.id)) || null;
  const ready = !!machine && canStart(machine) && !!project && !!text.trim() && !busy;

  const sending = useRef(false);        // two taps in one frame both see busy as false
  const start = () => {
    if (!ready || !machine || !project || sending.current) return;
    const r: StartRequest = { machine: machine.id, workspace: project.workspace, project: project.id, worktree: place ? !place.main : worktree, text: text.trim() };
    sending.current = kept.sending = true;
    setBusy(true); setError("");
    onStart(r).then((chat) => {
      if (kept.text?.trim() === r.text) kept.text = "";
      setText((t) => (t.trim() === r.text ? "" : t));
      onStarted(chat, r);
    }, (e: unknown) => {
      setError(e instanceof Error && e.message ? e.message : `${machine.name} didn't confirm it. Check there before you start it again.`);
    }).finally(() => { sending.current = kept.sending = false; setBusy(false); });
  };
  return {
    text, setText: (s) => { setText(s); setError(""); }, machine, project, worktree, place, projects, busy, error, ready, start,
    pick: (part) => setPicked((p) => (part.machine && part.machine !== p.machine ? { machine: part.machine } : { ...p, ...part })),
  };
}

const SHOWN = 8;

export function NewChatBody({ data, chat }: { data: SidebarData; chat: NewChat }) {
  const { c, theme, face } = useLook();
  const [find, setFind] = useState("");
  const { machine, project, projects } = chat, q = find.trim().toLowerCase();
  const found = q ? projects.filter((p) => `${p.name}\n${p.id}`.toLowerCase().includes(q)) : projects;
  const shown = found.slice(0, SHOWN);
  if (project && !q && !shown.includes(project)) shown.unshift(project);
  const spaces = machine ? workspacesOf(machine) : [];
  return (
    <View>
      <Label>Run it on</Label>
      <View accessibilityRole="radiogroup" accessibilityLabel="Desktop" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {data.machines.map((m) => {
          const on = machine?.id === m.id, ok = canStart(m);
          const why = m.state !== "online" ? "Can't reach" : ok ? routeOf(m) || "Connected" : "Not allowed for this phone";
          return (
            <Tap key={m.id} role="radio" state={{ checked: on }} disabled={!ok} label={`${m.name}, ${why}`} onPress={() => { chat.pick({ machine: m.id }); setFind(""); }}
              style={{ flexGrow: 1, flexBasis: 104, minHeight: 54, paddingHorizontal: 8, paddingVertical: 7, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: theme.radius.s, borderWidth: 1, borderColor: on ? c.accLine : c.line, backgroundColor: on ? c.accWash : c.panel3 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Icon name={m.state === "online" ? kindIcon(m) : "wifi-off"} size={14} color={ok ? c.info : c.txd} />
                <Txt size={14} w="600" color={ok ? c.info : c.txd} lines={2} style={{ flexShrink: 1 }}>{m.name}</Txt>
              </View>
              <Txt size={12} color={c.txd} style={{ textAlign: "center" }}>{why}</Txt>
            </Tap>
          );
        })}
      </View>
      {!machine ? <Txt color={c.txm} style={{ paddingTop: 16 }}>None of your desktops can start a chat now.</Txt> : (
        <>
          <Label>{`Project on ${machine.name}`}</Label>
          {projects.length > SHOWN && (
            <TextInput value={find} onChangeText={setFind} placeholder="Find a project" placeholderTextColor={c.txd} accessibilityLabel={`Find a project on ${machine.name}`} autoCapitalize="none" autoCorrect={false}
              selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
              style={[{ minHeight: 48, marginBottom: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16 }, face("400")]} />
          )}
          {shown.length > 0 ? (
            <Group radio label="Project">
              {shown.map((p, i) => (
                <PickRow key={p.id} first={!i} on={p === project} label={p.name} sub={spaces.length > 1 ? spaces.find((w) => w.id === p.workspace)?.name ?? p.workspace : undefined}
                  trail={<ProjectTile project={p} size={22} />} onPress={() => chat.pick({ project: p.id })} />
              ))}
            </Group>
          ) : <Txt size={13.5} color={c.txd}>{q ? `No project on ${machine.name} matches "${find.trim()}".` : `${machine.name} has no projects yet.`}</Txt>}
          {found.length > SHOWN && <Txt size={13} color={c.txd} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{`${found.length - SHOWN} more. Type a name to find one.`}</Txt>}
          <Label>{project?.talk ? "Where it works" : "Where it edits"}</Label>
          {project?.talk ? (
            <Txt size={13.5} color={c.txm} lead={1.45}>{`In its own folder on ${machine.name}. This is a place to talk, with no code.`}</Txt>
          ) : chat.place ? (
            <Txt size={13.5} color={c.txm} lead={1.45}>{`In ${chat.place.main ? "the main checkout" : `the worktree ${chat.place.name}`} on ${machine.name}, as you picked beside Start.`}</Txt>
          ) : machine.canWorktree === false ? (
            <Txt size={13.5} color={c.txm} lead={1.45}>{`In the main checkout on ${machine.name}. This phone's access there doesn't include worktrees.`}</Txt>
          ) : (
            <Group radio label="Where it edits">
              <PickRow first label="New worktree" sub="On its own branch" on={chat.worktree} onPress={() => chat.pick({ worktree: true })} />
              <PickRow label="Main checkout" sub="Beside whatever else works there" on={!chat.worktree} onPress={() => chat.pick({ worktree: false })} />
            </Group>
          )}
        </>
      )}
    </View>
  );
}

/** The message and Start, under the picks and above the keyboard. */
export function NewChatFoot({ chat, options }: { chat: NewChat; options?: ReactNode }) {
  const { c, theme, face, scale, width } = useLook();
  const [on, setOn] = useState(false);
  const { machine, project, busy } = chat;
  // A field grows with what is typed but not everywhere with its hint, so the hint gets its lines.
  const linesOf = (s: string) => Math.ceil((s.length * 9 * scale) / (Math.min(width, 640) - 50));
  const full = project ? `What should it do in ${project.name}?` : "", hint = full && linesOf(full) <= 2 ? full : "What should it do?";
  const least = Math.max(50, 18 + linesOf(hint) * 22 * scale);
  return (
    <View style={{ flexShrink: 1 }}>
      <View style={{ flexShrink: 1, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.l, backgroundColor: c.panel }}>
        <TextInput multiline value={chat.text} onChangeText={chat.setText} onFocus={() => setOn(true)} onBlur={() => setOn(false)} editable={!busy}
          placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel="Message"
          selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} textAlignVertical="top"
          style={[{ flexShrink: 1, minHeight: least, maxHeight: Math.max(128, least + 44 * scale), paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6, fontSize: 16, color: c.txb }, face("400"), Platform.OS === "web" && ({ outlineStyle: "none" } as object)]} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 6, padding: 4 }}>
          <View style={{ flexGrow: 1, flexShrink: 1 }}>{options}</View>
          <Button primary label={busy ? "Starting…" : machine ? `Start on ${machine.name}` : "Start"} disabled={!chat.ready} onPress={chat.start} />
        </View>
      </View>
    </View>
  );
}

