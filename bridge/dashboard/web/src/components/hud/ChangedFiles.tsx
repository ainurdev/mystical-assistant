/** Changed files as every Git list draws them: one line each, the name first, what
 *  room is left for its folder, then +/- and the status letter. As a List, or a Tree
 *  of the repository's folders (lib/filesview holds the choice, lib/changedfiles the
 *  rows). A moved file is one row that says both ends.
 *
 *  The pieces are apart because the rail's CHANGES is virtualised and has stage and
 *  discard on its rows; every other list is ChangedFiles whole, which only opens.
 *  Folders are buttons with aria-expanded, not an ARIA tree: half of a virtualised
 *  tree isn't in the page, and Tab already walks what is. */
import { Fragment, useMemo, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ChevronRight, List, ListTree } from "lucide-react";
import { baseName, dirName, moveLabel, rowLabel, rowTitle, treeItems, type ChangeRow, type Folder } from "../../lib/changedfiles";
import { FileIcon } from "../../lib/fileicon";
import { setFilesView, toggleShut, useFilesView, useShut } from "../../lib/filesview";
import "./changedfiles.css";

// Colour only where it tells something: added green, deleted red, moved blue, the rest grey.
const COLOR: Record<string, string> = { A: "var(--ok)", "?": "var(--ok)", D: "var(--err)", R: "var(--info)", C: "var(--info)" };

/** List or Tree, for the panel's head: it covers every list under it. */
export function ViewToggle() {
  const view = useFilesView();
  return <span className="cf-view" role="group" aria-label="Show files as">
    {([["list", "List", List], ["tree", "Tree", ListTree]] as const).map(([v, name, Icon]) => (
      <button key={v} type="button" className="gp-ib" aria-pressed={view === v} aria-label={name}
        title={v === "list" ? "Files as a list" : "Files as a folder tree"} onClick={() => setFilesView(v)}><Icon size={13} /></button>
    ))}
  </span>;
}

/** A folder's path cut at its start, so the nearest folder shows. `dir=rtl` does the cutting,
 *  and the bdi keeps a leading dot (.github) from being thrown to the other end. */
const Dir = ({ path, className = "gp-dir" }: { path: string; className?: string }) =>
  <span className={className} dir="rtl"><bdi dir="ltr">{path}</bdi></span>;

const Indent = ({ depth }: { depth: number }) => (depth ? <span className="cf-in" style={{ width: Math.min(depth, 10) * 12 - 6 }} /> : null);

export function FileRow({ row: r, depth, onOpen, onMenu, expanded, current, mark, children }: {
  row: ChangeRow;
  /** In a tree: how deep. Its folders are the lines above, so the row doesn't say them again. */
  depth?: number;
  onOpen: () => void;
  onMenu?: (e: MouseEvent) => void;
  expanded?: boolean;
  /** The file open beside the list. */
  current?: boolean;
  /** Before the figures: ✦, edited this session. */
  mark?: ReactNode;
  /** Hover actions, in the figures' place. */
  children?: ReactNode;
}) {
  const tree = depth !== undefined;
  const m = r.old ? moveLabel(r.old, r.path) : null;
  return (
    <div className="trow gp-row" role="button" tabIndex={0} title={rowTitle(r)} aria-label={rowLabel(r)} aria-expanded={expanded} aria-current={current || undefined}
      onClick={onOpen} onContextMenu={onMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;   // not its buttons' keys
        e.preventDefault();
        onOpen();
      }}>
      {tree && <Indent depth={depth} />}
      <FileIcon name={r.path} size={14} />
      {m?.name && <><span className="cf-old">{m.name}</span><span className="cf-to">→</span></>}
      <span className="gp-name">{baseName(r.path)}</span>
      {m?.from !== undefined
        ? <span className="cf-mv">
          {tree ? <><span className="cf-to">from</span><Dir path={dirName(r.old!) || "(root)"} /></>
            : <><Dir path={m.from} /><span className="cf-to">→</span><Dir path={m.to!} className="gp-dir cf-new" /></>}
        </span>
        : <Dir path={tree ? "" : dirName(r.path)} />}
      {mark}
      {(!r.old || r.add > 0 || r.del > 0) && <span className="gp-fig"><i>+{r.add}</i>{r.del > 0 && <i>−{r.del}</i>}</span>}
      {children && <span className="gp-racts">{children}</span>}
      <span className="gp-st" style={{ color: COLOR[r.mark] ?? "var(--txl)" }}>{r.mark === "?" ? "U" : r.mark}</span>
    </div>
  );
}

/** "3 moved", beside a count of files: why git's own count can be higher. */
export function MovedCount({ rows }: { rows: ChangeRow[] }) {
  const n = new Set(rows.filter((r) => r.old).map((r) => r.path)).size;
  return n ? <span className="cf-n" title="A moved file counts once here. Git counts one nobody staged as two: a deletion and a new file.">{n} moved</span> : null;
}

export function FolderRow({ folder: f, list }: { folder: Folder; list: string }) {
  const keys = (e: KeyboardEvent) => {
    if (e.key !== (f.open ? "ArrowLeft" : "ArrowRight")) return;
    e.preventDefault();
    toggleShut(list, f);
  };
  return (
    <button type="button" className="trow gp-row cf-folder" aria-expanded={f.open} title={f.path}
      aria-label={`${f.path}, ${f.count} ${f.count === 1 ? "file" : "files"}`} onClick={() => toggleShut(list, f)} onKeyDown={keys}>
      <Indent depth={f.depth} />
      <ChevronRight size={12} aria-hidden />
      <Dir path={f.label} />
      <span className="gp-fig">{f.count}</span>
    </button>
  );
}

/** A whole list that only opens its files: a commit's, a comparison's, the inspector's.
 *  Rows out of view cost no layout (.vskip-row). `list` names it for its shut folders. */
export function ChangedFiles({ rows, list, onOpen, open, under, current, mark }: {
  rows: ChangeRow[]; list: string; onOpen: (path: string) => void;
  /** The path opened in place, and what shows below it. */
  open?: string | null; under?: ReactNode;
  current?: (r: ChangeRow) => boolean; mark?: (r: ChangeRow) => ReactNode;
}) {
  const tree = useFilesView() === "tree";
  const shut = useShut(list);
  const items = useMemo(() => (tree ? treeItems(rows, shut) : rows.map((row) => ({ kind: "file" as const, key: row.key, row, depth: undefined }))), [rows, tree, shut]);
  return <div className="vskip-row">
    {items.map((i) => (i.kind === "folder" ? <FolderRow key={i.key} folder={i} list={list} />
      : <Fragment key={i.key}>
        <FileRow row={i.row} depth={i.depth} onOpen={() => onOpen(i.row.path)} expanded={under === undefined ? undefined : open === i.row.path}
          current={current?.(i.row)} mark={mark?.(i.row)} />
        {open === i.row.path && under}
      </Fragment>))}
  </div>;
}
