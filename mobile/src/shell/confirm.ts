/** The question before a new chat's first message. The system's own dialog: it lies over the
 *  sheet with the draft, and reads and scrolls well at any text size.
 *  shortcut: it can't change the mode, only say it. A picker belongs beside Start (the shell's
 *  `runOptions`) once the client can set one. */
import { Alert } from "react-native";
import type { Confirm } from "../data/desktops";

export const confirmStart: Confirm = ({ machine, project, mode, canCheck }) => new Promise((done) => {
  Alert.alert(`Send this to ${machine}?`, `New chat in ${project}.\n\n${mode.line}`, [
    ...(!mode.known && canCheck ? [{ text: "Check again", onPress: () => done("check") }] : []),
    { text: "Don't send", style: "cancel" as const, onPress: () => done("no") },
    { text: mode.known ? "Send" : "Send anyway", onPress: () => done("send") },
  ], { cancelable: true, onDismiss: () => done("no") });
});
