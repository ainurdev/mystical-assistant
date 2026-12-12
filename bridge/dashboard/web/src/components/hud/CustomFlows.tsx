/** SETTINGS ▸ FLOWS ▸ Your flows: the flows the user adds, each a label in the prompt box that
 *  sends `/<command> <what was typed>` (bridge/flowsettings.py custom, lib/kinds customText).
 *
 *  Why a plain list and one form rather than the built-in flows' step editor: a custom flow has
 *  no steps the bridge runs. Its command's skill runs its own phases and gates, so the only
 *  things to set are what the button says, what it sends, the line under it and where it shows. */
import { useState } from "react";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { CustomFlow, FlowChange } from "../../api";
import { Switch } from "../ui/Switch";

type Draft = Omit<CustomFlow, "id">;
const EMPTY: Draft = { label: "", command: "", about: "", scope: "", on: true };

export function CustomFlows({ flows, change }: { flows: CustomFlow[] | undefined; change: (c: FlowChange) => void }) {
  // null: no form open; "" adds a new flow; an id edits that one.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  if (!flows) return <div className="aim-hint">Restart the bridge to add flows of your own: this one is older than the dashboard.</div>;
  const open = (f: CustomFlow | null) => { setEditing(f?.id ?? ""); setDraft(f ? { label: f.label, command: f.command, about: f.about, scope: f.scope, on: f.on } : EMPTY); };
  const save = () => {
    change({ custom: { ...draft, command: draft.command.replace(/^\//, "") }, ...(editing ? { was: editing } : {}) });
    setEditing(null);
  };
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  return (
    <div className="cfl">
      <div className="aim-sub"><b>Your flows</b><span className="aim-hint">a button in the prompt box that starts a skill with what you typed</span>
        {editing === null && <button type="button" className="aim-xbtn cfl-add" onClick={() => open(null)}><Plus size={11} strokeWidth={2} aria-hidden />Add flow</button>}
      </div>
      {flows.length === 0 && editing === null && <div className="aim-hint">None yet. Add one to start a skill such as /system-design-flow from the box.</div>}
      {flows.map((f) => (
        <div key={f.id} className="cfl-row" data-off={f.on ? undefined : ""}>
          <span className="aim-xic"><Sparkles size={14} strokeWidth={1.7} aria-hidden /></span>
          <div className="cfl-what"><b>{f.label}</b><code>/{f.command} ‹your text›</code>
            <small>{f.about || "no description"} · {f.scope ? `only in ${f.scope}` : "every project"}</small></div>
          <button type="button" className="aim-xbtn" aria-label={`Edit ${f.label}`} onClick={() => open(f)}><Pencil size={11} strokeWidth={2} aria-hidden /></button>
          <button type="button" className="aim-xbtn" aria-label={`Remove ${f.label}`}
            onClick={() => { if (window.confirm(`Remove the ${f.label} flow?`)) change({ uncustom: f.id }); }}><Trash2 size={11} strokeWidth={2} aria-hidden /></button>
          <Switch on={f.on} label={`${f.label} on`} onClick={() => change({ custom: { label: f.label, command: f.command, about: f.about, scope: f.scope, on: !f.on }, was: f.id })} />
        </div>
      ))}
      {editing !== null && (
        <form className="cfl-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="aim-f"><label htmlFor="cfl-label">Label</label>
            <input id="cfl-label" value={draft.label} onChange={set("label")} maxLength={12} placeholder="SYSTEM" required autoFocus /></div>
          <div className="aim-f"><label htmlFor="cfl-cmd">Command it sends</label>
            <input id="cfl-cmd" value={draft.command} onChange={set("command")} placeholder="/system-design-flow" required /></div>
          <div className="aim-f wide"><label htmlFor="cfl-about">Description (the button's tooltip)</label>
            <input id="cfl-about" value={draft.about} onChange={set("about")} maxLength={300} placeholder="What the flow does" /></div>
          <div className="aim-f wide"><label htmlFor="cfl-scope">Shows in</label>
            <input id="cfl-scope" value={draft.scope} onChange={set("scope")} placeholder="every project — or one project's full path" /></div>
          <div className="cfl-btns">
            <button type="button" className="aim-xbtn" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" className="aim-xbtn cfl-save" disabled={!draft.label.trim() || !draft.command.trim()}>{editing ? "Save" : "Add"}</button>
          </div>
        </form>
      )}
    </div>
  );
}
