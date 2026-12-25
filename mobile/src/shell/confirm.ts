/** The question before a new chat's first message. The system's own dialog: it reads and scrolls
 *  well at any text size.
 *  shortcut: it can't change the mode, only say it. A picker belongs beside Start (the shell's
 *  `runOptions`) and in the composer (`extras.options`). */
import { Alert } from "react-native";
import type { Confirm } from "../data/desktops";

export const confirmStart: Confirm = ({ machine, project, mode }) => new Promise((done) => {
  const unread = mode.tone === "unread", unknown = unread || mode.tone === "unknown";
  Alert.alert(`Send this to ${machine}?`, `New chat in ${project}.\n\nPermissions: ${mode.label}. ${mode.text}`, [
    ...(unknown ? [{ text: "Check again", onPress: () => done("check") }] : []),
    { text: "Don't send", style: "cancel" as const, onPress: () => done("no") },
    ...(unread ? [] : [{ text: unknown ? "Send anyway" : "Send", onPress: () => done("send") }]),
  ], { cancelable: true, onDismiss: () => done("no") });
});
