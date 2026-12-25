/* The changed files of one checkout and the commit made from them. */
import { useState } from "react";
import { View } from "react-native";
import { fileSays, inNextCommit, MESSAGE_MAX, partly, plural, type Doing, type FileRow, type GitClient, type GitState, type Place } from "../../../shared/git/index.ts";
import { Button, Group, Label } from "../sidebar";
import { Acts, Diff, Field, Note, Row, Trouble, useRead } from "./parts";

const STEP = 60;

export function Changes({ client, desktop, state, busy, message, onMessage, onAsk, onOpenFile }: {
  client: GitClient; desktop: string; state: GitState; busy: boolean; message: string; onMessage: (s: string) => void;
  onAsk: (doing: Doing) => void; onOpenFile?: (at: { place: Place; path: string }) => void;
}) {
  const staged = state.files.filter((f) => f.staged), rest = state.files.filter((f) => f.unstaged || f.conflict);
  const all = !staged.length, n = inNextCommit(state).length, free = (l: FileRow[]) => l.filter((f) => !f.conflict && !f.nested);
  const list = { client, desktop, state, busy, onAsk, onOpenFile };
  if (!state.files.length) return null;
  return (
    <View>
      {staged.length > 0 && <Files {...list} label={`Staged, ${staged.length}`} rows={staged} side="staged" />}
      {staged.length > 0 && <Acts><Button label="Unstage all" disabled={busy} onPress={() => onAsk({ do: "unstage", files: staged })} /></Acts>}
      {rest.length > 0 && <Files {...list} label={staged.length ? `Not staged, ${rest.length}` : plural(rest.length, "changed file")} rows={rest} side="rest" />}
      {free(rest).length > 0 && <Acts><Button label={staged.length ? "Stage the rest" : "Stage all"} disabled={busy} onPress={() => onAsk({ do: "stage", files: free(rest) })} /></Acts>}

      <Label>Commit</Label>
      {state.place.branch ? (
        <>
          <Field many label="Commit message" value={message} onChange={onMessage} disabled={busy} max={MESSAGE_MAX} hint="What changed, and why" />
          <Acts>
            <Button primary label={all ? `Commit ${n === 1 ? "the file" : `all ${n} files`}` : `Commit ${plural(n, "staged file")}`} disabled={busy || !message.trim()} onPress={() => onAsk({ do: "commit", what: all ? "all" : "staged", message })} />
            {/* Only into an empty box, so nobody's words are written over. */}
            {!message.trim() && <Button label="Let a model write it…" disabled={busy} onPress={() => onAsk({ do: "draft" })} />}
          </Acts>
          {!message.trim() && <Note>Write a message to commit.</Note>}
        </>
      ) : <Note tone="care">This checkout is on no branch, so a commit could get lost. Switch to a branch on the desktop.</Note>}
    </View>
  );
}

function Files({ client, desktop, state, rows, side, label, busy, onAsk, onOpenFile }: {
  client: GitClient; desktop: string; state: GitState; rows: FileRow[]; side: "staged" | "rest"; label: string; busy: boolean;
  onAsk: (doing: Doing) => void; onOpenFile?: (at: { place: Place; path: string }) => void;
}) {
  const [open, setOpen] = useState<string | null>(null), [shown, setShown] = useState(STEP);
  return (
    <View>
      <Label>{label}</Label>
      <Group>
        {rows.slice(0, shown).map((f, i) => (
          <Row key={f.path} first={!i} mono title={f.path} sub={fileSays(f)} end={f.nested ? undefined : `+${f.add} −${f.del}`} tone={f.conflict ? "bad" : "quiet"}
            spoken={`${f.path}, ${fileSays(f)}, ${f.add} added, ${f.del} removed`} open={open === f.path} onPress={() => setOpen(open === f.path ? null : f.path)}>
            {open === f.path && (
              <>
                <FileDiff client={client} desktop={desktop} state={state} file={f} />
                <Acts>
                  {!f.conflict && !f.nested && (side === "staged" ? <Button label="Unstage" disabled={busy} onPress={() => onAsk({ do: "unstage", files: [f] })} /> : <Button label="Stage" disabled={busy} onPress={() => onAsk({ do: "stage", files: [f] })} />)}
                  {onOpenFile && !f.nested && f.status !== "D" && <Button label="Open file" onPress={() => onOpenFile({ place: state.place, path: f.path })} />}
                  {side === "rest" && !f.conflict && !f.nested && <Button label={f.isNew && !f.from ? "Delete…" : "Throw away…"} disabled={busy} onPress={() => onAsk({ do: "discard", file: f })} />}
                </Acts>
                {f.conflict && <Note tone="care">Settle the conflict on the desktop, or ask the agent.</Note>}
                {f.nested && <Note>This folder has a repository of its own. Handle it on the desktop.</Note>}
              </>
            )}
          </Row>
        ))}
      </Group>
      {rows.length > shown && <Acts><Button label={`Show more of ${plural(rows.length, "file")}`} onPress={() => setShown(shown + STEP * 2)} /></Acts>}
    </View>
  );
}

function FileDiff({ client, desktop, state, file }: { client: GitClient; desktop: string; state: GitState; file: FileRow }) {
  const { x, y, add, del } = file.wire, got = useRead(file.nested ? null : [state.place.path, state.place.head, file.path, x, y, add, del].join("|"), () => client.diff(state.place, file));
  if (file.nested) return null;
  if (got.problem) return <Trouble problem={got.problem} desktop={desktop} onRetry={() => void got.reload()} />;
  if (got.value === null) return <Note>{`Asking ${desktop}…`}</Note>;
  return (
    <>
      {partly(file) && <Note tone="care">Staged and unstaged edits are shown together. The desktop can't show them apart.</Note>}
      <Diff text={got.value} empty="No text to compare. It may be empty, too large or not text." />
    </>
  );
}
