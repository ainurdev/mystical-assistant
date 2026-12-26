# Butlers and their tasks in the phone's lists

What the paired desktop's sidebar makes of the same answers (`lib/lanes.ts` `rowView`, `SessionsPanel.tsx`, `lib/butlertasks.ts` at `cc07d702`), and what the phone does now.

| The desktop | The phone |
| --- | --- |
| An unpinned Butler wears a bell, and stands under "Needs you" or "Working" while its tasks do | The same, with its tasks' numbers in words: "1 task asking you, 1 working". Before, it was an idle chat |
| A task's row is `#4` under its Butler | `#4` and the Butler's name on the row. The name only while that Butler's own chat can be seen on the same desktop |
| Counts the Butler and the task that asks: two | Counts the task. The Butler counts for what it asks itself, or when none of the tasks that ask is in that list |
| Files a chat in the workspace its row names, and lists a hidden one nowhere | The same at full access. Below that a desktop refuses the workspaces' names, so all stays under "Default" |
| "Failed" and "Stopped" until the next turn | The same |
| Older task chats (`old_tasks`, 30 days unused) only under their Butler, in Projects | In no list, count or search. `SidebarData.oldTasks` has them, for a card that names one |
| "Done, not opened" | Not shown: the desktop keeps that in each window (`App.tsx` `doneIds`) and tells it to nobody |

A copy of another machine's chat is no task here, whatever its row says, and its state isn't known: through the node port `running` leaves out what copies do (`dashboard/server.py`, `if not _via(self)`). It read "idle" before.

## Against the desktop itself

`real.json` is what the node port and the routes at `cc07d702` answered over invented Butlers, at each access level. `mobile/src/data/butlerRows.check.ts` gives it to the phone on two desktops at once, so every id and number is there twice.

```sh
mkdir -p .mystical/scratch/pin && git archive cc07d702 bridge | tar -x -C .mystical/scratch/pin
python3 -B contract/butlerRows/real_rows.py .mystical/scratch/pin            # compare; --write records
```

## To wire: `mobile/src/shell/App.tsx`

At `<ChatBody … lists={{ seen, listed: data.chats }}`:

```tsx
listed: data.oldTasks?.length ? [...data.chats, ...data.oldTasks] : data.chats
```

Nothing else may get `oldTasks`. `taskChat` (shared/butlerActivity) still decides: same desktop, that chat, this Butler, this number, and access.
