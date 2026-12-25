/**
 * The kinds of job, with what each may do on the desktop: bridge/rivendell.py `_run_accepted`
 * and `_apply_policy` at 89bc66d1. The words are the dashboard's (web/src/lib/jobs.ts).
 *
 * `access` "all" is bypassPermissions: every tool, and no question before one is used. "either"
 * is an implementation, which runs locked when Rivendell says its task came from a client's
 * words. The desktop learns that only when it claims the job, so a waiting one can't say.
 * A kind that isn't here is a newer desktop's: nothing is claimed about it.
 */
export interface Kind {
  name: string;
  does: string;
  access: "all" | "either" | "none";
  /** Starts by itself also while its connection is busy. */
  always?: true;
}

const KINDS: Readonly<Record<string, Kind>> = {
  review: { name: "Review", access: "all", does: "Reviews a pull request and sends Rivendell the review. It works in that repository's checkout, or in a general folder when there is none." },
  impl: { name: "Implement", access: "either", does: "Writes the code for a task, and can push a branch and open a pull request. Then the desktop watches the checks and can start the agent again on red ones. It also puts before and after pictures on the pull request and the task, under links that anyone can open." },
  conflict: { name: "Conflicts", access: "all", does: "Merges the base branch into a pull request, resolves the conflicts, runs the tests and pushes." },
  "design-build": { name: "Design build", access: "all", does: "Builds a design's page in the repository's checkout. The desktop sends that page to Rivendell." },
  "code-wiki": { name: "Code wiki", access: "all", does: "Reads the code, then writes the project's wiki pages in Rivendell or answers a question." },
  todolist: { name: "Todo list", access: "all", does: "Proposes a project's tasks, or puts them in order, and sends that to Rivendell." },
  taskdesc: { name: "Task description", access: "all", does: "Writes a task's description. Rivendell puts it on the task." },
  changelog: { name: "Changelog", access: "all", does: "Writes a project's changelog and sends it to Rivendell." },
  news: { name: "Newspaper", access: "all", does: "Writes a day's newspaper and sends it to Rivendell." },
  deck: { name: "Deck", access: "all", does: "Drafts slides and sends them to Rivendell." },
  video: { name: "Video", access: "all", does: "Downloads a recording to the desktop and transcribes it there. The text and pictures of the screen go to Claude and to Rivendell." },
  "meeting-notes": { name: "Meeting notes", access: "none", does: "Writes a meeting's notes from its text or recording. A recording is transcribed on the desktop. The notes go to Rivendell." },
  "project-summary": { name: "Project summary", access: "none", does: "Sums up what happened in a project and sends that to Rivendell." },
  "meeting-brief": { name: "Meeting brief", access: "none", always: true, does: "Prepares a meeting and sends the brief to Rivendell." },
  "spec-draft": { name: "Spec", access: "none", does: "Drafts a spec for a board, has it read once more, and sends it to Rivendell." },
  "feedback-triage": { name: "Feedback triage", access: "none", does: "Sorts a project's feedback and sends that to Rivendell." },
  "client-health": { name: "Client health", access: "none", always: true, does: "Scores how a client is doing and sends that to Rivendell." },
  "feedback-translation": { name: "Feedback translation", access: "none", always: true, does: "Puts a client's words into English and sends them to Rivendell." },
  "feedback-retest": { name: "Feedback retest", access: "none", always: true, does: "Checks whether a fix answers a client's feedback, and sends that to Rivendell." },
  // Not in the desktop's own queue list. It belongs to sharing a Mac (TEAM-09).
  "device-run": { name: "Test on this Mac", access: "all", does: "A teammate's test on this shared Mac, as a separate user there. It is watched and stopped on the desktop." },
};

export const KNOWN_KINDS: readonly string[] = Object.keys(KINDS);
export const kindOf = (kind: string | null): Kind | null => (kind !== null && Object.hasOwn(KINDS, kind) ? KINDS[kind]! : null);
export function kindName(kind: string | null, step: string | null = null): string {
  if (kind === "todolist" && step === "recommendations") return "Recommendations";
  return kindOf(kind)?.name ?? (kind ? "A newer kind of job" : "Rivendell job");
}
