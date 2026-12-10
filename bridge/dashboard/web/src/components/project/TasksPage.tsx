/* PROJECT ▸ Project tasks (bridge/worklist.py): everything WORK did, rows, Start with its flow
 * and branch, Answer, refine, edit, add, Bring in and Bring in many, with a search, the Open /
 * Needs you / Mine / Done chips, groups with their counts and long groups folded
 * (lib/projectpane taskGroups). "Mine" is what this chat added (worklist added_in); such a row
 * says so. The screens take over the page as they took over the tab. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Inbox, Plus } from "lucide-react";
import { Add, Edit, Refine, Row, useWork, type Item, type Screen } from "../WorkPanel";
import { useNeeds } from "../hud/Notifications";
import { taskCounts, taskGroups, type TaskFilter } from "../../lib/projectpane";
import { Chips, Find } from "./bits";

export function TasksPage({ chat, project, bar, adding, onAsk, onOpenChat }: {
  chat: string | null; project: string | null; bar: (a?: ReactNode) => ReactNode;
  /** + Task on the overview: bumped, the page opens on Add. */
  adding: number;
  onAsk: (text: string) => void; onOpenChat: (id: string) => void;
}) {
  const [screen, setScreen] = useState<Screen>(() => (adding ? { k: "add", tab: "write" } : { k: "list" }));
  const seen = useRef(adding);
  useEffect(() => { if (adding !== seen.current) { seen.current = adding; setScreen({ k: "add", tab: "write" }); } }, [adding]);
  const work = useWork(chat, project, screen.k === "refine");
  const asking = useNeeds();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const items = work.data?.items ?? [];
  const back = () => setScreen({ k: "list" });
  const failed = work.error ? <p className="ds-err wl-err" role="alert">{work.error}</p> : null;
  const actions = (
    <>
      <button type="button" className="pj-act" onClick={() => setScreen({ k: "add", tab: "write" })}><Plus size={13} aria-hidden />Task</button>
      <button type="button" className="pj-act" onClick={() => setScreen({ k: "add", tab: "bring" })}><Inbox size={13} aria-hidden />Bring in</button>
    </>
  );

  if (screen.k === "refine" || screen.k === "edit" || screen.k === "add") {
    const item = screen.k === "add" ? null : items.find((i) => i.id === screen.id);
    if (screen.k === "add" || item) return (
      <>
        {bar()}
        <div className="pj-body mscroll ds wl" data-sheet="">
          {failed}
          {screen.k === "add" ? <Add tab={screen.tab} items={items} session={chat} call={work.call} onAsk={onAsk} back={back} setTab={(tab) => setScreen({ k: "add", tab })} />
            : screen.k === "refine" ? <Refine item={item!} call={work.call} back={back} />
            : <Edit key={item!.id} item={item!} items={items} call={work.call} back={back} />}
        </div>
      </>
    );
  }

  // A task whose session, part or merge asks you something needs you, with the question.
  const askOf = (i: Item) => asking.find((a) => i.sessions?.includes(a.subject));
  const groupOf = (i: Item) => (askOf(i) ? "needs" : i.group);
  const c = taskCounts(items, groupOf, chat);
  const groups = taskGroups(items, groupOf, filter, q, chat, open);
  const todoIds = items.filter((i) => i.state === "todo").map((i) => i.id);
  const move = (item: Item, up: boolean) => {
    const at = todoIds.indexOf(item.id), to = at + (up ? -1 : 1);
    if (at < 0 || to < 0 || to >= todoIds.length) return;
    const next = [...todoIds];
    [next[at], next[to]] = [next[to], next[at]];
    void work.call("reorder", { ids: next });
  };
  return (
    <>
      {bar(actions)}
      <div className="pj-tools">
        <Find value={q} onChange={setQ} placeholder="Find a task" count={items.length ? String(items.length) : undefined} />
        <Chips<TaskFilter> label="Which tasks" value={filter} onPick={setFilter} chips={[
          { id: "open", label: "Open", n: c.open }, { id: "needs", label: "Needs you", n: c.needs },
          { id: "mine", label: "Mine", n: c.mine, title: "Added from this chat" }, { id: "done", label: "Done", n: c.done }]} />
      </div>
      <div className="pj-body mscroll ds wl">
        {failed}
        {!work.data && !work.error ? <p className="dg-empty pj-pad">Reading the list…</p> : null}
        {work.data && !items.length ? <p className="dg-empty pj-pad">Nothing yet. Add tasks yourself, or ask an agent to bring them in from a tracker or your notes. Agents only change this list when you ask, and only you start a task.</p> : null}
        {items.length && !groups.length ? <p className="dg-empty pj-pad">{q ? "No task matches." : filter === "mine" ? "This chat hasn't added a task." : "Nothing here."}</p> : null}
        {groups.map((g) => (
          <section key={g.key} aria-label={g.label}>
            <h3 className="wl-g" data-g={g.key}>{g.label} <i>{g.count}</i></h3>
            <ul className="wl-rows">
              {g.rows.map((r) => {
                if (r.k === "fold") return (
                  <li key={`fold-${r.id}`} className="pj-fold pj-fold-t">
                    <button type="button" onClick={() => setOpen((s) => new Set(s).add(r.id))}><ChevronRight size={12} aria-hidden />{r.label}</button>
                  </li>
                );
                const i = r.item, at = todoIds.indexOf(i.id);
                return <Row key={i.id} item={i} group={groupOf(i)} ask={askOf(i)} items={items} canUp={at > 0} canDown={at >= 0 && at < todoIds.length - 1}
                  onOpen={onOpenChat} call={work.call} go={setScreen} onMove={(up) => move(i, up)} mine={!!chat && i.added_in === chat} />;
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
