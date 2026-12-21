import type { TimedEvent } from "../api.ts";

/** One answer often arrives twice. Keep the streamed text's sequence reachable
 *  when its result takes over. Repeated results still have individual buttons. */
export function answerCopies(events: TimedEvent[], multi: boolean) {
  const results = new Map<string, number>();
  const copies = new Map<number, number[]>();
  for (const [i, e] of events.entries()) {
    if (e.type !== "result") continue;
    const body = (e.result ?? "").trim();
    if (body && !results.has(body)) results.set(body, i);
    if (!multi) break;
  }
  if (results.size) {
    for (const e of events) {
      if (e.type !== "text" || e.seq == null) continue;
      const i = results.get(e.text.trim());
      if (i == null) continue;
      if (!copies.has(i)) copies.set(i, []);
      copies.get(i)!.push(e.seq);
    }
  }
  return { results, copies };
}
