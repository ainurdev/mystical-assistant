/**
 * DEVELOPMENT ONLY. The app's screens on React Native's own renderer (ReactFabric, the file that is
 * in the app), in plain Node. So a boundary that catches here is React's catching, with its order of
 * rendering, retrying and logging, in the development and in the release build of it.
 *
 * Pretend is everything below the renderer: the native view tree is plain objects, and the parts of
 * `react-native` are bare host elements. No layout, gesture, animation, native module or screen
 * reader runs, and nothing here says how a screen looks.
 *
 * It needs mobile/node_modules, whose TypeScript turns the .tsx into what Node can load.
 */
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Node { type: string; props: Record<string, unknown>; kids: Node[] }
/** What React Native's own handlers were given to log, as it stood at that moment. */
export interface Logged { how: "caught" | "uncaught" | "recovered"; text: string }
type Modules = Record<string, unknown>;

const mobile = fileURLToPath(new URL("../../mobile/", import.meta.url));
const real = createRequire(join(mobile, "package.json"));

export function createFabric(dev: boolean) {
  const g = globalThis as unknown as { __DEV__: boolean; nativeFabricUIManager: unknown };
  g.__DEV__ = dev;
  const ts = real("typescript") as { transpileModule(code: string, o: object): { outputText: string } };
  const modules: Modules = {}, react = (name: string) => load(join(mobile, `node_modules/react/cjs/${name}.${dev ? "development" : "production"}.js`));

  // ---- a loader that shares one React with the renderer ----
  const loaded = new Map<string, { exports: unknown }>();
  const isFile = (f: string) => !!statSync(f, { throwIfNoEntry: false })?.isFile();
  function load(file: string): unknown {
    const had = loaded.get(file);
    if (had) return had.exports;
    const mod = { exports: {} as unknown }, code = readFileSync(file, "utf8");
    loaded.set(file, mod);
    if (file.endsWith(".json")) return (mod.exports = JSON.parse(code));
    const js = /\.tsx?$/.test(file) ? ts.transpileModule(code, { fileName: file, compilerOptions: { module: 1, target: 9, jsx: 4, esModuleInterop: true } }).outputText : code;
    new Function("require", "module", "exports", js)((name: string) => {
      if (name in modules) return modules[name];
      if (!name.startsWith(".")) return real(name);
      const at = join(dirname(file), name), hit = [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find(isFile);
      if (!hit) throw new Error(`Not found: ${name} from ${file}`);
      return load(hit);
    }, mod, mod.exports);
    return mod.exports;
  }

  const React = react("react") as { createElement(type: unknown, props?: object | null, ...kids: unknown[]): unknown };
  const listeners = { back: [] as (() => boolean)[], app: [] as ((s: string) => void)[] };
  const focused: string[] = [], logged: Logged[] = [];

  // ---- the native side, as plain objects ----
  let root: Node[] = [];
  const clone = (n: Node, part: Partial<Node>): Node => ({ ...n, ...part });
  const ui = {
    createNode: (_tag: number, type: string, _root: number, props: Record<string, unknown>): Node => ({ type, props: props ?? {}, kids: [] }),
    cloneNode: (n: Node) => clone(n, {}),
    cloneNodeWithNewChildren: (n: Node, kids?: Node[]) => clone(n, { kids: kids ?? [] }),
    cloneNodeWithNewProps: (n: Node, props: Record<string, unknown>) => clone(n, { props: { ...n.props, ...props } }),
    cloneNodeWithNewChildrenAndProps: (n: Node, a: unknown, b?: unknown) => (Array.isArray(a) ? clone(n, { kids: a as Node[], props: { ...n.props, ...(b as object) } }) : clone(n, { kids: [], props: { ...n.props, ...(a as object) } })),
    createChildSet: (): Node[] => [],
    appendChild: (n: Node, kid: Node) => { n.kids.push(kid); return n; },
    appendChildToSet: (set: Node[], kid: Node) => { set.push(kid); },
    completeRoot: (_root: number, set: Node[]) => { root = set; },
    registerEventHandler() {}, setIsJSResponder() {}, dispatchCommand() {}, sendAccessibilityEvent() {}, measure() {},
    unstable_DefaultEventPriority: 32, unstable_DiscreteEventPriority: 2, unstable_ContinuousEventPriority: 8, unstable_IdleEventPriority: 268435456,
    unstable_getCurrentEventPriority: () => 32,
  };
  g.nativeFabricUIManager = ui;
  const below = {
    fabricUIManager: ui,
    createAttributePayload: (props: object) => props,
    diffAttributePayloads: (was: object, now: object) => (was === now ? null : { ...Object.fromEntries(Object.keys(was).map((k) => [k, undefined])), ...now }),
    createPublicInstance: (_tag: number, _config: unknown, handle: unknown) => ({ handle }), createPublicTextInstance: (handle: unknown) => ({ handle }), createPublicRootInstance: () => ({}),
    getNativeTagFromPublicInstance: () => 1, getNodeFromPublicInstance: () => null, getInternalInstanceHandleFromPublicInstance: (i: { handle: unknown }) => i.handle,
    deepFreezeAndThrowOnMutationInDev() {}, dispatchNativeEvent() {}, RawEventEmitter: { emit() {} }, ReactNativeFeatureFlags: new Proxy({}, { get: () => () => false }),
    ReactNativeViewConfigRegistry: { customBubblingEventTypes: {}, customDirectEventTypes: {}, get: (name: string) => ({ uiViewClassName: name, validAttributes: {} }) },
    ReactFiberErrorDialog: { showErrorDialog: () => false },
  };

  const part = (name: string) => (props: object) => React.createElement(name, props);
  const reactNative: Modules = {
    ...Object.fromEntries(["View", "Pressable", "ScrollView", "Image", "TextInput", "StatusBar", "KeyboardAvoidingView"].map((n) => [n, part(n)])), Text: part("RCTText"),
    Platform: { OS: "android", select: (o: Record<string, unknown>) => o["android"] ?? o["default"] },
    AccessibilityInfo: { sendAccessibilityEvent: (_at: unknown, what: string) => { focused.push(what); } },
    BackHandler: { addEventListener: (_: string, f: () => boolean) => { listeners.back.push(f); return { remove: () => { listeners.back.splice(listeners.back.indexOf(f), 1); } }; } },
    AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => { listeners.app.push(f); return { remove: () => { listeners.app.splice(listeners.app.indexOf(f), 1); } }; } },
  };
  modules["react"] = React;
  Object.assign(modules, {
    "react/jsx-runtime": react("react-jsx-runtime"),
    "react-native": reactNative, "react-native/setup-env": {}, "react-native/react-private-interface": below,
    "react-native-safe-area-context": { SafeAreaInsetsContext: (React as unknown as { createContext(v: null): unknown }).createContext(null), initialWindowMetrics: null },
  });

  const Fabric = load(join(mobile, `node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-${dev ? "dev" : "prod"}.js`)) as { render(element: unknown, tag: number, done: null, concurrent: boolean, o: object): void };
  /** All that `[…]: Error` in a log would show, and more: message, stack, name and every own field. */
  const all = (e: unknown): string => (e instanceof Error ? [e.name, e.message, e.stack, ...Reflect.ownKeys(e).map((k) => { const v = (e as unknown as Record<PropertyKey, unknown>)[k]; return `${String(k)}=${v instanceof Error ? all(v) : String(v)}`; })].join(" | ") : String(e));
  const log = (how: Logged["how"]) => (e: unknown) => { logged.push({ how, text: all(e) }); };

  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => { setTimeout(ok, 2); }); };
  const walk = (n: Node): Node[] => [n, ...n.kids.flatMap(walk)];
  const nodes = () => root.flatMap(walk);
  const words = (n: Node): string => (n.type === "RCTRawText" ? String(n.props["text"]) : n.kids.map(words).join(""));
  return {
    fabric: Fabric, React, modules, reactNative, logged, focused, settle, nodes,
    /** From this folder: "../../mobile/src/screenRecovery/index.ts". */
    use: <T>(path: string) => load(fileURLToPath(new URL(path, import.meta.url))) as T,
    async show(element: unknown) {
      Fabric.render(element, 11, null, true, { onCaughtError: log("caught"), onUncaughtError: log("uncaught"), onRecoverableError: log("recovered") });
      await settle();
    },
    /** Every text on screen, in order. */
    texts: () => nodes().filter((n) => n.type === "RCTText").map(words),
    find: (label: string) => nodes().find((n) => n.props["accessibilityLabel"] === label && typeof n.props["onPress"] === "function"),
    async press(label: string, times = 1) {
      const hit = nodes().find((n) => n.props["accessibilityLabel"] === label && typeof n.props["onPress"] === "function");
      if (!hit) throw new Error(`Nothing to press called "${label}"`);
      for (let i = 0; i < times; i++) (hit.props["onPress"] as () => void)();
      await settle();
    },
    /** Android's Back: the newest listener first, until one takes it. False: Android would leave the app. */
    async back() { const took = [...listeners.back].reverse().some((f) => f()); await settle(); return took; },
    async appState(s: string) { for (const f of [...listeners.app]) f(s); await settle(); },
  };
}
