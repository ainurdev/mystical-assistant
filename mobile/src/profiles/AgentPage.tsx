/* One chat to another agent or login: what it could run on, what the move takes along and costs,
   and what became of it. Another profile on the same login is the composer's to pick, not this page's. */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Chat } from "../../../shared/node/index.ts";
import { agentName, askMove, describe, loginName, modeView, outcomeOf, recentOnly, sayModeView, sayMoved, sayProfileProblem, type AgentMove, type AgentProfile, type ProfileList, type ProfileProblem, type ProfilesClient, type Told } from "../../../shared/profiles/index.ts";
import { Button, Group, Label } from "../sidebar";
import { Ask, LinkRow, Note, Outcome, Page, useAct } from "./parts";

export interface AgentPageProps {
  client: ProfilesClient; desktop: string; chatId: string;
  open: boolean; onClose: () => void;
  /** What was already chosen elsewhere: its review opens at once. `id` null: no profile. */
  start?: { id: string | null } | null;
  /** The move is about to leave. Until onMoved, nothing may be sent to this chat. */
  onMoving?: (at: { nodeId: string; chatId: string }) => void;
  /**
   * What became of it, once for every onMoving, also when this page was closed. `chat`: as the
   * desktop has it, null when that isn't known. `modeSeen`: the person said yes to exactly the
   * agent, login and mode it has. "unsure": it may still arrive, for MAY_ARRIVE_MS.
   */
  onMoved?: (at: { nodeId: string; chatId: string; chat: Chat | null; modeSeen: boolean; outcome: "changed" | "unsure" | "unchanged" }) => void;
  /** Where this chat can't move: a new one can start on another agent. */
  onNewChat?: () => void;
  /** To the profiles of this desktop, where it has none for another agent. */
  onProfiles?: () => void;
}

export function AgentPage(p: AgentPageProps) { return <Agent key={`${p.client.nodeId}/${p.chatId}`} {...p} />; }

function Agent({ client, desktop, chatId, open, onClose, start, onMoving, onMoved, onNewChat, onProfiles }: AgentPageProps) {
  const [got, setGot] = useState<{ chat: Chat; list: ProfileList; to: AgentProfile[]; none: boolean } | null>(null), [problem, setProblem] = useState<ProfileProblem | null>(null);
  const [asking, setAsking] = useState<AgentMove | null>(null), [told, setTold] = useState<Told | null>(null);
  const { busy, run } = useAct(), turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current, r = await client.targets(chatId);
    if (mine !== turn.current) return;
    setGot(r.ok ? r.value : null);
    setProblem(r.ok ? null : r.problem);
  }, [client, chatId]);
  useEffect(() => { if (open) void load(); return () => { turn.current++; }; }, [open, load]);
  const begun = useRef<AgentPageProps["start"]>(null);

  const close = () => { onClose(); setAsking(null); setTold(null); };
  const pick = (id: string | null) => run(() => client.reviewMove(chatId, id), (r) => {
    setTold(null); setProblem(r.ok ? null : r.problem);
    if (r.ok) setAsking(r.value); else if (r.problem.kind === "conflict" || r.problem.kind === "not_found") void load();
  });
  // Once per choice, and only when what this chat runs on now was read.
  useEffect(() => {
    if (!open) { begun.current = null; return; }
    if (!start || !got || busy || begun.current === start) return;
    begun.current = start;
    pick(start.id);
  });
  const move = (m: AgentMove, scope: "whole" | "recent") => run(async () => {
    onMoving?.({ nodeId: m.nodeId, chatId });
    const o = await client.move(m, scope, { confirmed: true });
    onMoved?.({ nodeId: m.nodeId, chatId, chat: "now" in o ? o.now : null, modeSeen: o.state === "done", outcome: outcomeOf(o) });
    return { o, again: o.state === "stale" ? await client.reviewMove(chatId, m.to?.id ?? null) : null };
  }, ({ o, again }) => {
    setTold(sayMoved(m, o, desktop));
    setAsking(again?.ok ? again.value : null);
    if (again && !again.ok) setProblem(again.problem);
    void load();
  });

  const chat = got?.chat, l = got?.list, asked = asking && askMove(asking, desktop);
  const mode = chat && modeView(chat.agent ?? "claude", chat.permission_mode, true);
  const stuck = problem?.kind === "declined" || problem?.kind === "unsafe" || (problem?.kind === "unavailable" && problem.why === "experimental_off");
  return (
    <Page open={open} title={asked?.title ?? "Change agent or login"} on={`On ${desktop}`} step={asking ? asking.to?.id ?? "none" : "all"} onBack={asking ? () => { setAsking(null); setTold(null); } : undefined} onClose={close}>
      {told && <Outcome told={told} />}
      {problem && <Outcome told={{ tone: "warn", title: "This chat can't be moved now", body: sayProfileProblem(problem, desktop) }}
        action={<View style={{ gap: 8 }}>{stuck && onNewChat && <Button label="Start a new chat" onPress={() => { close(); onNewChat(); }} />}{problem.kind !== "access" && <Button label="Look again" onPress={() => void load()} />}</View>} />}
      {!got && !problem && <Note>{`Asking ${desktop}…`}</Note>}
      {asking && asked ? (
        <Ask asked={asked} more={recentOnly(asking)} busy={busy} onYes={() => move(asking, "whole")} onMore={() => move(asking, "recent")} onNo={() => { setAsking(null); setTold(null); }} />
      ) : chat && l && mode && (
        <>
          <Note>{`"${chat.title || "Untitled"}" runs on ${agentName(l, chat.agent ?? "claude")}, ${loginName(chat.agent ?? "claude", chat.account ?? "").replace(/^(The|Login)/, (x) => x.toLowerCase())}${chat.profile_id ? `, with the profile "${l.profiles.find((p) => p.id === chat.profile_id)?.name ?? "one this phone doesn't know"}"` : ", without a profile"}. Permissions: ${sayModeView(mode, desktop)}`}</Note>
          {([["Another agent", got.to.filter((p) => p.agent !== (chat.agent ?? "claude"))], [`Another ${agentName(l, chat.agent ?? "claude")} login`, got.to.filter((p) => p.agent === (chat.agent ?? "claude"))]] as const).map(([head, to]) => to.length > 0 && <View key={head}><Label>{head}</Label><Group>{to.map((p, i) => <LinkRow key={p.id} first={!i} disabled={busy} label={p.name} sub={describe(p, l, modeView(p.agent, p.mode, !!p.mode))} onPress={() => pick(p.id)} />)}</Group></View>)}
          {got.none && <View><Label>No profile</Label><Group><LinkRow first disabled={busy} label="None" sub="Claude's default login. The model, mode and effort stay as they are." onPress={() => pick(null)} /></Group></View>}
          {!got.to.length && !got.none && <Note>{`${desktop} has no profile for another agent or login. Make one first.`}</Note>}
          {!got.to.length && onProfiles && <Button label="Agent profiles" onPress={() => { close(); onProfiles(); }} />}
          <Note>Nothing moves yet: the next page says what goes along and what it costs.</Note>
        </>
      )}
    </Page>
  );
}
