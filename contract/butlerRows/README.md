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

## A name that is no name

A chat nobody named is called by the first 60 letters of its first message (`store.py` `start_turn`). In an empty chat made a Butler that is Mystical's check-in, with its tasks' names, and after a device run its report, with the device's name. The step "named by a first message" has them, and the list says the same at `cc07d702` and at `425b5740`: only a paired search was corrected there.

`plainTitle` (`shared/node/titles.ts`) is the one place that decides. Row, screen reader, search, pin, a task's "of the Butler" and the tabs' labels all get what it says: "Chat, name not shown (id …)". So do the archived list, the look at a chat, its header when opened from there, rename, copy and move (`screenName`), and a board's reviews (`nameOf`): the steps "opened" and "archived" have the same titles whole. A rename's field begins empty for such a chat, so neither the title nor what stands in for it is sent. `echoes` in it is the rule of `shared/automaticPrompts` for search hits, word for word. A short name given to a Butler and a task's name from its Butler never pass through it.

The row has no word on who named the chat, so two things stay:

- A name a person gave that begins just as Mystical does ("[mystical] notes") is held back too.
- A name that a model made of such a message can't be told from another.

The desktop's `title_source` alone wouldn't settle it: a copy of a chat (`store.duplicate`) and a share's (`team.py`) file the same words as given by hand. The list needs the title already cut to what a person may read, as `chat_search._Visible.title` does at `425b5740`, and a mark that it was.

A desktop from `cf0b8565` on does that. Beside a title it can say `title_visible`, beside a branch `branch_visible`. False holds back: a title there is "untitled", and goes by its id here, and a branch, which is always sent whole, is left out of labels and search (`shownBranch`), also under a title that may be read, since a flow's branch outlives a rename. Any other value, true too, leaves it to the words. Neither has to do with a search hit's `visible`, `origin` or `region`. Whatever compares a branch, aims at a folder or is agreed to takes the row's own `branch`.

The marks are on the list's rows and on a brief. A Butler's board and its pins have none, and a branch made of only a few of such words gets none either: there the words alone decide, and a branch under a readable title is drawn.

## Against the desktop itself

`real.json` is what the node port and the routes at `cc07d702` answered over invented Butlers, at each access level. `mobile/src/data/butlerRows.check.ts` gives it to the phone on two desktops at once, so every id and number is there twice.

```sh
mkdir -p .mystical/scratch/pin && git archive cc07d702 bridge | tar -x -C .mystical/scratch/pin
python3 -B contract/butlerRows/real_rows.py .mystical/scratch/pin            # compare; --write records. 425b5740 answers the same
```

## To wire: `mobile/src/shell/App.tsx`

At `<ChatBody … lists={{ seen, listed: data.chats }}`:

```tsx
listed: data.oldTasks?.length ? [...data.chats, ...data.oldTasks] : data.chats
```

Nothing else may get `oldTasks`. `taskChat` (shared/butlerActivity) still decides: same desktop, that chat, this Butler, this number, and access.
