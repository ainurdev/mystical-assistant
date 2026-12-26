# When a screen of the phone app can't be drawn

DASH-13. A fault while drawing used to take the whole app down: #62 had no error boundary, and #95's guard covers one text. Now the screen that failed is replaced by a way on, and what is beside it stays.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/screenRecovery/` | When a failed screen is drawn again, the words, and the clean error that stands in for the thrown one. No React | yes |
| `mobile/src/screenRecovery/` | The boundaries and what they show. From the app only `../sidebar/look` and `../chatLinks/holds`, both only in `guarded`, and `../themeEffects/stage`, which draws nothing and only takes the effects off | yes |
| `contract/screenRecovery/` | The check, the renderer harness, `wiring.patch` | **never** |

No package, no desktop change, nothing stored.

## Who catches what

| Fails | Replaced | Stays | Ways on |
| --- | --- | --- | --- |
| An entry of the transcript | That entry | The chat | Try again |
| The card that waits | The card, which says that it wasn't answered | Transcript, composer | Try again; the next card is drawn anew |
| Transcript, composer or its controls | The chat below its header | Header, sidebar, sheets | Try again, Back to the sidebar |
| A tab of the right panel | That tab | The tabs, the chat | Try again, Back to the chat |
| A sheet's body | The body | Its title and Close | Try again, Close or Back |
| The new chat's picks | The body, **and Start goes** | The words | Try again, Close |
| The new chat's field and Start | That part | The picks | Try again |
| The agent or profiles page | The page | All behind it | Try again, Close |
| The sidebar | The sidebar | An open chat | Try again, New chat, This phone |
| The shell, the theme, `App` itself | Everything | What is kept outside React | Try again, Go to the sidebar, Try the standard look |

The composer's controls have no boundary of their own on purpose. They show the mode and the picked files, and Send mustn't stand there without them.

## What it promises

- **Nothing is replayed.** A boundary only draws and undraws. Drafts and sends in doubt are in `shared/sessions`, picked files in `controls/tray`, the new chat's words in `KeptStart`: all outside React. It has no client, no storage and no session in reach.
- **No try by itself.** Only a press, another place (`at`) or opening a closed page again draws a failed screen anew. New data, a reconnect and a change of access don't. One press is one try, also when tapped twice. After a retry that failed, the way out comes first.
- **A place has its desktop in it.** The same chat id on two desktops is two places.
- **The error isn't shown, kept or changed, and a boundary doesn't pass it on.** React Native itself logs each caught error, **in a release too**. So an inner boundary meets whatever was thrown and throws a `ScreenFault` in its place, and React logs that one. React itself still hands the original over when a screen fails once and then draws: see "What reaches the log".
- **The fallback leans on nothing.** It draws with React Native's own parts and plain colours. They are checked, and Amroth stands in when any is unusable.
- **Android's Back** goes back as before. Over a whole page it closes the page, over the whole app it goes to the sidebar, and there it leaves the app.

## What it can't do

- It sees only what React sees: a render, an effect, a ref. **Not a press handler, a promise or native code.** An error in a press handler still ends a release build.
- A screen that fails *while it leaves* has no boundary of its own any more. The next one up takes it, which can be the whole app's. Try again brings the app back where it was.
- What lived only in the failed screen is gone, as after leaving it: a half-picked answer, an unsaved form, a "Not sent, belongs in a new chat" notice (its text is the draft again). The words on the fallback say so.
- Picked files and the new chat's words are in memory. They outlive every fault here, not the app being closed.
- The error's own text and the name of the component that threw are in no log, so a fault is harder to trace. Stop on caught exceptions in the debugger. The log names the boundary and what is above it.
- Only what a boundary catches is kept out of the log. The app's own `console` lines, and an error in a press handler, are logged by React Native as they are.

## What reaches the log

Read in `react-native` 0.88.2: `ReactFabric-prod.js`, `ErrorHandlers.js`, `ExceptionsManager.js`, `js-polyfills/console.js`, `JsErrorHandler.cpp`.

1. Something throws. React looks for the boundary above it and calls its `getDerivedStateFromError` with **the thrown value itself**, while it still renders.
2. When that screen is committed, `logCaughtError` hands **the same value** and the component stack to `onCaughtError`. A boundary that threw in step 1 is never committed, and nothing is logged for it.
3. `onCaughtError` goes to `ExceptionsManager`: the whole error to `console.error`, its message, stack and name to native. A string is made an error with that text.

`Sieve` throws in step 1, always. `Catch` above it takes the clean error, and does the same for a cleanup that fails while its screen is taken away.

| Run with invented words on those files, release | Before (`9ca19b3d`) | Now |
| --- | --- | --- |
| An ordinary error | Not logged, but the object was emptied | Not logged, object as it was |
| A frozen one, a locked message, a string, a proxy | **Logged** | Not logged |

By render, by effect, on leaving and in a failed screen's cleanup. Never on screen or in a label.

### What a handler is given: open for a screen that fails once

Two questions, two probes. **Neither excuses a case.**

| Question, over 7 kinds of error × 6 moments, release | Probe | Result |
| --- | --- | --- |
| Does the text come out, in the console, the native report or on screen? | `output.probe.mjs` | No: 0 of 42. Green |
| Is a handler ever given it, in the error, its `cause` or the info? | `handover.probe.mjs` | **Yes: 7 of 42. Red, exit 1** |

The 7 are "render once", with every kind of error: a screen fails, React draws again by itself, and that works. `onRecoverableError` then gets React's own error with the original as its `cause`, and passes it to `console.warn`. The formatter there leaves a hidden `cause` out, which is all that keeps the text from the log.

**No boundary can prevent it.** In `throwException` of `ReactFabric-prod.js` React first makes its error round the original and queues it, and only then looks for a boundary. The two "order" tests in `output.probe.mjs` show that: thrown, wrapped by React, boundary asked; and the same hand-over with no boundary at all. Nor can one take it back: `getDerivedStateFromError` isn't given React's error. What would be left is changing the original, a handler for the whole app, a changed React, or making the second try fail on purpose, which shows a fallback for a screen that would have been fine.

So after an upgrade of React Native run both probes and step 7 again.

## Wiring, for #62

`wiring.patch` holds every edit outside these folders and is **not applied here**. It fits `cf376d05`:

```sh
git apply contract/screenRecovery/wiring.patch
```

| File | Edit |
| --- | --- |
| `mobile/src/sidebar/shell.tsx` | Sidebar, chat, tab, sheet body and foot each in a `ScreenRecovery`. Slots are called inside it, so a slot that throws is caught too |
| `mobile/src/shell/App.tsx` | `createApp` returns `Root`: `AppRecovery` round `App`. The agent and profiles pages wrapped. `standard` for the standard look, which leaves the stored pick alone |
| `mobile/src/sessions/Transcript.tsx`, `ChatBody.tsx` | `guarded` round an entry and round the card |

```tsx
<ScreenRecovery kind="page" shape="cover" at={[nodeId, "team"]} open={team.on} look={lookOf({ theme })}
  back={{ label: "Close", onPress: close }} draw={() => <TeamSharesPage … />} />

guarded<P>(kind: "row" | "card", Part: ComponentType<P>, at: (p: P) => Place, desktop?: (p: P) => string): (p: P) => ReactNode

<AppRecovery draw={() => <App />} look={() => RecoveryLook} atHome={() => boolean} onHome={() => void}
  onPlainLook={() => void} onAppState={(now: "background" | "active") => void} />
```

- **Every page in `over` needs its own `ScreenRecovery`**, or its fault is the whole app's. `at` starts with the desktop.
- **`onAppState` does what `App` does on leaving and coming back**, since its listeners are gone while it isn't drawn. When `App`'s `run` gains a line for the background, such as the app checks' `checks.cut()`, add it here.
- `draw` is a function on purpose. Don't call the slot before it.

Beside other patches, where both sides stay:

| With | |
| --- | --- |
| #98 `1e3873eb`, computer status `fe462c30`, turn outcomes `34e51291`, file references `35c5ed96` | Goes on after theirs with `patch -p1`; line numbers move |
| #89 `8d948364` | One hunk by hand, the imports of `ChatBody.tsx` |
| Team shares `d45557ae`, app checks `47e4a7c5` | One hunk by hand, `over` in `App.tsx`: keep their page and wrap it as above |

Once it is in, DASH-13 in #84's `parity.json` can say so for the phone: that record is #62's.

## Checks

```sh
node --import ./shared/themes/extless.mjs --test contract/screenRecovery/screenRecovery.check.ts      # in mobile's `npm run check` by its glob
```

The two probes on React Native's own release handlers are not in `npm run check`. Run them from the root, each for its own exit:

```sh
node --import ./shared/themes/extless.mjs --test --test-force-exit contract/screenRecovery/output.probe.mjs      # 0
node --import ./shared/themes/extless.mjs --test --test-force-exit contract/screenRecovery/handover.probe.mjs    # 1 today, 7 of 42
```

All need `mobile/node_modules`. `fabric.ts` runs the module on the app's own `ReactFabric`, development and release, so the caught errors, their order and what is handed to React Native's log are React's. The native tree under it is plain objects: **no layout, gesture, animation, screen reader or log of a phone was seen.**

## A release

Nothing of `contract/` may be in it. The app's files import none of it; add `createFabric` and `ZQX-` to the words `check-production.mjs` must not find. It isn't in a development build either, so check it apart from `MOCK`.

## On an emulator, for #62

A fault needs a switch, in `src/dev/` only: a set of names, and a `throw new Error("probe words")` in a wrapper round `slots` and `RowView` while one is on. Nothing like it is in the app.

1. Write a draft in "Tidy the reading list", add a file, lose the reply to the next message, send. Break the chat. The sidebar and header work, and "Writes that left this phone" keeps its number through five retries.
2. Mend it: nothing moves by itself. **Try again**: the draft, the file and "may not have been sent" are there.
3. Send `approve` and break the card: it says it wasn't answered. Mend, Try again, Allow: one answer in the list of writes.
4. Break an entry: only that one is replaced, and scrolling back and forth doesn't jump.
5. Break the new chat's picks: no Start. Break Settings: Close, Back, and a second opening.
6. Break the theme's provider: the plain screen, under the status bar and above the navigation bar. Home, wait, come back, Try again. Then Back twice: first the sidebar, then out of the app.
7. The log of a release build: below, apart from the app.
8. TalkBack: the fallback's title is read when it comes. A keyboard: Tab shows a border, Enter presses.
9. 200% text, 320 wide, landscape; a dark, a light and a square theme (Aurora).
10. Unpair Studio with a failed chat open: it closes.

### Step 7: a release that holds only invented faults

In a throwaway copy of the tree, never on the branch and never the real app with a switch in it. Give it another application id (`….faultprobe`). It has no node link, storage or pairing, so it can reach nothing. In that copy:

```sh
cp contract/screenRecovery/releaseProbe.tsx mobile/ReleaseProbe.tsx
echo 'import "./ReleaseProbe";' > mobile/index.ts
```

Build it as a release on an emulator in flight mode. `adb logcat -c`, then press all nine buttons once, top to bottom. "render" and "effect" fail for good and show a fallback. **"once" fails one time and shows "Drawn after all", with no fallback**: only the log tells that it failed.

```sh
n() { printf '%s: ' "$1"; adb logcat -d -b all | grep -c "$1"; }
n ZQX-control-7731                # 1 or more: the log is seen at all
n "A screen failed to draw"       # 6 or more: the caught errors got there
n "React was able to recover"     # 3 or more: the recovered errors got there
n ZQX-recovered-arrived           # the same number: they came by console.warn
n ZQX-once-drawn                  # 3: and the screen was drawn
n ZQX-sentinel-7731               # 0: no text came out
n ZQX-recovered-holds-original    # 3 today: what the handler was given. The open point, not a pass
adb exec-out uiautomator dump /dev/tty | grep -c ZQX-sentinel-7731      # 0, after each press
```

A 0 in any of the first five means that the run proves nothing, whatever the sixth says. Report the sixth and the seventh apart. Keep the counts, not the log. `output.probe.mjs` presses the same nine buttons in Node, with 1, 6, 6, 6, 3, 0 and 3.

Run on Android's emulator at `ae546c91`, over all of Android's logs: 2, 12, 6, 6, 3, 0, and apart from those 3. No word was on the screen after any press.

## Pins

Base #68 `d256b929`; wired on #62 `cf376d05`; desktop `89bc66d1`; #84 `cdb17151`; read: #66 `c80bbf19`, #95 `0266958c`.
