# The desktop's notification bell, read on the phone

DASH-12 and AUTO-06. The bell in the sidebar's head and the sheet it opens are the app's one place that shows notices or marks them read. What goes where is set under Automations, "What it sends" (#76), which shows no notice and marks none. What waits on you is the Attention tab's.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/notices/` | Reading, grouping, the book, the words. No React, storage or log | yes |
| `mobile/src/notices/` | `NoticesBell`, `NoticesSheet` | yes |
| `contract/notices/` | Invented bells, the real handlers' answers, checks | **never** |

## The routes, at `89bc66d1`

| Request | Level | What it does there |
| --- | --- | --- |
| `GET /node/api/notices` | admin; 403 at run and work | Only selects. Marks nothing |
| `GET /node/api/sessions` | work | The list the sidebar reads too. Asked only when a notice names a chat, and again at a press |
| `POST /node/api/notices` `{op: "read", ids}` | admin | Sets the one read mark those rows have |

`real_answers.py` got the first and last from the real handlers. Each of its 17 answers names the method and the path it was asked by, so the parity check (#84) counts reading and marking apart and needs no `one_route`. `running`, `needs`, `changelog` and team lists are never asked. A team list read deletes expired shares before it answers (#101).

**Whole rows cross the connection.** No route gives less: `body` and `meta` can hold commands, an agent's words and links. They are dropped when the answer is read and are in no state, screen, label or log. So is `title`: a chat's is the start of its first prompt until somebody names it, and a pull request's, a job's and a teammate's are other people's words.

A row says instead, on screen and spoken alike: its state, what happened (from the kind), what it is about, and when. What it is about comes from closed facts only: a pull request's number, the sort of a Rivendell job or a share, how long a turn took, and the project's folder name if it has the form of one. Else "A chat", "Something shared", "Rivendell" or "Mystical". Two that would read the same say "1 of 2 like this". A chat's own title is seen after it opens, where the app's list has it.

## What marking read does

There is one mark per notice, for everyone at that desktop: every browser, the app and the menu bar. No route takes it back. So:

1. Opening the bell, leaving it or opening a chat marks nothing. (On the desktop, closing its bell does.)
2. "Mark 6 as read…" reads the bell again and shows a page with exactly those notices and what it means.
3. The button there reads it once more. If one of them was read, changed or replaced, or the app was left, nothing goes out.
4. One request with those numbers, from a list only `review` can make and nobody can change. Never `all`: it can't be held to a list, and marks the changelog too.
   The desktop runs `UPDATE … WHERE read_at IS NULL AND id IN (…)`, and a number is never given twice (`AUTOINCREMENT`). So a notice that came later, was left out here, or has the same number on another desktop isn't touched. An empty list, or something that isn't a whole number, marks nothing.
5. No answer: "Not known if it was marked". It isn't sent again. "Look at the bell" only reads.

Between 3 and 4 somebody there can still read one. The desktop then says it marked fewer, and so does the page.

## What a notice opens

Its chat, if all of this holds: the bell was read in the last two minutes with nothing wrong since, the notice isn't expired or without a time, and the desktop's list, read again at the press, has that id once. Then `onOpenChat` gets the desktop's id with the chat's.

A chat whose `origin`, or whose copy's own origin, is `team:…` or `device-run:…` never opens: it is read only there (#101, #39). Those rows, pull requests, Rivendell and the rest say where to look on the desktop. No link is offered.

| State | Shown |
| --- | --- |
| New, Read | The desktop's mark |
| Not known if read | No mark, or a time that can't be one. Never marked from here |
| Expired | Older than the 7 days a desktop keeps one, so only in a copy from before |
| Last known | The desktop doesn't answer, two minutes went by, or the app was away: the rows stay, with the time of the read, and neither open nor can be marked |
| Nothing | Access lowered, phone removed, another machine at the address: the rows and the chats go with the first request that hears it, and a late answer from before doesn't bring them back. Of a request only its numbers and how it ended stay. After unpairing not even that |

What waits on you (tier `needs`) is the Attention tab's, and updates are the changelog's. Both are left out, as is every action of the desktop's bell.

## In the app

`mobile/src/shell/App.tsx` makes one book over the app's one guarded connection and gives the sidebar its `bell` and `notifications` slots.

- **Which desktops the bell counts:** those that let this phone do everything, with nothing heard against it.
- **What any part of the app hears** of a lowered access, another machine or address, or a phone taken off the list goes to `notices.shut(id, problem)`. It does what a refusal of the bell's own request does: rows, reviews and presses go, and only the numbers of an open request stay, so it can't be sent twice. `forget` is for unpairing and pairing anew: nothing stays.
- **In the background** `notices.rest()` ends reviews and presses.
- **A chat opens** only if the sheet is still on top and that desktop still lets this phone in when its list has answered.
- **Automations** has a button that opens the sheet. Nothing opens it by itself.
- **`mobile/src/data/quiet.ts`** is a second lock, for all of the app: `op: "read"` with `all`, or without a list of whole numbers, never leaves the phone.
- **`onSettings` isn't given.** #79's page of quiet hours is what it would open.

`addNotices` goes last in the mock, after `addAutomations` (and `addSettings`, once #79 is in), which answer `notices` too. It passes on what isn't a read or a mark. In the app it is given the teammate's chat and the hosted run that Studio lists already, so none is there twice.

## Limits

- Nothing is read in the background, and the bell has no dot before the first look. There is no push.
- Only the newest 200 records of 7 days come, asks and updates among them. The page says when it is full.
- "Mark as read" marks the newest of each subject, as the desktop's bell does. Older ones under it stay unread in its store and are never shown as new.
- A row that opens nothing isn't a stop for a keyboard. The buttons are.
- Leaving while a request is on its way may leave its end unknown; it is kept until the desktop is forgotten or the app closes.

## Checks

```sh
python3 -B contract/notices/real_answers.py <a checkout of 89bc66d1>
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/notices/tsconfig.json
node --import ../shared/themes/extless.mjs --test ../contract/notices/notices.check.ts src/shell/bell.check.ts src/data/quiet.check.ts
```

## On an emulator, for #62

Nothing here was drawn on a device. With the mock on:

1. All, then Studio: the bell has no dot. Open it: seven rows. "invented-never-shown" is nowhere.
2. "A chat in shop, took 5 min" opens "Split the basket rules" in Studio. Press it twice quickly: one chat. Back returns to the sidebar.
3. "A session" and "PR review" don't open and say so.
4. Pick Laptop, which lets this phone in at Work: no notices, and why. That two desktops with the same numbers and chat id stay apart is N06.
5. "Mark 6 as read…": the review. Android Back returns to the list, and "Writes that left this phone" is unchanged. Then mark: one write.
6. Restart the app. In settings turn on "Lose the reply to the next notices marked read", mark, look at the bell: one write only.
7. Start "In 10 seconds, someone reads Studio's bell", open the review and wait, then mark: nothing goes out.
8. "Studio doesn't answer", Read again: the rows stay with their time and nothing opens. Turn it off: they come back by themselves.
9. Home for a while during a press or a review, and back: no chat opens, and the review is gone.
10. Lower Studio to Work with the sheet open: the rows go. Unpair it: the same.
11. TalkBack: each row reads state, what happened, what about, time, then where. Tab and Enter. 200% text, 320 wide, a dark and a light theme.
12. `npm run check:production`: `MockNotices` and `invented-never-shown` are in the development build and in no release.
