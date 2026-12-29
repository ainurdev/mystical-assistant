# A `mystical://` link on the phone

DESK-11. At `89bc66d1` the Mac and Windows apps open `mystical://` links; the phone app at #62 `b3750f19` claims no scheme and hears no link. This is the phone's side: a link is read, shown and decided on by a person. The app claims the scheme in `mobile/app.json`; nothing here does.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/chatLinks/` | What a link may say (`link.ts`), the one that waits (`inbox.ts`), what is open over the app (`holds.ts`), whether a desktop's list has the chat (`look.ts`, `rows.ts`), the words. No React, storage or log | yes |
| `mobile/src/chatLinks/` | `ChatLinkPage`, `useHold`, `useAppDrawn`, `linkHolds` | yes |
| `contract/chatLinks/` | Invented links, the check, what it reads in the app's source (`source.ts`), `wiring.patch` | **never** |

## What a link does

| Link | On the phone |
| --- | --- |
| `mystical://open`, `mystical://session`, `mystical://` | A page that says the app is open, over whatever was open |
| `mystical://session/<id>`, `mystical://open?s=<id>` | A page that asks which desktop, then whether to open the chat |
| Any other `mystical:` link | "This link doesn't work here", and what to do |
| Another scheme | Not answered: a development build has links of its own |

An id is 1 to 64 letters, digits, `_` or `-`. Escapes, two ids, an unknown word, a fragment, a port or more than 128 characters make a link unreadable, where a desktop (`DeepLink.swift`, `DeepLink.cs`) decodes, takes the first or ignores the rest.

**A link doesn't name the computer.** No desktop is suggested, also when only one is paired. After a pick, exactly that id is looked for in the list the app already has of exactly that desktop. No request is made for it: the app's own reading, every 10 seconds, is what changes the page.

- **It can be opened** if that desktop answered in the last minute, lists it once with a project, and #102's `chatAt` calls it "ordinary" from that desktop's own row. The page says that the list has it and when it was last used. A chat's title and project are not shown there: they are somebody's words, and a link must not make the app read them out.
- **Else** the page says one thing for all: "This phone can't open that chat on Studio from a link." A teammate's chat, a device run, a kind nobody knows, an archived one, one listed twice and one that isn't there read the same. A desktop that doesn't answer or removed this phone says so.
- **At the press** it looks once more in the newest list. Another project, name, kind or access opens nothing.

Nothing is started, sent, paired, answered or switched by a link. Its text is never kept, shown or logged; its id stays in memory until the page is closed, used, or the app leaves the screen.

## When links come, and what is let through

Read in React Native 0.88.2's source, not seen on a device:

| Case | What the system does | Here |
| --- | --- | --- |
| Cold start from a link | Android: `getInitialURL` gives the activity's stored intent. iPhone: the launch options | No page. One line: "A link that starts the app isn't opened by itself. If you just pressed one, press it again." |
| Reopened from recent apps after the system ended the app | Android hands over **the same intent again**. JavaScript can't tell it from a press | The same line. Nothing that was closed comes back |
| A new screen under running code (text size, activity destroyed and made again) | `getInitialURL` would give the old intent again | It is asked once for the process, never for a screen |
| The start link is ready after another came, was closed, or after the app was left | Possible: it waits for the activity | Ignored |
| It takes over 5 seconds | Work may have begun | The line, no page |
| Warm link | `url` event, on Android between "background" and "active" | The page |
| The same link again, also in its other form | Can be handed over twice | iPhone: nothing changes; none is taken for a second after closing. Android: the last of these three |
| Another link while a page is up | | iPhone: left out, and the page says so. Android: the next row |
| Any link while a page is up, on Android | The app is paused for it first, which counts as leaving | The page goes and the link asks anew, with no desktop picked. Seen on the emulator |
| A link comes before the app is first drawn, or while it can't be drawn | | The line "A link came while its page couldn't be shown, so it wasn't kept. Press the link again." No page, also not after "Try again" |
| The link's own page can't be drawn | | It is let go. The same line, and the app stays |
| The app goes to the background | | Page and line go. Press the link again |

**Something is open.** A sheet, a page, a chat's own sheet (options, queue, attach, a picture, a found message, a whole command) or a question holds links back. So does the stand-in of anything that couldn't be drawn, down to one entry of a chat or the card that waits: it has a Try again, and somebody is finding the way on. The link is refused, not kept: nothing closes, nothing is stacked, and no page comes later by itself. The line "A link came while something was open here, so it wasn't opened. Finish or close that, then press the link again." is read out at once and stands at the top, under a page of its own window until that closes. It is no `Modal`.

This is so on both systems, because of iPhone: `RCTModalHostViewComponentView` marks a modal as shown before UIKit agrees. One that UIKit refuses, since another is up or still slides away, would be there and never seen. So links are also refused for 0.7 seconds after the last hold ends, and the link's page gives way if something opens by itself.

Drafts, staged files, a message that may have been sent and waiting cards belong to their chat, not to its screen. They are there when you come back.

## How long the listener and the holds live

- **One listener for each run of the app's code.** `index.ts` calls `createApp` once, and that calls `links.listen` once; a second call does nothing. It isn't taken away: not when a screen goes, not on a fault, not in the background. It ends with the JavaScript it runs in, when the system ends the app or a development build reloads. So there is nothing to clean up, and nothing to add again after a recovery.
- **What is cleaned up is each hold,** by the component that has it. `useAppDrawn` is the one for the app itself: links are refused from the moment `holds.ts` is loaded, let in while the app's component is on screen, and refused again as soon as that is taken away. A drawing that fails never gets as far as letting them in.
- **After such a hold there is no 0.7 seconds of waiting,** since nothing slides away: a press right after a good start or a recovery counts.

## Wiring

`wiring.patch` is made against `b3750f19` and isn't applied in this branch. It needs #102's `shared/deviceRuns/` (`d6460089`), and nothing else of #102.

```sh
git apply --check contract/chatLinks/wiring.patch && git apply contract/chatLinks/wiring.patch
```

```ts
const seenRows = keepRows(ruleless(pins.link))         // { link, of(nodeId), forget(nodeId) }: whose chat each one is
const links = createLinkInbox({ holds: linkHolds, place: (id, chat) => chatAt(id, chat, seenRows.of).k === "ordinary" });
links.listen({ initial, startIsFresh: false, onLink, onLeave })     // in createApp, never in a component
links.forget(id)                                       // first in `fresh`; null for all
useAppDrawn()                                          // in App, once, before its first return. Without it every link is refused
useHold(nav.state.sheets.length > 0)                   // the same
<ChatLinkPage inbox={links} data={data} latest={desktops.data} onOpenChat={nav.openChat} />      // in `over`, always mounted
```

| Holds links back | At |
| --- | --- |
| In the patch | `controls/parts.tsx` Sheet, `profiles/parts.tsx` Page, `projects/parts.tsx` Page, `cardDetails/Command.tsx` Reader, the alerts of `sessions/ChatBody.tsx` and `shell/confirm.ts` |
| **By hand, with that slice** | `useHold(true)` in `files/parts.tsx` Page (#72), `fileReferences/NamePage.tsx` (#107), `deviceRuns/parts.tsx` Page (#102) |
| Anything later | `useHold(open)` beside each `<Modal`, `linkHolds.hold()` round each `Alert.alert`. L10 fails and names the file |

- `app.json` gets `"scheme": "mystical"`, which needs a new native build. Add no `https` link.
- By hand, in `mobile/package.json`, `check`: `tsc -p ../contract/chatLinks/tsconfig.json`. Every slice changes that line.
- **With #104** (`b84d3d01`, `wiring-with-siblings.patch`): use `sessions.rawRows` for `seenRows.of`, and leave `keepRows` out.
- **With #103** (`1e3873eb`) and #104 the patch's import and `fresh` parts of `App.tsx` don't fit by themselves. Keep every line; `fresh` then begins:

```ts
links.forget(id);
if (id === null) notices.forgetAll(); else notices.forget(id);
refs.forget(id);
for (const x of …) { controls.clear(x); edits.forget(x); readers.delete(x); reviews.delete(x); void pins.forget(x); }
```

- **With #113** (`4da121d7`): its `handoff.forget(id)` goes after `links.forget(id)`, and `!!links.get() ||` in front of its `covered`. Its sheet needs no hold of its own.
- **#103's bell is a sheet**, so it holds links back too.
- `contract/parity/parity.json`, DESK-11, once it is seen on the emulator: `"phone": "reduced: asks which desktop, and opens only an ordinary chat in the list the phone has"`, `"iphone": "missing: never built"`, `"needs": "native"`, and `proof` with `mobile/src/chatLinks/ChatLinkPage.tsx`.

### With #105, a screen that fails (`3f5dd802`)

There `createApp` returns `Root`, and `App` can be taken away and drawn anew. The listener stays where it is, in `createApp`: not in `Root` and not in `App`. But a hold goes with the component that has it, and what #105 draws instead is no `Modal`. `useAppDrawn` from the patch holds while the app isn't drawn; it stays in `App` and doesn't go to `Root`. By hand, in `App`, before its first return but the last:

```tsx
const linkUp = useSyncExternalStore(links.subscribe, links.get) !== null, linkNote = useSyncExternalStore(links.subscribe, links.note);
// after both useState; each later page with `open={x.on}` too. A failed page has no Modal to hold for it, and its stand-in covers the app all the same
useHold([agent, profiles].some((p) => p?.on && data.machines.some((m) => m.id === p.nodeId)));

<ScreenRecovery kind="page" shape="cover" at={["link", linkNote]} open={linkUp} look={lookOf({ theme })} onDown={(down) => { if (down) links.failed(); }}
  draw={() => <ChatLinkPage inbox={links} data={data} latest={desktops.data} onOpenChat={nav.openChat} />} />
```

`links.failed()` lets the link go, so its boundary has no "Try again" that would bring it back. `linkNote` in `at` draws the line about it.

In #105's patch the `over` hunk goes in by hand after this one: keep its two wrapped pages and this one.

**Release builds.** No mock is added to the app, so `check-production.mjs` needs no new word.

### A first press that works from a cold start needs native code

**With `useAppDrawn` wired, `startIsFresh: true` does nothing:** when the start link comes, nobody knows yet whether the first drawing will work, and a link from before a fault mustn't come after it. So a start link always costs a second press. The steps below are what the native side would need; the app would then also need a rule for that first drawing, which isn't here.

Not needed for safety. `startIsFresh: true` is right only where a start link can't be an old one. On Android that takes three things in `MainActivity.kt`, through a config plugin, since `android/` is made anew at each build. Not written into the app, built or tried:

```kotlin
override fun onCreate(savedInstanceState: Bundle?) {
  // The system made this activity again, or it was opened from recent apps: its link was used before.
  val again = savedInstanceState != null || (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
  if (again && intent.action == Intent.ACTION_VIEW) intent = Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN)
  setTheme(R.style.AppTheme)
  super.onCreate(null)
}
```

1. That, before `super.onCreate`.
2. A link that comes before React Native has started is dropped (`ReactHostImpl.onNewIntent`, "context is not ready"). In `onNewIntent`, `setIntent(intent)` in that case only, so that the first `getInitialURL` finds it.
3. A new activity under running JavaScript gets its link in `onCreate`, and nobody asks for it. It stays lost, and the second press works. Handing it to `onNewIntent` there is optional.

Then `startIsFresh: Platform.OS === "android"`. Keep it false for iPhone until a build shows that a start link isn't handed over twice there. To reproduce what it has to fix, run step 3 below: with the flag true and no native change, the closed question comes back.

## Checks

The check uses the app's own lists, chats and navigation, and L10 reads its source: it runs where #62 is with the patch, not on this branch alone.

L10 reads the structure by TypeScript, from `mobile/node_modules`: `createApp` may return the app or something that draws it, under any names. It wants one listener in `createApp` itself, one hold for the sheets in the app, the page always drawn, a hold beside every `Modal` and round every question, `useAppDrawn` once in the app, and with #105 the lines above. L11 has the shapes it accepts, L12 what it must refuse, L13 takes parts out of the app's own source. L14 runs #105's boundary on React Native's renderer, and is skipped without #105: a fault before the app was ever drawn, repeated tries, a fault later, and one of the link's page alone. The app in it is a small one with the same wiring. L15 has the rule by itself.

```sh
cd mobile && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.checks.json && node_modules/.bin/tsc -p ../contract/chatLinks/tsconfig.json
node --import ../shared/themes/extless.mjs --test ../contract/chatLinks/chatLinks.check.ts
```

## On an emulator, for #62

L05 to L07 play the orders above in Node; these steps are what can prove them. **Driven on Android's emulator, on the mock build:** a cold start, recent apps, a changed font size, a link over open sheets, over a page just closed and over a chat that couldn't be drawn, another link while the question is up, and access lowered meanwhile. Not each sheet of step 5, and not steps 7, 12 and 15 as a whole: TalkBack was never driven. For that, a new `build mock` and `install mock`, in `mobile/`:

```sh
link() { scripts/android.sh adb shell am start -W -a android.intent.action.VIEW -d "'$1'" com.ainurdev.mystical; }
```

| Name | Link |
| --- | --- |
| app | `mystical://open` |
| studioOnly | `mystical://session/ccccccccccccccccccccccccccccccc1` |
| twin | `mystical://session/ccccccccccccccccccccccccccccccc2` |
| twinOther | `mystical://open?s=ccccccccccccccccccccccccccccccc2` |
| teammate | `mystical://session/7ea00000000000000000000000000000` |
| archived | `mystical://session/ccccccccccccccccccccccccccccccc7` |
| command | `mystical://restart` |

1. **Cold:** `adb shell am force-stop com.ainurdev.mystical`, then `twin`. The sidebar with the line, no page. `twin` again: the question.
2. Pick Studio: "This phone's list of Studio has that chat", without a title. Back: the question. Laptop: the same words. Open, with a double tap: "Try the new checkout", once. Back leads to the sidebar.
3. **Recents:** cold `twin`, `twin` again, Don't open. Home, then `adb shell am kill com.ainurdev.mystical`, then open the app from recent apps. At most the line, never the question.
4. **New screen:** `twin`, close it, `adb shell settings put system font_scale 1.3`. Nothing comes back. Set it to 1.0 again. Then the same with "Don't keep activities" on, over Home and back.
5. **Open sheets**, `twin` with each of these open: New chat with words typed, Settings, Pair with a code half typed, and in a chat its options, queue, attach, a picture, a found message, a card's whole command, Change agent, and the question before a first message. Each stays as it was; the line is read out, and seen once the page is closed. Then `twin` again: the question.
6. Press `twin` within half a second of closing such a page: the line, not a page.
7. **What stays:** words typed and a file attached in "Split the basket rules", a waiting card (`approve`) in "Fix the wind arrow". Open `twin` at Studio, then go back to both. All of it is there, and "Writes that left this phone" has nothing new. With a message that says it may not have been sent (Send, then at once "Studio doesn't answer", and off again later): it still says so, and isn't sent again.
8. `twin`, pick Studio, `twinOther`: the question again, with no desktop picked. `teammate`: the same.
9. `teammate` at Studio, `archived` at Studio and `studioOnly` at Laptop read the same. `teammate` at Laptop opens "Glaze for the kiln door".
10. "In 30 seconds, lower Studio to Run", then `twin` and Studio: Open goes. "Studio doesn't answer": it says so, and changes by itself.
11. `command`: its page, without the link's text. `twin`, Home and back: the page is gone.
12. TalkBack: the title first, then rows and buttons, nothing under the page, and the line read out over a sheet. Tab, Enter and Back. 200% text, 320 wide and on its side: the line can be dismissed and the button under it reached. One dark and one light theme.
13. `scripts/android.sh adb logcat -d | grep -c ccccccccccccccccccccccccccccccc2` finds no line of the app's. Android itself may note a start.
14. `npm run check:production`.
15. With #105 and its switch for faults: break the shell, press `twin`, mend it, Try again: the line, no page. `twin` again: the question. Then the same with the shell broken from the start, by a cold start with the switch kept on: `twin` while it is down, Try again twice, mend it, Try again. Break Change agent, press `twin`: the line, and the failed page stays.

## Limits

- **A link that comes while the app isn't drawn is lost,** in a good start too, and leaves the line. So does one that Android delivers while it makes the screen anew.
- **Never seen:** a link on a real phone, and everything on iPhone.
- **A link from a cold start takes two presses.**
- **Android closes its own file or photo picker** when a link opens the app. Nothing was attached yet by then; files that were stay.
- **A second press within a second** of closing the page is taken for a copy.
- **Any app can claim `mystical://`.** Such a link holds an id and nothing secret, and an id opens nothing without a paired desktop.
