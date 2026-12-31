/* The Browser tab: which tabs the open chat's shared browser has on its desktop, after a press and as words only.
   It is a tab and no screen over the chat: on Android a dialog is a window of its own, which the shield that hides it
   from the app switcher may not cover. The two ways to it in a chat only lead here, and hand over no address. */
import { createContext, useContext, type ReactNode } from "react";
import { View } from "react-native";
import { SharedBrowserPanel } from "../browserView";
import type { BrowserLooks } from "../../../shared/browserView/index.ts";
import type { EventRow } from "../../../shared/eventRows/index.ts";
import { useStore, type PhoneControls } from "../controls";
import { useChatSession } from "../sessions";
import { Button, Txt, useLook, type ChatContext, type DetailTab } from "../sidebar";
import { browserTarget } from "./browser.ts";
import { openName, rowSpot } from "./chatLabel";
import { asOfNow, type Listed } from "./latest";
import { shield } from "./shield";

export const BROWSER_TAB: DetailTab = { key: "browser", icon: "laptop", label: "Browser" };

export function BrowserTab({ looks, at, desktop, desktops, lets, chats, rowOf }: { looks: BrowserLooks; /** Their level counts at once: the open chat can take a while to hear that it was lowered. */ desktops: Listed; at: ChatContext; rowOf: PhoneControls["rowOf"]; desktop: string; /** False once this desktop refused the phone or another machine answered for it. */ lets: boolean; chats: Parameters<typeof browserTarget>[2] }) {
  const { c } = useLook(), open = useChatSession(at.ref.machine, at.ref.id), now = open.session ? asOfNow(desktops, open.now) : null, target = browserTarget(now, lets, chats), row = useStore(rowOf(at.ref.machine, at.ref.id));
  if (!target || !now) return <Txt color={c.txm} style={{ padding: 16 }}>{`${desktop} hasn't said that this phone may see this chat's browser.`}</Txt>;
  const { tabsOf } = target, name = openName(now, row, at), spot = tabsOf.k === "parent" ? rowSpot(rowOf(at.ref.machine, tabsOf.id).get(), tabsOf.title) : name.spot;
  return <SharedBrowserPanel looks={looks} target={target} desktop={desktop} chat={name.chat} spot={spot} project={at.project?.name ?? target.project} shield={shield} />;
}

const Way = createContext<(() => void) | null>(null);
/** Round a chat: `onOpen` shows its Browser tab. */
export function WithBrowser({ onOpen, children }: { onOpen: () => void; children: ReactNode }) { return <Way.Provider value={onOpen}>{children}</Way.Provider>; }
function ToBrowser() {
  const open = useContext(Way);
  return open && <View style={{ alignItems: "flex-start", marginTop: 8 }}><Button label="The browser's tabs now" onPress={open} /></View>;
}
/** Under the row that says which of the two browsers a chat uses. The Mystical browser's own row is about another one. */
export const underRow = (row: EventRow): ReactNode => (row.kind === "browser" && row.quiet ? <ToBrowser /> : null);
