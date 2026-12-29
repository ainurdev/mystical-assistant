/** The question before a new chat's first message. The system's own dialog: it reads and scrolls
 *  well at any text size.
 *  shortcut: it can't change the mode, only say it. A picker belongs beside Start (the shell's
 *  `runOptions`) and in the composer (`extras.options`). */
import { Alert } from "react-native";
import { linkHolds } from "../chatLinks/holds";
import type { Confirm } from "../data/desktops";

export const confirmStart: Confirm = ({ machine, project, worktree, talk, mode }) => new Promise((say) => {
  // Its sheet may be gone by now, so the question holds links back itself.
  const free = linkHolds.hold(), done: typeof say = (x) => { free(); say(x); };
  const unread = mode.tone === "unread", unknown = unread || mode.tone === "unknown";
  Alert.alert(`Send this to ${machine}?`, `New chat in ${project}, ${worktree ? `in the worktree ${worktree}. Leave that folder in place until the work is done: without it ${machine} can go on in the main checkout` : talk ? "a place to talk, with no code" : "in its main checkout"}.\n\nPermissions: ${mode.label}. ${mode.text}`, [
    ...(unknown ? [{ text: "Check again", onPress: () => done("check") }] : []),
    { text: "Don't send", style: "cancel" as const, onPress: () => done("no") },
    ...(unread ? [] : [{ text: unknown ? "Send anyway" : "Send", onPress: () => done("send") }]),
  ], { cancelable: true, onDismiss: () => done("no") });
});
