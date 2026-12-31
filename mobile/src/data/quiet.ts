/**
 * What this app never asks a desktop, whoever in it wants to.
 *
 * At 89bc66d1 `GET acp/agents` answers with parts of saved keys and with agents' command lines,
 * `GET state` with the command lines and last output of dev servers, and `GET accounts` with
 * sign-in links that still work; the last two can also make the desktop call a provider. Leaving
 * those fields out afterwards is too late: they would have crossed the network and stood in memory.
 * `GET rivendell/devices` can answer with a connection's token, and `GET rivendell` has addresses, folders and parts of tokens.
 * One request under `accounts` leaves: an added Claude login off or on, permitted by shared/providers for that one
 * body after a person's two yeses, and only once (shared/providers/guard.ts). Nobody else's does, and reading there
 * stays refused. Of its answer, and of the list of accounts it is reviewed on, only what that part reads goes on.
 * shared/node asks none of them. This is the second lock, for every other client in the app: the
 * connection refuses them before anything is sent.
 *
 * And what it never does to a checkout: at 89bc66d1 no write to files, the index, a commit or a remote is held to what
 * was looked at here (contract/git/effects.json), so none leaves. The two checked ones that are proposed (shared/git and
 * shared/files, proposed.ts) only the sample desktops have, and only `unreleased` lets them through.
 *
 * And of Rivendell: no yes or no to a job, no start and no change of a task. At 89bc66d1 those routes hold no yes to what was
 * looked at here (contract/rivendellJobs/README.md). Nor is a session sent to a teammate, or one of theirs kept or removed (contract/teamShares/README.md).
 *
 * And of the bell: marking read can't be taken back there, so it leaves only with the numbers a person looked at. The
 * route's other form, `all`, would take notices nobody saw (shared/notices).
 * Nor does it set or take away a Git level: no such write is held to the one chat, project or desktop it names (contract/gitLevels/README.md).
 */
import type { LinkRequest, NodeLink } from "../../../shared/node/index.ts";
import { bareCouncil, bareSwitch, take } from "../../../shared/providers/guard.ts";

const NEVER = /^\/*node\/+api\/+(?:(?:acp\/+agents|accounts|state|rivendell\/+devices)(?![\w-])|rivendell\/*$)/i;
/** What Rivendell's part is only looked at with, and what teammates sent (shares.ts): nothing here sends, takes in or opens a share. */
const LOOKED = /^\/*node\/+api\/+rivendell\/+(?:queue|implement|taskstate|work|again|team)(?![\w-])/i;
/** Under git, files and github, and of a Git level, what a POST may be: asking the remote after a person's yes, a drafted message, and a worktree (shared/projects). */
const WRITES = /^\/*node\/+api\/+(?:git|git-level|files|github)(?![\w-])/i, MAY = /^\/node\/api\/git\/(?:fetch|commit-message|worktree(?:\/remove)?)$/, SAFE = /^\/node\/api\/(?:git\/checked|files\/save)$/;
/** The list of accounts, and one chat's review as shared/flows asks for it: that route shares its first word, has no accounts in it, and comes through whole. */
const COUNCIL = /^\/node\/api\/council(?![\w-])/, REVIEW = /^\/node\/api\/council\/(?!settings(?:\?|$))[A-Za-z0-9_-]+(?:\?full=1)?$/;
/** The path as a server may read it: escapes and dot parts undone. One that can't be read counts as refused. */
function refused(path: string, method: string, unreleased: boolean): boolean {
  let bare: string;
  try { bare = decodeURIComponent(new URL(path, "http://desktop.invalid").pathname); } catch { return true; }
  return NEVER.test(bare) || (method !== "GET" && LOOKED.test(bare)) || (method !== "GET" && WRITES.test(bare) && !MAY.test(bare) && !(unreleased && SAFE.test(bare)));
}

/** Marking the bell read without a list of numbers. */
function sweeps(r: LinkRequest): boolean {
  let bare: string;
  try { bare = decodeURIComponent(new URL(r.path, "http://desktop.invalid").pathname); } catch { return true; }
  if (r.method === "GET" || !/^\/*node\/+api\/+notices(?![\w-])/i.test(bare)) return false;
  const b = (typeof r.body === "object" && r.body !== null ? r.body : {}) as { op?: unknown; ids?: unknown };
  return "all" in b || (b.op === "read" && !(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.every((x) => Number.isSafeInteger(x) && x > 0)));
}

/** Give this one to everything that talks to a desktop. `unreleased`: only src/dev/ has it. */
export function quietLink(link: NodeLink, unreleased = false): NodeLink {
  const off = () => Promise.reject(Object.assign(new Error("this app doesn't ask that"), { code: "not_sent" }));
  const made: NodeLink = { async request(r) {
    if (take(r)) { const got = await link.request(r); return { ...got, body: bareSwitch(got.status, got.body) }; }
    if (refused(r.path, r.method, unreleased) || sweeps(r)) return off();
    const got = await link.request(r);
    return COUNCIL.test(r.path) && !REVIEW.test(r.path) ? { ...got, body: bareCouncil(got.status, got.body) } : got;
  } };
  if (link.bytes) made.bytes = (r) => (refused(r.path, "GET", unreleased) ? off() : link.bytes!(r));
  // A recording's sound, for its words, and nothing else.
  if (link.upload) made.upload = (r) => (/^\/node\/api\/dictation\/transcribe\?/.test(r.path) ? link.upload!(r) : off());
  return made;
}

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const without = (x: unknown, key: string): unknown => {
  if (Array.isArray(x)) return x.map((y) => without(y, key));
  if (!isObject(x) || !(key in x)) return x;
  const { [key]: _gone, ...rest } = x;
  return rest;
};

/**
 * The same connection, with a desktop's deny rules taken out of its answers before anything here sees them.
 *
 * A rule is free text and can hold a command or a key. Every chat's row brings its own along as
 * `disabled_tools`, and every profile its as `tools`, from routes this app needs for the agent and the login. So
 * they do cross the network, and no route leaves them out. But no store, screen or message in the app gets them.
 * Only the page where a person reviews a profile reads over the whole connection.
 */
export function ruleless(link: NodeLink): NodeLink {
  const made: NodeLink = {
    async request(r) {
      const got = await link.request(r);
      if (!isObject(got.body)) return got;
      const body = { ...got.body };
      for (const k of ["session", "sessions"]) if (k in body) body[k] = without(body[k], "disabled_tools");
      for (const k of ["profile", "profiles"]) if (k in body) body[k] = without(body[k], "tools");
      delete body.disabled_tools;
      return { ...got, body };
    },
  };
  if (link.bytes) made.bytes = (r) => link.bytes!(r);
  return made;
}
