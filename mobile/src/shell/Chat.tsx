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

/** What the phone knows of the folder. For a chat it was never told of, such as one just made, the desktop is asked once. */
async function folderOf(pins: Pins, nodeId: string, chatId: string): Promise<Pin | null> {
  const p = await pins.known(nodeId, chatId);
  if (p) return p;
  await pins.mayRun(nodeId, chatId);
  return pins.known(nodeId, chatId);
}

/**
 * Beside the message of a chat in its own worktree. The link checks that folder before each prompt,
 * but the desktop doesn't when it goes on by itself, such as after a usage limit.
 */
export function WorktreeNote({ pins, now, desktop }: { pins: Pins; now: Snapshot; desktop: string }) {
  const { c } = useLook(), { nodeId, chatId } = now;
  const [pin, setPin] = useState<Pin | null>(null), shown = now.turn.state === "live" || !!now.draft.text.trim();
  useEffect(() => { let on = true; if (shown) void folderOf(pins, nodeId, chatId).then((p) => { if (on) setPin(p); }); return () => { on = false; }; }, [pins, nodeId, chatId, shown, now.turn.id]);
  // A card that waits needs the room more. The note is back once it is answered.
  if (!shown || pin?.main !== false || now.cards.length) return null;
  return (
    <Txt testID="worktree-note" size={13} lead={1.35} color={c.txm} style={{ paddingHorizontal: 8, paddingTop: 4 }}>
      {`Keep the folder of ${pin.branch ?? "this worktree"} until the work is done, also over a usage limit. Without it ${desktop} goes on in the main checkout.`}
    </Txt>
  );
}

export function ProjectTab({ at, client, level, pins, workspace, onNewChat }: { at: ChatContext; client: ProjectsClient; level: Level | null; pins: Pins; workspace?: string; onNewChat: (c: Checkout) => void }) {
  const { c } = useLook(), open = useChatSession(at.ref.machine, at.ref.id), chat = open.session ? open.now.chat as PlacedChat | null : null;
  if (open.session && open.now.received) return <Txt color={c.txm} style={{ padding: 16 }}>This chat is a teammate's. It belongs to none of your projects.</Txt>;
  if (!at.machine || !at.project || !level) return <Txt color={c.txm} style={{ padding: 16 }}>{`${at.machine?.name ?? "That desktop"} hasn't said which project this is.`}</Txt>;
  return <ProjectDetail client={client} level={level} machine={at.machine} project={at.project} workspace={workspace} folder={chat?.cwd ?? null} chat={at.ref.id} pins={pins} onNewChat={onNewChat} />;
}
