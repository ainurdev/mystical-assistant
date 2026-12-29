/**
 * What the app's connection (mobile/src/data/quiet.ts) needs of this part, to stay shut for everything else.
 *
 * POST `accounts` also adds, removes and signs in, and its GET carries sign-in links and whole emails. So the connection
 * refuses that route, but for one request: the change a person said yes to twice. `permit` is given by client.ts alone,
 * right before it sends and after everything was read again. It is for that one body object, on that one desktop, and
 * `take` uses it up: the same body can't leave a second time, and a body that only looks the same can't leave at all.
 *
 * What arrives, read at 89bc66d1 (dashboard/server.py /local/accounts, council.py settings, candidates and _who): the
 * switch answers {ok: true}. The list has a name for each account: the one a person typed there, whatever it is, else a
 * login's email up to the @. No whole email the desktop keeps, sign-in, link, key or command is put in either. An
 * unexpected failure answers with its exception's text (_safe500); none of those on these two paths is made of one.
 * Dropping something here doesn't stop it from arriving. So a person is told of the names before the first read, and what
 * goes on from the connection is only what client.ts reads: no error text, and no name that could be more than a name.
 */
const permits = new WeakMap<object, string>();
export function permit(nodeId: string, body: object): void { permits.set(body, nodeId); }
export function withdraw(body: object): void { permits.delete(body); }

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

/** True once: an added Claude login off or on, permitted for that desktop, with nothing else in it. `path` is compared as written. */
export function take(r: { nodeId: string; method: string; path: string; body?: unknown }): boolean {
  const { body } = r;
  if (r.method !== "POST" || r.path !== "/node/api/accounts" || !isObject(body)) return false;
  if (Reflect.ownKeys(body).map(String).sort().join() !== "action,slot" || (body.action !== "enable" && body.action !== "disable") || !Number.isSafeInteger(body.slot) || (body.slot as number) < 2) return false;
  if (permits.get(body) !== r.nodeId) return false;
  permits.delete(body);
  return true;
}

export const BACK = /^out of usage · back at ((?:\p{L}{1,12}\.? )?\d{2}:\d{2})$/u;
export const NEEDS_TEST = /^no read-only mode yet: run TEST on /;
const KNOWN: ReadonlySet<unknown> = new Set(["signed in", "API key", "turned off in Accounts", "not signed in", "not installed", "account removed"]);
const statusOf = (x: unknown): string => (typeof x !== "string" ? "" : KNOWN.has(x) || BACK.test(x) ? x : NEEDS_TEST.test(x) ? "no read-only mode yet: run TEST on it" : "");
/** Whether a name can be shown and stand in a review. Not one that looks like an email, a link, a key or a command, that turns text around, or that is too long to be shown whole. */
export function safeName(x: string): boolean {
  const n = x.normalize("NFKC");
  return n.length <= 40 && !/[\p{C}\p{Zl}\p{Zp}@/\\=$`<>|;{}]|www\.|[A-Za-z0-9_-]{24}|(?:^|[^a-z])(?:sk|pk|rk|gh[a-z]|xox[a-z]|glpat|aiza)[-_A-Za-z0-9]{0,4}[-_]|\s--?\w/iu.test(n);
}
const nameOf = (x: unknown): { label: unknown; hidden: boolean } => (typeof x === "string" && !safeName(x) ? { label: "", hidden: true } : { label: x, hidden: false });

/** Why a request was refused is a word of a short list; the desktop's own text stays out. */
const refusedWith = (body: unknown): Obj => (isObject(body) && typeof body.why === "string" && ["unpaired", "network", "clock"].includes(body.why) ? { why: body.why } : {});
export const bareSwitch = (status: number, body: unknown): Obj => (status !== 200 ? refusedWith(body) : isObject(body) && body.ok === true ? { ok: true } : {});
export function bareCouncil(status: number, body: unknown): Obj {
  if (status !== 200) return refusedWith(body);
  if (!isObject(body) || !Array.isArray(body.accounts) || !Array.isArray(body.reviewers)) return {};
  // One that isn't a row stays one that can't be read, so the client still refuses the whole list.
  return { reviewers: body.reviewers.filter((k) => typeof k === "string"), accounts: body.accounts.map((a) => (isObject(a) ? { key: a.key, agent: a.agent, ...nameOf(a.label), ok: a.ok, status: statusOf(a.status) } : null)) };
}
