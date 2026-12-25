/* The Usage tab's small pieces. Each row is one stop for a screen reader and says everything it
   shows; bars and squares are for the eye only, so nothing is told by colour or length alone. */
import type { ReactNode } from "react";
import { View } from "react-native";
import { mix } from "../../../shared/themes";
import { DAYS, sayUsageProblem, some, span, spokenSpan, worthAgain, type Tone, type UsageProblem, type Week } from "../../../shared/usage/index.ts";
import { Button, Label, Tap, Txt, useLook } from "../sidebar";

export function Section({ title, scope, children }: { title: string; scope: string; children: ReactNode }) {
  const { c } = useLook();
  return (
    <View style={{ gap: 8 }}>
      <View><Label>{title}</Label><Txt size={13} color={c.txm} style={{ marginTop: -5, paddingHorizontal: 2 }}>{scope}</Txt></View>
      {children}
    </View>
  );
}

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | Tone; say?: boolean }) {
  const { c } = useLook();
  return (
    <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined}
      accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingHorizontal: 2 }}>{children}</Txt>
  );
}
export function Trouble({ problem, desktop, onRetry }: { problem: UsageProblem; desktop: string; onRetry?: () => void }) {
  return (
    <View style={{ gap: 8, alignItems: "flex-start" }}>
      <Note say tone="bad">{sayUsageProblem(problem, desktop)}</Note>
      {onRetry && worthAgain(problem) && <Button label="Look again" onPress={onRetry} />}
    </View>
  );
}

export function Row({ first, spoken, children }: { first?: boolean; spoken: string; children: ReactNode }) {
  const { c } = useLook();
  return <View accessible accessibilityLabel={spoken} style={{ gap: 5, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>{children}</View>;
}
/** A name and its figure, which drops under the name when the text is large. */
export function Pair({ name, value, strong }: { name: string; value: string; strong?: boolean }) {
  const { c } = useLook();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
      <Txt size={14.5} w={strong ? "600" : "500"} color={c.txh} style={{ flexShrink: 1 }}>{name}</Txt>
      <Txt size={14.5} w="600" color={c.txb} style={{ flexShrink: 1, fontVariant: ["tabular-nums"] }}>{value}</Txt>
    </View>
  );
}
export function Fact({ first, name, value, sub, spoken }: { first?: boolean; name: string; value: string; sub?: string | null; spoken?: string }) {
  const { c } = useLook();
  return <Row first={first} spoken={[name, spoken ?? value, sub].filter(Boolean).join(", ")}><Pair name={name} value={value} />{!!sub && <Txt size={13} color={c.txm}>{sub}</Txt>}</Row>;
}
/** `part` 0 to 100. Null draws no bar: an empty one would say "none used". */
export function Bar({ part, tone = "ok" }: { part: number | null; tone?: Tone }) {
  const { c } = useLook();
  if (part === null) return null;
  return (
    <View style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: c.line2 }}>
      <View style={{ height: 6, borderRadius: 3, width: `${Math.max(0, Math.min(100, part))}%`, backgroundColor: tone === "bad" ? c.err : tone === "care" ? c.warn : c.acc }} />
    </View>
  );
}

export function Segments<K extends string>({ label, on, of, onPick }: { label: string; on: K; of: readonly (readonly [K, string])[]; onPick: (k: K) => void }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", padding: 3, gap: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {of.map(([k, name]) => (
        <Tap key={k} role="radio" state={{ checked: on === k }} label={name} onPress={() => onPick(k)}
          style={{ flex: 1, minHeight: 48, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, backgroundColor: on === k ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === k ? c.txb : c.txm} style={{ textAlign: "center" }}>{name}</Txt>
        </Tap>
      ))}
    </View>
  );
}

/** Turns by day and hour, on the desktop's clock. A screen reader hears a day at a time. */
export function Hours({ week, at }: { week: Week; at: { day: number; hour: number } | null }) {
  const { c, scale } = useLook(), hours = week.hours;
  if (!hours) return <Note>The desktop didn't give the hours.</Note>;
  const most = Math.max(...hours.flat()), stack = scale > 1.3, clock = (h: number) => `${String(h).padStart(2, "0")}:00`;
  if (!most) return null;
  const head = 40 * Math.min(scale, 1.3), tail = 52 * Math.min(scale, 1.3);
  return (
    <View style={{ gap: stack ? 10 : 4, padding: 12 }}>
      {hours.map((row, d) => {
        const turns = row.reduce((a, n) => a + n, 0), ahead = !!at && d > at.day, top = row.indexOf(Math.max(...row));
        const date = new Date((week.since + week.offset + d * 86_400) * 1000).toISOString().slice(0, 10), seconds = week.days ? week.days[date]?.seconds ?? 0 : null;
        const said = ahead ? "still to come" : !turns ? "no turns" : `${some(turns, "turn")}${seconds ? `, ${spokenSpan(seconds)} of agent time` : ""}, most from ${clock(top)}`;
        const name = <Txt size={12.5} w={at?.day === d ? "700" : "500"} color={at?.day === d ? c.txb : c.txm} style={stack ? { flexShrink: 1 } : { width: head }}>{DAYS[d]!.slice(0, 3)}</Txt>;
        const sum = <Txt size={12.5} color={c.txm} style={stack ? { flexShrink: 1 } : { width: tail, textAlign: "right" }}>{ahead ? "" : seconds === null ? some(turns, "turn") : seconds ? span(seconds) : "0"}</Txt>;
        const cells = (
          <View style={{ flex: stack ? undefined : 1, flexDirection: "row", gap: 1 }}>
            {row.map((n, h) => {
              const now = at?.day === d && at.hour === h, later = ahead || (at?.day === d && h > at.hour);
              return <View key={h} style={{ flex: 1, height: 16, borderRadius: 2, borderWidth: now ? 1.5 : later ? 1 : 0, borderColor: now ? c.txb : c.line, backgroundColor: n ? mix(c.acc, 0.25 + 0.75 * (n / most), c.panel3) : later ? "transparent" : c.line }} />;
            })}
          </View>
        );
        return (
          <View key={d} accessible accessibilityLabel={`${DAYS[d]}, ${said}`} style={stack ? { gap: 4 } : { flexDirection: "row", alignItems: "center", gap: 6 }}>
            {stack ? <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>{name}{sum}</View> : name}
            {cells}{!stack && sum}
          </View>
        );
      })}
      <Txt size={12.5} color={c.txm}>{`Midnight to midnight. A stronger square is more turns, at most ${most} in an hour.`}</Txt>
    </View>
  );
}
