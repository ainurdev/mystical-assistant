/* A chat's shared browser, as its desktop describes it: the tabs, which one is on screen, and how to get
   to it there. No page runs here and no address is opened. Nothing is asked until a person presses, and
   nothing is asked again by itself: what is seen goes when the app leaves the front, the chat or its
   turn changes, or the screen closes (shared/browserView/look.ts).

   `SharedBrowserPanel` stands in the shell's detail slot, whose frame names the desktop and has the way
   back. `SharedBrowserSheet` is the same over a chat, with a header of its own. */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import {
  BEFORE, cantLook, desktopSteps, DIALOGS, EMPTY, explain, goneLine, headline, plainPlace, PRIVATE, sayProblem, scope, SHARED, tabTitle, targetKey, WHY_NO_PICTURE,
  type BrowserLooks, type BrowserSeen, type BrowserTab, type BrowserTarget,
} from "../../../shared/browserView/index.ts";
import { Button, IconButton, Txt, useLook } from "../sidebar";

/** Hides the screen from screenshots and the app switcher until the returned call. One stable function. */
export type BrowserShield = () => () => void;
export interface SharedBrowserProps {
  /** One for the app. */
  looks: BrowserLooks;
  target: BrowserTarget;
  /** The desktop's name, and the chat's title, as the app shows them. */
  desktop: string;
  chat: string;
  /** Said in place of a name in the steps at the desktop: of the chat to open there, a helper's parent included. */
  spot?: string;
  /** Its name, as the app shows it for this chat. */
  project: string;
  shield?: BrowserShield;
}

export function SharedBrowserPanel({ looks, target, desktop, chat, spot, project, shield }: SharedBrowserProps) {
  const inset = useSafeAreaInsets(), key = targetKey(target), held = useSyncExternalStore(looks.subscribe, looks.get);
  useEffect(() => { looks.aim(target); }, [looks, key]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s !== "active") looks.leave(); });
    return () => { sub.remove(); looks.aim(null); };
  }, [looks]);
  useEffect(() => shield?.(), [shield]);

  // Between turning to another chat and `aim`, what is held is still the one before.
  const is = looks.about(target) ? held : EMPTY, off = cantLook(target), gone = goneLine(is.gone);
  // A press of a drawing that is gone, as from before the access was lowered, is about another target and asks nothing.
  const press = () => { if (looks.about(target)) void looks.look(); };
  const about = (
    <View style={{ gap: 10 }}>
      {scope(target, desktop, chat, project).map(([name, value]) => <Fact key={name} name={name} value={value} />)}
      <Say>{SHARED}</Say>
      <Say>{PRIVATE}</Say>
    </View>
  );
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", gap: 18, paddingHorizontal: 16, paddingTop: 16, paddingBottom: inset.bottom + 24 }}>
      <View accessibilityLiveRegion="polite" style={{ gap: 10 }}>
        {off ? <Say tone="care">{sayProblem(off, desktop)}</Say>
          : is.problem ? <Say tone="bad">{sayProblem(is.problem, desktop)}</Say>
            : is.seen ? <Seen seen={is.seen} at={is.at} desktop={desktop} />
              : <>{gone && <Say tone="care">{gone}</Say>}<Say>{BEFORE}</Say></>}
      </View>
      {!off && !is.seen && !is.problem && about}
      {!off && <Button primary={!is.seen} disabled={is.looking} label={is.looking ? `Asking ${desktop}…` : is.seen || is.problem || gone ? "Look again" : "Look at the tabs"} onPress={press} />}
      {!off && (is.seen || is.problem) && <Part title="What you asked about">
        {about}
        {is.seen && is.seen.engine !== "app" && <Say>{DIALOGS}</Say>}
      </Part>}
      <Part title="See the page itself">
        <Say>{WHY_NO_PICTURE}</Say>
        {desktopSteps(desktop, chat, target.tabsOf, spot).map((s, i) => <Txt key={i} size={15} lead={1.4}>{`${i + 1}. ${s}`}</Txt>)}
      </Part>
    </ScrollView>
  );
}

export function SharedBrowserSheet({ onClose, ...rest }: SharedBrowserProps & { onClose: () => void }) {
  useHold(true);
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 4, paddingRight: 14, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="x" label="Close" onPress={onClose} />
          <View style={{ flex: 1 }}>
            <Txt size={16.5} w="700" color={c.txb} accessibilityRole="header">Shared browser</Txt>
            <Txt size={12.5} color={c.txm} lines={2}>{`${rest.desktop}, ${rest.project}, ${rest.chat}`}</Txt>
          </View>
        </View>
        <SharedBrowserPanel {...rest} />
      </View>
    </Modal>
  );
}

function Seen({ seen, at, desktop }: { seen: BrowserSeen; at: number; desktop: string }) {
  const { c, theme } = useLook();
  return (
    <>
      <Txt size={17} w="700" color={c.txb} accessibilityRole="header">{headline(seen, desktop)}</Txt>
      <Say>{explain(seen)}</Say>
      {seen.tabs.length > 0 && (
        <View style={{ borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
          {seen.tabs.map((t, i) => <Tab key={i} tab={t} first={!i} loading={t.onScreen && seen.loading} />)}
        </View>
      )}
      {seen.more > 0 && <Say>{`And ${seen.more} more, on the desktop.`}</Say>}
      {seen.last && <Say>{`Last address: ${plainPlace(seen.last)}`}</Say>}
      <Say>{`As of ${new Date(at).toLocaleTimeString()}. It can have changed since.`}</Say>
    </>
  );
}

function Tab({ tab, first, loading }: { tab: BrowserTab; first: boolean; loading: boolean }) {
  const { c } = useLook(), mark = tab.onScreen ? (loading ? "On screen, loading" : "On screen") : null, where = plainPlace(tab.place), title = tabTitle(tab);
  return (
    <View accessible accessibilityLabel={[mark, title, where].filter(Boolean).join(". ")} style={{ gap: 3, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {mark && <Txt size={13} w="600" color={c.info}>{mark}</Txt>}
      <Txt size={15} w="600" lead={1.35} color={c.txb} lines={3}>{title}</Txt>
      {where !== title && <Txt mono size={13} lead={1.4} color={c.txm}>{where}</Txt>}
    </View>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  const { c } = useLook();
  return <View accessible accessibilityLabel={`${name}: ${value}`} style={{ gap: 2 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt size={15} lead={1.4} color={c.txb}>{value}</Txt></View>;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 8, paddingTop: 16, borderTopWidth: 1, borderTopColor: c.line }}><Txt size={15} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>{children}</View>;
}

function Say({ children, tone }: { children: string; tone?: "care" | "bad" }) {
  const { c } = useLook();
  return <Txt size={14.5} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={tone === "bad" ? "alert" : undefined}>{children}</Txt>;
}
