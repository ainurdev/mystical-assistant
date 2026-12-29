# Pairing and connections

Pairs this phone with a desktop, and shows and changes how it reaches each one. The three screens fill slots of the sidebar shell (`mobile/src/sidebar`). They talk to the shared client's `Mystical` (`shared/node`) and to nothing else, so the native module and the mock run the same code.

## Wiring

Make one, above the screens, beside the data of the lists:

```tsx
const pairing = createPairing({
  app,                                        // createMystical(nodeLink), the one the lists use
  forgetAll: nodeLink.forgetAll,
  onPaired: (node) => { /* first erase all that is kept for node.id, then read the lists */ },
  onMoved: (id) => { /* read that desktop again */ },
  onForgotten: (id) => { /* erase what is kept for id, or of every desktop when null */ },
});

slots={{
  pairing: () => <PairDesktop pairing={pairing} shield={shield} onDone={nav.closeSheets} onOpen={(id) => nav.openSheet({ k: "machine", id })} />,
  machine: (m) => <DesktopConnection pairing={pairing} nodeId={m.id} name={m.name} shield={shield} onPair={() => nav.openSheet({ k: "pairing" })} />,
  // In the scrolling body of "This phone":
  settings: () => <PairedDesktops pairing={pairing} machines={data.machines} onOpen={…} onPair={…} />,
}}
```

- **`onPaired` also comes for a desktop that was paired before** (`again`), and after the sheet closed. Chats, caches and jobs kept for that id belong to the old pairing.
- **`shield`** hides the screen from screenshots and the app switcher while something private is typed: `() => { hide(); return show; }`, for instance over `expo-screen-capture`. Pass one stable function. Without it, fields turn to dots when the app leaves the front, which on Android comes too late for the app switcher's picture.
- No other package is needed.

## Rules it keeps

- **One tap, one attempt.** A lost last reply ends as "may or may not be paired" and stays so until someone looks at the desktop. Nothing is sent again without a tap.
- **What was typed** lives in one object in memory. It is wiped after a pairing, when its sheet closes and when a code has ended. Nothing logs it, stores it or puts it in a message, and `message` from an error is never shown. A Cloudflare address is drawn as dots until "Show". The app doesn't touch the clipboard; it asks the person to clear a pasted Cloudflare address.
- **One saved address.** Another is saved by native code, after the same desktop answered there. If that fails, the saved one is read back and shown.
- **This phone's address and the desktop's allowed networks are two things.** The second, the level, and taking this phone off the desktop's list are done at the desktop. The screens say where and offer no button.
- **Only the answer `unpaired` reads as removed.** Silence, a 404 from the tunnel and a refused network erase nothing.

## Not here

- **QR codes.** The desktop makes none yet, so there is nothing to scan.
- **Undo to an earlier address.** The earlier one isn't kept; enter it again.
- **Changing the desktop's side from a phone at `admin`.** The desktop has a call for it, the shared client doesn't.

## Checks

`pairing.check.ts` runs under Node over the mock in `contract/`, with the app's `npm run check`. It needs `shared/node` and `contract/` from the desktop client's branch, and the screens need `mobile/src/sidebar`; none of them is on the branch this folder was written on.

The names of the desktop's buttons in `words.ts` are those at `89bc66d1`.
