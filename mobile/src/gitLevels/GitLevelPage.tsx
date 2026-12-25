/* Whether agents may commit and push in one chat, or in one project: what is set where, and what holds. It only shows,
   and says where to change it. shared/gitLevels/client.ts has why. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  exactDesktop, FROM_WORDS, gapWords, inForce, levelWords, NOT_A_LOCK, NOTHING_PICKED, problemWords, triesAgain,
  type GitKnown, type GitLevel, type GitLevelProblem, type GitSeen, type GitTarget,
} from "../../../shared/gitLevels/index.ts";
import { Button, Group, Label, Txt } from "../sidebar";
import type { Cut, GitLevels } from "./gitLevels";
import { Buttons, Cares, Fact, Note, Page } from "./parts";

export interface GitLevelPageProps {
  levels: GitLevels; nodeId: string; target: GitTarget;
  /** The desktop's name as the sidebar shows it, until it says its own. */
  desktop: string;
  onClose: () => void;
  /** Opens the desktop's own level (#79). Left out: the page only says where that is. */
  onDesktopLevel?: (nodeId: string) => void;
}

export function GitLevelPage(p: GitLevelPageProps) {
  // A project opened from its chat: Back leads to the chat again.
  const [project, setProject] = useState<string | null>(null), given = p.target.scope === "chat" ? p.target.chatId : p.target.key;
  const chat = p.target.scope === "chat", target: GitTarget = chat && project !== null ? { scope: "project", key: project } : p.target;
  return <One key={`${p.nodeId}|${p.target.scope}|${given}|${project ?? ""}`} {...p} target={target} first={target === p.target} onClose={target === p.target ? p.onClose : () => setProject(null)} onProject={chat && project === null ? setProject : undefined} />;
}

interface Got { cut: Cut | null; seen: GitSeen | null; problem: GitLevelProblem | null; asking: boolean }

function One({ levels, nodeId, target, desktop, first, onClose, onProject, onDesktopLevel }: GitLevelPageProps & { first: boolean; onProject?: (key: string) => void }) {
  const [at] = useState(target), cut = useSyncExternalStore(levels.subscribe, () => levels.cut(nodeId));
  const [got, setGot] = useState<Got>({ cut, seen: null, problem: null, asking: true });
  // Shut out since that was read: it is gone in the same moment, with the answer still on its way, and nothing asks by itself.
  const shut = got.cut !== cut, { seen, problem, asking }: Omit<Got, "cut"> = shut ? { seen: null, problem: cut?.problem ?? null, asking: false } : got;
  // Whatever comes in for an earlier wave is for a page nobody is on any more.
  const wave = useRef(0);

  async function read() {
    const mine = ++wave.current, from = levels.cut(nodeId);
    setGot((g) => (g.cut === from ? { ...g, asking: true } : { cut: from, seen: null, problem: null, asking: true }));
    const r = await levels.at(nodeId).see(at);
    if (mine !== wave.current || levels.cut(nodeId) !== from) return;
    // What can't be read now isn't shown as if it still held.
    setGot({ cut: from, seen: r.ok ? r.value : null, problem: r.ok ? null : r.problem, asking: false });
  }
  const latest = useRef({ read, shut });
  useEffect(() => { latest.current = { read, shut }; });
  useEffect(() => {
    void latest.current.read();
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") away = true;
      if (s === "active" && away) { away = false; if (!latest.current.shut) void latest.current.read(); }
    });
    return () => { wave.current++; sub.remove(); };
  }, []);

  const name = seen?.desktop ?? desktop, where = seen ? `${seen.name}\nOn ${exactDesktop(seen)}` : `On ${desktop} (${nodeId.slice(0, 6)})`;
  return (
    <Page step="look" title={at.scope === "chat" ? "Agents and Git in this chat" : "Agents and Git in this project"} where={where} first={first} onBack={onClose}>
      {asking && <Note say>{seen ? `Reading it once more on ${name}…` : `Asking ${name}…`}</Note>}
      {problem && !asking && <><Note say tone="bad">{problemWords(problem, name)}</Note>{(shut || triesAgain(problem)) && <Buttons><Button label="Look again" onPress={() => void read()} /></Buttons>}</>}
      {seen?.state === "unknown" && <><Txt size={18} w="700">Unknown</Txt><Note>{seen.why}</Note></>}
      {seen?.state === "known" && <Known seen={seen} busy={asking} onAgain={() => void read()} onProject={onProject} onDesktopLevel={onDesktopLevel && (() => onDesktopLevel(nodeId))} />}
    </Page>
  );
}

function Known({ seen, busy, onAgain, onProject, onDesktopLevel }: { seen: GitKnown; busy: boolean; onAgain: () => void; onProject?: (key: string) => void; onDesktopLevel?: () => void }) {
  const { scope } = seen.target, { picks, now } = seen, without = inForce({ ...picks, [scope]: null }), gap = gapWords(seen, now.level);
  const set = (l: GitLevel | null) => (l ? levelWords(l) : "Not set");
  return (
    <>
      <Group>
        <Fact first strong name="What holds now" value={`${levelWords(now.level)}, ${FROM_WORDS[now.from]}`} />
        {scope === "chat" && <Fact name="This chat" value={set(picks.chat)} />}
        <Fact name={scope === "chat" ? "Its project" : "This project"} value={seen.project === null ? "In no project" : `${set(picks.project)}\n${seen.project}`} />
        <Fact name="The whole desktop" value={set(picks.machine)} />
        {picks[scope] !== null && <Fact name={`Without this ${scope}'s own level`} value={`${levelWords(without.level)}, ${FROM_WORDS[without.from]}`} />}
      </Group>
      {gap && <Cares of={[gap]} />}
      {now.from === "default" && <Note>{NOTHING_PICKED}</Note>}
      <Note>The nearest one that is set wins: the chat's, then its project's, then the desktop's.</Note>
      <Buttons>
        <Button label="Look again" disabled={busy} onPress={onAgain} />
        {onProject && seen.project && <Button label="The project's level" disabled={busy} onPress={() => onProject(seen.project!)} />}
        {onDesktopLevel && <Button label="The desktop's level" disabled={busy} onPress={onDesktopLevel} />}
      </Buttons>
      <Label>To change it</Label>
      <Note>{seen.locked}</Note>
      <Label>What it can and can't do</Label>
      {NOT_A_LOCK.map((x) => <Note key={x}>{x}</Note>)}
    </>
  );
}
