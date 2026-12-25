/**
 * The phone's action and model palette (DASH-09): what it lists for where you are, and what a press means.
 *
 * `build` is pure. It makes the same entries from the same place, so a press builds once more from
 * the newest place there is and goes on only when that entry is still, word for word, the one that was
 * pressed (`press`). A match, Enter or a late answer can't do anything.
 *
 * An entry only leads somewhere: a page, a tab, the message box, the Model step. What starts, sends
 * or changes something is done there, by a person, under that screen's own rules. So nothing here
 * has a client, a request, storage or a log, and no chat or project is searched: the sidebar does that.
 */
import { agentName, DESKTOP_ONLY, say } from "./words.ts";

/** What is read of the sidebar's data. `project` "": a teammate's chat. */
export interface Lists {
  loading?: boolean;
  /** `lists` "own": it shows this phone only the chats it started there. */
  machines: readonly { id: string; name: string; state: string; canStart?: boolean; lists?: string }[];
  projects: readonly { machine: string; id: string; name: string }[];
  chats: readonly { machine: string; id: string; project: string }[];
}
/** What is read of shared/sessions' Snapshot, which fits as it is. */
export interface ChatView {
  nodeId: string; chatId: string;
  link: string; access: string; received: unknown;
  chat: { origin?: unknown; device?: unknown; team?: unknown; mirror?: unknown } | null;
  turn: { state: string };
  cards: readonly unknown[];
  draft: { text: string; unsure?: unknown };
  busy: unknown; held: unknown;
}
export interface Runs { agent: string; account: string }
export interface Model { id: string; label: string }

/** Where you are, all of it from what the app already holds. */
export interface Place {
  lists: Lists;
  open: { machine: string; id: string } | null;
  /** One of the right panel's tabs covers the chat. */
  detail: boolean;
  /** Whether it is an ordinary chat, by the app's own guard (#102 `chatAt`). Null: the app has none, and the chat's own row has to say it. */
  placed: boolean | null;
  /** Null: not read yet. One of another chat or desktop counts as that. */
  chat: ChatView | null;
  /** Who runs the open chat. Null: not known, or two reads disagree. */
  runs: Runs | null;
  /** The Model step's own list, for exactly `of`. `list` null: that agent's isn't known here. */
  models: { of: Runs; list: readonly Model[] | null } | null;
  /** The chat's model, as the Model step shows it. */
  model: string | null;
  /** Why the chat has to be looked at before anything else, such as a change of agent that may still arrive. */
  hold: string | null;
  /** Files staged for its next message. */
  files: number;
}

export type Act =
  | { do: "new"; machine?: string; project?: string }
  | { do: "chat" | "about"; machine: string; id: string }
  /** A tab of the right panel, for exactly this chat. The tab has its own rules about what this phone may see. */
  | { do: "tab"; machine: string; id: string; tab: "project" | "files" }
  | { do: "sidebar" | "recent" | "settings" }
  /** Into the empty message box. The person sends it. */
  | { do: "draft"; machine: string; id: string; text: string }
  /** Opens the Model step at this one. The person picks it there. */
  | { do: "model"; machine: string; id: string; agent: string; account: string; model: string };

export type Group = "Open" | "This chat" | "Model" | "Only on the desktop";
export interface Entry {
  id: string; group: Group; label: string;
  /** Where it leads, or why it can't be pressed. */
  sub: string;
  /** Null: shown with its reason, and can't be pressed. */
  act: Act | null;
  /** More words it is found by. */
  more: string;
  /** Listed only when searched for. */
  quiet?: true;
}

/** As ORDINARY in shared/deviceRuns/guard.ts (#102, d6460089), for an app without that guard. A null origin, or "bridge", counts only beside `device` and `team` that both say null. */
const ORDINARY = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|preview-queue|rivendell|(?:rivendell|node|api):.+)$/;
const ordinary = (c: NonNullable<ChatView["chat"]>): boolean => !c.device && !c.team && !c.mirror
  && (typeof c.origin === "string" && ORDINARY.test(c.origin) || ((c.origin === null || c.origin === "bridge") && c.device === null && c.team === null));

/** Longer or odder than any model's name: left out rather than shown. */
const sane = (m: Model): boolean => typeof m?.id === "string" && typeof m.label === "string" && /^[\w.:[\]-]{1,80}$/.test(m.id) && /^[^\p{C}/\\]{1,40}$/u.test(m.label.trim());

export function build(p: Place): Entry[] {
  const { lists, open } = p, out: Entry[] = [];
  const add = (group: Group, id: string, label: string, more: string, to: Act | string, sub = "", quiet = false) =>
    out.push({ id, group, label, more, act: typeof to === "string" ? null : to, sub: typeof to === "string" ? to : sub, ...(quiet ? { quiet: true as const } : {}) });

  const at = open && lists.machines.filter((m) => m.id === open.machine), desktop = at?.length === 1 ? at[0]! : null;
  const rows = open ? lists.chats.filter((c) => c.machine === open.machine && c.id === open.id) : [];
  const project = desktop && rows.length === 1 && rows[0]!.project ? lists.projects.find((x) => x.machine === desktop.id && x.id === rows[0]!.project) : undefined;

  // The New chat sheet decides what may start where. This only opens it, there when that can be said.
  const here = desktop && project && desktop.state === "online" && desktop.canStart !== false;
  add("Open", "new-chat", "New chat", "session start", !lists.machines.length ? "Pair a desktop first." : here ? { do: "new", machine: desktop.id, project: project.id } : { do: "new" },
    here ? `In ${project.name}, on ${desktop.name}` : "You choose the desktop and the project");
  add("Open", "view-chat", "Go to chat", "view back", !open ? say.noChat : p.detail ? { do: "chat", ...open } : "You are in it.", "The chat under this panel", !open || !p.detail);
  add("Open", "right-panel", "About this chat", "view right panel details session", !open ? say.noChat : p.detail ? "It is open." : { do: "about", ...open }, "Session and project", !open || p.detail);
  add("Open", "left-panel", "Sidebar", "view left home all chats", open ? { do: "sidebar" } : "You are there.", "Your words stay in this chat", !open);
  add("Open", "view-history", "History", "view recent chats newest", { do: "recent" }, "The sidebar's Recent tab");
  add("Open", "settings", "Settings", "display dashboard theme desktops paired phone", { do: "settings" }, "This phone, and its paired desktops");

  const chat = p.chat && open && p.chat.nodeId === open.machine && p.chat.chatId === open.id ? p.chat : null;
  /** Why nothing of this chat can be changed from here. */
  const shut = !open ? say.noChat : !desktop || desktop.state === "removed" ? say.noAccess : rows.length > 1 ? say.unclear
    // Read more often than the chat itself, so a lowered access shows here first.
    : desktop.lists === "own" && !rows.length ? say.noAccess
    : rows[0]?.project === "" || chat?.received ? say.theirs : p.placed === false ? say.unplaced
      : !chat || (chat.access === "unknown" && chat.link !== "offline") ? say.reading
        : chat.link !== "online" ? say.offline(desktop.name) : chat.access !== "drive" || !chat.chat ? say.noAccess : p.placed === null && !ordinary(chat.chat) ? say.unplaced
          : p.hold ?? (chat.busy ? say.busy : null);

  // The desktop's Next up and Analyze. Next up ranks every project there; here it is one project's, behind its own row. Analyze opens
  // the project's file window at 89bc66d1, and runs nothing. Both only lead to a tab, which can be looked at without driving the chat.
  const apart = !open ? say.noChat : !desktop || desktop.state === "removed" || (desktop.lists === "own" && !rows.length) ? say.noAccess : rows.length > 1 ? say.unclear
    : rows[0]?.project === "" || chat?.received ? say.theirs : p.placed === false || (p.placed === null && !(chat?.chat && ordinary(chat.chat))) ? say.unplaced
      : desktop.state !== "online" ? say.offline(desktop.name) : !project ? say.noProject : null;
  add("This chat", "view-next", "Next steps", "go to next up view suggestions project", apart ?? { do: "tab", ...open!, tab: "project" }, "In this chat's Project tab. No new look is started.", !open);
  add("This chat", "analyze", "Files of this project", "analyze active project editor window", apart ?? { do: "tab", ...open!, tab: "files" }, "This chat's Files tab", !open);

  // As #109 has it: `/` commands are Claude's. To another agent this could be plain words.
  const blocked = shut ?? (!chat ? say.reading : chat.cards.length ? say.card : chat.draft.unsure ? say.unsure : chat.held ? say.held : chat.turn.state === "live" ? say.running
    : chat.turn.state === "unclear" ? say.unsureTurn : chat.turn.state === "none" ? say.empty : chat.draft.text ? say.draft : p.files ? say.files
      : !p.runs ? say.noAgent : p.runs.agent !== "claude" ? `${agentName(p.runs.agent)} runs this chat. The phone offers this for Claude only.` : null);
  add("This chat", "compact", "Compact context", "session /compact summary", blocked ?? { do: "draft", ...open!, text: "/compact" }, "Puts /compact in the message box. You send it.", !open);

  const list = p.runs && p.models && sameRuns(p.models.of, p.runs) ? p.models.list : undefined;
  const known = new Set<string>(), models = (list ?? []).filter((m) => sane(m) && !known.has(m.id) && known.add(m.id));
  if (shut || !p.runs || !models.length) {
    add("Model", "models", "Choose a model", "use effort agent", shut ?? (!p.runs ? say.noAgent : list === undefined ? say.reading : `The phone doesn't know which models ${agentName(p.runs.agent)} has. Choose on the desktop.`), "", !open);
  } else for (const m of models) {
    const label = m.label.trim();
    add("Model", `model-${m.id}`, `Use ${label}`, "choose agent", m.id === p.model ? "This chat uses it now." : { do: "model", ...open!, ...p.runs, model: m.id }, "Opens Model. You pick it there.");
  }

  for (const x of DESKTOP_ONLY) add("Only on the desktop", x.id, x.label, x.more, x.why, "", true);
  return out;
}

const sameRuns = (a: Runs, b: Runs): boolean => a.agent === b.agent && a.account === b.account;

/** Two reads of who runs a chat. "" is Claude, and its login "" the default one, "1". When they disagree nobody is named. */
export function agree(a: { agent: string; account?: string | null } | null | undefined, b: { agent?: string | null; account?: string | null } | null | undefined): Runs | null {
  const one = (x: typeof b): Runs | null => {
    if (typeof x?.agent !== "string") return null;
    const agent = x.agent || "claude";
    return { agent, account: x.account || (agent === "claude" ? "1" : "") };
  }, x = one(a), y = one(b);
  return x && y && !sameRuns(x, y) ? null : x ?? y;
}

/** Every word has to be in it somewhere, as you type. In the order of `build`, so a row never jumps ahead of another. */
export function find(entries: readonly Entry[], words: string): Entry[] {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (!all.length) return entries.filter((e) => !e.quiet);
  return entries.filter((e) => { const text = `${e.label} ${e.group} ${e.more}`.toLowerCase(); return all.every((w) => text.includes(w)); });
}

/** What a press on `shown` may do now, or null when it isn't what it was. */
export function press(shown: Entry, now: Place): Act | null {
  const e = build(now).find((x) => x.id === shown.id);
  return e?.act && shown.act && JSON.stringify(e) === JSON.stringify(shown) ? e.act : null;
}
