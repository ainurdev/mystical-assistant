import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Plus, Sparkles, Trash2, Upload, Type } from "lucide-react";
import { askConfirm } from "../ui/Ask";
import { projectLogoUrl, type FolderRule, type Workspace, type WorkspaceDisplay } from "../../api";
import { projectMark } from "../../lib/surfaces";
import {
  DEFAULT_WS, saveNodeWorkspaces, saveWorkspaces as saveLocal, setNodeWorkspaceDisplay, setWorkspaceDisplay as setLocalDisplay,
  shrinkPicture, switchNodeWorkspace, switchWorkspace as switchLocal, useNodeWorkspaces, useWorkspaces, workspaceOf,
} from "../../lib/workspaces";
import { folderWorkspace } from "../../lib/folderrules";
import { ProjectTile } from "../ui/ProjectTile";
import type { ProjectGroup } from "./ProjectsPanel";
import { CARD, Row, Section } from "./SettingsModal";
import { WorkspaceAvatar } from "./WorkspaceButton";

/** SETTINGS → WORKSPACES: add, rename, picture and delete workspaces, and say
 *  which projects each holds (bridge/workspaces.py). Every change saves at
 *  once, the way the rest of this dialog does; the bridge's answer is what
 *  the page shows next, so a refused edit simply doesn't stick and says why.
 *
 *  An avatar's picture comes from the picker under it: any project's logo, or
 *  a file you upload. A logo is copied, not linked: the workspace keeps its
 *  picture if the project changes or loses its mark (projectmarks.py drops a
 *  logo nothing wears), and both go through the one upload path.
 *
 *  FOLDERS: rules for the repos outside your projects root (lib/folderrules):
 *  every one under ~/Work to one workspace, under ~/Personal to another, including
 *  repos added later. A project dragged on the board stays where it's dropped. */

const field: CSSProperties = {
  background: "var(--panel3)", border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)", outline: "none",
  color: "var(--txb)", fontFamily: "inherit", fontSize: "var(--t10)", letterSpacing: 0.5, padding: "6px 8px",
};
const iconBtn: CSSProperties = {
  appearance: "none", cursor: "pointer", flex: "none", display: "inline-flex", alignItems: "center", gap: 6,
  border: "1px solid color-mix(in srgb, var(--acc) 25%, transparent)", background: "transparent",
  color: "var(--txm)", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "5px 9px",
};

const plural = (n: number) => `${n} project${n === 1 ? "" : "s"}`;
const newId = () => "w-" + Math.random().toString(36).slice(2, 10).padEnd(8, "0");

/** `node`: a managed node's set, on SETTINGS' MACHINE menu: read and saved there, its
 *  SHOW this window's pick on that machine's sidebar; `groups` are then its projects. */
export function WorkspacesSettings({ groups, node }: { groups: ProjectGroup[]; node?: string | null }) {
  const here = useWorkspaces();
  const there = useNodeWorkspaces(node ?? null);
  const { set, cur } = node ? there : here;
  const saveWorkspaces = (ws: Workspace[], as: Record<string, string>, images?: Record<string, string>, fs?: FolderRule[]) =>
    node ? saveNodeWorkspaces(node, ws, as, images, fs) : saveLocal(ws, as, images, fs);
  const switchWorkspace = (id: string) => (node ? switchNodeWorkspace(node, id) : switchLocal(id));
  const setWorkspaceDisplay = (d: WorkspaceDisplay) => (node ? setNodeWorkspaceDisplay(node, d) : setLocalDisplay(d));
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [sure, setSure] = useState("");          // the workspace whose DELETE was pressed once
  const pickFor = useRef<string>("");
  const file = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState("");    // the workspace whose picture picker is open
  const list = set?.workspaces ?? [];
  const assign = set?.assign ?? {};

  async function save(ws: Workspace[], as: Record<string, string>, images?: Record<string, string>, fs?: FolderRule[]) {
    setErr("");
    try { await saveWorkspaces(ws, as, images, fs); return true; }
    catch (e) { setErr(e instanceof Error ? e.message : "couldn't save the workspaces"); return false; }
  }
  const rules = set?.folders ?? [];
  const saveRules = (fs: FolderRule[]) => save(list, assign, undefined, fs);
  const patch = (id: string, p: Partial<Workspace>) => save(list.map((w) => (w.id === id ? { ...w, ...p } : w)), assign);

  function add() {
    const w = { id: newId(), name: `Workspace ${list.length + 1}`, image: null };
    void save([...list, w], assign);
  }
  function drop(id: string) {
    if (sure !== id) { setSure(id); window.setTimeout(() => setSure((s) => (s === id ? "" : s)), 3000); return; }
    setSure("");
    void save(list.filter((w) => w.id !== id), assign);
  }
  async function picked(f: File | undefined) {
    const id = pickFor.current;
    if (!f || !id) return;
    try { await save(list, assign, { [id]: await shrinkPicture(f) }); }
    catch (e) { setErr(e instanceof Error ? e.message : "couldn't read that picture"); }
  }
  async function fromLogo(id: string, logo: string) {
    setPicking("");
    try {
      const r = await fetch(projectLogoUrl(logo));
      if (!r.ok) throw new Error("that logo couldn't be read");
      await save(list, assign, { [id]: await shrinkPicture(await r.blob()) });
    } catch (e) { setErr(e instanceof Error ? e.message : "couldn't use that logo"); }
  }
  // Every project logo once, named for the first project wearing it.
  const logos = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of [...groups].sort((a, b) => a.name.localeCompare(b.name))) {
      const m = projectMark(g.rel);
      if (m?.kind === "logo" && m.logo && !seen.has(m.logo)) seen.set(m.logo, g.name);
    }
    return [...seen].map(([logo, name]) => ({ logo, name }));
  }, [groups]);
  function move(key: string, to: string) {
    const next = { ...assign };
    if (to === DEFAULT_WS) delete next[key]; else next[key] = to;
    // Unassigned, a repo would fall back to its folder's rule: back to Default
    // takes a rule of its own instead (the deepest rule wins).
    const ruled = to === DEFAULT_WS && (folderWorkspace(set, key) ?? DEFAULT_WS) !== DEFAULT_WS;
    void save(list, next, undefined, ruled ? [...rules.filter((r) => r.path !== key), { path: key, ws: DEFAULT_WS }] : undefined);
  }

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return [...groups]
      .filter((g) => !s || g.name.toLowerCase().includes(s) || g.rel.toLowerCase().includes(s))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [groups, q]);

  // The board (2026-11-06, A · BOARD): a column per workspace, projects dragged
  // between them. Each chip keeps a small picker too, for the keyboard.
  const [over, setOver] = useState("");   // the column a drag is over
  const byWs = useMemo(() => {
    const m: Record<string, ProjectGroup[]> = {};
    if (!set) return m;
    for (const w of set.workspaces) m[w.id] = [];
    for (const g of rows) (m[workspaceOf(set, g.rel)] ??= []).push(g);
    return m;
  }, [rows, set]);
  // Split by folder: a workspace per folder that holds a few projects; a folder
  // of one or two folds into its top folder, and what is left over is "Mine".
  const folders = useMemo(() => {
    const parent = (rel: string) => rel.split("/").filter(Boolean).slice(0, -1).join("/");
    const m = new Map<string, string[]>();
    const put = (k: string, rels: string[]) => m.set(k, [...(m.get(k) ?? []), ...rels]);
    const first = new Map<string, string[]>();
    for (const g of groups) first.set(parent(g.rel), [...(first.get(parent(g.rel)) ?? []), g.rel]);
    for (const [k, rels] of first) put(rels.length < 3 && k.includes("/") ? k.split("/")[0] : k, rels);
    const out = new Map<string, string[]>();
    for (const [k, rels] of m) { const key = !k || rels.length < 3 ? "" : k; out.set(key, [...(out.get(key) ?? []), ...rels]); }
    return [...out].map(([k, r]) => ({ name: k ? k.split("/").pop()! : "Mine", rels: r })).sort((a, b) => b.rels.length - a.rels.length);
  }, [groups]);
  async function split() {
    const what = folders.map((f) => `${f.name} (${f.rels.length})`).join(", ");
    if (!(await askConfirm(`Make a workspace for each folder: ${what}? You can rename them, and deleting one sends its projects back to Default.`, { ok: "Split" }))) return;
    const ws = [...list];
    const as = { ...assign };
    for (const f of folders) {
      const w = { id: newId(), name: f.name, image: null };
      ws.push(w);
      for (const rel of f.rels) as[rel] = w.id;
    }
    void save(ws, as);
  }

  if (!set) return <div style={{ ...CARD, color: "var(--txd)", fontSize: "var(--t10)" }}>Reading the workspaces…</div>;

  return (
    <>
      <Section title="PROJECTS" desc="Drag a project to another workspace; each lives in exactly one, and the sidebar shows one workspace at a time.">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" aria-label="find a project"
          style={{ ...field, width: "100%", boxSizing: "border-box", marginBottom: 10 }} />
        <div className="wsb">
          {list.map((w) => {
            const mine = byWs[w.id] ?? [];
            return (
              <div key={w.id} className="wsb-col" data-over={over === w.id || undefined}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== w.id) setOver(w.id); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === w.id ? "" : o)); }}
                onDrop={(e) => {
                  e.preventDefault(); setOver("");
                  const rel = e.dataTransfer.getData("text/plain");
                  if (rel && workspaceOf(set, rel) !== w.id) move(rel, w.id);
                }}>
                <div className="wsb-hd">
                  <WorkspaceAvatar ws={w} size={24} />
                  <div><b>{w.name}</b><span>{plural(mine.length)}{w.id === cur ? " · showing" : ""}</span></div>
                </div>
                <div className="wsb-bd">
                  {mine.map((g) => (
                    <div key={g.rel} className="wsb-chip" draggable title={g.rel}
                      onDragStart={(e) => { e.dataTransfer.setData("text/plain", g.rel); e.dataTransfer.effectAllowed = "move"; }}>
                      <ProjectTile project={g.rel} />
                      <span>{g.name}</span>
                      {list.length > 1 && (
                        <select value={w.id} aria-label={`${g.name}: workspace`} className="wsb-sel" onChange={(e) => move(g.rel, e.target.value)}>
                          {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                      )}
                    </div>
                  ))}
                  {mine.length === 0 && <div className="wsb-empty">{q ? "No project matches." : "Drop projects here."}</div>}
                </div>
              </div>
            );
          })}
          <div className="wsb-col wsb-ghost">
            <button type="button" onClick={add}><Plus size={14} aria-hidden />New workspace</button>
            {list.length === 1 && folders.length > 1 && (
              <>
                <button type="button" onClick={() => void split()}><Sparkles size={13} aria-hidden />Split by folder</button>
                <small>{folders.map((f) => f.name).join(" · ")}</small>
              </>
            )}
          </div>
        </div>
      </Section>

      <FolderRules rules={rules} list={list} onSave={saveRules} />

      <Section top title="YOUR WORKSPACES" desc="Click an avatar to give it a picture; without one it shows the name's first letter. Deleting a workspace sends its projects back to Default, which can be renamed but not deleted.">
        <div style={CARD}>
          {list.map((w, i) => (
            <Row key={w.id} first={i === 0} label={
              <span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
                <span style={{ position: "relative", display: "inline-flex" }}>
                  <button type="button" title="Pick a picture" aria-expanded={picking === w.id}
                    style={{ appearance: "none", border: 0, background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex" }}
                    onClick={() => setPicking((p) => (p === w.id ? "" : w.id))}>
                    <WorkspaceAvatar ws={w} size={26} />
                  </button>
                  {picking === w.id && (
                    <PicturePick logos={logos} hasImage={!!w.image} onClose={() => setPicking("")}
                      onLogo={(logo) => void fromLogo(w.id, logo)}
                      onUpload={() => { setPicking(""); pickFor.current = w.id; file.current?.click(); }}
                      onLetter={() => { setPicking(""); void patch(w.id, { image: null }); }} />
                  )}
                </span>
                <input key={`${w.id}:${w.name}`} defaultValue={w.name} aria-label="workspace name" maxLength={40}
                  style={{ ...field, width: 180 }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== w.name) void patch(w.id, { name: v }); else e.target.value = w.name; }} />
              </span>
            }>
              <span style={{ fontSize: "var(--t95)", color: "var(--txd)" }}>
                {w.id === DEFAULT_WS ? "unassigned projects" : plural(Object.values(assign).filter((v) => v === w.id).length)}
                {w.id === cur ? " · showing" : ""}
              </span>
              {w.id !== cur && <button type="button" style={iconBtn} onClick={() => switchWorkspace(w.id)}>SHOW</button>}
              {w.id !== DEFAULT_WS && (
                <button type="button" style={{ ...iconBtn, ...(sure === w.id ? { color: "var(--err)", borderColor: "var(--err)" } : {}) }}
                  title="Its projects go back to Default" onClick={() => drop(w.id)}>
                  <Trash2 size={11} aria-hidden />{sure === w.id ? "SURE?" : "DELETE"}
                </button>
              )}
            </Row>
          ))}
          <div style={{ marginTop: 13, paddingTop: 13, borderTop: "1px solid color-mix(in srgb, var(--acc) 10%, transparent)", display: "flex", gap: 10, alignItems: "center" }}>
            <button type="button" style={{ ...iconBtn, color: "var(--txb)", borderColor: "var(--acc)" }} onClick={add}>
              <Plus size={12} aria-hidden />ADD WORKSPACE
            </button>

          </div>
          {err && <div style={{ marginTop: 11, fontSize: "var(--t95)", color: "var(--err)" }}>{err}</div>}
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden
            onChange={(e) => { void picked(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </Section>

      <Section top title="SWITCHER" desc="How the sidebar shows them: one button that opens a menu, or a row with a button for each workspace.">
        <div style={CARD}>
          <Row first label="SIDEBAR SWITCH">
            {(["menu", "row"] as WorkspaceDisplay[]).map((d) => (
              <button key={d} type="button" aria-pressed={set.display === d}
                style={{ ...iconBtn, ...(set.display === d ? { color: "var(--txb)", borderColor: "var(--acc)", background: "color-mix(in srgb, var(--acc) 12%, transparent)" } : {}) }}
                onClick={() => void setWorkspaceDisplay(d).catch((e) => setErr(e instanceof Error ? e.message : "couldn't save that"))}>
                {d === "menu" ? "MENU" : "ROW OF BUTTONS"}
              </button>
            ))}
          </Row>
        </div>
      </Section>

    </>
  );
}

/** SETTINGS → WORKSPACES → FOLDERS: a repo outside your projects root lists in the
 *  workspace of the deepest rule over its folder, unless you dragged it on the board. */
function FolderRules({ rules, list, onSave }: {
  rules: FolderRule[];
  list: Workspace[];
  onSave: (fs: FolderRule[]) => Promise<boolean>;
}) {
  const [path, setPath] = useState("");
  const [to, setTo] = useState("");
  const target = list.some((w) => w.id === to) ? to : list.find((w) => w.id !== DEFAULT_WS)?.id ?? DEFAULT_WS;
  const sorted = [...rules].sort((a, b) => a.path.localeCompare(b.path));
  async function add() {
    const p = path.trim();
    if (!p) return;
    if (await onSave([...rules.filter((r) => r.path !== p.replace(/\/+$/, "")), { path: p, ws: target }])) setPath("");
  }
  return (
    <Section top title="FOLDERS" desc="A repo outside your projects folder (one you work on from a terminal or Orca) is a project too. A rule puts every repo under a folder in a workspace, including repos added later; a project you drag above stays where you drop it, and the deepest rule wins, so ~/Work/sandbox can go to Default while the rest of ~/Work goes elsewhere.">
      <div style={CARD}>
        {sorted.map((r, i) => (
          <Row key={r.path} first={i === 0} label={<code style={{ fontSize: "var(--t10)", color: "var(--txb)" }}>{r.path}</code>}>
            <select value={r.ws} aria-label={`${r.path}: workspace`} style={field}
              onChange={(e) => void onSave(rules.map((x) => (x.path === r.path ? { ...x, ws: e.target.value } : x)))}>
              {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <button type="button" style={iconBtn} title="Its repos go back to Default, unless another rule covers them"
              onClick={() => void onSave(rules.filter((x) => x.path !== r.path))}>
              <Trash2 size={11} aria-hidden />REMOVE
            </button>
          </Row>
        ))}
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap",
          ...(sorted.length ? { marginTop: 13, paddingTop: 13, borderTop: "1px solid color-mix(in srgb, var(--acc) 10%, transparent)" } : {}) }}>
          <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="~/Work" aria-label="folder"
            onKeyDown={(e) => { if (e.key === "Enter") void add(); }} style={{ ...field, flex: "1 1 200px" }} />
          <select value={target} onChange={(e) => setTo(e.target.value)} aria-label="goes to workspace" style={field}>
            {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <button type="button" style={{ ...iconBtn, color: "var(--txb)", borderColor: "var(--acc)" }} disabled={!path.trim()} onClick={() => void add()}>
            <Plus size={12} aria-hidden />ADD RULE
          </button>
        </div>
      </div>
    </Section>
  );
}

/** The picker under a workspace's avatar: every project logo to copy, then
 *  UPLOAD for a file of your own and, with a picture set, back to the letter. */
function PicturePick({ logos, hasImage, onLogo, onUpload, onLetter, onClose }: {
  logos: { logo: string; name: string }[];
  hasImage: boolean;
  onLogo: (logo: string) => void;
  onUpload: () => void;
  onLetter: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    // Outside the picker, and not on the avatar that toggles it (its own click does that).
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !box.current?.parentElement?.contains(t)) onClose();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [onClose]);
  const s = q.trim().toLowerCase();
  const shown = s ? logos.filter((l) => l.name.toLowerCase().includes(s)) : logos;
  return (
    <div ref={box} className="wspick" role="dialog" aria-label="Workspace picture">
      <div className="wspick-h">Use a project's logo</div>
      {logos.length > 12 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" aria-label="find a logo"
          className="wspick-q" autoFocus />
      )}
      {shown.length ? (
        <div className="wspick-grid">
          {shown.map((l) => (
            <button key={l.logo} type="button" className="wspick-logo" title={l.name} onClick={() => onLogo(l.logo)}>
              <img src={projectLogoUrl(l.logo)} alt={l.name} draggable={false} />
            </button>
          ))}
        </div>
      ) : (
        <div className="wspick-none">{logos.length ? "No project matches." : "No project has a logo yet."}</div>
      )}
      <div className="wspick-foot">
        <button type="button" onClick={onUpload}><Upload size={12} aria-hidden />Upload a picture</button>
        {hasImage && <button type="button" onClick={onLetter}><Type size={12} aria-hidden />Use the letter</button>}
      </div>
    </div>
  );
}
