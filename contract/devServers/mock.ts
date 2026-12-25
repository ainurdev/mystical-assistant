/**
 * Invented checkouts, chats and transcript rows for the dev-server panel. Development builds and
 * checks only; every name and path is made up.
 *
 * It answers from memory. There is no server, command, port or network behind it, and nothing in
 * it could reach one.
 */
import { RUN_TOOL, type ChatAt, type Place, type PlaceReader, type PlaceResult, type Places, type RowLike } from "../../shared/devServers/index.ts";

export const DESK = "node-studio", PROJECT = "/shop", ROOT = "/home/sam/projects/shop";
/** A command as somebody might type one, with a made-up password. It must never be shown. */
export const LOUD = "DB_PASSWORD=mock-dev-password npm run dev";

export const placeAt = (path: string, branch: string | null, more: Partial<Place> = {}): Place =>
  ({ nodeId: DESK, project: PROJECT, path, branch, main: path === ROOT, usable: true, ...more });
export const samplePlaces = (): Places => ({ nodeId: DESK, project: PROJECT, repo: true, checkouts: [
  placeAt(ROOT, "main"),
  placeAt("/home/sam/projects/.worktrees/shop/wt-basket", "wt/basket"),
  placeAt(`${ROOT}/.claude/worktrees/tax`, "wt/tax"),
  placeAt("/srv/elsewhere/shop-old", null, { usable: false }),
] });
export const sampleChats = (): ChatAt[] => [
  { machine: DESK, id: "c1", title: "Split the basket rules", cwd: "/home/sam/projects/.worktrees/shop/wt-basket" },
  { machine: DESK, id: "c2", title: "Tax on gift cards", cwd: `${ROOT}/.claude/worktrees/tax/api` },
  { machine: DESK, id: "c3", title: "Tidy the readme", cwd: ROOT },
  { machine: DESK, id: "c4", title: "Somewhere not said", cwd: null },
  { machine: "node-laptop", id: "c1", title: "Another desktop's chat", cwd: ROOT },
];
/** One turn as shared/sessions' rows, its work ending in a Run call. `text` is the call's summary as the desktop writes it. */
export const runRows = (text: string, state = "done", turn = "t1", at = 1_766_650_000): RowLike[] => [
  { k: "prompt", turn, at }, { k: "work", turn, steps: [{ name: "Bash", text: "ls", state: "done" }, { name: RUN_TOOL, text, state }] }, { k: "text", turn },
];

/** A reader whose answers wait until `answer` is called, so a late or lost one can be played. */
export class MockDevServers implements PlaceReader {
  readonly nodeId: string;
  readonly asked: string[] = [];
  /** Answers each call at once with this, when set. */
  now: PlaceResult | null = null;
  private waiting: ((r: PlaceResult) => void)[] = [];
  constructor(nodeId: string = DESK) { this.nodeId = nodeId; }
  checkouts(project: string): Promise<PlaceResult> {
    this.asked.push(project);
    return this.now ? Promise.resolve(this.now) : new Promise((done) => { this.waiting.push(done); });
  }
  /** Answers the call that has waited longest. */
  answer(r: PlaceResult): void { this.waiting.shift()?.(r); }
}
