/* What was said to an agent, to read: as Markdown, and as it was written when asked. Both are the same text, the one the
   caller may show, and neither has anything in it that can be pressed: a link is its words with its address, HTML is text
   and a picture is a word. The blocks are ../projectDocs' own and the text as written is ../eventRows'. */
import { memo, useMemo, useState } from "react";
import { View } from "react-native";
import type { Part } from "../../../shared/eventRows/index.ts";
import { pageOf, type Page } from "../../../shared/projectDocs/index.ts";
import { Long } from "../eventRows/EventRowView";
import { BlockView } from "../projectDocs/Markdown";
import { Button, Txt, useLook } from "../sidebar";

/** Laid out at once, and added with each press. */
const AT_ONCE = 60;
/** Whether it reads otherwise than it was written. Lines and paragraphs alone don't. More blocks than a page takes stays as written, to lose none. */
const formatted = (p: Page): boolean => p.blocks.some((b) => b.k !== "p" || b.spans.some((s) => s.b || s.i || s.code || s.to !== undefined || s.picture !== undefined) || b.spans.length > 1);

/** `part.text` has to be clean already: keys hidden, and none of what Mystical adds for the agent. */
export const SentText = memo(function SentText({ part }: { part: Part }) {
  const { c, theme } = useLook(), [raw, setRaw] = useState(false), [most, setMost] = useState(AT_ONCE);
  const page = useMemo(() => pageOf(part.text), [part.text]), other = !page.cut && formatted(page), left = page.blocks.length - most;
  return (
    <View style={{ gap: 6 }}>
      {(!!part.label || other) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Txt accessibilityRole="header" size={12.5} w="600" color={c.txd} style={{ flex: 1, minWidth: 100 }}>{part.label ?? ""}</Txt>
          {other && <Button label={raw ? "Formatted" : "Original"} onPress={() => setRaw(!raw)} />}
        </View>
      )}
      {raw || !other ? <Long part={{ ...part, label: undefined }} /> : (
        <>
          <View style={{ gap: 9, paddingHorizontal: 10, paddingVertical: 8, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
            {page.blocks.slice(0, most).map((b, i) => <BlockView key={i} block={b} />)}
          </View>
          {left > 0 && <Button label={`Show more, ${left.toLocaleString("en-US")} ${left === 1 ? "part" : "parts"} left`} onPress={() => setMost(most + 2 * AT_ONCE)} />}
          {left <= 0 && part.cut && <Txt size={13} color={c.txd}>The rest isn't on this phone. The desktop has all of it.</Txt>}
        </>
      )}
    </View>
  );
});
