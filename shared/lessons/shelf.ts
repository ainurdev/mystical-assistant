/**
 * Where a project's lessons are, for a person to read them there. The phone asks for none of their names and none of
 * their text.
 *
 * Why (the desktop at 89bc66d1): a lesson is a file in `.mystical/learn/`, and that name, a folder above it or the project
 * itself can be a link to something else. No route says so before it follows one. `learn` never says it. `files/tree`
 * lists a link as it lists a file, and sends the names git ignores in the whole project along. `files/read` says which file it opened only
 * together with its text, doesn't say in which project folder, and opens every `.editorconfig` on the way, links too. What the
 * phone throws away has already been read there and sent. contract/lessons/README.md has the rest, and the one
 * answer that would change this.
 */
import type { Place } from "./client.ts";

export const projectName = (project: string): string => project.split("/").filter(Boolean).pop() ?? project;
export const whyThere = (desktop: string): string =>
  `This phone asks for no lesson, not even its name. A lesson can be a link to a file that has nothing to do with the project, and this version of ${desktop} can't say so before it sends it.`;
/** The steps on the desktop. */
export const stepsThere = (p: Place): string[] =>
  p.why === "elsewhere" ? ["This chat runs on another machine. Its lessons are there."]
    : p.why === "theirs" ? ["This chat is a teammate's. It belongs to none of your projects."]
      : [
        p.project ? `On ${p.desktop}, open this chat and then its Learn tab. It has the lessons of ${projectName(p.project)}.` : `${p.desktop} doesn't say which project this chat belongs to. Open the chat there to see it.`,
        ...(p.apart ? ["This chat works in a worktree. Lessons about it are written there, and the Learn tab doesn't show them."] : []),
        "Lessons of every project are in the same tab. If new ones are switched off for a project, the ones it has stay there to read.",
      ];
