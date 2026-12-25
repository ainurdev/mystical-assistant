/* One chat's pictures: who may see them, and the one full-screen viewer they all open in. It stands
   round the whole chat, transcript and composer, so a pasted picture and one an agent showed open
   the same way, and the viewer outlives the row that opened it when the list scrolls on. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Access, Got, Picture, Pictures, Place, Want } from "../../../shared/gallery/index.ts";
import { Viewer } from "./Viewer";

interface Room { pictures: Pictures; at: Place; desktop: string; open(all: readonly Picture[], key: string): void }
const Ctx = createContext<Room | null>(null);

export function useRoom(): Room {
  const r = useContext(Ctx);
  if (!r) throw new Error("A picture needs a <ChatGallery>");
  return r;
}

export interface ChatGalleryProps {
  /** createPictures({ link }), once for the app, outside render. */
  pictures: Pictures;
  nodeId: string; chatId: string;
  /** Its name, for what the gallery says. */
  desktop: string;
  /** accessOf(…), from what the desktop said last. Null while that isn't known: nothing is asked for. */
  access: Access | null;
  /** The newest event's time on the desktop's clock, once the chat was read. Without it nothing counts as new. */
  latest?: number | null;
  children: ReactNode;
}

export function ChatGallery({ pictures, nodeId, chatId, desktop, access, latest, children }: ChatGalleryProps) {
  const at = useMemo<Place>(() => ({ nodeId, chatId }), [nodeId, chatId]), said = JSON.stringify(access);
  const [shown, setShown] = useState<{ at: Place; said: string; all: readonly Picture[]; i: number } | null>(null);
  // Another access: names and captions on the open screen go with it, not only the picture.
  if (shown && (shown.at !== at || shown.said !== said)) setShown(null);
  // Leaving the chat shuts it again, and with that drops what was kept of it.
  useEffect(() => { pictures.allow(at, JSON.parse(said) as Access | null); return () => pictures.allow(at, null); }, [pictures, at, said]);
  useEffect(() => { if (typeof latest === "number") pictures.opened(at, latest); }, [pictures, at, latest]);
  useEffect(() => { const sub = AppState.addEventListener("memoryWarning", pictures.trim); return () => sub.remove(); }, [pictures]);
  const open = useCallback((all: readonly Picture[], key: string) => {
    const i = all.findIndex((p) => p.key === key);
    if (i >= 0) setShown({ at, said, all, i });
  }, [at, said]);
  const room = useMemo<Room>(() => ({ pictures, at, desktop, open }), [pictures, at, desktop, open]);
  return (
    <Ctx.Provider value={room}>
      {children}
      {shown?.at === at && shown.said === said && <Viewer all={shown.all} first={shown.i} onClose={() => setShown(null)} />}
    </Ctx.Provider>
  );
}

const placeOf = (p: Picture) => (p.source.from === "upload" ? p.source.path : p.source.from === "text" ? p.source.address : p.source.id);

/** Null while it is fetched. `again` is for a press only: it also asks for a picture named in a text, once, and not again when the access or the picture has changed. What was fetched under an access that has since changed isn't given out for one more frame. */
export function usePicture(p: Picture, want: Want): { got: Got | null; again: () => void } {
  const { pictures, at } = useRoom(), gate = useSyncExternalStore(pictures.subscribe, pictures.gate);
  const [turn, setTurn] = useState(0), asked = useRef(""), [have, setHave] = useState<{ of: string; got: Got } | null>(null);
  const what = [at.nodeId, at.chatId, p.key, p.source.from, placeOf(p), want, gate].join("\n"), of = `${what}\n${turn}`;
  useEffect(() => {
    let on = true;
    const l = pictures.load(at, p, want, asked.current === what);
    asked.current = "";
    void l.done.then((got) => { if (on) setHave({ of, got }); });
    return () => { on = false; l.drop(); };
  }, [pictures, of]); // eslint-disable-line react-hooks/exhaustive-deps -- `of` stands for the picture and its chat
  return { got: have?.of === of ? have.got : null, again: useCallback(() => { asked.current = what; setTurn((n) => n + 1); }, [what]) };
}

/** Whether a tool brought it back since the chat was opened and nobody has looked. */
export function useNew(all: readonly Picture[], from: number): { isNew: boolean; next: number } {
  const { pictures, at } = useRoom();
  useSyncExternalStore(pictures.subscribe, pictures.version);
  const p = all[from];
  return { isNew: !!p && pictures.isNew(at, p), next: pictures.nextNew(at, all, from) };
}
