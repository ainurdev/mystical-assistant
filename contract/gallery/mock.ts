/**
 * Pictures on the mock desktops of contract/mock. DEVELOPMENT AND TESTS ONLY: no release may hold
 * `createGalleryDemo`, `MockGallery` or "Reading list, sorted".
 *
 * `addGallery(world)` stands in front of each desktop's `handle`, as addProfiles does, and gives
 * Studio's reading list a turn with one of everything. Who is let in stays the mock desktop's own.
 * The rules are read off 89bc66d1 (dashboard/server.py, multi_api.image_file, chat_images.resolve),
 * and gallery.check.ts holds them to what the real handlers answered: answers.json here, and
 * contract/answers.json for `attachment`.
 */
import type { RunEvent, StoredEvent, Turn } from "../../shared/node/index.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";
import { heads, samplePng } from "./samples.ts";

const UP = "/home/you/work/.bridge_uploads", MB = 1024 * 1024;
const no = (status: number, error: string): Reply => ({ status, body: { error } });
interface File { mime: string; make: () => string }

export class MockGallery {
  readonly desktop: MockDesktop;
  /** Uploads by path, and the project's own pictures by their address. */
  readonly files = new Map<string, File>();
  /** Everything asked for, by path or address. */
  readonly asked: string[] = [];
  /** SYSTEM ▸ Send images there. */
  mode: "attachment" | "inline" = "attachment";
  private made = 0;
  private readonly inner: MockDesktop["handle"];

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      if (sub === "chat-images" || sub === "chat-images/upload") return this.sendImages(from, method, sub, sent) ?? inner(from, method, path, sent);
      if (method !== "GET" || (sub !== "attachment" && sub !== "chat-images/file")) return inner(from, method, path, sent);
      const gate = inner(from, "GET", "/node/info", undefined), device = desktop.device;
      if (gate.status !== 200 || !device) return gate;
      const q = (k: string) => decodeURIComponent(search.split("&").find((p) => p.startsWith(`${k}=`))?.slice(k.length + 1) ?? "");
      const at = q("path"), f = this.files.get(at);
      this.asked.push(at);
      if (sub === "attachment") {
        if (!f) return inner(from, method, path, sent);
        const chat = this.chats.find((c) => c.turns.some((t) => at.startsWith(`${UP}/${t.id}/`)));
        return chat && this.owns(chat) ? this.give(f) : no(404, "not found");
      }
      if (device.level !== "admin") return no(403, `this device's access (${device.level}) doesn't include that`);
      return f && !at.startsWith(UP) && desktop.experimental && this.chats.some((c) => c.chat.id === q("session")) ? this.give(f) : no(404, "not found");
    };
  }

  private sendImages(from: Parameters<MockDesktop["handle"]>[0], method: string, sub: string, sent: unknown): Reply | null {
    const d = this.desktop, gate = this.inner(from, "GET", "/node/info", undefined), device = d.device;
    if (gate.status !== 200 || !device) return gate;
    if (sub === "chat-images") {
      if (method !== "GET") return null;
      return device.level === "admin" ? { status: 200, body: { mode: d.experimental ? this.mode : "attachment", shown: "chat" } } : no(403, `this device's access (${device.level}) doesn't include that`);
    }
    if (method !== "POST") return null;
    const b = (sent ?? {}) as { session_id?: string; name?: string; data?: string }, chat = this.chats.find((c) => c.chat.id === b.session_id);
    if (!chat || !this.owns(chat)) return no(403, "upload into a session this device runs");
    if (!d.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
    const [, mime = "", base64 = ""] = /^data:([^;,]*)[^,]*,(.*)$/s.exec(b.data ?? "") ?? [];
    if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) return no(400, `${mime || "That file"} can't go in the chat. It can still be attached.`);
    let path = `.mystical/images/${b.name ?? `2026-12-25_09-00-00-${++this.made}.png`}`;
    if (this.files.has(path) && this.files.get(path)!.make() !== base64) path = `.mystical/images/2026-12-25_09-00-00-${++this.made}.png`;
    this.files.set(path, { mime, make: () => base64 });
    return { status: 200, body: { path, markdown: `![image](${path})` } };
  }

  private get chats(): MockChat[] { return [...this.desktop["chats"].values()]; }
  private owns(c: MockChat): boolean { return this.desktop["owns"](c); }
  private give(f: File): Reply { return { status: 200, body: null, bytes: { contentType: f.mime, base64: f.make() } }; }

  /** A finished turn at the desktop. `events` gets the folder its files go in. */
  turn(chatId: string, prompt: string, events: (folder: string) => RunEvent[], attachments: (folder: string) => string[] = () => []): string {
    const c = this.desktop["chats"].get(chatId);
    if (!c) throw new Error(`no chat ${chatId}`);
    const id = (++this.made).toString(16).padStart(32, "9a11e"), at = Math.max(c.chat.updated, ...c.events.map((e) => e.at)) + 60, folder = `${UP}/${id}`;
    const row: Turn = { id, seq: c.turns.length, prompt, status: "done", started: at, elapsed: 30, cost: 0, sent_by: null, attachments: attachments(folder) };
    c.turns.push(row);
    const first = Math.max(-1, ...c.events.map((e) => e.seq)) + 1;
    events(folder).forEach((e, i) => c.events.push({ ...e, seq: first + i, turn_id: id, at: at + i + 1 } as StoredEvent));
    c.chat.updated = at + 30;
    return id;
  }
  png(path: string, w: number, h: number, seed: number): string { this.files.set(path, { mime: "image/png", make: () => samplePng(w, h, seed) }); return path; }
  /** One more screenshot, while somebody has the chat open. */
  another(chatId: string): string {
    const n = this.made + 1;
    return this.turn(chatId, "Look once more", (f) => [
      { type: "tool", id: "s", name: "mcp__verify__Screenshot", summary: "The list again" },
      { type: "tool_done", id: "s", ms: 700, images: [this.png(`${f}/shot-${n}.png`, 720, 480, n)], sizes: [[720, 480]] } as RunEvent,
      { type: "result", result: "Still in order.", cost: 0, elapsed: 5 }]);
  }

  /** One of everything the gallery knows, and of everything it won't show. */
  fill(chatId: string): string {
    this.png(".mystical/images/2026-12-25_08-00-00.png", 640, 400, 9);
    return this.turn(chatId, "Make the list look like this\n\n![image](.mystical/images/2026-12-25_08-00-00.png)", (f) => {
      this.files.set(`${f}/fake.png`, { mime: "image/png", make: () => "bm90IGEgcGljdHVyZSBhdCBhbGw=" });
      this.files.set(`${f}/bomb.png`, { mime: "image/png", make: () => heads.png(40000, 40000) });
      this.files.set(`${f}/heavy.png`, { mime: "image/png", make: () => "A".repeat(16 * MB) });
      this.files.set(`${f}/page.png`, { mime: "text/html", make: () => "PGgxPkhpPC9oMT4=" });
      return [
        { type: "tool", id: "a", name: "mcp__verify__Screenshot", summary: "The list before" },
        { type: "tool_done", id: "a", ms: 900, images: [this.png(`${f}/list-wide.png`, 1080, 720, 2), this.png(`${f}/list-tall.png`, 480, 1600, 3)], sizes: [[1080, 720], [480, 1600]] },
        { type: "tool", id: "b", name: "Read", summary: "Pictures that can't be shown" },
        { type: "tool_done", id: "b", ms: 20, images: [`${f}/fake.png`, `${f}/bomb.png`, `${f}/heavy.png`, `${f}/page.png`, `${f}/gone.png`, `${f}/logo.svg`, `${f}/walk.webm`, `node:${"8".repeat(32)}:/up/x/there.png`] },
        { type: "figure", kind: "compare", images: [this.png(`${f}/fig-1766649600000-0-before.png`, 600, 400, 4), this.png(`${f}/fig-1766649600000-1-after.png`, 600, 400, 5)], caption: "Reading list, sorted: before and after", sizes: [[600, 400], [600, 400]] },
        { type: "result", result: "Done. ![The list](.mystical/images/2026-12-25_08-00-00.png) and ![badge](https://pictures.example.com/badge.png)", cost: 0, elapsed: 30 },
      ] as RunEvent[];
    }, (f) => [this.png(`${f}/1-sketch.png`, 800, 600, 1)]);
  }
}

/** Studio's reading list gets the pictures; every desktop can serve some. */
export function addGallery(world: MockWorld): Map<string, MockGallery> {
  const all = new Map([...world.desktops].map(([id, d]) => [id, new MockGallery(d)]));
  all.get(IDS.studio)?.fill(IDS.shortChat);
  return all;
}

export function createGalleryDemo(o: MockWorldOptions = {}): { world: MockWorld; galleries: Map<string, MockGallery> } {
  const world = createDemoWorld({ paired: ["studio", "laptop", "attic"], ...o });
  return { world, galleries: addGallery(world) };
}
