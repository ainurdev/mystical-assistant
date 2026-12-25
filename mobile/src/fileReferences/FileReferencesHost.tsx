/* The files an answer names: one quiet row under the answer, and the page it opens.

   The words of the answer themselves stay as they are. On a dashboard a name becomes a link after
   the desktop said there is such a file; a phone doesn't ask before a press, so a link would promise
   what nobody looked up. A row is also something a finger, a keyboard and a screen reader can hit.

   The page stands round the chat and not in the row, which leaves the list when it scrolls away. */
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { mentionsIn, sayNames, type At, type Choice, type FileReferences, type FileTarget, type Gate, type Mention } from "../../../shared/fileReferences/index.ts";
import { blocksOf } from "../../../shared/sessions/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { NamePage, type Look } from "./NamePage";

interface Room { on: boolean; prose: boolean; open(names: readonly Mention[]): void }
const Ctx = createContext<Room | null>(null);

export interface FileReferencesHostProps {
  /** createFileReferences({ link }), once for the app, outside render. */
  refs: FileReferences;
  nodeId: string; chatId: string;
  /** Their names, for what is said. */
  desktop: string; project?: string;
  /** gateOf(…), from the open chat's Snapshot. Null while the desktop hasn't said. Only with files "yes" is there a row. */
  gate: Gate | null;
  /** Paths in plain words too. On a desktop that is Experimental: true only when it is known to be on there. */
  prose?: boolean;
  /** #72's `openFile`, whole, after a person chose this very file. The page is gone by then. */
  onOpen: (target: FileTarget) => void;
  /** The Files tab of this chat, to look for the file by hand. Without it no button is shown. */
  onBrowse?: () => void;
  /** The desktop has the chat in another folder than `gate` says: read the chat again. */
  onMoved?: () => void;
  children: ReactNode;
}

type Leaving = { target: FileTarget } | "files";

export function FileReferencesHost({ refs, nodeId, chatId, desktop, project, gate, prose = false, onOpen, onBrowse, onMoved, children }: FileReferencesHostProps) {
  const at = useMemo<At>(() => ({ nodeId, chatId }), [nodeId, chatId]), of = JSON.stringify([nodeId, chatId, gate]), on = gate?.files === "yes";
  const [open, setOpen] = useState<{ names: readonly Mention[]; of: string } | null>(null), [pick, setPick] = useState<Mention | null>(null);
  const [look, setLook] = useState<Look>(null), [leaving, setLeaving] = useState<Leaving | null>(null);
  /** Every answer belongs to the press that asked for it. */
  const turn = useRef(0), going = useRef<Leaving | null>(null);
  const clear = useCallback(() => { turn.current++; going.current = null; setOpen(null); setPick(null); setLook(null); setLeaving(null); }, []);

  // Another chat, project, folder or access: what is open belongs to what was before.
  const shown = open?.of === of ? open : null;
  useEffect(() => { if (open && !shown) clear(); }, [open, shown, clear]);
  useEffect(() => () => { turn.current++; going.current = null; }, []);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "background") return;
      refs.pause();
      turn.current++;
      going.current = null;
      setLeaving(null);
      setLook((l) => (l && l.k !== "why" ? { k: "why", why: "late" } : l));
    });
    return () => sub.remove();
  }, [refs]);

  const ask = (m: Mention) => {
    if (!gate) return;
    const mine = ++turn.current;
    setPick(m);
    setLook({ k: "looking" });
    void refs.look(at, gate, m).then((r) => { if (mine === turn.current) setLook(r.ok ? { k: "found", found: r.value } : { k: "why", why: r.why }); });
  };
  const leave = (to: Leaving) => { going.current = to; setLeaving(to); };
  const take = (choice: Choice) => {
    if (look?.k !== "found" || look.busy) return;
    const mine = ++turn.current;
    setLook({ ...look, busy: true });
    void refs.target(look.found, choice).then((r) => { if (mine === turn.current) { if (r.ok) leave({ target: r.value }); else setLook({ k: "why", why: r.why }); } });
  };
  const close = () => { const moved = look?.k === "why" && look.why === "moved"; clear(); if (moved) onMoved?.(); };
  const back = () => { if (!pick || !shown || shown.names.length < 2) return close(); turn.current++; setPick(null); setLook(null); };
  /** An iPhone shows no second page while the first is still going, so there the Files page waits for it. */
  const gone = () => { const to = going.current; if (!to) return; clear(); if (to === "files") onBrowse?.(); else onOpen(to.target); };
  useEffect(() => { if (leaving && Platform.OS !== "ios") gone(); }, [leaving]);

  // A press on the only name is a press on that file. Of several the person picks one first.
  const start = useRef<(names: readonly Mention[]) => void>(() => undefined);
  useEffect(() => { start.current = (names) => { clear(); setOpen({ names, of }); if (names.length === 1) ask(names[0]!); }; });
  const room = useMemo<Room>(() => ({ on, prose, open: (names) => start.current(names) }), [on, prose]);
  return (
    <Ctx.Provider value={room}>
      {children}
      {shown && gate && <NamePage names={shown.names} pick={pick} look={look} leaving={leaving !== null} desktop={desktop} project={project ?? gate.project}
        onPick={ask} onTake={take} onBrowse={onBrowse && (() => leave("files"))} onBack={back} onClose={close} onGone={gone} />}
    </Ctx.Provider>
  );
}

/** Under one answer of the chat's own agent. Nothing where no host stands round it, so any other text stays inert.
    `answer`: the row's own, true only where the desktop's record says so (shared/fileReferences/answered.ts). */
export const NamedFiles = memo(function NamedFiles({ text, answer }: { text: string; answer: boolean | undefined }) {
  const { c } = useLook(), room = useContext(Ctx), on = !!room?.on && answer === true, prose = !!room?.prose;
  const names = useMemo(() => (on ? mentionsIn(blocksOf(text), { prose }) : []), [text, on, prose]);
  if (!room || !names.length) return null;
  const one = names.length === 1;
  return (
    <Tap label={one ? `File named here: ${sayNames(names)}` : sayNames(names)} hint="Shows which checkout it would be read from" onPress={() => room.open(names)}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingVertical: 6 }}>
      <Icon name="folder-tree" size={16} color={c.txd} />
      <Txt mono={one} size={13} color={c.txm} lines={one ? 2 : undefined} ellipsizeMode="middle" style={{ flexShrink: 1 }}>{sayNames(names)}</Txt>
      <Icon name="chevron-right" size={16} color={c.txd} />
    </Tap>
  );
});
