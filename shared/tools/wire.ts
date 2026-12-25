/**
 * What a desktop says about its agents' tools, cut down to what a phone may hold.
 *
 * Every reader here copies the named fields and drops the rest. That is tidiness and no privacy:
 * a route that can send a command, an address or a token isn't asked at all (SAFE in client.ts).
 * Shapes are bridge/mcp_share.py state(), skill_share.py state(), rules.py listing() and
 * skills.py installed() at 89bc66d1.
 */
export type Level = "machine" | "project" | "chat";
export interface Agent { id: string; label: string }

export interface ServerTool { name: string; sensitive: boolean; on: boolean }
export interface Server {
  name: string;
  /** The agent it is set up in. */
  home: string;
  remote: boolean;
  /** Its program or address is on Mystical's list. It says nothing about what it returns. */
  recognised: boolean;
  holdsKey: boolean;
  signedIn: boolean;
  /** Shared or not, it can't be used before somebody signs in there. */
  needsLogin: boolean;
  /** By agent, its own left out: whether it is shared where no project or chat has a choice of its own. */
  shared: Record<string, boolean>;
  /** As the desktop last listed them, by itself. Null: it hasn't, and asking would start the server. */
  tools: ServerTool[] | null;
}
export interface Skill { key: string; name: string; home: "claude" | "agents"; claudeOnly: boolean; conflict: boolean; on: boolean }
export interface RuleFields { paths?: string[]; mode?: string; times?: number }
export interface Rule { id: string; group: string; name: string; about: string; agents: string[]; on: boolean; by: Level | null; fields: RuleFields;
  /** Every setting its row has there, also one this app doesn't know. */
  keys: string[];
}
export interface InstalledSkill { id: string; name: string; about: string }

type Body = Record<string, unknown>;
export const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const rows = (x: unknown): Body[] => (Array.isArray(x) ? x.filter(isObject) : []);
const words = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** One line of plain text: a name or a description is somebody else's words, and is only ever drawn as text. */
export function line(x: unknown, most = 200): string {
  const s = typeof x === "string" ? x : typeof x === "number" ? String(x) : "";
  // Control characters, and the marks that turn the reading direction around, could make one name look like another.
  const one = [...s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").trim()];
  return one.length > most ? `${one.slice(0, most - 1).join("")}…` : one.join("");
}

const LEVELS: readonly string[] = ["machine", "project", "chat"];
/** Names go back to the desktop as they came, so they are kept whole here and cleaned by whoever draws them. */
const named = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 400;
/** The route gives ids only. */
const LABELS: Record<string, string> = { claude: "Claude", kimi: "Kimi", codex: "Codex", gemini: "Gemini CLI", opencode: "opencode" };
const labelOf = (id: string): string => (Object.hasOwn(LABELS, id) ? LABELS[id]! : line(id, 60));

export const isServers = (b: Body): boolean => Array.isArray(b.servers) && Array.isArray(b.agents);
export const readServers = (b: Body): { agents: Agent[]; servers: Server[] } => ({
  agents: words(b.agents).filter(named).map((id) => ({ id, label: labelOf(id) })),
  servers: rows(b.servers).filter((r) => named(r.name)).map((r) => ({
    name: r.name as string, home: line(r.home, 60), remote: r.transport !== "stdio", recognised: r.known === true, holdsKey: r.holds_key === true, signedIn: r.logged_in === true, needsLogin: r.needs_login === true,
    shared: Object.fromEntries(Object.entries(isObject(r.agents) ? r.agents : {}).filter((e): e is [string, boolean] => typeof e[1] === "boolean")),
    // A tool that doesn't say whether it is sensitive is taken for one that is.
    tools: Array.isArray(r.tools) ? rows(r.tools).filter((t) => named(t.name)).map((t) => ({ name: t.name as string, sensitive: t.sensitive !== false, on: t.on === true })) : null,
  })),
});

export const isShareable = (b: Body): boolean => Array.isArray(b.skills);
/** Asked without a folder, the desktop lists no project's. One that comes all the same is left out: its switch is for every project with a skill of that name. */
export const readShareable = (b: Body): Skill[] => rows(b.skills).filter((r) => named(r.key) && named(r.name) && r.scope === "user").map((r) => ({
  key: r.key as string, name: r.name as string, home: r.home === "claude" ? "claude" : "agents", claudeOnly: r.claude_only === true, conflict: r.conflict === true, on: r.on === true,
}));

export const isRules = (b: Body): boolean => Array.isArray(b.rules);
export function readRules(b: Body): Rule[] {
  return rows(b.rules).filter((r) => named(r.id)).map((r) => {
    // Settings that don't come as expected are there all the same, and a write would drop them.
    const f = isObject(r.fields) ? r.fields : { "?": null };
    return {
      id: r.id as string, group: line(r.group, 60), name: line(r.name) || line(r.id), about: line(r.about, 600), agents: words(r.agents), on: r.on === true, by: LEVELS.includes(r.level as string) ? (r.level as Level) : null,
      keys: Object.keys(f).sort(),
      fields: { ...(Array.isArray(f.paths) ? { paths: words(f.paths) } : {}), ...(typeof f.mode === "string" ? { mode: f.mode } : {}), ...(typeof f.times === "number" ? { times: f.times } : {}) },
    };
  });
}

export const isSkills = (b: Body): boolean => Array.isArray(b.system);
export const readSkills = (b: Body): InstalledSkill[] => rows(b.system).filter((s) => named(s.id)).map((s) => ({ id: line(s.id), name: line(s.name) || line(s.id), about: line(s.description, 400) }));
