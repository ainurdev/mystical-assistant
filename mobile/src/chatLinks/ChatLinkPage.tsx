/* What a link opens: a page over everything, that changes nothing of what is under it.

   A chat's link can't say which desktop it means, so a person picks one, hears whether that
   desktop's list has the chat, and opens it. Until then no request leaves, no chat is named, and
   which desktops have the id isn't said. A link that couldn't be shown leaves one line at the top.
   That line is no modal, so it can stand under any. All rules are in shared/chatLinks. */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { linkWords as say, type LinkInbox, type Match } from "../../../shared/chatLinks/index.ts";
import { LinkRow } from "../profiles";
import { Note, Page } from "../profiles/parts";
import { Button, Group, IconButton, Label, Txt, useLook, type Machine, type OpenChat, type SidebarData } from "../sidebar";
import { ageOf } from "../sidebar/model";
import { Unheld } from "./holds";

export interface ChatLinkPageProps {
  inbox: LinkInbox;
  /** What is on screen now. */
  data: SidebarData;
  /** The newest there is, asked at the press. */
  latest: () => SidebarData;
  /** Called once for a press, only for a chat in that desktop's list at that moment. */
  onOpenChat: (chat: OpenChat) => void;
}

const STATE: Record<Machine["state"], string | undefined> = { online: undefined, connecting: "Connecting", unknown: "Connecting", offline: "Doesn't answer", removed: "Removed this phone" };

export function ChatLinkPage({ inbox, data, latest, onOpenChat }: ChatLinkPageProps) {
  const at = useSyncExternalStore(inbox.subscribe, inbox.get);
  const link = at?.link, desktop = link?.kind === "chat" ? data.machines.find((m) => m.id === at?.picked) : undefined;
  return (
    <>
      <LinkNote inbox={inbox} />
      <Unheld.Provider value>
        <Page open={!!at} title={link ? say.TITLE[link.kind] : "Link"} on={desktop ? `On ${desktop.name}` : "From a link"} step={desktop?.id ?? link?.kind ?? "none"}
          onBack={desktop ? () => inbox.pick(null) : undefined} onClose={inbox.close}>
          {at?.more && <Note>{say.MORE}</Note>}
          {link?.kind === "app" && <><Note>{say.APP}</Note><Foot><Button primary label="Continue" onPress={inbox.close} /></Foot></>}
          {link?.kind === "unreadable" && <>{say.UNREADABLE.map((x) => <Note key={x}>{x}</Note>)}<Foot><Button primary label="Close" onPress={inbox.close} /></Foot></>}
          {link?.kind === "chat" && (desktop
            ? <Chosen key={desktop.id} inbox={inbox} desktop={desktop} data={data} latest={latest} onOpenChat={onOpenChat} />
            : <Which data={data} onPick={inbox.pick} onClose={inbox.close} />)}
        </Page>
      </Unheld.Provider>
    </>
  );
}

const Foot = ({ children }: { children: ReactNode }) => <View style={{ gap: 8, paddingTop: 16 }}>{children}</View>;

/** Said aloud at once, and drawn over a sheet. Under a page of its own window it is seen when that closes. */
function LinkNote({ inbox }: { inbox: LinkInbox }) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets();
  const why = useSyncExternalStore(inbox.subscribe, inbox.note);
  useEffect(() => { if (why) AccessibilityInfo.announceForAccessibility(say.REFUSED[why]); }, [why]);
  if (!why) return null;
  return (
    <View testID="link-note" style={{ position: "absolute", top: inset.top + 6, left: inset.left + 10, right: inset.right + 10, flexDirection: "row", alignItems: "center", maxWidth: 640, paddingLeft: 14, borderWidth: 1, borderColor: c.warn, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt size={14} lead={1.4} color={c.txb} style={{ flex: 1, paddingVertical: 10 }}>{say.REFUSED[why]}</Txt>
      <IconButton icon="x" label="Dismiss this note about a link" onPress={inbox.dismissNote} />
    </View>
  );
}

function Which({ data, onPick, onClose }: { data: SidebarData; onPick: (machine: string) => void; onClose: () => void }) {
  return (
    <>
      <Note>{say.ASK}</Note>
      {data.loading ? <Note>Reading which desktops this phone is paired with…</Note> : !data.machines.length ? <Note>{say.NO_DESKTOP}</Note> : (
        <>
          <Label>Which desktop is it on?</Label>
          <Group>{data.machines.map((m, i) => <LinkRow key={m.id} first={!i} label={m.name} sub={STATE[m.state]} onPress={() => onPick(m.id)} />)}</Group>
        </>
      )}
      <Foot><Button label="Don't open" onPress={onClose} /></Foot>
    </>
  );
}

function Chosen({ inbox, desktop, data, latest, onOpenChat }: { inbox: LinkInbox; desktop: Machine; data: SidebarData; latest: () => SidebarData; onOpenChat: (chat: OpenChat) => void }) {
  const now = useSeconds(), [changed, setChanged] = useState(false), found = inbox.look(data);
  if (!found) return null;
  const open = (seen: Match) => {
    const chat = inbox.open(seen, latest());
    if (chat) onOpenChat(chat); else setChanged(true);
  };
  return (
    <>
      <View accessibilityLiveRegion="polite">
        {changed && <Note>{say.CHANGED}</Note>}
        {"why" in found ? <Note>{say.sayNoMatch(found.why, desktop.name)}</Note> : (
          <>
            <Note>{say.found(desktop.name)}</Note>
            <Note>{`Last used: ${ageOf(found.match.at, now)}`}</Note>
            <Note>{say.opens}</Note>
          </>
        )}
      </View>
      <Foot>
        {"match" in found && <Button primary label={`Open on ${desktop.name}`} onPress={() => open(found.match)} />}
        <Button label="Choose another desktop" onPress={() => inbox.pick(null)} />
        <Button label="Don't open" onPress={inbox.close} />
      </Foot>
    </>
  );
}

/** Now, in seconds. A list grows old while nothing else changes on the page. */
function useSeconds(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 5000); return () => clearInterval(t); }, []);
  return now;
}
