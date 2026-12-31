/**
 * DEVELOPMENT ONLY. The app itself, `createApp` with all its parts, on React Native's own renderer in
 * plain Node (contract/screenRecovery/fabric.ts), over the pretend desktops. So what is pressed here is
 * the app's own button, in the tree the app made, with its own guards and stores under it.
 *
 * Pretend is what is below that: the parts of `react-native` are bare host elements, an animation is
 * over at once, a list draws all its rows, and nothing has a size. No layout, gesture, window, focus or
 * system link is in it: those are for an emulator.
 *
 * `broken` makes a host part throw while it is drawn. That is how a screen is made to fail here, so
 * the app needs no switch for it.
 */
import { DEMO_PAIRING, demoDesktops, createMockWorld, IDS, type MockWorld } from "../mock/index.ts";
import { addNextSteps } from "../nextSteps/mock.ts";
import { addProfiles } from "../profiles/mock.ts";
import { addProjects, demoProjects } from "../projects/mock.ts";
import { addSendTargets } from "../projects/sendMock.ts";
import { createFabric, type Node } from "../screenRecovery/fabric.ts";
import type { PhoneControls } from "../../mobile/src/controls/phone.ts";
import type { PictureClipboard } from "../../mobile/src/shell/paste.ts";

type Props = Record<string, unknown>;
type Broken = (name: string, props: Props) => boolean;
interface ReactLike {
  createElement(type: unknown, props?: object | null, ...kids: unknown[]): unknown;
  Fragment: unknown;
  useEffect(f: () => void | (() => void), on?: unknown[]): void;
  useImperativeHandle(ref: unknown, make: () => object, on?: unknown[]): void;
}
export interface Asked { title: string; text: string; buttons: { text: string; onPress?: () => void }[]; options?: { onDismiss?: () => void } }

/** Studio and Laptop, both at full access, with a chat of the same id on each, as after a copied state folder. Studio has a second login of the same agent, "p_second". */
export function twinWorld(): MockWorld {
  const specs = demoDesktops(), chat = specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === IDS.shortChat)!.chat;
  Object.assign(chat, { profile_id: "p_careful", permission_mode: null });
  specs.find((d) => d.id === IDS.laptop)!.chats[0]!.chat.id = IDS.shortChat;
  const studio = specs.find((d) => d.id === IDS.studio)!, careful = studio.profiles!.find((p) => p.id === "p_careful")!;
  studio.profiles = [...studio.profiles!, { ...careful, id: "p_second", name: "Second login", account: "2" }];
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) world.pairNow(IDS[name], DEMO_PAIRING[name].grant);
  world.desktop(IDS.laptop).setLevel("admin");
  addProjects(world, demoProjects()); addProfiles(world); addNextSteps(world); addSendTargets(world);
  return world;
}

export function createAppHarness(world: MockWorld, o: { dev?: boolean; file?: { name: string; mime: string; size: number }; clipboard?: PictureClipboard; /** Also a pretend native box round the message's text field, drawn as `PasteBox`: its `onPicture` is a Paste there. */ box?: boolean } = {}) {
  const x = createFabric(o.dev ?? false), React = x.React as unknown as ReactLike, h = React.createElement;
  const is: { broken: Broken | null } = { broken: null }, ears: ((e: { url: string }) => void)[] = [], asked: Asked[] = [], said: string[] = [];
  const watch: { kind: string; f: (s: string) => void }[] = [], did = { initial: 0, dismissed: 0 };
  let start: (url: string | null) => void = () => {};
  const off = { remove() {} };

  const part = (name: string) => ({ ref, ...props }: Props) => {
    if (is.broken?.(name, props)) throw new Error("invented fault");
    // What the app calls on a scroller. Nothing scrolls here.
    React.useImperativeHandle(ref, () => ({ scrollTo() {}, scrollToOffset() {}, scrollToIndex() {}, focus() {}, blur() {}, setSelection() {}, measureInWindow() {} }), []);
    return h(name, props);
  };
  const View = part("View"), el = (k: unknown) => (typeof k === "function" ? h(k) : k as unknown);
  const FlatList = ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, ref: _, ...props }: Props) => {
    const all = (data ?? []) as unknown[], render = renderItem as (o: object) => unknown, keyOf = keyExtractor as ((x: unknown, i: number) => string) | undefined;
    return h(View, props, el(ListHeaderComponent), ...all.map((item, index) => h(React.Fragment, { key: keyOf?.(item, index) ?? String(index) }, render({ item, index }))), all.length ? null : el(ListEmptyComponent), el(ListFooterComponent));
  };
  const Window = part("Modal");
  const Modal = ({ visible = true, ...props }: Props) => {
    React.useEffect(() => { if (visible) (props["onShow"] as (() => void) | undefined)?.(); }, [visible]);
    return visible ? h(Window, props) : null;
  };
  class Value { v: number; constructor(v: number) { this.v = v; } setValue(v: number) { this.v = v; } interpolate() { return 0; } }
  const timing = (v: Value, to: { toValue: number }) => {
    let done: ((r: { finished: boolean }) => void) | undefined, t: ReturnType<typeof setTimeout> | undefined;
    const end = (finished: boolean) => { const f = done; done = undefined; clearTimeout(t); f?.({ finished }); };
    return { start(f?: (r: { finished: boolean }) => void) { done = f; t = setTimeout(() => { v.v = to.toValue; end(true); }, 0); }, stop() { end(false); } };
  };
  Object.assign(x.reactNative, {
    ...Object.fromEntries(["View", "Pressable", "ScrollView", "Image", "TextInput", "StatusBar", "KeyboardAvoidingView", "ActivityIndicator", "RefreshControl"].map((n) => [n, part(n)])),
    Text: part("RCTText"), FlatList, Modal, Animated: { View, Text: part("RCTText"), Value, timing }, Easing: { bezier: () => 0, linear: 0 },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Keyboard: { addListener: () => off, dismiss() { did.dismissed++; } },
    StyleSheet: { create: (s: object) => s, flatten: (s: object) => s, hairlineWidth: 1, absoluteFill: {}, absoluteFillObject: {} },
    useColorScheme: () => "dark", useWindowDimensions: () => ({ width: 400, height: 800, scale: 2, fontScale: 1 }),
    Alert: { alert: (title: string, text: string, buttons: Asked["buttons"], options: Asked["options"]) => { asked.push({ title, text, buttons, options }); } },
    Linking: { getInitialURL: () => { did.initial++; return new Promise<string | null>((ok) => { start = ok; }); }, addEventListener: (_: string, f: (e: { url: string }) => void) => { ears.push(f); return off; }, openURL: () => { throw new Error("the app opened an address"); } },
    AppState: { currentState: "active", addEventListener: (kind: string, f: (s: string) => void) => { const e = { kind, f }; watch.push(e); return { remove: () => { watch.splice(watch.indexOf(e), 1); } }; } },
    AccessibilityInfo: { sendAccessibilityEvent() {}, announceForAccessibility: (s: string) => { said.push(s); }, isReduceMotionEnabled: async () => true, isScreenReaderEnabled: async () => false, addEventListener: () => off },
  });
  const SafeArea = x.modules["react-native-safe-area-context"] as object, shapes = Object.fromEntries(["Path", "Rect", "Circle", "Line", "Ellipse", "Polygon", "Polyline", "G", "Defs", "LinearGradient", "Stop"].map((n) => [n, part(`Svg${n}`)]));
  Object.assign(x.modules, {
    "react-native-svg": { __esModule: true, default: part("Svg"), ...shapes },
    "react-native-safe-area-context": { ...SafeArea, SafeAreaProvider: ({ children }: Props) => children, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
    "expo-network": { addNetworkStateListener: () => off, useNetworkState: () => ({}) },
    "./fonts": { useFonts: () => ({}) }, "./shield": { shield: () => () => {} },
  });

  const kept = new Map<string, string>();
  let stored: Promise<void> = Promise.resolve();
  const storage = { getItem: async (k: string) => { await stored; return kept.get(k) ?? null; }, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const picker = o.file ? { files: async () => [{ ...o.file!, read: async () => "aGk=" }] } : {};
  // The app's own controls, listened in on: a hold can begin by itself, and no button starts one while the picker is open.
  const own: { controls: PhoneControls | null } = { controls: null }, phone = x.use<{ createPhoneControls: (o: object) => PhoneControls }>("../../mobile/src/controls/phone.ts"), make = phone.createPhoneControls;
  phone.createPhoneControls = (o) => (own.controls = make(o));
  const Root = x.use<{ createApp(p: object): unknown }>("../../mobile/src/shell/App.tsx").createApp({ node: { link: world.link, pairing: world.pairing }, streams: null, storage, picker, ...(o.clipboard ? { clipboard: { ...o.clipboard, ...(o.box ? { Box: part("PasteBox") } : {}) } } : {}) });

  const can = (n: Node) => typeof n.props["onPress"] === "function" && !n.props["disabled"];
  /** The newest layer is drawn last, so the last one that fits is the one on top. */
  const last = (label: string | RegExp) => x.nodes().findLast((n) => { const l = n.props["accessibilityLabel"]; return typeof l === "string" && typeof n.props["onPress"] === "function" && (typeof label === "string" ? l === label : label.test(l)); });
  const need = (label: string | RegExp): Node => last(label) ?? (() => { throw new Error(`Nothing to press called ${label}. There is: ${x.nodes().filter(can).map((n) => n.props["accessibilityLabel"]).join(" | ")}`); })();
  const until = async (ok: () => boolean, what = "") => {
    for (let i = 0; i < 150; i++) { if (ok()) return; await x.settle(); }
    throw new Error(`Waited in vain: ${what}. On screen: ${x.texts().slice(-60).join(" | ")}`);
  };
  const body = (r: { body?: unknown }) => (r.body ?? {}) as object;
  return {
    ...x, is, controls: own.controls!, ears, asked, said, did, kept, world, until,
    draw: () => x.show(h(Root)),
    /** What this phone stored can't be read until the answer is called. */
    hold(): () => void { let go = () => {}; stored = new Promise((ok) => { go = ok; }); return go; },
    /** All of the open card was on the screen: it takes an Allow only then, and nothing has a size here. */
    async readCard() {
      const box = x.nodes().findLast((n) => n.props["testID"] === "card-text")!, e = { nativeEvent: { layout: { x: 0, y: 0, width: 1, height: 1 } } };
      for (const n of [box, ...box.kids]) (n.props["onLayout"] as ((e: object) => void) | undefined)?.(e);
      await x.settle();
    },
    /** The list's own pull to refresh. */
    async refresh() { (x.nodes().find((n) => typeof n.props["onRefresh"] === "function")!.props["onRefresh"] as () => void)(); await x.settle(); },
    words: (n: Node): string => { const go = (k: Node): string => (k.type === "RCTRawText" ? String(k.props["text"]) : k.kids.map(go).join("")); return go(n); },
    startLink: async (url: string | null) => { start(url); await x.settle(); },
    /** Hands a link to every listener there is, as the system would. */
    hear: async (url: string) => { for (const f of [...ears]) f({ url }); await x.settle(); },
    has: (label: string | RegExp) => !!last(label),
    sees: (text: string | RegExp) => x.texts().some((t) => (typeof text === "string" ? t === text : text.test(t))),
    /** The handler as this drawing has it, or null where the button can't be pressed: a finger that comes down later calls this one. */
    grab: (label: string | RegExp): (() => void) | null => { const n = need(label); return can(n) ? n.props["onPress"] as () => void : null; },
    async tap(label: string | RegExp, times = 1) {
      const n = need(label);
      if (!can(n)) throw new Error(`${label} can't be pressed now`);
      for (let i = 0; i < times; i++) (n.props["onPress"] as () => void)();
      await x.settle();
    },
    field: (testID: string) => x.nodes().findLast((n) => n.props["testID"] === testID),
    async type(testID: string, text: string) {
      const n = x.nodes().findLast((k) => k.props["testID"] === testID && typeof k.props["onChangeText"] === "function");
      if (!n) throw new Error(`No field ${testID}`);
      (n.props["onChangeText"] as (s: string) => void)(text);
      await x.settle();
    },
    async appState(s: string) { (x.reactNative["AppState"] as { currentState: string }).currentState = s; for (const { kind, f } of [...watch]) if (kind === "change") f(s); await x.settle(); },
    /** What left this phone to change something. The same settings route without a pick only reads. */
    writes: () => world.traffic.filter((r) => r.method === "POST" && !(r.path.endsWith("session/settings") && Object.keys(body(r)).length === 1)),
    /** Only a change of how a chat runs. */
    picks: () => world.traffic.filter((r) => r.method === "POST" && ((r.path.endsWith("session/settings") && "pick" in body(r)) || r.path.endsWith("session/profile"))),
    /** Takes the app away, so nothing of it goes on after a test. */
    async end() { is.broken = null; await this.appState("background"); await x.show(null); },
  };
}
