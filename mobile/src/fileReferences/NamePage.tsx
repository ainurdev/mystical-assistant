/* The page over the chat: the names, then what one of them would open, then Files. It draws a state
   and has no field to type a path in. */
import { useRef } from "react";
import { AccessibilityInfo, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { doubtOf, factsOf, sayWhy, written, type Choice, type Found, type Mention, type Why } from "../../../shared/fileReferences/index.ts";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";

export type Look = { k: "looking" } | { k: "found"; found: Found; busy?: boolean } | { k: "why"; why: Why } | null;

export interface NamePageProps {
  names: readonly Mention[]; pick: Mention | null; look: Look; leaving: boolean; desktop: string; project: string;
  onPick: (m: Mention) => void; onTake: (c: Choice) => void; onBrowse?: () => void; onBack: () => void; onClose: () => void; onGone: () => void;
}

export function NamePage({ names, pick, look, leaving, desktop, project, onPick, onTake, onBrowse, onBack, onClose, onGone }: NamePageProps) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useHold(true);
  return (
    <Modal visible={!leaving} animationType={still ? "none" : "slide"} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={onBack} onDismiss={onGone}
      onShow={() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }}>
      <View testID="named-files" accessibilityViewIsModal onAccessibilityEscape={onBack} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: pick && names.length > 1 ? 4 : 16, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {pick && names.length > 1 && <IconButton icon="chevron-left" label="Back to the names" onPress={onBack} />}
          <Txt ref={head} size={16} w="700" color={c.txb} accessibilityRole="header" style={{ flex: 1, paddingVertical: 6 }}>{pick ? "Open this file?" : "Files named in this answer"}</Txt>
          <IconButton icon="x" label="Close, back to the chat" onPress={onClose} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 16, paddingBottom: inset.bottom + 24 }}>
          {!pick ? names.map((m) => (
            <Tap key={written(m)} label={written(m)} hint="Shows which checkout it would be read from" onPress={() => onPick(m)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 8 }}>
              <Txt mono size={14} color={c.txh} style={{ flex: 1 }}>{written(m)}</Txt><Icon name="chevron-right" size={16} />
            </Tap>
          )) : (
            <>
              <View accessible accessibilityLabel={`The answer names ${written(pick)}`} style={{ gap: 2 }}><Txt size={13} color={c.txm}>The answer names</Txt><Txt mono size={14} color={c.txb}>{written(pick)}</Txt></View>
              {look?.k === "found" ? <Choices found={look.found} busy={!!look.busy} desktop={desktop} project={project} onTake={onTake} />
                : look?.k === "why" ? <Refused why={look.why} desktop={desktop} onAgain={() => onPick(pick)} />
                  : <Txt color={c.txm} accessibilityLiveRegion="polite">{`Asking ${desktop} where this chat works…`}</Txt>}
              {onBrowse && look && look.k !== "looking" && !(look.k === "found" && look.busy) && (
                <View style={{ gap: 8, alignItems: "flex-start" }}><Txt size={13.5} lead={1.45} color={c.txm}>Not the one you mean? Look for it by name in this chat's files.</Txt><Button label="Go to Files" onPress={onBrowse} /></View>
              )}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Refused({ why, desktop, onAgain }: { why: Why; desktop: string; onAgain: () => void }) {
  const { c } = useLook(), say = sayWhy(why, desktop);
  return <View style={{ gap: 10, alignItems: "flex-start" }}><Txt testID="named-files-why" lead={1.45} color={c.warn} accessibilityLiveRegion="polite">{say.text}</Txt>{say.again && <Button label="Look again" onPress={onAgain} />}</View>;
}

function Choices({ found, busy, desktop, project, onTake }: { found: Found; busy: boolean; desktop: string; project: string; onTake: (c: Choice) => void }) {
  const { c, theme } = useLook(), many = found.choices.length > 1;
  return (
    <>
      <View accessible accessibilityLiveRegion="polite" style={{ borderLeftWidth: 3, borderLeftColor: many ? c.warn : c.info, paddingLeft: 11 }}><Txt size={13.5} lead={1.45} color={c.txm}>{doubtOf(found.mention, found.choices.length)}</Txt></View>
      {found.choices.map((x) => (
        <View key={x.place.path} testID="named-file" style={{ gap: 10, padding: 14, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel2 }}>
          {many && <Txt w="700" color={c.txb} accessibilityRole="header">{x.moved ? "Where its agent went on" : "This chat's own folder"}</Txt>}
          {factsOf(x, found.mention, desktop, project).map(([k, v]) => (
            <View key={k} accessible accessibilityLabel={`${k}: ${v}`} style={{ gap: 1 }}><Txt size={13} color={c.txm}>{k}</Txt><Txt lead={1.4} mono={k === "Folder" || k === "File"} color={c.txh}>{v}</Txt></View>
          ))}
          <View style={{ flexDirection: "row" }}><Button primary={!many} disabled={busy} label={busy ? "Checking…" : many ? `Open from ${x.place.branch ?? "the main checkout"}` : "Open in Files"} onPress={() => onTake(x)} /></View>
        </View>
      ))}
      <Txt size={13.5} lead={1.45} color={c.txm}>{`Nothing of the file has been read yet, so it may not be there. Files reads it from ${desktop} after your press.`}</Txt>
    </>
  );
}
