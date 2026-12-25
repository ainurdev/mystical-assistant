# Copy a chat, or move it to another project

| Folder | What it is | In the app |
| --- | --- | --- |
| `shared/chatCopyMove/` | The typed client and the rules in front of each change | yes |
| `mobile/src/chatCopyMove/` | The page, and one object that ties it to the app | yes |
| `contract/chatCopyMove/` | The mock, the real handlers' answers, the checks, `entry.patch` | never |

One paired desktop at a time. Nothing goes to another machine.

## Three things that look alike

Read at `89bc66d1`: `bridge/dashboard/server.py:2476-2516`, `bridge/store.py` `duplicate` and `relocate`. `real_answers.py` runs the real routes on invented chats in a temporary folder and holds these to it.

| | Copy (`duplicate`) | Move to project (`move`) | Relocate (`relocate`) |
| --- | --- | --- | --- |
| From the phone | **yes** | **yes**, when the project folder is gone | **no**, it says how on the desktop |
| Changes | Makes a chat. The original stays | The chat's project and folder, and the old path in its stored messages | The folder, and the old path in its stored messages |
| A running turn | Copied as running, for good (until a restart) | Refused, 409 | Not asked: rewritten in the middle |
| A place that is gone | - | Refused, 400 | A gone worktree becomes the main checkout, with `ok` |
| A teammate's chat (`team:`, `device-run:`) | Refused, 409 | Refused, 409 | **Not asked** |
| Agents | Claude only, 409 | Any | Any |
| Access | `admin` | `admin` | `admin` |

**Why relocate stays there.** It doesn't ask about a turn, a gone worktree or a teammate's chat. No read from the phone can stand in front of a turn that starts, or a worktree that goes, a moment later. To offer it, the route has to refuse a running turn and a branch without a worktree. "Move to a new worktree" is the same route after making one.

## What a person is told before the yes

**Copy**
- The copy has no agent history of its own, only a pointer to the original's. **Its first message forks what the original has said by then**, also what was added after copying.
- Both work in the same folder.
- The copy gets every stored message, step and result, from the first one on.
- Model, profile and permission mode come along. Goal, queue, waits, compaction and what was allowed for this chat only don't.
- Unsent words and files stay with the original.
- A turn that starts at that very moment can't be stopped. It is looked for afterwards.
- Files sent stay the original's, and go when the desktop clears them.
- A chat of that name that is there already is pointed at.

**Move**
- No file moves. Only the chat's place and its stored messages change, as plain text: `/work/shop` also changes in `/work/shop-old`. It can't be undone from here.
- The agent's own record isn't rewritten. **Nobody has tested that the agent finds it from the new folder**: the bridge only starts it there with the same session id. The page says so.
- Reports are looked up in the new project (#95 found that, and guards it).
- Helpers stay where they are.
- What this phone holds unsent, by number, and the folder it was written for.
- The chat's own limits stay. The old project's tools, rules and Git level end and the new one's hold. The Git level is named before and after.

## A chat's own limits, and copies

`duplicate` keeps the permission mode, and drops every limit that is the chat's own, without a word:

| Lost | Where it is |
| --- | --- |
| Tools and MCP servers switched off in the chat | `disabled_tools` |
| Its deny patterns such as `Bash(git push*)`, its tools off by name, its rules such as "Stop destructive commands", its helper limits, a held channel | `chat_config` |
| Its Git level | `git-level?session=` |

So a chat in Bypass that may not push gives a copy in Bypass that may. `real_answers.py` shows it on the real handlers. The limits of a profile, a project and the machine are read anew for the copy and stay.

**A chat with such a limit isn't copied from the phone**, nor one whose limits can't be read. The page says which kind it is, never the words of a rule, and how to do it on the desktop: Duplicate session, then set the same limits before anything is written there. A choice that only makes the chat freer (a tool on, a Git level above the project's) doesn't hold it. A chat that changed profile can have its tools pinned as its own, and is then held although its copy might be the same. The limits are read before the review, before the request and once more after it.

After the copy, `wrong` says that a turn began, that a limit was set, or that neither could be read. The page then has no button into the copy. A copy with a turn "still running" must not be written in: once it has a session of its own, a restart of that desktop goes on with that turn (`recovery.py`).

## Drafts, and #70's folder guard, in a move

Move sends one `POST move`. No message, upload, queue call or release goes with it, on the phone or on the desktop: `store.relocate` writes the chat's row and its stored text.

| After the move | #70's pin | The next Send |
| --- | --- | --- |
| The desktop said yes, the chat is in the reviewed folder, nothing unsent here | The reviewed folder, taken by `pins.accept` after one more read | Reads the chat again, and leaves only if it is still there |
| The same, with a draft or files | Stays the old folder | Held. The draft and files stay. The Project tab shows the new folder, "Go on there" agrees to it, and then a Send is a tap of its own |
| The answer was lost, and the chat is there | Stays the old folder | Held, the same way |
| The answer was lost, and the chat isn't there | Stays the old folder | A move that lands later is held, the same way |
| It is somewhere else | Stays the old folder | Held |
| Somebody moves it again, or a first move lands late | The folder agreed to last | Held |

A second move isn't offered before the first one's folder was agreed to. While #74 holds a chat (its agent, login or mode is being changed or waits for a yes), it is neither copied nor moved, and the hold stays with its id. A copy would have a new id and get past it. A message or file on its way or in doubt holds both.

## What holds it back

**A teammate's chat, always.** `team:…` and `device-run:…` are read only, for an admin too. The page then offers nothing, not even the steps for a worktree, and says to continue a sent chat on the desktop first (a hosted run can't be). That adoption is a review of its own, and nothing here starts it. Both the stored row and the listed one are looked at, before the review and again before the request, and the desktop refuses a copy and a move by itself (409) if it changes after that. This doesn't lean on `readOnly` in `shared/node`, which misses `team:` at admin (#101, fixed by #62).

**Copy:** a turn, a card or a background command; a chat Claude has no history for, such as a copy nobody wrote in (the desktop would make one that shows everything and remembers nothing); an editor's chat that never ran here; another agent; a teammate's, another machine's, another device's; a Butler, its task, a part, a job, a helper; a chat the desktop doesn't list; a message of this phone on its way or in doubt. A wait or a pause doesn't: the copy doesn't get it.

**Move:** everything that holds a chat back from being archived. All of that would go on by itself, in the new project. #87 reads it, so its `review(chat, {hide})` is asked, which only reads, and its reasons are said in this page's words. It is stricter than the desktop.

After the yes everything is read again and compared, and one request leaves. A lost answer is looked up and never sent again: a move is known by the chat's place, a new chat of that name is only named, as one that may be the copy. The page doesn't open it, and nothing of this phone's goes to it. After a restart of the app no review is left. Background, unpairing and lowered access end every open one.

What stays open: a turn that begins between the last read and a copy. The copy is read after it, and the page says so.

Something queued by somebody else between the last read and a move would run in the new folder. The desktop has no way to rule that out from here.

## Wiring (`mobile/src/shell/App.tsx`), after #87's

```tsx
import { CopyMovePage, createCopyMove } from "../chatCopyMove";

// Once, after `manage`:
const copyMove = createCopyMove({ app, link: pins.link, pins, manage, sessions, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });
// In `fresh`, for one desktop or all, beside manage.clear:
copyMove.clear(id);

// In App():
const [copying, setCopying] = useState<{ nodeId: string; chatId: string } | null>(null);
// In `over`, on ChatSteps (entry.patch adds the prop, `patch -p1 < contract/chatCopyMove/entry.patch`):
onCopyMove={() => { setCopying(managing); setManaging(null); }}
// and after it:
{copying && paired(copying.nodeId) && <CopyMovePage key={`${copying.nodeId}/${copying.chatId}`} open copyMove={copyMove} manage={manage} {...copying} desktop={nameAt(copying.nodeId)}
  onBack={() => { setManaging(copying); setCopying(null); }} onClose={() => setCopying(null)} onChanged={hooks.onChanged}
  onOpen={(c) => { setCopying(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.title }); }} />}
```

`link` has to be `pins.link` itself, **not** the shell's `ruleless` one: without `disabled_tools` in the answer every copy is refused. Only whether there are any is kept. `mobile/src/data/quiet.check.ts` counts the shell's uses of `pins.link`: this adds one. Only one of the two pages is open at a time: iOS shows one modal.

Mock, last in `mobile/src/dev/mock.tsx`: `demoCopyMove(world, projects);`. It adds "Label the greenhouse shelves" on Studio, whose project is gone.
For `mobile/scripts/check-production.mjs`, add to `MOCK`: `"MockCopyMove"`, `"Label the greenhouse shelves"`.
For `npm run check`, add `tsc -p ../contract/chatCopyMove/tsconfig.json`.

## Checks

```sh
cd mobile && node --import ../shared/themes/extless.mjs --test ../contract/chatCopyMove/chatCopyMove.check.ts
python3 -B contract/chatCopyMove/real_answers.py <a checkout at 89bc66d1>
```

They need the combined app (#62) with #87.

## On the emulator

1. Studio, "Tidy the reading list", with a draft in it: Session tab, Manage chat, Copy or move, Copy. Cancel, then again and Copy. Go to the copy: its message field is empty, and the draft is still in the original.
2. The same copy: Copy is greyed out, with the reason.
3. "Label the greenhouse shelves": type a draft, attach a file, move it to notes. The review names both and the folder they were written for. Afterwards nothing was sent and both are there. Press Send: **it is held**, and both stay. Open the Project tab, look at the folder, "Go on there". Still nothing is sent. Press Send: one message, with the file.
4. Restart the mock and move the same chat without a draft: the review says that yes also agrees to the folder. Nothing is sent by the move. A message goes when you press Send.
5. Any other chat: Move is greyed out with the reason. "Move to a worktree" shows the steps.
   "Lose the reply to" the next change, then copy: it names a chat that may be the copy, and has no button into it. With a move: the next Send is held until the Project tab's "Go on there".
6. Open a review, go to the home screen and back: the review is gone.
7. Android Back in each step: review, picker, menu, Manage chat. While a change is on its way Back does nothing.
8. Text at 200%, 320 dp wide, TalkBack: the reasons under greyed-out rows are read, and the result is announced. With the keyboard open in "Find a project" the rows still scroll (it shows from nine projects on).
