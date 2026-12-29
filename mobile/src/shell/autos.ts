/**
 * The automations of every paired desktop, over the app's one guarded connection. Pure.
 *
 * One client for each desktop and one desk for the app, both outside every screen: a second client
 * would give a plan a second chance, and a second desk would forget what is still unanswered.
 *
 * Whether this phone may see them is what the app last heard of that desktop from anybody, not only
 * what these requests heard: a refusal, another machine at its address, or an access below "admin"
 * shuts the client at once. Shut, it asks nothing, and an answer that was on its way is dropped. A
 * write whose answer was dropped counts as unanswered, so it is looked for, and never sent again.
 */
import { createAutomationsClient, createDesk, type AutomationsClient, type Desk, type Gates } from "../../../shared/automations/index.ts";
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { linkCode, type NodeLink, type Received } from "../../../shared/node/index.ts";

const turned = (desktop: string) => `${desktop} doesn't let this phone in now, so nothing of its automations is shown.`;
/** Null: they may be shown. Else why not. Silence takes nothing away: what was read stays, and the next read says that nobody answers. */
export function autosShut(desktop: string, contact: Contact, received: Received | null = null): string | null {
  if (contact.problem && endsAccess(contact.problem)) return turned(desktop);
  if (!contact.desktop) return `${desktop} hasn't said yet what this phone may see here.`;
  if (contact.desktop.rights.level !== "admin") return `Automations need full access to ${desktop}, and this phone has less. Its owner can change that there, under Settings, Nodes.`;
  return received ? "This chat isn't yours, so no automations are shown beside it." : null;
}

export interface Autos {
  desk: Desk;
  /** The same one until that desktop is unpaired. */
  on(nodeId: string): AutomationsClient;
  /** Why that desktop's automations may not be shown, or null. With what its own requests heard, before the lists know. */
  shut(desktop: string, nodeId: string, received: Received | null): string | null;
  /** This phone was let in no longer, or has less than full access there. After that a person asks first. */
  out(nodeId: string): boolean;
  /** When one of its requests heard that. */
  subscribe(f: () => void): () => void;
  version(): number;
  /** Call when anything about that desktop changed: what may no longer be seen goes from memory. */
  saw(nodeId: string): void;
  /** Unpaired, or paired anew. */
  forget(nodeId: string): void;
}

export function createAutos({ link, contact, onLost, starting, locked = () => null, ...gates }: {
  link: NodeLink;
  /** The same object until that desktop is heard of again. */
  contact: (nodeId: string) => Contact;
  /** One of these requests was refused, or another machine answered: read that desktop again. */
  onLost?: (nodeId: string) => void;
  /** `followAccess`: a refusal counts until the lists were let in again, so silence after it opens nothing. */
  locked?: (nodeId: string) => unknown;
  /** `controls.starting`: what holds a chat's prompts holds a wait that goes on in it, and a change of its agent waits until that is over. */
  starting: <T>(nodeId: string, chatId: string, act: () => Promise<T>) => Promise<{ held: string } | { did: T }>;
} & Required<Gates>): Autos {
  const desk = createDesk(), clients = new Map<string, { client: AutomationsClient; gone: boolean }>();
  /** What was known of a desktop when one of these requests heard a refusal. It counts until something newer is known. */
  const lost = new Map<string, Contact>();
  const subs = new Set<() => void>();
  /** Goes up with each lost access and each other machine at its address: a yes from before counts no more, also once all is as it was. */
  const ages = new Map<string, number>(), ageOf = (id: string) => ages.get(id) ?? 0;
  let version = 0;
  const shut = (name: string, id: string, received: Received | null = null) => (lost.get(id) === contact(id) || locked(id) ? turned(name) : autosShut(name, contact(id), received));
  const fail = (code: string) => Object.assign(new Error("this phone may not see that desktop's automations now"), { code });

  function clientOf(nodeId: string) {
    const mine = { gone: false } as { client: AutomationsClient; gone: boolean };
    const off = () => mine.gone || shut("", nodeId) !== null;
    /** `out`: less access, or off its list. Another machine at its address, a network or a clock only hides them. */
    const heard = (out: boolean) => {
      if (mine.gone) return;
      lost.set(nodeId, contact(nodeId));
      ages.set(nodeId, ageOf(nodeId) + 1);
      if (out) desk.withdraw(nodeId);
      version++;
      for (const f of [...subs]) f();
      onLost?.(nodeId);
    };
    /** One for each yes that is being carried out: the reads before its write take time, and this phone can be shut out and let in again meanwhile. */
    const taps = new Set<() => boolean>();
    const guarded: NodeLink = { async request(r) {
      if (off() || (r.method === "POST" && [...taps].some((still) => !still()))) throw fail("not_sent");
      let got;
      try { got = await link.request(r); } catch (e) {
        const code = linkCode(e);
        if (code === "wrong_machine" || code === "not_paired" || code === "address") heard(code === "not_paired");
        throw e;
      }
      if (got.status === 401 || got.status === 403) { heard(got.status === 403 || (got.body as { why?: unknown } | null)?.why === "unpaired"); return got; }
      if (off()) throw fail("no_reply");
      return got;
    } };
    const c = createAutomationsClient(guarded, nodeId, gates);
    mine.client = { ...c, async commit(p, yes) {
      const age = ageOf(nodeId), still = () => !off() && age === ageOf(nodeId);
      taps.add(still);
      try {
        if (p.nodeId !== nodeId || p.ask.do !== "wake") return await c.commit(p, yes);
        const got = await starting(nodeId, p.ask.wait.chatId, () => c.commit(p, yes));
        return "did" in got ? got.did : { ok: false, problem: { kind: "held", message: got.held } };
      } finally { taps.delete(still); }
    } };
    return mine;
  }
  return {
    desk, shut,
    out: (id) => lost.get(id) === contact(id) || !!locked(id) || (contact(id).desktop?.rights.level ?? "admin") !== "admin",
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    on(id) { let c = clients.get(id); if (!c) clients.set(id, c = clientOf(id)); return c.client; },
    saw(id) {
      const { desktop, problem } = contact(id), less = !!desktop && desktop.rights.level !== "admin", out = problem?.kind === "access" || problem?.kind === "not_paired" || (problem?.kind === "refused" && problem.why === "unpaired");
      if (less || (problem && endsAccess(problem))) ages.set(id, ageOf(id) + 1);
      if (less || out) desk.withdraw(id);
    },
    forget(id) { const c = clients.get(id); if (c) c.gone = true; clients.delete(id); lost.delete(id); desk.forget(id); },
  };
}
