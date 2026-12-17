import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ConciergeBell, ImageOff, ImagePlus, PinOff, Server } from "lucide-react";
import { api, type ButlerPin } from "../../api";
import { machineName } from "../../lib/agents";
import { main } from "../../lib/queries";
import { projectName } from "../../lib/surfaces";
import { ProjectTile } from "../ui/ProjectTile";
import "../butler.css";

/* Pinned Butlers: the Butlers you pinned, as cards at the top of the sessions list, apart from
   the projects and their chats (bridge/butler.py pins; pinned from the board's PIN). Each wears a
   short name of its own ("NR", "IB"): double-click it to rename. A card says how its Butler stands:
   what it is on now, one segment per open task, and amber only for what waits on you. A Butler on
   another machine wears that machine's badge, as its row below does; its pin, name and image are
   this machine's (kept here, never sent there), and offline it shows the board it last sent. */

/** The picked file as base64, small enough for a tile: an SVG as it is, a photo drawn down to 256px. */
async function tileImage(f: File): Promise<string> {
  const b64 = (buf: ArrayBuffer) => { let s = ""; new Uint8Array(buf).forEach((c) => { s += String.fromCharCode(c); }); return btoa(s); };
  if (f.type === "image/svg+xml" || /\.svg$/i.test(f.name)) return b64(await f.arrayBuffer());
  const img = await createImageBitmap(f);
  const k = Math.min(1, 256 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/png").split(",")[1];
}

export function PinnedButlers({ selectedId, onOpen }: { selectedId: string | null; onOpen: (id: string) => void }) {
  const q = useQuery(main.butlers());
  const qc = useQueryClient();
  const [naming, setNaming] = useState<string | null>(null);
  const reread = () => void qc.invalidateQueries({ queryKey: main.butlers().queryKey });
  const rows = q.data?.butlers ?? [];
  const file = useRef<HTMLInputElement>(null);
  const forId = useRef("");
  const [err, setErr] = useState("");
  const picked = async (f: File | undefined) => {
    const id = forId.current;
    if (!f || !id) return;
    setErr("");
    try { await api.butlerPin(id, true, undefined, await tileImage(f)); }
    catch (e) { setErr(e instanceof Error && e.message ? e.message : "That image couldn't be used."); }
    finally { reread(); }
  };
  if (!rows.length) return null;
  const save = async (b: ButlerPin, name: string) => {
    setNaming(null);
    if (name.trim() === b.name) return;
    try { await api.butlerPin(b.id, true, name.trim()); } finally { reread(); }
  };
  return (
    <section className="pb-pins" aria-label="Pinned Butlers">
      <h3><ConciergeBell size={12} strokeWidth={2.2} aria-hidden />Butlers</h3>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden
        onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void picked(f); }} />
      {err && <p className="pb-err" role="alert">{err}</p>}
      {rows.map((b) => {
        const shown = b.name || projectName(b.project) || b.title;
        return (
          <div key={b.id} className="pb-pin" data-s={b.state} data-off={b.offline || undefined} data-on={b.id === selectedId || undefined} role="button" tabIndex={0}
            title={b.title}
            onClick={() => naming !== b.id && onOpen(b.id)}
            onKeyDown={(e) => { if (e.key === "Enter" && naming !== b.id) onOpen(b.id); }}>
            <ProjectTile project={b.project} mark={b.logo ? { kind: "logo", logo: b.logo } : undefined} />
            <div className="pb-pin-h">
              {naming === b.id ? (
                <input autoFocus defaultValue={b.name} placeholder={projectName(b.project) || "Name"} maxLength={24} aria-label="This Butler's name"
                  onClick={(e) => e.stopPropagation()} onBlur={(e) => void save(b, e.currentTarget.value)}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setNaming(null); }} />
              ) : (
                <b onDoubleClick={(e) => { e.stopPropagation(); setNaming(b.id); }} title="Double-click to rename">{shown}</b>
              )}
              {b.name && naming !== b.id ? <small>{projectName(b.project)}</small> : null}
              {b.node && naming !== b.id && (
                <span className="sessmach pb-mach" title={`On ${machineName(b.node)}, a paired machine${b.offline ? ": it doesn't answer" : ""}`}>
                  <Server size={10} strokeWidth={2.2} aria-hidden />{machineName(b.node)}
                </span>
              )}
            </div>
            <span className="pb-pin-st">
              {b.needs > 0 && <span className="pb-need">{b.needs} need{b.needs === 1 ? "s" : ""} you</span>}
              <button type="button" className="pb-unpin" aria-label={`Set ${shown}'s image`} title={b.logo ? "Change image" : "Set an image"}
                onClick={(e) => { e.stopPropagation(); forId.current = b.id; file.current?.click(); }}><ImagePlus size={12} aria-hidden /></button>
              {b.logo && <button type="button" className="pb-unpin" aria-label={`Remove ${shown}'s image`} title="Remove image"
                onClick={(e) => { e.stopPropagation(); void api.butlerPin(b.id, true, undefined, "").finally(reread); }}><ImageOff size={12} aria-hidden /></button>}
              <button type="button" className="pb-unpin" aria-label={`Unpin ${shown}`} title="Unpin"
                onClick={(e) => { e.stopPropagation(); void api.butlerPin(b.id, false).finally(reread); }}><PinOff size={12} aria-hidden /></button>
              <i className="pb-dot" aria-hidden />
            </span>
            <p>{b.line}</p>
            {b.segs.length > 0 && <div className="pb-segs" aria-hidden>{b.segs.map((s, i) => <u key={i} data-k={s} />)}</div>}
          </div>
        );
      })}
    </section>
  );
}
