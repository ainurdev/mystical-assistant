/** What production shows while no desktop is paired. It has no button, because pairing isn't built yet. */
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/theme";

function Message({ title, text }: { title: string; text: string }) {
  const t = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={[s.page, { backgroundColor: t.canvas, paddingTop: top, paddingBottom: bottom }]}>
      <Text accessibilityRole="header" style={[s.title, { color: t.txb }]}>{title}</Text>
      <Text style={[s.text, { color: t.txd }]}>{text}</Text>
    </View>
  );
}

export const NoDesktop = () => (
  <Message title="No desktop paired" text="This app shows the chats on your own desktop. Pairing isn't in this build yet." />
);
export const ChatUnavailable = () => (
  <Message title="Chat unavailable" text="This build can't open chats yet." />
);

const s = StyleSheet.create({
  page: { flex: 1, justifyContent: "center", paddingHorizontal: 32, gap: 8 },
  title: { fontSize: 22, fontWeight: "600" },
  text: { fontSize: 16, lineHeight: 23 },
});
