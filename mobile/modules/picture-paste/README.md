# PicturePaste

A picture off the phone's clipboard, on a press, as a local Expo module. It fills `Parts.clipboard` (`src/parts.ts`), and what happens to the picture then is `src/shell/paste.ts`.

| | |
|---|---|
| `picture()` | The attach sheet's row. Reads the clipboard once |
| `Box` | Round the message's one `TextInput`. A Paste there that holds a picture calls `onPicture` with a source for that one paste, which can be read once |

## Rules

- **Only on a press.** No listener on the clipboard, no read when the app or a chat opens, and nothing is ever written to it. While iOS opens its edit menu it asks whether Paste applies, and `hasImages` answers that without reading content.
- **Words win in the message box.** With any text beside the picture it is an ordinary paste, and the field does it itself. The attach sheet takes the picture.
- **The clipboard of the press, or nothing.** `mark()` is taken in the press and again once the bytes are here: iPhone's `changeCount`, Android's time of copying. When something was copied in between, also while "Allow Paste?" is open, the picture is dropped and the person is asked to paste again. Neither reads content. On Android the clip itself is held in the press too, so a later copy can't take its place, also on Android 7, which doesn't say when something was copied.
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

**Can't be known:** what was copied between the finger and the press reaching JavaScript. On Android the clip holds an address and the app behind it answers, so it may give other bytes without copying anew. They are read once, and what was read is what is shown and sent. Android 7 can't notice a copy that reuses the same address.

**Seen on Android's emulator,** with an invented app that copies invented pictures: PNG, JPEG and WebP from the attach sheet, a PNG by Android's paste key in the message box, words winning over a picture beside them, a kind that isn't taken, one over 10 MB, a copy made while another is read, and a cancelled read.

**Not shown by any of it:** the Swift, which has never been compiled, a real phone, the menu's own Paste, a keyboard that hands over a picture, and the "Allow Paste?" question. The iPhone way rests on the text field saying no to a clipboard with only a picture. Should it say yes on some iOS, Paste there does nothing and the attach sheet's row still works.
