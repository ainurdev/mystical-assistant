/* One private line, like a password a program asks for. It is written here as dots, shown who
   gets it, and sent once, by a tap. The app keeps it nowhere: it goes from the field with every
   send, whether or not it left, and when the connection, the app or the person goes.

   It can't promise more. The keyboard, the phone's own accessibility services, the clipboard it was
   pasted from and the program at the other end are not this app's, and the words below say so. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, TextInput, View } from "react-native";
import { markOf, sayBadLine, sayProblem, sendProtected, whoAsks, type Asking, type Attached, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Buttons, Note } from "./parts";

/** Hides the app's window from screenshots and the app switcher until the answer is called, and says
    when it does. The app's own, as in pairing. TerminalPage holds it, for its own window has to follow. */
export type Shield = (ready?: (ok: boolean) => void) => () => void;
/** `wait`: asked for, so nothing can be typed yet. `no`: there is none, or the phone refused. */
export type Cover = "wait" | "yes" | "no";

export function Protected({ client, to, live, link, desktop, cover }: { client: TerminalsClient; to: Attached; live: boolean; link: number; desktop: string; cover: Cover }) {
  const { c, theme, face } = useLook();
  const [text, setText] = useState(""), [seen, setSeen] = useState<Asking | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null), [on, setOn] = useState(false);
  // Another number: the person left the field, or the connection is another one. What was asked before that sends nothing.
  const turn = useRef(0);
  const drop = useCallback(() => { turn.current++; setText(""); setSeen(null); setBusy(false); }, []);
  const look = useCallback(async () => {
    const mine = ++turn.current;
    setBusy(true);
    const got = await whoAsks(client, to);
    if (mine !== turn.current) return;
    setBusy(false);
    setSeen(got.ok ? got.value : null);
    if (!got.ok) setSaid({ text: sayProblem(got.problem, desktop), bad: true });
  }, [client, to, desktop]);

  useEffect(() => { drop(); if (live) void look(); return drop; }, [live, link, look, drop]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { drop(); if (s === "active" && to.get().phase.k === "live") void look(); });
    return () => sub.remove();
  }, [drop, look, to]);

  const send = async () => {
    if (busy || !text || !seen || cover === "wait") return;
    const mine = ++turn.current, words = text;
    setText(""); setBusy(true); setSaid(null);
    const end = await sendProtected(client, to, words, seen, () => mine === turn.current && AppState.currentState === "active");
    if (mine !== turn.current) return;
    setBusy(false);
    if (end.k === "sent") { setSaid({ text: `Handed over for ${seen.title}, with Enter. Look above for its answer.`, bad: false }); return void look(); }
    if (end.k === "changed") { setSeen(end.now); return setSaid({ text: "Something changed there, so nothing was sent. Look at what runs now, and type it again if it is right.", bad: true }); }
    setSaid({ text: `${end.k === "bad" ? sayBadLine(end.why) : end.k === "no" ? sayProblem(end.problem, desktop) : "The connection changed."} Nothing was sent, and the field is empty again.`, bad: true });
  };

  return (
    <View style={{ gap: 6 }}>
      {!live ? <Note>Not connected. Anything typed here is gone.</Note> : !seen ? <Note>{busy ? `Asking ${desktop} what runs there…` : "Look first at what would get it."}</Note> : (
        <>
          <Txt size={14} lead={1.4} color={c.txh}>{`Goes to ${seen.title || "the shell"} on ${desktop}, in ${seen.where} (${markOf(seen)}).${seen.attached > 1 ? " Another window shows this terminal too." : ""}`}</Txt>
          {seen.atPrompt && <Note tone="care">{`Nothing seems to ask for a password. ${seen.title || "The shell"} would show it on the screen, run it as a command, and may keep it in its history.`}</Note>}
        </>
      )}
      {cover === "no" && <Note tone="care">This phone doesn't block screenshots here. The line stays dots, but what the terminal prints can be pictured.</Note>}
      {said && <Note say tone={said.bad ? "bad" : "quiet"}>{said.text}</Note>}
      <TextInput value={text} onChangeText={(s) => { setSaid(null); setText(s); }} secureTextEntry editable={live && !!seen && !busy && cover !== "wait"} submitBehavior="submit" returnKeyType="done"
        autoCapitalize="none" autoCorrect={false} spellCheck={false} smartInsertDelete={false} autoComplete="off" textContentType="none" importantForAutofill="no" disableFullscreenUI
        placeholder="Protected line" placeholderTextColor={c.txd} accessibilityLabel="Protected line, not sent until you press Send"
        selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
        style={[{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16 }, face("400")]} />
      <Txt size={13} lead={1.4} color={c.txd}>{`This app doesn't keep it or read it out. Your keyboard, this phone's accessibility services and the program on ${desktop} still get it, and a paste stays on the clipboard.`}</Txt>
      <Buttons>
        <Button label="Look again" disabled={!live || busy} onPress={() => { setSaid(null); void look(); }} />
        <Button primary label={busy ? "Checking…" : seen?.atPrompt ? "Send to the shell anyway" : "Send"} disabled={!live || !seen || busy || !text} onPress={() => void send()} />
      </Buttons>
    </View>
  );
}
