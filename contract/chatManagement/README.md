# Rename, archive, reopen and star a chat

| Folder | What it is | In the app |
| --- | --- | --- |
| `shared/chatManagement/` | The typed client, the rules in front of each change, the stars, the words | yes |
| `mobile/src/chatManagement/` | The pages, and one object that ties them to the app | yes |
| `contract/chatManagement/` | The mock, the real handlers' answers, the checks | never |

## What the desktop means

- **Done isn't a state of the work.** `lifecycle` takes a chat out of the lists and says why: `done`, `abandoned` or `backlog`. Null puts it back. It stops no turn and deletes nothing. The dashboard's "Archive session" reads as `done`, "Abandon session" as `abandoned`, "Reopen session" as null. It offers no backlog button, so neither does the phone. A chat marked so elsewhere shows as "Backlog" and can be reopened.
- **The phone sends `lifecycle` for an archive too, never `archive`.** That route also archives the chat's helpers, and reopening the chat leaves them archived.
- **The dashboard's green "done" dot is something else**: a finished turn that window hasn't opened yet. It isn't touched here.
- **A star is no server state.** Each browser window of the dashboard keeps its own in `localStorage`, and there is no route. The phone's stars are the phone's, and the page says so.

## What stands in front of a change

The desktop asks nothing before it archives, and then drops what would have woken the chat. So a review reads the chat, the desktop's list, what is busy, the chat's queue, the automations, a Butler's board when the chat does a task for one, and what this phone is sending. The chat stays in the lists when any of those holds it, or can't be read:

- a turn, a card, a pause, a wait, an unreached goal, or an editor that has it open;
- anything in its queue, a paused one too;
- another chat that waits for it, or one spun off from it that still works;
- an automation that runs in it;
- a Butler, a Butler's open task, a part of split work, a job, a helper;
- a copy from another machine, a teammate's chat, a chat of another device, one whose turns run elsewhere;
- a last turn that called `wait_for`, or a `run_checks` of the last hour with no result yet. No route tells of those, only the call does;
- another chat that may wait for it, while the desktop shows something else of that one;
- a message of this phone that is on its way or may have arrived;
- a chat the desktop doesn't list any more (older than 30 days).

A rename needs none of that. It is refused only for copies and a teammate's chats, and works during a turn.

**A Rivendell job's chat** goes by the name the lists give it (`jobChat`), here, in Copy or move and in the archived list. Its own title can be the first words of the job's prompt, so it is only compared with (`title`) and never drawn (`name` is). Its Rename field starts empty and says why. The new name goes to the desktop; on the phone the chat keeps the job's.

**The archived list can miss one kind of job.** `store.history` (89bc66d1) selects no `job`, and `profiles.history` adds none, so `GET history` tells a job only by `origin` (`rivendell:…`) or by its folder. `rivendell_jobs.backfill` files `{"kind": …}`, and no more, on an older run that came in from a terminal's record, whose origin stays what it was. For such a row the phone uses the job if it saw it in this connection: in the lists, in the brief that places an editor's chat, or on the chat's own page. What is missing is `job.kind` in that row, and nothing more is asked for it.

Else the row can't tell such a job from an ordinary chat, but it does tell which chats can't be one: the backfill files a chat without a Rivendell origin or folder only when its title opens with "You are ", and leaves that title. So only a row that opens so, and of which this phone has no word on a job, is held back. It says "Terminal chat, name not shown" (or Editor, or Archived), with its project, mark, day and the end of its id. It isn't called a job. Opening it, as before, reads its page: then it has the job's name, or its own title back. That word is kept in memory for one desktop and one pairing (`placed.row`), and `placed.unname` drops it when the access ends.

**Access.** Lowered to Run, refused, unpaired or another machine at the address: Manage chat, Copy or move and the look at sharing close at once and for good, with what was typed. Another level draws the page anew. `leave` closes that desktop's manager, so a press kept from before asks and sends nothing. Silence ends nothing.

After the yes all of it is read again and compared, and the request leaves once. When its answer is lost, the chat is read, and shown as done or as not known. It is never sent again by itself. Going to the background, unpairing and lost access end every open review.

## A draft and its files

Archiving and reopening touch neither. The words are on the shelf of `sessions`, stored by desktop and chat id. The files are in `controls.trays` (#69), by the same two ids, **in memory only**: they outlive leaving the chat, not the app. So `onArchived` and `onChanged` may leave the chat and refresh the lists, and must not call `trays.clear`, `trays.forget`, `sessions.forget` or `controls.clear`. Only `fresh` does, for an unpairing. A file being read or sent, or one whose reply was lost, keeps the chat in the lists, as a message does.

## What can't be seen or closed from here

- **A paused limit** is `parked` or `credits` in `GET running`, and blocks. A turn that ended on a limit with no resume planned reads as idle, and doesn't.
- **A wait for another chat, or for checks,** is `waiting` there. When the chat also ended on a question the desktop says `asking` and hides the wait. Then the last turn's own `WaitForSession` or `wait_for` call blocks, however old.
- **A wait for a time, a PR, a run or a port** is in no route. The last turn's `wait_for` call blocks for 25 hours by the desktop's clock, one hour over its longest wait. The call can't be told from one that was refused, so some chats are kept without need.
- **A chat missing from the list, or a list from before a restart,** is refused. A busy chat that the list leaves out is read by itself, to see whether it is a helper of this one or was spun off from it.
- **Another chat's wait for this one** is hidden while that chat asks a question, has background tasks, is paused, or is in a turn. It can only be there when this chat's last turn was stopped, cut by a restart, gave up at a limit, ended to wait itself, or ended on a question: any other end wakes whoever waits. Then a chat whose newest turn began in time holds this one back, by its name and state in the list. One that is in a turn right now doesn't: the review says so instead, and a yes given before that was said doesn't count.
- **A check with no result** counts for an hour, twice what a check may run, or 25 hours for a Butler's task, whose checks can wait for their turn. When ten turns don't go back that far, 30 more of this chat are read, and after those it is refused.

### What archiving really does to a wait and a check

`real_answers.py` runs the desktop's own `waits.py`, `check_waits.py`, `timed_waits.py` and status code for this, with a queue that only writes down. `lifecycle` and `archive` do the same here; `archive` also takes the helpers along.

| | The route itself | After it | Reopening |
| --- | --- | --- | --- |
| Another chat waits for this one | changes nothing | the next status read ends that wait for good. Nobody is woken or told | keeps the wait only when no status was read in between |
| A check runs | doesn't stop it | the result is saved in the chat. No message, no turn | the result is there. The agent still isn't told |
| A wait for a time, a PR, a run, a port | changes nothing | it ends when its time comes, with no trace but the call | doesn't bring it back once it ended |

None of it starts work.

The desktop's routes compare nothing, so something can start between the last read and the request. The chat is read once more after it, and the page says when a turn started meanwhile. That turn runs on, and Reopen brings the chat back.

## Wiring (`mobile/src/shell/App.tsx`)

```tsx
import { ArchivedPage, ChatSteps, createManagement, Go, withStars } from "../chatManagement";

// Once, after `desktops`: the same link, sessions and storage as the rest.
const manage = createManagement({ app, link: pins.link, sessions, storage, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked, rowOf: (n, c) => placed.row(n, c) });

// In `fresh`, before desktops.clear: old answers stop counting, and the stars go.
void manage.clear(id);

// In App():
useSyncExternalStore(manage.stars.subscribe, manage.stars.version);
const shown = { ...data, chats: withStars(data.chats, manage.stars) };   // <SidebarShell data={shown}>
const [managing, setManaging] = useState<{ nodeId: string; chatId: string } | null>(null);
const [archived, setArchived] = useState<{ start: string | null } | null>(null);
const hooks = {
  onChanged: () => void desktops.refresh(),
  // Leave the chat when it is the one on screen. Its draft stays on the shelf, by its id.
  onArchived: (c: ManagedChat) => { if (nav.state.chat?.machine === c.nodeId && nav.state.chat.id === c.chatId) nav.leave(c.nodeId); },
  onOpen: (c: ManagedChat) => { setArchived(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.name }); },
};

// In `over`, behind `paired(...)` as the other pages:
{managing && paired(managing.nodeId) && <ChatSteps key={`${managing.nodeId}/${managing.chatId}`} open manage={manage} {...managing} desktop={nameAt(managing.nodeId)} onClose={() => setManaging(null)} {...hooks} />}
{archived && <ArchivedPage open manage={manage} desktops={data.machines.filter((m) => m.state === "online")} start={archived.start} onClose={() => setArchived(null)} {...hooks} />}

// The Session tab, above SessionDetail:
<Group><Go first icon="star" label="Manage chat" sub="Star, rename, archive or reopen" onPress={() => setManaging({ nodeId: at.ref.machine, chatId: at.ref.id })} /></Group>
// Settings, or a desktop's own sheet:
<Group><Go first icon="history" label="Archived chats" onPress={() => setArchived({ start: null })} /></Group>
```

`nav.leave` closes the chat and its panel, and with them a sheet of that desktop. Two more things are the shell's to decide:

- the title in an open chat's header comes from `sessions`, which reads it with the chat's next poll. The sidebar has it after `onChanged`;
- `Go` can be opened from a long press on a sidebar row as well. The sidebar's `Tap` has none today.

The mock goes after the others, in `mobile/src/dev/mock.tsx`: `demoChatManagement(world);`

For `mobile/scripts/check-production.mjs`, add to `MOCK`: `"MockChatManagement"`, `"Sort the seed packets"`.
For `npm run check`, add `tsc -p ../contract/chatManagement/tsconfig.json`. The check file is found by the globs that are there.

## Checks

```sh
cd mobile && node --import ../shared/themes/extless.mjs --test ../contract/chatManagement/chatManagement.check.ts
python3 -B contract/chatManagement/real_answers.py <a checkout at 89bc66d1 or later>    # the real handlers still say this
```

They need the combined app: at this branch's base there is no `mobile/`, `shared/sessions` or `shared/themes`.

## Capabilities (docs/handbook/mobile/capability-map.md)

| Id | Here | Not here |
| --- | --- | --- |
| SES-11 Names | Rename by hand | Handing the name back to a model |
| SES-23 Archive, copy, rename | Archive as done or abandoned, the archived list, reopen, rename | Duplicate, move, relocate, autocompact, archive-unused, backlog |
| Stars, no id of their own (`lib/prefs.ts useSessionStars`) | This phone's own | The desktop's: no route |
