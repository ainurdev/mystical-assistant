# Design boards on the phone

`mobile/src/designBoards` (screens), `shared/designBoards` (reader, drawing, comments, reviewed feedback),
`contract/designBoards` (the desktop's recorded answers, mock, checks). Nothing outside these three folders
was changed, and no shared node or contract file is needed beyond what #68 has (73070bfb).

## What it uses

| What | Route under `/node/api/` | Needs |
|---|---|---|
| Boards of the chat's project | `POST chat/design-boards` | admin, Experimental on |
| A board, a page, its comments | `POST chat/design` | the same |
| An older version | `POST chat/design-version` | the same |
| Put, remove, mark comments | `POST chat/design-comments` | the same |
| Ask for a critique, or look for its answer | `POST chat/design-critique` | the same, and Design critic on in Settings, AI |
| Feedback | `POST run`, `run/<job>/steer`, `run/<job>/respond`, through the app's own `DesktopClient` | the same |

Not called: making and deleting boards, addresses, the live proxy and the shared browser.

Facts of the signed desktop (89bc66d1) this is built round:

- **A board belongs to a project.** A chat is the way in and the address of the feedback. `session` is the chat that made it; the review says when that is another one.
- **"sent" proves nothing.** It is a mark a client writes. The desktop's window writes it also when its message failed. Here it is written after the message was taken, and called "Marked sent".
- **Two page names can be one key.** `Payment` and `Payment!` share a folder of versions, and pages given as HTML share the file. Reading them in turn makes new versions and pushes old ones out (30 are kept). Such a page says so, is never polled, and its version is named in no message.
- **A comment has no version there.** The message names the version that was reviewed, as "version N when this was sent".
- **`run` never queues.** It starts a turn, answers 409 when busy, or holds the prompt and starts nothing. Its answer names the chat it ran in, which can be another one.
- **Who said it is only known for some.** A prompt typed at the dashboard is kept with `sent_by: "dashboard"`, a phone's with none (`sends.json`). A steer is the same. So a phone's words can't be told from another phone's by their sender.
- **The mark goes by id alone.** The route takes no expected words, version or mode, and neither do `run` and `steer`.
- **One hop only.** A design on a machine behind the desktop (`away`, `node`) can't be read by a phone: 403.

## Wiring it into the app

One book for the app, beside the others in `App.tsx`. `controls.app` is the client with holds and pins; don't pass `base`.

```tsx
import { BoardsHost, createBoards, feedbackGate, DesignCard, ProjectBoards, TaskDesigns } from "../designBoards";
import { headOf } from "../../../shared/gallery/head.ts";       // #85

// 1. Right on native's link, under pins and everything else. In place of: pinWorktrees(node.link, storage)
const gate = feedbackGate(node.link), pins = pinWorktrees(gate.link, storage);
// 2. After controls.
const boards = createBoards({
  link: pins.link, gate, desktop: (id) => controls.app.desktop(id),
  guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() },
  keep: storage,          // the storage itself. Not keepIn(storage): that one turns a failed read into null
});
boards.forget(id);          // where controls.clear(id) and desktops.clear(id) are called; null is every desktop
boards.saw(id, level);      // whenever the app learns this phone's level
```

**In a chat.** `shared/sessions/fold.ts` makes a `design` event the note "Not shown on the phone yet: design". It needs a
row that keeps the event as it came. Keep the same object between folds: `DesignCard` is a memo on it.

```tsx
// fold.ts:        { k: "design", key, event }
// rows.tsx:       case "design": return <DesignCard event={row.event} chatId={chatId} chat={title} />;
// round the FlatList, once
<BoardsHost machine={machine} book={boards} readable={canReadThisChat} head={headOf} onOpenChat={openChat} onDesktop={handOff}>…</BoardsHost>
```

**The project's boards**, in the shell's detail slot: `<BoardsHost …><ProjectBoards chatId={id} chat={title} project={name} makerName={nameOf} /></BoardsHost>`.

**In the Butler** (#71): `mobile/src/butler/Tasks.tsx` shows `UNSUPPORTED.designs`. In its place, inside a `BoardsHost` for the Butler's
desktop: `<TaskDesigns designs={raw.designs} chatTitle={titleOf} />`. Hand it the task's `designs` as the desktop sent them: #71's own type
leaves out `board` and `session`, and both are needed. Feedback goes to the task's chat, never to the Butler.

- `readable` false, `machine.state: "removed"` or another machine closes the open board at once.
- `onDesktop({kind, nodeId, chatId, board, page})` is optional. This part opens nothing by itself: the button only shows with the callback, and the steps to follow at the desktop show without it.
- The host holds the one full screen, so a row that scrolls away doesn't close it.
- No new package. It uses `react-native-svg` (through the sidebar's icons) and `react-native-safe-area-context`.

**Media adapter.** `head: (base64) => {mime, width, height} | null`. #85's `headOf` fits as it is. Without it pictures are empty, named boxes. Pictures are
only those the desktop put into the page (`data:image/…`): at most 3 MB of base64 each, 9 MB a page, 8192 a side and 16 million pixels. No other media route is needed.
Wanted later, not now: `maxBytes` on `NodeLink.request`. An answer with a page can be 8 MB of page and pictures, and the only cap is the native 64 MB.

## What is promised

- **Inert.** No web view. `parse` and `draw` make boxes, words and pictures from a bounded subset of HTML and CSS, and React Native's own views draw them. Scripts, handlers, links, forms, frames, imports, fonts and addresses are dropped. Only numbers, percentages, `rgba()` and fixed words reach a style. No request is made for anything in a page.
- **It is a likeness**, and the screen says so and what is missing. It isn't a check of the design's last pixel.
- **Feedback that starts a turn** depends on all of its review, by the desktop's own check (`contract/projects/README.md`, P26 to P29). Where that can't be had it is refused and names the desktop. To a running turn, or as the answer to its question, it goes as before.
- **Feedback** has a review with the desktop, project, chat, turn state, permission mode, versions and the exact words. The confirm reads all of it again; anything different sends nothing and shows a new review that names it. It goes out once, by the one way shown: a new turn, into the running turn, or as the answer to a waiting question.
- **A lost reply** is looked up, never repeated (next section). Sending again takes its own review and button.
- **Comments** carry an id made here, so trying again can't double one. A comment changed at the desk meanwhile isn't overwritten.
- **Forgetting.** Memory only. Lost access, Experimental off, unpairing and another machine clear boards, drafts and reviews. Leaving the app closes a review, and stops a message that hasn't left. Silence keeps what was read, marked as the last read.

## Which message arrived

Each review makes a random reference, and the message ends with `(Feedback reference …)`. The person sees it in the review.

| What happened | What it is called | Marks |
|---|---|---|
| The desktop's own answer: a turn in this chat, added to the turn, or taken as the answer | taken | yes |
| Its answer names another chat | started in another chat, look there | none |
| Reply lost, and a new turn (or an event of that turn, or the answer to that question) holds the exact message with its reference, and no other sender is named | found | yes |
| Reply lost, anything else: the same words from the dashboard, another phone or an older turn, a read that failed | unsure | none |
| The mark's reply lost | taken or found, and the marks aren't known | not known |

- "Taken" and "found" mean that the chat holds the message. No route says that the agent read it.
- `checkSend` isn't used: it goes by the words, and a message held to a place (`send`) takes no key. A lost one is found by its reference, in a turn that has worked.
- **Marks.** After the message is taken, the comments are read again. One is marked only if its id is there once and everything but its mark is as it was reviewed. A comment edited in the moment between that read and the mark is seen in the mark's answer, and the screen says that its new words read as sent. It isn't put back, since that could undo a newer edit.
- **After a restart** the phone has the desktop's id, the chat's id, the time and the reference: no words, title or board. It warns in every board of that chat, and "Look in the chat again" searches for the reference. If it is found, no comments are marked, because the phone no longer knows which they were. The row is written before the message leaves; if that fails, nothing is sent. "I looked, stop warning" and unpairing remove it.

- **First use or unreadable.** `getItem` resolving `null` is a first use. A reject, any other answer, broken JSON, another version or one odd row is "unreadable": every board says so and nothing is sent. "I looked, stop warning" reads once more, and only if that fails too begins an empty note. The note is read back after each write; if it isn't there, nothing is sent.
- **Unpairing.** A write stores what is so when its turn comes, so one that was waiting can't bring a forgotten desktop's rows back.

## A critique of a page

The desktop has one route for it (`design_audit.critique`), and **looking can start a run**. `critique.json` is what the real route and job
answered, with the number of runs started by then:

| Request | Nothing kept | One running | One done or failed |
|---|---|---|---|
| `fresh: false` | **starts a run** | that one | the kept answer, however old |
| `fresh: true` | **starts a run** | that one | **starts a run** |

- Answers are in that process's memory, by project, board and page name. A restart of Mystical loses them, also the running ones, and no route says that it restarted. So the look for an answer can start and use another run.
- Only a run begun by this very request is answered without `at`. That is how the phone says "started" or "already running".
- No answer says which version it looked at. A changed page leaves the old answer in place. For a page name it doesn't find, the desktop starts a run on the board's first page.
- A run is one Claude Sonnet call in Plan mode on the desktop's **default** login (`run_blocking` without `account_slot`: whatever Claude finds in the bridge's own environment, which can be an API key), not the chat's. About 50,000 tokens is the desktop's own figure (`aifeatures.py`).

So on the phone:

- **Every request is reviewed and confirmed**, the look for an answer too. Nothing asks by a clock, at opening, on return or again after a failure. The desktop's own window polls; the phone doesn't.
- The review names desktop, project, chat, board, page and version, what goes to the model, whose login, the tokens, and that it can't be stopped from here. The confirm reads access, chat, board and page again. A difference asks nothing and shows a new review.
- **The last button says the cost**, seen and spoken: "Ask, may start a paid run", "Look again, may start a paid run", "Start a new paid run". The buttons before it only open the review ("Review before …").
- **Who pays isn't rechecked.** The review says that it is the desktop's default login and that the phone can't check it. What the confirm compares is the chat's own login and profile, as the desktop's list names them: a changed chat, not a changed payer. `GET accounts` isn't read for it: it answers with whole addresses and sign-in links and can save a setting, an API key would outrank what it names, and the login can still change before the model is called.
- `fresh: true` goes only while an answer is on screen, under "Start a new paid run".
- **A lost reply** is said to be one: a run may have started. Nothing more can be asked for that page until a person presses "I read this, ask nothing", and then it takes a new review, without `fresh`, so a run that did start is the answer.
- Offered only for the newest version of a page that is a file, with a name of its own. Not for an address, a missing file, or names that share versions.
- The answer is at most 8 problems as cut lines of plain text. No link, comment, message or button is made of it, and the browser's `facts` are dropped. The screen always says that the version isn't known.
- In memory, with the desktop's other boards: gone with lost access, unpairing and a restart of the app. After an app restart the phone no longer knows of a lost reply; the first review says that asking can start a run.

A safe way to follow a run by itself needs one thing on the desktop: a read that never starts one (`peek: true`, answering `{"state": "none"}`), best with the page's `hash` in the answer.

## What may leave

All three ways out (`run`, `steer`, `respond`) ask the guard four times: at the review, after its reads, after the note is stored, and in the gate, as the request goes to native. Nothing waits after that last one.

| `guard` | What the phone does |
|---|---|
| `blocked` is `null`, and the tray has no files, isn't busy and has no doubt | goes on |
| `blocked` is a string | stops, and shows it |
| Files staged, on their way, or maybe arrived | stops |
| `undefined`, a promise, a throw, a missing field | stops: "couldn't check" |

`blocked` has to be a string while holds aren't loaded yet; `openHolds` does that. A hold that began and ended since the review still counts, since `blocked` stays until a person agreed; what changed is then found by the reads.

- **The gate** knows a message by its reference and lets it through once: the same desktop, chat, route, turn, card and words, without files, profile or other settings. All else on that link passes as it came, so other answers, denials and prompts are as before.
- A client whose link doesn't stand on the gate sends nothing.
- A message that is stopped goes no other way: never as an ordinary prompt, never through the queue.
- `answerQuestion` in the app's client still skips holds for the app's own answers. Only feedback is held here.

**Known before it leaves**

| | New turn | Into the running turn, or as an answer |
|---|---|---|
| Permission mode | the reviewed one is named in the request, for this turn only, so a switch at the desk can't widen it | named only if the turn's own and the chat's agree and it isn't Plan. A switch after the last read can't be stopped |
| Mode not known | not sent | not sent |
| Agent, login, profile | as the desktop's list said at the last read. A change before that stops it, one after it can't be seen | the same |
| Login the desktop doesn't name | "login not known" in the review | the same |

**Which page.** Pages share versions only when their names make one key, on one board of one project. The newest view is always the page's own file; an older version can be the other page's. Feedback names the page by its exact name and file, and gives no version when versions are shared. The review also names other pages that are the same file. A page that left the board is said to be gone, and an answer about another page than the one asked for is refused. A board made anew in another chat under a like title is the same board there: the review stops and says so.

**Which chat, folder and mode.** The review shows the desktop, project, chat, folder, branch and mode, and a difference at the confirm sends nothing. `pins.link` is the last guard for the folder. An editor's chat has a known mode only when it was picked by hand. After a new turn starts, its real mode is read, and said if it differs.

## Limits

- Drawing on a page and changing values are done at the desktop. Such comments show here and go along in feedback, but a chosen drawing starts no new turn: nothing holds its marks (`contract/projects/README.md`).
- Pages at an address and the shared browser are named, not opened.
- Not drawn: svg, canvas, video, web fonts, gradients (their first colour), shadows, transforms, overlap (`position: absolute` stands in line), and grid areas or spans.
- 6,000 elements are read and 1,500 parts drawn; past that the page says it is cut. Work is capped too, at 60,000 steps of reading and 3,000,000 looks at styles, whatever the page holds. In Node the worst 2 MB page of the checks takes about a quarter of a second. On a phone's JS thread it hasn't been measured; `MAX_LOOKS` in `css.ts` is the number to lower.
- A phone's comment has no place on the page (0,0): the desktop shows its pin at the top left, while the agent gets the element's selector and words.
- Between the last read and the send, the desktop can still change. Its routes take no expected version.
- The folder, login, comments and a running turn's mode can still change between that last read and the desktop's write. Closing this needs expected values in its routes.
- Words added at the very end of a turn run as a follow-up to it. The desktop calls both the same.
- A person who copies the whole message, reference included, from the chat and sends it again from a phone can't be told apart from this phone.
- A store that answers `null` for something it did hold (the app's data was cleared) looks like a first use.
- If the store fails when a row should go, the row stays and warns once too often, also after unpairing until the next write.
- `answers.json`, `setup.json`, `sends.json` and `critique.json` come from the real routes and store, with the start of the agent, the browser and the critic's model left out.

## Development mock

In `src/dev/mock.tsx` only: `createMockWorld(withBoards(demoDesktops()), …)` and then `addBoards(world)`; it works with the other parts' `add…`
in any order. `TASK_DESIGNS` is what a Butler's task would carry. Add `"MockBoards"`, `"addBoards"` and `"Checkout ideas"` to `MOCK` in
`scripts/check-production.mjs`, so a release holding the mock fails.

## Checks

```sh
tsc -p contract/designBoards/tsconfig.json                         # the code and the mock, without the tests. Add both to the app's "check"
tsc -p contract/designBoards/tsconfig.check.json --typeRoots mobile/node_modules/@types    # both checks
node --test contract/designBoards/boards.check.ts contract/designBoards/critique.check.ts
python3 -B contract/designBoards/real_answers.py <checkout of 89bc66d1>   # compares, writes nothing
```

On the emulator, with the mock:

1. Studio, "Design the checkout": the card "Checkout ideas" opens the basket page. Links and buttons in it do nothing.
2. Width Tablet and Desktop scroll sideways; Colours Dark changes the page. "A simplified drawing" says what is missing.
3. `boards.get(IDS.studio).nextBasket()`: within 5 seconds the page is at version 2. Older, then "Back to the newest". Comment isn't offered on the older one.
4. Page "Payment": it says it shares versions with "Payment!". With `head`, a small picture shows. "The running shop" gives steps and opens nothing.
5. "Odd pages": the script-built page says nothing can be drawn; "Outside things" shows text only, and the traffic list has no request but the desktop's own.
6. Comment, tap "Desk lamp", "Take the part around it", write, Android back: the draft is kept. Save. In TalkBack each part is read as a button while choosing, and as text otherwise.
7. Send feedback, Review, then double-tap Send: one turn starts, the comment reads "Marked sent".
8. Review, then change the page or start a turn there: Send sends nothing and names what changed.
9. Type `question` in the chat, wait for the card, then review: it says it goes as the answer. `long`: into the running turn.
10. "Lose the reply to" the next request, then Send: it says this very message is there. Lose the request: it doesn't know, and only "Send again anyway" sends another.
    Then kill the app and open it: the warning is in every board of that chat, "Look in the chat again" sends nothing, and "I looked, stop warning" ends it for the next start too.
    Look at `mystical.boards.unsure`: ids, a time and the reference only. Put `{` there and start again: boards say it can't be read, and nothing is sent.
    Stage a file in that chat's composer, then Review: it stops and says why. Do the same between Review and Send, and with a waiting question.
    Move the chat to another profile, and Send during the hold: it shows the hold's own words.
11. Press Home during a review: it is closed on return. Android back goes one step at a time.
12. Studio to Work, remove the phone, or another machine: the open board goes at once.
13. Largest text and display size, light and dark, 320 wide, hardware keyboard: every button is reachable and the field stays above the keyboard.
14. iPhone: the same screen over the chat, swipe and VoiceOver included.
15. Basket, Critique: the traffic list has no `design-critique`. "Review before asking", read it, Android back: still none. Again, then double-tap "Ask, may start a paid run": one, and "Studio started a run".
    Wait 30 seconds, also with Home and back: still one. "Review before looking again", then "Look again, may start a paid run": two, and an invented answer. `<b onclick=steal()>` and the addresses in it are plain words, and nothing in it can be pressed.
    "Lose the reply to" the next request, "Review before a new run" and "Start a new paid run": it says that a run may have started, and offers only "I read this, ask nothing".
    `boards.get(IDS.studio).restart()` between asking and looking: it says that the earlier answer was gone and another run started. "Payment" and "The running shop" say why they can't be asked about.
    Then in TalkBack, at the largest text, 320 wide, light and dark: the whole review scrolls, and both buttons stay in reach.
    Driven in the combined app at `c826be8c`: one ask, one look and one run, the plain words, the lost reply, the largest text on 320 dp, and dark. At the largest text the title loses its last letter ("may start a paid ru…"). The text and the button have it whole. Access going during a review was driven at `b7cce0df`. Not driven: `restart()`, "Payment", "The running shop" and TalkBack.
