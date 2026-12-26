# Team shares on the phone (TEAM-07)

What teammates sent, what you sent, a received chat to read, and what sharing one of yours would include. **The phone only asks. Nothing is sent, continued, dismissed, cloned, installed or downloaded from it. One of its asks does change the desktop: reading the list deletes copies that have run out (below).**

| Folder | What | Ships |
| --- | --- | --- |
| `shared/teamShares/` | The reads, whose they are and when they stop counting, the words. No React, nothing stored | yes |
| `mobile/src/teamShares/` | `TeamSharesPage` and the two rows that lead to it. From the app it uses only `../sidebar` and `shared/teamShares` | yes |
| `contract/teamShares/` | The desktop's own answers, the mock, the check | **never** |

Not in here: multi-agent teams (#82), local chat copies (#98), Rivendell's jobs and tasks (#99, #100), pictures (#85), files (#72). Desktop read at `89bc66d1`. No package and no desktop change is needed.

## Why the phone doesn't send

`answers.json` has what the desktop's own code answered, on invented people and with no network.

| Fact at `89bc66d1` | So |
| --- | --- |
| `GET rivendell/team/preview` gives counts. No hash, version, person or chat id | A yes couldn't name what it covers |
| `POST rivendell/team/send` packs the chat again when it runs, and takes no version either | Another content than the reviewed one can go |
| Helpers' turns are in `turns`, unmarked. A chat that lost its steps to fit gets the same answer as one that didn't | The review says both, always |
| A send that waits for its turn takes the chat as it is then. No route takes it off the queue | Said on every waiting row |
| Sending has no key. A lost answer can't be told from a send that never went, and nothing takes a share back | No safe way to recover |

To allow sending later, the desktop would have to keep the packed share, answer with its hash and what is in it (helpers, trimmed, pictures, code files), and take that hash, the person's id and a key with the send.

## What it asks

All `GET`, all `admin`, each one for one press. Opening a page, coming back to the app or a desktop that answers again asks for nothing, and nothing is tried twice.

| Press | Route | Marks opened, tells the sender | Deletes | Asks Rivendell |
| --- | --- | --- | --- | --- |
| Read team shares, Read again | `rivendell/team`. The whole roster, inbox and outbox: there is no narrower one | no | **yes: every received share past its date** | the team and the outbox, unless asked within 20 s |
| Read the chat here, Read earlier turns | `sessions/<id>?tail=5`, then `&before=`. The prompts of all turns come with each page | no | no | no |
| Read what came before | `rivendell/team/earlier?id=` | no | no | no |
| Count what would go | `rivendell/team/preview?session=`. The desktop packs the whole chat, helpers and pictures, to count it | no | no | no |

Each cell is in `answers.json` ("what it did: …", "what reading told the sender"), from the desktop's own code.

- **What the list deletes** (`team._prune`, only called by `inbox()`): the read-only chat, its pictures, and the file or packed code. The dashboard's TEAM tab does it too when it is open, so the phone's press may only be the first. The answer has no expiry dates, so the phone can't say which. The page says all this over every button that asks for the list, and no failure text says that nothing changed: the desktop deletes before it answers.
- **The team and what you sent can be old.** Past 20 s the desktop answers with what it had, however old, and asks Rivendell behind that answer. The page says so.
- **What Rivendell itself notes** about those two asks isn't in this repository, so it isn't known. The desktop sends no state with them.
- Every request, these too, lets the desktop note when and over which way this phone was last there (`node_trust.touch_peer`). That stays on the desktop.
- OPENED is only ever set by `POST rivendell/team/state`, which the dashboard makes and this doesn't.

- **Whose it is.** By desktop, way there and access. A copy is shown only when its stored chat names the same share id, sender id, time and facts (project, repository, branch, commit, thread, counts) as the row that was pressed, and otherwise nothing of it is. A new version is a new share with a new id and a new chat; the old chat is a 404. A further page must also come over the same Rivendell connection and list the same turns.
- **What can't be held against anything.** The list doesn't name a share's Rivendell connection, so that is only checked within the copy and between its pages. The team and outbox come from the first connection that is on, and the answer doesn't say which. The answers of `earlier` and `preview` don't repeat the id they were asked for (next point). A sender id that is missing, over 64 characters or has odd characters is no id: then nothing is asked and nothing is shown.
- **The id picks the text, never a name or a title.** Each ask is signed over its whole path and goes to one paired desktop. `earlier?id=<share>` looks up that share's record and opens that share's own `earlier.json`; `sessions/<chat>` and `preview?session=<chat>` look up that chat. Two shares with the same sender, time, title and number of turns each gave their own text, and a replaced, dismissed or unknown id gave a 404 ("the earlier chat, by share id" in `answers.json`). Then the open copy's text goes too. The answer lands only where that very ask waits. The sender, time and turns of `earlier` are held against the copy as well, as a second check.
- **When it goes.** Another access, another way, a refusal, another machine at its address or no pairing: everything. The background: a chat's text and the review. The list stays, with its time. Closing the page: a chat's text and the review. A late answer lands only where its own ask still waits.
- **A teammate's words** are plain text under their name. No link, picture, Markdown or button comes from them. Hidden and direction-changing characters are taken out. Folders, download addresses and avatars are dropped when the answer is read. What tools printed and thoughts are counted, not shown.
- **The sender isn't told** that a copy was read here: the desktop's OPENED mark is a write, so it isn't made. The share stays under "For you".
- **Same names.** Two ids with one name get as much of the id's end as tells them apart, people and desktops alike. That doesn't prove who they are. Where the desktop gives a name and no id (what is coming in, a review's earlier chat), it says that which one isn't said.
- **A job's own title isn't shown.** `team.pack_session` sends the title the chat has there, cut and with known secrets blanked, and every prompt in full. For a Rivendell job's chat that title can be the prompt's first words. The page then shows the name the lists use, and says that another title goes and where to read it.
- **What you sent goes by a safe name** (`nameSent`). A job's chat can be shared: `team.refusal` stops only received chats and device runs, and the desktop's Team tab offers the open chat, whatever made it. A sent row doesn't say whether it was a job's:

  | Row | What names its chat | Shown |
  | --- | --- | --- |
  | A chat that went | `meta.thread`: the first 16 digits of `sha256("team-thread:" + chat id)`, or a teammate's thread if it was continued from a share | An ordinary chat of that desktop's list: the title it went under. A job there: the lists' name for it. Else "A chat in" its project |
  | A chat that waits or failed | nothing (`team._queued` leaves `meta` empty) | "A chat", with the person, the time, the state and your note |
  | A picture | nothing. It goes under its chat's title | its file's name |
  | A file | its own name | that name |

  Rows that would read alike get the end of the share's id. A branch isn't said where the title isn't: `continue_plan` can make one from a title. Not told apart, so without a title: chats that are archived, deleted, hidden, continued from a share, or sent from another desktop.
- **What came back goes by a safe name too** (`nameGot`): in the list, on its page, over its copy and in "You have it on". The title a teammate's desktop gives it is the one it went under, or made from it, and `adopt` gives that same title to the chat that CONTINUE HERE makes. From the second time on it comes as an "update".
  - One of yours: the desktop says "back", or its thread is one in "You sent", of another row that came back, or of a listed chat, or the chat it names as yours began the thread.
  - A job there: the lists' name for it. The title that came is shown only when the desktop's own record names, by id, the chat that began the thread, and that is an ordinary one in its list. The thread alone, which is the sender's word, isn't enough. Else "A chat of yours in" its project.
  - What is still coming in has no title at all: `receiving()` gives an id, a title, a sender's name, a stage and a percentage, and no kind, thread or time. It says "A share on its way". On the desktop the row goes when the transfer ends or fails, or with a restart; each wait on the network ends after 60 s, but the whole has no limit. On the phone it stays until the list is read again, which then names it.
  - A received picture or file goes by its file's name, whatever title it came under: the dashboard fills in the chat's title and "· screenshot" for a picture.
  - Its branch isn't said where its title isn't. Its text is read as before.
- **Not covered, for want of anything that tells:**
  - a second or later update to a chat you continued there, when the chat that began it isn't listed and no list read since the pairing had its thread as sent or back. It nearly always is a teammate's, so it keeps its title: the owner's choice of 2026-12-26. A first version can't be one: the desktop would have said "back" (`_relation`). Nor can one without `yours`: a chat that was sent isn't deleted there, only archived, so the desktop would name it (`_yours`);
  - a chat sent from another desktop that comes back to this one, unless this one's "You sent" has its thread;
  - the received copy itself is a chat there, called by the first 60 characters of that title (`_materialize`), and so is the chat that CONTINUE HERE makes (`adopt`). Outside this page `shared/node/copies.ts` names both, for the sidebar, their pages and the archived list. A copy's row has the share's thread, so one that goes back to a job this desktop lists is "<job>, sent back by …" with the end of its id. If nothing known here began it, its title stands, unless it opens with "You are ": then its name isn't shown. A continued chat's row names no share (origin `dashboard`, no `team`, `job` null), but its turns are the copy's with the times they began (`store.copy_turns`): `asked` is before `created`, and is exactly the copy's `asked`. A duplicate of any chat has such times too, so they prove no origin: if that copy goes back to a job, or nothing tells to what and the title opens like a prompt, the chat is "Chat with copied messages, name not shown" with the end of its id, and no job is named. That is worked out anew with each list, also after a new pairing. Only the shares, when a person reads them, say by the chat's id that it goes on with a job, and they overrule the times. Once it has a prompt of its own, its page still tells of the older messages. Only the shares tell a chat made with NEW SESSION FROM IT (no turns, the same title), one whose copy is gone from the desktop, and one whose copy a newer version replaced: until then, or if the shares don't name it, its own title stands. Its branch goes with its title in the lists; the pages about Git, files and worktrees say the real one.
- **A review is a count.** It proves nothing about the contents, and it doesn't count: helpers' share of the turns, what is left out to fit, turns past 500, pictures over 5 MB, and texts blanked in the earlier chat.
- **Nothing stored or logged.**

## Wiring

As in `mobile/src/shell/App.tsx`:

- **Its own narrow link**, `sharesLink(quiet, link)` (`mobile/src/data/shares.ts`). `withholdReceived` answers a teammate's chat
  with an empty page for everything in the app. This link lets only the list, one copy's pages and what came before it go past
  that; what sharing your own chat would include goes by the guarded link. No write and no other route leaves by it.
- **`shares.sync(machines, gate)`** on each change of the lists. `gate` gives the level, null when it isn't known, or `"ended"` once
  the desktop refused this phone or another machine answered for it: then all goes, and nothing is asked until the desktop itself
  lets this phone in again. Silence doesn't change that.
- **`shares.sync(machines, gate, chats)`: not wired yet, for #62.** `chats` is `desktops.data().chats`, which the app has already; nothing more is asked.
  In `App.tsx`: `desktops.subscribe(() => shares.sync(desktops.data().machines, shareGate, desktops.data().chats));`. Until then no sent or returned chat shows its title, jobs and ordinary ones alike.
- **`shares.allow(id, null)`** with an unpairing or a new pairing.
- The page is in `over`, a row for each desktop is in Settings, and "What sharing would include" is in a chat's Session tab.
- The mock has four switches, and its marks are in `check-production.mjs`.

## Checks

```sh
node --test contract/teamShares/teamShares.check.ts            # Node 24, or 22 with type stripping
node --import ./shared/themes/extless.mjs --test contract/teamShares/sentNames.check.ts   # needs mobile/node_modules
tsc -p contract/teamShares/tsconfig.json
python3 -B contract/teamShares/real_answers.py <a checkout at 89bc66d1>      # --write to renew the record
```

## On an emulator, for #62

None of this ran on a device. With the mock, on Studio:

1. Settings, **Team shares on Studio**: "Not read yet". Open it: it says what it will ask, and that Studio deletes copies that have run out. Nothing is read yet. **Read team shares**. "Writes that left this phone" stays at None through all of this.
2. Two Sam Lees with the ends of their ids. "Update, version 2" and "Sent back" are words, not only colours.
3. **Kiln door, second firing**: the note asks to run something and has an address. Neither can be pressed. **Read the chat here**, open a step, **Read earlier turns** twice (the place in the list holds), **Read what came before**.
   Then leave the chat, press "Let the kiln share run out", and read it once more: it is still there. **Read again** in the list: now it is gone. The warning stood over that button.
4. Android's Back goes from the chat to the share, to the list, to Settings. Escape on a keyboard does the same.
5. With the chat open: Home, wait, come back. Its text is gone and a button offers to read it again. The list still has its time.
6. "In 15 seconds, replace the kiln share", then **Read earlier turns**: the copy is gone. **Read again** in the list shows version 3.
7. "In 15 seconds, lower Studio to Work" with the chat open: the text goes.
8. "Studio can't ask Rivendell", "Rivendell isn't set up on Studio" and "Studio doesn't answer", each followed by **Read again**. Take the phone off Studio's list: nothing of it stays.
9. The chat "Tidy the reading list", Session tab, **What sharing would include**, **Count what would go**. A received chat has no such row.
10. **You sent**: the waiting one says that its content can still change, the failed one why it failed. Neither has a title. "You are an invented reviewer…" is nowhere: before the wiring its row is "A chat in shop", after it "Show the stock on the product page", and "Tidy the reading list" is back on the one that was opened. "Labels for the shelf" is in no list, so it stays "A chat". The picture is "basket.png". **For you** has two that came back: before the wiring "A chat of yours in shop" with the ends of their ids, after it "Tidy the reading list" and "Show the stock on the product page". "Coming in" has two shares on their way and no titles. The received pictures are "curve.png" and "totals.png". Look at the page of each, its copy's title and what TalkBack reads.
11. TalkBack reads the title first on each page, "Careful" before each warning, and each result when it comes. 200% text, 320 wide, a dark and a light theme.
12. `npm run check:production`: "MockShares" and "Kiln door, second firing" are in the development build and in no release.

## Pins

Desktop `89bc66d1`; base #68 `d256b929`; read: #70 `f608c7f2`, #82 `e66473aa`, #84 `cdb17151`, #87 `e08a1fe6`, #89 `8d948364`, #94 `0266958c`.
