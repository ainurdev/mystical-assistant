/* The agent profiles of one desktop: what there is, what new chats start on, and every change
   behind a page that says what it does. */
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { agentName, askChange, describe, loginName, modeView, sayModeView, sayOutcome, sayProfileProblem, type AgentProfile, type Change, type ProfileList, type ProfileProblem, type ProfilesClient, type Review, type Told } from "../../../shared/profiles/index.ts";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Ask, LinkRow, Note, Outcome, Page, useAct } from "./parts";
import { ProfileForm } from "./ProfileForm";

export interface ProfilesPageProps {
  client: ProfilesClient;
  /** What to call it, with what sets it apart from another of the same name: tellApart(). */
  desktop: string;
  open: boolean; onClose: () => void;
  /** These chats may run in something else now, also after an answer that was lost. Read their mode again before anything is sent there. */
  onTouched?: (at: { nodeId: string; chatIds: string[] }) => void;
}
type Step = { k: "list" } | { k: "one"; id: string } | { k: "form"; was: AgentProfile | null } | { k: "project"; key: string } | { k: "ask"; review: Review; from: Step };

/** Everything on it belongs to one desktop, so another one starts afresh. */
export function ProfilesPage(p: ProfilesPageProps) { return <Profiles key={p.client.nodeId} {...p} />; }

function Profiles({ client, desktop, open, onClose, onTouched }: ProfilesPageProps) {
  const [list, setList] = useState<ProfileList | null>(null), [problem, setProblem] = useState<ProfileProblem | null>(null), [step, setStep] = useState<Step>({ k: "list" }), [told, setTold] = useState<Told | null>(null);
  const { busy, run } = useAct(), turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current, r = await client.list();
    if (mine !== turn.current) return;
    if (r.ok) setList(r.value);
    setProblem(r.ok ? null : r.problem);
  }, [client]);
  useEffect(() => { if (open) void load(); return () => { turn.current++; }; }, [open, load]);

  const back = (): Step => (step.k === "ask" ? step.from : { k: "list" });
  const go = (s: Step) => { setTold(null); setStep(s); };
  const close = () => { onClose(); go({ k: "list" }); };
  const wrong = (p: ProfileProblem) => { setTold({ tone: "warn", title: "Nothing was changed", body: sayProfileProblem(p, desktop) }); };
  const review = (change: Change, from: Step = step) => run(() => client.review(change), (r) => {
    if (r.ok) return go({ k: "ask", review: r.value, from });
    wrong(r.problem);
    // What was on screen isn't there any more: back to what is.
    if (r.problem.kind === "conflict" || r.problem.kind === "not_found") { setStep({ k: "list" }); void load(); }
    if (r.problem.kind === "access") void load();
  });
  const apply = (r: Review, from: Step) => run(async () => {
    const o = await client.apply(r, { confirmed: true });
    // Told also when this page has been closed meanwhile.
    if (o.state !== "stale" && o.state !== "refused" && r.chats.length) onTouched?.({ nodeId: r.nodeId, chatIds: r.chats.map((c) => c.id) });
    return { o, again: o.state === "stale" ? await client.review(r.change) : null };
  }, ({ o, again }) => {
    setTold(sayOutcome(r, o, desktop));
    if (again?.ok) return setStep({ k: "ask", review: again.value, from });
    if (again && !again.ok) wrong(again.problem);
    setStep(o.state === "refused" ? from : { k: "list" });
    if ((o.state === "done" || o.state === "other" || o.state === "unsure") && o.now) { turn.current++; setList(o.now); setProblem(null); } else void load();
  });

  const may = list?.rights.level === "admin", one = step.k === "one" ? list?.profiles.find((p) => p.id === step.id) : undefined;
  const nameOf = (id: string | null | undefined) => list?.profiles.find((p) => p.id === id)?.name;
  const own = (key: string) => nameOf(list?.projectDefaults[key]);
  const follows = list?.default === undefined ? "a default this desktop doesn't tell" : nameOf(list.default) ?? "no profile";
  const place = step.k === "project" ? list?.projects.find((p) => p.key === step.key) : undefined;
  const asked = step.k === "ask" ? askChange(step.review, desktop) : null;
  const title = asked?.title ?? (step.k === "form" ? (step.was ? `Change "${step.was.name}"` : "New profile") : step.k === "one" ? one?.name ?? "Gone" : step.k === "project" ? `New chats in ${place?.name ?? step.key}` : "Agent profiles");
  const mode = (p: AgentProfile) => modeView(p.agent, p.mode, !!p.mode);

  return (
    <Page open={open} title={title} on={`On ${desktop}`} step={step.k === "one" ? step.id : step.k === "project" ? step.key : step.k} onBack={step.k === "list" ? undefined : () => go(back())} onClose={close}>
      {told && <Outcome told={told} />}
      {problem && <Outcome told={{ tone: "warn", title: list ? "This list may be old" : "Can't show the profiles", body: sayProfileProblem(problem, desktop) }}
        action={problem.kind !== "unavailable" && <Button label="Look again" onPress={() => void load()} />} />}
      {!list && !problem && <Note>{`Asking ${desktop}…`}</Note>}
      {list && step.k === "list" && (
        <>
          <Note>A profile is an agent, its login and how it runs. A chat follows its profile: change the profile, and the chat changes from its next turn.</Note>
          {!may && <Note>{`This phone may look at the profiles on ${desktop}. To change them it needs full access, which someone can give it there, under Paired devices.`}</Note>}
          {list.agents.concat(list.profiles.filter((p) => !list.agents.some((a) => a.id === p.agent)).map((p) => ({ id: p.agent, label: p.agent })))
            .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i && list.profiles.some((p) => p.agent === a.id)).map((a) => (
              <View key={a.id}>
                <Label>{a.label}</Label>
                <Group>{list.profiles.filter((p) => p.agent === a.id).map((p, i) => (
                  <LinkRow key={p.id} first={!i} label={p.name} sub={describe(p, list, mode(p))} mark={p.id === list.default ? "New chats start on this" : undefined} onPress={() => go({ k: "one", id: p.id })} />
                ))}</Group>
              </View>
            ))}
          {!list.profiles.length && <Note>{`There are no profiles on ${desktop} yet. New chats start without one, in the mode its owner set.`}</Note>}
          {may && <View style={{ paddingTop: 14 }}><Button primary label="New profile" onPress={() => go({ k: "form", was: null })} /></View>}
          <Label>What new chats start on, by project</Label>
          <Group>{list.projects.map((p, i) => <LinkRow key={p.key} first={!i} label={p.name} sub={own(p.key) ?? `Follows ${desktop}: ${follows}`} disabled={!may || !list.profiles.length} onPress={() => go({ k: "project", key: p.key })} />)}</Group>
        </>
      )}
      {list && step.k === "one" && (one ? (
        <>
          <Note>{`${agentName(list, one.agent)}, ${loginName(one.agent, one.account).toLowerCase()}`}</Note>
          <Note>{`Permissions: ${one.mode ? sayModeView(mode(one), desktop) : `not set. ${desktop}'s own stands in, and that can be one that asks nothing.`}`}</Note>
          <Note>{`Model: ${one.model || "the agent's own"}. Effort: ${one.effort || "the agent's own"}.`}</Note>
          {(!!one.style || !!one.tools?.length) && <Note>{`Also set on ${desktop}: ${[one.style && `the output style ${one.style}`, one.tools?.length && `${one.tools.length} ${one.tools.length === 1 ? "tool" : "tools"} switched off`].filter(Boolean).join(", ")}. An edit from here leaves that.`}</Note>}
          {one.id === list.default && <Note>{`New chats on ${desktop} start on it, where a project has none of its own.`}</Note>}
          {may && (
            <View style={{ gap: 8, paddingTop: 14 }}>
              <Button primary label="Change it" disabled={busy} onPress={() => go({ k: "form", was: one })} />
              {one.id !== list.default && <Button label="Start all new chats on it" disabled={busy} onPress={() => review({ do: "default", to: one })} />}
              <Button label="Remove it" disabled={busy} onPress={() => review({ do: "remove", was: one })} />
            </View>
          )}
        </>
      ) : <Note>{`That profile isn't on ${desktop} any more.`}</Note>)}
      {/* It stays, hidden, under its own review, so going back finds what was filled in. */}
      {list && may && (step.k === "form" || (step.k === "ask" && step.from.k === "form")) && (
        <View style={step.k === "form" ? undefined : { display: "none" }}>
          <ProfileForm client={client} desktop={desktop} list={list} was={step.k === "form" ? step.was : (step.from as Extract<Step, { k: "form" }>).was} busy={busy} onReview={(c) => review(c)} />
        </View>
      )}
      {list && step.k === "project" && (
        <>
          <Note>Only for chats that are started from now on. The ones there keep what they have.</Note>
          <Group radio label={title}>
            <PickRow first label={`Follow ${desktop}`} sub={`Now: ${follows}`} on={!own(step.key)} disabled={busy || !may} onPress={() => { if (own(step.key)) review({ do: "project", project: step.key, to: null }); }} />
            {list.profiles.map((p) => <PickRow key={p.id} label={p.name} sub={describe(p, list, mode(p))} on={list.projectDefaults[step.key] === p.id} disabled={busy || !may} onPress={() => { if (list.projectDefaults[step.key] !== p.id) review({ do: "project", project: step.key, to: p }); }} />)}
          </Group>
        </>
      )}
      {step.k === "ask" && asked && <Ask asked={asked} busy={busy} onYes={() => apply(step.review, step.from)} onNo={() => go(step.from)} />}
    </Page>
  );
}
