// Copy of recordedAnswer in the dashboard's src/lib/askdock.ts (same two-app duplication as askback.ts).
import type { AnswerSelection } from "./api";

/** Headerless questions can only be matched by position. */
export function recordedAnswer(answers: AnswerSelection[] | undefined, index: number, header?: string) {
  const sameSlot = answers?.[index];
  if (!header) return sameSlot?.header ? undefined : sameSlot;
  return sameSlot?.header === header ? sameSlot : answers?.find((a) => a.header === header);
}
