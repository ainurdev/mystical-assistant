/* What the sidebar draws and what it asks for. The app's data layer fills these from each paired
   desktop's answers; nothing in this folder fetches, stores or caches.

   Every id is the desktop's own, so an id means nothing without its machine: two desktops both
   have a workspace "default" and may both have a project "/api". That is why each record carries
   `machine`, and why `workspace` is always read together with it. A record whose machine isn't in
   `machines` is never drawn, so a desktop that was unpaired takes its chats with it. */
import type { ImageSourcePropType } from "react-native";

/** Seconds since the epoch, as the desktop sends them. */
export type Seconds = number;

export type MachineState =
  | "online"
  | "connecting"   // was reached before, trying again
  | "offline"      // doesn't answer
  | "removed"      // it unpaired this phone
  | "unknown";     // not asked yet

/** A paired desktop. */
export interface Machine {
  id: string;
  name: string;
  kind?: "desktop" | "server" | "laptop";
  state: MachineState;
  /** The one address this phone uses for it. */
  via?: "lan" | "tailscale" | "cloudflare";
  /** What is wrong, when it isn't plain silence: "Another machine answers at its address". */
  trouble?: string;
  /** When it last answered: how old what is on screen may be. */
  seen?: Seconds;
  /** Its workspaces, in its order. Empty reads as one, "Default". */
  workspaces: Workspace[];
  /** The one that desktop was on last; the phone opens there until you pick another. */
  workspace?: string;
  /** Which chats `data.chats` can hold: every one, or only those this phone started. A phone at
   *  "run" is refused the desktop's list, so the sidebar says that instead of showing a short
   *  list as if it were all (shared/node rights.readChats). Leave out until its level is known. */
  lists?: "all" | "own";
  /** False when this phone's access there doesn't include starting a chat. */
  canStart?: boolean;
  /** False when a new chat can't get a worktree there: this app has no way to make one yet. */
  canWorktree?: boolean;
}

export interface Workspace { id: string; name: string; image?: ImageSourcePropType }

export interface Project {
  machine: string;
  workspace: string;
  id: string;                       // its key on that desktop
  name: string;
  /** Its own colour, "#rrggbb" or a theme's ink, "var(--acc)"; without one it wears one of the theme's. */
  color?: string;
  logo?: ImageSourcePropType;
  /** A place to talk ("General chat"): a folder of that desktop's own, with no repository. A chat
   *  works in it and nowhere else, so there is no worktree to offer. Known by where that desktop
   *  keeps those folders (ProjectInfo.kind), never by a name. */
  talk?: true;
}

/** The desktop's lanes (dashboard lib/lanes.ts). */
export type Lane = "ask" | "work" | "watch" | "wait" | "parked" | "done" | "idle";

export interface ChatRef { machine: string; id: string }

export interface Chat extends ChatRef {
  /** As the desktop resolved it. Leave out the chats and projects it resolves to "hidden". */
  workspace: string;
  project: string;                  // Project.id on the same machine
  title: string;
  branch?: string;
  /** Leave out when this phone may not see which chats are busy (below "admin", for chats it
   *  didn't start: shared/node rights.seeRunning). It then lists as not known, never as idle. */
  lane?: Lane;
  /** How its newest turn ended, when not well. */
  ended?: "failed" | "interrupted";
  /** When you last asked it something. */
  at: Seconds;
  starred?: boolean;
  /** The Butler's task it was made for: that Butler's chat id there, and the task's number. `of`: that
   *  Butler's name, only while its own chat is one you can see on the same desktop. */
  task?: { butler: string; n: number; of?: string };
  /** It is a Butler, pinned or not. */
  butler?: { name: string };
  /** The plugin that started it, as its heading ("Rivendell jobs"). It lists under Plugins only. */
  plugin?: string;
  /** An editor or a terminal on its desktop was at it, as that desktop said at `read`. Left out: it didn't say so. */
  editor?: { state: "working" | "recent"; read: Seconds };
}

/** A Butler pinned to the top of the sidebar. */
export interface ButlerPin extends ChatRef {
  workspace: string;
  project: string;
  name: string;
  line: string;                     // how it stands, in its own words
  needs: number;                    // tasks waiting on you
  state: "idle" | "work" | "ask";
}

export interface SidebarData {
  machines: Machine[];
  projects: Project[];
  chats: Chat[];
  butlers: ButlerPin[];
  /** Older chats of Butlers' tasks. In no list, count or search: only a card that names one leads there. */
  oldTasks?: Chat[];
  /** Nothing has been read yet, not even a saved copy. */
  loading?: boolean;
}

/** Where in a chat to land: the message a search hit names. */
export interface Target { turn: string; seq: number | null; q: string }

/** A chat to show. `title` covers one the lists don't have yet, such as a chat just started. */
export interface OpenChat extends ChatRef { title?: string; project?: string; target?: Target }

/** What the desktops' transcripts say about a search. */
export interface TranscriptResult {
  /** The words it answers. A late answer to an older search is left out. */
  query: string;
  loading: boolean;
  hits: TranscriptHit[];
  /** Names of the desktops that couldn't be searched. */
  missed?: string[];
}
export interface TranscriptHit extends ChatRef {
  workspace: string; project: string; title: string; at: Seconds;
  snippet: string;
  turn?: string; seq?: number | null;
  /** This phone can't tell what the chat is: draw `title` as it is here, and open nothing. */
  opens?: false;
  /** `snippet` is an answer's words, and holds only as long as an open chat proves them: TranscriptSearch.check. */
  proven?: true;
}

/** Which chats a search covers. `machine` null: every desktop, every workspace. */
export interface Scope { machine: string | null; workspace: string | null }

export interface StartRequest {
  machine: string;
  workspace: string;
  project: string;
  /** A new worktree on its own branch, or the project's main checkout. Never true for a place to talk. */
  worktree: boolean;
  text: string;
}

export type Tab = "attention" | "projects" | "plugins" | "recent";
export type ProjectOrder = "recent" | "alpha" | "biggest";

/** How you left the sidebar. Plain JSON: the app keeps it and hands it back (`toPrefs`). */
export interface SidebarPrefs {
  machine: string | null;
  /** The workspace picked on each desktop, by machine id. */
  workspaces: Record<string, string>;
  tab: Tab;
  order: ProjectOrder;
  showProject: boolean;
  showBranch: boolean;
  /** The long lanes, folded until opened. */
  openLanes: ("idle" | "unknown")[];
  /** Folded projects, by `keyOf`. */
  shut: string[];
}
