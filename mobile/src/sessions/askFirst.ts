/* The one question before a message goes: what it is sent into, in shared/sessions firstReview's words. */
import { Alert } from "react-native";
import { linkHolds } from "../chatLinks/holds";

export function askFirst(desktop: string, words: string, go: () => void): void {
  const free = linkHolds.hold();
  Alert.alert(`Send this to ${desktop}?`, words, [{ text: "Don't send", style: "cancel", onPress: free }, { text: "Send anyway", onPress: () => { free(); go(); } }], { cancelable: true, onDismiss: free });
}
