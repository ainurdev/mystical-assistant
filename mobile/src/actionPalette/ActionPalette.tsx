/* The desktop's Ctrl+K palette as a sheet of the shell: actions first, found by touch, and a field
   that filters them. The field isn't focused by itself, or the keyboard would cover half the list.

   All rules are in shared/actionPalette. Typing only filters what is in memory. Enter closes the
   keyboard and does nothing else. A row is pressed once, and looked at again before it does anything. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agree, build, find, press, say, type Entry, type Model, type ModelHandoff, type Place, type Runs } from "../../../shared/actionPalette/index.ts";
import { useStore, type PhoneControls } from "../controls";
import { useChatSession } from "../sessions";
import { Group, Icon, IconButton, Label, Tap, Txt, useLook, type OpenChat, type SidebarData, type SidebarNav } from "../sidebar";
import { perform } from "./act.ts";
import { inChat, NO_CHAT, putDraft, type InChat } from "./place.ts";

export interface ActionPaletteProps {
  nav: SidebarNav;
  /** What is on screen now. */
  data: SidebarData;
  /** The newest there is, asked at the press. */
  latest: () => SidebarData;
  controls: PhoneControls;
  handoff: ModelHandoff;
  /** The right panel's first tab, or null without one. */
  tab: string | null;
  /** Picks the sidebar's Recent tab and ends its search. */
  onRecent: () => void;
  /** Another page of the app stands over the shell, such as a review or a link's page. Asked at the press. */
  covered?: () => boolean;
  /** The app's guard for chats it can't place (#102): `chatAt(machine, id, rows).k === "ordinary"`, or a chat made here. When false the chat isn't opened to look. */
  placed?: (machine: string, id: string) => boolean;
}

export function ActionPalette(p: ActionPaletteProps) {
  const { chat } = p.nav.state;
  // A teammate's chat isn't opened to look: the list says enough.
  const theirs = !!chat && p.data.chats.some((x) => x.machine === chat.machine && x.id === chat.id && !x.project);
  const known = !chat || !p.placed || p.placed(chat.machine, chat.id);
  return chat && !theirs && known ? <WithChat key={`${chat.machine}/${chat.id}`} {...p} at={chat} /> : <Palette {...p} now={NO_CHAT} read={() => NO_CHAT} draft={() => false} />;
}

function WithChat({ at, ...p }: ActionPaletteProps & { at: OpenChat }) {
  const { machine: nodeId, id: chatId } = at, { controls } = p;
  const got = useChatSession(nodeId, chatId), row = useStore(controls.rowOf(nodeId, chatId)), mode = useStore(controls.modes.of(nodeId, chatId)), tray = useStore(controls.trays.of(nodeId, chatId));
  const [models, setModels] = useState<Place["models"]>(null);
  const runs = agree(got.session ? got.now.mode.who : null, row), agent = runs?.agent, account = runs?.account;
  // The Model step's own list. For Claude it is in the app; no other agent's is asked for (shared/node controls.choices).
  useEffect(() => {
    if (agent === undefined || account === undefined) return;
    let on = true;
    const of: Runs = { agent, account }, set = (list: readonly Model[] | null) => { if (on) setModels({ of, list }); };
    controls.app.desktop(nodeId).controls.choices(of).then((r) => set(r.ok ? r.value.models : null), () => set(null));
    return () => { on = false; };
  }, [controls, nodeId, agent, account]);
  const { session } = got;
  const read = () => (session ? inChat(session, controls, models) : NO_CHAT);
  // Drawn again whenever one of these moves; read from the same places as at the press.
  void mode; void tray;
  return <Palette {...p} now={read()} read={read} draft={(text) => !!session && putDraft(session, text)} />;
}

type Shown = ActionPaletteProps & { now: InChat; read: () => InChat; draft: (text: string) => boolean };
const placeOf = ({ nav, placed }: Shown, lists: SidebarData, chat: InChat): Place => {
  const at = nav.state.chat;
  return { ...chat, lists, open: at && { machine: at.machine, id: at.id }, detail: !!nav.state.detail, placed: at && placed ? placed(at.machine, at.id) : null };
};

function Palette(p: Shown) {
  const { data, tab, now } = p;
  const { c, theme, face } = useLook(), inset = useSafeAreaInsets();
  const [words, setWords] = useState(""), [said, setSaid] = useState<string | null>(null), [focus, setFocus] = useState(false);
  const entries = build(placeOf(p, data, now)).filter((e) => tab || e.id !== "right-panel"), shown = find(entries, words), searching = !!words.trim();
  const groups = [...new Set(shown.map((e) => e.group))].map((name) => [name, shown.filter((e) => e.group === name)] as const);

  // One press leads somewhere once, and only from the palette as it stands now: a tap that was meant
  // for an earlier one, over another chat or already closed, finds other props here, or none.
  const used = useRef(false), live = useRef<Shown | null>(null);
  useLayoutEffect(() => { live.current = p; });
  useLayoutEffect(() => () => { live.current = null; }, []);
  const go = (e: Entry) => {
    const here = live.current;
    if (!here || used.current || here.nav.state.sheets.at(-1)?.k !== "actions") return;
    if (here.covered?.()) return setSaid(say.behind);
    const act = press(e, placeOf(here, here.latest(), here.read()));
    if (!act) return setSaid(say.changed);
    used.current = perform(act, here);
    if (!used.current) setSaid(say.notKept);
  };

  return (
    <View testID="action-palette" style={{ flexShrink: 1, flexGrow: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: 48, marginHorizontal: 16, marginBottom: 6, paddingLeft: 13, borderRadius: theme.radius.m, backgroundColor: c.well, borderWidth: 1, borderColor: focus ? c.acc : "transparent" }}>
        <Icon name="search" size={17} color={c.txd} />
        <TextInput testID="action-words" value={words} onChangeText={(t) => { setWords(t); setSaid(null); }} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} maxLength={60}
          placeholder={say.field} placeholderTextColor={c.txd} accessibilityLabel={say.field} accessibilityHint="Filters the list below. Enter only closes the keyboard."
          autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" returnKeyType="done" submitBehavior="blurAndSubmit"
          selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
          style={[{ flex: 1, minWidth: 0, minHeight: 46, padding: 0, fontSize: 16, color: c.txb }, face("400"), Platform.OS === "web" && ({ outlineStyle: "none" } as object)]} />
        {!!words && <IconButton icon="x" size={17} label="Clear" onPress={() => { setWords(""); setSaid(null); }} />}
      </View>
      <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 18 }}>
        {!!said && <Txt size={14} lead={1.4} color={c.warn} style={{ paddingVertical: 6 }}>{said}</Txt>}
        {searching && !shown.length && <Txt size={14} lead={1.4} color={c.txm} style={{ paddingVertical: 6 }}>{say.none}</Txt>}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flexShrink: 1, flexGrow: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}>
        {groups.map(([name, list]) => (
          <View key={name}>
            <Label>{name}</Label>
            <Group>{list.map((e, i) => <Row key={e.id} e={e} first={!i} onPress={() => go(e)} />)}</Group>
          </View>
        ))}
        {!searching && <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 14, paddingHorizontal: 2 }}>{say.more}</Txt>}
      </ScrollView>
    </View>
  );
}

function Row({ e, first, onPress }: { e: Entry; first: boolean; onPress: () => void }) {
  const { c } = useLook(), off = !e.act;
  return (
    <Tap label={`${e.label}. ${e.sub}`} disabled={off} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" color={off ? c.txd : c.txh}>{e.label}</Txt>
        <Txt size={13} lead={1.35} color={off ? c.txm : c.txd}>{e.sub}</Txt>
      </View>
      {!off && <Icon name="chevron-right" size={18} color={c.txd} />}
    </Tap>
  );
}
