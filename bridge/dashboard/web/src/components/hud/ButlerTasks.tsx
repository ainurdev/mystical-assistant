import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { TASK_SORTS, type TaskOrder, type TaskSort } from "../../lib/butlertasks";

/* A Butler's task chats beneath its row in PROJECTS (lib/butlertasks): a fold of
   its own next to AgentTree's, shut until you open it, since a Butler's tasks run
   to hundreds and its agents are a handful. The head says what is going on inside
   whatever is folded. The rows are the panel's own (SessionsPanel rowFor), so a
   task looks and acts here as it does in every other tab.

   It holds no state: SessionsPanel does, because the rows it draws tell the agents
   poll which chats to ask for, and that is settled per render of the panel. */

export function ButlerTasks({ total, found, working, waiting, asks, fresh, q, onQ, order, onOrder, page, onPage, onToggle, children }: {
  total: number;
  found?: number;            // how many the sidebar's search is about; absent while it has none here
  working: number; waiting: number; asks: number; fresh: number;
  q: string; onQ: (q: string) => void;
  order: TaskOrder; onOrder: (o: TaskOrder) => void;
  page: { page: number; pages: number; from: number; to: number; total: number } | null;   // null: folded
  onPage: (page: number) => void;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const by = TASK_SORTS.find((x) => x.id === order.by)!;
  const way = order.desc ? by.down : by.up;
  const many = (found ?? total) > 1;
  return (
    <div className="ma-tree btasks" onClick={(e) => e.stopPropagation()}>
      <div className="ma-tr-head">
        <button type="button" className="ma-tr-fold" aria-expanded={!!page} onClick={onToggle}>
          <span aria-hidden className="ma-tr-car">{page ? "▾" : "▸"}</span>
          <span>{found != null && found < total ? `${found} of ` : ""}{total} task{total === 1 ? "" : "s"}</span>
          {asks > 0 && <span className="ma-tr-needs">{asks} need{asks === 1 ? "s" : ""} you</span>}
          {working > 0 && <span className="ma-tr-live">{working} working</span>}
          {waiting > 0 && <span className="ma-tr-wait">{waiting} waiting</span>}
          {fresh > 0 && <span className="btasks-new">{fresh} new</span>}
        </button>
      </div>
      {page && many && (
        <div className="btasks-bar">
          <label className="btasks-q">
            <Search size={11} strokeWidth={2.2} aria-hidden />
            <input value={q} onChange={(e) => onQ(e.target.value)} placeholder="Search tasks" aria-label="Search this Butler's tasks"
              title="Title, branch, project, machine or #task ID"
              onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); onQ(""); } }} />
          </label>
          <select className="ma-sort" aria-label="Order tasks by" title="Order tasks by, saved on this device" value={order.by}
            onChange={(e) => { const o = TASK_SORTS.find((x) => x.id === e.target.value as TaskSort)!; onOrder({ by: o.id, desc: o.desc }); }}>
            {TASK_SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <button type="button" className="btasks-b" onClick={() => onOrder({ by: order.by, desc: !order.desc })}
            title={`${way}: turn it round`} aria-label={`Order: ${way}. Turn it round`}>
            {order.desc ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />}
          </button>
        </div>
      )}
      {children}
      {page && page.total === 0 && <div className="btasks-none">No task matches “{q.trim()}”</div>}
      {page && page.pages > 1 && (
        <div className="btasks-foot">
          <span aria-live="polite">{page.from}–{page.to} of {page.total}</span>
          <button type="button" className="btasks-b" disabled={page.page === 0} onClick={() => onPage(page.page - 1)} aria-label="Previous tasks" title="Previous tasks">
            <ChevronLeft size={13} aria-hidden />
          </button>
          <button type="button" className="btasks-b" disabled={page.page >= page.pages - 1} onClick={() => onPage(page.page + 1)} aria-label="Next tasks" title="Next tasks">
            <ChevronRight size={13} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
