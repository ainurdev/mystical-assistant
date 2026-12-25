/* One desktop's projects and workspaces, for the sheet the sidebar opens on a desktop. That sheet
   leaves the scrolling to its body, so `DesktopPanel` has it; the two parts have none.

   Which workspace the phone shows is the sidebar's own pick (SidebarPrefs) and changes nothing
   here. What is here changes the desktop, so it says so and asks first. */
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { projectRights, sayProjectProblem, WORKSPACE_NAME_MAX, type NewProject as Ask, type ProjectInfo, type ProjectsClient, type WorkspaceInfo } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Button, Group, Label, PickRow, Tap, Txt, Icon, useLook } from "../sidebar";
import { Confirm, Field, Note, Page, Path, Trouble, useAct, useRead } from "./parts";

export interface DesktopProps { client: ProjectsClient; level: Level; desktop: string }

const SHOWN = 8;

/** For the shell's `machine` slot. `children` go on top: the connection, say. */
export function DesktopPanel({ children, onChoose, onChanged, ...p }: DesktopProps & { children?: ReactNode; onChoose: (project: ProjectInfo) => void; onChanged: () => void }) {
  const inset = useSafeAreaInsets();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flexShrink: 1, flexGrow: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}>
      {children}
      <DesktopProjects {...p} onChoose={onChoose} onMade={onChanged} />
      <DesktopWorkspaces {...p} onChanged={onChanged} />
    </ScrollView>
  );
}

function Row({ first, label, sub, onPress }: { first: boolean; label: string; sub?: string; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={sub ? `${label}, ${sub}` : label} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 2 }}><Txt w="500" color={c.txh}>{label}</Txt>{!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}</View>
      <Icon name="chevron-right" size={18} />
    </Tap>
  );
}

/** Its projects, to choose one, and a new one. `onMade`: read the sidebar's lists again. */
export function DesktopProjects(p: DesktopProps & { onChoose: (project: ProjectInfo) => void; onMade: (key: string) => void }) {
  return <Projects key={p.client.nodeId} {...p} />;
}
function Projects({ client, level, desktop, onChoose, onMade }: DesktopProps & { onChoose: (project: ProjectInfo) => void; onMade: (key: string) => void }) {
  const list = useRead(client.nodeId, () => client.projects()), [find, setFind] = useState(""), [making, setMaking] = useState(false), [said, setSaid] = useState("");
  const q = find.trim().toLowerCase(), all = list.value?.projects ?? [];
  const found = all.filter((x) => (q ? `${x.name}\n${x.key}`.toLowerCase().includes(q) : !x.hidden)), shown = found.slice(0, SHOWN);
  return (
    <View>
      <Label>{`Projects on ${desktop}`}</Label>
      {list.problem && <Trouble problem={list.problem} desktop={desktop} onRetry={() => void list.reload()} />}
      {!list.value && list.loading && <Note>{`Asking ${desktop}…`}</Note>}
      {all.length > SHOWN && <View style={{ paddingBottom: 10 }}><Field code label="Find a project" value={find} onChange={setFind} /></View>}
      {shown.length > 0 && <Group>{shown.map((x, i) => <Row key={x.key} first={!i} label={x.name} sub={x.hidden ? `${x.path} (hidden there)` : x.path} onPress={() => onChoose(x)} />)}</Group>}
      {list.value && !shown.length && <Note>{q ? "No project matches that." : `${desktop} has no projects yet.`}</Note>}
      {found.length > SHOWN && <Note>{`${found.length - SHOWN} more. Type a name to find one.`}</Note>}
      {!!said && <Note say>{said}</Note>}
      {projectRights(level).createProject
        ? <View style={{ paddingTop: 12, alignItems: "flex-start" }}><Button label="New project" onPress={() => { setSaid(""); setMaking(true); }} /></View>
        : <Note>{`This phone's access on ${desktop} is "${level}". Making a project needs "work".`}</Note>}
      <Page open={making} title="New project" on={`On ${desktop}`} onClose={() => { setMaking(false); void list.reload(); }}>
        <NewProject client={client} desktop={desktop} onMade={(key, name, notes) => { setMaking(false); setSaid([`${name} is on ${desktop} now.`, ...notes].join(" ")); void list.reload(); onMade(key); }} />
      </Page>
    </View>
  );
}

const KINDS: { k: Ask["kind"]; label: string; sub: string }[] = [
  { k: "new", label: "Empty project", sub: "A new folder with a git repository" },
  { k: "folder", label: "Folder on that desktop", sub: "One that is there already" },
  { k: "clone", label: "Clone a repository", sub: "With that desktop's own logins" },
  { k: "chat", label: "Place to talk", sub: "No code" },
];

function NewProject({ client, desktop, onMade }: { client: ProjectsClient; desktop: string; onMade: (key: string, name: string, notes: string[]) => void }) {
  const [kind, setKind] = useState<Ask["kind"]>("new"), [name, setName] = useState(""), [path, setPath] = useState(""), [url, setUrl] = useState(""), [error, setError] = useState("");
  // The notices, with the very request they are about.
  const [plan, setPlan] = useState<{ ask: Ask; path: string; notices: { kind: string; text: string }[] } | null>(null);
  const [dir, setDir] = useState("/"), folder = useRead(kind === "folder" ? dir : null, () => client.browse(dir)), { busy, run } = useAct();
  const ask: Ask = kind === "folder" ? { kind, path } : kind === "clone" ? { kind, url, ...(name.trim() ? { name } : {}) } : { kind, name };
  const ready = !busy && !!(kind === "folder" ? path : kind === "clone" ? url : name).trim();
  const go = (what: Ask, agreed?: typeof plan) => run(() => client.createProject(what, agreed?.notices as never), (r) => {
    setPlan(null); setError("");
    if (!r.ok) setError(sayProjectProblem(r.problem, desktop));
    else if (r.value.state === "confirm") setPlan({ ask: what, path: r.value.path, notices: r.value.notices });
    else onMade(r.value.project.key, r.value.project.name, r.value.notes);
  });
  const edit = (set: (s: string) => void) => (s: string) => { set(s); setError(""); };
  if (plan) {
    return (
      <Confirm title={`Add this folder on ${desktop}?`} yes="Add it" no="Go back" busy={busy} onNo={() => setPlan(null)} onYes={() => go(plan.ask, plan)}>
        <Path>{plan.path}</Path>
        {plan.notices.map((n) => <Note key={n.kind}>{n.text}</Note>)}
      </Confirm>
    );
  }
  return (
    <View>
      <Label>What kind</Label>
      <Group radio label="What kind">{KINDS.map((x, i) => <PickRow key={x.k} first={!i} label={x.label} sub={x.sub} on={kind === x.k} disabled={busy} onPress={() => { setKind(x.k); setError(""); }} />)}</Group>
      {kind === "folder" && <Field code label="Folder" hint="labs/drafts or /srv/site" value={path} onChange={edit(setPath)} disabled={busy} />}
      {kind === "clone" && <Field code label="Repository" hint="owner/repo or https://…" value={url} onChange={edit(setUrl)} disabled={busy} />}
      {kind !== "folder" && <Field label={kind === "clone" ? "Name (optional)" : "Name"} value={name} onChange={edit(setName)} disabled={busy} />}
      {kind === "folder" && (
        <View>
          <Label>{`Projects folder${dir === "/" ? "" : dir}`}</Label>
          {folder.problem && <Trouble problem={folder.problem} desktop={desktop} onRetry={() => (dir === "/" ? void folder.reload() : setDir("/"))} />}
          {folder.value && (
            <Group>
              {folder.value.up && <Row first label="Up one folder" onPress={() => { const up = folder.value!.up!; setDir(up); setPath(up.slice(1)); }} />}
              {folder.value.folders.map((f, i) => <Row key={f.key} first={!i && !folder.value!.up} label={f.name} sub={f.project ? "A project already" : undefined} onPress={() => { setDir(f.key); setPath(f.key.slice(1)); setError(""); }} />)}
            </Group>
          )}
          {folder.value && !folder.value.folders.length && <Note>No folders in here.</Note>}
        </View>
      )}
      {!!error && <Note say tone="bad">{error}</Note>}
      {busy && kind === "clone" && <Note>Cloning can take a few minutes.</Note>}
      <View style={{ paddingTop: 16, alignItems: "flex-start" }}><Button primary label={busy ? "Asking the desktop…" : `Make it on ${desktop}`} disabled={!ready} onPress={() => go(ask)} /></View>
    </View>
  );
}

/** Its workspaces, which one it opens on, and a new one. All of it needs admin. */
export function DesktopWorkspaces(p: DesktopProps & { onChanged: () => void }) {
  return projectRights(p.level).workspaces ? <Spaces key={p.client.nodeId} {...p} /> : (
    <View><Label>{`Workspaces on ${p.desktop}`}</Label><Note>{`This phone's access on ${p.desktop} is "${p.level}". Seeing and changing its workspaces needs "admin". Until then every project lists together.`}</Note></View>
  );
}
function Spaces({ client, desktop, onChanged }: DesktopProps & { onChanged: () => void }) {
  const set = useRead(client.nodeId, () => client.workspaces()), { busy, run } = useAct();
  const [to, setTo] = useState<WorkspaceInfo | null>(null), [name, setName] = useState(""), [making, setMaking] = useState(false), [sure, setSure] = useState<string | null>(null), [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const all = set.value, tidy = name.trim().replace(/\s+/g, " ");
  const done = (r: { ok: true } | { ok: false; problem: Parameters<typeof sayProjectProblem>[0] }, text: string) => {
    setTo(null); setSure(null); setSaid(r.ok ? { bad: false, text } : { bad: true, text: sayProjectProblem(r.problem, desktop) });
    if (r.ok) { setMaking(false); setName(""); }
    void set.reload(); onChanged();
  };
  return (
    <View>
      <Label>{`Workspaces on ${desktop}`}</Label>
      <Note>{`What you change here changes ${desktop}. To look at another workspace on this phone, use the switcher on top of the sidebar.`}</Note>
      {set.problem && <Trouble problem={set.problem} desktop={desktop} onRetry={() => void set.reload()} />}
      {!all && set.loading && <Note>{`Asking ${desktop}…`}</Note>}
      {all && (
        <Group radio label={`${desktop} opens on`}>
          {all.workspaces.map((w, i) => <PickRow key={w.id} first={!i} label={w.name} sub={w.id === all.opensOn ? `${desktop} opens here` : undefined} on={w.id === all.opensOn} disabled={busy}
            onPress={() => { setSaid(null); setSure(null); setTo(w.id === all.opensOn ? null : w); }} />)}
        </Group>
      )}
      {to && (
        <Confirm title={`Make ${desktop} open on ${to.name}?`} yes={`Change ${desktop}`} no="Leave it" busy={busy} onNo={() => setTo(null)} onYes={() => run(() => client.openDesktopOn(to, { confirmed: true }), (r) => done(r, `${desktop} opens on ${to.name} from its next window.`))}>
          <Note>Its next window opens there. Windows that are open now stay as they are.</Note>
        </Confirm>
      )}
      {said && <Note say tone={said.bad ? "bad" : "quiet"}>{said.text}</Note>}
      {all && !making && <View style={{ paddingTop: 12, alignItems: "flex-start" }}><Button label="New workspace" disabled={busy} onPress={() => { setTo(null); setSaid(null); setMaking(true); }} /></View>}
      {all && making && (
        <View>
          <Field label="Name" value={name} onChange={(s) => { setName(s.slice(0, WORKSPACE_NAME_MAX)); setSure(null); }} disabled={busy} />
          {sure === null ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
              <Button label="Cancel" onPress={() => { setMaking(false); setName(""); }} />
              <Button primary label="Next" disabled={!tidy} onPress={() => { setSaid(null); setSure(tidy); }} />
            </View>
          ) : (
            <Confirm title={`Add ${sure} to ${desktop}?`} yes="Add workspace" no="Go back" busy={busy} onNo={() => setSure(null)} onYes={() => run(() => client.createWorkspace(sure, all, { confirmed: true }), (r) => done(r, `${sure} is on ${desktop} now, with no projects yet.`))}>
              <Note>Everyone who uses that desktop sees it. Moving projects into it is done there.</Note>
            </Confirm>
          )}
        </View>
      )}
    </View>
  );
}
