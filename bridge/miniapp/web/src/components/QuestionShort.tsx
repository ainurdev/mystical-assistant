import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Question } from "../lib/api";

/** The bar above a question (bridge/qshort.py): one line with the question in simple
 *  words, folding out to what happened, the question and what each pick changes. The
 *  asking session wrote it; a question without one shows nothing here. Closed on
 *  every new question, so give it a key per question. Drawn in
 *  .mystical/drafts/ask-context. Same file in the dashboard. */
export function QuestionShort({ q }: { q: Question }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const s = q.short;
  if (!s?.question) return null;
  const parts = [["What happened", s.happened], ["The question", s.question], ["What changes", s.changes]];
  return (
    <div className="qshort">
      <button type="button" className="qshort-bar" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <b>{open ? "Hide" : "In short"}</b>
        <span dir="auto">{open ? "" : s.question}</span>
        <ChevronDown size={15} strokeWidth={2.2} aria-hidden />
      </button>
      <dl id={id} hidden={!open}>
        {parts.map(([label, text]) => text && (
          <div key={label}><dt>{label}</dt><dd dir="auto">{text}</dd></div>
        ))}
      </dl>
    </div>
  );
}
