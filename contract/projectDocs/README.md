# A project's docs on the phone (PROJ-11)

The desktop's Project panel ▸ Docs: found Markdown and generated pages by shelf, a search, a reader, comments, and words for an agent that writes pages.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/projectDocs/` | Readers, the bounded Markdown, the client, and the book that keeps one chat's docs. No React, nothing stored | yes |
| `mobile/src/projectDocs/` | `ProjectDocs`, the panel, and `MarkdownText`. From the app it uses only `../sidebar` and the shared folders | yes |
| `contract/projectDocs/` | The real handlers' answers, the mock, the checks | **never** |

Read from the desktop at `89bc66d1`. No package is needed, and no desktop change.

## Wiring

```tsx
// once, beside the other clients. pins.link is the app's wrapped link: never node.link itself.
const docs = createDocs({ link: pins.link, desktop: (id) => app.desktop(id) });

// where a desktop is unpaired, paired anew or cleared (App.tsx `fresh`); null is every desktop
docs.forget(id);
// where the app learns this phone's level on a desktop some other way. Null: it isn't known now
docs.saw(nodeId, level);

<ProjectDocs book={docs} machine={at.machine} chatId={at.ref.id} chat={title}
  readable={mayReadThisChat} draft={draft} onDrafted={backToTheChat} onFile={openFile} drawView={drawView} />
```

### Mount it only when a person opens Docs

The desktop's listing isn't a harmless read. For a project somebody else made, the desktop as it is now may overwrite files of its owner or show files from outside the project. So reading is a person's choice, made anew for each visit:

1. The panel appears and asks for nothing. **See where … keeps them** finds the desktop, project, main folder and branch. No docs route is asked for that.
2. The place and the warning are shown, also for a chat in the main checkout. **I trust this project, read its docs** lists them. **Don't read them** sends nothing.

| Do | Because |
| --- | --- |
| Mount `ProjectDocs` when a person opens Docs, and unmount it when they go elsewhere | Closing the panel ends the visit. A panel kept mounted out of sight would keep its yes |
| Don't restore it at start, preload it, or open it for a link or notification | It would ask for nothing, but nobody chose it |
| Don't call `find`, `agree` or `refresh` from an effect, a timer or the app's own refresh | They are for presses. The book can't tell who called |
| Call `docs.suspend()` too if the app has its own "left the screen" | The panel does it on `background`. `inactive` on an iPhone (Control Centre) doesn't end a visit |

A visit ends by a no, closing, leaving the app, a changed place, chat or desktop, less or unknown access (`saw`), and unpairing (`forget`). From then on no request leaves, not even the rest of a look that had begun. A comment that was being typed is kept in the open panel for the same folder after leaving the app. The phone can't tell whether a project is trusted: it only asks.

It fills its parent, so give it a slot with a height: a `docs` tab, or a page inside the project tab. It scrolls itself; don't put it in a `ScrollView`. The reader and the reviews are its own full-screen `Modal`, and Android's Back goes one step back in it.

| Prop | From | Left out |
| --- | --- | --- |
| `machine` | The app's own row, `{ id, name, state }`. `"removed"` puts all away | required |
| `readable` | False once this phone may not read the chat | required |
| `draft` | `({ nodeId, chatId, text }) => "placed" \| "occupied" \| "failed"`, synchronous. Below | Asking for pages is explained and not offered |
| `onFile` | #72's `openFile`: `{ place: { nodeId, project, path, branch, main }, path }`, the same type | A link to a file shows its path only |
| `drawView` | `(event) => ReactNode \| null`, #80 below | A view's rows as text |

```ts
// #62 owns this. It looks and fills in ONE synchronous step: an await between them lets something else in.
// `composerIsFree` is #62's to write, from the state of #66 and #68 for exactly this desktop and chat. See below.
const draft: Draft = ({ nodeId, chatId, text }) => {
  if (s.nodeId !== nodeId || s.chatId !== chatId) return "failed";       // s: the ChatSession on screen
  if (!composerIsFree(s)) return "occupied";
  s.setDraft(text);
  return "placed";
};
// #80, inside its <ViewsHost>. Make it once, outside render.
const drawView: DrawView = (event) => <ChatView event={event} />;
```

`composerIsFree` is true only when all of this holds, read at that moment:

- the message box has no words, and no draft key is held for words of before
- no file is staged, being read or uploaded, or left in doubt
- no message is being sent, is waiting in doubt, or has a reply that was lost

Anything unknown counts as occupied. Filling an empty box must go through the composer's own way to start a draft, so the words get their own draft identity and never take over the key of an earlier message: that key is what keeps a message from being sent twice. Whether `setDraft` alone does that hasn't been looked at here. Check it in #66 before wiring this; until then leave `draft` out, and the panel explains the steps at the desktop.

With #70, `source.project` is the project the desktop names for the chat, the id its pins use. This panel asks for no pin and changes none.

### `MarkdownText`: strings the app already has

For the reports and plans that #89 shows as written, or any other text already in memory:

```tsx
import { MarkdownText } from "../projectDocs";
<MarkdownText text={part.text} />        // { text: string; most?: number; drawView?: DrawView }
```

It takes a string and nothing else: no client, address or path, so it can't ask for anything. Nothing in it can be pressed. A link is its words with the address beside them, a picture its description, HTML stays text, a diagram its source. It lays out at most 300 blocks at once (`most`) and says when there is more, so put it behind #89's own "Show more" and not around it. It needs the `LookProvider`, like every part. It isn't for the text a person copies or sends: use the string for that.

In #89's `Long`, for a part that isn't `mono`, it takes the place of the inner `Txt`. That edit is #62's; nothing here changes `eventRows`.

## What the desktop does

| Route under `/node/api/` | Does |
| --- | --- |
| `chat/docs` | The list: `found`, and `generated` or null |
| `chat/doc-read` | One document, cut at 409,600 characters without saying so |
| `chat/doc-comments` | All comments; with `put`, `edit` or `remove`, that change and then all comments |

- All three need `admin`, Experimental on (409 when off) and a chat this desktop owns (404).
- **The docs are always the main checkout's**, also for a chat in a worktree, and no answer says so. The phone works the folder out from `git/worktrees` and the chat's `cwd`, shows it, and refuses where that is unclear.
- A comment has no key against doubles: the same `put` twice makes two.
- A comment keeps the words of its passage (300 characters), not a place.
- The list has no document whose file name isn't ASCII, on the desktop either.

## What it keeps to

- Nothing is asked by itself: not on mount, by the clock, on coming back or for another chat. Before each visit's first listing the desktop, project, main folder and branch stand on screen, and a person says the project is trusted. The place is looked at before and after each read; when it moved, all read there is dropped and the visit is over.
- Only documents of the list are asked for, by what the list calls them.
- A document is inert: no markup, script, picture or address is loaded or run. A link inside the docs goes there; any other shows its address, to copy. No browser is opened.
- Everything is in memory. Access lost, another machine, or unpairing drops it and any reply still on its way. Silence keeps what is there, marked as the last read. Leaving the app puts everything read away.
- A comment is reviewed (desktop, file, passage, words), and all of it is read again at the one confirm. Anything different sends nothing. One request goes out. A lost reply is looked up, inside the visit only, and never sent again; until it is found or let go, the chat can make no other change.
- A passage must stand in the document once. If it doesn't, the phone says so and offers the whole document.
- Asking for pages sends nothing. The reviewed words, with agent, mode and target folder, go into the empty message box; the app's usual guarded Send does the rest.

## Limits

| Not on the phone | Instead |
| --- | --- |
| Drawing a diagram | Its source. The desktop draws it |
| Documents of a worktree | The desktop can't list them either |
| Sending a comment to a teammate or agent | At the desktop: Project panel ▸ Docs ▸ Comments |
| Changing a comment on a document that is gone | The words are shown. At the desktop |
| Editing a document | Files (#72) |
| Pages past 409,600 characters, or 5,000 blocks | Said on the page |

The screens were looked at in a page that stands in for React Native, never on an emulator: scrolling to a section, the keyboard, TalkBack and VoiceOver, and hardware Back are unproven until the steps below.

## Mock, for development builds only

```ts
const world = createMockWorld(withDocs(specs), o);       // two chats more on Studio: "Tidy the docs", and "Checkout page" in a worktree
addProjects(world);                                       // #70, where it is there. First
addDocs(world);                                           // after it: git/worktrees goes through to the one before
```

`createDocsDemo()` is both with the demo desktops. `MockDocs` can change a document or comment behind the phone's back (`writeThere`, `removeThere`, `touchThere`) and step into a request (`before`). Studio gets Experimental on.

For `mobile/scripts/check-production.mjs`, add to `MOCK`: `"MockDocs"`, `"Tidy the docs"`, `"Sample shop"`. Nothing in `shared/` or `mobile/src/projectDocs/` imports this folder.

## Checks

```sh
node --test contract/projectDocs/projectDocs.check.ts
tsc -p contract/projectDocs/tsconfig.json                 # shared and the mock
tsc --noEmit && tsc -p tsconfig.checks.json               # in mobile/: the screens, and the check file itself
python3 contract/projectDocs/real_answers.py [checkout]   # the recorded answers against a desktop's real handlers
```

Add `tsc -p ../contract/projectDocs/tsconfig.json` to `mobile`'s `check`. In `contract/parity/parity.json` (#84), PROJ-11's phone says `missing: no screen`; change it when the panel is wired.

## On an emulator, with the mock (#62)
1. Open Docs in "Tidy the docs": nothing is listed. **See where Studio keeps them** shows Studio, `/shop` and its folder with the warning. **Don't read them**, then again and **I trust this project**: the list. Wait a minute: nothing is asked again.
2. Search "refund", clear it, open README. Sections ▸ "Where things are" lands there.
3. The link "Getting set up" opens that document; "the till's code" shows its path and Show in Files; the example.com address is only shown.
4. Comment ▸ the second step ▸ write ▸ Review ▸ Save it: "Comment added", and one more comment under that step. With TalkBack, each part reads as "Comment on: …".
5. Android's Back from the review: writing, then the document, then the list, with the draft kept.
6. "Checkout page": the same two presses, with a word on the worktree. The docs are the main checkout's.
7. Wiki ▸ Update 1 out of date ▸ Put it in the message box: the words stand in that chat's box and nothing was sent. Again with something typed there: refused.
8. While a review is open, go to the home screen and back: the docs are put away and nothing was sent. After the two presses the same document still has the comment you typed.
9. Unpair Studio with a document open: the text is gone.
10. Text at 200%, 320 dp wide, a light theme, and iPhone with VoiceOver: the same way through.
