/* Round an open chat: the files its answers name open in Files, after a person saw which ones. Only an answer on
   record as good offers any, and what was opened from one closes when the desktop's word on that turn changes. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FileReferencesHost, gateOf, type FileReferences, type FileTarget } from "../fileReferences";
import { useChatSession } from "../sessions";
import type { ChatContext } from "../sidebar";
import type { PlacedChat } from "../../../shared/projects/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";

type Rows = Snapshot["rows"];
const NO_ROWS: Rows = [];
/** By its words: a row's key can change when a running turn's own list gives way to the stored one. */
const provenIn = (rows: Rows) => rows.flatMap((r) => (r.k === "text" && r.answer ? [`${r.turn}\n${r.text}`] : []));

/** Goes up when a row that was a proven answer is none any more. What was opened from it has to close. */
function useTakenBack(rows: Rows): number {
  const [was, setWas] = useState({ rows, lost: 0 });
  if (was.rows !== rows) {
    const still = new Set(provenIn(rows));
    setWas({ rows, lost: was.lost + (provenIn(was.rows).some((k) => !still.has(k)) ? 1 : 0) });
  }
  return was.lost;
}

/** A finished chat isn't read again by itself, so the last press does: the file is handed over only if every answer that was on record as good still is. */
const rechecked = (refs: FileReferences, session: ChatSession | null): FileReferences => ({
  ...refs,
  async target(found, choice) {
    const got = await refs.target(found, choice);
    if (!got.ok || !session) return got.ok ? { ok: false, why: "late" } : got;
    const was = provenIn(session.getSnapshot().rows);
    await session.open();
    const now = session.getSnapshot(), still = new Set(provenIn(now.rows));
    if (was.some((k) => !still.has(k))) return { ok: false, why: "changed" };
    return now.link === "online" ? got : { ok: false, why: now.link === "offline" ? "offline" : "late" };
  },
});

export interface WithNamedFilesProps {
  refs: FileReferences;
  at: ChatContext;
  desktop: string;
  /** False once this desktop refused the phone or another machine answered for it. */
  lets: boolean;
  onOpen: (file: FileTarget) => void;
  onBrowse: () => void;
  /** An answer is none any more: a file that was opened from this chat's answers closes too. */
  onTakenBack: () => void;
  children: ReactNode;
}
export function WithNamedFiles({ refs, at, desktop, lets, onOpen, onBrowse, onTakenBack, children }: WithNamedFilesProps) {
  const open = useChatSession(at.ref.machine, at.ref.id), now = open.session ? open.now : null;
  const lost = useTakenBack(now?.rows ?? NO_ROWS), told = useRef(lost);
  useEffect(() => { if (told.current !== lost) { told.current = lost; onTakenBack(); } });
  const sure = useMemo(() => rechecked(refs, open.session), [refs, open.session]);
  const known = lets && now && !now.received && now.access !== "received" ? gateOf({ access: now.access, level: now.desktop?.rights.level, chat: now.chat as PlacedChat | null }) : null;
  // The count is in the gate, so an open page closes as with any other change of it.
  const gate = known && Object.assign({ lost }, known);
  return (
    <FileReferencesHost refs={sure} nodeId={at.ref.machine} chatId={at.ref.id} desktop={desktop} project={at.project?.name} gate={gate} onOpen={onOpen} onBrowse={onBrowse} onMoved={() => void open.session?.open()}>
      {children}
    </FileReferencesHost>
  );
}
