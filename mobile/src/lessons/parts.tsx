/* The small piece of the lessons: a note. */
import { Txt, useLook } from "../sidebar";

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "care" | "bad"; say?: boolean }) {
  const { c } = useLook();
  return (
    <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined}
      accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>
  );
}
