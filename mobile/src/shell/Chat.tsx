/* What the app adds round an open chat: a message a search led to, where the chat works, and the
   Project tab. Each reads the open chat itself, so it can't speak for another one. */
import { useEffect, useMemo, useState } from "react";
import { MessageSheet, targetOf, type PhoneControls } from "../controls";
import { ProjectDetail } from "../projects";
import { useChatSession } from "../sessions";
import { Txt, useLook, type ChatContext } from "../sidebar";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { PlacedChat, Pin, Pins } from "../../../shared/projects/index.ts";
import type { Checkout, ProjectsClient } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";

/** Over its chat until it is closed. Another hit in the same chat opens it again. */
export function FoundMessage({ controls, at, desktop }: { controls: PhoneControls; at: ChatContext; desktop: string }) {
  const { target } = at.ref, [read, setRead] = useState<typeof target>(undefined);
  const message = useMemo(() => targetOf(at.ref), [at.ref]);
  return <MessageSheet controls={controls} message={target && target !== read ? message : null} words={target?.q ?? ""} desktop={desktop} onClose={() => setRead(target)} />;
}

/**
 * Beside the message of a chat in its own worktree. The link checks that folder before each prompt,
 * but the desktop doesn't when it goes on by itself, such as after a usage limit.
 */
export function WorktreeNote({ pins, now, desktop }: { pins: Pins; now: Snapshot; desktop: string }) {
  const { c } = useLook(), { nodeId, chatId } = now;
  const [pin, setPin] = useState<Pin | null>(null), shown = now.turn.state === "live" || !!now.draft.text.trim();
  useEffect(() => { let on = true; if (shown) void pins.known(nodeId, chatId).then((p) => { if (on) setPin(p); }); return () => { on = false; }; }, [pins, nodeId, chatId, shown, now.turn.id]);
  if (!shown || pin?.main !== false) return null;
  return (
    <Txt testID="worktree-note" size={13} lead={1.35} color={c.txm} style={{ paddingHorizontal: 8, paddingTop: 4 }}>
      {`Works in its own worktree${pin.branch ? `, ${pin.branch}` : ""}. Leave that folder in place until the work is done, also while it waits for a usage limit: if it is gone then, ${desktop} goes on in the main checkout.`}
    </Txt>
  );
}

export function ProjectTab({ at, client, level, pins, workspace, onNewChat }: { at: ChatContext; client: ProjectsClient; level: Level | null; pins: Pins; workspace?: string; onNewChat: (c: Checkout) => void }) {
  const { c } = useLook(), open = useChatSession(at.ref.machine, at.ref.id), chat = open.session ? open.now.chat as PlacedChat | null : null;
  if (!at.machine || !at.project || !level) return <Txt color={c.txm} style={{ padding: 16 }}>{`${at.machine?.name ?? "That desktop"} hasn't said which project this is.`}</Txt>;
  return <ProjectDetail client={client} level={level} machine={at.machine} project={at.project} workspace={workspace} folder={chat?.cwd ?? null} chat={at.ref.id} pins={pins} onNewChat={onNewChat} />;
}
