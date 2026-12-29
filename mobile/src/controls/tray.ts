/**
 * Files picked on this phone, kept beside a chat's draft until they go with a message.
 *
 * They live in memory only, by desktop and chat: a draft's text survives the app being
 * killed, its files don't. There is no upload of its own (shared/node/attach.ts), so they
 * leave inside the message, and only with it.
 *
 * `withFiles` puts them there. The chat engine sends text and knows nothing of files, so the
 * client below it adds them to that one request. It sends nothing by itself and nothing twice.
 * When a reply is lost the files stay, marked as perhaps arrived, and go again only with the
 * very same words, which the engine looks for first. Any other message is refused until the
 * person has said to keep or remove them: else they'd ride along with the next one unseen.
 *
 * A denial and a question's answer can take them too, but only the card the person said so for
 * (`answer`). An allow never does: the desktop would drop them and still say it noted them.
 */
import { BODY_MAX_BYTES, FILE_MAX_BYTES, FILE_MAX_COUNT, refuseFiles, toDataUrl, type Answered, type Attachment, type DesktopClient, type Problem, type Result } from "../../../shared/node/index.ts";
import { createStore, type Store } from "./store.ts";
import { baseName } from "./words.ts";

/** What the app's native picker hands over. Nothing is read until `read` is called. */
export interface PickedFile {
  name: string;
  /** "" when the system doesn't know. */
  mime: string;
  /** Bytes, or null when the system doesn't say. */
  size: number | null;
  /** The whole file as plain base64. */
  read(): Promise<string>;
  /** A local address (file:, content:, ph:, data:) for a small picture of it. */
  uri?: string;
}
/** Null: closed without a pick. `most`: how many more fit. */
export interface FilePicker {
  photos?(o: { most: number }): Promise<PickedFile[] | null>;
  files?(o: { most: number }): Promise<PickedFile[] | null>;
}

export interface StagedFile extends Attachment { id: string; bytes: number; thumb: string | null }
export interface Tray {
  files: readonly StagedFile[];
  busy: null | "reading" | "sending";
  /** The words the files left with when no answer came back; "" when that was a card's answer. */
  doubt: string | null;
  /** The card (its request id) whose answer takes the files. Messages then leave without them. */
  answer: string | null;
  /** Why something wasn't added. */
  note: string | null;
}
const EMPTY: Tray = { files: [], busy: null, doubt: null, answer: null, note: null };
const MB = 1024 * 1024;
/** Room for the message and the envelope of a request. */
const SPARE = 256 * 1024;
const local = (uri: string | undefined): string | null => (uri && /^(file|content|ph|data|blob):/i.test(uri) ? uri : null);

type Fate = "sent" | "kept" | "unsure";
export type Refused = { refused: string };

export interface Trays {
  of(nodeId: string, chatId: string): Store<Tray>;
  add(nodeId: string, chatId: string, picked: readonly PickedFile[]): Promise<void>;
  remove(nodeId: string, chatId: string, id: string): void;
  clear(nodeId: string, chatId: string): void;
  /** "Attach them to the next message anyway." */
  keep(nodeId: string, chatId: string): void;
  say(nodeId: string, chatId: string, note: string | null): void;
  /** Gives the staged files to one request, and settles them by how that went. */
  carry<T>(nodeId: string, chatId: string, text: string, act: (files: Attachment[]) => Promise<T>, fate: (got: T) => Fate): Promise<T | Refused>;
  /** The same for a card's answer: `act` gets the files only when they were meant for that card. */
  carryAnswer<T>(nodeId: string, chatId: string, card: string, act: (files: Attachment[]) => Promise<T>, fate: (got: T) => Fate): Promise<T>;
  /** Puts the files with that card's answer, or with null back with the next message. */
  answerWith(nodeId: string, chatId: string, card: string | null): void;
  /** The message with them was found after all. */
  arrived(nodeId: string, chatId: string): void;
  /** With every unpairing. */
  forget(nodeId: string): void;
}

export function createTrays(): Trays {
  type Live = ReturnType<typeof createStore<Tray>> & { left: Set<string> };
  const all = new Map<string, Live>();
  let made = 0;
  const at = (nodeId: string, chatId: string): Live => {
    const key = `${nodeId}/${chatId}`;
    let t = all.get(key);
    if (!t) all.set(key, t = Object.assign(createStore(EMPTY), { left: new Set<string>() }));
    return t;
  };
  const put = (t: Live, part: Partial<Tray>) => t.set({ ...t.get(), ...part });
  async function go<T>(t: Live, words: string, act: (files: Attachment[]) => Promise<T>, fate: (got: T) => Fate): Promise<T> {
    const { files, doubt } = t.get();
    put(t, { busy: "sending", note: null });
    t.left = new Set(files.map((f) => f.id));
    let how: Fate = "unsure";
    try {
      const got = await act(files.map(({ name, mime, base64 }) => ({ name, mime, base64 })));
      how = fate(got);
      return got;
    } finally {
      put(t, how === "sent" ? { ...EMPTY } : how === "unsure" ? { busy: null, doubt: words, answer: null } : { busy: null, doubt });
    }
  }

  return {
    of: at,
    async add(nodeId, chatId, picked) {
      const t = at(nodeId, chatId);
      if (t.get().busy || !picked.length) return;
      put(t, { busy: "reading", note: null });
      const wrong: string[] = [];
      for (const p of picked) {
        const name = baseName(p.name), have = t.get().files;
        const over = `${name} is over ${FILE_MAX_BYTES / MB} MB.`;
        if (have.length >= FILE_MAX_COUNT) { wrong.push(`At most ${FILE_MAX_COUNT} files go with one message.`); break; }
        if (p.size !== null && p.size > FILE_MAX_BYTES) { wrong.push(over); continue; }
        let base64: string;
        try {
          base64 = (await p.read()).replace(/\s+/g, "");
        } catch { // its own message can hold a path
          wrong.push(`${name} couldn't be read.`);
          continue;
        }
        if (all.get(`${nodeId}/${chatId}`) !== t) return; // unpaired meanwhile
        const bytes = Math.floor(base64.length * 0.75) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
        if (!base64) { wrong.push(`${name} is empty.`); continue; }
        if (bytes > FILE_MAX_BYTES) { wrong.push(over); continue; }
        if (refuseFiles([toDataUrl({ name, mime: p.mime, base64 })], {})) { wrong.push(`${name} couldn't be read.`); continue; }
        if (have.reduce((n, f) => n + f.base64.length, base64.length) > BODY_MAX_BYTES - SPARE) { wrong.push(`${name} doesn't fit: too much for one message.`); continue; }
        put(t, { files: [...have, { id: `f${++made}`, name, mime: p.mime, base64, bytes, thumb: p.mime.startsWith("image/") ? local(p.uri) : null }] });
      }
      put(t, { busy: null, note: [...new Set(wrong)].join(" ") || null });
    },
    remove(nodeId, chatId, id) {
      const t = at(nodeId, chatId), now = t.get();
      if (now.busy) return;
      const files = now.files.filter((f) => f.id !== id);
      put(t, { files, note: null, doubt: files.length ? now.doubt : null });
    },
    clear(nodeId, chatId) { const t = at(nodeId, chatId); if (!t.get().busy) t.set(EMPTY); },
    keep(nodeId, chatId) { put(at(nodeId, chatId), { doubt: null }); },
    say(nodeId, chatId, note) { put(at(nodeId, chatId), { note }); },
    async carry(nodeId, chatId, text, act, fate) {
      const t = at(nodeId, chatId), { files, busy, doubt } = t.get(), words = text.trim();
      if (busy === "reading") return { refused: "A file is still being read." };
      if (busy) return { refused: "The files are on their way with another message." };
      if (!files.length || t.get().answer !== null) return act([]);
      if (doubt !== null && doubt !== words) return { refused: "The attached files may have arrived with your last message. Say whether to keep or remove them first." };
      return go(t, words, act, fate);
    },
    async carryAnswer(nodeId, chatId, card, act, fate) {
      const t = at(nodeId, chatId), { files, busy, doubt, answer } = t.get();
      return files.length && !busy && doubt === null && answer === card ? go(t, "", act, fate) : act([]);
    },
    answerWith(nodeId, chatId, card) {
      const t = at(nodeId, chatId), now = t.get();
      if (!now.busy && now.doubt === null && now.answer !== card) put(t, { answer: card });
    },
    arrived(nodeId, chatId) {
      const t = at(nodeId, chatId), now = t.get();
      if (now.doubt === null || now.busy) return;
      put(t, { doubt: null, files: now.files.filter((f) => !t.left.has(f.id)) });
    },
    forget(nodeId) {
      for (const [key, t] of all) if (key.startsWith(`${nodeId}/`)) { all.delete(key); t.set(EMPTY); }
    },
  };
}

const isRefused = (x: unknown): x is Refused => typeof x === "object" && x !== null && "refused" in x;
const fateOf = (p: Problem): Fate => (p.kind === "uncertain" ? "unsure" : "kept");

/** The same client, whose `send`, `steer` and answers take the chat's staged files along. */
export function withFiles(client: DesktopClient, trays: Trays): DesktopClient & { turnOf(turnId: string, chatId: string): void; chatOf(turnId: string): string | undefined } {
  const { nodeId } = client;
  /** Which chat a turn belongs to: `steer` names only the turn. */
  const chats = new Map<string, string>();
  /** Chats whose turns were read, so that one not among them is new. */
  const read = new Set<string>();
  /** A chat's turns when its files left, for telling a new one with the same words. */
  const before = new Map<string, ReadonlySet<string>>();
  const no = <T>(r: Refused): Result<T> => ({ ok: false, problem: { kind: "invalid", message: r.refused } });
  // `noted` false: nobody knows that the agent got them.
  const answered = (r: Result<Answered>): Fate => (!r.ok ? fateOf(r.problem) : r.value.noted ? "sent" : "unsure");
  const turnsIn = (chatId: string) => new Set([...chats].filter(([, c]) => c === chatId).map(([t]) => t));

  return {
    ...client,
    turnOf(turnId, chatId) { chats.set(turnId, chatId); },
    chatOf: (turnId) => chats.get(turnId),
    async chat(chatId, at) {
      const got = await client.chat(chatId, at);
      if (!got.ok) return got;
      const { doubt, files } = trays.of(nodeId, chatId).get(), known = before.get(chatId);
      if (doubt !== null && known && got.value.turns.some((t) => !known.has(t.id) && t.prompt.trim() === doubt && (t.attachments?.length ?? 0) > 0 && (t.attachments?.length ?? 0) <= files.length)) {
        trays.arrived(nodeId, chatId);
      }
      for (const t of got.value.turns) chats.set(t.id, chatId);
      read.add(chatId);
      return got;
    },
    async send(input) {
      const { chatId } = input;
      // Kept over a second try: the first one's turn is still the new one.
      if (trays.of(nodeId, chatId).get().doubt === null) {
        if (read.has(chatId) && !input.target) before.set(chatId, turnsIn(chatId)); else before.delete(chatId);
      }
      const got = await trays.carry(nodeId, chatId, input.prompt,
        (files) => client.send(files.length ? { ...input, files: [...(input.files ?? []), ...files] } : input),
        (r) => (!r.ok ? fateOf(r.problem) : r.value.state !== "started" ? "kept" : r.value.unconfirmed ? "unsure" : "sent"));
      if (isRefused(got)) return no(got);
      if (got.ok && got.value.state === "started") chats.set(got.value.jobId, got.value.chatId);
      return got;
    },
    async answerPermission(ref, choice, more = {}) {
      if (choice !== "deny") return client.answerPermission(ref, choice, more);
      before.delete(ref.chatId);
      return trays.carryAnswer(nodeId, ref.chatId, ref.card.request_id, (staged) => client.answerPermission(ref, choice, staged.length ? { ...more, files: [...(more.files ?? []), ...staged] } : more), answered);
    },
    async answerQuestion(ref, answers, files = [], still) {
      before.delete(ref.chatId);
      return trays.carryAnswer(nodeId, ref.chatId, ref.card.request_id, (staged) => client.answerQuestion(ref, answers, [...files, ...staged], still), answered);
    },
    async steer(jobId, text, files = [], of) {
      const chatId = chats.get(jobId);
      if (chatId === undefined) return client.steer(jobId, text, files, of);
      before.delete(chatId); // no new turn comes of it, so nothing here can tell that it arrived
      const got = await trays.carry(nodeId, chatId, text, (staged) => client.steer(jobId, text, [...files, ...staged], chatId), (r) => (r.ok ? "sent" : fateOf(r.problem)));
      return isRefused(got) ? no(got) : got;
    },
  };
}
