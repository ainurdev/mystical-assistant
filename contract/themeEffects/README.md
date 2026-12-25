# AURORA's effects on the phone

DASH-11. The phone had the desktop's themes without scanlines, sweep and glow. This adds the three, their switches and their rest.

| Folder | What | Ships |
| --- | --- | --- |
| `shared/themeEffects/` | Rules, numbers, the sweep's rest, and the check. No React | yes, without the check |
| `mobile/src/themeEffects/` | The layer, the titles' glow, the switches | yes |
| `contract/themeEffects/` | This page | never |

No package, no asset, no desktop change, no mock. Nothing here knows a desktop, a chat or an access level.

## What the desktop does (89bc66d1), and the phone

| | Desktop | Phone |
| --- | --- | --- |
| Which themes | AURORA's six colourings, all dark | Same |
| Picking AURORA from another family | All three on, whatever they were before | Same |
| Another AURORA colour | Keeps your switches | Same |
| Nothing stored | On (`?? true`) | **Off.** A phone that already wears AURORA keeps the look it has. Its switches are there |
| Scanlines | 4 px apart, black .22 at its peak, at half opacity | One flat line on whole pixels, at .1. The same ink would be .11, but there BLUEPRINT's dim text fell to 4.49:1 where a line crosses the band |
| Sweep | 180 px, accent at .045, 8 s, for ever | Same band and speed |
| Still, after 20 s | The band freezes where it is | It finishes its pass, at most 8 s more, and is gone |
| Window not in front | Freezes | Gone at once: background, a dialog, the notification shade |
| What wakes it | Pointer, key, wheel, focus | A touch, or coming back. Typing on the phone's keyboard doesn't |
| Reduced motion | The sweep keeps running | **No sweep**, and none before the phone has said which it is. Followed while open |
| Glow | `.glow`: 8 px, accent .35, on headings | The app's name, a chat's or panel's title, a sheet's title. Never the transcript |
| On top of | Everything | The shell and its sheets. Not a `Modal`, nor the shell's full pages |

Where the desktop's words and code differ: its text says "bloom on headings", but AURORA has a second glow, `--f-glow`, on the open row, the prompt sign and more, which the switch doesn't turn off. The phone has the switched one only.

Also left out: the boot and channel flicker, because they flash.

## No effects at all

- While pairing, on a desktop's connection sheet, on every page over the shell that `App.tsx` opens (agent, profiles, managing, copying, archived chats, Git levels, release notes), and when secure storage is broken (`plain`).
- On the pages of Settings, a desktop's and the themes' (`<Plain why="page" />`).
- While a card waits in the open chat, or a Butler's task's on its board (`<Plain why="card" />`), unless a sheet covers it, so the switches still show what they do.
- While a failed screen's fallback is up (`<Plain why="fault" />`, for #105: nothing draws it yet). The standard look is Amroth, which has none.

## Cost

Off, or on another theme: two contexts and one plain `View`, no listener, nothing drawn. On: the lines and the band are each drawn once, 8 units wide, and stretched. The band moves on the system's own animation driver. JavaScript runs once per pass, and per touch it reads the clock. New rows in a chat don't reach any of it.

## How the app uses it

| File | What |
| --- | --- |
| `shell/App.tsx` | The switches are kept under "effects", a key of its own beside "look"; `wear` picks a theme; `ThemeEffects` is round the shell; `<EffectsLayer />` is **first** in `over`, so pages lie above it |
| `settings/SettingsHub.tsx` | The switches, under the Theme row. Not in `ThemePage`: that is a `Modal`, where the layer can't be seen |
| `sidebar/Sidebar.tsx`, `frames.tsx`, `sheets.tsx` | `useGlow()` on one title each, from `../themeEffects/glow`: the index would be a circle |
| `sessions/ChatBody.tsx`, `butler/Card.tsx` | `Plain` beside the card |

- `theme` is what is **worn**. `family` is what is **picked**.
- A new sheet or page with codes, keys or rules belongs in `plain`, or draws a `Plain` of its own.
- `LookPrefs` stays `{ theme, follow }`. An older build ignores the new key.
- #105's fallback draws `<Plain why="fault" />` beside itself, and its standard look goes to `ThemeEffects` as `theme`.

## Checks

```sh
cd mobile && node --import ../shared/themes/extless.mjs --test ../shared/themeEffects/themeEffects.check.ts
```

`npm run check` takes it along by itself.

## On the emulator, for #62

Mock build. Nothing here was seen on a screen yet: the look, frame times and TalkBack are open until these are done.

1. **Upgrade.** Store `mystical.look` as `{"theme":"aqua","follow":true}` without `mystical.effects`, start: AURORA without effects. Store `mystical.effects` as `{"sweep":"yes"}` and as `oops`: the same, no crash.
2. **Pick.** Settings, a Flint theme, then an Aurora one: lines, sweep and glow at once, three switches on. Turn Scan sweep off, pick another Aurora colour: still off. Flint again: no effects and no switches. Restart: kept.
3. **Look.** A screenshot of a chat at densities 420 and 480: lines evenly apart, no slow waves, right to all four edges, also after turning the phone. The titles' glow isn't cut off at its top or bottom, also with the largest text.
4. **Taps.** With all three on: scroll a chat, type, open and close sheets, long press, Back. TalkBack and a hardware keyboard's Tab never stop on the layer.
5. **Rest.** Don't touch for 30 s: the band is gone. `adb shell dumpsys gfxinfo <package> reset`, wait 10 s, and read it: no steady frames. Touch: it comes back.
6. **Motion.** With the app open, `adb shell settings put global transition_animation_scale 0` (and the two other scales): the band goes and its row says why. Back to 1: it returns after a touch.
7. **Out of the way.** Pull down the shade, open a system dialog, go Home and return. Then pairing, a desktop's sheet, the agent page and a waiting permission card: plain. Open Settings over that card: effects are back.
8. **Recovery.** With #105, make a screen fail: its fallback is plain. Try the standard look: Amroth, none. Pick Aurora: they return.
9. **Busy.** Stream a long mock reply with all three on and off, and compare the frame times.
