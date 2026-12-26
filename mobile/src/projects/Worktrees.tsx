/* Worktrees of one project on one desktop: the form that makes one, and the pick beside Start. */
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { badBranch, projectRights, sayProjectProblem, type Checkout, type Checkouts, type ProjectsClient } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Button, Group, IconButton, Label, PickRow, Txt, useLook } from "../sidebar";
import { Field, Note, Page, Trouble, useAct, useRead } from "./parts";
import { nameOf, type Places } from "./places";

const SHOWN = 6;

function Branches({ label, names, value, onPick }: { label: string; names: string[]; value: string; onPick: (b: string) => void }) {
  const [find, setFind] = useState(""), q = find.trim().toLowerCase();
  const found = names.filter((b) => b.toLowerCase().includes(q)), shown = found.slice(0, SHOWN);
  if (!q && value && !shown.includes(value) && names.includes(value)) shown.unshift(value);
  return (
    <View>
      <Label>{label}</Label>
      {names.length > SHOWN && <View style={{ paddingBottom: 8 }}><Field code label="Find a branch" value={find} onChange={setFind} /></View>}
      {shown.length ? <Group radio label={label}>{shown.map((b, i) => <PickRow key={b} first={!i} label={b} on={b === value} onPress={() => onPick(b)} />)}</Group> : <Note>No branch like that.</Note>}
      {found.length > shown.length && <Note>{`${found.length - shown.length} more. Type a name to find one.`}</Note>}
    </View>
  );
}

/** Makes one worktree for one tap. Whatever comes back, the list is read again. */
export function NewWorktree({ client, desktop, list, onMade, onChanged, onCancel }: {
  client: ProjectsClient; desktop: string; list: Checkouts; onMade: (c: Checkout) => void; onChanged: () => void; onCancel: () => void;
}) {
  const [fresh, setFresh] = useState(true), [branch, setBranch] = useState(""), [from, setFrom] = useState(list.current || list.base), [old, setOld] = useState(""), [error, setError] = useState("");
  const { busy, run } = useAct();
  const open = new Set(list.checkouts.map((c) => c.branch)), free = list.branches.filter((b) => !open.has(b));
  const name = fresh ? branch.trim() : old, why = fresh && name ? badBranch(name) : null;
  const ready = !!name && !why && !busy && (!fresh || list.branches.includes(from));
  const make = () => run(() => client.createWorktree(fresh ? { project: list.project, branch: name, create: true, from } : { project: list.project, branch: name, create: false }), (r) => {
    if (r.ok) onMade(r.value.checkout); else setError(sayProjectProblem(r.problem, desktop));
    onChanged();
  });
  return (
    <View>
      <Label>New worktree</Label>
      <Group radio label="Branch">
        <PickRow first label="New branch" on={fresh} onPress={() => { setFresh(true); setError(""); }} />
        <PickRow label="A branch that is there" sub={free.length ? undefined : "Every branch is open already"} disabled={!free.length} on={!fresh} onPress={() => { setFresh(false); setError(""); }} />
      </Group>
      {fresh ? (
        <>
          <Field code label="Branch name" hint="fix/short-name" value={branch} onChange={(s) => { setBranch(s); setError(""); }} disabled={busy} />
          {why && <Note tone="bad">{why}</Note>}
          <Branches label="Start from" names={list.branches} value={from} onPick={setFrom} />
        </>
      ) : <Branches label="Branch" names={free} value={old} onPick={setOld} />}
      {!!error && <Note say tone="bad">{error}</Note>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
        <Button label="Cancel" disabled={busy} onPress={onCancel} />
        <Button primary label={busy ? "Making it…" : `Make it on ${desktop}`} disabled={!ready} onPress={make} />
      </View>
    </View>
  );
}

export const usePick = (places: Places, machine: string, project: string): Checkout | null => useSyncExternalStore(places.subscribe, () => places.get(machine, project));

interface ChoiceProps { client: ProjectsClient; level: Level; desktop: string; project: { id: string; name: string; talk?: true }; places: Places }

/** For the shell's `runOptions` slot. Nothing below work, nor for a place to talk: the sheet says where those work. */
export function WorktreeChoice(p: ChoiceProps) {
  return projectRights(p.level).worktrees && !p.project.talk ? <Choice key={`${p.client.nodeId}|${p.project.id}`} {...p} /> : null;
}

function Choice({ client, desktop, project, places }: ChoiceProps) {
  const { c } = useLook();
  const picked = usePick(places, client.nodeId, project.id), [open, setOpen] = useState(false), [making, setMaking] = useState(false);
  const list = useRead(open ? project.id : null, () => client.checkouts(project.id));
  const close = () => { setOpen(false); setMaking(false); };
  const take = (x: Checkout) => { places.pick(x); close(); };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
      {picked ? (
        <>
          <View style={{ flexShrink: 1, paddingLeft: 10 }}><Txt size={12.5} color={c.txd}>Instead, works in</Txt><Txt size={14} w="600" color={c.txb} lines={2}>{nameOf(picked)}</Txt></View>
          <IconButton icon="x" size={18} label={`Don't use ${nameOf(picked)}`} onPress={() => places.clear(client.nodeId, project.id)} />
        </>
      ) : <Button label="Pick a worktree" onPress={() => setOpen(true)} />}
      <Page open={open} title={`Where in ${project.name}`} on={`On ${desktop}`} onClose={close}>
        {list.problem && <Trouble problem={list.problem} desktop={desktop} onRetry={() => void list.reload()} />}
        {!list.value && list.loading && <Note>{`Asking ${desktop}…`}</Note>}
        {list.value && !list.value.repo && <Note>This project has no git repository, so it has no worktrees.</Note>}
        {list.value?.repo && (making
          ? <NewWorktree client={client} desktop={desktop} list={list.value} onMade={take} onChanged={() => void list.reload()} onCancel={() => setMaking(false)} />
          : <>
            <Label>Use one that is there</Label>
            <Group>
              {list.value.checkouts.map((x, i) => (
                <PickRow key={x.path} first={!i} on={false} disabled={!x.usable} label={x.main ? `Main checkout, on ${x.branch ?? "no branch"}` : x.branch ?? "On no branch"} sub={x.usable ? x.path : `${x.path}\nThat desktop doesn't let this phone work there.`} onPress={() => take(x)} />
              ))}
            </Group>
            <View style={{ paddingTop: 14, alignItems: "flex-start" }}><Button label="New worktree" onPress={() => setMaking(true)} /></View>
          </>)}
      </Page>
    </View>
  );
}
