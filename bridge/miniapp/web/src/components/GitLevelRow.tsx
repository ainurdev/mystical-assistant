import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { GIT_LEVELS, gitLevelSays, type GitLevel, type GitLevelState } from "../lib/gitlevel";

/* GIT in the run settings (bridge/gitlevel.py), as the dashboard's session popover
   has it: may the agent commit or push in this chat. The lit segment is the level in
   force wherever it comes from; a tap sets this chat's. Under it, where the level
   comes from, and the two moves that matter: make this chat's pick the project's,
   or drop it and follow the project again. This machine's own level stays on the
   dashboard. */

export function GitLevelRow({ sessionId }: { sessionId: string }) {
  const qc = useQueryClient();
  const key = ["git-level", sessionId];
  const q = useQuery({ queryKey: key, queryFn: () => api.gitLevel(sessionId) });
  const [err, setErr] = useState<string | null>(null);
  const s = q.data;
  async function put(scope: "chat" | "project", level: GitLevel | null) {
    setErr(null);
    try {
      qc.setQueryData<GitLevelState>(key, await api.setGitLevel(sessionId, scope, level));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't save.");
    }
  }
  async function toProject() {
    if (!s) return;
    await put("project", s.level);
    await put("chat", null);
  }
  return (
    <div className="px-1 pb-1.5">
      <div className="px-1 py-1 text-[10px] tracking-[1.5px] text-muted-foreground">GIT</div>
      <div role="group" aria-label="Git: may the agent commit or push" className="sb-seg">
        {GIT_LEVELS.map((o) => (
          <button key={o.id} type="button" aria-pressed={s?.level === o.id} title={o.tip} disabled={!s}
            className="min-h-[36px]" onClick={() => void put("chat", o.id)}>{o.label}</button>
        ))}
      </div>
      {s && (
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-muted-foreground">
          <span>{gitLevelSays(s)}</span>
          {s.source === "chat" && s.project_key && (
            <>
              <button type="button" className="min-h-[28px] text-[var(--acc)]" onClick={() => void toProject()}>
                for the project
              </button>
              <button type="button" className="min-h-[28px] text-[var(--acc)]" onClick={() => void put("chat", null)}>
                follow project
              </button>
            </>
          )}
        </div>
      )}
      {(err || q.error) && (
        <div className="mt-1 px-1 text-[11px]" style={{ color: "var(--err)" }}>
          {err ?? "Couldn't load the Git level."}
        </div>
      )}
    </div>
  );
}
