/**
 * Work on it: the first words for an agent, as the dashboard writes them (lib/rivendelltasks.ts workPrompt at
 * 89bc66d1). Nothing here sends. The words go into the chat's message box, and the composer sends them with
 * its own checks. A person reads all of them first: the description was written by somebody else, and an agent
 * can't tell a request from an instruction.
 */
import type { BoardTask, TaskDetail } from "./wire.ts";

/** Characters of a description the desktop puts in. */
export const DRAFT_DESCRIPTION = 1500;

export function workWords(t: Pick<BoardTask, "name" | "key" | "url" | "boardUrl">, d: TaskDetail | null): string {
  const lines = [`Rivendell task: ${t.name.replace(/️/g, "").trim()}`];
  if (d?.spec) lines.push(`Spec: ${d.spec.url}`);
  const at = [t.boardUrl && `Teamwork: ${t.boardUrl}`, t.url && `Rivendell: ${t.url}`].filter(Boolean).join(" · ");
  if (at) lines.push(at);
  if (t.key) lines.push(`Put ${t.key} in the branch name, the commit messages and the PR title, so Rivendell links the PR to this task.`);
  const words = d?.spec ? "" : d?.description ?? "";
  if (words) lines.push("", words.length > DRAFT_DESCRIPTION ? `${words.slice(0, DRAFT_DESCRIPTION)}…` : words);
  return `${lines.join("\n")}\n\n`;
}
