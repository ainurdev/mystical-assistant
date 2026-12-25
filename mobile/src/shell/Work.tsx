/* The Files and Git tabs of the open chat, in the folder its desktop says it works in. Neither looks for another
   folder, and what is on them goes with this phone's access, the pairing and the chat (work.ts). */
import type { ReactNode } from "react";
import type { Edits, FilesClient, FileTarget } from "../../../shared/files/index.ts";
import type { GitClient } from "../../../shared/git/index.ts";
import { useStore, type PhoneControls } from "../controls";
import type { Desktops } from "../data/desktops";
import { useHandedFile } from "../fileReferences";
import { FilesDetail } from "../files";
import { GitDetail } from "../git";
import { useChatSession } from "../sessions";
import { Txt, useLook, type ChatContext } from "../sidebar";
import { draftInto } from "./docs";
import { workplace } from "./work";

interface Base { at: ChatContext; desktops: Desktops; controls: PhoneControls }

/** Nothing below it is drawn, or read, unless this phone may work there now. */
function useWorkplace({ at, desktops, controls }: Base) {
  const { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id), row = useStore(controls.rowOf(nodeId, id));
  const now = open.session ? open.now : null, name = at.machine?.name ?? "That desktop";
  return { now, session: open.session, place: at.machine && at.project ? workplace(name, desktops.contact(nodeId), now, row) : { ok: false as const, say: `${name} hasn't said which project this is.` } };
}
export function Closed({ children }: { children: ReactNode }) {
  const { c } = useLook();
  return <Txt testID="work-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{children}</Txt>;
}

/** `asked`: one exact file another part of the app named for this very chat. */
export function FilesTab({ client, edits, asked, onAskedClosed, onAskedGone, ...base }: Base & { client: FilesClient; edits: Edits; asked: FileTarget | null; onAskedClosed: () => void; /** This very file left the screen by another way: forget it. */ onAskedGone: (f: FileTarget) => void }) {
  const { place } = useWorkplace(base), { machine, project } = base.at;
  // One read for one press: while it is open the panel stands in that file's own checkout.
  const folder = useHandedFile({ file: asked, folder: place.ok ? place.folder : null, shown: place.ok, onGone: onAskedGone });
  if (!place.ok || !machine || !project) return <Closed>{place.ok ? "" : place.say}</Closed>;
  return <FilesDetail client={client} edits={edits} machine={machine} project={project} folder={folder} openFile={asked} onFileClosed={onAskedClosed} />;
}

export function GitTab({ client, onOpenFile, onChat, ...base }: Base & { client: GitClient; onOpenFile: (f: FileTarget) => void; /** Back to the chat, where drafted words are. */ onChat: () => void }) {
  const { place, session, now } = useWorkplace(base), { machine, project, ref } = base.at;
  if (!place.ok || !machine || !project || !now) return <Closed>{place.ok ? "" : place.say}</Closed>;
  const into = session && now.access === "drive" ? draftInto(session, () => base.controls.trays.of(ref.machine, ref.id).get()) : null;
  return (
    <GitDetail client={client} level={place.level} machine={machine} project={project} chatId={ref.id} folder={place.folder} onOpenFile={onOpenFile}
      onDraft={into ? (text) => {
        const got = into({ nodeId: ref.machine, chatId: ref.id, text });
        if (got === "placed") return onChat();
        return got === "occupied" ? "The chat's message box isn't free. Send or remove what is in it, then try again. Nothing was put there." : "It couldn't be put in the chat's message box. Nothing was sent.";
      } : undefined}
      agent={now.cards.length ? "asks" : now.turn.state === "live" ? "works" : null} onOpenChat={onChat} />
  );
}
