# Data views and kept views on the phone

`mobile/src/views` (screens), `shared/views` (reader, words, sums, drawing, share, client, book),
`contract/views` (the desktop's recorded answers, mock, checks). Nothing outside these three
folders was changed, and no shared node or contract file is needed beyond what #68 has.

## What it uses

| What | Route under `/node/api/` | Level |
|---|---|---|
| Views in a chat | none: they are the `data` events of the chat's own page or run | `work` for the history, `run` for the phone's own runs |
| Kept in the project | `GET saved-views?session=` | admin, Experimental on |
| Drawn by the chat | `POST chat/views` (a read) | admin, Experimental on |
| Keep | `POST chat/view-save` | admin, Experimental on |
| Remove | `POST saved-views/delete` | admin, Experimental on |
| How a code change opens | `GET view-prefs` | admin |

A desktop without a route says so on screen. `saved-views/send` (Telegram) and `POST view-prefs`
(a setting for every surface) are not called.

`answers.json` and `samples.gen.ts` hold what the real builder and handlers made at 89bc66d1. Record them again with
`python3 contract/views/real_answers.py <checkout> --write`. It runs in a temporary home, without network or processes.
`shared/views/gen/` is the dashboard's own `dataview.ts`, `codediff.ts` and `worddiff.ts` with `!` added for strict
indexing. `node shared/views/generate.mjs <folder with typescript>` fails when they are stale; `--write` renews them.

## Wiring it into the app

One book for the app, beside `createDesktops`, forgotten where a pairing ends:

```tsx
import { createViewsBook, ChatView, ViewsDetail, ViewsHost } from "../views";

const views = createViewsBook(node.link);
if (id === null) views.forgetAll(); else views.forget(id);   // where desktops.clear(id) is called
views.saw(id, level);                                        // whenever the app learns this phone's level
```

**The render slot in a chat.** `shared/sessions/fold.ts` makes a `data` event the note "Not shown on the
phone yet: data". It needs a row of its own that keeps the event object as it came:

```tsx
// fold.ts:        { k: "view", key, event }
// rows.tsx:       case "view": return <ChatView event={row.event} />;
// Transcript.tsx: round the FlatList, once
<ViewsHost machine={machine} chatId={chatId} project={projectName} readable={canReadThisChat} book={views}>…</ViewsHost>
```

- A running turn draws a view where it came. In a finished turn `placeViews(answer, events)` gives those that stand
  above the answer and the answer's parts in order, as the desktop does; draw a text part with `Markdown`. A `ref` such as
  `v1` is only unique in its turn. `stripViews` takes the markers out of an answer whose views aren't at hand.
- Keep the event's object the same between folds: `ChatView` is a memo on it.
- Give it the whole event. A cut one is read as malformed.
- `ViewsHost` holds the one full screen, so a row that scrolls out of the list doesn't close it. It closes at once when
  `readable` turns false, `machine.state` is `removed`, or the desktop, project or chat changes. The app has to set these when a
  pairing ends or another machine answers: a view in a chat is the chat's own content, which the host can't judge.
- Without `book` everything can be read and shared, and nothing kept.

**The screen for kept views**, wherever the shell wants it (the desktop has it in its PROJECT pane):

```tsx
<ViewsDetail book={views} machine={machine} chatId={ref.id} project={projectName} onOpenChat={(chatId) => nav.openChat(…)} />
```

`onOpenChat` gets a chat of the same desktop. Android back inside a view goes one step back; outside it stays the shell's.

`send` and `openLink` are optional and stand for `Share.share` and `Linking.openURL`. A check passes its own.
No new package: it uses `react-native-svg` and `react-native-safe-area-context`, which the app has.

## What is promised

- **Inert.** All text of a view is text. No markup is run, no picture or address is loaded. A link is only opened from a page that shows its whole address.
- **Reading.** Everything is checked again on the phone. A field of the wrong kind is left out, long lists stop at the desktop's own limits and say so, an unknown kind is named and not drawn.
- **Writing.** Before each write: who answers, the level, both lists, and that the view is exactly the one reviewed. A write is sent once. After a lost reply the lists are read, never the write repeated; if they don't show it, a person has to ask again.
- **Sharing.** The review shows the exact text. Only rows on screen go. Never in it: title, caption, source, date, totals, chat, desktop, project and ids. It closes, sharing nothing, when the rows, view, project, chat, desktop or access change and when the app leaves the front.
- **Cells are the author's words**, and are kept but for three guards, each counted in the review: a cell can't start a formula or run into the next one, a web address loses its sign-in and what follows `?` or `#`, and known kinds of folder paths keep only their last part. That last one goes by shape. Any absolute path of two parts or more counts, so an address such as `/api/orders/5` is cut too. After a user folder at the very end of a path (`C:\Users\Kim Jones`) up to three more words can go along. It can't see names or secrets written as plain words: the review says that first, above the whole text.
- **Forgetting.** Lists are in memory only and go on loss of rights, unpairing or another machine. Silence keeps them, marked as the last read.

## Limits

- Full access and Experimental are the desktop's rule for kept views, not a choice here.
- The desktop has no key for a kept view: two devices keeping one at the same moment make two files.
- The desktop doesn't recognise some kept views as kept. It compares JSON text, and a whole number written `5.0` comes back from any JavaScript client as `5`. This client compares values, so it does.
- Not here: Excel, PNG and PDF files (they need file sharing packages), sending to Telegram, changing how diffs open everywhere, syntax colours in code (the Mini App has none either).
- Code of more than 3,000 lines, old and new together, isn't compared on the phone; both versions are shown.
- A text of more than 200,000 characters isn't shared: search first.

## Development mock

In `src/dev/mock.tsx` only: `createMockWorld(withViews(demoDesktops()), …)` and then `addViews(world)`; it works with the other
parts' `add…` in any order. `addViews` returns each desktop's `files` and `writes`. Add `"addViews"` and `"MockViews"` to `MOCK` in
`scripts/check-production.mjs`, so a release holding the mock fails.

## Checks

```sh
tsc -p contract/views/tsconfig.json
node --test contract/views/views.check.ts
python3 contract/views/real_answers.py <checkout of 89bc66d1>   # compares, writes nothing
```

On the emulator, with the mock:

1. Studio, "Close the month": every view shows in its place, the text between them has no `[[view:…]]` except the one in code.
2. Open "Costs by project". Sort by Cost twice, search "shop": two rows, their own total. Scroll sideways: head and totals go along.
3. Tap a row, then its link: the whole address shows. Android back three times: row, sheet, chat.
4. "Odd views": "Every order" opens at once with 5,000 rows, scrolls and sorts without a stall. `<b>` and `<img…>` are text. Watch the memory.
5. "How an order goes through": drag, pinch, tap a step. The picture stays sharp and the app doesn't run out of memory at the largest zoom.
6. Start time: touch the chart, then use the arrows. In TalkBack swipe up and down on the chart: each point is read with its unit.
7. "Share rows": the review comes and no system sheet. Cancel, then Android back in a second try. Then share: the system sheet holds the reviewed text. Press Home during a review: it is closed on return.
8. Keep "Costs by project": the page names Shop and Studio. Double-tap the button: `writes` grows by one. Open Keep again: already kept.
9. "Lose the reply to" the next request and keep another: it says kept, one write. Lose the request: it says it isn't sure, and only "Keep again anyway" sends one more.
10. Views screen: search, kinds, open, Remove. The page names view, project, desktop and day.
11. With a kept view open, take Studio to Work, then away and back: view and lists go. The same for removing the phone and for another machine.
12. "Studio doesn't answer": the lists stay, marked as the last read.
13. Largest text and display size, light and dark, 320 wide: lists come first, nothing is out of reach. Persian names read right to left.
14. iPhone: the share sheet opens over the full screen; compact numbers on the axes read well.
