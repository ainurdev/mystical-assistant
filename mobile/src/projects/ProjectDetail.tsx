/* The Project tab beside a chat: which project this is, on which desktop, the exact folder this
   chat works in, and the project's worktrees.

   A desktop can only remove a worktree by force so far, so nothing is removed from here: the
   review still says what holds it, and then where to do it. The yes is for a client with a
   SafeRemove (shared/projects/client.ts), which only the mock has. */
import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { projectRights, sayProjectProblem, type Checkout, type ProjectProblem, type Pins, type ProjectsClient, type RemovalReview, type Target } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Button, Icon, Label, ProjectTile, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { Confirm, Note, Path, Trouble, useAct, useRead } from "./parts";
import { nameOf } from "./places";
import { NewWorktree } from "./Worktrees";

export interface ProjectDetailProps {
  client: ProjectsClient; level: Level; machine: Machine; project: Project;
  /** Its workspace's name, where this phone may read it. */
  workspace?: string;
  /** The folder of the chat this opened from, as the desktop said it (`cwd`). Null: not known. */
  folder: string | null;
  /** The chat and the app's pins, to say why its prompts are held back and to go on where it stands now. */
  chat?: string; pins?: Pins;
  /** Opens New chat with this checkout picked (`places.pick`). */
  onNewChat: (checkout: Checkout) => void;
  /** Its name, icon and colour: the way to change them, or why there is none. */
  appearance?: ReactNode;
  /** More about the project, above its worktrees. */
  extra?: ReactNode;
  /** Its design system there: the way to it, or why there is none. */
  design?: ReactNode;
}

export function ProjectDetail(p: ProjectDetailProps) {
  return <Detail key={`${p.machine.id}|${p.project.id}`} {...p} />;
}

/** Nothing while prompts may go where that desktop just said. A place only this phone remembers is called that. Else why not, and the way on when the chat only stands somewhere else. */
function Held({ pins, machine, chat }: { pins: Pins; machine: string; chat: string }) {
  const [at, setAt] = useState<Target | null>(null), { busy, run } = useAct();
  useEffect(() => { let on = true; void pins.mayRun(machine, chat).then((t) => { if (on) setAt(t); }); return () => { on = false; }; }, [pins, machine, chat]);
  if (at?.ok && at.basis === "saved") return <Note>It was in the main checkout when this phone last knew. That can't be checked from here.</Note>;
  if (!at || at.ok) return null;
  const now = at.now;
  return (
    <View style={{ gap: 8, paddingTop: 8 }}>
      <Note say tone="care">{at.message}</Note>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {now && <Button label={busy ? "Checking…" : `Go on there${now.branch ? `, on ${now.branch}` : ""}`} disabled={busy} onPress={() => run(() => pins.accept(machine, chat, now), setAt)} />}
        <Button label="Look again" disabled={busy} onPress={() => run(() => pins.mayRun(machine, chat), setAt)} />
      </View>
    </View>
  );
}

function Detail({ client, level, machine, project, workspace, folder, chat, pins, onNewChat, appearance, extra, design }: ProjectDetailProps) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), desktop = machine.name;
  // A place to talk has no worktrees. Asked anyway, git could answer with those of a repository around that desktop's projects folder.
  const can = projectRights(level).worktrees && client.nodeId === machine.id && !project.talk;
  const about = useRead(project.id, () => client.projects()), trees = useRead(can ? project.id : null, () => client.checkouts(project.id));
  const [open, setOpen] = useState<string | null>(null), [making, setMaking] = useState(false), [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null), [review, setReview] = useState<RemovalReview | null>(null);
  const { busy, run } = useAct();
  const info = about.value?.projects.find((x) => x.key === project.id), list = trees.value;
  const here = folder === null ? undefined : list?.checkouts.find((x) => x.path === folder);
  const why = (x: ProjectProblem) => [sayProjectProblem(x, desktop), ...(x.kind === "kept" ? x.files ?? [] : [])].join("\n");
  const shut = () => { setReview(null); setSaid(null); };
  const look = (x: Checkout) => run(() => client.reviewRemoval(x), (r) => { shut(); if (r.ok) setReview(r.value); else { setSaid({ bad: true, text: why(r.problem) }); if (r.problem.kind === "stale") void trees.reload(); } });
  const remove = (r: RemovalReview) => run(() => client.removeWorktree(r, { confirmed: true }), (got) => {
    shut();
    setSaid(got.ok ? { bad: false, text: `Removed ${r.checkout.path} from ${desktop}. The branch ${r.checkout.branch} is still there.${got.value.kept ? ` Its scratch files moved to ${got.value.kept}.` : ""}` } : { bad: true, text: why(got.problem) });
    if (got.ok) setOpen(null);
    void trees.reload();
  });
  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets style={{ flex: 1 }}
      contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 16, paddingBottom: inset.bottom + 24 }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <ProjectTile project={project} size={40} />
        <View style={{ flex: 1, gap: 3 }}>
          <Txt size={18} w="700" color={c.txb} accessibilityRole="header">{project.name}</Txt>
          <Txt size={13.5} color={c.info}>{`On ${desktop}${workspace ? `, in ${workspace}` : ""}`}</Txt>
          {info && <Path>{info.path}</Path>}
          {info?.remote && <Txt size={13} color={c.txd}>{info.remote}</Txt>}
          {info?.kind === "chat" && <Txt size={13} color={c.txd}>A place to talk, with no code</Txt>}
        </View>
      </View>
      {about.problem && <Trouble problem={about.problem} desktop={desktop} onRetry={() => void about.reload()} />}
      {about.value && !info && <Note say tone="bad">{`This project isn't on ${desktop} any more.`}</Note>}

      {about.value && info && appearance}

      <Label>This chat works in</Label>
      {folder === null ? <Note>{`${desktop} hasn't said which folder this chat works in.`}</Note> : (
        <View style={{ gap: 3 }}>
          {here && <Txt w="600" color={c.txb}>{here.main ? `Main checkout, on ${here.branch ?? "no branch"}` : here.branch ?? "On no branch"}</Txt>}
          <Path>{folder}</Path>
          {list?.repo && !here && !(chat && pins) && <Note say tone="care">This folder isn't one of the project's worktrees now. It may have been removed, so check before you write to this chat.</Note>}
        </View>
      )}

      {chat && pins && <Held key={chat} pins={pins} machine={machine.id} chat={chat} />}

      {extra}

      {design}

      {!project.talk && <Label>Worktrees</Label>}
      {!can && !project.talk && <Note>{`This phone's access on ${desktop} is "${level}". Seeing and making worktrees needs "work". You can change that on ${desktop}.`}</Note>}
      {trees.problem && <Trouble problem={trees.problem} desktop={desktop} onRetry={() => void trees.reload()} />}
      {can && !list && trees.loading && <Note>{`Asking ${desktop}…`}</Note>}
      {list && !list.repo && <Note>This project has no git repository, so it has no worktrees.</Note>}
      {/* In its row while that is there. An unanswered removal can take the row with it. */}
      {said && !list?.checkouts.some((x) => x.path === open) && <Note say tone={said.bad ? "bad" : "quiet"}>{said.text}</Note>}
      {list?.repo && (
        <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, overflow: "hidden", backgroundColor: c.panel3 }}>
          {list.checkouts.map((x, i) => {
            const on = open === x.path, title = x.main ? "Main checkout" : x.branch ?? "On no branch";
            const sub = [x.main && `on ${x.branch ?? "no branch"}`, x === here && "this chat", x.merged && !x.main && `merged into ${list.base}`, !x.usable && "not open to this phone"].filter(Boolean).join(", ");
            return (
              <View key={x.path} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
                <Tap label={sub ? `${title}, ${sub}` : title} state={{ expanded: on }} disabled={busy} onPress={() => { shut(); setOpen(on ? null : x.path); }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Icon name={x.main ? "folder-tree" : "git-branch"} size={18} />
                  <View style={{ flex: 1, gap: 2 }}><Txt w="500" color={c.txh}>{title}</Txt>{!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}</View>
                  <Icon name={on ? "chevron-down" : "chevron-right"} size={18} />
                </Tap>
                {on && (
                  <View style={{ gap: 8, paddingHorizontal: 12, paddingBottom: 14 }}>
                    <Path>{x.path}</Path>
                    {!review && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                        <Button primary label="New chat here" disabled={!x.usable || busy} onPress={() => onNewChat(x)} />
                        {!x.main && <Button label={busy ? "Checking…" : "Remove…"} disabled={busy} onPress={() => look(x)} />}
                      </View>
                    )}
                    {said && <Note say tone={said.bad ? "bad" : "quiet"}>{said.text}</Note>}
                    {review && !client.canRemove && (
                      <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
                        <Note tone="care">{`It can't be removed from this phone. ${desktop} only removes a worktree by force, and a file saved there at the last moment would be lost.`}</Note>
                        <Note>{`It looked clean just now. Remove ${review.checkout.path} on ${desktop} itself.${review.chats.length ? ` ${review.chats.length === 1 ? "1 chat works" : `${review.chats.length} chats work`} there and would lose its folder.` : ""}`}</Note>
                        <View style={{ alignItems: "flex-start" }}><Button label="Close" onPress={shut} /></View>
                      </View>
                    )}
                    {review && client.canRemove && (
                      <Confirm title={`Remove ${nameOf(review.checkout)} from ${desktop}?`} yes="Remove worktree" no="Keep it" busy={busy} onNo={shut} onYes={() => remove(review)}>
                        <Note>{`This deletes the folder ${review.checkout.path}, with files git ignores there, such as .env. Nothing in it waits to be committed. The branch ${review.checkout.branch} stays.`}</Note>
                        {review.chats.length > 0 && <Note tone="care">{`${review.chats.length === 1 ? "1 chat works" : `${review.chats.length} chats work`} there and would lose its folder: ${review.chats.slice(0, 5).map((s) => s.title || "Untitled").join(", ")}${review.chats.length > 5 ? " and more" : ""}.`}</Note>}
                      </Confirm>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
      {list?.repo && (making
        ? <NewWorktree client={client} desktop={desktop} list={list} onCancel={() => setMaking(false)} onChanged={() => void trees.reload()} onMade={(x) => { shut(); setMaking(false); setOpen(x.path); }} />
        : <View style={{ paddingTop: 12, alignItems: "flex-start" }}><Button label="New worktree" disabled={busy} onPress={() => { shut(); setOpen(null); setMaking(true); }} /></View>)}
    </ScrollView>
  );
}
