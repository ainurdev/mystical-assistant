# The shared browser on the phone

`mobile/src/browserView` (screen), `shared/browserView` (reader, one look, words), `contract/browserView` (what the
desktop's own code answers and does, mock, checks). Base: #68 at d256b929. Nothing outside these folders was changed.
Desktop behaviour is that of 89bc66d1.

The one read is `POST /node/api/chat/design-browser {session_id, op: "state"}`. It is not `GET state`, which carries other
projects' data and is never asked.

The phone shows which tabs a chat's shared browser has, which one is on screen, its title and short address, whether it
loads, and which of the two engines runs. **It shows no picture of the page, and can't click or type there.**

## Why no picture

Everything is one route, `POST /node/api/chat/design-browser`, at admin with Experimental on. `real_answers.py` ran the
desktop's own code with a stand-in where Chromium would be, and wrote down what each `op` below does (`effects.json`):

| `op` | What the desktop does | Phone |
|---|---|---|
| `state` | Reads the desktop's memory. No command to a browser | **the only one sent** |
| `frame` | Browser not running: starts Chromium, makes a tab, loads the last address again. Running, with no capture: brings the tab to the front and starts one. While a capture runs: gives its last picture | not sent |
| `input` | Clicks or types at a position in whatever is on screen by then | not sent |
| `mode`, `clear` | Changes the view for everybody. Deletes the sign-ins of all the project's chats | not sent |

The phone can't tell which of the three it would get: the state doesn't say whether a capture runs.
`frame` takes no tab and no "only if it is running", so a look just before it proves nothing: the browser can stop, or
an agent can change the tab, in between. A page that loads runs its scripts, and `alert`, `confirm` and `prompt` get a
yes by themselves. The Mini App does poll it.

**What the desktop would need:** an `op` that takes a tab's id, returns that tab's last frame with the id, and refuses
when the browser isn't running or the tab isn't on screen, without starting, resizing or loading anything. `View.frame`
already holds the picture. Input would need the tab, its address and the frame's number in the request, checked there.

## Wiring it into the app

```tsx
import { SharedBrowserPanel, SharedBrowserSheet } from "../browserView";
import { createBrowserLooks, runsElsewhere, tabsOf, type BrowserTarget } from "../../../shared/browserView/index.ts";

const looks = createBrowserLooks(link);       // one for the app, over the same link as the rest
looks.forget(id);                             // where controls.clear(id) is called; null is every desktop

const target: BrowserTarget = {
  nodeId, chatId, project: chat.project, checkout: chat.branch ?? null,
  level,                                      // desktop.rights.level, or null while it isn't known
  turn: runningJobId ?? null,                 // a turn that starts or ends clears the screen
  elsewhere: runsElsewhere(chat),
  tabsOf: tabsOf(page.session, (id) => titleOnThisDesktop(id)),   // the opened chat's page, not a list's row
};
```

- **Detail slot:** `<SharedBrowserPanel looks={looks} target={target} desktop={machine.name} chat={title} project={name} shield={shield} />`, with a
  tab such as `{ key: "browser", label: "Browser", icon: "monitor" }`. `DetailFrame` has the header, the connection strip and Android back.
- **Over a chat:** `SharedBrowserSheet` with `onClose`, for the two entry points below.
- **`tabsOf`** needs the row of `GET sessions/<id>`, which the app reads when a chat opens; it always has `parent_session`, null or an id. A list's row
  leaves it out, and that reads as not known. `titleOnThisDesktop` gives the title of a chat the app knows on the same desktop, or null. Until the page is there,
  or when the parent isn't known, the screen asks nothing and gives steps for the desktop. It reads nothing more by itself to find out.
- **From #88:** `BoardPlace.onDesktop` with `kind: "browser"` (the Browser card in a chat) opens the sheet. Take only `nodeId` and `chatId` from it and build the
  target from the app's own chat; the board and page say nothing about now. For `kind: "address"` and `"board"` keep #88's steps: a board's address isn't
  where the browser is, and iPhone won't show a second full screen beside #88's.
- **From #89:** its rows (`browser_mode`, past browser calls) stay history. One may get a link that opens this sheet for the same chat. It hands over no
  address, and opening asks nothing: the scope and the button come first.
- In the app both lead to the Browser tab and not to the sheet (`mobile/src/shell/BrowserTab.tsx`): on Android a dialog is a window of its own, and whether the shield covers it is unproven. #88's card has `onBrowser` for it, so its other cards keep their steps.
- When this was made, neither entry point was wired. #89's `contract/eventRows/wiring.patch` isn't applied; only its folders stood beside this one in the checks.
- **#85, #64:** no picture is fetched, so neither the picture limits nor `NodeLink.bytes` is used. With the `op` above, both would be.
- `shield` is #62's `src/shell/shield.ts`, passed as it is. It holds from the moment the screen opens until it closes, so before anything is seen. Without it, Android's
  app switcher can keep a picture of the titles, since clearing on leaving comes too late for it. #62's ignores its own failures, so look at the switcher on the emulator.
- Both screens may be up at once; each press aims the one look at its own chat.
- `VIS-03` in #84: "reduced: tabs, titles and short addresses; no picture and no input, the desktop can't bind them to a tab". `DESK-08`: "reduced: says that an app shows it".

## What the screen says before it asks

Above the button: the desktop, the chat, for a helper whose tabs it will be, and the project. Then that all chats and worktrees of the project share the
sign-ins, and that titles and addresses can hold private text. The same stands under the answer.

- **Desktop and chat** are bound: the signed link goes to that desktop, and the request names the chat. From a helper it names the parent, whose tabs they are.
- **The project** is what the app's own row of the chat says. The desktop finds the browser's project from the chat's folder, with every worktree
  counted as the main checkout. The reply names no chat or project, and the screen says that it doesn't confirm them.

| | The app receives | Kept and shown |
|---|---|---|
| Address | all of it | host and path. Not the query, fragment or sign-in. Path parts over 32 characters, or with `;`, `=` or `@`, become "…" |
| Title | all of it | as written, up to 200 characters, without control and invisible characters. An address in it becomes "…"; a title that is only the page's address is dropped |
| Tab ids, `profile`, the desktop's error text | yes | nothing |

**What is shown can still be private:** a name or a subject in a title, a host, a short part of a path. The whole answer passes through the native link and
JavaScript memory before it is cut. This part writes and logs none of it; the native link's logging is #64's.

## What is promised

- **One request, from a press.** Opening the screen, coming back, a new turn and a timer ask nothing. Two quick presses are one request.
- **Memory only**, one look at a time. It goes when the app leaves the front, the desktop, chat, project, branch, turn or access changes, the phone is unpaired, the screen closes, or the next look fails. An answer that comes after that is dropped.
- **Addresses** are text: not links, and not copied anywhere. 30 tabs at most. A screen reader reads the same words as are shown, and headers and errors hold none of the page's.
- An answer of another shape shows nothing.

## Limits

- That the reply belongs to this chat rests on the link's own pairing of request and answer.
- A secret written as plain words in a title can't be told from a title.
- With the chat set to the app's own view, the answer without an app can equal one with an app that has history both ways and no title. The screen then says that it isn't clear.
- A browser that crashed is still listed with its tabs until somebody uses it.
- Opening the Browser card at the desktop takes the browser back to the card's address when it is on another site. The steps say so first.
- The desktop's own route doesn't ask who made a chat: any device at admin gets the state of any chat there.
- The Mystical browser (VIS-04) and pages shown through the old proxy aren't in this answer.
- Not tried: a real desktop, a real browser, an emulator, TalkBack or VoiceOver.

## Development mock

In `src/dev/mock.tsx` only: `const browsers = addBrowsers(world);`, in any order with the other parts' `add…`. Studio needs `experimental = true`.
`browsers.get(IDS.studio)!.effects` lists every `op` but `state` that was sent, and has to stay empty.
`helpers.set(helperId, parentId)` makes a chat a helper. Not done here: add `"MockBrowsers"`, `"addBrowsers"` and
`"Pretend shop: your basket"` to `MOCK` in `scripts/check-production.mjs`, so a release that holds the mock fails.

## Checks

```sh
tsc -p contract/browserView/tsconfig.json                 # the code and the mock. Add it to the app's "check"
tsc -p contract/browserView/tsconfig.check.json --typeRoots mobile/node_modules/@types
node --test contract/browserView/browser.check.ts
python3 -B contract/browserView/real_answers.py <checkout of 89bc66d1>    # compares; starts and reaches nothing
```

On the emulator, with the mock (Studio at Everything):

1. The basket rules chat, Browser: Studio, the chat, the project and the two notes stand above "Look at the tabs". "Writes that left this phone" doesn't grow until the press.
2. Press twice, fast: one request. Two tabs, "On screen" at the basket, no `session=` anywhere.
3. `openThere(IDS.longChat, "https://new.example.com/", "Pretend new page")`: nothing changes until "Look again".
4. Home, then back: cleared, it says why, and nothing was asked. The app switcher shows no titles.
5. Send a prompt in the chat and come back: cleared again.
6. The reading list: nothing is open, with a last address. The editor's chat: open in the desktop app.
7. Lower Studio to Work: the button goes and it says full access is needed. Remove the phone, stop Studio, turn Experimental off: each says its own thing and shows no tabs.
8. The chat listed from another machine: no button. Before the chat's page is read, or with a helper whose parent isn't in the app: no button, steps instead.
   `helpers.set(IDS.shortChat, IDS.longChat)`, then the reading list: it names the basket rules as the parent before the press, and the request carries that chat's id.
9. Largest text and display size, 320 wide, light and dark, hardware keyboard, TalkBack: a tab reads as one thing, and the answer is announced. Android back closes the sheet, and goes from the panel to the chat.
