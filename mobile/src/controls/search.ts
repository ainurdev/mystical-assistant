/**
 * What was said, on every paired desktop: the sidebar's `onSearch` and `transcripts`.
 *
 * One read for each desktop in scope, none repeated. A desktop that can't be asked, or whose
 * access for this phone leaves search out, is named in `missed`, so a short list never passes
 * for all there is.
 */
import { controlRights, messageKey, pageAt, receivedChat, SEARCH_MIN, type ControlResult, type DesktopClient, type MessageRef, type SearchHit, type Turn } from "../../../shared/node/index.ts";
import { echoes, FOLLOW, knownRow, named, namedStep, PAIRED, sift, type Sent } from "../../../shared/automaticPrompts/index.ts";
import { checkIns, hush } from "../../../shared/butlerActivity/index.ts";
import { safeHit, safePrompt, withoutRunDetails, type Lists } from "../../../shared/deviceRuns/index.ts";
import { frameOf } from "../../../shared/eventRows/index.ts";
import { provenHit, WITHHELD, withoutFailures, type Seen } from "../../../shared/turnOutcomes/index.ts";
import type { Scope, SidebarData, TranscriptHit, TranscriptResult } from "../sidebar/types";
import { createStore, type Store } from "./store.ts";

export interface TranscriptSearch extends Store<TranscriptResult | undefined> {
  /** Every call makes the ones before it stale. Empty words clear it. */
  search(query: string, scope: Scope, data: Pick<SidebarData, "machines" | "chats" | "projects">): Promise<void>;
  /** Looks at the list once more: takes out answers' words that no open chat proves any longer and a message's that an open chat doesn't show, and names each chat by what is known of it now. Never puts any words in, and reads nothing. */
  check(): void;
  /** This phone's access to that desktop ended, no longer has search, or its pairing is over: what it found goes, also what is still on its way, and it is named in `missed`. */
  leave(nodeId: string): void;
}

/** `level`: this phone's level on a desktop, asked there when it isn't known yet. `lists`: what is known of its chats, without which no hit there is placed or opens. `seen`: what a chat open here shows. `nameOf`: withholdReceived's hitName, by which a hit is named anew. */
export function createTranscriptSearch(o: { client(nodeId: string): DesktopClient; level(nodeId: string): Promise<string | null>; lists: Lists; seen?: Seen; nameOf?(nodeId: string, chatId: string): Promise<string | null | undefined> }): TranscriptSearch {
  const store = createStore<TranscriptResult | undefined>(undefined);
  let latest = 0, again = () => {}, gone = (_nodeId: string) => {};
  return {
    get: store.get, subscribe: store.subscribe, check: () => again(), leave: (nodeId) => gone(nodeId),
    async search(query, scope, data) {
      const mine = ++latest, words = query.trim();
      again = () => {}; gone = () => {};
      if ([...words].length < SEARCH_MIN) return store.set(words ? { query, loading: false, hits: [] } : undefined);
      const machines = data.machines.filter((m) => scope.machine === null || m.id === scope.machine);
      const found = new Map<string, TranscriptHit>(), sent = new Map<string, SearchHit>(), missed: string[] = [], left = new Set<string>();
      let open = machines.length;
      const show = () => { if (mine === latest) store.set({ query, loading: open > 0, hits: [...found.values()].sort((a, b) => b.at - a.at), missed: [...missed] }); };
      /** A hit names no workspace: the chat's own, else its project's. */
      const spaceOf = (h: SearchHit) => data.chats.find((c) => c.machine === h.nodeId && c.id === h.chatId)?.workspace
        ?? data.projects.find((p) => p.machine === h.nodeId && p.id === h.project)?.workspace ?? "default";
      /** Whose chat it is comes first; the other only takes more away. Of `h` itself only the ids are read after this. */
      const judge = (h: SearchHit) => {
        const own = sift(h, words, (o.lists(h.nodeId) ?? []).find((c) => (c as { id?: unknown }).id === h.chatId), knownRow(o.seen?.(h.nodeId, h.chatId), h.message?.turnId)), safe = own && safeHit(own.hit, o.lists, own.from);
        return !safe || safe.withheld ? safe : provenHit(safe, o.seen);
      };
      let naming = 0;
      /** Says whether anything changed. One that began later has all that this one would find. */
      const name = async (): Promise<boolean> => {
        const mineToo = ++naming, now = o.nameOf ? await Promise.all([...found].filter(([, t]) => t.opens !== false).map(async ([key, t]) => [key, await o.nameOf!(t.machine, t.id)] as const)) : [];
        if (mine !== latest || mineToo !== naming) return false;
        let other = false;
        for (const [key, title] of now) {
          const t = found.get(key);
          if (!t || title === undefined || title === t.title || echoes(title)) continue; // safeHit has said what such a chat is called
          if (title === null) found.delete(key); else found.set(key, { ...t, title });
          other = true;
        }
        return other;
      };
      gone = (nodeId) => {
        const m = machines.find((x) => x.id === nodeId);
        if (!m || left.has(nodeId)) return;
        left.add(nodeId);
        for (const [key, t] of found) if (t.machine === nodeId) found.delete(key);
        if (!missed.includes(m.name)) missed.push(m.name);
        show();
      };
      again = () => {
        let less = false;
        for (const [key, h] of sent) {
          const t = found.get(key), s = t && judge(h);
          if (t && s && !s.withheld) continue;
          sent.delete(key);
          if (!t) continue;
          if (s) found.set(key, { ...t, snippet: s.snippet }); else found.delete(key);
          less = true;
        }
        for (const [key, { proven, ...t }] of found) {
          const m = { nodeId: t.machine, chatId: t.id, turnId: t.turn ?? "" };
          const s = proven && provenHit({ ...m, kind: "text", snippet: t.snippet, message: m }, o.seen);
          if (s && s.withheld) { found.set(key, { ...t, snippet: s.snippet }); less = true; }
        }
        if (less) show();
        void name().then((other) => { if (other) show(); });
      };
      show();
      await Promise.all(machines.map(async (m) => {
        const level = m.state === "offline" || m.state === "removed" ? null : await o.level(m.id);
        if (mine !== latest) return;
        const got = !left.has(m.id) && level && controlRights(level).search ? await o.client(m.id).controls.searchChats(words) : null;
        open--;
        if (left.has(m.id)) return show();
        if (got && got.ok) {
          for (const h of got.value) {
            const workspace = spaceOf(h);
            if (h.nodeId !== m.id || (scope.machine !== null && scope.workspace !== null && workspace !== scope.workspace)) continue;
            const s = judge(h), key = s?.message ? messageKey(s.message) : `${h.nodeId}/${h.chatId}`;
            if (!s) continue;
            if (!s.withheld && (s.kind === "prompt" || s.kind === "steer")) sent.set(key, h);
            found.set(key, {
              machine: h.nodeId, id: h.chatId, workspace, project: s.project ?? "", title: s.title ?? "Untitled chat", at: s.at ?? 0, snippet: s.snippet,
              ...(s.message ? { turn: s.message.turnId, seq: s.message.seq } : {}), ...(s.opens ? {} : { opens: false as const }), ...(!s.withheld && s.kind !== "prompt" && s.kind !== "steer" ? { proven: true as const } : {}),
            });
          }
          await name(); // more may have become known while it was on its way
        } else missed.push(m.name);
        show();
      }));
      if (!machines.length) show();
    },
  };
}

/** A message with what stands round it in its turn. */
export interface Found {
  /** Empty for a check-in's, which nobody is shown. */
  prompt: string;
  /** Mystical sent the prompt, as with a device run's report or a Butler's task. */
  byMystical: boolean;
  /** A paired device sent it, or nobody is on record for it and not all of it is shown: not said to be the reader's own. */
  nobody?: true;
  /** What was said in that turn up to the message. `steps`: work between, counted. `other`: added by another agent or by Mystical. `someone`: by a paired device. */
  parts: { key: string; who: "you" | "someone" | "agent" | "other"; text: string; hit: boolean; steps: number }[];
  /** The prompt itself is the hit. */
  promptHit: boolean;
}

/** Reads the page that ends at a message. "not_found": that event isn't in the chat now. */
export async function readMessage(client: DesktopClient, ref: MessageRef): Promise<ControlResult<Found>> {
  if (client.nodeId !== ref.nodeId) return { ok: false, problem: { kind: "invalid", message: "that message is on another desktop" } };
  const got = await client.chat(ref.chatId, pageAt(ref));
  if (!got.ok) return got;
  const theirs = receivedChat(got.value.session);
  if (theirs) return { ok: false, problem: { kind: "invalid", message: theirs === "unplaced" ? "This phone can't tell what this chat is. Look at it on the desktop itself." : "This is a teammate's chat. It is read on the desktop itself." } };
  const turns: (Turn & Sent)[] = got.value.turns.map((t) => named(t, got.value.session)), row = turns.find((t) => t.id === ref.turnId);
  const gone = { ok: false as const, problem: { kind: "not_found" as const, message: "that message isn't there" } };
  if (!row) return gone;
  const all = got.value.events.filter((e) => e.turn_id === ref.turnId && (ref.seq === null || e.seq <= ref.seq)).map((e) => namedStep(e, got.value.session));
  const told = withoutRunDetails(row, all), { text: prompt, byMystical } = safePrompt(row), by = row.sent_by === PAIRED || row.held ? { byMystical, nobody: true as const } : { byMystical }, events = checkIns(turns).has(row.id) ? hush(row, told.events).events : told.events;
  if (ref.seq === null) return !prompt.trim() && row.prompt.trim() ? gone : { ok: true, value: { prompt, ...by, promptHit: true, parts: [] } };
  const parts: Found["parts"] = [];
  let steps = 0;
  // Without an error's words too, by the row as it came.
  for (const e of withoutFailures(row, events, { cut: true }) as typeof all) {
    const x = e as { sent_by?: unknown; text?: unknown; result?: unknown }, hit = e.seq === ref.seq;
    const said = e.type === "text" || e.type === "steer" ? x.text : e.type === "result" ? x.result : null, text = hit && said === "" ? WITHHELD : said;
    if (e.type === "steer" && x.sent_by === FOLLOW) continue;
    if (typeof text !== "string" || !text.trim()) { if (e.type === "tool") steps++; continue; }
    // The last thing said comes a second time as the result.
    if (hit && parts.at(-1)?.text.trim() === text.trim()) { parts.at(-1)!.hit = true; continue; }
    parts.push({ key: messageKey({ ...ref, seq: e.seq }), who: e.type !== "steer" ? "agent" : x.sent_by === PAIRED ? "someone" : (typeof x.sent_by === "string" && x.sent_by.startsWith("mystical:")) || frameOf(text) ? "other" : "you", text, hit, steps });
    steps = 0;
  }
  return parts.some((p) => p.hit) ? { ok: true, value: { prompt, ...by, promptHit: false, parts } } : gone;
}

/** `text` cut where the words are, for marking them. */
export function marked(text: string, words: string): { text: string; on: boolean }[] {
  const q = words.trim().toLowerCase(), low = text.toLowerCase();
  // Lower case can be longer than the letters it came from ("İ"); then nothing lines up.
  if (!q || low.length !== text.length) return [{ text, on: false }];
  const out: { text: string; on: boolean }[] = [];
  let at = 0;
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
    if (i > at) out.push({ text: text.slice(at, i), on: false });
    out.push({ text: text.slice(i, i + q.length), on: true });
    at = i + q.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), on: false });
  return out;
}
