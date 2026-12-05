/* What a file or document tab shows in the Main area (lib/itemtabs), in place of
 * the chat: a file in the editor, alone (EditorTab `single`: FILES in the rail is
 * its explorer, the strip its tabs), a document beside your comments on it
 * (DocsPanel DocTab).
 *
 * Every item tab this window has shown stays mounted, hidden while another tab
 * is up, so an edit you haven't saved survives switching tabs, as the editor's
 * own tabs always kept it; App caps how many (the oldest shown goes first). A
 * line asked for again (FILES' search, a hit in a file already open) goes to the
 * mounted editor through its bus rather than remounting it. */
import { useEffect, useRef } from "react";
import { itemOf } from "../../lib/itemtabs";
import { DocTab, type DocSend } from "../DocsPanel";
import { EditorTab } from "./EditorTab";

export type Jump = { line?: number; mode?: "changes"; n: number };

function FilePane({ id, project, branch, path, jump, edited, onOpenOther, onAsk }: {
  id: string; project: string; branch?: string; path: string; jump?: Jump; edited?: Set<string>;
  onOpenOther: (path: string, line?: number) => void; onAsk?: (text: string, close?: boolean) => void;
}) {
  const bus = useRef<{ palette?: () => void; goto?: (path: string, line?: number) => void }>({});
  const first = useRef(jump);
  const seen = useRef(jump?.n ?? 0);
  useEffect(() => {
    if (!jump || jump.n === seen.current) return;
    seen.current = jump.n;
    bus.current.goto?.(path, jump.line);
  }, [jump, path]);
  return (
    <EditorTab key={id} single project={project} branch={branch ?? ""} initialFile={path} initialLine={first.current?.line}
      initialMode={first.current?.mode} bus={bus} edited={edited} onAsk={onAsk} onOpenOther={onOpenOther} />
  );
}

export function ItemPanes({ ids, active, jumps, editedIn, onOpenFile, onAsk, sendDocFor }: {
  ids: string[]; active: string | null; jumps: Record<string, Jump>;
  /** This session's writes, for the project they're in (✦ in the editor). */
  editedIn: (project: string) => Set<string> | undefined;
  onOpenFile: (project: string, branch: string | undefined, path: string, line?: number) => void;
  onAsk?: (text: string, close?: boolean) => void;
  /** Sending a document read through this chat to a teammate, while there's someone to send to. */
  sendDocFor?: (session: string) => DocSend | undefined;
}) {
  return (
    <>
      {ids.map((id) => {
        const it = itemOf(id);
        if (!it) return null;
        return (
          <div key={id} className="mtab-pane" hidden={id !== active} data-kind={it.kind}>
            {it.kind === "file" ? (
              <FilePane id={id} project={it.project} branch={it.branch} path={it.path} jump={jumps[id]} edited={editedIn(it.project)}
                onOpenOther={(p, line) => onOpenFile(it.project, it.branch, p, line)} onAsk={onAsk} />
            ) : (
              <DocTab session={it.session} docKey={it.key} onSend={sendDocFor?.(it.session)} />
            )}
          </div>
        );
      })}
    </>
  );
}
