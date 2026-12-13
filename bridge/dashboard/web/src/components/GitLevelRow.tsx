/** The session popover's GIT row (lib/gitlevel, bridge/gitlevel.py): Off / Ask / Commit / Push
 *  for this chat, one tap. The lit segment is the level in force wherever it comes from; a tap
 *  sets this chat's. Under it, where the level comes from, and the two moves that matter:
 *  make this chat's pick the project's, or drop it and follow the project again. */
import { useQuery } from "@tanstack/react-query";
import { req } from "../api";
import { main, queryClient } from "../lib/queries";
import { GIT_LEVELS, gitLevelSays, type GitLevel, type GitLevelState, type GitScope } from "../lib/gitlevel";
import { notify } from "./hud/Notifications";

const link = { border: 0, background: "transparent", padding: 0, cursor: "pointer", font: "inherit", color: "var(--acc)" } as const;

export function GitLevelRow({ sessionId }: { sessionId: string }) {
  const opts = main.gitLevel({ session: sessionId });
  const q = useQuery(opts);
  const s = q.data;
  const put = async (scope: GitScope, key: string | null, level: GitLevel | null) => {
    try {
      const next = await req<GitLevelState>("/local/git-level", { method: "POST", body: { scope, key, level, session: sessionId } });
      queryClient.setQueryData(opts.queryKey, next);
    } catch (e) { notify("error", `Git level not saved: ${(e as Error).message}`); }
  };
  const toProject = async () => {
    if (!s?.project_key) return;
    await put("project", s.project_key, s.level);
    await put("chat", sessionId, null);
  };
  return (
    <div className="pb-pr"><b title="Whether the agent may commit or push in this chat">Git</b>
      <div style={{ display: "grid", gap: 4 }}>
        <div className="pb-sg" role="group" aria-label="Git: may the agent commit or push">
          {GIT_LEVELS.map((o) => (
            <button key={o.id} type="button" aria-pressed={s?.level === o.id} title={o.tip} disabled={!s}
              onClick={() => void put("chat", sessionId, o.id)}>{o.label}</button>
          ))}
        </div>
        {s && (
          <span style={{ fontSize: "var(--t9)", color: "var(--txl)", display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span>{gitLevelSays(s)}{s.on_machine ? ` · on ${s.on_machine}` : ""}</span>
            {s.source === "chat" && s.project_key && (
              <>
                <button type="button" style={link} onClick={() => void toProject()}
                  title={s.on_machine ? `Make this the project's level on ${s.on_machine}, for every chat in it there` : "Make this the project's level, for every chat in it"}>for the project</button>
                <button type="button" style={link} onClick={() => void put("chat", sessionId, null)}
                  title="Drop this chat's pick and follow the project">follow project</button>
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
