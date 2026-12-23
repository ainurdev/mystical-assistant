/** A Git inspection follows the source captured in the tab ID, even after
 *  reattaching the rail, selecting another task or restoring a saved split. */
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { fileLabel, type InspectItem } from "../../lib/itemtabs";
import { code } from "../../lib/queries";
import { DiffText } from "./CommitTab";
import { ReadOnlyDiff } from "./EditorTab";
import { MovedPaths } from "./MovedPaths";

export function InspectionPane({ file, visible }: { file: InspectItem; visible: boolean }) {
  const { session, task, tree, expected, ref, sha, path } = file;
  const q = useQuery({ ...code.inspectDiff({ session, task, tree, expected, ref, sha, path, pane: 1 }),
    enabled: visible, staleTime: 0 });
  const source = [fileLabel(file).sub, tree, !sha && (ref ? "Branch comparison" : "Uncommitted")].filter(Boolean).join(" · ");
  return <div className="gi-pane">
    {q.isPending ? <p>Reading diff…</p> : q.isError ? <p role="alert">{q.error.message}</p>
      : "diff" in q.data ? <div className="mscroll"><DiffText path={path} diff={q.data.diff} /></div>
      : <ReadOnlyDiff path={q.data.path ?? path} before={q.data.before} after={q.data.after}>
        {q.data.old_path && <MovedPaths from={q.data.old_path} to={q.data.path ?? path}>
          {q.data.before === q.data.after && "No edits"}
        </MovedPaths>}
      </ReadOnlyDiff>}
    <footer>
      <b>Read-only</b>
      <span title={source}>{source}</span>
      <button type="button" className="gp-ib" title="Refresh diff" aria-label="Refresh diff" disabled={q.isFetching}
        onClick={() => void q.refetch()}><RefreshCw size={13} /></button>
    </footer>
  </div>;
}
