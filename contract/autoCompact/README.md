# When a chat compacts by itself, on the phone (SES-23, that part only)

The point at which one chat of a paired desktop compacts its own context: shown, and changed after a review and a yes.
Desktop behaviour is read at `89bc66d1`.

| Folder | What |
|---|---|
| `shared/autoCompact/` | The client, the points and the words. No React, no storage. |
| `mobile/src/autoCompact/` | `createAutoCompact` (one client per desktop) and `AutoCompactPage`. |
| `contract/autoCompact/` | Recorder, recorded answers, dev-only mock, checks. |

**Not here:** `/compact` by hand (#113 places it unsent in the message box), the context's figures (#77), and archive, rename,
copy and move (#87, #98). Before this, no phone branch could set the point.

## What the desktop has

- **One setting per chat.** Nothing for a project, a profile or the desktop. A write saves that column of that chat and nothing else;
  a Butler's doesn't reach its tasks (`real_answers.py` compares the whole database before and after each write).
- **Three kinds of value**, below. The phone reads, sets and clears each as itself, and refuses what it can't read. It never puts another in its place.
- **It is read when a turn starts.** A running turn keeps the old point. A write starts nothing, asks no model and costs nothing.
  A compaction later is a request of its own on the chat's login.
- **Claude only.** For another agent the desktop answers 409.
- **Two cases it takes and nothing uses:** a copy of another machine's chat, and a chat whose turns run on another machine. `node_run.py`
  sends no point along. The phone refuses both and says where to change it. It refuses a teammate's chat and one whose origin it doesn't know too.

## The values, and what Usage (#77) counts against

There is no default compact point for the desktop. "The desktop's one setting" in #77 is `CONTEXT_WINDOW` (Settings, Runs): 1,000,000 unless changed.
It only draws the context meter (`envsettings.py`: "Display only"), and Claude is never told. Recorded with it at 640,000:

| In the chat's row | A turn hands Claude | `ctx_window` in the row | #77 says | This page says |
|---|---|---|---|---|
| `null` | no `--autocompact` at all | 640,000 | No compact point is set. The bar is the desktop's display scale | Not set |
| `"auto"` | `--autocompact auto` | 640,000 | On Auto, Claude decides. The same bar | Auto |
| `"150000"` | `--autocompact 150000` | 150,000 | Set to compact at 150,000 tokens | At 150,000 tokens |
| missing, or anything else | | | Not known, no point named | Not known. Nothing can be changed |

- **For the first two nobody here knows where Claude compacts.** It depends on the Claude there, its version and its own settings. The page says so and shows no number.
- **Set** takes 100,000 to 1,000,000 or `"auto"`, **clear** is `null`. The route would also read `"150k"` and `""`; the phone never sends them.
- **Versions:** the row has both fields, and this meaning of `ctx_window`, since `4de671b1`, before there was a node port. So no desktop a phone can pair with has the older meaning.

**In Usage** (`shared/usage`) a number is called this chat's compact point only when its turns are started with it: not for a chat that went to another
agent or runs elsewhere, whose row keeps the old one. Without a number the context is drawn against `CONTEXT_WINDOW`, called the desktop's display scale.

## Routes

| Route | Needs | Used for |
|---|---|---|
| `GET /node/info` | paired | The right desktop, and `admin`, before each look and again at the yes |
| `GET session/brief?session=` | admin | That chat's row. No messages. #62's `ruleless` takes the deny rules out |
| `POST sessions/<id>/autocompact` | admin | `{"autocompact": "150000" \| "auto" \| null}`, once per yes |

`admin` means one of the owner's own devices with full access. Below it the page says what is missing. No other route is asked.

## What a yes is good for

- One write, for one review. The chat, its title, project, folder, agent, profile, login and point are read again right before it, and whether
  its context is past the new point. Anything else than reviewed: nothing is sent.
- **The login.** The review names the one the next turn starts on (the profile's, else the default), the running turn's when that is another, and what the
  chat does at a limit. Later compactions count against whichever login the chat is on then. Any of these changing ends the review.
- **A hold.** While this phone's own change of the agent, login or a profile is in doubt (`controls.blocked`), nothing is reviewed or sent.
- Leaving the page or the app, unpairing or a second tap ends the review.
- **A lost answer** is never sent again. The chat takes no further change until a look shows the new point, or the person looked, still sees
  another one and taps "Go on without it".

**Known at the press:** what the desktop answered a moment before, and this phone's holds. **Not after it left:** another login, less access, a new
hold or a newer point can't call it back, and nothing tells the phone which login a later compaction uses.

**What can't be excluded:** the route takes no condition, so the last write wins. A change made elsewhere between the phone's last look and
its write is replaced; the review says so. A doubt about a lost answer is kept in memory, so closing the app forgets it. The
page then shows what the desktop has.

## How the app wires it

`mobile/src/shell/App.tsx` makes one `createAutoCompact` on the guarded `link`, with `controls.blocked` as its hold, and clears it in `fresh`, with
every unpairing and new pairing. `mobile/src/shell/usage.check.ts` runs it there, together with Usage.

- The entry is a button in the Session tab, in `SessionDetail`'s `children`: "When does this chat compact?". A teammate's chat has none.
- `barred` is what the app last heard: a lower level, a removed phone, another machine at the address. The page then drops what it shows and any
  open review, says why, and asks the desktop nothing. Silence after it doesn't end it. When access is back it waits for a tap on "Look again".
  The registry voids reviews at the same moment (`leave`), drawn or not. A lost answer stays in doubt over it; only unpairing forgets that.
- Usage reads the point anew each time its tab opens, so a change shows there on the next look.
- iOS shows one modal at a time: close this page before opening another.
- No new dependency, no text field, no storage. The message box, attachments, queue and cards aren't touched.
- **Mock:** `demoAutoCompact(world)`, only in `src/dev/mock.tsx`, in any order with the others. `sameFigures` (`withUsage.ts`), called last, gives it
  and Usage's mock one set of figures.
- **Release exclusions** are in `check-production.mjs`: `"MockAutoCompact"`, `"Sort the button drawer"`.

## Checks

```sh
node --test contract/autoCompact/autoCompact.check.ts
tsc -p contract/autoCompact/tsconfig.json
python3 -B contract/autoCompact/real_answers.py <a checkout of 89bc66d1> <an empty folder>
```

The last runs the real gate and handlers on invented chats, with network and processes cut off, and leaves its folder behind. The
signature isn't covered there, and no Claude ran: what Claude does at a point is its own.

## On the emulator

1. Studio, "Sort the button drawer", Session tab, "When does this chat compact?": At 200,000 tokens, context 131,000. The review names login 2 and says that this chat changes login by itself at a limit.
2. Tap 100,000: old and new, login 2, and the warning that it is past the point. Android Back: the list again, "Writes that left this phone" unchanged.
3. Tap 150,000, "Save on Studio" twice quickly: saved, one write. 200,000 is still offered; go back to it. Then "Not set" and "Auto".
4. Type a draft and attach a file first, and do 3 again: both are still there.
5. "In 15 seconds, set the button drawer to compact at 500,000", open a review and wait: Save is refused, nothing sent.
6. "Lose the reply to the next compact point", save: the doubt, no second write. Close the page, open it: still there. "Look again" settles it.
7. In a review, leave the app and come back: the list, read anew. Lower Studio to Work with a review open: within ten seconds the review is gone and the page says why. Take this phone off Studio's list: the same. Unpair: the page closes.
8. "Wind the spare bobbins" and "Count the spare needles": not changed from here, each with its reason. A teammate's chat: no button at all.
9. "Tidy the reading list" on Studio, then on Laptop (same id): Laptop says its access isn't enough and shows nothing of Studio's.
10. "Studio doesn't answer": says so, with "Look again".
11. Text at 200% on 320 dp, landscape, light and dark themes, TalkBack: the title first, each fact as one, the rows as radio buttons.
12. Save a new point for "Tidy the reading list", then its Usage tab: the new point. Set it to Auto and to Not set, and open Usage each time: the display scale, never a warning.
