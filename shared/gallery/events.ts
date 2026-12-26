/**
 * The pictures in a turn, in the order they came, each with where it belongs and what is known of
 * it. Only what the desktop recorded: nothing is fetched, and nothing here is a permission.
 *
 * The desktop's lib/pictures.ts tells two kinds apart, and so does this: "shown" is what the agent
 * chose to show you, with a caption; "looked" is what a tool handed the agent.
 */
import type { Question, RunEvent, Turn } from "../node/index.ts";

/** Where the bytes are. */
export type Source =
  /** A path the desktop gave, to hand back to that desktop and nobody else. */
  | { from: "upload"; path: string }
  /** The address in `![…](…)`, as it was written. It may be anything. */
  | { from: "text"; address: string }
  /** On this phone, not sent or just sent. `read` gives plain base64, or null once it is gone. */
  | { from: "phone"; id: string; read: () => string | null };

export interface Picture {
  /** Its own in a chat. */
  key: string;
  /** The row or step it belongs to, by shared/sessions' keys: `<turn>:p`, or `<turn>:<event>`. */
  at: string;
  turn: string;
  kind: "sent" | "text" | "shown" | "looked" | "option" | "staged";
  /** Its file name, for a person. */
  name: string;
  caption?: string;
  tool?: string;
  /** By the desktop's clock, in seconds. */
  when?: number;
  /** In pixels, where the desktop wrote it down. */
  size?: { width: number; height: number };
  source: Source;
}
/** What a tray or a draft holds. */
export interface LocalPicture { id: string; name: string; mime: string; read: () => string | null }

const MEDIA = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|tiff?|svg|webm|mp4|mov|m4v)$/i;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? v as Record<string, unknown> : {});
const line = (s: string, max = 400): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** Without the folders, and without what the bridge puts before a name ("fig-1766650000000-0-", "2-"). */
const nameIn = (p: string): string => line((p.split(/[\\/]/).at(-1) ?? "").replace(/^(fig-\d+-\d+-|\d{1,2}-)(?=.)/, ""), 120) || "Picture";
function sizeAt(sizes: unknown, i: number): Picture["size"] {
  const s: unknown = Array.isArray(sizes) ? sizes[i] : null;
  if (!Array.isArray(s)) return undefined;
  const [width, height] = s as unknown[];
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : undefined;
}

/** `![alt](address)` outside code, as bridge/chat_images.py reads it. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
const EMBED = /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;
function embeds(text: string): { alt: string; address: string }[] {
  // Most text has none, and an answer is read again with every event of its turn.
  if (!text.includes("![")) return [];
  return [...text.replace(CODE, "").matchAll(EMBED)].map((m) => ({ alt: line(m[1] ?? "", 200), address: (m[2] ?? "").replace(/^<(.*)>$/, "$1").trim() }));
}

/** Pictures written into a message, an answer or a draft. */
export function textPictures(text: string, at: string, turn: string, when?: number): Picture[] {
  return embeds(text).map(({ alt, address }, i) => ({
    key: `${at}#t${i}`, at, turn, kind: "text", name: nameIn(address), when, source: { from: "text", address },
    // "image" is what the desktop's composer writes for every paste.
    ...(alt && alt !== "image" ? { caption: alt } : {}),
  }));
}

/** The pictures beside a question's options. The desktop copied them to its uploads (runner.py _adopt_preview_images). */
export function questionPictures(questions: readonly Question[], at: string, turn: string, when?: number): Picture[] {
  return questions.flatMap((q, qi) => (Array.isArray(q.options) ? q.options : []).flatMap((o, oi) => embeds(str(o.preview)).map(({ alt, address }, i): Picture => ({
    key: `${at}#q${qi}.${oi}.${i}`, at, turn, kind: "option", name: nameIn(address), when, source: { from: "upload", path: address },
    caption: line([str(o.label), alt].filter(Boolean).join(": ")),
  }))));
}

/** Pictures that wait on this phone, attached or pasted into the text. Give the tray's files; what isn't a picture is left out. */
export const stagedPictures = (files: readonly LocalPicture[], at = "staged"): Picture[] =>
  files.filter((f) => f.mime.startsWith("image/") || (!f.mime && MEDIA.test(f.name)))
    .map((f) => ({ key: `${at}#${f.id}`, at, turn: "", kind: "staged", name: nameIn(f.name), source: { from: "phone", id: f.id, read: f.read } }));

/**
 * The same list, read from this phone where it still has the picture. For pictures pasted into the
 * text: at "run" the desktop takes one and never gives it back. `find` by the address in the text.
 */
export const withLocal = (pictures: readonly Picture[], find: (address: string) => LocalPicture | null | undefined): Picture[] =>
  pictures.map((p) => {
    const mine = p.source.from === "text" ? find(p.source.address) : null;
    return mine ? { ...p, source: { from: "phone", id: mine.id, read: mine.read } } : p;
  });

/** Give it the very events foldTurn gets, or `at` won't meet its rows. Clips and other files a phone can't show are in it too, so they can say so. */
export function picturesOf(turn: Pick<Turn, "id" | "prompt" | "started" | "attachments">, events: readonly RunEvent[]): Picture[] {
  const out: Picture[] = [], calls = new Map<string, { at: string; name: string; summary: string }>();
  let said = "";
  const files = (paths: unknown, sizes: unknown, p: Omit<Picture, "key" | "name" | "source" | "size">, own = "") => {
    strs(paths).forEach((path, i) => {
      if (MEDIA.test(path)) out.push({ ...p, key: `${own || p.at}#${i}`, name: nameIn(path), size: sizeAt(sizes, i), source: { from: "upload", path } });
    });
  };
  const first = `${turn.id}:p`;
  files(turn.attachments, null, { at: first, turn: turn.id, kind: "sent", when: turn.started });
  out.push(...textPictures(turn.prompt, first, turn.id, turn.started));

  events.forEach((event, i) => {
    const e = event as Record<string, unknown>, at = `${turn.id}:${i}`, when = typeof e.at === "number" ? e.at : undefined;
    const base = { at, turn: turn.id, when };
    switch (event.type) {
      case "text": case "result": {
        const text = str(event.type === "text" ? e.text : e.result);
        // The last thing said comes a second time as the result.
        if (text.trim() !== said && !e.is_error) out.push(...textPictures(text, at, turn.id, when));
        if (text.trim()) said = text.trim();
        return;
      }
      case "steer":
        files(e.images, e.sizes, { ...base, kind: "sent" });
        out.push(...textPictures(str(e.text), at, turn.id, when));
        return;
      case "permission_resolved": case "question_answered":
        files(e.images, e.sizes, { ...base, kind: "sent" });
        return;
      case "question":
        out.push(...questionPictures(Array.isArray(e.questions) ? e.questions as Question[] : [], at, turn.id, when));
        return;
      case "tool":
        if (str(e.id)) calls.set(str(e.id), { at, name: str(e.name), summary: str(e.summary) });
        return;
      case "tool_done": {
        const call = calls.get(str(e.id)), tool = call?.name.split("__").at(-1) || undefined, shown = tool === "Attach" || tool === "Record";
        const caption = line(shown ? str(obj(e.clip).notes) : call?.summary ?? "");
        // Its key is this event's own: two calls may have had one id.
        files(e.images, e.sizes, { ...base, at: call?.at ?? at, kind: shown ? "shown" : "looked", tool, ...(caption ? { caption } : {}) }, at);
        return;
      }
      case "figure": {
        const from = out.length, caption = line(str(e.caption));
        files(e.images, e.sizes, { ...base, kind: "shown", ...(caption ? { caption } : {}) });
        if (e.kind === "compare" && out.length === from + 2) { out[from]!.name = "Before"; out[from + 1]!.name = "After"; }
        return;
      }
    }
  });
  return out;
}
