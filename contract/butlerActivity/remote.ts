/**
 * DEVELOPMENT ONLY. A Butler made on Studio whose turns run on Laptop, as both desktops answer a phone at cc07d702. All invented.
 *
 * It wraps the pretend link, so pairing, access and an unreachable machine stay the mock's own. What it adds, by field:
 *  - Studio's list row (`_session_brief`): `butler`, `node`, `node_session`. Its page's row is the stored one: `butler` and `node` as JSON text;
 *  - Laptop's `session/brief`, and `butler?session=&cards=` (dashboard/server.py, butler_activity.kept): inclusive, 200 at most, 404 for
 *    a chat that isn't a Butler's or not this phone's to read. It answers 200 for any other Butler's chat there too.
 */
import type { MockChat } from "../mock/desktop.ts";
import { IDS, type MockWorld } from "../mock/index.ts";
import type { RunEvent } from "../../shared/node/index.ts";
import { chatOf } from "./mock.ts";

export const R = { here: "b1".repeat(16), there: "b2".repeat(16), other: "b3".repeat(16), otherHere: "b4".repeat(16) } as const;
export interface Card { seq: number; turn: string; at: number; [k: string]: unknown }
export const card = (seq: number, more: object = {}): Card => ({ type: "butler_activity", id: `c${seq}`, action: "sent", n: 7, title: `Shelf ${seq}`, session: "PRIVATE-CHAT", project: "/PRIVATE-FOLDER", said: `Words ${seq}`, prompt: "PRIVATE-PROMPT", input: "PRIVATE-ARGS", seq, turn: "e".repeat(32), at: 1000 + seq, ...more });
interface There { origin: string; butler: boolean; cards: Card[]; mirror?: object }

export function remoteButler(world: MockWorld, events: RunEvent[], o: { title?: string; second?: string } = {}) {
  const S = IDS.studio, L = IDS.laptop, link = world.link, plain = link.request.bind(link), title = o.title ?? "Butler of the shelves";
  const now = {
    /** What Studio says: by its list and by the chat's page. Null: it runs on Studio. */
    list: { node: L as string, chat: R.there as string } as { node: string; chat: string } | null, page: { node: L as string, chat: R.there as string } as { node: string; chat: string } | null,
    /** Up to where Studio has them. */
    upto: 0,
    /** Another Butler in Studio's list that names a chat on Laptop. */
    second: null as string | null,
    there: { [R.there]: { origin: `node:${S}`, butler: true, cards: [] }, [R.other]: { origin: `node:${S}`, butler: true, cards: [card(1, { id: "o1", title: "OTHER-BUTLER" })] } } as Record<string, There>,
    /** Seconds Laptop's clock is ahead. */
    ahead: 0,
    /** Stands in for an answer of Laptop's cards, or waits before it. */
    cards: null as null | ((real: { status: number; body: unknown }) => unknown),
    asked: [] as string[],
  };
  const chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  const mine = chatOf(R.here, title, [{ prompt: "Fill the shelves", events }], 500), second = chatOf(R.otherHere, o.second ?? title, [{ prompt: "Another", events: [] }], 900);
  for (const c of [mine, second]) chats(S).set(c.chat.id, c);
  const row = (c: { id: string }) => {
    if (c.id === R.otherHere) return { ...c, butler: true, node: now.second ? L : "", ...(now.second ? { node_session: now.second } : {}) };
    return c.id === R.here ? { ...c, butler: true, node: now.list?.node ?? "", ...(now.list ? { node_project: "/shop", node_session: now.list.chat } : {}) } : c;
  };
  link.request = async (r) => {
    const path = r.path.replace("/node/api/", ""), q = (k: string) => new RegExp(`[?&]${k}=([^&]*)`).exec(path)?.[1] ?? "";
    if (r.nodeId === L) now.asked.push(path);
    if (r.nodeId === L && (path.startsWith("butler?") || path.startsWith("session/brief?"))) {
      const info = await plain({ nodeId: L, method: "GET", path: "/node/info" });
      if (info.status !== 200) return info;
      const admin = (info.body as { level: string }).level === "admin", c = now.there[q("session")];
      if (path.startsWith("session/brief?")) return !admin ? { status: 403, body: { error: "this device's access doesn't include that" } } : c ? { status: 200, body: { session: { id: q("session"), title: "Butler of the shelves", project: "/shop", updated: 1, archived: 0, device: null, team: null, origin: c.origin, butler: c.butler, ...(c.mirror ? { mirror: c.mirror } : {}) } } } : { status: 404, body: { error: "not found" } };
      const real = admin && c?.butler ? { status: 200, body: { cards: c.cards.filter((x) => x.seq >= Number(q("cards"))).slice(0, 200).map((x) => ({ ...x, at: x.at + now.ahead })), now: 2000 + now.ahead } } : { status: 404, body: { error: "not found" } };
      return (now.cards ? await now.cards(real) : real) as typeof real;
    }
    const got = await plain(r);
    if (r.nodeId !== S || got.status !== 200) return got;
    const body = got.body as { sessions?: { id: string }[]; session?: { id: string } };
    if (path === "sessions" || path.startsWith("sessions?")) return { ...got, body: { ...body, sessions: body.sessions!.map(row) } };
    if (path.startsWith(`sessions/${R.here}`)) return { ...got, body: { ...body, session: { ...body.session, butler: JSON.stringify({ since: 1, by: "you", ...(now.upto ? { cards: { [now.page?.chat ?? ""]: now.upto } } : {}) }), node: now.page ? JSON.stringify({ id: now.page.node, project: {}, remote: { [now.page.node]: now.page.chat } }) : null } } };
    return got;
  };
  return { now, chat: mine, title };
}
