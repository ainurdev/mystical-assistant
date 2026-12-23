// findmatch.ts: the words a search found, in text the chat draws in pieces.
import { EDGE, findSpans } from "./findmatch.ts";

const cut = (parts: string[], q: string) => findSpans(parts, q).map(({ from, to }) =>
  parts.map((p, i) => (i < from[0] || i > to[0] ? "" : p.slice(i === from[0] ? from[1] : 0, i === to[0] ? to[1] : p.length))).join("").replaceAll(EDGE, "/"));
const eq = (a: unknown, b: unknown, m: string) => console.assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)}`);

eq(cut(["Say Hello, HELLO."], "hello"), ["Hello", "HELLO"], "any case, every place");
eq(cut(["the ", "retry", " budget"], "The retry budget"), ["the retry budget"], "across bold");
eq(cut(["const ", "maxRetries", " = ", "3"], "maxretries = 3"), ["maxRetries = 3"], "across code's colours");
eq(cut(["one\n   two"], "one two"), ["one\n   two"], "whitespace runs");
eq(cut(["foo", EDGE, "bar foobar"], "foobar"), ["foobar"], "not glued over a block's edge");
eq(cut(["foo", EDGE, "bar"], "foo bar"), ["foo/bar"], "over an edge only when nothing else fits");
eq(cut(["the ", "foo", " flag"], "the `foo` flag"), ["the foo flag"], "typed as markdown, drawn without");
eq(cut(["a snake_case name"], "snake_case"), ["snake_case"], "a sign that is drawn is matched as it is");
eq(cut(["İstanbul and İzmir"], "izmir"), [], "no false place from a letter that grows");
eq(cut(["İİ needle"], "needle"), ["needle"], "a letter that grows shifts nothing");
eq(cut(["$& .* (x)"], ".* ("), [".* ("], "no pattern in the needle");
eq(cut(["abc"], "**"), [], "signs alone find nothing");
eq(cut(["abc"], "zzz"), [], "not there");
eq(findSpans(["aaaa"], "a", 2).length, 2, "capped");
