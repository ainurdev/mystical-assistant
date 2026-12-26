/**
 * Just enough Markdown for an agent's answer: headings, paragraphs, lists, quotes, code,
 * tables as plain text, and bold, code and links inside a line. What it doesn't know stays
 * readable as typed. Pictures and HTML are never loaded or run: they stay text.
 */
export type Span = { t: "text" | "bold" | "italic" | "code"; text: string } | { t: "link"; text: string; url: string };
export type Block =
  | { t: "p"; spans: Span[] }
  | { t: "h"; level: number; spans: Span[] }
  | { t: "li"; mark: string; depth: number; spans: Span[] }
  | { t: "quote"; spans: Span[] }
  | { t: "code"; text: string }
  | { t: "rule" };

const INLINE = /`([^`\n]+)`|\*\*([^*\n](?:[^\n]*?[^*\n])?)\*\*|(?<![\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\w*])|(?<!!)\[((?!!\[)[^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function spansOf(line: string): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    if (m.index > at) out.push({ t: "text", text: line.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ t: "code", text: m[1] });
    else if (m[2] !== undefined) out.push({ t: "bold", text: m[2] });
    else if (m[3] !== undefined) out.push({ t: "italic", text: m[3] });
    else out.push({ t: "link", text: m[4] ?? "", url: m[5] ?? "" });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ t: "text", text: line.slice(at) });
  return out;
}

export function blocksOf(text: string): Block[] {
  const out: Block[] = [], lines = text.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  const end = () => { if (para.length) out.push({ t: "p", spans: spansOf(para.join("\n")) }); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      end();
      const code: string[] = [];
      while (++i < lines.length && !(lines[i] ?? "").trim().startsWith(fence)) code.push(lines[i] ?? "");
      out.push({ t: "code", text: code.join("\n") });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      end();
      const rows = [line.trim()];
      while (/^\s*\|.*\|\s*$/.test(lines[i + 1] ?? "")) rows.push((lines[++i] ?? "").trim());
      out.push({ t: "code", text: rows.join("\n") });
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line), li = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line), q = /^\s*>\s?(.*)$/.exec(line);
    if (!line.trim()) end();
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { end(); out.push({ t: "rule" }); }
    else if (h) { end(); out.push({ t: "h", level: h[1]?.length ?? 1, spans: spansOf(h[2] ?? "") }); }
    else if (li) {
      end();
      const mark = li[2] ?? "-";
      out.push({ t: "li", mark: /\d/.test(mark) ? mark : "•", depth: Math.min(3, Math.floor((li[1] ?? "").length / 2)), spans: spansOf(li[3] ?? "") });
    } else if (q) { end(); out.push({ t: "quote", spans: spansOf(q[1] ?? "") }); }
    else {
      // An indented line under a list item belongs to it.
      const last = out.at(-1);
      if (!para.length && last?.t === "li" && /^\s{2,}/.test(line) && (lines[i - 1] ?? "").trim()) last.spans.push({ t: "text", text: "\n" }, ...spansOf(line.trim()));
      else para.push(line);
    }
  }
  end();
  return out;
}
