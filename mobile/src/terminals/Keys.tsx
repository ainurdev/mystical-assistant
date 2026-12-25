/* Typing: the keys a phone's keyboard lacks, and one field with two ways to use it.

   "Line": words are written here first and leave with Enter, as one message. It suits a phone's
   keyboard, and a link that drops leaves the line where it was. "Keys": each letter leaves as it is
   typed, for programs that take single keys, for Tab and for passwords, which the field doesn't show.

   Nothing waits here to be sent later: when a send isn't taken, it says so. */
import { useRef, useState } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { badLine, sayBadLine, typed, type Attached, type Key } from "../../../shared/terminals/index.ts";
import { Button, Tap, Txt, useLook } from "../sidebar";
import { Note } from "./parts";

type Cap = { cap: string; say: string } & ({ key: Key } | { ctrl: string });
const CAPS: readonly Cap[] = [
  { cap: "Esc", say: "Escape", key: "esc" }, { cap: "Tab", say: "Tab", key: "tab" }, { cap: "^C", say: "Control C, stop what runs", ctrl: "c" },
  { cap: "↑", say: "Up", key: "up" }, { cap: "↓", say: "Down", key: "down" }, { cap: "←", say: "Left", key: "left" }, { cap: "→", say: "Right", key: "right" },
  { cap: "Enter", say: "Enter", key: "enter" }, { cap: "⇧Tab", say: "Shift Tab", key: "back-tab" }, { cap: "Home", say: "Home", key: "home" }, { cap: "End", say: "End of line", key: "end" },
  { cap: "PgUp", say: "Page up", key: "page-up" }, { cap: "PgDn", say: "Page down", key: "page-down" }, { cap: "Del", say: "Delete", key: "delete" }, { cap: "⌫", say: "Backspace", key: "backspace" },
];
const PLAIN = { autoCapitalize: "none", autoCorrect: false, autoComplete: "off", spellCheck: false, smartInsertDelete: false, importantForAutofill: "no" } as const;
const LOST = "Not connected, so nothing was sent.";

export function Keys({ to, live, name }: { to: Attached; live: boolean; name: string }) {
  const { c, theme, face } = useLook();
  const [mode, setMode] = useState<"line" | "keys">("line"), [text, setText] = useState(""), [ctrl, setCtrl] = useState(false), [said, setSaid] = useState<string | null>(null), [on, setOn] = useState(false);
  // What the field held at the last change: two can come before a new drawing.
  const held = useRef("");
  const put = (s: string) => { held.current = s; setText(s); };
  const sent = (ok: boolean) => { setSaid(ok ? null : LOST); return ok; };

  const change = (now: string) => {
    const { back, text: came } = typed(held.current, now);
    if (ctrl && came) {
      setCtrl(false);
      // The letter was for Ctrl, not for the line.
      setText(now); requestAnimationFrame(() => setText(held.current));
      if ([...came].length !== 1 || !to.ctrl(came)) setSaid(live ? "Ctrl goes with a letter." : LOST); else setSaid(null);
      return;
    }
    if (mode === "line") { setSaid(null); return put(now); }
    const why = badLine(came);
    if (why) { setSaid(sayBadLine(why)); setText(now); requestAnimationFrame(() => setText(held.current)); return; }
    const ok = (!back || to.key("backspace", back)) && (!came || to.type(came));
    sent(ok);
    put(ok && now.length < 200 ? now : "");
  };
  const enter = () => {
    if (mode === "keys") { sent(to.key("enter")); return put(""); }
    const why = badLine(text);
    if (why) return setSaid(sayBadLine(why));
    if (sent(text ? to.line(text) : to.key("enter"))) put("");
  };
  const turn = () => { setMode(mode === "line" ? "keys" : "line"); setSaid(null); put(""); };

  const cap = { minWidth: 48, minHeight: 48, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, borderWidth: 1, borderColor: c.line2, backgroundColor: c.panel } as const;
  return (
    <View style={{ gap: 6 }}>
      {said && <Note say tone="bad">{said}</Note>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
        <Tap label="Control, for the next letter" role="togglebutton" state={{ checked: ctrl }} disabled={!live} onPress={() => setCtrl(!ctrl)} style={[cap, ctrl && { borderColor: c.acc, backgroundColor: c.sel }]}><Txt size={14} w="600" color={!live ? c.txd : c.txb}>Ctrl</Txt></Tap>
        {CAPS.map((k) => (
          <Tap key={k.cap} label={k.say} disabled={!live} onPress={() => { setCtrl(false); sent("key" in k ? to.key(k.key) : to.ctrl(k.ctrl)); }} style={cap}><Txt size={14} w="600" color={live ? c.txb : c.txd}>{k.cap}</Txt></Tap>
        ))}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <Tap label={mode === "line" ? "Sending whole lines. Switch to single keys" : "Sending each key. Switch to whole lines"} onPress={turn} style={cap}><Txt size={14} w="600" color={c.acc}>{mode === "line" ? "Line" : "Keys"}</Txt></Tap>
        <TextInput key={mode} {...PLAIN} value={text} onChangeText={change} onSubmitEditing={enter} submitBehavior="submit" returnKeyType="send" editable={mode === "line" || live}
          onKeyPress={(e) => { if (mode === "keys" && e.nativeEvent.key === "Backspace" && !held.current) sent(to.key("backspace")); }}
          // Android has no other field that leaves words alone; on iPhone this one has no emoji key.
          keyboardType={mode === "keys" ? Platform.select({ android: "visible-password", default: "ascii-capable" }) : "default"}
          placeholder={ctrl ? "Ctrl and…" : mode === "line" ? "Type a line" : "Each key goes at once"} placeholderTextColor={c.txd} accessibilityLabel={mode === "line" ? `Line for ${name}` : `Keys for ${name}`}
          caretHidden={mode === "keys"} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
          style={[{ flex: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: mode === "keys" ? "transparent" : c.txb, fontSize: 16 }, face("400", true)]} />
        {mode === "line" && <Button primary label="Send" disabled={!live} onPress={enter} />}
      </View>
    </View>
  );
}
