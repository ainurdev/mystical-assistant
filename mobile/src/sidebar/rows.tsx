/* The rows of the sidebar's list. Each is memoised on what it draws: the list is rebuilt with
   every event a desktop sends, and most rows in it don't change. */
import { memo } from "react";
import { View } from "react-native";
import { mix } from "../../../shared/themes";
import { useLook } from "./look";
import { ageOf, laneSays, NO_PROJECT, tasksLine, type Item } from "./model";
import { Icon, IconButton, LaneDot, MachineName, ProjectTile, Tap, TAP, tintOf, Txt } from "./parts";
import type { Chat, Machine, OpenChat, Project } from "./types";

type ChatItem = Extract<Item, { t: "chat" }>;
type ProjectItem = Extract<Item, { t: "project" }>;
type ButlerItem = Extract<Item, { t: "butler" }>;

const spokenAge = (age: string) => (age === "now" ? "just now" : age.replace(/^(\d+) (min|h)$/, (_, n, u) => `${n} ${u === "h" ? "hour" : "minute"}${n === "1" ? "" : "s"} ago`));
const spoken = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(", ");

export const ChatRow = memo(function ChatRow({ item, age, editor, open, machines, showProject, showBranch, onOpen }: {
  item: ChatItem; age: string; /** editorLine's words. */ editor: string; open: boolean; machines: boolean; showProject: boolean; showBranch: boolean; onOpen: (c: OpenChat) => void;
}) {
  const { c, theme, scale } = useLook();
  const { chat, project, machine, lane } = item, named = item.named && showProject;
  const quiet = open ? c.txm : c.txd, { butler, task } = chat, does = item.tasks ? tasksLine(item.tasks) : "";
  // How a turn ended says nothing once something runs or asks, and a Butler's short name nothing beside the same title.
  const ended = lane === "idle" || lane === "done" || lane === "unknown" ? chat.ended : undefined, short = butler && butler.name !== chat.title ? butler.name : "";
  const wrap = scale > 1.3 ? "wrap" : "nowrap";
  return (
    <Tap role="button" state={{ selected: open }} disabled={item.dead}
      label={spoken([chat.title, butler && `Butler${short ? ` ${short}` : ""}`, task && `task ${task.n}${task.of ? ` of the Butler ${task.of}` : " of a Butler"}`, laneSays(lane), does, editor, ended && `the last turn ${ended === "failed" ? "failed" : "was stopped"}`,
        machine && `on ${machine.name}${machine.state === "online" ? "" : ", not answering"}`, `project ${project.name}`,
        chat.branch && `branch ${chat.branch}`, chat.starred && "starred", spokenAge(age), item.said && `says: ${item.said}`])}
      onPress={() => onOpen({ machine: chat.machine, id: chat.id, title: chat.title, project: chat.project, target: item.target })}
      style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: 58, marginLeft: item.inset ? 6 : 0, paddingHorizontal: 10, paddingVertical: 8, borderRadius: theme.radius.m, backgroundColor: open ? c.sel : "transparent" }}>
      {item.dot && <LaneDot lane={lane} />}
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
          <Txt size={15.5} w={open ? "600" : "500"} color={open ? c.txb : c.txh} lines={scale > 1.3 ? 3 : 1} style={{ flex: 1 }}>{chat.title}</Txt>
          {chat.starred && <View style={{ alignSelf: "center", marginRight: -5 }}><Icon name="star" size={13} color={c.warn} fill /></View>}
          <Txt size={12.5} color={lane === "work" ? c.ok : quiet}>{age}</Txt>
        </View>
        {(butler || task) && (
          <View style={{ flexDirection: "row", flexWrap: wrap, alignItems: "center", columnGap: 6, rowGap: 3 }}>
            <Icon name="concierge-bell" size={13} color={c.butler} />
            {task && <Txt size={13} w="600" color={c.txm}>{`#${task.n}`}</Txt>}
            <Txt size={13} color={butler ? c.butler : quiet} lines={1} style={{ flexShrink: 1 }}>{butler ? short || "Butler" : task?.of ?? "Butler task"}</Txt>
            {!!does && <Txt size={13} w={item.tasks!.asks ? "600" : "400"} color={item.tasks!.asks ? c.ask : c.txm} lines={scale > 1.3 ? 2 : 1} style={{ flexShrink: 1 }}>{does}</Txt>}
          </View>
        )}
        {(machines || named || (showBranch && !!chat.branch) || !!ended) && (
          <View style={{ flexDirection: "row", flexWrap: wrap, alignItems: "center", columnGap: 9, rowGap: 3 }}>
            {machines && machine && <MachineName machine={machine} on={open} />}
            {ended && <Txt size={12.5} w="600" color={ended === "failed" ? c.err : c.warn}>{ended === "failed" ? "Failed" : "Stopped"}</Txt>}
            {named && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}>
                <ProjectTile project={project} size={16} />
                <Txt size={13} color={mix(tintOf(project, c), 0.35, c.txm)} lines={1} style={{ flexShrink: 1 }}>{project.name}</Txt>
              </View>
            )}
            {showBranch && !!chat.branch && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 2 }}>
                <Icon name="git-branch" size={12} color={quiet} />
                <Txt size={13} color={quiet} lines={1} style={{ flexShrink: 1 }}>{chat.branch.split("/").pop()}</Txt>
              </View>
            )}
          </View>
        )}
        {!!editor && <Txt size={12.5} color={c.info} lines={scale > 1.3 ? 3 : 1}>{editor}</Txt>}
        {!!item.said && <Txt size={13} color={c.txm} lines={2}>{item.said}</Txt>}
      </View>
    </Tap>
  );
});

export const ProjectRow = memo(function ProjectRow({ item, machines, onFold, onNew }: {
  item: ProjectItem; machines: boolean; onFold: (p: Project) => void; onNew?: (p: Project) => void;
}) {
  const { c, theme } = useLook();
  const { project, machine, shut, count, lanes } = item;
  const waits = lanes.filter((l) => l === "ask").length, runs = lanes.length - waits;
  const canStart = onNew && project.id !== NO_PROJECT && machine?.state === "online" && machine.canStart !== false;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Tap role="button" state={{ expanded: !shut }} disabled={!count}
        label={spoken([project.name, machine && `on ${machine.name}`, `${count} ${count === 1 ? "chat" : "chats"}`, waits > 0 && `${waits} waiting on you`, runs > 0 && `${runs} working`])}
        onPress={() => onFold(project)}
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 9, minHeight: TAP, paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.radius.m }}>
        <ProjectTile project={project} size={22} />
        <Txt w="600" color={c.txb} lines={2} style={{ flexShrink: 1 }}>{project.name}</Txt>
        {machines && machine && <MachineName machine={machine} />}
        {/* A few dots say it; the label has the numbers. */}
        {lanes.slice(0, 4).map((l, i) => <LaneDot key={i} lane={l} />)}
        <View style={{ flex: 1 }} />
        {count > 0 && <Icon name={shut ? "chevron-right" : "chevron-down"} size={16} color={c.txd} />}
      </Tap>
      {canStart && <IconButton icon="plus" size={19} color={c.acc} label={`New chat in ${project.name} on ${machine.name}`} onPress={() => onNew(project)} />}
    </View>
  );
});

export const ButlerRow = memo(function ButlerRow({ item, machines, open, onOpen }: {
  item: ButlerItem; machines: boolean; open: boolean; onOpen: (c: OpenChat) => void;
}) {
  const { c, theme, scale } = useLook();
  const { pin, project, machine } = item, asks = pin.needs > 0, need = `${pin.needs} need${pin.needs === 1 ? "s" : ""} you`;
  return (
    <Tap state={{ selected: open }}
      label={spoken([`Butler ${pin.name}`, asks && need, machine && `on ${machine.name}${machine.state === "online" ? "" : ", not answering"}`, pin.line])}
      onPress={() => onOpen({ machine: pin.machine, id: pin.id, title: pin.name, project: pin.project })}
      style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: 62, marginHorizontal: 4, marginBottom: 6, paddingVertical: 9, paddingLeft: 14, paddingRight: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: open ? c.sel : c.panel2 }}>
      <View style={{ position: "absolute", left: -1, top: 12, bottom: 12, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: asks ? c.ask : c.butler }} />
      <ProjectTile project={project} size={34} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", flexWrap: scale > 1.3 ? "wrap" : "nowrap", alignItems: "center", columnGap: 8 }}>
          <Txt w="700" color={c.txb} lines={2} style={{ flexShrink: 1 }}>{pin.name}</Txt>
          {machines && machine && <MachineName machine={machine} on={open} />}
        </View>
        {!!pin.line && <Txt size={13} color={c.txm} lines={scale > 1.3 ? 3 : 1}>{pin.line}</Txt>}
        {asks && scale > 1.3 && <Txt size={13} w="700" color={c.ask}>{need}</Txt>}
      </View>
      {asks && scale <= 1.3 ? (
        <View style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 99, backgroundColor: c.ask }}>
          <Txt size={12} w="700" lead={1.2} color={c.canvas}>{need}</Txt>
        </View>
      ) : !asks && pin.state === "work" ? <LaneDot lane={machine?.state === "online" ? "work" : "lost"} /> : null}
    </Tap>
  );
});

/** Why a desktop's list is short: it gives this phone only the chats it started. */
export function LimitNote({ machine }: { machine: Machine }) {
  const { c, theme } = useLook();
  return (
    <View accessible style={{ flexDirection: "row", gap: 11, marginHorizontal: 4, marginTop: 8, marginBottom: 4, padding: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel2 }}>
      <Icon name="lock" size={18} />
      <Txt size={13.5} color={c.txm} lead={1.4} style={{ flex: 1 }}>
        {`Only the chats this phone started on ${machine.name} are here. To see the others, raise this phone's access on ${machine.name}, under Settings, Nodes.`}
      </Txt>
    </View>
  );
}

/** A lane's heading. The long lanes fold. */
export function LaneHead({ item, onFold }: { item: Extract<Item, { t: "lane" }>; onFold: () => void }) {
  const { c } = useLook();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: item.fold ? TAP : 36, paddingHorizontal: 10, marginTop: 8 }}>
      <LaneDot lane={item.lane} />
      <Txt size={13} w="600" color={c.txd} accessibilityRole="header" accessibilityLabel={`${item.label}, ${item.count}`}>{item.label}</Txt>
      <Txt size={12.5} color={c.txd} accessibilityElementsHidden importantForAccessibility="no">{item.count}</Txt>
      {item.fold && (
        <Tap label={item.fold === "open" ? `Hide: ${item.label}` : `Show: ${item.label}`} state={{ expanded: item.fold === "open" }} onPress={onFold} down={{ opacity: 0.6 }}
          style={{ marginLeft: "auto", minHeight: TAP, minWidth: 56, alignItems: "flex-end", justifyContent: "center" }}>
          <Txt size={13} w="600" color={c.acc}>{item.fold === "open" ? "Hide" : "Show"}</Txt>
        </Tap>
      )}
    </View>
  );
}

export function Head({ label, count }: { label: string; count: number }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={`${label}, ${count}`} style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: 36, paddingHorizontal: 10, marginTop: 6 }}>
      <Txt size={13} w="600" color={c.txd}>{label}</Txt>
      <Txt size={12.5} color={c.txd}>{count}</Txt>
    </View>
  );
}

/** On All: whose desktop, and which of its workspaces, the rows below are. */
export function GroupHead({ item }: { item: Extract<Item, { t: "group" }> }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={`${item.workspace} workspace on ${item.machine}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 30, paddingHorizontal: 10, marginTop: item.first ? 0 : 6 }}>
      <Txt size={12.5} w="600" color={item.up ? c.info : c.txd} lines={1} style={{ flexShrink: 1 }}>{item.machine}</Txt>
      <Txt size={12.5} color={c.txd}>/</Txt>
      <Txt size={12.5} w="500" color={c.txm} lines={1} style={{ flexShrink: 1 }}>{item.workspace}</Txt>
      <View style={{ flex: 1, minWidth: 12, height: 1, marginLeft: 4, backgroundColor: c.line }} />
    </View>
  );
}

export function ButlersHead() {
  const { c } = useLook();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel="Butlers" style={{ flexDirection: "row", alignItems: "center", gap: 7, marginTop: 10, marginBottom: 9, marginHorizontal: 8 }}>
      <Icon name="concierge-bell" size={14} color={c.butler} />
      <Txt size={13} w="600" color={c.butler}>Butlers</Txt>
    </View>
  );
}

export const rowAge = (chat: Chat, now: number): string => ageOf(chat.at, now);
