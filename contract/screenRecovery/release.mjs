/**
 * DEVELOPMENT ONLY. What a release of React Native does with an error, for the two probes beside it:
 * its own release renderer, ErrorHandlers, ExceptionsManager and console, in plain Node.
 *
 * Their Flow types are taken off in memory, nothing in node_modules is changed. Pretend are the
 * stack parser, the native log (a list) and the native error report (a list). The C++ handler,
 * Hermes and a phone's log are not in here: releaseProbe.tsx is for those.
 *
 * Every word thrown is invented. Print only whether it is there, never where or what.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createFabric } from "./fabric.ts";

export const S = "ZQX-sentinel-7731", CLEAN = "A screen failed to draw", RECOVERED = "React was able to recover";
const mobile = fileURLToPath(new URL("../../mobile/", import.meta.url)), real = createRequire(mobile + "package.json"), rn = mobile + "node_modules/react-native/";

/** Whether the word can be reached from a value, by any own field, hidden ones and `cause` too. A field that can't be read throws: it isn't a no. */
export function holds(value) {
  const seen = new Set(), todo = [value];
  while (todo.length) {
    const v = todo.pop();
    if (typeof v === "string") { if (v.includes(S)) return true; continue; }
    if (v === null || typeof v !== "object" || seen.has(v)) continue;
    seen.add(v);
    for (const k of Reflect.ownKeys(v)) todo.push(v[k], typeof k === "string" ? k : null);
  }
  return false;
}

/** React Native's handlers, with what came out of them. `lines` is the native log, `reports` the native error report. */
export function handlers() {
  const babel = real("@babel/core"), lines = [], reports = [], done = new Map();
  const g = { nativeLoggingHook: (s, level) => { lines.push({ s, level }); }, console: undefined };
  g.global = g;
  const load = (file) => {
    if (done.has(file)) return done.get(file).exports;
    const code = readFileSync(file, "utf8").replace(/ as (ExtendedError|any)\b/g, "").replace(/\breadonly /g, "+");
    const js = babel.transformSync(code, { filename: file, babelrc: false, configFile: false, sourceType: "unambiguous", plugins: [real.resolve("@babel/plugin-transform-flow-strip-types"), real.resolve("@babel/plugin-transform-modules-commonjs")] }).code.replace(/(?<![.\w'"`$])console(?=[.;,)\s])/g, "global.console");
    const m = { exports: {} }; done.set(file, m);
    new Function("require", "module", "exports", "global", "console", "__DEV__", js)((n) => {
      if (n === "react") return {};
      if (/parseErrorStack$/.test(n)) return { __esModule: true, default: (stack) => (stack ? String(stack).split("\n").filter((l) => /^\s*at /.test(l)).map((l) => ({ methodName: l.trim() })) : []) };
      if (/NativeExceptionsManager$/.test(n)) return { __esModule: true, default: { reportException: (d) => { reports.push(d); } } };
      return load(fileURLToPath(new URL(n + ".js", "file://" + file)));
    }, m, m.exports, g, g.console, false);
    return m.exports;
  };
  load(mobile + "node_modules/@react-native/js-polyfills/console.js");
  return { ...load(rn + "src/private/renderer/errorhandling/ErrorHandlers.js"), console: g.console, lines, reports };
}

/** The renderer with those handlers, each seen as it is called: what it was given is looked through, then passed on as it is. */
export function release() {
  const f = createFabric(false), H = handlers(), args = [];
  const spy = (how) => (e, info) => { args.push({ how, error: holds(e), info: holds(info) }); H[how](e, info); };
  const on = { onCaughtError: spy("onCaughtError"), onUncaughtError: spy("onUncaughtError"), onRecoverableError: spy("onRecoverableError") };
  return { ...f, H, args, h: f.React.createElement, lib: f.use("../../mobile/src/screenRecovery/index.ts"), draw: async (e) => { f.fabric.render(e, 11, null, true, on); await f.settle(); } };
}

export const kinds = {
  ordinary: () => Object.assign(new TypeError(S, { cause: new Error(S) }), { row: { text: S } }),
  "named by it": () => { const e = new Error("x"); e.name = S; return e; },
  locked: () => { const e = new Error(S); Object.defineProperty(e, "message", { value: S, writable: false, configurable: false }); return e; },
  frozen: () => Object.freeze(Object.assign(new Error(S, { cause: new Error(S) }), { row: S })),
  string: () => S,
  object: () => ({ message: S, draft: S }),
  proxy: () => new Proxy(new Error(S), { deleteProperty() { throw new Error(S); }, defineProperty() { throw new Error(S); } }),
};
export const ONCE = "render once";
/** ONCE fails React's first try only: React draws again by itself, and no fallback comes. */
export const phases = ["render", ONCE, "effect", "leaving", "cleanup of a failed screen", "layout cleanup of a failed screen"];

export async function run(kind, phase) {
  const f = release(), { h, H, args, lib } = f, value = kinds[kind](), late = phase.endsWith("failed screen");
  const look = () => (typeof value === "object" ? [value.name, value.message, value.stack, value.cause, Reflect.ownKeys(value).length] : []), before = look();
  let on = true, count = 0, trip = false;
  const fail = () => { count++; throw value; };
  const Bad = () => {
    f.React.useEffect(() => { if (phase === "effect") fail(); return () => { if (phase === "leaving") fail(); }; }, []);
    if (on && phase.startsWith("render")) { if (phase === ONCE) on = false; fail(); }
    return h("RCTText", null, "fine");
  };
  const Ends = () => { f.React[phase.startsWith("layout") ? "useLayoutEffect" : "useEffect"](() => fail, []); return h("RCTText", null, "ends"); };
  const Trips = () => { if (trip) throw new Error("plain"); return null; };
  const show = (gone) => f.draw(h(lib.ScreenRecovery, { kind: "app", at: ["app"], draw: () => h("View", null, h("RCTText", null, "beside"),
    gone ? h("RCTText", null, "gone") : h(lib.ScreenRecovery, { kind: "chat", at: ["d", "c"], key: "c", draw: () => (late ? h("View", null, h(Ends), h(Trips)) : h(Bad)) })) }));
  await show();
  if (late) { trip = true; await show(); }
  if (phase === "leaving") await show(true);
  const settled = count; await f.settle(); await f.settle();
  const after = look(), n = (how) => args.filter((a) => a.how === how).length, lines = (s) => H.lines.filter((l) => l.s.includes(s)).length;
  return {
    threw: count, caught: n("onCaughtError"), recovered: n("onRecoverableError"), uncaught: n("onUncaughtError"),
    "console lines": H.lines.length, "clean lines": lines(CLEAN), "recovered lines": lines(RECOVERED), reports: H.reports.length, "clean reports": H.reports.filter((r) => String(r.message).includes(CLEAN)).length,
    "in error": args.filter((a) => a.error).length, "in info": args.filter((a) => a.info).length,
    "in console": lines(S), "in report": H.reports.filter(holds).length, "on screen": f.nodes().filter((x) => holds(x.props)).length,
    looped: count !== settled || count > 4, changed: before.some((x, i) => x !== after[i]),
    fallback: f.texts().find((t) => /couldn't/.test(t)) ?? null, beside: f.texts()[0] === "beside", fine: f.texts().includes("fine"),
  };
}
export const row = (name, r) => `${name}: ${Object.entries(r).filter(([k]) => k !== "fallback").map(([k, v]) => `${k}=${v}`).join(" ")} fallback=${r.fallback !== null}`;
