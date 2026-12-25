/* One chat to another agent: what it could run on, what the move takes along and costs, and what
   became of it. Another profile of the same agent is the composer's to pick, not this page's. */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Chat } from "../../../shared/node/index.ts";
import { agentName, askMove, describe, modeView, recentOnly, sayModeView, sayMoved, sayProfileProblem, type AgentMove, type AgentProfile, type ProfileList, type ProfileProblem, type ProfilesClient, type Told } from "../../../shared/profiles/index.ts";
import { Button, Group, Label } from "../sidebar";
import { Ask, LinkRow, Note, Outcome, Page, useAct } from "./parts";

export interface AgentPageProps {
  client: ProfilesClient; desktop: string; chatId: string;
  open: boolean; onClose: () => void;
  /**
   * The chat may run on something else now. `chat`: as the desktop has it, null when that isn't
   * known. `modeSeen`: the person said yes to exactly the mode it has. Without it, ask before anything is sent there.
   */
  onMoved?: (at: { nodeId: string; chatId: string; chat: Chat | null; modeSeen: boolean }) => void;
  /** Where this chat can't move: a new one can start on another agent. */
  onNewChat?: () => void;
  /** To the profiles of this desktop, where it has none for another agent. */
  onProfiles?: () => void;
}

export function AgentPage(p: AgentPageProps) { return <Agent key={`${p.client.nodeId}/${p.chatId}`} {...p} />; }

function Agent({ client, desktop, chatId, open, onClose, onMoved, onNewChat, onProfiles }: AgentPageProps) {
  const [got, setGot] = useState<{ chat: Chat; list: ProfileList; to: AgentProfile[] } | null>(null), [problem, setProblem] = useState<ProfileProblem | null>(null);
  const [asking, setAsking] = useState<AgentMove | null>(null), [told, setTold] = useState<Told | null>(null);
  const { busy, run } = useAct(), turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current, r = await client.targets(chatId);
    if (mine !== turn.current) return;
    setGot(r.ok ? r.value : null);
    setProblem(r.ok ? null : r.problem);
  }, [client, chatId]);
  useEffect(() => { if (open) void load(); return () => { turn.current++; }; }, [open, load]);

  const close = () => { onClose(); setAsking(null); setTold(null); };
  const pick = (to: AgentProfile) => run(() => client.reviewMove(chatId, to.id), (r) => {
    setTold(null); setProblem(r.ok ? null : r.problem);
    if (r.ok) setAsking(r.value); else if (r.problem.kind === "conflict" || r.problem.kind === "not_found") void load();
  });
  const move = (m: AgentMove, scope: "whole" | "recent") => run(async () => {
    const o = await client.move(m, scope, { confirmed: true });
    if (o.state !== "stale" && o.state !== "refused") onMoved?.({ nodeId: m.nodeId, chatId, chat: o.now, modeSeen: o.state === "done" });
    return { o, again: o.state === "stale" ? await client.reviewMove(chatId, m.to.id) : null };
  }, ({ o, again }) => {
    setTold(sayMoved(m, o, desktop));
    setAsking(again?.ok ? again.value : null);
    if (again && !again.ok) setProblem(again.problem);
    void load();
  });

  const chat = got?.chat, l = got?.list, asked = asking && askMove(asking, desktop);
  const mode = chat && modeView(chat.agent ?? "claude", chat.permission_mode, true);
  const stuck = problem?.kind === "declined" || (problem?.kind === "unavailable" && problem.why === "experimental_off");
  return (
    <Page open={open} title={asked?.title ?? "Change agent"} on={`On ${desktop}`} step={asking ? asking.to.id : "all"} onBack={asking ? () => { setAsking(null); setTold(null); } : undefined} onClose={close}>
      {told && <Outcome told={told} />}
      {problem && <Outcome told={{ tone: "warn", title: "This chat can't change agent now", body: sayProfileProblem(problem, desktop) }}
        action={<View style={{ gap: 8 }}>{stuck && onNewChat && <Button label="Start a new chat" onPress={() => { close(); onNewChat(); }} />}{problem.kind !== "access" && <Button label="Look again" onPress={() => void load()} />}</View>} />}
      {!got && !problem && <Note>{`Asking ${desktop}…`}</Note>}
      {asking && asked ? (
        <Ask asked={asked} more={recentOnly(asking)} busy={busy} onYes={() => move(asking, "whole")} onMore={() => move(asking, "recent")} onNo={() => { setAsking(null); setTold(null); }} />
      ) : chat && l && mode && (
        <>
          <Note>{`"${chat.title || "Untitled"}" runs on ${agentName(l, chat.agent ?? "claude")}${chat.profile_id ? `, with the profile "${l.profiles.find((p) => p.id === chat.profile_id)?.name ?? "one this phone doesn't know"}"` : ", without a profile"}. Permissions: ${sayModeView(mode, desktop)}`}</Note>
          <Label>Move it to</Label>
          {got.to.length > 0 && <Group>{got.to.map((p, i) => <LinkRow key={p.id} first={!i} disabled={busy} label={p.name} sub={describe(p, l, modeView(p.agent, p.mode, !!p.mode))} onPress={() => pick(p)} />)}</Group>}
          {!got.to.length && <Note>{`${desktop} has no profile for another agent. Make one first.`}</Note>}
          {!got.to.length && onProfiles && <Button label="Agent profiles" onPress={() => { close(); onProfiles(); }} />}
          <Note>Nothing moves yet: the next page says what goes along and what it costs.</Note>
        </>
      )}
    </Page>
  );
}
