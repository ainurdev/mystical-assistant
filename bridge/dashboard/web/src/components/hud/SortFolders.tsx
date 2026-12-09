import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../../api";
import { propose, toRules, type Discovery, type Row } from "../../lib/sortfolders";
import { saveWorkspaces, setWorkspacePrefs, useWorkspaces } from "../../lib/workspaces";

/** SORT YOUR FOLDERS (docs/superpowers/specs/workspace-folders.md §5): every folder
 *  your sessions live in, under the few top folders that hold them, each proposed a
 *  workspace (lib/sortfolders). One answer per top folder places everything inside it,
 *  repos added later included; a row inside can be sent elsewhere as an exception.
 *  SAVE writes the rules in one POST; LATER snoozes the card until a top folder turns
 *  up that wasn't on it; NO THANKS turns it off on this machine for good (`declined`:
 *  a new worktree folder or a scratch dir brought LATER's card back every few days). The bridge decides from the rules (bridge/workspaces.resolve),
 *  so what this saves is what the sidebar shows.
 *
 *  `open`: shown by Settings ▸ Workspaces' SORT FOLDERS whatever the snooze says.
 *  Without it, it shows itself only when the bridge finds an unplaced top folder. An
 *  older bridge 404s /discover: nothing shows. */

const sel: CSSProperties = {
  background: "var(--panel3)", border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)", outline: "none",
  color: "var(--txb)", fontFamily: "inherit", fontSize: "var(--t10)", padding: "4px 6px", width: 190, flex: "none",
};
const num = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const newId = () => "w-" + Math.random().toString(36).slice(2, 10).padEnd(8, "0");

export function SortFolders({ open, onClose }: { open?: boolean; onClose?: () => void }) {
  const { set } = useWorkspaces();
  const [found, setFound] = useState<Discovery | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [shut, setShut] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.discoverFolders<Discovery>().then((d) => { if (live) setFound(d); }).catch(() => {});
    return () => { live = false; };
  }, [open]);
  const wanted = !!found && found.tops.length > 0 && (open || (!set?.declined && found.unplaced > 0 && !found.snoozed_hit));
  useEffect(() => { if (found && set) setRows(propose(found, set)); }, [found, set]);
  const targets = useMemo(() => {
    const news = [...new Set(rows.flatMap((r) => [r, ...r.children]).map((r) => r.target).filter((t) => t.startsWith("new:")))];
    return [
      ...(set?.workspaces ?? []).map((w) => ({ id: w.id, name: w.name })),
      ...news.map((t) => ({ id: t, name: `New workspace “${t.slice(4)}”` })),
      { id: "hidden", name: "Hidden" },
    ];
  }, [rows, set]);

  if (shut || !wanted || !set) return null;
  const close = () => { setShut(true); onClose?.(); };

  const setTarget = (path: string, target: string) => setRows((rs) => rs.map((r) => {
    if (r.path === path) {   // a top: its children that followed it follow again
      const was = r.target;
      return { ...r, target, children: r.children.map((c) => (c.target === was ? { ...c, target } : c)) };
    }
    return { ...r, children: r.children.map((c) => (c.path === path ? { ...c, target } : c)) };
  }));
  const offerNew = (r: Row) => `new:${(r.path.split("/").filter(Boolean).pop() ?? "Folder").replace(/^./, (c) => c.toUpperCase())}`;

  async function save() {
    setBusy(true); setErr("");
    try {
      const out = toRules(rows, set!, newId);
      await saveWorkspaces(out.workspaces, out.assign, undefined, out.folders);
      close();
    } catch (e) { setErr(e instanceof Error ? e.message : "couldn't save"); }
    finally { setBusy(false); }
  }
  async function decline() {
    try { await setWorkspacePrefs({ declined: true }); } catch { /* shown again next time */ }
    close();
  }
  async function later() {
    try { await setWorkspacePrefs({ snoozed: found!.tops.map((t) => t.path) }); } catch { /* shown again next time */ }
    close();
  }

  const picker = (r: Row) => (
    <select value={r.target} aria-label={`${r.label}: workspace`} style={sel} onChange={(e) => setTarget(r.path, e.target.value)}>
      {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      {r.path !== "~" && !targets.some((t) => t.id === offerNew(r)) && <option value={offerNew(r)}>New workspace “{offerNew(r).slice(4)}”</option>}
    </select>
  );
  const total = found!.tops.reduce((n, t) => n + t.projects.length, 0);

  return (
    <div onClick={close}
      style={{ position: "fixed", inset: 0, background: "color-mix(in srgb, var(--panel3) 74%, transparent)", zIndex: 95, display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "12vh", animation: "backdropIn .2s ease backwards" }}>
      <div role="dialog" aria-modal aria-labelledby="sortf-title" onClick={(e) => e.stopPropagation()} className="panel"
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
        style={{ width: 620, maxWidth: "94vw", maxHeight: "76vh", display: "flex", flexDirection: "column", border: "1px solid color-mix(in srgb, var(--acc) 40%, transparent)", background: "color-mix(in srgb, var(--panel2) 98%, transparent)", boxShadow: "0 0 60px var(--shadow-modal)", animation: "mslide .2s ease backwards" }}>
        <div style={{ padding: "18px 18px 10px" }}>
          <div id="sortf-title" className="caps" style={{ fontSize: "var(--t11)", letterSpacing: 2, color: "var(--acc)" }}>Sort your folders</div>
          <div style={{ marginTop: 8, fontSize: "var(--t12)", color: "var(--txm)", lineHeight: 1.55 }}>
            Mystical found {num(total, "project")} with sessions, in {num(found!.tops.length, "folder")}. Each folder goes to
            one workspace, and everything inside it follows, new repos included. Open a folder to send part of it elsewhere.
          </div>
        </div>
        <div style={{ overflowY: "auto", padding: "4px 18px 8px" }}>
          {rows.map((r) => {
            const isOpen = openRows.has(r.path);
            return (
              <div key={r.path} style={{ borderTop: "1px solid color-mix(in srgb, var(--acc) 10%, transparent)", padding: "8px 0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button type="button" aria-expanded={isOpen} aria-label={`${r.label}: what's inside`} disabled={!r.children.length}
                    onClick={() => setOpenRows((s) => { const n = new Set(s); if (n.has(r.path)) n.delete(r.path); else n.add(r.path); return n; })}
                    style={{ appearance: "none", border: 0, background: "transparent", color: "var(--txd)", cursor: r.children.length ? "pointer" : "default", padding: 0, display: "inline-flex", opacity: r.children.length ? 1 : 0.3 }}>
                    {isOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                  </button>
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--txb)", fontSize: "var(--t12)" }} title={r.path}>{r.label}</span>
                  <span style={{ fontSize: "var(--t10)", color: "var(--txd)", flex: "none" }}>{num(r.projects, "project")} · {num(r.sessions, "session")}</span>
                  {picker(r)}
                </div>
                {isOpen && r.children.map((c) => (
                  <div key={c.path} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0 0 22px" }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--txm)", fontSize: "var(--t11)" }} title={c.path}>{c.label}</span>
                    {c.target !== r.target && <span className="caps" style={{ fontSize: "var(--t9)", color: "var(--acc)", letterSpacing: 1 }}>exception</span>}
                    <span style={{ fontSize: "var(--t10)", color: "var(--txd)", flex: "none" }}>{num(c.sessions, "session")}</span>
                    {picker(c)}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        {err && <div style={{ padding: "0 18px", fontSize: "var(--t11)", color: "var(--err)" }}>{err}</div>}
        <div style={{ padding: "12px 18px 16px", display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 9 }}>
          {!open && (
            <button className="act-alt neutral caps" style={{ marginRight: "auto" }} onClick={() => void decline()}
              title="Don't suggest sorting folders on this machine again. Settings ▸ Workspaces ▸ Sort folders still opens it.">No thanks</button>
          )}
          <button className="act-alt neutral caps" onClick={() => void later()}>Later</button>
          <button className="act-pri caps" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
