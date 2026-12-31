/**
 * TESTS ONLY. The phone's own voice code (mobile/src/voice, shared/dictation) against a real desktop: run by
 * tests/test_phone_dictation.py, which gives it a paired node port behind a plain local address and a stand-in for
 * ElevenLabs. Real here: every request and answer, the ledger behind them, and the socket. Pretend: the microphone,
 * and the connection's own encryption, which the native modules have checks for.
 *
 *     node --import shared/themes/extless.mjs contract/dictation/real.ts BASE CHAT
 *
 * Prints what happened as one line of JSON.
 */
import { setTimeout as rest } from "node:timers/promises";
import type { SocketLike } from "../../shared/dictation/index.ts";
import type { NodeLink } from "../../shared/node/index.ts";
import type { ChatSession } from "../../shared/sessions/index.ts";
import { voiceLink } from "../../mobile/src/data/voice.ts";
import { createVoiceDesk } from "../../mobile/src/voice/desk.ts";
import { stripOf } from "../../mobile/src/voice/words.ts";
import { MockMic } from "./mock.ts";

const [base, chatId] = process.argv.slice(2) as [string, string], D = "desk";
const ask = async (method: string, path: string, body?: BodyInit) => { const r = await fetch(base + path, { method, ...(body === undefined ? {} : { body }) }); return { status: r.status, body: await r.json() as unknown }; };
const link: NodeLink = {
  request: (r) => ask(r.method, r.path, r.body === undefined ? undefined : JSON.stringify(r.body)),
  upload: (r) => ask("POST", r.path, r.bytes as Uint8Array<ArrayBuffer>),
};
const now = { draft: { text: "Typed first." }, busy: null }, subs = new Set<() => void>(), sent: string[] = [], shown: string[] = [];
const session = { getSnapshot: () => now, setDraft(text: string) { now.draft = { text }; for (const f of [...subs]) f(); }, subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; } } as unknown as ChatSession;
const kept = new Map<string, string>(), mic = new MockMic();
const desk = createVoiceDesk({
  mic, socket: (url) => new WebSocket(url) as unknown as SocketLike, link: voiceLink(link), computers: () => [{ id: D, name: "Studio" }], may: () => true, front: () => true, openSettings() {},
  storage: { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] },
  sessions: { session: async () => session, release: () => {} },
});
const box = desk.box(D, chatId, session);
box.open(session);
box.place = { asked: () => false, ready: () => true, send: () => { sent.push(now.draft.text); } };
await desk.look(D);
box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
await rest(400);
for (let i = 0; i < 40 && box.mic.stage() !== "off"; i++) { mic.talk(100); await rest(60); if (shown.at(-1) !== now.draft.text) shown.push(now.draft.text); }
box.mic.do({ t: "release" });
for (let i = 0; i < 100 && box.mic.stage() !== "off"; i++) await rest(60);
await rest(1500);      // a moment to stop a message that sends itself, and the last report
process.stdout.write(`${JSON.stringify({ draft: now.draft.text, shown, sent, stage: box.mic.stage(), strip: stripOf(box.mic)?.text ?? null, open: [...kept.values()] })}\n`);
process.exit(0);
