/** What the screens say about the one move that stays on the desktop. Pure, so the checks read it too. */

/** Moving a chat to another worktree: the dashboard's own menu (App.tsx, a chat's right-click menu, MORE), and why the phone doesn't do it. */
export const WORKTREE_MOVE = {
  steps: [
    "Wait until no turn runs in the chat, and commit what you want to keep. Uncommitted work stays in the old folder.",
    "On the desktop, right-click the chat in the sidebar and choose More.",
    "Choose “Relocate to” with the branch of the worktree, or “Move to a new worktree”.",
  ],
  why: "The desktop doesn't check there whether a turn is running. And if the worktree is gone by then, it puts the chat in the project's main folder without saying so. This phone can't rule out either at the last moment, so it doesn't send this.",
} as const;
