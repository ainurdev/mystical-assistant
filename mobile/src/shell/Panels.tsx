/* The Terminals, Dev servers and Computer tabs of the open chat, and a desktop's load and weather in its own sheet. Each goes the
   moment any answer here shows that this phone isn't let in there now, whoever asked (work.ts `shutOut`), and with it
   what it held: a stream, words not sent yet, a reading, an answer still on its way. */
import { useSyncExternalStore, type ReactNode } from "react";
import type { ComputerLooks } from "../../../shared/computerStatus/index.ts";
import type { DesktopLoads } from "../../../shared/desktopLoad/index.ts";
import type { DesktopWeathers } from "../../../shared/desktopWeather/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import type { ProjectsClient } from "../../../shared/projects/index.ts";
import type { TerminalsClient } from "../../../shared/terminals/index.ts";
import type { AppChecks } from "../appChecks";
import { ComputerStatusPanel } from "../computerStatus";
import { useStore, type PhoneControls } from "../controls";
import type { Desktops } from "../data/desktops";
import { DesktopLoad } from "../desktopLoad";
import { DesktopWeather } from "../desktopWeather";
import { DevServerMark, DevServersPanel } from "../devServers";
import type { Shield } from "../pairing";
import { useChatSession } from "../sessions";
import { Group, Label, Txt, useLook, type ChatContext, type ChatRef, type Machine } from "../sidebar";
import { TerminalsDetail } from "../terminals";
import { openName } from "./chatLabel";
import { chatsAt, computerTarget, shutOut, terminalFolder, workplace, type Need } from "./work";

interface Base { at: ChatContext; desktops: Desktops; controls: PhoneControls; checks: AppChecks }

export const useShutOut = (checks: AppChecks, id: string): boolean => useSyncExternalStore(checks.subscribe, () => shutOut(checks.get()[id]?.link?.value));
const nameOf = (at: ChatContext) => at.machine?.name ?? "That desktop";
const shutWords = (name: string) => `${name} doesn't let this phone in now, so nothing of it is shown here.`;

function Closed({ children }: { children: ReactNode }) {
  const { c } = useLook();
  return <Txt testID="work-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{children}</Txt>;
}

function usePlace({ at, desktops, controls, checks }: Base, need: Need) {
  const { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id), row = useStore(controls.rowOf(nodeId, id)), shut = useShutOut(checks, nodeId);
  const now = open.session ? open.now : null, name = nameOf(at);
  const place = shut ? { ok: false as const, say: shutWords(name) } : at.machine && at.project ? workplace(name, desktops.contact(nodeId), now, row, need) : { ok: false as const, say: `${name} hasn't said which project this is.` };
  return { now, row, place };
}

/** `on` false lets go of an open terminal at once, not when the panel has slid away. */
export function TerminalsTab({ client, shield, on, ...base }: Base & { client: TerminalsClient; shield: Shield; on: boolean }) {
  const { now, row, place } = usePlace(base, { what: "terminals" }), { machine, project } = base.at;
  if (!on) return null;
  if (!place.ok || !machine || !project) return <Closed>{place.ok ? "" : place.say}</Closed>;
  return <TerminalsDetail client={client} machine={machine} project={project} folder={terminalFolder(now?.chat ?? null, row)} shield={shield} />;
}

export function DevServersTab({ reader, onOpenChat, onTerminals, ...base }: Base & { reader: ProjectsClient; onOpenChat: (ref: ChatRef) => void; onTerminals: () => void }) {
  const { now, place } = usePlace(base, { what: "dev servers", run: true }), { machine, project, ref } = base.at;
  if (!place.ok || !machine || !project || !now) return <Closed>{place.ok ? "" : place.say}</Closed>;
  return <DevServersPanel reader={reader} level={place.level} machine={machine} project={project} chat={{ id: ref.id, rows: now.rows }}
    chats={chatsAt(ref.machine, base.desktops.data().chats, (id) => base.controls.rowOf(ref.machine, id).get())} onOpenChat={onOpenChat} onTerminals={onTerminals} />;
}

/** On the Session tab: when this chat's agent last asked Mystical to run its project. Nothing for a chat that never did. */
export function DevServerLine({ at, onPress }: { at: ChatContext; onPress: () => void }) {
  const open = useChatSession(at.ref.machine, at.ref.id);
  if (!open.session || open.now.access === "mirror") return null;
  return <DevServerMark rows={open.now.rows} now={Date.now() / 1000} onPress={onPress} />;
}

/** Whether this chat drives its desktop now. It has no Stop, and says where there is one. */
export function ComputerTab({ looks, ...base }: Base & { looks: ComputerLooks }) {
  const { at } = base, { machine: nodeId, id } = at.ref, name = nameOf(at);
  const open = useChatSession(nodeId, id), row = useStore(base.controls.rowOf(nodeId, id)), now = open.session ? open.now : null, target = computerTarget(nodeId, id, base.desktops.contact(nodeId), now, row);
  if (useShutOut(base.checks, nodeId) || !target) return <Closed>{shutWords(name)}</Closed>;
  return <ComputerStatusPanel looks={looks} target={target} desktop={name} {...openName(now, row, at)} />;
}

export function MachineLoad({ checks, loads, machine: m }: { checks: AppChecks; loads: DesktopLoads; machine: Machine }) {
  const { c } = useLook(), gone = m.state === "removed";
  if (!useShutOut(checks, m.id) || gone) return <DesktopLoad loads={loads} nodeId={m.id} desktop={m.name} removed={gone} />;
  return <><Label>{`Load on ${m.name}`}</Label><Txt testID="load-closed" size={14} color={c.txm} style={{ paddingHorizontal: 2 }}>{shutWords(m.name)}</Txt></>;
}

/** Nothing of it when this phone isn't let in: the load beside it says that already. */
export function MachineWeather({ checks, weathers, machine: m, level }: { checks: AppChecks; weathers: DesktopWeathers; machine: Machine; level: Level | null }) {
  return useShutOut(checks, m.id) ? null : <DesktopWeather weathers={weathers} nodeId={m.id} desktop={m.name} level={level} removed={m.state === "removed"} />;
}
