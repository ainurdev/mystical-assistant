/** What the palette says. Fixed words, so nothing of a chat, a path or a key can end up in a label. */

/** Desktop entries (App.tsx `commands` at 89bc66d1) that nothing on the phone does. Found by searching, never pressed. */
export const DESKTOP_ONLY: readonly { id: string; label: string; more: string; why: string }[] = [
  { id: "copy-chat", label: "Copy chat as markdown", more: "session clipboard", why: "This app never writes a chat to the clipboard. Use Mystical on the desktop." },
  { id: "view-next", label: "Next up", more: "view suggestions", why: "It ranks every project at once, and a new look runs agents, so both stay on the desktop. What it last suggested for one project is in a chat's Project tab." },
  { id: "analyze", label: "Analyze a project", more: "project active", why: "It runs an agent over the whole project. Start it on the desktop." },
  { id: "inspector", label: "HTTP inspector", more: "session requests", why: "It shows raw requests, which can hold keys. It stays on the desktop." },
  { id: "shortcuts", label: "Keyboard shortcuts", more: "help keys", why: "They are the dashboard's own keys. The phone has none." },
  { id: "replay-boot", label: "Replay the intro", more: "display boot", why: "Only the dashboard has an intro." },
];

export const say = {
  field: "Find an action or a model",
  none: "No action or model has these words. To find a chat, use the search in the sidebar.",
  more: "Some desktop actions aren't on the phone. Search for one to see why.",
  changed: "Something changed just now, so nothing was done. Look again.",
  notKept: "The message box didn't take it. Nothing was sent.",
  behind: "Close the page on top first. Nothing was done.",
  noChat: "Open a chat first.",
  reading: "Still reading this chat.",
  theirs: "This is a teammate's chat. It is read only here.",
  unplaced: "It isn't clear whose chat this is, so nothing of it is offered here. Look on the desktop.",
  unclear: "This chat is in the list twice, so it isn't clear which one is meant.",
  noAccess: "This phone's access doesn't include that in this chat.",
  busy: "Something is being sent. Wait for it first.",
  card: "A card waits for your answer. Answer it first.",
  running: "A turn is running. Wait until it ends.",
  unsureTurn: "It isn't clear whether a turn is running.",
  unsure: "Your last message may have been sent. Look at that first.",
  held: "A message waits for your decision in the chat.",
  draft: "The message box has words in it. Send or clear them first.",
  files: "Files wait to be sent with your next message. Send or remove them first.",
  empty: "Nothing was said in this chat yet.",
  noAgent: "This phone doesn't know which agent runs this chat. Open the mode beside your message.",
  offline: (desktop: string) => `${desktop} isn't connected.`,
} as const;

const AGENTS: Record<string, string> = { claude: "Claude", codex: "Codex", kimi: "Kimi" };
export const agentName = (agent: string): string => AGENTS[agent] ?? "another agent";
