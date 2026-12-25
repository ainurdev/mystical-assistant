/* One chat's reports and plans: the page they open on. It stands round the chat, since a row
   leaves the list as soon as it scrolls away, and the page must not go with it. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Choice, FileNow, Gate, Place, Reports, Shown } from "../../../shared/chatReports/index.ts";
import { Reader } from "./Reader";
import type { RenderText } from "./Words";

/** `of`: Reports.fresh when it came. It isn't shown under another. */
export type FileState = { k: "reading" } | { k: "got"; got: FileNow; clock: string; of: string } | null;
interface Room {
  desktop: string;
  gate: Gate | null;
  by?: RenderText;
  /** `file`: at the choice of today's file, which reads nothing yet. Else the copy in the chat. */
  open(s: Shown, file: boolean): void;
}
const Ctx = createContext<Room | null>(null);
export function useRoom(): Room {
  const r = useContext(Ctx);
  if (!r) throw new Error("A report needs a <ChatReports>");
  return r;
}

export interface ChatReportsProps {
  /** createReports({ link }), once for the app, outside render. */
  reports: Reports;
  nodeId: string; chatId: string;
  /** Its name, for what is said about it. */
  desktop: string;
  /** gateOf(…), from the open chat's Snapshot. Null while the desktop hasn't said: nothing opens then. */
  gate: Gate | null;
  /** Draws Markdown as native text. Without it, or where it fails, texts are plain. */
  renderText?: RenderText;
  children: ReactNode;
}

const clockNow = () => { const d = new Date(), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

export function ChatReports({ reports, nodeId, chatId, desktop, gate: given, renderText, children }: ChatReportsProps) {
  const at = useMemo<Place>(() => ({ nodeId, chatId }), [nodeId, chatId]), said = JSON.stringify(given);
  // Leaving the chat shuts it.
  useEffect(() => { reports.allow(at, JSON.parse(said) as Gate | null); return () => reports.allow(at, null); }, [reports, at, said]);
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s === "background") reports.pause(); }); return () => sub.remove(); }, [reports]);
  const gate = useSyncExternalStore(reports.subscribe, () => reports.gate(at)), mark = useSyncExternalStore(reports.subscribe, () => reports.mark(at));
  const fresh = useSyncExternalStore(reports.subscribe, () => reports.fresh(at));

  const [shown, setShown] = useState<{ s: Shown; at: Place; mark: number; file: boolean } | null>(null), [file, setFile] = useState<FileState>(null), [tries, setTries] = useState(0);
  const turn = useRef(0);
  const close = useCallback(() => { turn.current++; setShown(null); setFile(null); }, []);
  const read = useCallback((c: Choice) => {
    const n = ++turn.current;
    setFile({ k: "reading" });
    void reports.read(c).then((got) => {
      if (turn.current !== n) return;
      setTries(n);                                    // a choice is good once: another try is another choice
      setFile({ k: "got", got, clock: clockNow(), of: reports.fresh(at) });
    });
  }, [reports, at]);
  const open = useCallback((s: Shown, wants: boolean) => {
    const m = reports.mark(at);
    if (!m) return;
    turn.current++;
    setFile(null);
    setShown({ s, at, mark: m, file: wants });
  }, [reports, at]);
  // Another access, another project, or no pairing: what is open belongs to what was before.
  const on = shown !== null && shown.at === at && shown.mark === mark ? shown : null;
  useEffect(() => { if (shown && !on) close(); }, [shown, on, close]);
  // What a person would agree to now. Made anew when anything it stands on changed, so an old one is never pressed.
  const choice = useMemo(() => (on ? reports.choice(at, on.s) : null), [on, reports, at, fresh, tries]);
  // What was read before the app went away isn't kept.
  const now: FileState = file?.k === "got" && file.of !== fresh ? { ...file, got: { ok: false, why: "late" } } : file;
  useEffect(() => { if (file?.k === "got" && file.got.ok && file.of !== fresh) setFile({ ...file, got: { ok: false, why: "late" } }); }, [file, fresh]);

  const room = useMemo<Room>(() => ({ desktop, gate, by: renderText, open }), [desktop, gate, renderText, open]);
  return (
    <Ctx.Provider value={room}>
      {children}
      {on && <Reader key={`${on.s.key}/${on.mark}`} s={on.s} wantsFile={on.file} file={now} gate={gate} desktop={desktop} by={renderText} choice={choice} onRead={read} onClose={close} />}
    </Ctx.Provider>
  );
}
