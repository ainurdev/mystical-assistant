/* How a chat runs: permissions, model and effort, for the agent that runs it. A pick is one tap
   and one write, except one after which commands may run without asking: that one first says what it lets through. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { agree, type ModelAsk } from "../../../shared/actionPalette/index.ts";
import { controlRights, type Choices, type Option, type Profile, type Profiles } from "../../../shared/node/index.ts";
import { sayMode, type ChatSession, type Snapshot } from "../../../shared/sessions/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook } from "../sidebar";
import { needsWord, riskOf, sameRisk, type Kept, type Pick, type Risk } from "./options.ts";
import { LinkRow, Note, Sheet, useStore } from "./parts";
import { inMinutes, shownRun } from "./mode.ts";
import type { PhoneControls } from "./phone.ts";
import { createPress, standOf, type Ticket } from "./press.ts";
import { waitingIn, type Queue } from "./queue.ts";
import { agentChange, goesTo, sayLogin, whoRuns } from "./agent.ts";
import { FindInChat } from "./Find";
import { elsewhere, plural, askingModels, noLists, sayControl } from "./words.ts";

/** Which chat to open AgentPage for, and what was chosen, if anything was: `to` null is no profile. Nothing was changed yet. */
export type ReviewAgent = (at: { nodeId: string; chatId: string; to?: string | null }) => void;

type Step = "all" | "mode" | "model" | "effort" | "profile" | "sure" | "find";
const TITLE: Record<Step, string> = { all: "How it runs", mode: "Permissions", model: "Model", effort: "Effort", profile: "Profile", sure: "Before you switch", find: "Find in this chat" };

/** "claude-opus-5-5" as people say it. Any other id stays as it is. */
export function modelName(id: string | null | undefined, list?: readonly Option[]): string {
  if (!id) return "Default model";
  const own = list?.find((o) => o.id === id)?.label;
  if (own) return own;
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m?.[1] ? `${m[1][0]!.toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
}

const from = (p: Pick): Step => ("profile" in p ? "profile" : "mode");
interface Lists { of: string; choices: Choices | null; profiles: Profiles | null; why: string | null }

const AGENT: Record<string, string> = { claude: "Claude", codex: "Codex", kimi: "Kimi" };

export function RunSheet({ controls, queue, now, session, desktop, open, seek, onClose, onShowMessage, onReviewAgent }: {
  controls: PhoneControls; now: Snapshot; session: ChatSession; desktop: string;
  /** This chat's queue, where the phone may see it. */
  queue?: Queue | null; open: boolean; onClose: () => void;
  /** A model that was looked for in the palette: opens at Model, with that row marked. It is picked here or not at all. */
  seek?: ModelAsk | null;
  /** Takes you to a found message in the transcript. Without it the message is shown here. */
  onShowMessage?: Parameters<typeof FindInChat>[0]["onShow"];
  /** Opens the review of a move to another agent or login. Without it such a move can't be made here. */
  onReviewAgent?: ReviewAgent;
}) {
  const { c } = useLook();
  const { nodeId, chatId, chat } = now, client = controls.app.desktop(nodeId);
  const [step, setStep] = useState<Step>("all"), [lists, setLists] = useState<Lists | null>(null);
  /** The visit whose pick is on its way, and how many are over: each makes the rows new. */
  const [picking, setPicking] = useState<object | null>(null), [round, setRound] = useState(0), [said, setSaid] = useState<{ tone: "plain" | "warn"; text: string } | null>(null);
  const [risk, setRisk] = useState<{ pick: Pick; is: Risk } | null>(null);
  const latest = useRef(now);
  useEffect(() => { if (open && seek) setStep("model"); }, [open, seek]);
  useEffect(() => { latest.current = now; });
  const row = useStore(controls.rowOf(nodeId, chatId)), view = useStore(controls.modes.of(nodeId, chatId)), agent = row?.agent, account = row?.account;
  // What the desktop last said of this phone's access, from whichever read heard it first: the chat itself may hear it later.
  const desk = useStore(controls.deskOf(nodeId)), rights = desk && controlRights(desk.rights.level);
  /** One opening of this sheet on one chat. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visit = useMemo(() => ({}), [open, nodeId, chatId]), busy = picking === visit;
  const of = `${nodeId}/${chatId}/${agent ?? ""}/${account ?? ""}`, ready = !!chat;
  // The list brings every profile's rules along, so it is only asked for where one can be picked.
  const reviews = !!rights?.profile;

  useEffect(() => {
    if (!open || !ready) return;
    let on = true;
    void (async () => {
      if (!agent) {
        const at = latest.current.chat, got = at && await controls.read(nodeId, at);
        // With an agent this runs again by itself: the row it read is watched.
        if (on && !got?.agent) setLists({ of, choices: null, profiles: null, why: `${desktop} doesn't tell this phone which agent runs this chat, so what it can be set to isn't known here.` });
        return;
      }
      const [choices, profiles] = await Promise.all([client.controls.choices({ agent, account }), reviews ? client.controls.profiles() : null]);
      if (on) setLists({ of, choices: choices.ok ? choices.value : null, profiles: profiles?.ok ? profiles.value : null, why: choices.ok ? null : choices.problem.kind === "unavailable" && choices.problem.why === "app" ? noLists(AGENT[agent] ?? agent, desktop) : sayControl(choices.problem, desktop) });
    })();
    return () => { on = false; };
  }, [open, ready, of, agent, account, nodeId, controls, client, desktop, reviews]);

  const mine = lists?.of === of ? lists : null, choices = mine?.choices ?? null;
  const run = shownRun(now, view, row), { ask } = view;
  const is: Kept = run;
  const claude = choices?.agent === "claude", runs = ask?.who?.agent || now.mode.who?.agent || agent;
  const modeWords = (id: string | null) => {
    const own = sayMode(id, desktop, { editor: now.mode.editor, agent: runs }), label = choices?.modes.find((m) => m.id === id)?.label;
    return claude || !label ? own : { ...own, label };
  };
  const waits = riskOf(now), mode = modeWords(is.mode);
  const stand = standOf(now, row, view, controls.barred(nodeId, chat, desk), desktop), why = busy ? null : stand.why, locked = !!stand.why || busy;
  /** The same, asked of the stores in the moment of a press: they know more than this drawing. */
  const standNow = () => { const s = session.getSnapshot(); return standOf(s, controls.rowOf(nodeId, chatId).get(), controls.modes.of(nodeId, chatId).get(), controls.barred(nodeId, s.chat), desktop); };
  // Every handler below belongs to this drawing's ticket, and says nothing once another one is on screen.
  const [press] = useState(createPress);
  const ticket = useMemo((): Ticket => ({ key: stand.key }), [visit, stand.key, round]), at = useRef(visit);
  useLayoutEffect(() => { at.current = visit; press.show(open && !locked ? ticket : null); return () => press.show(null); }, [press, visit, open, locked, ticket]);

  // The warning describes one moment. When that has passed it has to be read, and chosen, anew.
  const moved = step === "sure" && !!risk && !sameRisk(risk.is, waits);
  if (moved && !busy) {
    setRisk({ ...risk, is: waits });
    setStep(from(risk.pick));
    setSaid({ tone: "warn", text: "What runs or waits in this chat changed while you were reading. Nothing was switched. Choose again if you still want to." });
  }

  const profiles = mine?.profiles?.profiles ?? [];
  const profileName = (id: string | null) => (id ? profiles.find((p) => p.id === id)?.name ?? "One this phone doesn't know" : "None");
  const agentLabel = (id: string) => mine?.profiles?.providers?.find((a) => a.id === id)?.label ?? AGENT[id] ?? id;
  // Only for what the list offers. The desktop is asked again before anything is written.
  const who = ask?.who === undefined ? whoRuns(row, mine?.profiles?.profiles) : ask.who;
  const review = (to?: string | null) => { if (!press.take(ticket, standNow())) return; close(); onReviewAgent?.({ nodeId, chatId, ...(to !== undefined ? { to } : {}) }); };
  const pick = async (p: Pick, shown?: Risk) => {
    if (!chat || !press.take(ticket, standNow())) return;
    setPicking(visit);
    setSaid(null);
    const got = await controls.pick(nodeId, chat, { desktop, pick: p, was: { model: is.model, mode: is.mode, effort: is.effort, profile: is.profile }, shown, still: () => standNow().key === ticket.key });
    setPicking((v) => (v === visit ? null : v));
    setRound((n) => n + 1);
    if ("profile" in p && got.state === "set") void session.recheck({ decided: true });
    else void session.open();
    // What came of it is said only where it was picked. The chat itself shows the rest.
    if (at.current !== visit) return;
    if (got.state === "moved") {
      setSaid({ tone: "warn", text: "Something changed there while you were choosing. Nothing was switched. Choose again if you still want to." });
      if ("profile" in p) void client.controls.profiles().then((r) => { if (r.ok) setLists((l) => l && { ...l, profiles: r.value }); });
      return setStep(from(p));
    }
    if (got.state === "review") {
      setSaid({ tone: "warn", text: `That would move this chat to another agent or login, so nothing was changed. ${onReviewAgent ? "Use Change agent for it." : "This app can't do that here. Start a new chat to use that profile."}` });
      if (chat) void controls.read(nodeId, chat);
      return setStep("profile");
    }
    const { kept: k } = got;
    const words = k && ("model" in p ? modelName(k.model, choices?.models) : "effort" in p ? k.effort ?? "the agent's own" : "profile" in p ? `${profileName(k.profile)}, in ${modeWords(k.mode).label}` : modeWords(k.mode).label);
    if (got.state === "refused") {
      // Even a refused change can have left something behind there.
      const other = k && (k.mode !== is.mode || k.model !== is.model || k.effort !== is.effort || k.profile !== is.profile);
      setSaid({ tone: "warn", text: `${got.message}${other ? ` All the same, ${desktop} now has: ${words}.` : ""}` });
      return setStep(shown ? from(p) : "all");
    }
    // The question about the mode, at the top of this sheet, says the rest.
    if (got.ask) { setSaid(null); return setStep("all"); }
    setSaid(got.state === "other" ? { tone: "warn", text: `${desktop} kept something else: ${words}.` }
      : got.state === "unsure" ? { tone: "warn", text: words ? `No answer came back. ${desktop} now says: ${words}. Your change may yet arrive.` : `No answer came back, and it isn't known whether ${desktop} changed it. Look there before you choose again.` }
        : shown?.live && "permissionMode" in p ? { tone: "plain", text: "Saved for this chat. The running turn was asked to switch too, and may refuse. Look in the chat which approvals still wait." } : null);
    setStep("all");
  };
  const choose = (p: Pick) => {
    if (!press.good(ticket, standNow())) return;
    setSaid(null);
    if (needsWord(p)) { setRisk({ pick: p, is: waits }); setStep("sure"); } else void pick(p);
  };
  const close = () => { onClose(); setStep("all"); setSaid(null); setRisk(null); };
  const list = (label: string, options: readonly Option[], current: string | null, onPick: (id: string) => void, sub?: (id: string) => string) => (
    <Group radio label={label}>
      {options.map((o, i) => <PickRow key={o.id} first={!i} label={o.label} sub={sub?.(o.id)} on={o.id === current} disabled={locked} onPress={() => { if (o.id !== current) onPick(o.id); }} />)}
    </Group>
  );
  const none = (what: string) => <Txt size={14} lead={1.45} color={c.txm}>{`This chat's agent hasn't told ${desktop} which ${what} it has.`}</Txt>;
  const away = !!chat && elsewhere(chat);
  const mayProfile = !!rights?.profile && !away;
  const target = risk && ("permissionMode" in risk.pick ? { mode: risk.pick.permissionMode, name: modeWords(risk.pick.permissionMode).label, live: risk.is.live }
    : "profile" in risk.pick ? { mode: risk.pick.profile?.mode ?? "", name: risk.pick.profile?.name ?? "no profile", live: false } : null);
  /** A profile without a mode: the desktop's own fallback decides, and it can be any. */
  const unsaid = `Names no mode. ${desktop} then decides, and this phone can't read what, so it isn't chosen here. Give the profile a mode first.`, keeps = "The mode, model and effort stay as they are now.";
  const profileMode = (p: Profile) => (p.mode ? sayMode(p.mode, desktop, { agent: p.agent }).label : "Names no mode");

  const waiting = waitingIn(queue?.get().list ?? null).length;
  const queued = `Prompts that wait in this chat's queue${waiting ? ` (${waiting} now)` : ""} run in the mode it has when they start, so this holds for them too.`;
  const accept = async () => { if (!is.mode || !press.take(ticket, standNow())) return; setPicking(visit); await controls.modes.accept(nodeId, chatId, is.mode, ask?.who); setPicking((v) => (v === visit ? null : v)); setRound((n) => n + 1); };
  // Below full access some of it is never said, so there is no yes to give.
  const shut = !!ask && ask.state === "unread" && ask.who !== undefined && !view.until && !!rights && !rights.profile;

  return (
    <Sheet open={open} title={TITLE[step]} tall={step === "find"} top={said?.text} back={step !== "all"} onBack={() => { setSaid(null); setStep(step === "sure" && risk ? from(risk.pick) : "all"); }} onClose={close}>
      <View testID="run-options">
        {!!said && <Note tone={said.tone}>{said.text}</Note>}
        {step !== "find" && !!why && <Note>{why}</Note>}
        {step === "all" && !!ask && (
          <View testID="mode-check" style={{ gap: 8, paddingBottom: 12 }}>
            <Note tone="warn">{`${ask.why} ${view.until ? `No answer came back, so the change can still arrive. In ${inMinutes(view.until - Date.now())} it is read once more, and then you say how to go on.` : ask.state === "reading" ? `Asking ${desktop} ${ask.who === undefined ? "which mode it is in" : "which agent and login run it, and in which mode"}…` : ask.state === "unread" ? `${shut ? `This phone's access there may not show it. Raise it on ${desktop}, or start a new chat. ` : ""}${desktop} didn't say ${ask.who === undefined ? "which mode it is in now" : "which agent, login and mode it has now"}.` : `${ask.who ? `${agentLabel(ask.who.agent)} runs it, on ${sayLogin(ask.who)}. ` : ""}It is in ${mode.label} now. ${mode.text}`} Nothing is sent until this is clear, and your message is kept.`}</Note>
            {ask.state === "read" ? <Button label={`Go on ${ask.who ? `with ${agentLabel(ask.who.agent)}, ${sayLogin(ask.who)}, ` : ""}in ${mode.label}`} disabled={locked} onPress={() => void accept()} />
              : <Button label={ask.state === "reading" ? "Reading…" : "Read it again"} disabled={ask.state === "reading" || !!view.until || now.link !== "online"} onPress={() => void controls.modes.read(nodeId, chatId, chat)} />}
            {ask.state === "read" && <Txt size={14} color={c.txm} style={{ paddingHorizontal: 2 }}>{ask.who ? "You can choose another mode under Permissions first." : "Or choose another one under Permissions."}</Txt>}
          </View>
        )}
        {step === "all" && (
          <>
            {/* Rows keep their places while the choices are read, so a tap can't land on another one. */}
            <Group>
              <LinkRow first label="Permissions" value={run.now || !is.mode ? mode.label : `Started in ${mode.label}`} warn={mode.tone !== "asks"} disabled={!choices} onPress={() => setStep("mode")} />
              <LinkRow label="Model" value={modelName(is.model, choices?.models)} disabled={!choices} onPress={() => setStep("model")} />
              <LinkRow label="Effort" value={is.effort ?? "The agent's own"} disabled={!choices} onPress={() => setStep("effort")} />
              {mayProfile && <LinkRow label="Profile" value={mine?.profiles || !is.profile ? profileName(is.profile) : "One it has set"} disabled={!mine?.profiles} onPress={() => setStep("profile")} />}
              {mayProfile && !!onReviewAgent && <LinkRow label="Agent" value={who ? `${agentLabel(who.agent)}${who.account ? `, ${sayLogin(who)}` : ""}` : "Change agent"} disabled={locked} onPress={() => review()} />}
            </Group>
            <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{!mine && ready ? `Reading the choices from ${desktop}…` : mode.text}</Txt>
            {!!mine?.why && <Note tone="warn">{mine.why}</Note>}
            {!mayProfile && !!is.profile && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{`It runs on a profile. ${away ? "This chat runs on another machine, so it can't be switched here." : "This phone's access doesn't include switching it."}`}</Txt>}
            {!!rights?.search && (
              <><Label>In this chat</Label><Group><LinkRow first value="Find what was said" onPress={() => setStep("find")} /></Group></>
            )}
          </>
        )}
        {step === "mode" && choices && (choices.modes.length ? list("Permissions", choices.modes, is.mode, (id) => choose({ permissionMode: id }), (id) => modeWords(id).text) : none("modes"))}
        {step === "mode" && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{queued}</Txt>}
        {step === "model" && choices && (choices.models.length ? list("Model", choices.models, is.model, (model) => void pick({ model }), (id) => (seek?.model === id && agree(seek, { agent: choices.agent, account }) && id !== is.model ? "You looked for this one. Tap it to use it here." : "")) : none("models"))}
        {step === "effort" && choices && (choices.efforts.length ? list("Effort", [{ id: "", label: "The agent's own" }, ...choices.efforts], is.effort ?? "", (id) => void pick({ effort: id || null })) : none("efforts"))}
        {(step === "model" || step === "effort") && <Txt size={13} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{step === "model" ? `A running turn changes over a moment later. ${askingModels(desktop)}` : "Used from your next message on."}</Txt>}
        {step === "profile" && (
          <>
            <Group radio label="Profile">
              {[null, ...profiles].map((p, i) => {
                const change = agentChange(who, p), then = goesTo(p), moves = change === "other" || change === "login", none = !p && change === "other", on = p ? p.id === is.profile : !is.profile, login = !!who && (p?.agent ?? "claude") === who.agent;
                const sub = on ? (p ? profileMode(p) : keeps)
                  : change === "unknown" ? "It isn't certain which agent runs this chat now, so this can't be chosen."
                    : none ? "Without a profile Claude runs it. To move this chat there, choose a profile of Claude."
                    : change === "other" ? `${login ? "Another login" : "Another agent"}: ${onReviewAgent ? "opens Change agent, which first shows what moves along." : "this app can't move a chat there. Start a new chat to use it."}`
                      : change === "login" && who && then ? `Another Claude login: ${sayLogin(then)} instead of ${sayLogin(who)}. ${onReviewAgent ? "Opens Change agent, which first shows what that means." : "This app can't do that here."}`
                      : p && !p.mode ? unsaid : p ? [profileMode(p), p.model && modelName(p.model, choices?.models), p.effort].filter(Boolean).join(", ") : keeps;
                return <PickRow key={p?.id ?? ""} first={!i} label={p?.name ?? "None"} sub={sub} on={on} disabled={locked || (!on && (change === "unknown" || none || (!!p && !p.mode && !moves) || (moves && !onReviewAgent)))}
                  onPress={() => { if (on) return; if (moves) review(p?.id ?? null); else choose({ profile: p }); }} />;
              })}
            </Group>
            <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>Used from the next turn on. Another profile replaces the model, mode and effort set by hand in this chat. {queued}</Txt>
          </>
        )}
        {step === "sure" && risk && target && (
          <View testID="mode-warning" style={{ gap: 10 }}>
            <Note tone="warn">{target.mode ? `${target.name}: ${sayMode(target.mode, desktop, { agent: "profile" in risk.pick ? risk.pick.profile?.agent : runs }).text}` : `Without a profile this chat keeps the mode it has now: ${mode.label}. ${mode.text}`}</Note>
            {target.live && (risk.is.approvals > 0 ? (
              <Txt lead={1.45} color={c.txb}>{`${plural(risk.is.approvals, "approval")} ${risk.is.approvals === 1 ? "is" : "are"} waiting in this chat now. Once the agent takes the switch, ${risk.is.approvals === 1 ? "it" : "they"} can be allowed without another question.`}</Txt>
            ) : <Txt lead={1.45} color={c.txb}>A turn is running now. It can go on without asking.</Txt>)}
            {target.live && <Txt size={14} lead={1.45} color={c.txm}>An approval that comes up while you switch can be allowed too. Questions, plans, and what a rule or a safety check asks about still wait for you.</Txt>}
            <Txt size={14} lead={1.45} color={c.txm}>{`${"profile" in risk.pick ? "It starts with the next turn, and what waits now stays. " : ""}It stays like this for ${desktop}'s next turns in this chat, until you change it. ${queued}`}</Txt>
            <Button primary label={is.mode ? `Keep ${"profile" in risk.pick ? "it as it is" : mode.label}` : "Don't switch"} disabled={busy} onPress={() => { setStep(from(risk.pick)); setRisk(null); }} />
            <Button label={busy ? "Switching…" : `Switch to ${target.name}`} disabled={locked || moved} onPress={() => void pick(risk.pick, risk.is)} />
          </View>
        )}
        {step === "find" && <FindInChat controls={controls} now={now} desktop={desktop} onShow={onShowMessage && ((m) => { close(); onShowMessage(m); })} />}
      </View>
    </Sheet>
  );
}
