/* The words that go with a Deny. They are kept in memory for one card and one desktop, never
   stored, and gone with the chat's screen. A card that comes back after a lost answer finds them
   again; another card doesn't. */
import { useCallback, useState } from "react";
import { TextInput, View } from "react-native";
import { cardId } from "../../../shared/cardDetails/index.ts";
import type { CardRef } from "../../../shared/node/index.ts";
import { Tap, Txt, useLook } from "../sidebar";

export interface Words { text: string; set: (text: string) => void }

/** Call it where the card is picked, not in the card: a card shown anew has a new key and starts over. */
export function useWords(nodeId: string, ref: CardRef | undefined): Words {
  const [kept, keep] = useState({ id: "", text: "" }), id = ref ? cardId(nodeId, ref) : "";
  const set = useCallback((text: string) => keep({ id, text }), [id]);
  return { text: id && kept.id === id ? kept.text : "", set };
}

/** `onTyping`: the keyboard is for this card, so the card must not fold for it. */
export function ReasonField({ words, wrong, disabled, onTyping }: { words: Words; wrong: string | null; disabled: boolean; onTyping?: () => void }) {
  const { c, theme, face, scale } = useLook();
  const [open, setOpen] = useState(!!words.text);
  if (!open) {
    return (
      <Tap label="Say why, with a Deny" disabled={disabled} onPress={() => setOpen(true)} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 4, borderRadius: theme.radius.s }}>
        <Txt size={14} w="600" color={disabled ? c.txd : c.acc}>Say why, with a Deny</Txt>
      </Tap>
    );
  }
  return (
    <View style={{ gap: 5 }}>
      <TextInput testID="deny-reason" autoFocus={!words.text} value={words.text} onChangeText={words.set} onFocus={onTyping} editable={!disabled} multiline autoComplete="off" importantForAutofill="no"
        placeholder="Why not, or what to do instead" placeholderTextColor={c.txd} accessibilityLabel="Why not, or what to do instead. Sent with Deny."
        style={[{ minHeight: 48, maxHeight: 96 * Math.min(scale, 1.4), paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.txb, textAlignVertical: "top", borderWidth: 1, borderColor: wrong ? c.err : c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel2 }, face("400")]} />
      {!!wrong && <Txt size={13} lead={1.4} color={c.err} accessibilityLiveRegion="polite">{wrong}</Txt>}
    </View>
  );
}
