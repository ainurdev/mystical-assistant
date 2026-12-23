/** Over the diff of a file that moved: where it was and where it is now, marked
 *  as the diff below marks a removed and an added line. */
import { Fragment, type ReactNode } from "react";
import { pathDiff } from "../../lib/gitmoves";
import "./movedpaths.css";

/** A long path wraps after a slash before it breaks a name. */
const wrap = (p: string) => (p.match(/[^/]*\/|[^/]+/g) ?? []).map((s, i) => <Fragment key={i}>{s}<wbr /></Fragment>);

export function MovedPaths({ from, to, children }: { from: string; to: string; children?: ReactNode }) {
  const d = pathDiff(from, to);
  const folder = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
  return <div className="mv">
    <dl>
      <div data-t="del"><dt>{folder(from) === folder(to) ? "Renamed from" : "Moved from"}</dt><dd>{wrap(d.head)}<b>{wrap(d.from)}</b>{wrap(d.tail)}</dd></div>
      <div data-t="add"><dt>To</dt><dd>{wrap(d.head)}<b>{wrap(d.to)}</b>{wrap(d.tail)}</dd></div>
    </dl>
    {children && <span className="mv-note">{children}</span>}
  </div>;
}
