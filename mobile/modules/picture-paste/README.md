# PicturePaste

A picture off the phone's clipboard, on a press, as a local Expo module. It fills `Parts.clipboard` (`src/parts.ts`), and what happens to the picture then is `src/shell/paste.ts`.

| | |
|---|---|
| `picture()` | The attach sheet's row. Reads the clipboard once |
| `Box` | Round the message's one `TextInput`. A Paste there that holds a picture calls `onPicture` with a source for that one paste, which can be read once |

## Rules

- **Only on a press.** No listener on the clipboard, no read when the app or a chat opens, and nothing is ever written to it. While iOS opens its edit menu it asks whether Paste applies, and `hasImages` answers that without reading content.
- **Words win in the message box.** With any text beside the picture it is an ordinary paste, and the field does it itself. The attach sheet takes the picture.
- **10 MB**, checked on the size the other app states and again while reading, before the whole of it is in memory.
- **PNG, JPEG, GIF, WebP**, by their first bytes and not by what the clipboard says (`src/adapter.ts`). A HEIC that comes with none of these is refused in words.
- **No addresses.** Android: `content:` of another app only, so no file path, no web address and none of this app's own private files. iPhone: the system's item, never a URL on the clipboard.
- **One picture.** Of several, the first.
- On iPhone the system lends the picture as a temporary file and removes it by itself. On Android nothing is written.

## How the message box hears of it

Both ways are the platform's own, with no change to React Native and nothing swizzled.

- **Android:** `ViewCompat.setOnReceiveContentListener` on the `EditText` inside `Box`. It covers the menu, Ctrl+V and a keyboard that hands over a picture, and tells keyboards which kinds are taken. A drop is left as it was.
- **iPhone:** the responder chain. A text field that can't paste what is there leaves the command to the views round it, and `Box` is one.

## Checks

```sh
node --import ./shared/themes/extless.mjs --test mobile/modules/picture-paste/checks/adapter.check.ts
```

**Not shown by it:** the Kotlin and the Swift, which have never been compiled, and any real clipboard, menu, keyboard or "Allow Paste?" question. The iPhone way rests on the text field saying no to a clipboard with only a picture. Should it say yes on some iOS, Paste there does nothing and the attach sheet's row still works.
