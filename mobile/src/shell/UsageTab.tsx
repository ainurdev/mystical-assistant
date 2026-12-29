/* The Usage tab of the open chat: nothing of it is drawn, or read, unless this phone may see that desktop now (figures.ts).
   After it wasn't let in, or got more access, nothing is read by itself: a tap, or opening the tab anew, asks. */
import { useState } from "react";
import { View } from "react-native";
import type { Level } from "../../../shared/node/index.ts";
import { useChatSession } from "../sessions";
import { Go } from "../chatManagement";
import { Button, Group, Txt, useLook, type ChatContext } from "../sidebar";
import { UsageDetail, type UsageBook } from "../usage";
import { figuresShut, type Access } from "./figures";

const LEVELS: Level[] = ["run", "work", "admin"];

export function UsageTab({ at, book, access, level, names, onLimit, onProviders }: { at: ChatContext; book: UsageBook; access: Access; level: Level | null; /** Project key to name, on that desktop. */ names: Record<string, string>; /** What happens at a usage limit in this chat. It asks no provider. */ onLimit: () => void; /** The logins of that desktop. Left out below full access. It reads none before a person agrees there. */ onProviders?: () => void }) {
  const { c } = useLook(), { machine, ref, project } = at, open = useChatSession(ref.machine, ref.id), lock = access.locked(ref.machine);
  const [asked, setAsked] = useState(true), [was, setWas] = useState(level);
  if (lock && asked) setAsked(false);
  if (level !== was) { setWas(level); if (level && was && LEVELS.indexOf(level) > LEVELS.indexOf(was)) setAsked(false); }
  const why = machine ? figuresShut(machine.name, lock, open.session ? open.now : null) : "That desktop isn't paired with this phone.";
  if (why || !machine) return <Txt testID="usage-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{why}</Txt>;
  if (!asked) return (
    <View style={{ padding: 16, gap: 12, alignItems: "flex-start" }}>
      <Txt testID="usage-again" color={c.txm} accessibilityLiveRegion="polite">{`This phone's access on ${machine.name} is back or has changed. Nothing was read since.`}</Txt>
      <Button label={`Show usage on ${machine.name}`} onPress={() => setAsked(true)} />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      {/* At "run" the desktop tells nothing of it. */}
      {level !== "run" && <View style={{ paddingHorizontal: 16, paddingTop: 14 }}><Group><Go first icon="history" label="This chat at a usage limit" sub={`What ${machine.name} does by itself, and what you can answer`} onPress={onLimit} />
        {onProviders && <Go icon="server" label="Providers and accounts" sub={`The logins on ${machine.name}, and turning one off`} onPress={onProviders} />}</Group></View>}
      <View style={{ flex: 1 }}><UsageDetail book={book} machine={machine} project={project?.id ?? ref.project ?? ""} chatId={ref.id} names={names} /></View>
    </View>
  );
}
