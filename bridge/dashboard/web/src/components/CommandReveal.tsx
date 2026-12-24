import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { explainOf } from "./CommandExplain";
import { CommandView, IncompleteNote, UnclearNote } from "./CommandView";
import { commandOf, isUnclear, type CommandOf } from "../lib/shellview";
import "./commandreveal.css";

/* The command behind an Allow that sits in a small row: the bell and its toasts
   (hud/Notifications.tsx) and a ticket set's NEEDS YOU (hud/TicketMap.tsx). The row keeps
   its summary; this opens the whole command under it, in the same CommandView the
   permission card has, `explain` slot included. That it's only a summary, or that it
   may be a command nobody said was one, shows without opening anything. A card that asks
   about no command draws nothing. Key it by the card (job and request), so the next card
   in the same row starts closed. Clicks stay in here: the bell's row opens the session,
   and React sends a portal's clicks (CommandView's full screen) up to it too. */
export function CommandReveal({ card, of, explain, onOpen }: {
  card: Parameters<typeof commandOf>[0]; of: CommandOf; explain?: ReactNode;
  /** Whether it's being read, for what would otherwise take the row away (a toast's clock). */
  onOpen?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tell = useRef(onOpen);
  tell.current = onOpen;
  useEffect(() => {
    if (!open) return;
    root.current?.scrollIntoView({ block: "nearest" });   // it can open below the list's edge
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [open]);
  const cmd = commandOf(card);
  if (!cmd) return isUnclear(card) ? <div className="cvr"><UnclearNote /></div> : null;
  return (
    <div ref={root} className="cvr" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="cvr-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={13} aria-hidden />{open ? "Hide" : "Show"} {cmd.complete ? "full command" : "what was sent"}
      </button>
      {open ? <CommandView cmd={cmd} of={of} explain={explain ?? explainOf(cmd, of)} /> : !cmd.complete && <div className="cv"><IncompleteNote /></div>}
    </div>
  );
}
