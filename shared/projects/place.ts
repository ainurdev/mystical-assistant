/**
 * Where a new chat works, settled before anything is said in it.
 *
 * `placeChat` ends in one of two ways: an empty chat in exactly the checkout that was asked
 * for, or no chat and a reason. It never settles for another folder: a worktree that is gone,
 * moved to another branch or couldn't be made stops the start. It sends no prompt; the chat's
 * row says which permission mode it has, and whoever sends decides on that.
 */
import { branchFor, type Checkout, type ProjectProblem, type ProjectsClient } from "./client.ts";
import type { PlacedChat } from "./wire.ts";

export type Where =
  /** The project's own folder, beside whatever else works there. */
  | { k: "main" }
  /** A new worktree. Without `branch` one is made up from `text`; without `from` it starts at the main checkout's branch. */
  | { k: "new"; text: string; branch?: string; from?: string }
  /** This one, as the person picked it. */
  | { k: "checkout"; checkout: Checkout };

export type Placed =
  | { ok: true; chat: PlacedChat; checkout: Checkout | null; mode: string | null }
  /**
   * No chat to send in. `made`: a worktree this call did make before it stopped. Offer it, as
   * {k: "checkout"}; asking for a new one again would make a second.
   */
  | { ok: false; problem: ProjectProblem; made?: Checkout };

export async function placeChat(client: ProjectsClient, project: string, where: Where): Promise<Placed> {
  let checkout: Checkout | null = null, made: Checkout | undefined;
  if (where.k !== "main") {
    if (where.k === "checkout" && (where.checkout.nodeId !== client.nodeId || where.checkout.project !== project)) {
      return { ok: false, problem: { kind: "invalid", message: "that worktree belongs to another desktop or project" } };
    }
    const now = await client.checkouts(project);
    if (!now.ok) return now;
    if (where.k === "checkout") {
      const { path, branch } = where.checkout, there = now.value.checkouts.find((c) => c.path === path);
      if (!there) return { ok: false, problem: { kind: "stale", message: "That worktree isn't there any more. Pick another place." } };
      if (there.branch !== branch) return { ok: false, problem: { kind: "stale", message: `That worktree is on ${there.branch ?? "no branch"} now, not on ${branch ?? "no branch"}. Pick again.` } };
      checkout = there;
    } else {
      const got = await client.createWorktree({ project, create: true, branch: where.branch ?? branchFor(where.text, now.value.branches), from: where.from ?? now.value.current });
      if (!got.ok) return got;
      checkout = made = got.value.checkout;
    }
  }
  const got = await client.createChatIn(project, checkout);
  if (!got.ok) return { ...got, ...(made ? { made } : {}) };
  return { ok: true, chat: got.value, checkout, mode: got.value.permission_mode ?? null };
}
