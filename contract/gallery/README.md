# Pictures in a chat, and the full-screen gallery

The rules and the reading are [`shared/gallery/`](../../shared/gallery/index.ts), the screens are `mobile/src/gallery/`. This folder has made-up pictures and the checks. **No release build may import `contract/`.**

Matched to `89bc66d19f20123f6aa4c453c54c87c7da88aed9`. What its real handlers answer is on record and the checks hold the phone and the mock to it: [`answers.json`](answers.json) here, for pictures in the text, the figure event and Send images, and `contract/answers.json` for the rest. Invented bytes, no signature, no agent and no git.

```sh
node --test contract/gallery/gallery.check.ts     # Node 24, or 22 with type stripping
tsc -p contract/gallery/tsconfig.json
python3 -B contract/gallery/real_pictures.py <a checkout at 89bc66d1>   # the record again; --write to renew it
```

## Wiring

```tsx
const pictures = createPictures({ link: pins.link });   // shared/gallery; one for the app, outside render
// in fresh(id), with every pairing and unpairing:       pictures.forget(id);   // null: every desktop

// Round the whole chat, transcript and composer. `now` is the open chat's Snapshot.
<ChatGallery pictures={pictures} nodeId={nodeId} chatId={chatId} desktop={desktop}
  access={accessOf({ may: now.access, level: now.desktop?.rights.level })}
  latest={now.link === "online" ? now.chat?.updated : null}>
  …
</ChatGallery>
```

- `access` is `null` until the desktop has answered. Nothing is asked for before that. When it changes, everything kept of the chat goes and late answers are thrown away.
- `experimental` can be given to `accessOf` where the app knows that switch. Without it the app asks, and a desktop with it off answers 404.
- A gallery opened from inside another `Modal` needs a `ChatGallery` inside that `Modal` too: iPhone shows only one from the same screen.
- Needs `react-native-svg` and `react-native-safe-area-context`, which the sidebar already uses, and `NodeLink.bytes` (#64, `40edc388`).

### The transcript (needs a change in `shared/sessions`)

`Snapshot` has rows, and rows carry no pictures. Where `session.ts` folds a turn it has the same events, so:

```ts
const events = joinLive(own, now);
have = { of, rows: keepSame(have?.rows ?? [], foldTurn(t, events, { live: going })), pictures: picturesOf(t, events) };
// Snapshot: pictures: Picture[], all turns' in order. Add t.attachments?.length to `of`.
```

`Picture.at` is then a row's or a step's `key`:

| Where | Draw |
|---|---|
| Under a `prompt`, `added`, `text` or `note` row | `<PicturesAt at={row.key} all={now.pictures} />` |
| Under a step in an open Work row | `<PicturesAt at={step.key} all={now.pictures} />` |
| After a Work row, open or not | The ones with `kind === "shown"` of its steps, in a `<PictureStrip pictures={…} all={now.pictures} />`; leave them out under the step |
| A waiting question | `<PictureStrip pictures={questionPictures(card.questions, key, turn)} />` |

- `foldTurn` turns `figure` into "Not shown on the phone yet: figure", and folds two such notes into one. It needs a case of its own with a row for each, or a figure has nothing to stand under.
- It also makes no `prompt` row for a message of files only. Give it one when the turn has attachments.
- `RowView` is drawn again only when its row changes, so hand it that row's pictures as a prop.

### Pictures named in a text

`![…](shots/a.png)` is a path somebody wrote. At `admin` the desktop reads it in the chat's project and follows links on the way, so the bytes can be another project's or another chat's, and neither the path nor the answer shows it. What its gate promises: an image by its file name, really under the work folder, the uploads or the project, in one of the owner's chats, with Experimental on. Not that it is of this project.

- **Nothing reads one by itself**: not a row drawn, a scroll, the gallery opening, or Next. `load` answers `ask`, the tile says "Not fetched", and full screen says why above **Fetch this picture**. One press is one read of that picture. Out of memory, or after leaving the chat, it is asked for again.
- **#62 has nothing to add** as long as it draws them with `PicturesAt`, `PictureStrip` or `PictureButton`. Don't call `pictures.load(…, true)` outside a press, and don't hand an address in a text to `Image` or `NodeLink.bytes`: the Markdown renderer has to leave pictures out.
- Uploads load by themselves as before. There the desktop follows links first and then looks whose turn's folder the real file is in: at `run` and `work` a chat this phone made, at `admin` any chat of that desktop's own. Pictures the agent showed or read are copies, and it may have taken them from anywhere it can read.
- Copies on this phone (`withLocal`, `stagedPictures`) ask nobody.

### Pictures that wait to be sent (#69's tray)

```tsx
const files = tray.files.map((f) => ({ id: f.id, name: f.name, mime: f.mime,
  read: () => trays.of(nodeId, chatId).get().files.find((x) => x.id === f.id)?.base64 ?? null }));
const staged = stagedPictures(files);
<PictureButton all={staged} picture={p} size={48} thumb={file.thumb} />
```

Today a press anywhere on a chip removes the file. The chip has to become a plain box with two things to press in it: this one to look, and a cross to remove.

The button draws `thumb` only once the picture itself was read and found to be of a size a phone can unpack. #69's own chip draws `file.thumb` unchecked, so replace it rather than putting this beside it.

### A pasted picture, in both Send images modes

`const pastes = createPastes({ link: pins.link })`, one for the app; `pastes.forget(id)` beside `pictures.forget(id)`. The clipboard itself is native work (#62): it has to give a `LocalPicture` with plain base64.

```ts
async function onPaste(p: LocalPicture) {
  const at = { nodeId, chatId };                     // before the first await: this chat, whatever is open later
  const said = await pastes.mode(at.nodeId);
  if (said.mode === "inline") {
    const got = await pastes.inline(at, p);          // show stagedPictures([p]) meanwhile, and hold Send
    if (!got.ok) return tell(at, sayPaste(got.why, desktop));   // `again` and `attach` are buttons, never done by themselves
    return putIntoDraftOf(got.at, got.markdown);     // that chat's own draft, open or not
  }
  // Not known: a person picks, "Attach it" or "Leave it out". Close the question when the pairing ends.
  if (said.mode === null && !(await choose(at, sayMode(said.why, desktop), "Attach it", "Leave it out"))) return;
  const tray = trays.of(at.nodeId, at.chatId);
  if (tray.get().busy) return tell(at, "…");         // add() drops a file without a word while the tray is busy
  await trays.add(at.nodeId, at.chatId, [{ name: p.name, mime: p.mime, size: null, uri: `data:${p.mime};base64,${b64}`, read: async () => b64 }]);
}
```

- `b64` is `p.read()`, read once at the paste.
- **Both open the same gallery.** Attached: `stagedPictures` of the tray, as above. In the text: `withLocal(textPictures(draft, "draft", ""), (a) => pastes.find(at, a))`. Use the same `find` for the sent message, since below `admin` the desktop takes a picture and never gives it back. The copies are in memory: 24 MB, newest first.
- **`mode` makes one signed read**, `GET /node/api/chat-images`. Its whole answer is `{"mode", "shown"}`, two settings: no keys, sign-in links or command output. Don't take the mode from `GET state` or a System route.
- **The mode can be read at `admin` only** (`GET chat-images` is 403 at `run` and `work`), and the desktop takes an upload in either mode, so its success says nothing. A desktop change would be needed to know it: that one route, read only, in `_RUN`.
- **The upload needs a chat that exists**, one this phone may write to. For a new chat, make the chat first, or attach.
- **A late answer** names its chat in `got.at`. Compare it with the open one before touching the text box. `setDraft` replaces the whole text of the open chat, so the caret, and the draft of a chat that isn't open, are #62's.
- **After an unpairing** a waiting paste isn't sent and a late answer is `forgotten`.
- `sayPaste(why, desktop)` with `unsure`: the picture may be there already. Trying again is safe, because the same bytes go under the same name and the desktop answers with the same file.
- An address goes stale if its message moves to another project. The app shouldn't carry a draft across.

`SentFiles` keeps the chips for files that aren't pictures. Its own sheet for pictures can go.

### Mocks

`addGallery(world)` after `addProjects` and `addProfiles` in `src/dev/mock.tsx`. It gives Studio's reading list a turn with one of everything, and `.get(IDS.studio)!.another(IDS.shortChat)` adds a new screenshot. For `check-production.mjs`: `"MockGallery"`, `"Reading list, sorted"`.

## What a phone gets

| | Chats this phone made | Others, `run` or `work` | Others, `admin` |
|---|---|---|---|
| Sent, shown and tool pictures | yes | no | yes |
| Pictures written into the text | `admin` only, with Experimental on | no | with Experimental on |
| Copies of a third machine's chats | no | no | no |

- **Opens:** PNG, JPEG, GIF, WebP. **Named, but left to the desktop:** WebM, MP4 and MOV recordings, SVG, BMP, AVIF, HEIC, TIFF.
- **Full screen:** up to 10 MB, 24 million pixels, 8192 on a side, 1000 frames. The size of a GIF is that of its largest frame. **Small ones:** up to 1.5 MB and 4 million pixels, since the desktop has no small version to give; larger ones wait for a press.
- **Only the phone stops these.** At `admin` the desktop hands out any picture under its work folder to `chat-images/file`: by a whole path, by `../`, or by a project named instead of a chat. The phone refuses such addresses and never names a project. A link inside the project that leads to another project it can't see, and the desktop follows it: that is why such pictures wait for a press.
- **Never loaded:** an address on the internet, also in your own message, where the desktop does load it. A whole path in the text isn't asked for either, though the desktop's own window would show it.
- A picture added to a running turn, or sent with an answer, is never given back to a device: the desktop files it under no turn. It reads as no longer kept.
- **New:** what a tool brought back after the chat was first opened since the app started. In memory only. The desktop's count in the list of chats isn't here: its route needs `admin`, and what was seen would have to be kept there.
- **Left to the system (#62):** GIFs play on iPhone, and on Android where the build has `expo.gif.enabled`; other moving pictures stand still. While one plays the system unpacks frame after frame, and only the memory warning reaches the gallery. A picker or clipboard has a whole file in memory before any limit here is asked. iPhone may unpack a waiting `file:` picture whole before making it small, 96 MB for a moment at the limit; not measured.
- Kept in memory only, at most 24 MB of base64, and dropped on leaving the chat.
