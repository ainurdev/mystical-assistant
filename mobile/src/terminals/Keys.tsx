/* Typing: the keys a phone's keyboard lacks, and three ways to use its keyboard.

   "Line": words are written here first and leave with Enter, as one message. It suits a phone's
   keyboard, and a link that drops leaves the line where it was. "Keys": each letter leaves as it is
   typed, for programs that take single keys and for Tab. It says first what that means. "Protected":
   one line that isn't shown, for a password (Protected.tsx).

   Nothing waits here to be sent later: when a send isn't taken, it says so. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, ScrollView, TextInput, View } from "react-native";
import { badLine, createTyping, FIELD_MAX, sayBadLine, typed, type Attached, type Key, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { Button, Tap, Txt, useLook } from "../sidebar";
import { Buttons, Care, Note } from "./parts";
import { Protected, type Cover } from "./Protected";

type Cap = { cap: string; say: string } & ({ key: Key } | { ctrl: string });
const CAPS: readonly Cap[] = [
  { cap: "Esc", say: "Escape", key: "esc" }, { cap: "Tab", say: "Tab", key: "tab" }, { cap: "^C", say: "Control C, stop what runs", ctrl: "c" },
  { cap: "↑", say: "Up", key: "up" }, { cap: "↓", say: "Down", key: "down" }, { cap: "←", say: "Left", key: "left" }, { cap: "→", say: "Right", key: "right" },
  { cap: "Enter", say: "Enter", key: "enter" }, { cap: "⇧Tab", say: "Shift Tab", key: "back-tab" }, { cap: "Home", say: "Home", key: "home" }, { cap: "End", say: "End of line", key: "end" },
  { cap: "PgUp", say: "Page up", key: "page-up" }, { cap: "PgDn", say: "Page down", key: "page-down" }, { cap: "Del", say: "Delete", key: "delete" }, { cap: "⌫", say: "Backspace", key: "backspace" },
];
type Mode = "line" | "keys" | "protected";
const MODES: readonly { mode: Mode; name: string; say: string }[] = [
  { mode: "line", name: "Line", say: "Line: write it here, then send it" },
  { mode: "keys", name: "Keys", say: "Keys: each key goes at once" },
  { mode: "protected", name: "Protected", say: "Protected: one line as dots, for a password" },
];
const PLAIN = { autoCapitalize: "none", autoCorrect: false, autoComplete: "off", textContentType: "none", spellCheck: false, smartInsertDelete: false, importantForAutofill: "no", disableFullscreenUI: true } as const;
const LOST = "Not connected, so nothing was sent.";

export function Keys({ client, to, live, link, desktop, name, cover, onProtected }: { client: TerminalsClient; to: Attached; live: boolean; link: number; desktop: string; name: string; cover: Cover; /** Before the protected line is drawn. */ onProtected: () => void }) {
  const { c, theme, face } = useLook();
  const [mode, setMode] = useState<Mode>("line"), [picking, setPicking] = useState(false), [warned, setWarned] = useState(false);
  const [text, setText] = useState(""), [ctrl, setCtrl] = useState(false), [said, setSaid] = useState<string | null>(null), [on, setOn] = useState(false);
  // What the line held at the last change: two can come before a new drawing.
  const held = useRef(""), [keys] = useState(() => createTyping());
  const put = (s: string) => { held.current = s; setText(s); };
  const empty = useCallback(() => { keys.clear(); setText(""); }, [keys]);
  const sent = (ok: boolean) => { setSaid(ok ? null : LOST); return ok; };

  // Letters that went already have no business staying in the field.
  useEffect(() => { if (mode === "keys") empty(); }, [mode, live, link, empty]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s !== "active" && mode === "keys") empty(); });
    return () => sub.remove();
  }, [mode, empty]);

  const withCtrl = (came: string) => {
    setCtrl(false);
    if ([...came].length !== 1 || !to.ctrl(came)) setSaid(live ? "Ctrl goes with a letter." : LOST); else setSaid(null);
  };
  const line = (now: string) => {
    const came = typed(held.current, now).text;
    if (!ctrl || !came) { setSaid(null); return put(now); }
    // The letter was for Ctrl, not for the line.
    setText(now); requestAnimationFrame(() => setText(held.current));
    withCtrl(came);
  };
  const direct = (now: string) => {
    const { back, text: came } = keys.change(now), why = badLine(came);
    setText(now);
    if (ctrl && came) { empty(); return withCtrl(came); }
    if (why) { empty(); return setSaid(sayBadLine(why)); }
    if (!back && !came) return;
    if (!sent((!back || to.key("backspace", back)) && (!came || to.type(came))) || now.length > FIELD_MAX) empty();
  };
  const enter = () => {
    if (mode === "keys") { sent(to.key("enter")); return empty(); }
    const why = badLine(text);
    if (why) return setSaid(sayBadLine(why));
    if (sent(text ? to.line(text) : to.key("enter"))) put("");
  };
  const turn = (m: Mode) => { setPicking(false); if (m === mode) return; if (m === "protected") onProtected(); setMode(m); setSaid(null); setCtrl(false); keys.clear(); put(""); };

  const cap = { minWidth: 48, minHeight: 48, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, borderWidth: 1, borderColor: c.line2, backgroundColor: c.panel } as const;
  const now = MODES.find((m) => m.mode === mode)!, asks = mode === "keys" && !warned;
  const switcher = <Tap label={`${now.say}. Change`} state={{ expanded: picking }} onPress={() => setPicking(!picking)} style={cap}><Txt size={14} w="600" color={c.acc}>{now.name}</Txt></Tap>;
  return (
    <View style={{ gap: 6 }}>
      {said && <Note say tone="bad">{said}</Note>}
      {picking && (
        <View accessibilityRole="radiogroup" accessibilityLabel="How to type" style={{ gap: 6 }}>
          {MODES.map((m) => <Tap key={m.mode} label={m.say} role="radio" state={{ checked: m.mode === mode }} onPress={() => turn(m.mode)} style={[cap, { alignItems: "flex-start" }, m.mode === mode && { borderColor: c.acc, backgroundColor: c.sel }]}><Txt size={14} w="600" color={c.txb}>{m.say}</Txt></Tap>)}
        </View>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
        {mode === "protected" ? switcher : <Tap label="Control, for the next letter" role="togglebutton" state={{ checked: ctrl }} disabled={!live || asks} onPress={() => setCtrl(!ctrl)} style={[cap, ctrl && { borderColor: c.acc, backgroundColor: c.sel }]}><Txt size={14} w="600" color={!live || asks ? c.txd : c.txb}>Ctrl</Txt></Tap>}
        {CAPS.map((k) => (
          <Tap key={k.cap} label={k.say} disabled={!live} onPress={() => { setCtrl(false); if (mode === "keys") empty(); sent("key" in k ? to.key(k.key) : to.ctrl(k.ctrl)); }} style={cap}><Txt size={14} w="600" color={live ? c.txb : c.txd}>{k.cap}</Txt></Tap>
        ))}
      </ScrollView>
      {mode === "protected" ? <Protected client={client} to={to} live={live} link={link} desktop={desktop} cover={cover} /> : asks ? (
        <Care title="Each key goes at once">
          <Note tone="care">{`${desktop} gets every letter as you type it, before you can look it over. This phone may show or read out the letters, and the keyboard sees them. Don't type a password this way.`}</Note>
          <Buttons>
            <Button label="Back to Line" onPress={() => turn("line")} />
            <Button label="Protected line" onPress={() => turn("protected")} />
            <Button primary label="Use Keys" onPress={() => setWarned(true)} />
          </Buttons>
        </Care>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
          {switcher}
          <TextInput key={mode} {...PLAIN} value={text} onChangeText={mode === "line" ? line : direct} onSubmitEditing={enter} submitBehavior="submit" returnKeyType="send" editable={mode === "line" || live}
            onKeyPress={(e) => { if (mode === "keys" && e.nativeEvent.key === "Backspace" && keys.backspace()) sent(to.key("backspace")); }}
            // Android has no other field that leaves words alone; on iPhone this one has no emoji key.
            keyboardType={mode === "keys" ? Platform.select({ android: "visible-password", default: "ascii-capable" }) : "default"}
            placeholder={ctrl ? "Ctrl and…" : mode === "line" ? "Type a line" : "Each key goes at once"} placeholderTextColor={c.txd} accessibilityLabel={mode === "line" ? `Line for ${name}` : `Keys for ${name}, each goes at once`}
            caretHidden={mode === "keys"} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} onFocus={() => setOn(true)} onBlur={() => { setOn(false); if (mode === "keys") empty(); }}
            style={[{ flex: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: mode === "keys" ? "transparent" : c.txb, fontSize: 16 }, face("400", true)]} />
          {mode === "line" && <Button primary label="Send" disabled={!live} onPress={enter} />}
        </View>
      )}
    </View>
  );
}
