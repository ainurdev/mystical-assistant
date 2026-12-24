/**
 * DEVELOPMENT ONLY. Two made-up desktops, enough to see and drive the shell: a list, a chat
 * that opens over it, and the way back. index.ts is the only file that may load src/dev/.
 *
 * Throwaway by design: D · Sidebar replaces FixtureHome and the real transcript replaces
 * FixtureChat. Don't grow either; give the integrated modules a mock link instead.
 */
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppModules, ChatProps, HomeProps } from "../modules";
import { type Theme, useTheme } from "../theme/theme";

type State = "running" | "waiting" | "idle";
interface Sample { nodeId: string; machine: string; chatId: string; title: string; project: string; state: State; lines: [who: "you" | "agent", text: string][] }

const topics = ["Tidy the release notes", "Rename the billing module", "Add a retry to the importer", "Explain the cache layout"];
const SAMPLES: Sample[] = [
  { nodeId: "n1", machine: "sample-desk", chatId: "c1", title: "Fix the flaky checkout test", project: "/shop", state: "running",
    lines: [["you", "The checkout test fails about once in ten runs. Find out why."], ["agent", "The test reads the total before the discount request ends. I'm making it wait for the response."]] },
  { nodeId: "n1", machine: "sample-desk", chatId: "c2", title: "Move the docs to the new site", project: "/docs", state: "waiting",
    lines: [["you", "Move the guides over and keep the old links working."], ["agent", "I need your answer before I continue: redirect the old links, or keep copies?"]] },
  // The same chat id as the first, on another machine: a chat is its desktop and its id.
  { nodeId: "n2", machine: "sample-laptop", chatId: "c1", title: "Speed up the image build", project: "/infra", state: "idle",
    lines: [["you", "The image build takes nine minutes."], ["agent", "Dependencies now install in their own layer. A rebuild takes two minutes."]] },
  ...Array.from({ length: 21 }, (_, i): Sample => ({
    nodeId: "n2", machine: "sample-laptop", chatId: `old-${i + 1}`, title: `${topics[i % topics.length]} (${i + 1})`, project: "/archive", state: "idle",
    lines: [["you", `Sample request ${i + 1}.`], ["agent", `Sample answer ${i + 1}.`]],
  })),
];
const LABEL: Record<State, string> = { running: "Running", waiting: "Waiting for you", idle: "Done" };
const tone = (t: Theme, s: State) => ({ running: t.acc, waiting: t.ask, idle: t.txd })[s];

function Bar() {
  const t = useTheme();
  return <Text testID="fixture-banner" style={[s.bar, { color: t.accOn, backgroundColor: t.acc }]}>Sample data, no desktop connected</Text>;
}

function FixtureHome({ openChat }: HomeProps) {
  const t = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={[s.fill, { backgroundColor: t.canvas, paddingTop: top }]}>
      <Bar />
      <Text accessibilityRole="header" style={[s.heading, { color: t.txb }]}>Chats</Text>
      <FlatList
        testID="chat-list"
        data={SAMPLES}
        keyExtractor={(c) => `${c.nodeId}/${c.chatId}`}
        contentContainerStyle={{ paddingBottom: bottom + 12 }}
        renderItem={({ item: c }) => (
          <Pressable
            testID={`chat-${c.nodeId}-${c.chatId}`}
            accessibilityRole="button"
            accessibilityLabel={`${c.title}. ${c.machine}, ${c.project}. ${LABEL[c.state]}`}
            onPress={() => openChat(c)}
            android_ripple={{ color: t.line }}
            style={[s.row, { borderColor: t.panel }]}
          >
            <Text style={[s.title, { color: t.txb }]}>{c.title}</Text>
            <Text style={{ color: t.txd }}>
              <Text style={{ color: t.info }}>{c.machine}</Text> · {c.project} · <Text style={{ color: tone(t, c.state) }}>{LABEL[c.state]}</Text>
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

function FixtureChat({ chat, back }: ChatProps) {
  const t = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const c = SAMPLES.find((x) => x.nodeId === chat.nodeId && x.chatId === chat.chatId);
  return (
    <View style={[s.fill, { backgroundColor: t.canvas, paddingTop: top }]}>
      <Bar />
      <View style={[s.top, { borderColor: t.panel }]}>
        <Pressable testID="chat-back" accessibilityRole="button" accessibilityLabel="Back to chats" onPress={back} style={s.back}>
          <Text style={{ color: t.acc, fontSize: 16 }}>Back</Text>
        </Pressable>
        <View style={s.fill}>
          <Text testID="chat-title" accessibilityRole="header" style={[s.title, { color: t.txb }]}>{c?.title ?? "Unknown chat"}</Text>
          {c && <Text style={{ color: t.info }}>{c.machine}</Text>}
        </View>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom + 16, gap: 16 }}>
        {c?.lines.map(([who, text], i) => (
          <View key={i} style={who === "you" && [s.mine, { backgroundColor: t.panel }]}>
            <Text selectable style={{ color: t.tx, fontSize: 16, lineHeight: 23 }}>{text}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export const fixture: AppModules = { Home: FixtureHome, Chat: FixtureChat };

const s = StyleSheet.create({
  fill: { flex: 1 },
  bar: { paddingVertical: 4, paddingHorizontal: 16, fontSize: 13, fontWeight: "600" },
  heading: { fontSize: 26, fontWeight: "700", paddingHorizontal: 16, paddingVertical: 12 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 4, borderBottomWidth: 1 },
  title: { fontSize: 16, fontWeight: "600" },
  top: { flexDirection: "row", alignItems: "center", paddingRight: 16, paddingVertical: 6, borderBottomWidth: 1 },
  back: { minWidth: 48, minHeight: 48, paddingHorizontal: 16, justifyContent: "center" },
  mine: { padding: 12, borderRadius: 10 },
});
