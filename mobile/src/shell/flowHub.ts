/**
 * Flows, reviews, goals and work lists of every paired desktop, over the app's one guarded connection. Pure.
 *
 * One client for each desktop and one desk for the app, both outside every screen, as in autos.ts. What differs:
 *
 * - Lost access stays lost (latch.ts), and reads nothing again by itself. Its plans go with it: a yes from before counts no more.
 * - A prompt (a flow, an offered review) leaves through `controls.begin`, which holds the chat's message box until the end is
 *   known, also over a restart. Everything else that sets this chat's agent to work is the desktop's own doing, in a folder
 *   nobody here can name for it. So it goes through `controls.starting`: under the chat's holds, and only in the main checkout.
 * - The chat's checkout is asked for before the review and again before the yes counts. The link does it once more.
 * - An offered review is held to that place as a typed message is, up to the start of its turn. A flow can't be: `send` takes none.
 */
import { createDesk, createFlowsClient, flowThrough, promptThrough, type Ask, type Desk, type FlowProblem, type FlowResult, type FlowsClient, type Plan, type StartGuard } from "../../../shared/flows/index.ts";
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { linkCode, type DesktopClient, type NodeLink, type Problem, type Received, type SendInput, type SendResult, type SendTarget } from "../../../shared/node/index.ts";
import { LATER, type Pins } from "../../../shared/projects/index.ts";
import { sayPlace, sayUnsent } from "../../../shared/sessions/place.ts";
import { accessGone, createLatch, type Latch } from "./latch.ts";

export type Gate = { state: "open" } | { state: "shut" | "ask"; why: string };
export interface Flows {
  desk: Desk;
  /** The same one until that desktop is unpaired. */
  on(nodeId: string): FlowsClient;
  /** "ask": it is back, and a press on "show it again" (`enter`) reads it anew. */
  gate(desktop: string, nodeId: string, received: Received | null): Gate;
  enter(nodeId: string): boolean;
  subscribe: Latch["subscribe"];
  version: Latch["version"];
  /** Call when anything about that desktop changed. */
  saw(nodeId: string): void;
  /** Unpaired, or paired anew. */
  forget(nodeId: string): void;
}
export interface FlowsOptions {
  link: NodeLink;
  /** A client of that desktop over exactly this link: what it reads has to pass the same gate. */
  over(link: NodeLink, nodeId: string): DesktopClient;
  contact(nodeId: string): Contact;
  pins: Pick<Pins, "mayRun">;
  /** `controls`: `begin`, `starting`, `blocked`. */
  begin(nodeId: string, input: SendInput): Promise<SendResult>;
  starting<T>(nodeId: string, chatId: string, act: () => Promise<T>): Promise<{ held: string } | { did: T }>;
  blocked(nodeId: string, chatId?: string): string | null;
  /** How many files are staged beside that chat's draft. They stay there. */
  staged(nodeId: string, chatId: string): number;
  /**
   * Whether that desktop checks for itself, as it takes a message, that the reviewed turn, offer and settings are still the same.
   * No desktop says so yet, so the app leaves this out and no offered review starts from here. Only checks pass it, for the way a yes takes after that.
   */
  verifies?(nodeId: string): boolean;
}

const newKey = (): string => Date.now().toString(36) + Array.from({ length: 3 }, () => Math.floor(Math.random() * 2 ** 32).toString(36)).join("");
const isPrompt = (a: Ask): boolean => a.do === "flow" || a.do === "offer";
const no = (problem: FlowProblem): { ok: false; problem: FlowProblem } => ({ ok: false, problem });
const SHUT = "That desktop doesn't let this phone in now, so nothing was sent.";

export function createFlows(o: FlowsOptions): Flows {
  const desk = createDesk(), latch = createLatch(o.contact), clients = new Map<string, { client: FlowsClient; gone: boolean }>();
  /** Goes up with each lost access: a plan and an answer from before it count no more. */
  const ages = new Map<string, number>(), ageOf = (id: string) => ages.get(id) ?? 0;
  const lose = (id: string, out: boolean) => { if (latch.shut(id)) ages.set(id, ageOf(id) + 1); if (out) desk.forget(id); };
  const fail = (code: string) => Object.assign(new Error("this phone may not see that desktop's work now"), { code });

  function clientOf(nodeId: string) {
    const mine = { gone: false } as { client: FlowsClient; gone: boolean };
    const off = () => mine.gone || latch.state(nodeId) !== "open";
    const hear = (p: { kind: string }) => { if (!mine.gone && endsAccess(p as Problem)) lose(nodeId, accessGone({ desktop: null, problem: p as Problem, readAt: null })); };
    const guarded: NodeLink = { async request(r) {
      if (off()) throw fail("not_sent");
      const age = ageOf(nodeId);
      let got;
      try { got = await o.link.request(r); } catch (e) {
        const code = linkCode(e);
        if (code === "wrong_machine" || code === "not_paired" || code === "address") hear({ kind: code });
        throw e;
      }
      // About where this one chat runs, and no word on what this phone may see there.
      const why = r.path.startsWith("/node/api/send-target?") ? (got.body as { why?: unknown } | null)?.why : undefined;
      if (got.status === 403 && typeof why === "string" && why !== "denied") return got;
      if (got.status === 401 || got.status === 403) { hear(got.status === 403 ? { kind: "access" } : { kind: "refused", why: (got.body as { why?: unknown } | null)?.why } as { kind: string }); return got; }
      if (off() || age !== ageOf(nodeId)) throw fail("no_reply");
      return got;
    } };
    const desktop = o.over(guarded, nodeId), why = (chatId: string) => (off() ? SHUT : o.blocked(nodeId, chatId)), begin = (i: SendInput) => o.begin(nodeId, i);
    /** Where an offered review may run, by chat, only while its yes is carried out. */
    const bound = new Map<string, SendTarget>();
    // New chats take nothing of this one: only what holds the whole desktop holds them.
    const guard: StartGuard = (s) => (s.nodeId !== nodeId || off() ? SHUT : s.where === "new" ? o.blocked(nodeId) : o.blocked(nodeId, s.chatId));
    const c = createFlowsClient({ link: guarded, desktop, guard, verifies: () => o.verifies?.(nodeId) === true, session: { prompt: promptThrough({ nodeId, send: begin }, why, newKey, (chatId) => bound.get(chatId) ?? null), flow: flowThrough(desktop, (i) => begin(i), why, newKey) } });
    /** What a person was shown, and what it stands for. */
    const plans = new WeakMap<Plan, { plan: Plan; age: number; place: string }>(), nameOf = () => o.contact(nodeId).desktop?.info.name ?? "that desktop";

    /** Where a prompt from here would work, as that desktop says now, and what has to be known of it. */
    async function placeOf(chatId: string, ask: Ask): Promise<FlowResult<{ is: string; cares: string[]; target?: SendTarget }>> {
      if (!isPrompt(ask)) return { ok: true, value: { is: "", cares: [] } };
      if (off()) return no({ kind: "unreachable", message: SHUT });
      const at = await o.pins.mayRun(nodeId, chatId);
      if (!at.ok) return no({ kind: "conflict", message: at.message });
      if (at.basis !== "fresh") return no({ kind: "conflict", message: "Its desktop didn't say which folder this chat works in, so nothing was started." });
      // An offered review is one prompt. A flow goes on by itself after its first.
      if (ask.do === "flow" && at.later) return no({ kind: "conflict", message: `${LATER[at.later]} So no flow was started. Write in the chat instead, or start it on that desktop.` });
      const files = o.staged(nodeId, chatId), cares: string[] = [];
      let held: SendTarget | undefined, seen: unknown = null;
      if (ask.do === "offer") {
        const to = await desktop.sendTarget(chatId);
        if (!to.ok) return to.why ? no({ kind: "conflict", message: `${sayUnsent(to.why, nameOf())} Nothing was sent.` }) : no(to.problem);
        const { where, target } = to.value;
        if (!where.machine.here || where.folder === null) return no({ kind: "conflict", message: `${sayUnsent("unverified", nameOf())} Nothing was sent.` });
        held = target; seen = [target, where];
        cares.push(sayPlace({ state: "known", key: "", where, busy: false }, nameOf()));
      } else if (at.folder !== null) cares.push(`It works in this chat's own worktree${at.branch ? `, on ${at.branch}` : ""}. The desktop starts the later steps by itself. If that folder is gone by then, they run in the project's main checkout, so keep it until the flow has ended.`);
      if (files) cares.push(`${files === 1 ? "The file" : `The ${files} files`} beside your message ${files === 1 ? "stays" : "stay"} there and ${files === 1 ? "doesn't" : "don't"} go along.`);
      return { ok: true, value: { is: JSON.stringify([at.folder, at.branch, files, seen]), cares, ...(held ? { target: held } : {}) } };
    }
    const heard = <T>(r: FlowResult<T>): FlowResult<T> => { if (!r.ok) hear(r.problem); return r; };
    mine.client = {
      ...c,
      open: async (at) => heard(await c.open(at)),
      async prepare(at, ask) {
        const age = ageOf(nodeId), got = heard(await c.prepare(at, ask));
        if (!got.ok) return got;
        const place = await placeOf(at.chatId, ask);
        if (!place.ok) return place;
        const plan: Plan = Object.freeze({ ...got.value, cares: [...got.value.cares, ...place.value.cares], seal: JSON.stringify([got.value.seal, place.value.is]) });
        plans.set(plan, { plan: got.value, age, place: place.value.is });
        return { ok: true, value: plan };
      },
      async commit(shown, yes) {
        const p = plans.get(shown), { chatId } = shown.at;
        if (!p) return c.commit(shown, yes); // not one of this desktop's: it says so
        const old = () => (off() || p.age !== ageOf(nodeId) ? no({ kind: "changed", message: "This phone was shut out there since you looked. Nothing was sent. Look at it again." }) : null);
        if (old()) return old()!;
        const place = await placeOf(chatId, p.plan.ask);
        if (!place.ok) return place;
        if (place.value.is !== p.place) return no({ kind: "changed", message: "The folder it works in, or the files beside your message, changed since you looked. Nothing was sent. Look at it again." });
        const { target } = place.value, go = async () => {
          if (target) bound.set(chatId, target);
          try { return old() ?? heard(await c.commit(p.plan, yes)); } finally { if (target && bound.get(chatId) === target) bound.delete(chatId); }
        };
        if (isPrompt(p.plan.ask) || p.plan.runs?.where !== "chat") return go();
        const got = await o.starting(nodeId, chatId, go);
        return "did" in got ? got.did : no({ kind: "conflict", message: got.held });
      },
      find: (shown) => c.find(plans.get(shown)?.plan ?? shown),
    };
    return mine;
  }

  return {
    desk, subscribe: latch.subscribe, version: latch.version, enter: latch.enter,
    on(id) { let c = clients.get(id); if (!c) clients.set(id, c = clientOf(id)); return c.client; },
    gate(name, id, received) {
      const now = latch.state(id), { desktop } = o.contact(id);
      if (now === "ask") return { state: "ask", why: `${name} lets this phone in again. Nothing was read since.` };
      if (now === "new") return { state: "shut", why: `${name} hasn't said yet what this phone may see here.` };
      if (now === "shut") return { state: "shut", why: desktop && desktop.rights.level !== "admin" ? `Flows and work lists need full access to ${name}, and this phone has less. Its owner can change that there, under Settings, Nodes.` : `${name} doesn't let this phone in now, so nothing of its work is shown.` };
      return received ? { state: "shut", why: "This chat isn't yours, so its flow and lists aren't shown." } : { state: "open" };
    },
    saw(id) { const c = o.contact(id); if (latch.saw(id)) ages.set(id, ageOf(id) + 1); if (accessGone(c)) desk.forget(id); },
    forget(id) { const c = clients.get(id); if (c) c.gone = true; clients.delete(id); ages.set(id, ageOf(id) + 1); latch.forget(id); desk.forget(id); },
  };
}
