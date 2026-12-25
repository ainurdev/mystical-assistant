/* How a chat runs: permissions, model and effort, for the agent that runs it. A pick is one tap
   and one write, except one after which commands may run without asking: that one first says what it lets through. */
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { controlRights, type Choices, type Option, type Profile, type Profiles } from "../../../shared/node/index.ts";
import { sayMode, type ChatSession, type Snapshot } from "../../../shared/sessions/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook } from "../sidebar";
import { needsWord, riskOf, sameRisk, type Kept, type Pick, type Risk } from "./options.ts";
import { LinkRow, Note, Sheet, useStore } from "./parts";
import { shownRun } from "./mode.ts";
import type { PhoneControls } from "./phone.ts";
import { waitingIn, type Queue } from "./queue.ts";
import { agentChange, goesTo, sayLogin, whoRuns, type Logins } from "./agent.ts";
import { FindInChat } from "./Find";
import { elsewhere, plural, sayControl } from "./words.ts";

/** Which chat to open AgentPage for. Nothing was changed yet, and no profile is chosen there. */
export type ReviewAgent = (at: { nodeId: string; chatId: string }) => void;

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

export function RunSheet({ controls, queue, now, session, desktop, open, onClose, onShowMessage, onReviewAgent }: {
  controls: PhoneControls; now: Snapshot; session: ChatSession; desktop: string;
  /** This chat's queue, where the phone may see it. */
  queue?: Queue | null; open: boolean; onClose: () => void;
  /** Takes you to a found message in the transcript. Without it the message is shown here. */
  onShowMessage?: Parameters<typeof FindInChat>[0]["onShow"];
  /** Opens the review of a move to another agent or login. Without it such a move can't be made here. */
  onReviewAgent?: ReviewAgent;
}) {
  const { c } = useLook();
  const { nodeId, chatId, chat } = now, client = controls.app.desktop(nodeId);
  const [step, setStep] = useState<Step>("all"), [lists, setLists] = useState<Lists | null>(null);
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ tone: "plain" | "warn"; text: string } | null>(null);
  const [risk, setRisk] = useState<{ pick: Pick; is: Risk; login?: Logins } | null>(null);
  const latest = useRef(now);
  useEffect(() => { latest.current = now; });
  const row = useStore(controls.rowOf(nodeId, chatId)), view = useStore(controls.modes.of(nodeId, chatId)), agent = row?.agent, account = row?.account;
  const of = `${nodeId}/${chatId}/${agent ?? ""}/${account ?? ""}`, ready = !!chat;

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
      const [choices, profiles] = await Promise.all([client.controls.choices({ agent, account }), client.controls.profiles()]);
      if (on) setLists({ of, choices: choices.ok ? choices.value : null, profiles: profiles.ok ? profiles.value : null, why: choices.ok ? null : sayControl(choices.problem, desktop) });
    })();
    return () => { on = false; };
  }, [open, ready, of, agent, account, nodeId, controls, client, desktop]);

  const mine = lists?.of === of ? lists : null, choices = mine?.choices ?? null;
  const run = shownRun(now, view, row), { ask } = view;
  const is: Kept = run;
  const claude = choices?.agent === "claude";
  const modeWords = (id: string | null) => {
    const own = sayMode(id, desktop), label = choices?.modes.find((m) => m.id === id)?.label;
    return claude || !label ? own : { ...own, label };
  };
  const waits = riskOf(now), mode = modeWords(is.mode);
  const why = view.moving && !busy ? "This chat's profile or agent is being changed right now. Wait until that is done." : now.access !== "drive" ? (now.access === "unknown" ? `Connecting to ${desktop}…` : "This phone may only read this chat, so it can't change how it runs.")
    : now.link !== "online" ? `${desktop} isn't connected. Nothing can be changed now.` : now.busy ? "Something is being sent. Wait for it first." : null;
  const locked = !!why || busy;

  // The warning describes one moment. When that has passed it has to be read, and chosen, anew.
  const moved = step === "sure" && !!risk && !sameRisk(risk.is, waits);
  if (moved && !busy) {
    setRisk({ ...risk, is: waits });
    setStep(from(risk.pick));
    setSaid({ tone: "warn", text: "What runs or waits in this chat changed while you were reading. Nothing was switched. Choose again if you still want to." });
  }

  const profiles = mine?.profiles?.profiles ?? [];
  const profileName = (id: string | null) => (id ? profiles.find((p) => p.id === id)?.name ?? "One this phone doesn't know" : "None");
  const agentLabel = (id: string) => mine?.profiles?.providers?.find((a) => a.id === id)?.label ?? (id === "claude" ? "Claude" : id === "codex" ? "Codex" : id);
  // Only for what the list offers. The desktop is asked again before anything is written.
  const who = ask?.who === undefined ? whoRuns(row, mine?.profiles?.profiles) : ask.who;
  const review = () => { close(); onReviewAgent?.({ nodeId, chatId }); };
  const pick = async (p: Pick, shown?: Risk, login?: Logins) => {
    if (locked || !chat) return;
    setBusy(true);
    setSaid(null);
    const got = await controls.pick(nodeId, chat, { desktop, pick: p, was: { model: is.model, mode: is.mode, effort: is.effort, profile: is.profile }, shown, login });
    setBusy(false);
    void session.open();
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
    if (got.state === "login") {
      setSaid({ tone: "warn", text: `That would also put this chat on another Claude login: from ${sayLogin({ agent: "claude", account: got.logins.from })} to ${sayLogin({ agent: "claude", account: got.logins.to })}. Nothing was changed. Choose again if you want that.` });
      if (chat) void controls.read(nodeId, chat);
      void client.controls.profiles().then((r) => { if (r.ok) setLists((l) => l && { ...l, profiles: r.value }); });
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
    setSaid(null);
    const then = "profile" in p ? goesTo(p.profile) : null, login = "profile" in p && who && then && agentChange(who, p.profile) === "login" ? { from: who.account, to: then.account } : undefined;
    if (needsWord(p) || login) { setRisk({ pick: p, is: waits, login }); setStep("sure"); } else void pick(p);
  };
  const close = () => { onClose(); setStep("all"); setSaid(null); setRisk(null); };
  const list = (label: string, options: readonly Option[], current: string | null, onPick: (id: string) => void, sub?: (id: string) => string) => (
    <Group radio label={label}>
      {options.map((o, i) => <PickRow key={o.id} first={!i} label={o.label} sub={sub?.(o.id)} on={o.id === current} disabled={locked} onPress={() => { if (o.id !== current) onPick(o.id); }} />)}
    </Group>
  );
  const none = (what: string) => <Txt size={14} lead={1.45} color={c.txm}>{`This chat's agent hasn't told ${desktop} which ${what} it has.`}</Txt>;
  const away = !!chat && elsewhere(chat);
  const mayProfile = !!now.desktop && controlRights(now.desktop.rights.level).profile && !away;
  const target = risk && ("permissionMode" in risk.pick ? { mode: risk.pick.permissionMode, name: modeWords(risk.pick.permissionMode).label, live: risk.is.live }
    : "profile" in risk.pick ? { mode: risk.pick.profile?.mode ?? "", name: risk.pick.profile?.name ?? "no profile", live: false } : null);
  /** A profile without a mode: the desktop's own fallback decides, and it can be any. */
  const unsaid = `${desktop} decides which mode that is, and it can be one that runs commands without asking you.`;
  const profileMode = (p: Profile) => (p.mode ? sayMode(p.mode, desktop).label : "Names no mode");

  const waiting = waitingIn(queue?.get().list ?? null).length;
  const queued = `Prompts that wait in this chat's queue${waiting ? ` (${waiting} now)` : ""} run in the mode it has when they start, so this holds for them too.`;
  const accept = async () => { if (is.mode) { setBusy(true); await controls.modes.accept(nodeId, chatId, is.mode, ask?.who); setBusy(false); } };

  return (
    <Sheet open={open} title={TITLE[step]} tall={step === "find"} back={step !== "all"} onBack={() => { setSaid(null); setStep(step === "sure" && risk ? from(risk.pick) : "all"); }} onClose={close}>
      <View testID="run-options">
        {!!said && <Note tone={said.tone}>{said.text}</Note>}
        {step !== "find" && !!why && <Note>{why}</Note>}
        {step === "all" && !!ask && (
          <View testID="mode-check" style={{ gap: 8, paddingBottom: 12 }}>
            <Note tone="warn">{`${ask.why} ${ask.state === "reading" ? `Asking ${desktop} ${ask.who === undefined ? "which mode it is in" : "which agent and login run it, and in which mode"}…` : ask.state === "unread" ? `${desktop} didn't say ${ask.who === undefined ? "which mode it is in now" : "which agent, login and mode it has now"}.` : `${ask.who ? `${agentLabel(ask.who.agent)} runs it, on ${sayLogin(ask.who)}. ` : ""}It is in ${mode.label} now. ${mode.text}`} Nothing is sent until this is clear, and your message is kept.`}</Note>
            {ask.state === "read" ? <Button label={`Go on ${ask.who ? `with ${agentLabel(ask.who.agent)}, ${sayLogin(ask.who)}, ` : ""}in ${mode.label}`} disabled={locked} onPress={() => void accept()} />
              : <Button label={ask.state === "reading" ? "Reading…" : "Read it again"} disabled={ask.state === "reading" || now.link !== "online"} onPress={() => void controls.modes.read(nodeId, chatId, chat)} />}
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
              {mayProfile && !!onReviewAgent && <LinkRow label="Agent" value={who ? agentLabel(who.agent) : "Change agent"} disabled={locked} onPress={review} />}
            </Group>
            <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{!mine && ready ? `Reading the choices from ${desktop}…` : mode.text}</Txt>
            {!!mine?.why && <Note tone="warn">{mine.why}</Note>}
            {!mayProfile && !!is.profile && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{`Profile: ${profileName(is.profile)}. ${away ? "This chat runs on another machine, so it can't be switched here." : "This phone's access doesn't include switching it."}`}</Txt>}
            {!!now.desktop && controlRights(now.desktop.rights.level).search && (
              <><Label>In this chat</Label><Group><LinkRow first value="Find what was said" onPress={() => setStep("find")} /></Group></>
            )}
          </>
        )}
        {step === "mode" && choices && (choices.modes.length ? list("Permissions", choices.modes, is.mode, (id) => choose({ permissionMode: id }), (id) => sayMode(id, desktop).text) : none("modes"))}
        {step === "mode" && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{queued}</Txt>}
        {step === "model" && choices && (choices.models.length ? list("Model", choices.models, is.model, (model) => void pick({ model })) : none("models"))}
        {step === "effort" && choices && (choices.efforts.length ? list("Effort", [{ id: "", label: "The agent's own" }, ...choices.efforts], is.effort ?? "", (id) => void pick({ effort: id || null })) : none("efforts"))}
        {(step === "model" || step === "effort") && <Txt size={13} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{step === "model" ? "A running turn changes over a moment later." : "Used from your next message on."}</Txt>}
        {step === "profile" && (
          <>
            <Group radio label="Profile">
              {[null, ...profiles].map((p, i) => {
                const change = agentChange(who, p), then = goesTo(p), on = p ? p.id === is.profile : !is.profile, login = !!who && (p?.agent ?? "claude") === who.agent;
                const sub = on ? (p ? profileMode(p) : unsaid)
                  : change === "unknown" ? "It isn't certain which agent runs this chat now, so this can't be chosen."
                    : change === "other" ? `${p ? "" : "Without a profile Claude runs it. "}${login ? "Another login" : "Another agent"}: ${onReviewAgent ? "opens Change agent, which first shows what moves along." : "this app can't move a chat there. Start a new chat to use it."}`
                      : change === "login" && who && then ? `Another Claude login: ${sayLogin(then)} instead of ${sayLogin(who)}. ${p ? profileMode(p) : "No profile"}. You see both once more first.`
                      : p ? [profileMode(p), p.model && modelName(p.model, choices?.models), p.effort].filter(Boolean).join(", ") : unsaid;
                return <PickRow key={p?.id ?? ""} first={!i} label={p?.name ?? "None"} sub={sub} on={on} disabled={locked || (!on && (change === "unknown" || (change === "other" && !onReviewAgent)))}
                  onPress={() => { if (on) return; if (change === "other") review(); else choose({ profile: p }); }} />;
              })}
            </Group>
            <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>Used from the next turn on. The model, mode and effort set by hand in this chat are replaced. {queued}</Txt>
          </>
        )}
        {step === "sure" && risk && target && (
          <View testID="mode-warning" style={{ gap: 10 }}>
            {risk.login && <Note tone="warn">{`This changes the Claude login of this chat on ${desktop}. Now: ${sayLogin({ agent: "claude", account: risk.login.from })}${is.profile ? `, with the profile "${profileName(is.profile)}"` : ", without a profile"}. Then: ${sayLogin({ agent: "claude", account: risk.login.to })}${"profile" in risk.pick && risk.pick.profile ? `, with the profile "${risk.pick.profile.name}"` : ", without a profile"}. From the next turn on, that account reads this whole conversation and its limits are used. Prompts that wait run there too. ${desktop} doesn't tell this phone whose account a login is.`}</Note>}
            <Note tone={risk.login && !needsWord(risk.pick) ? "plain" : "warn"}>{target.mode ? `${target.name}: ${sayMode(target.mode, desktop).text}` : `${"profile" in risk.pick && risk.pick.profile ? `The profile "${target.name}" names no mode.` : "Without a profile the mode isn't known beforehand."} ${unsaid}`}</Note>
            {target.live && (risk.is.approvals > 0 ? (
              <Txt lead={1.45} color={c.txb}>{`${plural(risk.is.approvals, "approval")} ${risk.is.approvals === 1 ? "is" : "are"} waiting in this chat now. Once the agent takes the switch, ${risk.is.approvals === 1 ? "it" : "they"} can be allowed without another question.`}</Txt>
            ) : <Txt lead={1.45} color={c.txb}>A turn is running now. It can go on without asking.</Txt>)}
            {target.live && <Txt size={14} lead={1.45} color={c.txm}>An approval that comes up while you switch can be allowed too. Questions, plans, and what a rule or a safety check asks about still wait for you.</Txt>}
            <Txt size={14} lead={1.45} color={c.txm}>{`${"profile" in risk.pick ? "It starts with the next turn, and what waits now stays. " : ""}It stays like this for ${desktop}'s next turns in this chat, until you change it. ${queued}`}</Txt>
            <Button primary label={is.mode ? `Keep ${"profile" in risk.pick ? "it as it is" : mode.label}` : "Don't switch"} disabled={busy} onPress={() => { setStep(from(risk.pick)); setRisk(null); }} />
            <Button label={busy ? "Switching…" : risk.login ? `Switch to ${sayLogin({ agent: "claude", account: risk.login.to })}` : `Switch to ${target.name}`} disabled={locked || moved} onPress={() => void pick(risk.pick, risk.is, risk.login)} />
          </View>
        )}
        {step === "find" && <FindInChat controls={controls} now={now} desktop={desktop} onShow={onShowMessage && ((m) => { close(); onShowMessage(m); })} />}
      </View>
    </Sheet>
  );
}
