/**
 * Files that go with a prompt, a queued prompt or a message into a running turn.
 *
 * There is no upload of its own: the files travel inside the request as data URLs, so a
 * cut connection means the whole request again, and only a person may decide that. The
 * desktop drops what it can't decode without a word (_save_images in
 * bridge/miniapp/server.py), and its node port answers an oversized body by hanging up.
 * So everything is checked here, before a byte leaves.
 *
 * FILE_MAX_* are a desktop's defaults. Its owner can set others and no route tells us, so
 * a lower limit there still comes back as "invalid" with the desktop's own words.
 * contract/backend_check.py holds all of them against the bridge.
 */

/** Bytes in one file, before base64. */
export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_MAX_COUNT = 8;
/** The whole request as sent, base64 included. Eight files of 10 MB don't fit. */
export const BODY_MAX_BYTES = 64 * 1024 * 1024;

export interface Attachment {
  /** With its extension: the agent reads the file by this name. */
  name: string;
  /** "image/jpeg", "text/csv". Empty when the picker doesn't know. */
  mime: string;
  /** Plain base64: no line breaks, no "data:" in front. */
  base64: string;
}

/**
 * The name as the desktop will keep it. It allows A-Z a-z 0-9 . _ - and 80 characters, and
 * cuts from the end, so a long or non-Latin name would lose its extension there. Shorten the
 * front here instead. Show the person their own name; this one is what the agent sees.
 */
export function wireName(name: string): string {
  const own = name.split(/[\\/]/).at(-1) ?? "";
  const dot = /\.[A-Za-z0-9]{1,10}$/.exec(own)?.[0] ?? "";
  const stem = own.slice(0, own.length - dot.length).replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+|[._]+$/g, "");
  return (stem || "file").slice(0, 80 - dot.length) + dot;
}

export const toDataUrl = (f: Attachment): string =>
  `data:${/^[\w.+-]+\/[\w.+-]+$/.test(f.mime) ? f.mime : "application/octet-stream"};name=${encodeURIComponent(wireName(f.name))};base64,${f.base64}`;

const bytesIn = (b64: string): number => (b64.length / 4) * 3 - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
/** UTF-8 length, without a TextEncoder: not every runtime has one. */
function utf8(s: string): number {
  let n = 0;
  for (const c of s) { const p = c.codePointAt(0)!; n += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4; }
  return n;
}

/** Why these data URLs can't go with `body`, or null when they can. `body` is the request without them. */
export function refuseFiles(urls: readonly string[], body: unknown): string | null {
  if (urls.length > FILE_MAX_COUNT) return `at most ${FILE_MAX_COUNT} files at a time`;
  let size = utf8(JSON.stringify(body)) + 16;
  for (const [i, u] of urls.entries()) {
    const comma = u.indexOf(",");
    const b64 = u.slice(comma + 1);
    if (comma < 0 || !/^data:[^,]*;base64$/.test(u.slice(0, comma)) || b64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return `file ${i + 1} isn't readable`;
    if (bytesIn(b64) > FILE_MAX_BYTES) return `file ${i + 1} is over ${FILE_MAX_BYTES / 1024 / 1024} MB`;
    size += u.length + 3; // quotes and a comma; a data URL has nothing JSON escapes
  }
  return size > BODY_MAX_BYTES ? "too much at once: send fewer or smaller files" : null;
}

/** Whether a desktop hands the file back. It shows pictures and video only; draw the rest as a named chip. */
export const canReadBack = (path: string): boolean => /\.(png|jpe?g|webp|gif|webm|mp4|mov)$/i.test(path);
