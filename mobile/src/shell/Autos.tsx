/* The Automations tab of the open chat: what runs by itself on that chat's desktop, narrowed to its
   project. It is drawn only while that desktop lets this phone do everything (autos.ts). */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Pin, Pins } from "../../../shared/projects/index.ts";
import { AutomationsDetail } from "../automations";
import { useChatSession } from "../sessions";
import { Txt, useLook, type ChatContext } from "../sidebar";
import type { Autos } from "./autos";

export function AutomationsTab({ at, autos, pins, onOpenChat, onBell, onQuiet }: { at: ChatContext; autos: Autos; pins: Pins; onOpenChat: (chat: { machine: string; id: string }) => void; onBell: () => void; onQuiet: () => void }) {
  const { c } = useLook(), { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id), [pin, setPin] = useState<Pin | null>(null);
  useSyncExternalStore(autos.subscribe, autos.version);
  // Only for a warning, from what the phone knows already: the desktop says itself where a run works.
  useEffect(() => { let on = true; void pins.known(nodeId, id).then((p) => { if (on) setPin(p); }); return () => { on = false; }; }, [pins, nodeId, id]);
  const name = at.machine?.name ?? "That desktop", shut = !at.machine || !at.project ? `${name} hasn't said which project this is.` : autos.shut(name, nodeId, open.session ? open.now.received ?? null : null);
  if (shut !== null || !at.machine || !at.project) return <Txt testID="automations-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{shut ?? ""}</Txt>;
  return <AutomationsDetail client={autos.on(nodeId)} desk={autos.desk} machine={at.machine} project={at.project} worktree={pin?.main === false ? pin.branch ?? "" : pin?.main ? null : undefined}
    onOpenChat={(chat) => onOpenChat({ machine: nodeId, id: chat })} onBell={onBell} onQuiet={onQuiet} />;
}
