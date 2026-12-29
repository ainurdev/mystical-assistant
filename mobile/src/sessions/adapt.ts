/* Between the chat engine and the sidebar's props. Only names change here; nothing is made up. */
import type { ListedChat, LinkState, Sessions } from "../../../shared/sessions/index.ts";
import type { Chat, ChatRef, MachineState, StartRequest } from "../sidebar";

/** What `onLink` said, as a machine's state. Undefined: the app is away, which says nothing about the desktop. */
export const machineState = (s: LinkState | "removed"): MachineState | undefined =>
  (s === "away" ? undefined : s === "opening" || s === "retrying" ? "connecting" : s);

/** `workspace` for a chat whose desktop didn't name one. */
export const sidebarChat = (c: ListedChat, workspace = "default"): Chat => ({
  machine: c.nodeId, id: c.id, workspace: c.workspace ?? workspace, project: c.project, title: c.title, at: c.at,
  ...(c.branch ? { branch: c.branch } : {}), ...(c.lane ? { lane: c.lane } : {}),
});

/** SidebarShell's `onStart`. Once the chat exists it resolves, also when the message may not have
 *  arrived: the chat then opens with the text as its draft, and says so.
 *
 *  `shownMode`: the permission mode the start sheet showed for this request, undefined when it
 *  showed none or didn't know. Unless the new chat has that very mode its first prompt isn't
 *  sent: the chat opens with it, and shows the mode above Send. */
export const startWith = (sessions: Sessions, shownMode?: (r: StartRequest) => string | undefined) => async (r: StartRequest): Promise<ChatRef> => {
  if (r.worktree) throw new Error("This app can't make a worktree yet. Choose the main checkout.");
  const got = await sessions.start({ nodeId: r.machine, project: r.project, text: r.text, shownMode: shownMode?.(r) });
  if (!got.ok) throw new Error(got.message);
  return { machine: r.machine, id: got.chatId };
};
