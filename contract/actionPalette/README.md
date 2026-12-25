# Actions and models on the phone (DASH-09)

The dashboard's Ctrl+K palette as a sheet of the phone app: its actions and Claude's models, found by touch or by typing. It holds no chats or projects, as on the desktop: the sidebar's search (#69) finds those, and the message field has its own suggestions (#109).

| Folder | What | Ships |
| --- | --- | --- |
| `shared/actionPalette/` | What is listed and what a press may do (`list.ts`), the hand-over to the Model step (`handoff.ts`), the words. No client, request, storage or log | yes |
| `mobile/src/actionPalette/` | `ActionPalette`, where each entry leads (`act.ts`), the open chat as the palette sees it (`place.ts`) | yes |
| `contract/actionPalette/` | The check and `wiring.patch`, which isn't applied | **never** |

## Desktop entry by entry

Read from `commands` in the dashboard's `App.tsx` at `89bc66d1`.

| Desktop | On the phone |
| --- | --- |
| New chat | Opens the New chat sheet, at the open chat's project when its desktop is online. The sheet starts it, with its own questions |
| Compact context | Puts `/compact` in the message box when that is empty. **You send it.** Claude only, as in #109 |
| Go to Chat | Closes the panel over the chat |
| Go to History | The sidebar's Recent tab |
| Expand right panel | "About this chat": its first tab |
| Unfold the sidebar | Back to the sidebar |
| Dashboard settings | This phone's settings, and its paired desktops |
| Use *model* | Opens the chat's own Model step with that row marked. **You pick it there** |
| Go to Next up | "Next steps": the open chat's Project tab, where that project's last suggestions have a row of their own. It starts no new look and reads none. The ranking of every project stays on the desktop |
| Analyze active project | "Files of this project": the open chat's Files tab. At `89bc66d1` this opens the project's file window and runs no agent |
| Copy chat as markdown, HTTP inspector, Keyboard shortcuts, Replay boot intro | Not on the phone. A search for one says why |

## Rules

- **A match does nothing.** Typing filters what is in memory. Enter closes the keyboard. No words are kept.
- **A press looks again.** The list is built once more from the newest data. The entry has to be the same in every word: desktop, chat, project, agent, login, model. Otherwise nothing is done, and it says so. One press counts once, and a tap that was meant for a palette that is closed or stands over another chat does nothing.
- **Compact stays away** from a chat with a card, a running or unclear turn, a message in doubt or held, words or files waiting, another or unknown agent, or no history.
- **All chat entries stay away** from a teammate's or hosted chat, a chat whose origin isn't known (#102's rule; its session isn't opened to look when `placed` says so), a chat that is listed twice, less access than writing, a desktop that isn't connected, a write under way, and an agent, login or mode that still has to be looked at (`controls.blocked`).
- **Same chat id on two desktops:** every entry carries both ids, and one desktop's chat is never read for the other.
- **The model hand-over** can be taken once, within 2 seconds, by the controls of exactly that chat. It has no way to write. `controls.pick` stays the only one.
- **The mark in the Model step** is for the agent and login it was looked for on. On another it goes.
- **A lowered access** counts as soon as the desktop's list shows it, also before the chat's session has read it.
- `controls.choices` gives Claude's list from the app itself, without a request. If a later slice makes it ask a desktop, that is one read on opening and none on typing.

## Wiring for #62

Made against `b3750f19`. It also passes `git apply --check` on `c0d0e9a5` and `1a3a1e71`.

```sh
git apply --check contract/actionPalette/wiring.patch && git apply contract/actionPalette/wiring.patch
```

```ts
const handoff: ModelHandoff = createModelHandoff();   // once, outside every screen
handoff.forget(id);                                   // in `fresh`: string | null
chatExtras(controls, { handoff, onReviewAgent });     // handoff?: ModelHandoff

type Sheet = … | { k: "actions" };                    // sidebar/nav.ts
actions?: () => ReactNode;                            // Slots: draws the button in the sidebar's cap and in a chat's header
cleared?: number;                                     // SidebarShell: another number ends the sidebar's search

<ActionPalette nav={nav}                              // SidebarNav
  data={data} latest={desktops.data}                  // SidebarData; () => SidebarData
  controls={controls} handoff={handoff}               // PhoneControls; ModelHandoff
  tab={TABS[0]?.key ?? null}                          // string | null
  onRecent={() => …}                                  // () => void: the Recent tab, and `cleared` goes up
  covered={() => …}                                   // () => boolean, asked at the press: an agent or profile page is really on screen
  placed={…} />                                       // (machine, id) => boolean: with #102 or #112, see below

<RunSheet seek={ModelAsk | null} … />                 // opens at Model
```

By hand:

- `check` in `mobile/package.json`: `tsc -p ../contract/actionPalette/tsconfig.json`.
- `contract/parity/parity.json`, DASH-09, once it was seen on the emulator: `"phone": "reduced: nine of thirteen actions and Claude's models; each leads to the screen that does it, and nothing opens it from a keyboard"`, with `proof` at `mobile/src/actionPalette/ActionPalette.tsx`, check `contract/actionPalette/actionPalette.check.ts :: a model only opens its own chat's Model step`.

### Beside other slices

After #112's patch two hunks of this one don't apply, both in `App.tsx`: the imports, and `start` with `fresh`. Put those lines in by hand; the other hunks fit.

| Slice | What meets |
| --- | --- |
| #112 links, `a6e5d08a` | Imports and `fresh` in `App.tsx`: keep both, `handoff.forget(id)` beside `links.forget(id)`. Its `useHold(nav.state.sheets.length > 0)` covers this sheet, so the palette needs no hold of its own: a link that comes meanwhile is refused with a line, and neither closes the sheet nor comes later. Add `!!links.get() \|\|` in front of `covered`. The Model step is a `Sheet` of `controls/parts.tsx`, which holds too |
| #102 device runs, `d6460089` | `placed={(m, id) => chatAt(m, id, seenRows.of).k === "ordinary"}`, with #112's `seenRows` or #104's raw rows. **Without `placed`** the palette judges by the chat's own row, after its session was opened. A chat made a moment ago isn't in the rows yet, so its entries wait for the next reading of the list |
| #109 suggestions, `a91b1a9c` | `App.tsx`: keep `suggest` and `handoff`. `/compact` placed from here is an ordinary draft to it |
| #103 notices, `1e3873eb` | The cap in `Sidebar.tsx`: keep `drawBell` and `actions`. With both buttons the word "Mystical" goes below 400 wide, not 360. `fresh` keeps its `forget` and `forgetAll` |
| #105 screen recovery, `3f5dd802` | A sheet's body is a function there: `body: () => slots.actions?.()` |
| `96043fbc`, `8d3fd8cf`, `0266958c`, `876281b0`, `d45557ae` | Lines next to each other in `App.tsx`. Keep both |

**Release builds.** No mock is added, so `check-production.mjs` needs no new word. Nothing in the other two folders imports `contract/`.

## Checks

It uses the app's own chat engine, controls and navigation steps, so it runs where #62 is, not on this branch alone.

```sh
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/actionPalette/tsconfig.json
node --import ../shared/themes/extless.mjs --test ../contract/actionPalette/actionPalette.check.ts
```

## On an Arda emulator, for #62

With the patch, a new `build mock` and `install mock`. "Writes" is "Writes that left this phone" in Settings.

1. Sidebar, "Actions and models": New chat, History, Settings, and the line about the desktop. No keyboard comes up. Back closes it.
2. Type `inspector`: its reason, and nothing to press. Type `reading`: no chat is found. Enter: the keyboard goes, and nothing else happens.
3. Studio, "Tidy the reading list", its Actions button: Compact, then the models. Writes stays as it was through steps 1 to 5.
4. Compact, tapped twice quickly: the chat, with `/compact` in the box once, unsent. Open Actions again: Compact says the box has words. They stay.
5. `sonnet`, then "Use Sonnet": the Model step opens with that row marked. Back, then close: no model changed. Open "How it runs" by hand: it starts at its first page, with no row marked.
6. The same, and tap the marked row: one write, and the chat shows that model.
7. Laptop has a chat with the same id, "Try the new checkout". Do step 5 there: only Laptop's sheet opens.
8. Send `approve`, wait for the card: Compact says to answer it first. The card still waits afterwards.
9. "Lose the reply to the next message", send one: Compact says to look at that first.
10. Attach a file: Compact says so, and the file stays.
11. A teammate's chat: every chat entry says it is read only.
12. "In 30 seconds, lower Studio to Run", open Actions in "Tidy the reading list" and wait: Compact and the models turn to a reason while you look. The same with "Studio doesn't answer", and with Studio taken off the list.
13. "The next change of agent or profile takes 20 seconds", change the profile, close it, open Actions: the models say to wait.
14. New chat from a chat: "In notes, on Studio", then the sheet with both picked. Words typed earlier are still there. Back leads to Actions.
15. The panel open: "Go to chat". History with words in the sidebar's search: Recent is on, and the search is empty.
16. Home and back, and Android's text size changed: the sheet is there with an empty field, and nothing was done.
17. Largest text, 320 wide and on its side: the title in a chat's header can still be read beside two buttons, and the last row can be reached with the keyboard open. One dark and one light theme.
18. TalkBack: the title first, a row as one thing with its reason, "disabled" on those that can't be pressed. A keyboard: Tab from the field to the rows, Enter on a row.
19. `npm run check:production`.

20. With #112: open Actions, and press a `mystical://session/…` link from outside: one line at the top, the palette stays. Close it, wait a second, press the link again: its page.

## The Model step's own taps, for #62

`mobile/src/controls/RunSheet.tsx` is #62's. Its rows behave the same when the sheet was opened by hand, without the palette, and nothing here changes that:

- `pick` uses what it saw when it was drawn. Called from an earlier drawing it writes `POST session/settings {session_id, model, pick}` after the access went, after another model or login, after the chat was left, and twice for two calls in one frame.
- The row on screen goes by the chat session's `access`. While the app stays in front, `desktops.level()` can say `run` and the row is still enabled until the session reads again. The desktop refuses that write.

A tap that counts only for the sheet as it stands, tried on a copy:

```ts
const seen = JSON.stringify([of, is.model, is.mode, is.effort, is.profile]), live = useRef<string | null>(null);   // after `locked`
useLayoutEffect(() => { live.current = open && !locked ? seen : null; });
useLayoutEffect(() => () => { live.current = null; }, []);
// in `pick`, for `if (locked || !chat) return;`
if (locked || !chat || live.current !== seen) return;
live.current = null;
```

## Limits

- **Nothing was drawn or pressed on a device.** Layout, focus, the sheet handing over to the Model step, and everything on iPhone are for the steps above.
- **No key opens it.** The app hears no Ctrl+K without native work. With a keyboard, Tab reaches the button.
- **What the phone hasn't read yet it can't see.** A model, agent or access changed at the desktop shows after the next reading. A press before that still only fills the box or opens the Model step. The desktop then decides on the write.
- A file that arrives in the same moment as the press on Compact can end up beside `/compact`. Both stay in the box, unsent.
- Models of other agents aren't known to the app. The palette says so, as "How it runs" does.
- At "Run" access a desktop doesn't tell which agent runs a chat, so Compact and the models stay off there.
- Leaving a chat for the sidebar is the same as Back: words chosen on a waiting card and not sent are lost, a draft isn't.
