# Suggest commands, paths and code names in the message field (SES-22)

A small list over the message field offers what the word at the caret could be. Code-like words of this chat
come by themselves, where the row that shows them also says whose they are. Commands, files and names in the code are on the chat's desktop and are asked for by
one press on a row that says what is asked, and where. A press on a suggestion puts it in the message. It
never sends, queues, uploads or opens anything.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/composerSuggestions/` | the word at the caret, who may ask what, the lookup, the order, the wording | yes |
| `mobile/src/composerSuggestions/` | the list and the field's hook | yes |
| `contract/composerSuggestions/` | recorded answers, invented desktops, checks, the patch | no, development only |

The list imports `../sidebar`, which is in the combined app and not on this branch's base, `d256b929`.

## Which words of the chat count

`SuggestionList` gets the open chat's Snapshot. `chatWords(now.rows, now.turn)` reads its rows, after every filter that
`session.ts` puts before `foldTurn`. That a row is on the screen isn't enough: an error's own words, or a report a machine sent,
can stand in a plain "text" or "prompt" row. A row counts only with its marks, and a row without them gives nothing.

| Row | Counts when | Who sets the mark |
| --- | --- | --- |
| `text` | `answer === true`: every result of its turn says `is_error: false`, no error, no stop | #107's `answersIn`, in `fold.ts` |
| | and `sound === true`: the turn's row says "done" and gives no reason for failing, not even an unreadable one | the patches here |
| | and its turn isn't the running or unclear one, has no `end` row (#104) and no error note | `chatWords` itself |
| `prompt`, `added` | `person === true`: the desktop names `dashboard`, `miniapp`, `telegram`, `native` or `you` as its sender | the patches here |
| all others: `work`, `note`, `event`, `end`, unknown | never: tools, commands, output, thinking, approvals, reports, endings | |

Of a row that counts, code blocks, tables, quotes, HTML and its comments, links with their labels, pictures with their spoken text, and
addresses are left out. So is inline code with a space in it, which is a command or a phrase.

**What this costs:** the desktop doesn't name a sender for a prompt from a paired phone, so this phone's own prompts give no words. Nor does
anything older than the sender's name. Without #107 no answer gives any.

`gateOf` is null, and the list away, for a chat whose origin isn't one that the desktop makes itself, or that has a `device` (#102).

## What is asked, and why its answer may be used

Nothing is asked while typing. One press sends GETs to the open chat's desktop only:

1. `/node/info` and the chat's row (`sessions/<id>?cursor=1000000000&tail=1`; the newest prompt comes along and is dropped).
2. `git/worktrees?project=`: which checkout the chat's folder is, and its branch.
3. One of these:
   - a path, such as `src/ba`: `files/tree?…&dir=src`. **The folder part leaves the phone**, and the row names it. `ba` doesn't.
   - any other word: `files/tree?…&ignored=0`, and in the main checkout `complete/symbols`. The word doesn't leave the phone.
   - `/`: `commands?project=`.
4. The chat's row once more. If it moved meanwhile, the answer is dropped.

| Desktop route at `89bc66d1` | What it does | So |
| --- | --- | --- |
| `complete/paths` | lists any folder of the machine, `~` and `/` too; the home folder for an unknown project; the main checkout for an unknown branch; names no folder | never asked |
| `files/tree` | the same fall back, but its answer names the folder it read | used, and refused when that isn't the chat's |
| `complete/symbols` | falls back and names no folder | asked for the project's own checkout only |
| `commands` | always reads the main checkout | in a worktree, the project's and the plugins' commands are left out |

What leaves the phone, and nothing else: the ids of desktop and chat, `project`, the `branch` of the chat's worktree as the desktop listed it, `dir`.

| Request | Answer has | Its end on the desktop | On the phone |
| --- | --- | --- | --- |
| `/node/info`, `sessions/<id>?…&tail=1` | who, the chat's row, one turn | none for a turn | id, project, folders, machine, origin, `device` are read |
| `git/worktrees` | checkouts | none | |
| `files/tree?…&dir=` | names of one folder, and the checkout's ignored paths | none | up to 100,000 of each, 300 kept |
| `files/tree?…&ignored=0` | every file | none | up to 100,000 in pieces of 2,000, 300 kept |
| `complete/symbols` | names in code | 4,000 files, 20,000 names, unsaid | the same; at 20,000 the list says that some are missing |
| `commands` | names, first lines | none | up to 100,000, 300 kept |

- A longer list isn't used at all, and the list says so (`big`). "There are more" stands under one that was cut at 300.
- **The link has no smaller limit than 64 MB for `request`, and its adapter parses the JSON in one go.** That part can't be cut into pieces here.
- A folder must be one that `pathOf` takes, and be the one in the answer. A link inside the checkout that points out of it is refused by the desktop.
  One that points to another folder of the same checkout is followed, and names git ignores there may be listed.
- Names such as `..` and paths that start at `/`, `~` or go up are dropped.

`real_answers.py` runs the bridge's own handlers and holds both columns to them.

Commands need `admin` there, files `work`. At `run` only the chat's own words are offered. Commands are
Claude's, so a chat on another agent gets none. `/goal` is left out: the dashboard acts on it itself, and from a
phone it would go out as plain words. Paths from `~`, `/` or `..` are for the desktop's own composer, and the list says so.

## When there is no list

With text selected, inside a word, after `@`, in a link; while a card waits, a write is under way, the prompt was held or
may have been sent; in a chat this phone can't write in, a teammate's, or one of unknown origin. `gateOf` decides all but the first three.

A suggestion goes in only if the field, the draft and the gate (desktop, chat, project, folder, branch, access, agent,
connection) are at that moment what the list was made from. It uses `session.setDraft`, as typing does.

## Wiring

**It is in the app.** `mobile/src/shell/ChatTools.tsx` puts the list over the field, and `mobile/src/shell/latest.ts` gives it the lower of the access
that the lists and the open chat know. `mobile/src/shell/tools.check.ts` holds that together. What follows is how it was handed over.
Don't apply the patches: they are for older bases, and one of them changes the key of the kept rows a second time.

Two patches, as text. Take one, from the repo's root, with these three folders in:

```sh
patch -p1 < contract/composerSuggestions/wiring.patch                 # on c0d0e9a5 alone
patch -p1 < contract/composerSuggestions/wiring-with-siblings.patch   # after #104's wiring-with-siblings.patch (b84d3d01) on c0d0e9a5
```

The second is the one to use: it stands on #72 `cf2b4779`, #89 `8d948364`, #102 `d6460089`, #104 `b84d3d01` and #107 `876281b0`.
Until #107's `answer` is there, the first offers no words from answers.

```ts
// shell/App.tsx, once, outside render. `link` is the wrapped one the other features get.
const suggestions: ComposerSuggestions = createComposerSuggestions({ link });   // { link: Pick<NodeLink, "request"> }
suggestions.forget(id);                                                         // in `fresh`: string | null

// ChatExtras, in sessions/ChatBody.tsx
suggest?: (now: Snapshot, session: ChatSession, box: SuggestBox) => ReactNode;

// Composer, in sessions/ChatBody.tsx
const box: SuggestBox = useSuggestBox(text);
{extras?.suggest?.(now, session, box)}                                          // right above the bordered field
<TextInput ref={box.field} onChangeText={(t) => { box.typed(t); session.setDraft(t); }} onSelectionChange={box.moved} … />

// extras, in shell/App.tsx
suggest: (now, session, box) => <SuggestionList key={string} engine={suggestions} now={now} session={session} box={box} desktop={string} project={string} />
```

- Keep `box.typed` before `session.setDraft`, and the `key` by desktop **and** chat.
- `sessions/fold.ts`: `person` on `prompt` and `added`, `sound` on a `text` event's row. Keep both off a row that comes from a `result`.
  `sound` stands beside #107's `answer` and doesn't change it. `session.ts`: whether there is an `outcome` joins the key of the kept rows.
- Keep `now.turn` with `now.rows`: both from the same Snapshot.
- **For #62, not changed here:** #107's `answer` is still true on text of a turn with a good result whose row doubts it: the row failed afterwards,
  its status is a new word, or it says "done" with a reason for failing that can't be read (#110; with a code that can be read, #104 takes the mark
  away). So it is on words said in a running turn after a good result. #107 offers the files such text names. This list doesn't use any of it.
- Both patches also change SES-22 in `contract/parity/parity.json`, or the map would still say "no screen".

## Not in a release

`MockSuggestions` and `sample-pack:review` are added to `MOCK` in `scripts/check-production.mjs`. Only `src/dev/mock.tsx`
may import `contract/composerSuggestions/mock.ts`. Nothing in the other two folders imports `contract/`.

## Checks

```sh
tsc -p contract/composerSuggestions/tsconfig.json
node --test contract/composerSuggestions/composerSuggestions.check.ts
python3 -B contract/composerSuggestions/real_answers.py <a checkout at 89bc66d1>
```

## On an Arda emulator

With the mock app, desktop Studio, "Tidy the reading list" unless said otherwise:

1. Type `src/ba`. One row offers to look in `src/`. "Writes that left this phone" stays None. Press it, then `src/basket.ts`.
   The caret stands behind the name, the keyboard stays, and nothing was sent.
2. Put the caret in the middle: `Look at src/ba and stop`. Only that word changes, and the caret stays there.
3. Type `/`, press "Show Studio's commands", type `com`, take `/compact`. `/goal` isn't listed.
4. Type `basket` and rest a second, then look. `src/basket.ts` and `tests/basket.ts` are both there, each with its folder.
5. "Split the basket rules" works in a worktree: `only-h` finds `only-here.ts`, `/` lists no `/ship-shop`, and both say why.
6. Turn on "The next look for a suggestion takes 8 seconds", look, then: type on; move the caret; go to another chat; go to the
   background; lower Studio to Work. The answer never appears.
7. Same chat id on Laptop: its draft and list are its own. Attach a file, take a suggestion: the file is still there.
8. Hold a prompt (`held subject src/ba`) and lose a reply: no list until the prompt is dealt with.
9. Android Back closes the keyboard, then the list, then the chat. The cross closes it for this word only.
10. Largest text, a narrow screen, a light and a dark theme, a hardware keyboard, TalkBack. Send, Stop and Queue stay on the screen.
11. With #104's mock, "Ends that make no sense" and "Turns that ended every way": type `PRIV` and `--tok`. Nothing is offered from the chat, also not
    by TalkBack.
12. The keyboard cases below.

## Keyboards and the caret: known, and still to test

| | |
| --- | --- |
| Known, by checks | An answer or a press for another text, caret, chat, desktop, project or folder does nothing. A caret that isn't known, text that is selected and a caret inside a word give no list. |
| Known, from React Native 0.88.2's sources, not run | iOS says the text before the selection in a multiline field. Android seems to do the same. |
| Can't be known in JS | Whether the keyboard is composing. No event of `TextInput` says so. |
| To test | Take a suggestion while the word is underlined: Gboard with corrections, a Japanese and a Chinese keyboard, the iPhone's own with predictions. The old letters must not come back, nor the new word stand there twice. |
| To test | `setSelection` right after the new text: the caret stands behind the word, also in the middle of a long message. |
| To test | Swipe typing, dictation, undo, a hardware keyboard, paste over a selection. At worst there is no list until the next letter. |
| To test | Typing on right after a press on "Look", in a checkout of 50,000 files or more: no letter is late or lost. |

If a composing keyboard brings old letters back, leave the list out on that system. Nothing else depends on it.

## Limits

- An agent's answer that failed may be marked good by the desktop itself. Then nothing here can tell.
- An answer already on screen isn't checked again at the desktop when it is taken. A name could be gone by then.
- Names in the code of a worktree need the desktop to say which folder `complete/symbols` read, as `files/tree` does.
- No git, a worktree on no branch, or an agent that went on in another worktree: no files, and the list says so.
- `@` mentions, the New chat sheet, a card's own field and a queued prompt's editor have no list.
