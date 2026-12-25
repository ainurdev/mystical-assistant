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
import type { Chat, Desktop, DesktopClient, Mystical } from "../../../shared/node/index.ts";
import { controlRights, removedThere, type ControlProblem, type Profile } from "../../../shared/node/index.ts";
import type { QueuePut } from "../../../shared/sessions/index.ts";
import { createTrays, withFiles, type FilePicker, type Trays } from "./tray.ts";
import { createModes, type Modes } from "./mode.ts";
import { agentChange, loginOf, NO_AGENT, OTHER_AGENT, OTHER_LOGIN, whoRuns, type Who } from "./agent.ts";
import { pickSetting, type Identity, type Kept, type Picked, type PickInput } from "./options.ts";
import { createQueue, type Queue, type QueueGuard } from "./queue.ts";
import { createStore, type Store } from "./store.ts";
import { elsewhere } from "./words.ts";
import { createTranscriptSearch, type TranscriptSearch } from "./search.ts";

/** What shared/profiles' client has that changes who runs a chat. Named here by its shape: that folder is another's. */
export interface MovingClient {
  readonly nodeId: string;
  move(review: { chat: { id: string } }, scope: "whole" | "recent", sure: { confirmed: true }): Promise<{ state: "stale" | "refused" } | { state: "done" | "other" | "unsure"; now: Chat | null }>;
  apply(review: { chats: readonly { id: string }[] }, sure: { confirmed: true }): Promise<{ state: string }>;
}

export interface PhoneControls {
  app: Mystical;
  picker: FilePicker;
  trays: Trays;
  /** The composer's `extras.queue`. */
  put: QueuePut;
  transcripts: TranscriptSearch;
  /** A chat's queue; the same one for the same chat until its desktop is forgotten. */
  queue(nodeId: string, chat: Chat): Queue;
  /** The desktop's list row of a chat as last read: the only place that says which agent runs it, and the mode where its profile decides. */
  rowOf(nodeId: string, chatId: string): Store<Chat | null>;
  /** Reads that row again. Null when this phone can't. */
  read(nodeId: string, chat: Pick<Chat, "id" | "project">): Promise<Chat | null>;
  /** What each chat runs in, and whether that has to be looked at before more is sent. */
  modes: Modes;
  /** Changes how a chat runs: options.ts. What came of it is in `modes` when this returns. */
  pick(nodeId: string, chat: Chat, o: Omit<PickInput, "client" | "chat" | "reads" | "read" | "identity" | "bind">): Promise<Picked>;
  /**
   * A chat's agent, login or profile may have changed outside of `pick`, for sure or not. What was
   * known of it here goes at once, and nothing is sent or queued there until the agent and the mode
   * were read anew and the person said how to go on. Fits AgentPage's `onMoved` as it is; `modeSeen`
   * doesn't spare the question. Drafts and files stay, and so does Stop.
   */
  moved(at: { nodeId: string; chatId: string; chat?: Chat | null; modeSeen?: boolean }): void;
  /**
   * The same client, which holds the chats it is about to change from before its write until after
   * the answer, and then calls `moved` for them itself. It goes on when its page was closed.
   * "stale" and "refused" sent nothing, so those only let go. Make it once per client, not in a render.
   */
  holding<T extends MovingClient>(client: T): T;
  /** The chats a queued prompt can move to: the others of its project there. Null when they can't be read. */
  others(nodeId: string, chat: Chat): Promise<Chat[] | null>;
  /** Tells which chat a turn is in, so files find their way into it. */
  watching(nodeId: string, chatId: string, turnId: string | null): void;
}

export function createPhoneControls(o: {
  app: Mystical;
  picker?: FilePicker;
  /** Asked right before anything that can make a queued prompt run. The app has to say: nothing here can tell a chat's folder for sure. */
  queueTarget: QueueGuard;
}): PhoneControls {
  const trays = createTrays(), modes = createModes((nodeId) => client(nodeId).controls, async (nodeId, chatId) => { const is = await identity(nodeId, chatId); return is.who ?? (is.absent ? undefined : null); });
  const clients = new Map<string, { of: DesktopClient; client: ReturnType<typeof withFiles> }>();
  const desks = new Map<string, Desktop>(), rows = new Map<string, Store<Chat | null> & { set(v: Chat | null): void }>(), queues = new Map<string, Queue>();
  /** Lists asked for before a chat's last move say nothing about it any more. */
  const movedAt = new Map<string, number>();
  let asked = 0;
  const at = (nodeId: string, chatId: string) => `${nodeId}/${chatId}`;
  const name = (nodeId: string) => desks.get(nodeId)?.info.name ?? "The desktop";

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
    if (desk && !controlRights(desk.rights.level).profile) return none(null);
    const { controls } = client(nodeId), [rows, list] = await Promise.all([controls.history({ archived: true }), controls.profiles()]);
    if (!rows.ok) return none(rows.problem);
    if (!list.ok) return none(list.problem);
    const row = rows.value.find((c) => c.id === chatId);
    return { who: whoRuns(row, list.value.profiles), profiles: list.value.profiles, problem: null, ...(row ? {} : { absent: true }) };
  }
  /** Why this profile can't be put on this chat from here, or null. */
  async function barred(nodeId: string, chatId: string, to: Pick<Profile, "id"> | null): Promise<ControlProblem & { kind: "invalid" } | null> {
    const { who, profiles } = await identity(nodeId, chatId), now = to && profiles.find((p) => p.id === to.id);
    const change = now === undefined ? "unknown" : agentChange(who, now);
    return change === "same" ? null : { kind: "invalid", message: change === "other" ? OTHER_AGENT : change === "login" ? OTHER_LOGIN : NO_AGENT };
  }
  const read: PhoneControls["read"] = async (nodeId, chat) => (await list(nodeId, chat.project))?.find((c) => c.id === chat.id) ?? null;
  function drop(nodeId: string): void {
    trays.forget(nodeId);
    modes.forget(nodeId);
    desks.delete(nodeId);
    for (const [key, r] of rows) if (key.startsWith(`${nodeId}/`)) r.set(null);
    for (const key of [...movedAt.keys()]) if (key.startsWith(`${nodeId}/`)) movedAt.delete(key);
    for (const key of [...queues.keys()]) if (key.startsWith(`${nodeId}/`)) queues.delete(key);
  }
  function client(nodeId: string) {
    const of = o.app.desktop(nodeId), had = clients.get(nodeId);
    if (had?.of === of) return had.client;
    const off = (chatId: string | undefined) => {
      const message = chatId === undefined ? null : modes.blocked(nodeId, chatId);
      return message ? { ok: false as const, problem: { kind: "invalid" as const, message } } : null;
    };
    const base = withFiles(of, trays);
    const keep = (c: Chat) => { rowAt(nodeId, c.id).set(c); };
    const made: typeof base = {
      ...base,
      controls: { ...base.controls, async chooseProfile(chat, profile, opts) {
        const why = await barred(nodeId, chat.id, profile);
        return why ? { ok: false, problem: why } : off(chat.id) ?? base.controls.chooseProfile(chat, profile, opts);
      } },
      async connect() {
        const got = await base.connect();
        if (got.ok) desks.set(nodeId, got.value);
        else if (removedThere(got.problem)) drop(nodeId);
        return got;
      },
      async send(input) {
        const held = off(input.chatId);
        if (held) return held;
        const wrong = input.profile ? await barred(nodeId, input.chatId, input.profile) : null;
        if (wrong) return { ok: false, problem: wrong };
        const since = input.profile ? off(input.chatId) : null; // a move can have begun while that was read
        if (since) return since;
        const got = await base.send(input);
        // The profile that came along may be on the chat, without the mode it was shown with.
        if (got.refetchChat) await modes.raise(nodeId, input.chatId, "Your message named a profile, and this chat may be on it now.", undefined, { seen: null });
        return got;
      },
      async steer(jobId, text, files) {
        return off(base.chatOf(jobId)) ?? base.steer(jobId, text, files);
      },
      async chats(project) {
        const mine = ++asked, got = await base.chats(project);
        if (got.ok) for (const c of got.value.sessions) { const last = movedAt.get(at(nodeId, c.id)); if (last === undefined || (mine > last && !got.value.stale)) keep(c); }
        return got;
      },
      async createChat(req) { const got = await base.createChat(req); if (got.ok) keep(got.value); return got; },
    };
    clients.set(nodeId, { of, client: made });
    return made;
  }
  const queue = (nodeId: string, chat: Chat): Queue => {
    const key = at(nodeId, chat.id);
    let q = queues.get(key);
    if (!q) {
      const row = rowAt(nodeId, chat.id).get(); // a page's chat leaves `mirror` out
      queues.set(key, q = createQueue({ controls: client(nodeId).controls, desktop: () => name(nodeId), row: (c) => read(nodeId, c), blocked: (to) => modes.blocked(nodeId, (to ?? chat).id), target: (to) => o.queueTarget(nodeId, to ?? rowAt(nodeId, chat.id).get() ?? chat),
        chat: { id: chat.id, project: chat.project, origin: chat.origin ?? row?.origin, mirror: chat.mirror ?? row?.mirror, node: chat.node || row?.node || null } }));
    }
    return q;
  };

  async function change(nodeId: string, chat: Chat, more: Parameters<PhoneControls["pick"]>[2]): Promise<Picked> {
    const c = client(nodeId), reads = !!desks.get(nodeId)?.rights.readChats;
    const now = async (): Promise<Kept | null> => {
      const [got, row, is] = await Promise.all([c.controls.settings(chat.id), reads ? read(nodeId, chat) : null, "profile" in more.pick ? identity(nodeId, chat.id) : null]);
      // Without its row, which profile it is on isn't known here. Only a phone that sees rows can change it.
      return got.ok && (row || !reads) ? { model: got.value.model, mode: got.value.permissionMode, effort: got.value.effort, profile: is?.who ? is.who.profile : row ? row.profile_id ?? null : more.was.profile, ...(is ? { who: is.who } : {}) } : null;
    };
    const got = await pickSetting({ ...more, client: c, chat, reads, read: now, identity: () => identity(nodeId, chat.id), bind: o.app.desktop(nodeId).controls.chooseProfile });
    if (got.state === "moved" || got.state === "review" || got.state === "login") return got;
    if (got.ask) await modes.raise(nodeId, chat.id, got.ask, got.kept, "profile" in more.pick ? { seen: got.kept?.who ?? null } : undefined);
    else if (got.kept) modes.learn(nodeId, chat, got.kept, got.state === "set" && ("profile" in more.pick || "permissionMode" in more.pick));
    return got;
  }
  const moved: PhoneControls["moved"] = ({ nodeId, chatId, chat, modeSeen }) => {
    const row = rowAt(nodeId, chatId), project = chat?.project ?? row.get()?.project, account = loginOf(chat?.agent, chat?.account);
    movedAt.set(at(nodeId, chatId), ++asked);
    row.set(null);
    const seen: Who | null = modeSeen && chat?.agent && account !== null ? { agent: chat.agent, account, profile: chat.profile_id ?? null } : null;
    void modes.raise(nodeId, chatId, `This chat may run on another agent or login now.${modeSeen ? "" : " If no answer came back, the change can still arrive."}`, undefined, { seen });
    if (project !== undefined) void read(nodeId, { id: chatId, project });
  };
  /** Runs a write with these chats held. `after` runs before they are let go; without an answer nothing is known of them. */
  async function held<T>(nodeId: string, ids: readonly string[], act: () => Promise<T>, after: (got: T | null) => void): Promise<T> {
    const free = ids.map((id) => modes.hold(nodeId, id));
    let got: T | null = null;
    try { return got = await act(); } finally { after(got); free.forEach((f) => f()); }
  }
  const unsent = (state: string) => state === "stale" || state === "refused";

  return {
    app: { ...o.app, desktop: client, async forget(nodeId) { await o.app.forget(nodeId); drop(nodeId); clients.delete(nodeId); } },
    picker: o.picker ?? {}, trays, modes, queue,
    async put({ nodeId, chat, text }) {
      const got = await trays.carry(nodeId, chat.id, text, (files) => queue(nodeId, chat).put(text, files),
        (r) => (r.state === "queued" ? "sent" : r.state === "refused" ? "kept" : "unsure"));
      return "refused" in got ? { state: "refused", message: `Not queued. ${got.refused}` } : got;
    },
    transcripts: createTranscriptSearch({ client, async level(nodeId) {
      const known = desks.get(nodeId);
      if (known) return known.rights.level;
      const got = await client(nodeId).connect();
      return got.ok ? got.value.rights.level : null;
    } }),
    rowOf: rowAt, read,
    async pick(nodeId, chat, more) {
      if (modes.of(nodeId, chat.id).get().moving) return { state: "refused", message: `Nothing was sent. ${modes.blocked(nodeId, chat.id)}`, kept: null, ask: null };
      const free = "profile" in more.pick ? modes.hold(nodeId, chat.id) : null;
      try { return await change(nodeId, chat, more); } finally { free?.(); }
    },
    moved,
    holding(client) {
      const { nodeId } = client;
      return { ...client,
        move: (review, scope, sure) => held(nodeId, [review.chat.id], () => client.move(review, scope, sure), (got) => {
          if (!got || "now" in got) moved({ nodeId, chatId: review.chat.id, chat: got?.now ?? null, modeSeen: got?.state === "done" });
        }),
        apply: (review, sure) => held(nodeId, review.chats.map((c) => c.id), () => client.apply(review, sure), (got) => {
          if (!got || !unsent(got.state)) for (const c of review.chats) moved({ nodeId, chatId: c.id });
        }) } as typeof client;
    },
    async others(nodeId, chat) {
      return (await list(nodeId, chat.project))?.filter((c) => c.id !== chat.id && c.project === chat.project && !c.archived && !elsewhere(c)) ?? null;
    },
    watching(nodeId, chatId, turnId) { if (turnId) client(nodeId).turnOf(turnId, chatId); },
  };
}
