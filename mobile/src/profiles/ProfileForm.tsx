/* A new profile, or one being changed. It sends nothing: it hands what was filled in to the review. */
import { useEffect, useState } from "react";
import { View } from "react-native";
import type { Choices, Option } from "../../../shared/node/index.ts";
import { agentName, badName, loginName, modeView, sayProfileProblem, type AgentProfile, type Change, type Fields, type ProfileList, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { askingModels } from "../controls/words.ts";
import { Button, Group, Label, PickRow } from "../sidebar";
import { Field, LinkRow, Note } from "./parts";

type Part = "account" | "mode" | "model" | "effort";

export function ProfileForm({ client, desktop, list, was, busy, onDirty, onReview }: {
  client: ProfilesClient; desktop: string; list: ProfileList; was: AgentProfile | null; busy: boolean; onReview: (c: Change) => void;
  /** Whether leaving now would lose something. False once it is gone, whatever took it away. Keep the function. */
  onDirty: (dirty: boolean) => void;
}) {
  const [agent, setAgent] = useState(was?.agent ?? "claude"), [name, setName] = useState(was?.name ?? ""), [typed, setTyped] = useState(false);
  // A new one has no mode until somebody chose, "not set" included.
  const [mode, setMode] = useState<string | null>(was ? was.mode : null);
  const [rest, setRest] = useState({ account: was?.account ?? "", model: was?.model ?? "", effort: was?.effort ?? "" });
  const [open, setOpen] = useState<Part | null>(was ? null : "mode");
  const [got, setGot] = useState<{ agent: string; choices: Choices | null; why: string | null } | null>(null);
  const { account } = rest;
  const dirty = agent !== (was?.agent ?? "claude") || name !== (was?.name ?? "") || mode !== (was ? was.mode : null) || account !== (was?.account ?? "") || rest.model !== (was?.model ?? "") || rest.effort !== (was?.effort ?? "");
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => {
    let on = true;
    void client.choices(agent, account).then((r) => { if (on) setGot({ agent, choices: r.ok ? r.value : null, why: r.ok ? null : r.problem.kind === "unavailable" && r.problem.why === "app" ? `This app doesn't read what this agent can be set to, because ${desktop} tells that only together with parts of saved keys. ${was ? "Its mode, model and effort are changed there." : `Make its profile on ${desktop}.`}` : sayProfileProblem(r.problem, desktop) }); });
    return () => { on = false; };
  }, [client, agent, account, desktop]);

  const choices = got?.agent === agent ? got.choices : null, who = agentName(list, agent), why = badName(name, list, was?.id);
  const pickAgent = (id: string) => { if (id !== agent) { setAgent(id); setMode(null); setRest({ account: "", model: "", effort: "" }); setOpen("mode"); } };
  const set = (part: Exclude<Part, "mode">, v: string) => { setRest((r) => ({ ...r, [part]: v })); setOpen(null); };
  /** What is set stays on offer, also when nobody lists it. */
  const offer = (xs: readonly Option[], now: string): Option[] => (now && !xs.some((x) => x.id === now) ? [{ id: now, label: `${now} (set now)` }, ...xs] : [...xs]);
  // Only logins some profile there names: asking the desktop for its accounts makes it start the agent.
  // Another agent keeps its chats under the login they ran on, so that one isn't changed afterwards.
  const logins = !was || agent === "claude" ? [...new Set(list.profiles.filter((p) => p.agent === agent && p.account).map((p) => p.account))].sort() : [];
  const view = (id: string) => modeView(agent, id, true, choices?.modes.find((m) => m.id === id)?.label);

  const part = (key: Part, label: string, value: string, options: Option[], now: string | null, pick: (id: string) => void, first: boolean, sub?: (id: string) => string | undefined) => (
    <View>
      <LinkRow first={first} label={label} sub={value} open={open === key} onPress={() => setOpen(open === key ? null : key)} />
      {open === key && <View accessibilityRole="radiogroup" accessibilityLabel={label}>{options.map((o) => <PickRow key={o.id} label={o.label} sub={sub?.(o.id)} on={o.id === now} onPress={() => pick(o.id)} />)}</View>}
    </View>
  );
  const ready = !busy && !why && mode !== null;
  const review = () => {
    if (mode === null) return;
    const fields: Fields = { name, mode, ...rest };
    onReview(was ? { do: "edit", was, fields } : { do: "create", agent, fields });
  };
  return (
    <View>
      <Field label="Name" value={name} onChange={(s) => { setName(s); setTyped(true); }} error={typed ? why : null} />
      {was ? <Note>{`Runs on ${who}. A profile keeps its agent: make a new one for another.`}</Note> : (
        <><Label>Agent</Label><Group radio label="Agent">{list.agents.map((a, i) => <PickRow key={a.id} first={!i} label={a.label} on={a.id === agent} onPress={() => pickAgent(a.id)} />)}</Group></>
      )}
      <Label>How it runs</Label>
      <Group>
        {part("mode", "Permissions", mode === null ? "Choose one" : mode ? view(mode).label : `Not set: ${desktop} decides, and this phone can't read what`,
          [...offer(choices?.modes ?? [], mode ?? ""), ...(was && !was.mode ? [{ id: "", label: "Not set" }] : [])], mode, (id) => { setMode(id); setOpen(null); }, true,
          (id) => (id ? view(id).text : `${desktop} decides. That can be a mode that asks nothing.`))}
        {part("model", "Model", (choices?.models.find((m) => m.id === rest.model)?.label ?? rest.model) || "The agent's own", [{ id: "", label: "The agent's own" }, ...offer(choices?.models ?? [], rest.model)], rest.model, (id) => set("model", id), false)}
        {part("effort", "Effort", rest.effort || "The agent's own", [{ id: "", label: "The agent's own" }, ...offer(choices?.efforts ?? [], rest.effort)], rest.effort, (id) => set("effort", id), false)}
        {logins.length > 0 && part("account", "Login", loginName(agent, account), ["", ...logins].map((id) => ({ id, label: loginName(agent, id) })), account, (id) => set("account", id), false)}
      </Group>
      {!got && <Note>{`Reading what ${who} can be set to…`}</Note>}
      {got?.agent === agent && !!got.why && <Note>{got.why}</Note>}
      {open === "model" && !!choices && <Note>{askingModels(desktop)}</Note>}
      <Note>{`Logins are added on ${desktop}, not here.${was && agent === "claude" ? " Its output style and tool switches stay as they are." : ""}`}</Note>
      <View style={{ paddingTop: 12 }}><Button primary label={busy ? "Reading what this changes…" : mode === null ? "Choose permissions first" : "Look at what this does"} disabled={!ready} onPress={review} /></View>
    </View>
  );
}
