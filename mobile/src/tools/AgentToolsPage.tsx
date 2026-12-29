/* What the agents of one desktop can use, and the rules they work under. Servers and skills are
   switched for the whole desktop. Rules at one place at a time: the desktop, a project or a chat,
   which stays under the title on every step. Each change is asked about first, with what it does.

   Opening it, moving in it and reading back after a change only make the desktop read files: no
   Claude and no MCP server is started or contacted (SAFE in shared/tools/client.ts). It has no
   timer and does nothing by itself when the app comes back to the front. */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { askTools, count, dropsView, line, names, needsName, notReached, ON_THE_DESKTOP, RULE_STAYS, ruleStays, sayPlace, sayReach, sayRule, sayTools, sayToolsProblem,
  type Change, type ChatRef, type DesktopStep, type InstalledSkill, type Place, type Review, type Server, type Told, type ToolsClient, type ToolsProblem, type ToolsView } from "../../../shared/tools/index.ts";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Ask, LinkRow, Note, OnTheDesktop, Outcome, Page, useAct } from "./parts";
import type { ToolsCut } from "./tools";

export interface AgentToolsPageProps {
  client: ToolsClient;
  /** What to call it, with what sets it apart from another of the same name. */
  desktop: string;
  open: boolean; onClose: () => void;
  /** Another part of the app heard that this phone is shut out there (tools.ts). A new one takes away what is shown, and only a press reads again. */
  cut?: ToolsCut | null;
  /** Opened from a chat: its own rules, from the row the app's list has. */
  chat?: ChatRef;
  /** The way to PluginsPage. Without it there is no row. */
  onPlugins?: () => void;
}
type Part = "servers" | "skills" | "tools" | "rules" | "hooks";
type Step = { k: "home" } | { k: "place" } | { k: "names" } | { k: "part"; part: Part } | { k: "item"; part: Part; id: string } | { k: "ask"; review: Review; from: Step };
const HOME: Step = { k: "home" };
const WHOLE = "For the whole desktop";
const PARTS: Record<Part, { title: string; about: string; there: DesktopStep[] }> = {
  servers: { title: "MCP servers", about: "A server that is set up in one agent, shared with the others through Mystical. Its key stays on the desktop, and what it returns goes to the agent. A project or a chat can have a choice of its own, which this phone can't show.",
    there: [ON_THE_DESKTOP.nearer, ON_THE_DESKTOP.clearShare, ON_THE_DESKTOP.allowTool, ON_THE_DESKTOP.claudeServers, ON_THE_DESKTOP.addServer, ON_THE_DESKTOP.signIn, ON_THE_DESKTOP.listTools] },
  skills: { title: "Skills", about: "Your own skills: instructions an agent reads when it needs them. One switch shares a skill with the other agents, on the whole desktop.", there: [ON_THE_DESKTOP.projectSkills, ON_THE_DESKTOP.installSkill] },
  tools: { title: "Tools of Claude and Mystical", about: "Which built-in tools an agent may use, for the desktop, a project or a chat.", there: [ON_THE_DESKTOP.builtins, ON_THE_DESKTOP.mystical] },
  rules: { title: "Rules", about: "What Mystical checks while an agent works. They compare text: they stop accidents, not somebody who wants around them.", there: [RULE_STAYS.fields, RULE_STAYS.chat, ON_THE_DESKTOP.ruleLog] },
  hooks: { title: "Hooks", about: "This phone doesn't ask for hooks, so it can't say whether there are any. Rules do the common ones without a command.", there: [ON_THE_DESKTOP.hooks] },
};

/** Everything on it belongs to one desktop, and to the chat it was opened from. */
export function AgentToolsPage(p: AgentToolsPageProps) { return <Tools key={`${p.client.nodeId} ${p.chat?.id ?? ""}`} {...p} />; }

function Tools({ client, desktop, open, onClose, cut = null, chat, onPlugins }: AgentToolsPageProps) {
  const start = (): Place => (chat ? { level: "chat", chat } : { level: "machine" });
  const [place, setPlace] = useState<Place>(start), [view, setView] = useState<ToolsView | null>(null), [skills, setSkills] = useState<InstalledSkill[] | null>(null);
  const [problem, setProblem] = useState<ToolsProblem | null>(null), [step, setStep] = useState<Step>(HOME), [told, setTold] = useState<Told | null>(null), [loading, setLoading] = useState(false);
  // The yes to a server's name is one to this review. The next one, also of the same change, starts without it.
  const [named, setNamed] = useState<Review | null>(null);
  const { busy, run } = useAct(), turn = useRef(0), shown = useRef(open);
  shown.current = open;
  // Shut out: gone in the same moment, the review and what the last change said included.
  const [seen, setSeen] = useState(cut);
  if (seen !== cut) {
    setSeen(cut);
    if (cut) { setView(null); setSkills(null); setNamed(null); setTold(null); setStep(HOME); setLoading(false); setProblem(cut.problem); }
  }

  const load = useCallback(async (at: Place) => {
    const mine = ++turn.current;
    setLoading(true);
    const r = await client.look(at);
    if (mine !== turn.current) return;
    setLoading(false); setProblem(r.ok ? null : r.problem);
    if (r.ok) setView(r.value);
    else if (dropsView(r.problem) || r.problem.kind === "unavailable") { setView(null); setSkills(null); setStep(HOME); }
  }, [client]);
  // Only on opening. A place somebody goes to is read by `at`.
  useEffect(() => { if (open) void load(place); return () => { turn.current++; }; }, [open, load]);

  const go = (s: Step) => { setTold(null); setNamed(null); setStep(s); };
  const at = (p: Place) => { go(HOME); setPlace(p); setView(null); setProblem(null); void load(p); };
  // Closed, it keeps nothing of the desktop.
  const close = () => { turn.current++; onClose(); go(HOME); setView(null); setSkills(null); setProblem(null); setLoading(false); setPlace(start()); };
  const back = (): Step => (step.k === "ask" ? step.from : step.k === "item" ? { k: "part", part: step.part } : HOME);
  const lost = (p: ToolsProblem) => { if (dropsView(p) || p.kind === "unavailable") { setView(null); setSkills(null); setProblem(p); setStep(HOME); } };
  const no = (p: ToolsProblem) => { setTold({ tone: "warn", title: "Nothing was changed", body: sayToolsProblem(p, desktop) }); lost(p); };
  const review = (change: Change) => { const from = step; setTold(null); run(() => client.review(place, change), (r) => {
    if (!shown.current) return;
    if (r.ok) return go({ k: "ask", review: r.value, from });
    no(r.problem);
    if (r.problem.kind === "not_found" || r.problem.kind === "invalid") void load(place);
  }); };
  const apply = (r: Review, from: Step) => run(async () => {
    turn.current++; // A slower look from before may not land over what is read back.
    const o = await client.apply(r, { confirmed: true, ...(needsName(r.change) && named === r ? { anyServerNamed: r.change.server } : {}) });
    return { o, again: o.state === "stale" ? await client.review(r.asked, r.change) : null };
  }, ({ o, again }) => {
    // Also when the page was closed meanwhile: it is what somebody reads first when they open it again.
    setTold(sayTools(r, o, desktop));
    if (!shown.current) return;
    if (again?.ok) return setStep({ k: "ask", review: again.value, from });
    setStep(from);
    if (o.state === "refused") return no(o.problem);
    // Not read back: what is on screen is from before, and says so. Looking again is a tap.
    if (o.state === "unsure" && !o.now) { setProblem(o.problem ?? null); if (o.problem) lost(o.problem); return; }
    // A share, a tool or a skill is read back for the whole desktop, which may not be the place on screen.
    if (o.state !== "stale" && o.now && (r.change.do === "rule" || place.level === "machine")) { setView(o.now); setProblem(null); } else void load(place);
  });

  const off = problem?.kind === "unavailable" && problem.why === "experimental_off";
  // Only rules have a place. The rest would mislead with a project's name over it.
  const part = step.k === "part" || step.k === "item" ? step.part : step.k === "ask" ? (step.review.change.do === "rule" ? "rules" : "servers") : null;
  const placed = view ? sayPlace(view.place) : place.level === "chat" ? `Chat "${line(place.chat.title, 120) || "Untitled"}"` : place.level === "project" ? "A project" : "The whole desktop";
  const where = part && part !== "rules" ? "The whole desktop" : placed;
  const asked = step.k === "ask" ? askTools(step.review, desktop) : null;
  const title = asked?.title ?? (step.k === "part" ? PARTS[step.part].title : step.k === "item" ? itemName(view, step) : step.k === "place" ? "Where rules count" : step.k === "names" ? "Claude's skills" : "Agent Tools");
  const stepId = step.k === "item" ? `${step.part} ${step.id}` : step.k === "part" ? step.part : step.k;
  const waits = busy || loading;

  return (
    <Page open={open} title={title} on={`On ${desktop}. ${where}`} step={stepId} onBack={step.k === "home" ? undefined : () => go(back())} onClose={close}>
      {told && <Outcome told={told} action={told.tone === "warn" && !!view && !problem && step.k !== "ask" ? <Button label="Look again" disabled={waits} onPress={() => void load(place)} /> : undefined} />}
      {problem && step.k !== "names" && <Outcome told={{ tone: "warn", title: view ? "This may be old" : "Can't show this", body: sayToolsProblem(problem, desktop) }}
        action={<Button label="Look again" disabled={waits} onPress={() => void load(place)} />} />}
      {loading && <Note>{`Asking ${desktop}…`}</Note>}

      {/* A project or chat that is gone, or runs elsewhere, isn't the end of the page. */}
      {!view && problem && !off && place.level !== "machine" && !dropsView(problem) && <View style={{ paddingTop: 8 }}><Button label="Show the whole desktop instead" disabled={waits} onPress={() => at({ level: "machine" })} /></View>}
      {!view && off && step.k === "home" && (
        <View style={{ paddingTop: 14 }}><Group>
          <LinkRow first label="Claude's skills" sub="Only which there are" disabled={waits} onPress={() => run(() => client.skills(), (r) => { if (!shown.current) return; if (r.ok) { setSkills(r.value); go({ k: "names" }); } else no(r.problem); })} />
          {onPlugins && <LinkRow label="Plugins" sub="Only on the desktop" onPress={onPlugins} />}
        </Group></View>
      )}
      {step.k === "names" && skills && (
        <>
          {skills.length ? <Group>{skills.map((s) => <View key={s.id} style={{ paddingHorizontal: 10 }}><Note>{s.about ? `${s.name}: ${s.about}` : s.name}</Note></View>)}</Group> : <Note>{`Claude has no skills of its own on ${desktop}.`}</Note>}
          <OnTheDesktop steps={[ON_THE_DESKTOP.installSkill]} />
        </>
      )}

      {view && step.k === "home" && (
        <>
          <Label>{WHOLE}</Label>
          <Group>
            <LinkRow first label={PARTS.servers.title} sub={shareLine(view)} onPress={() => go({ k: "part", part: "servers" })} />
            <LinkRow label={PARTS.skills.title} sub={`${view.skills.filter((s) => s.on && !s.conflict).length} of ${view.skills.length} shared with other agents`} onPress={() => go({ k: "part", part: "skills" })} />
          </Group>
          <Label>Rules</Label>
          <Group>
            <LinkRow first label={sayPlace(view.place)} sub={sayReach(view.place)} disabled={waits} onPress={() => go({ k: "place" })} />
            <LinkRow label={PARTS.rules.title} sub={`${view.rules.filter((r) => r.on).length} of ${view.rules.length} on here`} onPress={() => go({ k: "part", part: "rules" })} />
          </Group>
          <Note>The nearest choice wins: a chat's, then its project's, then the desktop's.</Note>
          <Label>Only on the desktop</Label>
          <Group>
            <LinkRow first label={PARTS.tools.title} sub="Why, and where" onPress={() => go({ k: "part", part: "tools" })} />
            <LinkRow label={PARTS.hooks.title} sub="Why, and where" onPress={() => go({ k: "part", part: "hooks" })} />
            {onPlugins && <LinkRow label="Plugins" sub="Why, and where" onPress={onPlugins} />}
          </Group>
          <Note>{`Agents on ${desktop}: ${names(view.agents.map((a) => a.label))}.`}</Note>
        </>
      )}
      {view && step.k === "place" && (
        <>
          <Note>A rule at a nearer place wins over a wider one. Servers and skills are switched for the whole desktop, whatever you pick here.</Note>
          <Group radio label="Where rules count">
            <PickRow first label="The whole desktop" sub="Every project and chat" on={place.level === "machine"} disabled={waits} onPress={() => at({ level: "machine" })} />
            {view.projects.map((p) => <PickRow key={p.key} label={p.name} sub="One project" on={place.level === "project" && place.project === p.key} disabled={waits} onPress={() => at({ level: "project", project: p.key })} />)}
            {chat && <PickRow label={line(chat.title, 120) || "Untitled"} sub="Only this chat, to look at" on={place.level === "chat"} disabled={waits} onPress={() => { if (place.level !== "chat") at({ level: "chat", chat }); }} />}
          </Group>
          {!chat && <Note>To see one chat's rules, open Agent Tools from that chat.</Note>}
        </>
      )}
      {view && step.k === "part" && <PartList view={view} part={step.part} onOpen={(id) => go({ k: "item", part: step.part, id })} />}
      {view && step.k === "item" && <Item view={view} part={step.part} id={step.id} busy={waits} desktop={desktop} onReview={review} />}
      {step.k === "ask" && asked && <Ask asked={asked} busy={busy} first={named === step.review} onFirst={() => setNamed(named === step.review ? null : step.review)} onYes={() => apply(step.review, step.from)} onNo={() => go(step.from)} />}
    </Page>
  );
}

const shareLine = (v: ToolsView): string => { const n = v.servers.filter((s) => Object.values(s.shared).some(Boolean)).length; return v.servers.length ? `${n} of ${v.servers.length} shared with another agent` : "None is set up there"; };
function itemName(v: ToolsView | null, s: { part: Part; id: string }): string {
  if (s.part === "rules") return v?.rules.find((r) => r.id === s.id)?.name ?? "Gone";
  if (s.part === "skills") return line(v?.skills.find((x) => `${x.home} ${x.key}` === s.id)?.name ?? "Gone");
  return line(s.id);
}
const brief = (v: ToolsView, s: Server): string => {
  const who = (on: boolean) => names(v.agents.filter((a) => s.shared[a.id] === on).map((a) => a.label));
  return [who(true) && `Shared with: ${who(true)}`, who(false) && `Not with: ${who(false)}`].filter(Boolean).join(". ") || "No other agent there";
};

function PartList({ view, part, onOpen }: { view: ToolsView; part: Part; onOpen: (id: string) => void }) {
  const p = PARTS[part], groups = [...new Set(view.rules.map((r) => r.group))];
  const agentOf = (id: string) => view.agents.find((a) => a.id === id)?.label ?? id;
  return (
    <>
      <Note>{p.about}</Note>
      {part === "servers" && (view.servers.length ? <Group>{view.servers.map((s, i) => <LinkRow key={s.name} first={!i} label={line(s.name)} sub={`Set up in ${agentOf(s.home)}. ${brief(view, s)}`} onPress={() => onOpen(s.name)} />)}</Group> : <Note>No agent there has a server that can be shared. One in a project's own files doesn't show here.</Note>)}
      {part === "skills" && (view.skills.length ? <Group>{view.skills.map((s, i) => <LinkRow key={`${s.home} ${s.key}`} first={!i} label={line(s.name)} sub={s.claudeOnly ? "Written for Claude" : undefined} mark={s.conflict ? "Can't be shared" : s.on ? "Shared" : "Not shared"} onPress={() => onOpen(`${s.home} ${s.key}`)} />)}</Group> : <Note>There are no skills of your own there.</Note>)}
      {part === "rules" && groups.map((g) => <View key={g}><Label>{g}</Label><Group>{view.rules.filter((r) => r.group === g).map((r, i) => <LinkRow key={r.id} first={!i} label={r.name} sub={r.about} mark={sayRule(r)} onPress={() => onOpen(r.id)} />)}</Group></View>)}
      <OnTheDesktop steps={p.there} />
    </>
  );
}

function Item({ view, part, id, busy, desktop, onReview }: { view: ToolsView; part: Part; id: string; busy: boolean; desktop: string; onReview: (c: Change) => void }) {
  const level = view.place.level, gone = <Note>{`That isn't on ${desktop} any more.`}</Note>;
  if (part === "skills") {
    const s = view.skills.find((x) => `${x.home} ${x.key}` === id);
    if (!s) return gone;
    return (
      <>
        <Note>{`One of your own skills, kept with ${s.home === "claude" ? "Claude" : "the other agents"}.${s.claudeOnly ? " It was written for Claude, so it is shared only when somebody says so." : ""}`}</Note>
        {s.conflict ? <Note>It can't be shared: another skill already has that name on the other side. Rename one of them on the desktop.</Note> : (
          <Group><PickRow first kind="switch" label={`Share with ${s.home === "claude" ? "the other agents" : "Claude"}`} sub={WHOLE} on={s.on} disabled={busy} onPress={() => onReview({ do: "skill", key: s.key, on: !s.on })} /></Group>
        )}
      </>
    );
  }
  if (part === "rules") {
    const r = view.rules.find((x) => x.id === id);
    if (!r) return gone;
    const here = r.by === level ? r.on : null, others = notReached(r, view.agents), pick = (on: boolean | null) => { if (on !== here) onReview({ do: "rule", id: r.id, on }); };
    // Asked of the client's own rule, so no control stands here that it would refuse.
    const block = { do: "rule", id: r.id, on: true, mode: "block" } as const, off = ruleStays(level, { do: "rule", id: r.id, on: false }, r), clear = ruleStays(level, { do: "rule", id: r.id, on: null }, r);
    const strict = r.fields.mode !== undefined && !ruleStays(level, block, r), stays = off ?? clear;
    return (
      <>
        <Note>{r.about}</Note>
        <Note>{`Now: ${sayRule(r)}${others ? ` It does nothing for ${others}.` : ""}`}</Note>
        <Label>{sayPlace(view.place)}</Label>
        {!off && (
          <Group radio label={r.name}>
            <PickRow first label="On" on={here === true} disabled={busy} onPress={() => pick(true)} />
            <PickRow label="Off" on={here === false} disabled={busy} onPress={() => pick(false)} />
            {!clear && <PickRow label="Follow the desktop" sub={here === null ? sayRule(r) : undefined} on={here === null} disabled={busy} onPress={() => pick(null)} />}
          </Group>
        )}
        {!off && clear && here === null && <Note>Nobody picked for the desktop yet.</Note>}
        {strict && (here === true && r.fields.mode === "block" ? <Note>It is on here and blocks, which is the strictest.</Note>
          : <View style={{ paddingVertical: 6 }}><Button label="Turn on here, and block" disabled={busy} onPress={() => onReview(block)} /></View>)}
        {off && !strict && <Note>This phone only shows it. Why, and where to change it, is below.</Note>}
        {r.fields.paths && <Note>{r.fields.paths.length ? `Paths: ${r.fields.paths.map((p) => line(p)).join(", ")}` : "It has no paths, so it protects nothing."}</Note>}
        {r.fields.times !== undefined && <Note>{`After ${count(r.fields.times, "failure")} in a row.`}</Note>}
        {stays && <OnTheDesktop steps={[RULE_STAYS[stays]]} />}
      </>
    );
  }
  const s = view.servers.find((x) => x.name === id);
  if (!s) return gone;
  const sensitive = s.tools?.filter((t) => t.sensitive) ?? [], allowed = sensitive.filter((t) => t.on), others = (s.tools?.length ?? 0) - sensitive.length, home = view.agents.find((a) => a.id === s.home)?.label ?? s.home;
  const theirs = view.agents.filter((a) => s.shared[a.id] !== undefined);
  return (
    <>
      <Note>{`${s.remote ? "A remote server" : `A program on ${desktop}`}, set up in ${home}. ${s.recognised ? "Mystical recognises it, so it is shared unless somebody says no." : "Mystical doesn't recognise it, so it is shared only when somebody says so."}${s.holdsKey ? " It has a key of its own." : ""}${s.remote && s.signedIn ? " Somebody signed in to it there." : ""}${s.needsLogin ? " It can't be used until somebody signs in there." : ""}`}</Note>
      <Note>What it runs isn't shown here. The name is somebody's own word, and no proof of what it does. Choices here go by that name, also for another server called the same.</Note>
      {theirs.length > 0 && (
        <>
          <Label>{WHOLE}</Label>
          <Group>{theirs.map((a, i) => <PickRow key={a.id} first={!i} kind="switch" label={`Share with ${a.label}`} sub={s.shared[a.id] ? "Shared" : "Not shared"} on={s.shared[a.id]!} disabled={busy} onPress={() => onReview({ do: "share", server: s.name, agent: a.id, on: !s.shared[a.id] })} />)}</Group>
        </>
      )}
      <Label>Its tools that are held back</Label>
      {!s.tools ? <Note>{`${desktop} hasn't listed its tools yet, and would have to start it for that. Until then, a tool whose name says that it can reveal a secret or change something stays held back when an agent calls it.`}</Note>
        : sensitive.length ? (
          <>
            <Note>Their names say that they can reveal a secret, or change something. A choice counts for every agent, project and chat.</Note>
            {allowed.length > 0 && <Group>{allowed.map((t, i) => <PickRow key={t.name} first={!i} kind="switch" label={line(t.name)} sub="Allowed for every agent. Tap to hold it back" on disabled={busy} onPress={() => onReview({ do: "held", server: s.name, tool: t.name, on: false })} />)}</Group>}
            {allowed.length < sensitive.length && <Note>{`Held back: ${names(sensitive.filter((t) => !t.on).map((t) => line(t.name)))}.`}</Note>}
          </>
        ) : <Note>None by its name. That is no proof that they are harmless.</Note>}
      {others > 0 && <Note>{`${count(others, "other tool")} can be called by every agent it is shared with.`}</Note>}
      <OnTheDesktop steps={[ON_THE_DESKTOP.nearer, ON_THE_DESKTOP.clearShare, ON_THE_DESKTOP.allowTool]} />
    </>
  );
}
