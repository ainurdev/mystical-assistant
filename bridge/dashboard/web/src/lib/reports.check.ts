// Run: node bridge/dashboard/web/src/lib/reports.check.ts
// The page's scrubber (lib/reports.ts): what a crash report may carry.
import assert from "node:assert/strict";
import type { Breadcrumb, ErrorEvent } from "@sentry/browser";
import { controlOf, isMissingChunk, keepBreadcrumb, options, scrubReport, startReports, tagsFor } from "./reports.ts";

const TOKEN = "s3cr3t-dash-token";
const ORIGIN = "http://127.0.0.1:8790";
const opts = options({ on: true, dsn: "http://k@127.0.0.1:1/1", user: "maziyar", os: "macos" }, TOKEN, "Mozilla/5.0 MysticalMac/1.2", ORIGIN);
const crumb = (c: Breadcrumb, target?: unknown) => opts.beforeBreadcrumb!(c, target ? { event: { target } } : undefined);
const send = (e: Partial<ErrorEvent>, original?: unknown) =>
  opts.beforeSend!({ type: undefined, ...e } as ErrorEvent, { originalException: original ?? new Error("x") }) as ErrorEvent | null;

// no console breadcrumbs, and nothing the three kinds don't name
assert.equal(crumb({ category: "console", message: `token=${TOKEN}` }), null);
assert.equal(crumb({ category: "ui.input", message: "textarea.prompt" }), null);
assert.equal(crumb({ category: "sentry.event" }), null);

// navigations: the hash route only, no query, no token
const nav = crumb({ category: "navigation", data: { from: `/?token=${TOKEN}#/s/0123abcd`, to: `/?token=${TOKEN}#/settings/system?x=1` } })!;
assert.deepEqual(nav.data, { from: "#/s/0123abcd", to: "#/settings/system" });

// bridge calls by path; anyone else's dropped
const call = crumb({ category: "fetch", data: { method: "GET", url: `/local/attachment?path=/Users/me/x.png&token=${TOKEN}`, status_code: 200 } })!;
assert.deepEqual(call.data, { method: "GET", url: "/local/attachment", status_code: 200 });
assert.equal(crumb({ category: "fetch", data: { method: "GET", url: "https://api.github.com/repos/x" } }), null);

// a click: the control's role and data-ctx-type, never its text
const el = (tag: string, attrs: Record<string, string>, parent?: unknown) => ({
  tagName: tag, textContent: "Fix the Elvou login bug",
  getAttribute: (n: string) => attrs[n] ?? null,
  closest: (sel: string) => (sel.includes(tag.toLowerCase()) || Object.keys(attrs).some((a) => sel.includes(`[${a}]`)) ? el(tag, attrs, parent) : parent ?? null),
});
const row = el("DIV", { role: "option", "data-ctx-type": "session", title: "Fix the Elvou login bug" });
const click = crumb({ category: "ui.click", message: 'div.row[title="Fix the Elvou login bug"]' }, el("SPAN", {}, row))!;
assert.equal(click.message, "option [session]");
assert.ok(!JSON.stringify(click).includes("Elvou"));
assert.equal(controlOf(el("BUTTON", { "aria-label": "Send elvou" })), "button");

// every report: the token, token shapes and URL queries gone; a prompt cut to its first line; strings capped
const out = send({
  message: `boom at ${ORIGIN}/?token=${TOKEN}&s=1 with sk-ant-oat01-abcdef and Bearer abc.def and bot123:AAxyz`,
  exception: { values: [{ type: "Error", value: `ghp_${"a".repeat(30)} in ${TOKEN}` }] },
  request: { url: `${ORIGIN}/?token=${TOKEN}` },
  contexts: { turn: { prompt: "fix the login\nsecret second line" } },
  extra: { long: "x".repeat(5000), call: "GET /local/files/grep?q=elvou+secret&project=/r failed" },
  breadcrumbs: [{ category: "navigation", data: { from: "#/", to: "#/s/1" } }, { category: "console", message: TOKEN }],
})!;
const json = JSON.stringify(out);
for (const leak of [TOKEN, "sk-ant-", "abc.def", "AAxyz", "ghp_", "second line", "elvou"]) assert.ok(!json.includes(leak), `${leak} in ${json}`);
assert.equal(out.request?.url, ORIGIN + "/");
assert.equal((out.contexts?.turn as { prompt: string }).prompt, "fix the login");
assert.equal((out.extra?.long as string).length, 1000);
assert.equal(out.extra?.call, "GET /local/files/grep failed");
assert.deepEqual(out.breadcrumbs?.map((b) => b.category), ["navigation"]);

// a script chunk missing after a newer build is never sent
for (const m of ["Failed to fetch dynamically imported module: http://x/assets/Settings-abc.js",
  "Importing a module script failed.", "error loading dynamically imported module", "Unable to preload CSS for /assets/a.css"]) {
  assert.ok(isMissingChunk(new Error(m)), m);
  assert.equal(send({ message: m }, new Error(m)), null);
}
assert.ok(!isMissingChunk(new Error("Cannot read properties of undefined")));

// the same crash goes once a day, so one that keeps coming back leaves room for the others: 20 a
// day. What is never sent takes no place in them, and the slow spots' one report is no crash.
{
  const crashAt = (lineno: number, value = "x") =>
    ({ exception: { values: [{ type: "TypeError", value, stacktrace: { frames: [{ filename: "/assets/a.js", lineno, colno: 9 }] } }] } });
  const load = () => {
    const { beforeSend } = options({ on: true, dsn: "http://k@127.0.0.1:1/1" }, "", "", ORIGIN);
    return (e: Partial<ErrorEvent>) => beforeSend!({ type: undefined, ...e } as ErrorEvent, {}) !== null;
  };
  const goes = load();
  const realNow = Date.now;
  let now = 1_000_000_000;
  Date.now = () => now;
  try {
    assert.ok(goes(crashAt(1)));
    for (let hour = 1; hour < 24; hour++) { now += 3_600_000; assert.ok(!goes(crashAt(1)), `hour ${hour}`); }
    for (let i = 0; i < 20; i++) assert.ok(!goes(crashAt(200 + i, "ResizeObserver loop limit exceeded")));
    assert.ok(goes(crashAt(2, "no session 7f3a9c01")) && !goes(crashAt(2, "no session 9b2e4d07")));
    for (let i = 0; i < 18; i++) assert.ok(goes(crashAt(100 + i)), `crash ${i}`);
    assert.ok(!goes(crashAt(500)));
    assert.ok(goes({ message: "slow spots: page", tags: { kind: "slow spot" } }));
    now += 3_600_000;
    assert.ok(goes(crashAt(1)));                  // a day after its first
    now += 24 * 3_600_000;
    assert.ok(goes(crashAt(500)));
    // one count for every window and the next load: a crash at each reload would go each time
    const kept = new Map<string, string>();
    Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } });
    const window1 = load(), window2 = load();
    assert.ok(window1(crashAt(1)) && !window2(crashAt(1)) && window2(crashAt(2)) && !window1(crashAt(2)) && !load()(crashAt(2)));
    now += 24 * 3_600_000;
    assert.ok(load()(crashAt(1)));
  } finally { Date.now = realNow; }
}

// what each report says about where it ran, and who
assert.deepEqual(tagsFor("Mozilla/5.0 (Macintosh) MysticalMac/1.2", "macos"), { side: "page", os: "macos", app: "Mystical.app" });
assert.deepEqual(tagsFor("Mozilla/5.0 (Windows NT 10.0) Edg/1 MysticalWin/1", "wsl"), { side: "page", os: "windows", app: "Mystical.exe" });
assert.deepEqual(tagsFor("Mozilla/5.0 (X11; Linux) MysticalLinux/1", "linux"), { side: "page", os: "linux", app: "linux window" });
assert.deepEqual(tagsFor("Mozilla/5.0 (Windows NT 10.0) Chrome/130", "wsl"), { side: "page", os: "windows", app: "browser" });
assert.deepEqual(opts.initialScope, { tags: { side: "page", os: "macos", app: "Mystical.app" }, user: { username: "maziyar" } });
assert.equal(opts.defaultIntegrations, false);

// a crash keeps its stack
const frames = [{ function: "Module.tE", filename: `${ORIGIN}/assets/index.js`, lineno: 9 }];
const crashed = send({ exception: { values: [{ type: "TypeError", value: "x is undefined", stacktrace: { frames } }] } })!;
assert.equal(crashed.exception?.values?.[0].stacktrace?.frames?.length, 1);

// the engine's notice that a ResizeObserver resized what it observes is no crash: never sent.
// It reaches window.onerror with no error object, so the report is all there is to read (Sentry MYSTICAL-1P).
for (const m of ["ResizeObserver loop completed with undelivered notifications.", "ResizeObserver loop limit exceeded"]) {
  assert.equal(opts.beforeSend!({ type: undefined, message: m, exception: { values: [{ type: "Error", value: m }] } } as ErrorEvent, {}), null, m);
}
assert.ok(send({ exception: { values: [{ type: "Error", value: "ResizeObserver is not defined" }] } }));

// a page an agent drives (a screenshot kit, a driven check) is no one working: it never starts
// reports, and doesn't ask. 60 of a teammate's 76 start-ups on 2026-11-26 were such loads.
{
  const realFetch = globalThis.fetch;
  const realNav = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
  const drive = (webdriver: boolean) => Object.defineProperty(globalThis, "navigator", { value: { webdriver, userAgent: "" }, configurable: true });
  let asked = 0;
  const settled: unknown[] = [];
  globalThis.fetch = (async () => { asked++; return new Response('{"on":false}'); }) as typeof fetch;
  try {
    drive(true);
    await startReports((s) => settled.push(s));
    assert.deepEqual([asked, settled], [0, [null]]);
    drive(false);
    await startReports((s) => settled.push(s));
    assert.deepEqual([asked, settled], [1, [null, null]]);
  } finally {
    globalThis.fetch = realFetch;
    Object.defineProperty(globalThis, "navigator", realNav);
  }
}

console.log("reports.check: ok");
