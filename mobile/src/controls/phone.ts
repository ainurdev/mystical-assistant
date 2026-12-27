/**
 * The controls' one object for the whole app, made once beside the chat engine:
 *
 *   const controls = createPhoneControls({ app: mystical, picker, queueTarget });
 *   const sessions = createSessions({ app: controls.app, storage });
 *
 * `controls.app` is the same client with staged files added to a chat's messages (tray.ts).
 * The engine has to get that one, or files would stay behind while their message leaves.
 *
 * It also refuses a profile that would change a chat's agent or login (agent.ts), in `chooseProfile`
 * and along with a `send`. So the review's own client is made over `mystical`, not over this one,
 * and tells `moved` what became of it.
 */
import type { Chat, Desktop, DesktopClient, Mystical, SendInput, SendResult } from "../../../shared/node/index.ts";
import { controlRights, removedThere, type ControlProblem, type Profile } from "../../../shared/node/index.ts";
import { createHolds, outcomeOf, type Holds, type KeptGuard, type ProfilesClient } from "../../../shared/profiles/index.ts";
import type { QueuePut } from "../../../shared/sessions/index.ts";
import { createTrays, withFiles, type FilePicker, type Trays } from "./tray.ts";
import { createModes, inMinutes, type Expected, type Modes } from "./mode.ts";
import { agentChange, goesTo, loginOf, NO_AGENT, OTHER_AGENT, whoRuns, type Who } from "./agent.ts";
import { pickSetting, type Identity, type Kept, type Picked, type PickInput } from "./options.ts";
import { barredBy } from "./press.ts";
import { createQueue, type Queue, type QueueGuard } from "./queue.ts";
import { createStore, type Store } from "./store.ts";
import { elsewhere, noPaths } from "./words.ts";
import type { Lists } from "../../../shared/deviceRuns/index.ts";
import type { Seen } from "../../../shared/turnOutcomes/index.ts";
import { createTranscriptSearch, type TranscriptSearch } from "./search.ts";

export interface PhoneControls {
  app: Mystical;
  picker: FilePicker;
  trays: Trays;
  /** The composer's `extras.queue`. */
  put: QueuePut;
  transcripts: TranscriptSearch;
  /** What is known of a desktop's chats, every field as it came: "not said" and null differ (shared/deviceRuns/guard.ts). Never to be drawn. */
  lists: Lists;
  /** A chat's queue; the same one for the same chat until its desktop is forgotten. */
  queue(nodeId: string, chat: Chat): Queue;
  /** The desktop's list row of a chat as last read: the only place that says which agent runs it, and the mode where its profile decides. */
  rowOf(nodeId: string, chatId: string): Store<Chat | null>;
  /** Reads that row again. Null when this phone can't. */
  read(nodeId: string, chat: Pick<Chat, "id" | "project">): Promise<Chat | null>;
  /** What each chat runs in, and whether that has to be looked at before more is sent. */
  modes: Modes;
  /** What a desktop last said of itself and of this phone's access, from whichever read heard it first. Null: not yet, or not any more. */
  deskOf(nodeId: string): Store<Desktop | null>;
  /** Why this phone may not change how that chat runs, as far as it knows by now, or null. */
  barred(nodeId: string, chat: Chat | null, desk?: Desktop | null): string | null;
  /**
   * Changes how a chat runs: options.ts. What came of it is in `modes` when this returns. One at a
   * time for each chat, and none where this phone knows that it may not.
   * `still`: whether what was pressed is still what is known of the chat (press.ts). Asked at once and
   * again right before the write; on a no nothing is sent and it says "moved".
   */
  pick(nodeId: string, chat: Chat, o: Omit<PickInput, "client" | "chat" | "reads" | "read" | "identity" | "bind" | "last"> & { still(): boolean }): Promise<Picked>;
  /**
   * A chat's agent, login or profile may have changed outside of `pick`, for sure or not. What was
   * known of it here goes at once, and nothing is sent or queued there until the agent and the mode
   * were read anew and the person said how to go on. Drafts and files stay, and so does Stop.
   * Not needed for `pick` and `holding`: those do it themselves.
   */
  moved(at: { nodeId: string; chatId: string; chat?: Chat | null }): void;
  /**
   * The same client, which holds what it is about to change from before its write until after the
   * answer: the chat for a move, every chat of that desktop for an edit or a removal of a profile,
   * since no list there names them all. It goes on when its page was closed, and when the app was:
   * the hold is stored before the write, or nothing is written.
   * "stale" and "refused" changed nothing, so those only let go. After a move that is found, in a
   * new read, to be exactly what its review said, nothing is asked again. All else is.
   * The pages' own onMoving and onTouching aren't needed with it. Make it once per client.
   */
  holding(client: ProfilesClient): ProfilesClient;
  /** Why no prompt may leave for this chat now, or for a chat made there now when `chatId` is left out. */
  blocked(nodeId: string, chatId?: string): string | null;
  /**
   * For what makes a desktop begin work on a chat's behalf without a prompt of this phone's: an automation, a flow, a Butler's
   * tasks and its Retro. They take over that chat's agent, login and mode, so all that holds its prompts holds them, and a
   * change of who runs it waits until this is over. `held`: `act` wasn't called.
   * `folder`: "chat", also when left out, is work that goes on in the chat's own folder, and only leaves when that is sure to be
   * the one it runs in. "own" is work the desktop gives a folder by itself, whatever the chat's is: a Butler's (shared/butler `Starting`).
   */
  starting<T>(nodeId: string, chatId: string, act: () => Promise<T>, folder?: "chat" | "own"): Promise<{ held: string } | { did: T }>;
  /**
   * The one prompt that isn't the message box's: it starts a flow or an offered review. All that holds the chat's messages
   * holds it, and it takes none of the files staged beside the draft. From before it leaves until its answer is known,
   * everything else for that chat is held, and that is stored first, or nothing is sent. Without an answer the hold stays,
   * over a restart too, until a person has looked (`startSeen`). Nothing is ever sent again by itself.
   */
  begin(nodeId: string, input: SendInput): Promise<SendResult>;
  /** A change of who runs this chat, or such a prompt, whose end isn't known: for the parts that read its folder and agent themselves (limits, background commands). */
  unsettled(nodeId: string, chatId: string): ReturnType<Holds["blocked"]>;
  /** Such a prompt that is on its way there or was never answered. `until`: up to then it can still arrive. */
  startOf(nodeId: string, chatId: string): ReturnType<Holds["blocked"]>;
  /** The same for a person, for the line above the message box. */
  startSaid(nodeId: string, chatId: string): string | null;
  /** The person looked at the chat and lets messages go again. False while the lost one can still arrive. */
  startSeen(nodeId: string, chatId: string): boolean;
  /** Changes with every `startOf`, but for time that goes by. */
  starts: Store<number>;
  /**
   * Round one request that makes agents of these chats work, and that was held against `blocked` and its folder already
   * (shared/team): a change of who runs any of them waits until it is over. Calls `act` at once.
   */
  carrying<T>(nodeId: string, chatIds: readonly string[], act: () => Promise<T>): Promise<T>;
  /** This chat was made there by a request that began at `askedAt`, so a change that was over by then is in it already. */
  born(nodeId: string, chat: Chat, askedAt: number): void;
  /** Drops all that was kept of a desktop here: paired anew, or every pairing erased. Unpairs nothing. */
  clear(nodeId: string): void;
  /** The chats a queued prompt can move to: the others of its project there. Null when they can't be read. */
  others(nodeId: string, chat: Chat): Promise<Chat[] | null>;
  /** Tells which chat a turn is in, so files find their way into it. */
  watching(nodeId: string, chatId: string, turnId: string | null): void;
}

const NO_NOTE = "This phone can't read its note of the flows and reviews it started, so it doesn't know whether one was started here.";
const NOT_READ = "This phone hasn't read yet whether a flow or review was started here. Messages wait until it has. If this stays, close the app and open it again.";

/** A queued prompt's own id, new for every one. */
const newRequest = (): string => `q-${Date.now().toString(36)}-${Array.from({ length: 4 }, () => Math.floor(Math.random() * 2 ** 32).toString(36).padStart(7, "0")).join("")}`;

export function createPhoneControls(o: {
  app: Mystical;
  picker?: FilePicker;
  /** Asked right before anything that can make a queued prompt run. The app has to say: nothing here can tell a chat's folder for sure. */
  queueTarget: QueueGuard;
  /** Whether a chat's turn may be stopped from its queue as it is: TeamClient.stopRoute. */
  stopRoute?(nodeId: string, chatId: string): Promise<"plain" | "review">;
  /** openHolds(…), so that a hold outlives the app. Without it they last as long as this object. */
  holds?: Holds & Partial<Pick<KeptGuard, "ready" | "saved">>;
  /** openHolds(… key: STARTS_KEY), for `begin`. Without it a lost start is forgotten with this object. */
  starts?: Holds & Partial<Pick<KeptGuard, "ready" | "saved">>;
  /** Reads one chat past every list: ProfilesClient.chat. Without it a chat the lists leave out stays held after a change. */
  chatThere?(nodeId: string, chatId: string): ReturnType<ProfilesClient["chat"]>;
  /** withholdReceived(…).rows. Without it a search hit says nothing and opens nothing. */
  lists?: Lists;
  /** withholdReceived(…).hitName. Without it a hit keeps the name it came with. */
  hitName?(nodeId: string, chatId: string): Promise<string | null | undefined>;
  /** What an open chat shows: sessions.seen. Without it no hit shows an answer's words. */
  seen?: Seen;
  now?(): number;
}): PhoneControls {
  const clock = o.now ?? Date.now, holds: Holds & Partial<Pick<KeptGuard, "ready" | "saved">> = o.holds ?? createHolds({ now: clock });
  const trays = createTrays(), modes = createModes((nodeId) => client(nodeId).controls, async (nodeId, chatId) => { const is = await identity(nodeId, chatId); return is.who ?? (is.absent ? undefined : null); }, holds, clock);
  void holds.ready?.then(() => modes.sync(), () => {});
  const starts: Holds & Partial<Pick<KeptGuard, "ready" | "saved">> = o.starts ?? createHolds({ now: clock }), told = createStore(0), tell = () => { told.set(told.get() + 1); };
  void starts.ready?.then(tell, () => {});
  /**
   * What a start without an answer says to everything else that would go to its chat. `begin` holds one chat, never a desktop. So a
   * hold that isn't the chat's own is there only because the note of starts couldn't be read (openHolds), and says no more than that.
   */
  const startHeld = (nodeId: string, chatId: string): string | null => {
    const s = starts.blocked(nodeId, chatId);
    if (!s) return null;
    const wait = s.state === "wait" && s.until !== null ? inMinutes(s.until - clock()) : null;
    if (!starts.own(nodeId, chatId)) return s.state === "look" ? `${NO_NOTE} Look at this chat for one, then say above your message that messages may go.`
      : wait === null ? NOT_READ : `${NO_NOTE} If one was, it may still arrive. Wait ${wait}, then look at this chat.`;
    return s.state === "look" ? "A flow or review was started here and no answer came. Look at this chat, then say above your message that messages may go."
      : wait === null ? "A flow or review is being started in this chat. Wait until its answer is here."
        : `A flow or review was started here and no answer came. It may still arrive. Wait ${wait}, then look at this chat.`;
  };
  /** Why nothing may go to this chat now, whatever holds it. */
  const stopped = (nodeId: string, chatId: string): string | null => modes.blocked(nodeId, chatId) ?? startHeld(nodeId, chatId);
  /** Goes up when a desktop is forgotten: what was under way for it then says nothing any more. */
  const ages = new Map<string, number>(), ageOf = (nodeId: string) => ages.get(nodeId) ?? 0;
  /** Desktops that said this phone is off their list, until they let it in again. */
  const out = new Set<string>();
  /** Prompts on their way, by chat: a change that overtakes one would decide where it runs. */
  const leaving = new Map<string, number>();
  async function carry1<T>(nodeId: string, chatId: string, act: () => Promise<T>): Promise<T> {
    const key = at(nodeId, chatId);
    leaving.set(key, (leaving.get(key) ?? 0) + 1);
    try { return await act(); } finally { const n = leaving.get(key)! - 1; if (n) leaving.set(key, n); else leaving.delete(key); }
  }
  /** Chats with a pick on its way. */
  const picking = new Set<string>();
  /** This phone's own id, which marks the chats it made. */
  let me: string | null = null;
  const self = async () => (me ??= (await o.app.device().catch(() => null))?.deviceId ?? null);
  const clients = new Map<string, { of: DesktopClient; client: ReturnType<typeof withFiles> }>();
  const desks = new Map<string, Desktop>(), said = new Map<string, Store<Desktop | null> & { set(v: Desktop | null): void }>(), rows = new Map<string, Store<Chat | null> & { set(v: Chat | null): void }>(), queues = new Map<string, Queue>();
  /** Lists asked for before a chat's last move say nothing about it any more. */
  const movedAt = new Map<string, number>();
  let asked = 0;
  const at = (nodeId: string, chatId: string) => `${nodeId}/${chatId}`;
  const name = (nodeId: string) => desks.get(nodeId)?.info.name ?? "The desktop";

  const deskAt = (nodeId: string) => { let s = said.get(nodeId); if (!s) said.set(nodeId, s = createStore<Desktop | null>(desks.get(nodeId) ?? null)); return s; };
  const rowsOn = (desk: Desktop | null | undefined) => !!desk && controlRights(desk.rights.level).queue && desk.features.has("run_target") && desk.features.has("queue_rows");
  const heard = (nodeId: string, desk: Desktop | null) => {
    const was = desks.get(nodeId);
    // Less access than before, or another kind of queue: what was read of them goes, and so does an answer still on its way.
    if (was && (!desk || !controlRights(desk.rights.level).queue || rowsOn(was) !== rowsOn(desk))) for (const [key, q] of queues) if (key.startsWith(`${nodeId}/`)) q.clear();
    if (desk) desks.set(nodeId, desk); else desks.delete(nodeId); said.get(nodeId)?.set(desk); };
  const barredNow: PhoneControls["barred"] = (nodeId, chat, desk = desks.get(nodeId) ?? null) => {
    const row = chat && rowAt(nodeId, chat.id).get(); // a page's chat leaves `mirror` out
    return barredBy(desk, chat && { ...chat, origin: chat.origin ?? row?.origin, mirror: chat.mirror ?? row?.mirror }, me, name(nodeId));
  };
  const rowAt = (nodeId: string, chatId: string) => {
    const key = at(nodeId, chatId);
    let r = rows.get(key);
    if (!r) rows.set(key, r = createStore<Chat | null>(null));
    return r;
  };
  async function list(nodeId: string, project: string): Promise<Chat[] | null> {
    if (!desks.get(nodeId)?.rights.readChats) return null;
    const got = await client(nodeId).chats(project);
    return got.ok ? got.value.sessions : null;
  }
  /** Past every cache, the desktop's and ours. Only full access reads it, and only that changes a profile. */
  async function identity(nodeId: string, chatId: string): Promise<Identity> {
    const none = (problem: ControlProblem | null): Identity => ({ who: null, profiles: [], problem }), desk = desks.get(nodeId);
    const full = !desk || controlRights(desk.rights.level).profile, { controls } = client(nodeId);
    // With less access than that the desktop's own list still says it, unless it is a saved one.
    const lists = async () => {
      if (full) return controls.history({ archived: true });
      const got = desk.rights.readChats ? await client(nodeId).chats() : null;
      return got?.ok && !got.value.stale ? { ok: true as const, value: got.value.sessions } : null;
    };
    const [rows, list] = await Promise.all([lists(), controls.profiles()]);
    if (!rows) return none(null);
    if (!rows.ok) return none(rows.problem);
    if (!list.ok) return none(list.problem);
    let row = rows.value.find((c) => c.id === chatId);
    if (!row && full) { const one = await o.chatThere?.(nodeId, chatId); if (one?.ok) row = one.value; }
    return { who: whoRuns(row, list.value.profiles), profiles: list.value.profiles, problem: null, ...(row ? {} : { absent: true }) };
  }
  /** Why this profile can't be put on this chat from here, or null. */
  async function barred(nodeId: string, chatId: string, to: Pick<Profile, "id"> | null): Promise<ControlProblem & { kind: "invalid" } | null> {
    const { who, profiles } = await identity(nodeId, chatId), now = to && profiles.find((p) => p.id === to.id);
    const change = now === undefined ? "unknown" : agentChange(who, now);
    return change === "same" ? null : { kind: "invalid", message: change === "unknown" ? NO_AGENT : OTHER_AGENT };
  }
  const read: PhoneControls["read"] = async (nodeId, chat) => (await list(nodeId, chat.project))?.find((c) => c.id === chat.id) ?? null;
  function drop(nodeId: string): void {
    ages.set(nodeId, ageOf(nodeId) + 1);
    trays.forget(nodeId);
    modes.forget(nodeId);
    starts.forget(nodeId);
    tell();
    heard(nodeId, null);
    for (const [key, r] of rows) if (key.startsWith(`${nodeId}/`)) r.set(null);
    for (const key of [...movedAt.keys()]) if (key.startsWith(`${nodeId}/`)) movedAt.delete(key);
    for (const [key, q] of [...queues]) if (key.startsWith(`${nodeId}/`)) { q.clear(); queues.delete(key); }
  }
  function client(nodeId: string) {
    const of = o.app.desktop(nodeId), had = clients.get(nodeId);
    if (had?.of === of) return had.client;
    const off = (chatId: string | undefined) => {
      const message = chatId === undefined ? null : stopped(nodeId, chatId);
      return message ? { ok: false as const, problem: { kind: "invalid" as const, message } } : null;
    };
    const base = withFiles(of, trays);
    const keep = (c: Chat) => { rowAt(nodeId, c.id).set(c); };
    /** Whatever can make a queued prompt run: held like a message, and counted like one. */
    const runs = <C extends { id: string }, A extends unknown[], R>(act: (chat: C, ...a: A) => Promise<R>) =>
      async (chat: C, ...a: A): Promise<R | NonNullable<ReturnType<typeof off>>> => off(chat.id) ?? carry1(nodeId, chat.id, () => act(chat, ...a));
    const made: typeof base = {
      ...base,
      controls: { ...base.controls, enqueue: runs(base.controls.enqueue), steerQueued: runs(base.controls.steerQueued), retryQueued: runs(base.controls.retryQueued), resumeQueue: runs(base.controls.resumeQueue),
        // A lost start takes the chat's own mode when it arrives, and a flow's later steps do too: nobody said yes to it in another one. Plan only takes away.
        async choose(chatId, pick) {
          const lost = "permissionMode" in pick && pick.permissionMode !== "plan" ? startHeld(nodeId, chatId) : null;
          return lost ? { ok: false, problem: { kind: "invalid", message: lost } } : base.controls.choose(chatId, pick);
        },
        lineAdd: runs(base.controls.lineAdd), lineRetry: runs(base.controls.lineRetry), lineStart: runs(base.controls.lineStart),
        async lineMove(chat, item, to, target) { return off(chat.id) ?? off(to.id) ?? carry1(nodeId, to.id, () => base.controls.lineMove(chat, item, to, target)); },
        async moveQueued(chat, item, to) { return off(chat.id) ?? off(to.id) ?? carry1(nodeId, to.id, () => base.controls.moveQueued(chat, item, to)); },
        async chooseProfile(chat, profile, opts) {
        const why = await barred(nodeId, chat.id, profile);
        return why ? { ok: false, problem: why } : off(chat.id) ?? base.controls.chooseProfile(chat, profile, opts);
      } },
      async connect() {
        const age = ageOf(nodeId), got = await base.connect();
        if (got.ok) { if (age === ageOf(nodeId)) out.delete(nodeId); await self(); heard(nodeId, got.value); }
        else if (removedThere(got.problem) && age === ageOf(nodeId)) { out.add(nodeId); drop(nodeId); } // else it was the pairing before that is refused
        return got;
      },
      async send(input) {
        const held = off(input.chatId);
        if (held) return held;
        const wrong = input.profile ? await barred(nodeId, input.chatId, input.profile) : null;
        if (wrong) return { ok: false, problem: wrong };
        const since = input.profile ? off(input.chatId) : null; // a move can have begun while that was read
        if (since) return since;
        const got = await carry1(nodeId, input.chatId, () => base.send(input));
        // The profile that came along may be on the chat, without the mode it was shown with.
        if (got.refetchChat) { holds.start({ nodeId, chatId: input.chatId }); holds.end({ nodeId, chatId: input.chatId, outcome: "changed" }); }
        if (got.refetchChat) await modes.raise(nodeId, input.chatId, "Your message named a profile, and this chat may be on it now.", undefined, { seen: null });
        return got;
      },
      async steer(jobId, text, files, of) {
        const chatId = base.chatOf(jobId);
        // A turn whose chat nobody told: only a hold on all of that desktop can speak for it.
        if (chatId === undefined) { const all = holds.blocked(nodeId, ""); return all ? { ok: false, problem: { kind: "invalid", message: "It isn't known which chat this turn is in, and chats there may have changed. Open the chat again first." } } : base.steer(jobId, text, files, of); }
        return off(chatId) ?? carry1(nodeId, chatId, () => base.steer(jobId, text, files, of));
      },
      async chats(project) {
        const mine = ++asked, got = await base.chats(project);
        if (got.ok) for (const c of got.value.sessions) { const last = movedAt.get(at(nodeId, c.id)); if (last === undefined || (mine > last && !got.value.stale)) keep(c); }
        return got;
      },
      async createChat(req) { const askedAt = clock(), got = await base.createChat(req); if (got.ok) { keep(got.value); born(nodeId, got.value, askedAt); } return got; },
    };
    clients.set(nodeId, { of, client: made });
    return made;
  }
  const queue = (nodeId: string, chat: Chat): Queue => {
    const key = at(nodeId, chat.id);
    let q = queues.get(key);
    if (!q) {
      const row = rowAt(nodeId, chat.id).get(); // a page's chat leaves `mirror` out
      // It belongs to this pairing. Once that is over nothing is asked or sent for it: not to a desktop that has turned this phone away, and not by an old press through a new pairing.
      const age = ageOf(nodeId), over = () => out.has(nodeId) || age !== ageOf(nodeId), { controls } = client(nodeId);
      const mine = Object.fromEntries(Object.entries(controls).map(([k, f]) => [k, async (...a: unknown[]) => (over() ? { ok: false, problem: { kind: "refused", why: "unpaired", message: "" } } : (f as (...a: unknown[]) => unknown)(...a))])) as unknown as typeof controls;
      queues.set(key, q = createQueue({ controls: mine, desktop: () => name(nodeId), row: async (c) => (over() ? null : read(nodeId, c)), blocked: (to) => stopped(nodeId, (to ?? chat).id),
        target: (to) => (over() ? { state: "unknown" } : o.queueTarget(nodeId, to ?? rowAt(nodeId, chat.id).get() ?? chat)), port: { nodeId, on: () => !over() && rowsOn(desks.get(nodeId)), newId: newRequest,
          where: async (chatId) => (over() ? { ok: false, problem: { kind: "refused", why: "unpaired", message: "" } } : client(nodeId).sendTarget(chatId)) }, ...(o.stopRoute ? { stopRoute: async () => (over() ? "plain" : o.stopRoute!(nodeId, chat.id)) } : {}),
        chat: { id: chat.id, project: chat.project, origin: chat.origin ?? row?.origin, mirror: chat.mirror ?? row?.mirror, node: chat.node || row?.node || null } }));
    }
    return q;
  };

  async function change(nodeId: string, chat: Chat, { still: _, ...more }: Parameters<PhoneControls["pick"]>[2], last: PickInput["last"]): Promise<Picked> {
    const c = client(nodeId), reads = !!desks.get(nodeId)?.rights.readChats;
    const now = async (): Promise<Kept | null> => {
      const [got, row, is] = await Promise.all([c.controls.settings(chat.id), reads ? read(nodeId, chat) : null, "profile" in more.pick ? identity(nodeId, chat.id) : null]);
      // Without its row, which profile it is on isn't known here. Only a phone that sees rows can change it.
      return got.ok && (row || !reads) ? { model: got.value.model, mode: got.value.permissionMode, effort: got.value.effort, profile: is?.who ? is.who.profile : row ? row.profile_id ?? null : more.was.profile, ...(is ? { who: is.who } : {}) } : null;
    };
    const got = await pickSetting({ ...more, client: c, chat, reads, read: now, identity: () => identity(nodeId, chat.id), bind: o.app.desktop(nodeId).controls.chooseProfile, last });
    return got;
  }
  /** Takes in what came of a pick, once its hold is over. */
  async function settle(nodeId: string, chat: Chat, pick: PickInput["pick"], got: Picked): Promise<void> {
    if (got.state === "moved" || got.state === "review") return;
    if (got.ask) await modes.raise(nodeId, chat.id, got.ask, got.kept, "profile" in pick ? { seen: got.kept?.who ?? null } : undefined);
    else if (got.kept) modes.learn(nodeId, chat, got.kept, got.state === "set" && ("profile" in pick || "permissionMode" in pick));
  }
  function born(nodeId: string, chat: Chat, askedAt: number): void { if (holds.blocked(nodeId, chat.id)?.state === "look") holds.agreed(nodeId, chat.id, askedAt); starts.made(nodeId, chat.id); }
  /** What was known of a chat goes, and the question is put. Its hold is in place already. */
  function doubt(nodeId: string, chatId: string, chat: Chat | null, expect: Expected | null, why = "This chat may run on another agent or login now."): void {
    const row = rowAt(nodeId, chatId), project = chat?.project ?? row.get()?.project, account = loginOf(chat?.agent, chat?.account);
    movedAt.set(at(nodeId, chatId), ++asked);
    row.set(null);
    const seen: Who | null = expect && chat?.agent && account !== null ? { agent: chat.agent, account, profile: chat.profile_id ?? null } : null;
    void modes.raise(nodeId, chatId, why, undefined, { seen, expect });
    if (project !== undefined) void read(nodeId, { id: chatId, project });
  }
  const moved: PhoneControls["moved"] = ({ nodeId, chatId, chat }) => {
    holds.start({ nodeId, chatId });
    holds.end({ nodeId, chatId, outcome: "changed" });
    doubt(nodeId, chatId, chat ?? null, null);
  };
  /**
   * One change of who runs a chat, or without `chatId` any chat there. Held and stored before it
   * leaves, and let go by what became of it. `off`: it wasn't tried, and why.
   */
  async function changing<T>(to: { nodeId: string; chatId?: string }, act: () => Promise<T>, outcome: (got: T) => { outcome: "changed" | "unsure" | "unchanged"; modeSeen?: boolean }, off: (why: string) => T, after: (got: T | null) => void | Promise<void>): Promise<T> {
    await Promise.all([holds.ready, starts.ready].map((r) => r?.catch(() => {})));
    const { nodeId, chatId } = to, age = ageOf(nodeId);
    if (holds.blocked(nodeId, chatId ?? "")?.state === "wait") return off(`${holds.unread() ? "" : "Another change there isn't over yet. "}${modes.blocked(nodeId, chatId ?? "")}`);
    // A lost start would arrive under another agent, login or mode than its review said. Which chats a profile's change reaches nobody tells.
    const lost = chatId !== undefined ? startHeld(nodeId, chatId) : !starts.arriving(nodeId) ? null
      : `${starts.blocked(nodeId, "")?.state === "wait" ? "This phone can't read its note of the flows and reviews it started. One may still arrive on that desktop." : "A flow or review was started on that desktop and may still arrive."} Wait a few minutes before you change a profile there.`;
    if (lost) return off(lost);
    if (chatId === undefined ? [...leaving.keys()].some((k) => k.startsWith(`${nodeId}/`)) : leaving.has(at(nodeId, chatId))) return off("A message or another change is on its way there. Wait until it has arrived.");
    holds.start(to);
    modes.sync(nodeId, chatId);
    const end = (how: ReturnType<typeof outcome>) => { if (age === ageOf(nodeId)) { holds.end({ ...to, ...how }); modes.sync(nodeId, chatId); } };
    try { await holds.saved?.(); } catch { end({ outcome: "unchanged" }); return off("This phone couldn't store that a change is under way, so it wasn't sent."); }
    let got: T;
    try { got = await act(); } catch (e) { end({ outcome: "unsure" }); if (age === ageOf(nodeId)) await after(null); throw e; }
    end(outcome(got));
    if (age === ageOf(nodeId)) await after(got);
    return got;
  }

  return {
    app: { ...o.app, desktop: client, async forget(nodeId) { await o.app.forget(nodeId); out.delete(nodeId); drop(nodeId); clients.delete(nodeId); } },
    picker: o.picker ?? {}, trays, modes, queue,
    async put({ nodeId, chat, text, still }) {
      const got = await trays.carry(nodeId, chat.id, text, (files) => queue(nodeId, chat).put(text, files, still),
        (r) => (r.state === "queued" ? "sent" : r.state === "refused" ? "kept" : "unsure"));
      return "refused" in got ? { state: "refused", message: `Not queued. ${got.refused}` } : got;
    },
    lists: o.lists ?? (() => null),
    transcripts: createTranscriptSearch({ client, lists: o.lists ?? (() => null), seen: o.seen, nameOf: o.hitName, async level(nodeId) {
      const known = desks.get(nodeId);
      if (known) return known.rights.level;
      const got = await client(nodeId).connect();
      return got.ok ? got.value.rights.level : null;
    } }),
    rowOf: rowAt, deskOf: deskAt, barred: barredNow, read,
    async pick(nodeId, chat, more) {
      const not = (why: string): Picked => ({ state: "refused", message: `Nothing was sent. ${why}`, kept: null, ask: null });
      const key = at(nodeId, chat.id), age = ageOf(nodeId), profile = "profile" in more.pick;
      if (holds.blocked(nodeId, chat.id)?.state === "wait") return not(modes.blocked(nodeId, chat.id)!);
      if (picking.has(key)) return not("Another change of this chat is on its way.");
      /** `own`: a change of profile holds the chat itself while it is written. */
      const last = (own = profile): Picked | null => {
        if (age !== ageOf(nodeId)) return not("That desktop was removed from this phone or paired anew.");
        const why = barredNow(nodeId, chat) ?? (!own && holds.blocked(nodeId, chat.id)?.state === "wait" ? modes.blocked(nodeId, chat.id) : null);
        return why ? not(why) : more.still() ? null : { state: "moved" };
      };
      picking.add(key);
      try {
        await self();
        const off = last(false);
        if (off) return off;
        return await run();
      } finally { picking.delete(key); }
      async function run(): Promise<Picked> {
        const go = () => change(nodeId, chat, more, last), after = (got: Picked | null) => (got ? settle(nodeId, chat, more.pick, got) : doubt(nodeId, chat.id, null, null));
        if (!profile) { const got = await carry1(nodeId, chat.id, go); await after(got); return got; }
        return changing({ nodeId, chatId: chat.id }, go, (got) => (got.state === "unsure" ? { outcome: "unsure" } : got.state === "set" || got.state === "other" || (got.state === "refused" && got.ask) ? { outcome: "changed", modeSeen: got.state === "set" && !got.ask } : { outcome: "unchanged" }), not, after);
      }
    },
    unsettled: (nodeId, chatId) => holds.blocked(nodeId, chatId) ?? starts.blocked(nodeId, chatId),
    starts: told, startOf: (nodeId, chatId) => starts.blocked(nodeId, chatId),
    startSaid(nodeId, chatId) {
      const s = starts.blocked(nodeId, chatId), until = s?.state === "wait" ? s.until : null;
      if (!s) return null;
      if (starts.own(nodeId, chatId)) return s.state === "wait" && until === null ? "A flow or review is being started here. Messages wait until its answer is here."
        : `A flow or review was started here and no answer came. It isn't sent again. ${until === null ? "Look at the chat before you go on: a message now could do the work twice." : "It may still arrive, so messages wait a few minutes."}`;
      if (s.state === "look") return `${NO_NOTE} Nothing is sent again. Look at the chat's latest messages before you go on: if one was, a message now could do the work twice.`;
      return until === null ? NOT_READ : `${NO_NOTE} If one was sent just before the app closed, it may still arrive, so messages wait a few minutes. You can read the chat and stop a turn meanwhile. Then look, and let messages go.`;
    },
    startSeen(nodeId, chatId) { const ok = starts.agreed(nodeId, chatId, clock()); tell(); return ok; },
    async begin(nodeId, input) {
      const { chatId } = input, to = { nodeId, chatId }, age = ageOf(nodeId), no = (message: string): SendResult => ({ ok: false, problem: { kind: "invalid", message } });
      const gone = () => (age === ageOf(nodeId) ? null : "That desktop was removed from this phone or paired anew.");
      await starts.ready?.catch(() => {});
      const why = gone() ?? stopped(nodeId, chatId) ?? (leaving.has(at(nodeId, chatId)) || picking.has(at(nodeId, chatId)) ? "A message or a change is on its way there. Wait until it has arrived." : null);
      if (why) return no(why);
      starts.start(to);
      tell();
      const end = (outcome: "unsure" | "unchanged") => { if (!gone()) { starts.end({ ...to, outcome }); tell(); } };
      return carry1(nodeId, chatId, async () => {
        try { await starts.saved?.(); } catch { end("unchanged"); return no("This phone couldn't store that something is being started, so it wasn't sent."); }
        const since = gone() ?? modes.blocked(nodeId, chatId);
        if (since) { end("unchanged"); return no(since); }
        let got: SendResult;
        try { got = await o.app.desktop(nodeId).send({ ...input, still: () => !gone() && input.still?.() !== false }); } catch (e) { end("unsure"); throw e; }
        end(!got.ok && got.problem.kind === "uncertain" ? "unsure" : "unchanged");
        if (got.ok && got.value.state === "started" && !gone()) client(nodeId).turnOf(got.value.jobId, got.value.chatId);
        return got;
      });
    },
    moved, born,
    clear(nodeId) { out.delete(nodeId); drop(nodeId); clients.delete(nodeId); },
    blocked(nodeId, chatId) {
      if (chatId !== undefined) return stopped(nodeId, chatId);
      return holds.blocked(nodeId, "")?.state === "wait" ? modes.blocked(nodeId, "") : null; // one that is over is in a new chat already
    },
    holding(client) {
      const { nodeId } = client, no = (message: string) => ({ state: "refused", problem: { kind: "invalid", message } }) as const;
      return { ...client,
        move: (review, scope, sure) => changing({ nodeId, chatId: review.chat.id }, () => client.move(review, scope, sure), (got) => ({ outcome: outcomeOf(got) }), no, (got) => {
          if (got && !("now" in got)) return;
          const who = got?.state === "done" ? goesTo(review.to) : null;
          doubt(nodeId, review.chat.id, got?.now ?? null, who && { who, mode: review.mode.then.id });
        }),
        apply: (review, sure) => {
          const go = () => client.apply(review, sure);
          if (review.change.do !== "edit" && review.change.do !== "remove") return go(); // those reach new chats only
          return changing({ nodeId }, go, (got) => ({ outcome: outcomeOf(got) }), no, (got) => {
            if (got && outcomeOf(got) === "unchanged") return;
            for (const id of modes.opened(nodeId)) doubt(nodeId, id, null, null, "A profile was changed there, and this chat may be on it.");
          });
        } };
    },
    async starting(nodeId, chatId, act, folder = "chat") {
      const off = () => stopped(nodeId, chatId) ?? (holds.blocked(nodeId, "")?.state === "wait" ? modes.blocked(nodeId, "") : null);
      const held = off();
      if (held) return { held };
      if (folder === "own") return { did: await carry1(nodeId, chatId, act) };
      let is: Awaited<ReturnType<QueueGuard>>; // only its folder counts here: "old" is about prompts in the queue
      try { is = await o.queueTarget(nodeId, rowAt(nodeId, chatId).get() ?? ({ id: chatId } as Chat)); } catch { is = { state: "unknown" }; }
      if (is.state !== "exact" && is.state !== "old") return { held: `${is.why ? noPaths(is.why) : is.state === "worktree" ? "This chat works in a worktree of its own." : "It isn't known which folder this chat works in."} What it starts could run in another folder.` };
      const since = off(); // a change can have begun while that was read
      return since ? { held: since } : { did: await carry1(nodeId, chatId, act) };
    },
    carrying: (nodeId, chatIds, act) => chatIds.reduce((inner, id) => () => carry1(nodeId, id, inner), act)(),
    async others(nodeId, chat) {
      return (await list(nodeId, chat.project))?.filter((c) => c.id !== chat.id && c.project === chat.project && !c.archived && !elsewhere(c)) ?? null;
    },
    watching(nodeId, chatId, turnId) { if (turnId) client(nodeId).turnOf(turnId, chatId); },
  };
}
