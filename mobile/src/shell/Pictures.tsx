/* Pictures round an open chat: the one gallery that its transcript, its message and its files open in, and the
   picture on its way from the clipboard into the message. What a paste may do is in paste.ts; this shows it. */
import { useEffect, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { accessOf, stagedPictures, textPictures, type Pictures } from "../../../shared/gallery/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { useStore } from "../controls";
import { ChatGallery, PictureButton } from "../gallery";
import { useChatSession, type CaretAt } from "../sessions";
import { Button, Txt, useLook, type ChatContext } from "../sidebar";
import { accessNow, levelNow, type Listed } from "./latest";
import type { PasteDesk } from "./paste";

/** Round the whole chat, by the latest word of its desktop to any part of the app. `lets` false: this desktop refused the phone or another machine answered for it, and nothing is asked or kept. */
export function WithPictures({ pictures, desktops, at, desktop, lets, children }: { pictures: Pictures; desktops: Listed; at: ChatContext; desktop: string; lets: boolean; children: ReactNode }) {
  const open = useChatSession(at.ref.machine, at.ref.id), now = lets && open.session ? open.now : null;
  const may = now && !now.received ? accessNow(desktops, now) : "received", access = now && may !== "received" ? accessOf({ may, level: levelNow(desktops, now.nodeId, now.desktop?.rights.level) }) : null;
  return <ChatGallery pictures={pictures} nodeId={at.ref.machine} chatId={at.ref.id} desktop={desktop} access={access} latest={now?.link === "online" ? now.chat?.updated : null}>{children}</ChatGallery>;
}

/** In the message box, over the words: the pictures named in them, and one that is on its way there. */
export function MessagePictures({ desk, now, session, caret }: { desk: PasteDesk; now: Snapshot; session: ChatSession; caret: CaretAt }) {
  const { c } = useLook(), { nodeId, chatId, draft, busy, held, access, received, project } = now, at = { nodeId, chatId };
  const p = useStore(desk.of(nodeId, chatId)), landed = p?.step === "landed", unsure = !!draft.unsure;
  // Here and nowhere else, so it is always this chat's own box. Again whenever something that kept it out has changed.
  useEffect(() => { if (landed) { const to = desk.land(session, caret.get()); if (to !== null) caret.put(to); } }, [desk, session, caret, landed, busy, held, unsure, access, received, project]);
  const all = [...desk.local(at, textPictures(draft.text, "draft", "")), ...stagedPictures(p?.picture ? [p.picture] : [], "pasted")];
  if (!all.length && !p) return null;
  return (
    <View testID="message-pictures" style={{ gap: 6, paddingTop: 8 }}>
      {all.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 12 }}>
          {all.map((x) => <PictureButton key={x.key} all={all} picture={x} size={48} />)}
        </ScrollView>
      )}
      {p && (
        <View style={{ gap: 6, paddingHorizontal: 12 }}>
          <Txt testID="paste-note" size={13} lead={1.4} color={p.step === "failed" ? c.warn : c.txm} accessibilityLiveRegion="polite">{p.say}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {p.step === "failed" && p.again && <Button label="Try again" onPress={() => desk.again(at)} />}
            {(p.step === "choose" || p.step === "failed") && p.attach && <Button label="Attach it" onPress={() => void desk.attach(at)} />}
            <Button label={p.picture ? "Leave it out" : "Close"} onPress={() => desk.leave(at)} />
          </View>
        </View>
      )}
    </View>
  );
}
