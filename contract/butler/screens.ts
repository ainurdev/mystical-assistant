/**
 * DEVELOPMENT AND TESTS ONLY. The app's own screens (contract/navigation/app.ts says what is pretend), up to the board of Harbor release.
 * It draws React Native, so its types are checked with the checks that use it (mobile/tsconfig.checks.json).
 */
import type { TestContext } from "node:test";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { addAttempts } from "./attempts.ts";
import { withButlers } from "./index.ts";

const S = IDS.studio;
/** `older`: a desktop whose board names no attempts. `before`: changes a part of the phone before anything is drawn. */
export async function openBoard(t: TestContext, older = false, before?: (x: ReturnType<typeof createAppHarness>) => void) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  world.desktop(S).experimental = true;
  const specs = [S, IDS.laptop].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]);
  for (const d of specs) for (const c of d.chats) chats(d.id).set(c.chat.id, c);
  const { studio } = live(world), attempts = older ? null : addAttempts(world, S), x = createAppHarness(world); t.after(() => x.end()); before?.(x);
  const calm = async (ms = 60) => { await new Promise<void>((ok) => { setTimeout(ok, ms); }); await x.settle(); };
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/Harbor release/), "the lists");
  await x.tap(/Harbor release/); await x.until(() => x.has("About this chat"), "the chat"); await calm(); await x.tap("About this chat"); await x.until(() => x.has("Butler"), "the tabs"); await x.tap("Butler");
  return { ...x, studio, attempts: attempts!, calm };
}
