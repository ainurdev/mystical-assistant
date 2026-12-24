import { useState } from "react";
import { Wrench, Check, X, CircleSlash } from "lucide-react";
import { Button, Card, Spinner } from "./ui";
import { SpawnTarget } from "./SpawnTarget";
import { CommandView, UnclearNote } from "./CommandView";
import { explainOf } from "./CommandExplain";
import type { Command, CommandOf } from "../lib/shellview";
import type { Explain } from "../lib/cmdexplain";
import { scopeWord, type AllowScope, type SpawnTargetInfo } from "../lib/api";

export function PermissionCard({
  toolName,
  summary,
  detail,
  target,
  command,
  unclear,
  of,
  board,
  active,
  resolved,
  stale,
  scopes,
  onAllow,
  onAllowScope,
  onDeny,
}: {
  toolName: string;
  summary?: string;
  /** The full tool input (MCP calls) — what an Allow actually posts. */
  detail?: string;
  /** spawn_on_node: the machine and folder it would use, in place of the text in `detail`. */
  target?: SpawnTargetInfo;
  /** The command it asks about, whole (lib/shellview commandOf); null for anything else. */
  command?: Command | null;
  /** It may be a command, and nothing on it says so (lib/shellview isUnclear). */
  unclear?: boolean;
  /** Which waiting card this is, for what looks its command up. */
  of?: CommandOf;
  /** A Butler's board brings the command's explanation with it (CommandExplain). */
  board?: { explain?: Explain };
  active: boolean;
  resolved?: "allow" | "deny";
  /** Asked, never answered, and the run has since ended — the process that would
   *  receive the answer is gone, so the buttons would do nothing. */
  stale?: boolean;
  /** Resolve when the answer has reached the bridge; `false` means it didn't. */
  onAllow: () => void | Promise<boolean | void>;
  /** How far an Allow may reach past this call, and the tap for each. */
  scopes?: AllowScope[];
  onAllowScope?: (scope: AllowScope) => void | Promise<boolean | void>;
  onDeny: () => void | Promise<boolean | void>;
}) {
  // The card only flips to Allowed/Denied on the next transcript poll — without
  // this the click looks like it did nothing. See QuestionCard.
  const [sending, setSending] = useState<"allow" | "deny" | AllowScope | null>(null);
  async function answer(which: "allow" | "deny" | AllowScope, fn: () => void | Promise<boolean | void>) {
    if (sending) return;
    setSending(which);
    if ((await fn()) === false) setSending(null);
  }
  return (
    <Card className="chatcard space-y-2 border border-[var(--tg-button)]/30">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <Wrench
          size={15}
          className="shrink-0 text-[var(--brand-soft)]"
          aria-hidden
        />
        <span>
          {command ? command.ask ?? "Run this command?" : target ? `${summary}?` : <>Allow <span className="font-semibold">{toolName}</span>?</>}
        </span>
      </div>
      {target && <SpawnTarget t={target} />}
      {command && <CommandView cmd={command} of={of} explain={active ? explainOf(command, of, board) : undefined} />}
      {!target && !command && summary && !detail && (
        <div className="break-all font-mono text-xs text-[var(--tg-hint)]">{summary}</div>
      )}
      {!target && !command && detail && (
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words border border-[var(--tg-button)]/20 p-2 font-mono text-[11px] leading-relaxed text-[var(--tg-hint)]">
          {detail}
        </pre>
      )}
      {unclear && <UnclearNote />}
      {active ? (
        <div className="flex flex-wrap gap-2">
          <Button className="flex-1" disabled={!!sending} onClick={() => void answer("allow", onAllow)}>
            {sending === "allow" ? <Spinner className="h-3 w-3 border" /> : "Allow"}
          </Button>
          {onAllowScope && (scopes ?? []).map((sc) => (
            <Button key={sc} variant="secondary" className="basis-full" disabled={!!sending} onClick={() => void answer(sc, () => onAllowScope(sc))}>
              {sending === sc ? <Spinner className="h-3 w-3 border" /> : scopeWord(sc, target)}
            </Button>
          ))}
          <Button variant="secondary" className="flex-1" disabled={!!sending} onClick={() => void answer("deny", onDeny)}>
            {sending === "deny" ? <Spinner className="h-3 w-3 border" /> : "Deny"}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1 text-xs text-[var(--tg-hint)]">
          {resolved === "allow" ? (
            <>
              <Check size={13} className="text-green-400" aria-hidden /> Allowed
            </>
          ) : resolved === "deny" ? (
            <>
              <X size={13} className="text-red-400" aria-hidden /> Denied
            </>
          ) : stale ? (
            <>
              <CircleSlash size={13} className="text-amber-400" aria-hidden /> Never answered
              — the run ended
            </>
          ) : (
            "—"
          )}
        </div>
      )}
    </Card>
  );
}
