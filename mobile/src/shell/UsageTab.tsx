/* The Usage tab of the open chat: nothing of it is drawn, or read, unless this phone may see that desktop now (figures.ts). */
import type { Desktops } from "../data/desktops";
import { useChatSession } from "../sessions";
import { Txt, useLook, type ChatContext } from "../sidebar";
import { UsageDetail, type UsageBook } from "../usage";
import { figuresShut } from "./figures";

export function UsageTab({ at, book, desktops, names }: { at: ChatContext; book: UsageBook; desktops: Desktops; /** Project key to name, on that desktop. */ names: Record<string, string> }) {
  const { c } = useLook(), { machine, ref, project } = at, open = useChatSession(ref.machine, ref.id);
  const why = machine ? figuresShut(machine, desktops.contact(machine.id), open.session ? open.now : null) : "That desktop isn't paired with this phone.";
  if (why || !machine) return <Txt testID="usage-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{why}</Txt>;
  return <UsageDetail book={book} machine={machine} project={project?.id ?? ref.project ?? ""} chatId={ref.id} names={names} />;
}
