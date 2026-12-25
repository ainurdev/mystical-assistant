/* The app's settings, for the shell's settings sheet: the paired desktops, this phone's own look,
   and a door to each desktop's settings. It keeps the two apart on purpose: what is under a
   desktop changes that machine, for everybody who uses it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tellApart, type SettingsBook } from "../../../shared/settings/index.ts";
import { Group, Label, MachineDot, type Machine } from "../sidebar";
import { DesktopSettings, type Spot } from "./DesktopSettings";
import { Note, Row } from "./parts";
import { lookWords, ThemePage, type PhoneLook } from "./ThemePage";

export type { PhoneLook };
/** A panel of another part of the app, for one desktop. */
export interface MoreLink { key: string; label: string; sub: string; onOpen: (machine: string) => void }
/** Where the other panels are. One that is left out isn't shown. Each gets the desktop's id, once this desktop's own page is gone. */
export interface HubLinks {
  connection?: (machine: string) => void;
  profiles?: (machine: string) => void;
  automations?: (machine: string) => void;
  usage?: (machine: string) => void;
  /** Room for agent tools, plugins, providers. */
  more?: readonly MoreLink[];
}
export interface SettingsHubProps {
  look: PhoneLook; onLook: (l: PhoneLook) => void;
  machines: readonly Machine[];
  /** One for the app (createSettingsBook). */
  book: SettingsBook;
  /** The pairing panel's own list, with its way to pair another. */
  desktops: ReactNode;
  links?: HubLinks;
  /** The picked theme's effects, under the theme: `EffectsGroup`. */
  effects?: ReactNode;
  /** Development tools, last. */
  tools?: ReactNode;
  /** Opens at this page of a desktop, for a part that led here. `onStarted`: it was heard, so opening the sheet again doesn't lead there again. */
  start?: SettingsStart | null; onStarted?: () => void;
}
export interface SettingsStart { id: string; spot: Spot }
type Open = "theme" | { id: string; spot?: Spot } | null;
/** iOS shows one modal at a time, so the next page waits until the last one has slid away. */
const GONE_MS = 400;

const STATE: Record<Machine["state"], string> = { online: "Notices, AI extras, savers, Git", connecting: "Connecting…", offline: "Doesn't answer now", removed: "It removed this phone", unknown: "Not reached yet" };

export function SettingsHub({ look, onLook, machines, book, desktops, links = {}, effects, tools, start = null, onStarted }: SettingsHubProps) {
  const inset = useSafeAreaInsets(), [open, setOpen] = useState<Open>(null);
  const now = useRef({ machines, onStarted }), waits = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { now.current = { machines, onStarted }; });
  useEffect(() => () => clearTimeout(waits.current), []);
  /** Only for a desktop that is still on the list by then. */
  const next = (id: string, go: () => void) => { clearTimeout(waits.current); waits.current = setTimeout(() => { if (now.current.machines.some((m) => m.id === id && m.state !== "removed")) go(); }, GONE_MS); };
  useEffect(() => { if (start) { next(start.id, () => setOpen(start)); now.current.onStarted?.(); } }, [start]);
  const away = (f?: (id: string) => void) => f && ((id: string) => { setOpen(null); next(id, () => f(id)); });
  /** A newer tap takes the place of one that still waits. */
  const show = (x: Open) => { clearTimeout(waits.current); setOpen(x); };
  const doors: HubLinks = { connection: away(links.connection), profiles: away(links.profiles), automations: away(links.automations), usage: away(links.usage), more: links.more?.map((m) => ({ ...m, onOpen: away(m.onOpen)! })) };
  // By id, each time: a desktop that is unpaired while its page is open takes the page along.
  const at = open && open !== "theme" ? machines.find((m) => m.id === open.id && m.state !== "removed") : undefined, gone = !!open && open !== "theme" && !at;
  // And for good: paired again, it doesn't open by itself.
  useEffect(() => { if (gone) setOpen(null); }, [gone]);
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inset.bottom + 20 }}>
      {desktops}
      <Label>This phone</Label>
      <Group><Row first title="Theme" sub={lookWords(look)} onPress={() => show("theme")} /></Group>
      {effects}
      <Note>Text size and reduced motion follow this phone's own settings.</Note>
      {machines.length > 0 && (
        <View>
          <Label>Settings of a desktop</Label>
          <Group>
            {machines.map((m, i) => (
              <Row key={m.id} first={!i} title={tellApart(machines, m.id, m.name)} sub={(m.state === "offline" && m.trouble) || STATE[m.state]} lead={<MachineDot machine={m} />} hint="Opens that desktop's settings"
                onPress={m.state === "removed" ? undefined : () => show({ id: m.id })} />
            ))}
          </Group>
          <Note>A change here is made on that desktop, for every project and everybody who uses it.</Note>
        </View>
      )}
      {tools}
      {open === "theme" && <ThemePage look={look} onLook={onLook} onBack={() => setOpen(null)} />}
      {at && <DesktopSettings key={at.id} machine={at} book={book} links={doors} start={open !== "theme" ? open?.spot : undefined} onClose={() => setOpen(null)} />}
    </ScrollView>
  );
}
