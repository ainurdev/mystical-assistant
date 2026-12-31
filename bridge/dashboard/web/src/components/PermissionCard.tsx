import { useState } from "react";
import { Wrench } from "lucide-react";
import { Button, Card, Spinner } from "./ui";
import { CommandView, UnclearNote } from "./CommandView";
import { explainOf } from "./CommandExplain";
import type { Command, CommandOf } from "../lib/shellview";
import type { Explain } from "../lib/cmdexplain";
import { Keys, useAskKeys } from "./ui/Keys";
import { PermissionVoice } from "./CardVoice";
import { SpawnTarget } from "./SpawnTarget";
import { scopeWord, type AllowScope, type SpawnTargetInfo } from "../api";

// Mirrors bridge/miniapp/web/src/components/PermissionCard.tsx (shared design).
// Most live permissions dock on the prompt box instead (AskDock's PermissionDock):
// this card is live only where App's askDocked is false. Answered, it's AskDock's AskRecord.
export function PermissionCard({
  toolName,
  summary,
  detail,
  target,
  command,
  unclear,
  of,
  board,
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
  /** Resolve when the answer has reached the bridge; `false` means it didn't. */
  onAllow: () => void | Promise<boolean | void>;
  /** How far an Allow may reach past this call, and the click for each. */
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
  // ⌘1 allows, ⌘2 denies, as a click would, when this is the live Ask on top
  // (ui/Keys). The Mini App's twin has no keyboard to serve, so it stays without.
  const mark = useAskKeys((k) => {
    if (sending || (k !== "1" && k !== "2")) return false;
    void (k === "1" ? answer("allow", onAllow) : answer("deny", onDeny));
    return true;
  });
  return (
    <Card className="chatcard pcard pcard-live space-y-2 border border-[var(--tg-button)]/30">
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
      {command && <CommandView cmd={command} of={of} explain={explainOf(command, of, board)} />}
      {!target && !command && summary && !detail && (
        <div className="break-all font-mono text-xs text-[var(--tg-hint)]">{summary}</div>
      )}
      {!target && !command && detail && (
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words border border-[var(--tg-button)]/20 p-2 font-mono text-[11px] leading-relaxed text-[var(--tg-hint)]">
          {detail}
        </pre>
      )}
      {unclear && <UnclearNote />}
      <div className="flex flex-wrap gap-2">
        <span ref={mark} data-ask-keys hidden />
        <Button className="flex-1" disabled={!!sending} onClick={() => void answer("allow", onAllow)}>
          {sending === "allow" ? <Spinner className="h-3 w-3 border" /> : <>Allow <Keys k="Ctrl+1" hover /></>}
        </Button>
        {onAllowScope && (scopes ?? []).map((sc) => (
          <Button key={sc} variant="secondary" className="flex-1" disabled={!!sending} onClick={() => void answer(sc, () => onAllowScope(sc))}>
            {sending === sc ? <Spinner className="h-3 w-3 border" /> : scopeWord(sc, target)}
          </Button>
        ))}
        <Button variant="secondary" className="flex-1" disabled={!!sending} onClick={() => void answer("deny", onDeny)}>
          {sending === "deny" ? <Spinner className="h-3 w-3 border" /> : <>Deny <Keys k="Ctrl+2" hover /></>}
        </Button>
      </div>
      {toolName !== "ExitPlanMode" && (
        <PermissionVoice session={of?.session ?? null} id={JSON.stringify([of, toolName, summary, detail, target, command])} off={!!sending}
          act={(w) => void (w === "allow" ? answer("allow", onAllow) : answer("deny", onDeny))} />
      )}
    </Card>
  );
}
