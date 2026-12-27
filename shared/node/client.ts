/**
 * The one interface a screen uses to talk to a desktop: real native module or mock.
 *
 * Nothing here throws for something the desktop or the network did; every call answers
 * {ok: true, value} or {ok: false, problem}. The problem that matters is "uncertain": a
 * write went out and nobody knows whether it was done. That is never an error to retry,
 * so nothing in this file sends a write twice, and `retryable` is true for reads only.
 * What to do instead is recover.ts.
 *
 * A 5xx to a write is uncertain too. The node port answers 502 when its own dashboard
 * went quiet after it had passed the request on (bridge/node_peer.py _forward).
 */
import { refuseFiles, toDataUrl, type Attachment } from "./attach.ts";
import { ASKS_NOTHING, createControls, profileNeedsWord, type ControlProblem, type Profile, type SessionControls } from "./controls.ts";
import { flowFields, flowStopped, isOpenFlow, refuseFlow, type FlowStart, type OpenFlow } from "./flow.ts";
import { areCards, helperCard, PAST_ALL } from "./helpers.ts";
import { linkCode, type DialAddress, type NodeLink, type NodePairing, type PairedNode, type Method } from "./link.ts";
import { MAX_WAIT_S, readProposed, type Feature, type ProposedInfo, type ProposedKeyLookup, type ProposedRunMark } from "./proposed.ts";
import { sameCard } from "./recover.ts";
import { rights, type Rights } from "./rights.ts";
import { heldRefusal, isHeldAnswer, readDestination, readOnlyIf, type Condition, type Destination, type HeldAnswer, type SendTarget, type UnsentWhy } from "./target.ts";
import type { Answered, AllowScope, BetweenCards, Card, Chat, ChatPage, Chats, ErrorBody, NodeInfo, Projects, QuestionAnswer, RefusalWhy, Run, RunAnswer, Running } from "./wire.ts";

export type Problem =
  /** Nothing was done: the desktop wasn't reached. For a read also: no whole answer came. */
  | { kind: "unreachable"; message: string }
  /** The write may have been done. Read again; never send it again without a person. `keyed`: a prompt that went with its key (C4). */
  | { kind: "uncertain"; message: string; keyed?: boolean }
  /** Another machine answers at the saved address. There is no "continue anyway". */
  | { kind: "wrong_machine"; message: string }
  /** The saved address needs a person to look at it. */
  | { kind: "address"; message: string }
  /** The desktop knows us, or knew us, and won't let us in. `desktopNow` only with proposed C1. */
  | { kind: "refused"; why: RefusalWhy; message: string; desktopNow?: number }
  /** This phone holds no pairing for that desktop. */
  | { kind: "not_paired"; message: string }
  /** Let in, but this device may not do that. */
  | { kind: "access"; message: string }
  /** Gone, never there, or not ours to see: the desktop doesn't say which. */
  | { kind: "not_found"; message: string }
  /** 409. Busy, not running, or no such card now. It says nothing about who or what came first. Also a flow that wouldn't start as asked: then nothing was sent. */
  | { kind: "conflict"; message: string }
  /** The request itself is wrong, too large, or was stopped here before it was sent. */
  | { kind: "invalid"; message: string }
  /** The desktop failed on a read. */
  | { kind: "desktop"; message: string };

export type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem };

/** The only answer on which the app may erase a desktop's cache and secret by itself. */
export const removedThere = (p: ControlProblem): boolean => p.kind === "refused" && p.why === "unpaired";
/** Whether "Try again" may simply repeat the call. */
export const retryable = (p: ControlProblem): boolean => p.kind === "unreachable" || p.kind === "desktop";

export interface Desktop {
  info: NodeInfo;
  rights: Rights;
  /** False: an older desktop, with one network setting for all its devices and no Cloudflare. */
  perDeviceNetwork: boolean;
  /** Proposed ones the desktop itself listed. Empty on every desktop there is today. */
  features: ReadonlySet<Feature>;
  version: string | null;
  /** C4: how long the desktop remembers a prompt's key, in seconds. Null without C4. */
  keepsKeysS: number | null;
  /** The desktop has dropped the protocol this app speaks. */
  appTooOld: boolean;
}

/** A card and where it was seen. Keep this with the button, and answer exactly this. */
export interface CardRef { chatId: string; jobId: string; card: Card }

export interface SendInput {
  chatId: string;
  project: string;
  prompt: string;
  /** Data URLs. */
  images?: string[];
  /** Files as the picker gave them, sent after `images`. Together at most FILE_MAX_COUNT. */
  files?: Attachment[];
  /**
   * Put the chat on this profile first, at `run` too. Leave it out to keep the chat's own.
   * `mode` as the person read it: it goes along, so that is what the chat runs in even when the
   * profile was changed since. A profile that names no mode wants `permissionMode` or `confirmed`.
   *
   * The desktop moves the chat before it looks at the prompt, and saves the mode only once the
   * turn has started. So a send that is then refused or held leaves the chat on the profile in
   * whatever mode that gives: see `refetchChat` in SendResult.
   */
  profile?: Pick<Profile, "id" | "mode">;
  /** With `profile`: the mode picked for the chat, over the profile's own. Without one, use controls.choose. */
  permissionMode?: string;
  /**
   * This prompt starts a flow. Needs admin: the desktop is read twice before the one write, and
   * any problem of those reads comes back with nothing sent. Not with `profile` or `permissionMode`,
   * which would stay on the chat when the flow is refused: use controls.chooseProfile before, and
   * `flow.run` for this prompt's own mode. "started" says that the turn began. See flow.ts for what
   * it can't say. After "uncertain" nothing goes out again: checkSend, and the desktop's `GET flow`.
   */
  flow?: FlowStart;
  /** The person said yes to commands running without a card, for the mode, the profile or the flow's run here. */
  confirmed?: boolean;
  /** Whether the tap still counts: LinkRequest.still. */
  still?(): boolean;
  /** After "held": the person said it belongs here. */
  force?: boolean;
  /**
   * From `sendTarget`, as it came: the message runs there or nowhere. It never goes as a plain `run` then, whatever the answer.
   * Not with `flow` or `profile`, and `key` stays here: that route takes none of them. `permissionMode` only with `onlyIf`:
   * alone it would run this turn over a tighter mode that was set there meanwhile.
   */
  target?: SendTarget;
  /**
   * With `target`: it runs only if the chat still is what its person reviewed. The first `sendTarget(…, { onlyIf: true })`'s word,
   * from before what they read was read, with the design's pages for feedback. Needs `permissionMode`, the mode they saw, which has to
   * be the chat's own and is saved nowhere. No files go along: that desktop takes none with it.
   */
  onlyIf?: Condition;
  /**
   * The draft's own id, made once when its text was written and kept while the text is
   * unchanged ([A-Za-z0-9_-], 8 to 64). It goes to a desktop that offers C4, else nowhere.
   */
  key: string;
}
export type Sent =
  /** `unconfirmed`, only with `target`: the desktop took it and doesn't say yet that the turn began. It may still refuse. */
  | { state: "started"; jobId: string; chatId: string; unconfirmed?: true }
  /** Nothing started. Ask, then send with `force` or in a new chat. */
  | { state: "held"; reason: string; suggestedTitle: string };

/**
 * `refetchChat`: the profile this send named is, or may be, on the chat now, whatever became of
 * the prompt. Forget the mode that was shown and any yes to it, read controls.settings(chatId)
 * (or `chats`, for the profile), and show that before the next prompt. Nothing is put back.
 */
export type SendResult = Result<Sent> & { refetchChat?: true; /** With `target`: why nothing was started. */ why?: UnsentWhy };

export interface DesktopClient {
  readonly nodeId: string;
  /** Who we are there. Also the reachability check. Call it on every return to the app. */
  connect(): Promise<Result<Desktop>>;
  projects(): Promise<Result<Projects>>;
  /** Needs work. */
  chats(project?: string): Promise<Result<Chats>>;
  /** Needs work. `tail`: the last n turns. `before`: older ones, from a page's oldest_seq. */
  chat(chatId: string, at?: { cursor?: number; tail?: number; before?: number }): Promise<Result<ChatPage>>;
  /** One chat's row, as the list has it, and nothing said in it. Needs admin. */
  brief(chatId: string): Promise<Result<Chat>>;
  /** What a Butler did, from card `from` on (inclusive). Needs admin, or a chat this phone made. Read by shared/butlerActivity between.ts, which looks first whose chat it is. */
  betweenCards(chatId: string, from: number): Promise<Result<BetweenCards>>;
  /** Needs admin. */
  running(): Promise<Result<Running>>;
  createChat(req: { project: string; title?: string }): Promise<Result<Chat>>;
  /** Where a plain message to this chat would run now. Asks only. `why` "outdated": that desktop can't say, "unsupported": the machine behind it can't. */
  /** `onlyIf`: with the word for what a person is about to review. `why` "unchecked": that desktop has none, so a reviewed message can't go. */
  sendTarget(chatId: string, how?: { onlyIf?: boolean }): Promise<Result<Destination> & { why?: UnsentWhy }>;
  /** Starts or continues. The desktop may ask a model first whether the prompt fits: seconds, not milliseconds. */
  send(input: SendInput): Promise<SendResult>;
  /** `waitS` is used only when the desktop offers C6. */
  run(jobId: string, cursor?: number, opts?: { waitS?: number; list?: string }): Promise<Result<Run & ProposedRunMark>>;
  /**
   * One tap, one call. `say` goes with a deny, `scope` with an allow the card offers it for.
   * An Allow on a card that starts helpers never leaves: helperCard() says why. Before an Allow or an
   * answer to one of Mystical's own cards ("gw-…") the turn is read, and nothing is sent unless the
   * card is still there with the same words. So pass the card as `run` gave it. `still`, here and
   * with a question: asked after that read, at the moment of the write. False: nothing is sent.
   */
  answerPermission(ref: CardRef, choice: "allow" | "deny", more?: { say?: string; scope?: AllowScope; files?: Attachment[]; still?(): boolean }): Promise<Result<Answered>>;
  /**
   * One answer for each question, in order. Files, here and with a deny: `noted` false means
   * nobody knows that the agent got them, so send them again with a message. Not with an
   * allow: the desktop says "noted" there and drops them.
   */
  answerQuestion(ref: CardRef, answers: QuestionAnswer[], files?: Attachment[], still?: () => boolean): Promise<Result<Answered>>;
  /** Needs admin. The question its newest turn ended on, in plain words, waits no more. Nothing runs. */
  dropAsked(chatId: string): Promise<Result<{ ok: boolean }>>;
  /**
   * Words for a turn that runs. A desktop says 409 for "it has ended", and most say the same when the agent, or the machine it runs on,
   * may have them all the same. So a 409 is passed on only when `chatId`'s own record of that very turn says that Claude ran it on that
   * desktop, which knows then. Anything else is "uncertain".
   */
  steer(jobId: string, text: string, files?: Attachment[], chatId?: string): Promise<Result<Run>>;
  /** ok means "asked to stop". It has stopped when a read says `exited`. */
  stop(jobId: string): Promise<Result<Run>>;
  /** Proposed C4. "invalid" on a desktop without it. */
  findKey(key: string): Promise<Result<ProposedKeyLookup>>;
  /** The queue, search, models and settings, files: controls.ts. */
  readonly controls: SessionControls;
}

const bad = (message: string): { ok: false; problem: Problem } => ({ ok: false, problem: { kind: "invalid", message } });
// The node port refuses "%", "#", ";" and dots segments in a path at every level, so an id is checked, not escaped.
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function problemOf(e: unknown, write: boolean): Problem {
  const message = String((e as { message?: unknown } | null)?.message ?? e);
  switch (linkCode(e)) {
    case "not_sent": return { kind: "unreachable", message };
    case "wrong_machine": return { kind: "wrong_machine", message };
    case "not_paired": return { kind: "not_paired", message };
    case "address": return { kind: "address", message };
    // "no_reply", and every failure native didn't name: it may have been sent.
    default: return { kind: write ? "uncertain" : "unreachable", message };
  }
}

function refusal(status: number, body: unknown, write: boolean): Problem {
  const b = (isObject(body) ? body : {}) as ErrorBody & { now?: number };
  const message = b.error || `HTTP ${status}`;
  if (status === 401) {
    const why = (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature";
    return { kind: "refused", why, message, ...(typeof b.now === "number" ? { desktopNow: b.now } : {}) };
  }
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

/** A Result that also keeps a refusal as it came, for the routes that explain themselves. */
type Answer<T> = { ok: true; value: T } | { ok: false; problem: Problem; status?: number; body?: unknown };
const result = <T>(a: Answer<T>): Result<T> => (a.ok ? a : { ok: false, problem: a.problem });

export function createDesktopClient(link: NodeLink, nodeId: string): DesktopClient {
  let features: ReadonlySet<Feature> = new Set(); // what the last connect() said; a client never connected uses none

  /** `check`: the fields the caller will read. A 200 without them isn't an answer. */
  async function call<T>(method: Method, path: string, check: (b: Record<string, unknown>) => boolean, body?: unknown, still?: () => boolean): Promise<Answer<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }), ...(still ? { still } : {}) });
    } catch (e) {
      return { ok: false, problem: problemOf(e, write) };
    }
    if (got.status !== 200) return { ok: false, problem: refusal(got.status, got.body, write), status: got.status, body: got.body };
    if (!isObject(got.body) || !check(got.body)) {
      return { ok: false, problem: { kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" } };
    }
    return { ok: true, value: got.body as T };
  }
  const api = async <T>(m: Method, sub: string, check: (b: Record<string, unknown>) => boolean, body?: unknown, still?: () => boolean) => result(await call<T>(m, `/node/api/${sub}`, check, body, still));
  const bytes = link.bytes?.bind(link);
  const LATE = "this phone's access there changed first";
  /**
   * Why a yes or an answer to one of Mystical's own cards can't go, or null. The desktop goes by the id
   * alone: it takes a question's answer as a yes to start helpers. So the live card decides, not what a
   * screen made of it. An agent's own cards have other ids, and none of them starts these helpers.
   */
  async function notAsShown(jobId: string, card: Card): Promise<{ ok: false; problem: Problem } | null> {
    if (!/gw-/.test(card.request_id)) return null;
    const run = await api<Run>("GET", `run/${jobId}${query({ cursor: PAST_ALL })}`, isRun);
    if (!run.ok) return run;
    const now = run.value.pending.filter((c) => c.request_id === card.request_id), at = { chatId: "", jobId };
    const helpers = now.map(helperCard).find((h) => h);
    if (helpers) return bad(helpers.message);
    return !run.value.exited && now.length === 1 && sameCard({ ...at, card: now[0]! }, { ...at, card }) ? null : bad("this card changed or went away: look again");
  }
  const controls = createControls({
    nodeId,
    ask: (m, sub, check, body, still) => call(m, `/node/api/${sub}`, check, body, still), has: (f) => features.has(f),
    ...(bytes ? { async bytes(sub, maxBytes) {
      try {
        const got = await bytes({ nodeId, path: `/node/api/${sub}`, maxBytes });
        return got.status === 200 ? { ok: true, value: got } : { ok: false, problem: refusal(got.status, "body" in got ? got.body : null, false) };
      } catch (e) {
        return { ok: false, problem: problemOf(e, false) };
      }
    } } : {}),
  });
  const readChat = (chatId: string, at: { cursor?: number; tail?: number; before?: number } = {}): Promise<Result<ChatPage>> =>
    api("GET", `sessions/${chatId}${query({ cursor: at.cursor, tail: at.tail, before: at.before })}`,
      (b) => isObject(b.session) && Array.isArray(b.turns) && Array.isArray(b.events) && typeof b.next_cursor === "number");
  const isRun = (b: Record<string, unknown>) => typeof b.status === "string" && areCards(b.pending) && Array.isArray(b.events) && typeof b.next_cursor === "number";
  const query = (q: Record<string, string | number | undefined>) => {
    const parts = Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
    return parts.length ? `?${parts.join("&")}` : "";
  };

  return {
    nodeId,
    controls,
    async connect() {
      const got = await call<NodeInfo & Partial<ProposedInfo>>("GET", "/node/info",
        (b) => typeof b.id === "string" && ["run", "work", "admin"].includes(b.level as string));
      if (!got.ok) return result(got);
      const info = got.value;
      if (info.id !== nodeId) return { ok: false, problem: { kind: "wrong_machine", message: "another desktop answered" } };
      const p = readProposed(info);
      features = p.features;
      return { ok: true, value: { info, rights: rights(info), perDeviceNetwork: info.network !== undefined, features, version: p.version, keepsKeysS: p.keepsKeysS, appTooOld: p.tooNew } };
    },
    projects: () => api("GET", "projects", (b) => Array.isArray(b.projects)),
    chats: (project) => api("GET", `sessions${query({ project })}`, (b) => Array.isArray(b.sessions)),
    async chat(chatId, at) {
      return isId(chatId) ? readChat(chatId, at) : bad("not a chat id");
    },
    async brief(chatId) {
      if (!isId(chatId)) return bad("not a chat id");
      const got = await api<{ session: Chat }>("GET", `session/brief?session=${chatId}`, (b) => isObject(b.session) && b.session.id === chatId);
      return got.ok ? { ok: true, value: got.value.session } : got;
    },
    // A desktop from before the cards answers with its board here: that has no `cards`.
    async betweenCards(chatId, from) {
      return isId(chatId) && Number.isSafeInteger(from) && from >= 0 ? api("GET", `butler${query({ session: chatId, cards: from })}`, (b) => Array.isArray(b.cards) && typeof b.now === "number" && Number.isFinite(b.now)) : bad("not a chat id");
    },
    running: () => api("GET", "running", (b) => Array.isArray(b.jobs) && isObject(b.status)),
    async createChat({ project, title }) {
      const got = await api<{ session: Chat }>("POST", "sessions", (b) => isObject(b.session), { project, ...(title ? { title } : {}) });
      return got.ok ? { ok: true, value: got.value.session } : got;
    },
    async sendTarget(chatId, how) {
      if (!isId(chatId)) return bad("not a chat id");
      if (how?.onlyIf) {
        const none = (why: UnsentWhy, message: string) => ({ ok: false, why, problem: { kind: "conflict", message } }) as const, unchecked = none("unchecked", "that desktop doesn't check what was reviewed");
        if (!features.has("run_target") || !features.has("send_only_if")) return unchecked;
        const got = await call<Record<string, unknown>>("GET", `/node/api/send-target${query({ session_id: chatId, only_if: 1 })}`, (b) => readDestination(b) !== null);
        if (!got.ok) return { ok: false, ...heldRefusal(got, true) };
        const to = readDestination(got.value)!, onlyIf = readOnlyIf(got.value.only_if);
        if (!to.where.machine.here) return none("elsewhere", "this chat runs on another machine");
        if (!onlyIf) return unchecked;
        return to.busy ? none("busy", "this chat is in a turn") : { ok: true, value: { ...to, onlyIf } };
      }
      const got = await call<Record<string, unknown>>("GET", `/node/api/send-target${query({ session_id: chatId })}`, (b) => readDestination(b) !== null);
      return got.ok ? { ok: true, value: readDestination(got.value)! } : { ok: false, ...heldRefusal(got, features.has("run_target")) };
    },
    async send(input) {
      if (!isId(input.chatId)) return bad("not a chat id");
      const images = [...(input.images ?? []), ...(input.files ?? []).map(toDataUrl)];
      if (!input.prompt.trim() && !images.length) return bad("empty prompt");
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.key)) return bad("a draft needs a key of 8 to 64 letters, digits, - or _");
      const mode = input.permissionMode ?? (input.profile?.mode || undefined);
      const flow = input.flow;
      const off = flow ? (input.profile || mode !== undefined ? "a flow goes without a profile or permissionMode: its own mode goes in flow.run" : refuseFlow(flow, input.prompt, input.confirmed))
        : input.profile ? (isId(input.profile.id) ? profileNeedsWord({ mode: mode ?? "" }, input.confirmed) : "not a profile")
        : mode !== undefined && !input.target ? "a mode goes along with a profile only: pick it with choose" : null;
      if (off) return bad(off);
      const { target, onlyIf } = input;
      if (onlyIf && !target) return bad("what a message depends on goes with its target only");
      if (target) {
        if (flow || input.profile || !mode !== !onlyIf) return bad("a message held to one place goes without a flow or a profile, and with a mode only when it depends on it");
        if (onlyIf && images.length) return bad("no files go with a reviewed message");
        if (mode && ASKS_NOTHING.has(mode) && input.confirmed !== true) return bad("commands run without asking in this mode: the person has to say yes to that");
        const held = { session_id: input.chatId, target, prompt: input.prompt, pick_once: true, ...(onlyIf ? { permission_mode: mode, only_if: onlyIf } : {}), ...(input.force ? { force: true } : {}) }, big = refuseFiles(images, held);
        if (big) return bad(big);
        const got = await call<HeldAnswer>("POST", "/node/api/send", isHeldAnswer(input.chatId), { ...held, ...(images.length ? { images } : {}) }, input.still);
        if (!got.ok) {
          const no = heldRefusal(got, features.has("run_target"));
          // An older one by now: it takes no such field, or not this one.
          return { ok: false, ...no, ...(onlyIf && (no.why === "not_plain" || no.why === "unsupported" || no.why === "outdated") ? { why: "unchecked" as const } : {}) };
        }
        return { ok: true, value: "suggest_new" in got.value ? { state: "held", reason: got.value.reason, suggestedTitle: got.value.suggested_title }
          : { state: "started", jobId: got.value.job_id, chatId: got.value.session_id, ...(got.value.started ? {} : { unconfirmed: true as const }) } };
      }
      const keyed = features.has("run_key");
      const body = { session_id: input.chatId, project: input.project, prompt: input.prompt,
        // Without pick_once the desktop takes a prompt that names no model, mode or effort for a person who wants none:
        // it clears those set by hand, and the next prompt runs in the profile's mode (server.py _run, save_pick).
        ...(input.profile ? { profile_id: input.profile.id, ...(mode ? { permission_mode: mode } : {}) } : flow ? flowFields(flow) : { pick_once: true }),
        ...(input.force ? { force: true } : {}), ...(keyed ? { key: input.key } : {}) };
      const why = refuseFiles(images, body);
      if (why) return bad(why);
      if (flow) {
        const [page, open] = await Promise.all([readChat(input.chatId, { tail: 1 }), api<OpenFlow>("GET", `flow?session=${input.chatId}`, isOpenFlow)]);
        if (!page.ok) return page;
        if (!open.ok) return open;
        const stop = flowStopped(flow, page.value.session.node, open.value);
        if (stop) return { ok: false, problem: { kind: "conflict", message: stop } };
      }
      const got = await api<RunAnswer>("POST", "run", (b) => b.suggest_new === true || (typeof b.job_id === "string" && typeof b.session_id === "string"),
        { ...body, ...(images.length ? { images } : {}) }, input.still);
      // These never got as far as the profile: nothing was sent, or the desktop turned this phone away first.
      const untouched = !got.ok && ["unreachable", "wrong_machine", "address", "not_paired", "refused", "access"].includes(got.problem.kind);
      const refetch = input.profile && !untouched ? { refetchChat: true as const } : {};
      if (!got.ok) return { ok: false, problem: got.problem.kind === "uncertain" ? { ...got.problem, keyed } : got.problem, ...refetch };
      const v = got.value;
      return { ok: true, ...refetch, value: "suggest_new" in v
        ? { state: "held", reason: v.reason, suggestedTitle: v.suggested_title }
        : { state: "started", jobId: v.job_id, chatId: v.session_id } };
    },
    async run(jobId, cursor = 0, opts = {}) {
      if (!isId(jobId)) return bad("not a turn id");
      const wait = features.has("run_wait") && opts.waitS ? { wait: Math.min(opts.waitS, MAX_WAIT_S), list: opts.list } : {};
      return api("GET", `run/${jobId}${query({ cursor, ...wait })}`, isRun);
    },
    async answerPermission({ jobId, card }, choice, more = {}) {
      if (!isId(jobId)) return bad("not a turn id");
      // The desktop reads anything but "deny" as an allow, whatever the card. So the exact word, and only here.
      if (card.kind !== "permission") return bad("this card isn't one to allow or deny");
      if (choice !== "allow" && choice !== "deny") return bad("allow or deny");
      if (more.scope && (choice !== "allow" || !card.scopes?.includes(more.scope))) return bad("this card doesn't offer that");
      const helpers = choice === "allow" ? helperCard(card) : null;
      if (helpers) return bad(helpers.message);
      const images = (more.files ?? []).map(toDataUrl);
      const why = images.length && choice === "allow" ? "files go with a deny or a question's answer, not with an allow" : refuseFiles(images, { say: more.say });
      if (why) return bad(why);
      const stop = choice === "allow" ? await notAsShown(jobId, card) : null;
      if (stop) return stop;
      if (more.still?.() === false) return bad(LATE);
      return api("POST", `run/${jobId}/respond`, isRun, {
        request_id: card.request_id, behavior: choice, ...(images.length ? { images } : {}),
        ...(choice === "deny" && more.say?.trim() ? { message: more.say.trim() } : {}),
        ...(more.scope ? { answers: [{ header: "scope", labels: [more.scope] }] } : {}),
      });
    },
    async answerQuestion({ jobId, card }, answers, files = [], still) {
      if (!isId(jobId)) return bad("not a turn id");
      if (card.kind !== "question" || answers.length !== (card.questions?.length ?? 0)) return bad("one answer for each question");
      // The desktop matches answers to questions by header, and one without a header by its own words (runner._format_answers).
      // An agent's ask_user needn't give any: several such answers sent without one reach the agent as "did not select an option".
      if (answers.length > 1) answers = answers.map((a, i) => (a.header ? a : { ...a, header: card.questions![i]!.header || card.questions![i]!.question }));
      const images = files.map(toDataUrl);
      const why = refuseFiles(images, { answers });
      if (why) return bad(why);
      const stop = await notAsShown(jobId, card);
      if (stop) return stop;
      if (still?.() === false) return bad(LATE);
      // The route ignores `behavior` for a question; "allow" is what the web apps send with one.
      return api("POST", `run/${jobId}/respond`, isRun, { request_id: card.request_id, behavior: "allow", answers, ...(images.length ? { images } : {}) });
    },
    async dropAsked(chatId) {
      return isId(chatId) ? api("POST", `sessions/${chatId}/dismiss-ask`, (b) => typeof b.ok === "boolean", {}) : bad("not a chat id");
    },
    async steer(jobId, text, files = [], chatId) {
      if (!isId(jobId)) return bad("not a turn id");
      if (!text.trim()) return bad("empty prompt");
      const images = files.map(toDataUrl);
      const why = refuseFiles(images, { text });
      if (why) return bad(why);
      // `unsure`: this app knows a 504 for "that turn may have it". One that doesn't know the word says 409 to that too.
      const got: Result<Run> = await api("POST", `run/${jobId}/steer`, isRun, { text, unsure: true, ...(images.length ? { images } : {}) });
      if (got.ok || got.problem.kind !== "conflict") return got;
      const page = chatId === undefined ? null : await readChat(chatId, { tail: 1 }), own = page?.ok ? page.value : null, by = own?.turns.find((t) => t.id === jobId)?.runtime;
      const told = !!own && own.session.id === chatId && !own.session.mirror && !own.session.origin?.startsWith("mirror:") && (by === null || (typeof by === "string" && /^claude(:|$)/.test(by)));
      return told ? got : { ok: false, problem: { kind: "uncertain", message: got.problem.message } };
    },
    async stop(jobId) {
      if (!isId(jobId)) return bad("not a turn id");
      return api("POST", `run/${jobId}/interrupt`, isRun, {});
    },
    async findKey(key) {
      if (!features.has("run_key")) return bad("this desktop keeps no keys");
      return api("GET", `run-key/${key}`, (b) => b.found === false || (b.found === true && typeof b.job_id === "string"));
    },
  };
}

export type PairProblem =
  | { kind: "unreachable" | "wrong_machine" | "address" | "closed" | "wrong_code"; message: string }
  /** Look at the desktop's Paired devices before making another code. Nothing is sent again by itself. */
  | { kind: "uncertain"; message: string };

/** What the app is built around. Give it the native module, or in development the mock's `link` and `pairing`. */
export interface Mystical {
  device(): Promise<{ deviceId: string; name: string }>;
  machines(): Promise<PairedNode[]>;
  /** The same client for the same desktop until it is forgotten, so what connect() learned stays. */
  desktop(nodeId: string): DesktopClient;
  pair(req: { address: DialAddress; code: string }): Promise<{ ok: true; value: PairedNode } | { ok: false; problem: PairProblem }>;
  /** On any problem the old address is still the saved one. */
  move(req: { nodeId: string; address: DialAddress }): Promise<{ ok: true; value: PairedNode } | { ok: false; problem: PairProblem }>;
  forget(nodeId: string): Promise<void>;
}

export function createMystical({ link, pairing }: { link: NodeLink; pairing: NodePairing }): Mystical {
  const clients = new Map<string, DesktopClient>();
  const tried = async (act: () => Promise<PairedNode>, ends: boolean) => {
    try {
      return { ok: true as const, value: await act() };
    } catch (e) {
      const message = String((e as { message?: unknown } | null)?.message ?? e);
      const code = linkCode(e);
      // Pairing's last reply decides; a move changes only this phone, so a lost reply changed nothing.
      const kind = code === "not_sent" ? "unreachable"
        : code === "wrong_machine" || code === "address" || code === "closed" || code === "wrong_code" ? code
        : ends ? "uncertain" : "unreachable";
      return { ok: false as const, problem: { kind, message } as PairProblem };
    }
  };
  return {
    device: () => pairing.self(),
    machines: () => pairing.list(),
    desktop(nodeId) {
      let c = clients.get(nodeId);
      if (!c) clients.set(nodeId, c = createDesktopClient(link, nodeId));
      return c;
    },
    pair: (req) => tried(() => pairing.pair(req), true),
    move: (req) => tried(() => pairing.move(req), false),
    async forget(nodeId) {
      await pairing.forget({ nodeId });
      clients.delete(nodeId);
    },
  };
}
