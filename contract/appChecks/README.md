# The app checks itself

`mobile/src/appChecks`: one page, "Check the app", for REL-12 and the part of DASH-15 a phone can see. This phone first (app version, network, saved pairings, permissions), then each paired desktop: what is wrong, what to do, and pairing, connection, start, version, supported features and access, each marked as true now, last known or not known.

It was written on `d256b929` (#68), where neither the app nor its screens are. It needs #62's `mobile/src/{pairing,profiles,sidebar}` and compiles against `12a2ea3b` and `ef42c6bf`. No package was added.

## Where it gets it

`createAppChecks().watch(link)` listens to the answers the app gets anyway. Opening the page sends nothing. **Check again** asks that one desktop `GET /node/info` and then `GET projects`, both reads the lists make every 10 s. There is no new route, no write, and nothing is stored or logged.

| Shown | From | Not claimed |
|---|---|---|
| Removed, network not allowed, clocks, signature | The desktop's own 401 | |
| Another machine, address to check, no pairing here | The native link's code | |
| Can't reach it | "Nothing was sent" | Why. Silence can be sleep, a network or changed access |
| Answers, but isn't ready | The node port's 502 when its dashboard doesn't answer it (`node_peer.py` `_forward`, `89bc66d1`) | Whether it is starting or failed: the port doesn't say |
| Version, extras | Proposed C1 fields | Every desktop of today reads "It doesn't say" |
| Older Mystical | No `network` in `/node/info` | Which version |
| Local network permission | A desktop that just answered over that network | Otherwise not known, on both systems: no permission is read or asked |

"Now" is 30 s, and ends when the phone has no network. An older question's answer, one from before an unpairing, and a failure from the app closing its own connections are dropped. Addresses, names and error texts from answers are never kept.

## Support summary (DESK-10)

The page's last part. **Look at the summary** shows the whole text, and **Share this text** under it opens the phone's share menu. `support.ts` writes the text: this app's version as three short numbers, phone, network, saved pairings, and per numbered desktop its status, kind of connection, chats part, access and connection setting. Values only pick between words written there; anything else reads "not known".

- Not in it: names, addresses, ids, times, extras, error texts, and a desktop's version, which is that desktop's own text.
- The text is made again at the press. If it reads differently, or the desktops aren't the same ones, the review closes and nothing is shared. Leaving the app, Back, Cancel and Close end it too.
- Opening or closing the share menu is never read as sent. It asks no desktop, and stores and logs nothing.

**In the app.** The page has all it uses. `Parts.share` is for the mock alone: it hands `<AppChecksPage>` a list in place of the phone's share menu, and its tools show what that got.

On the emulator, over the sample desktops ("The share stand-in fails" is for step 6):

1. Settings, Check the app, scroll to the end, Look at the summary. "Check before you share" and lines for Desktop 1 and 2, with no desktop's name.
2. Android Back: the page is there again and the stub got nothing.
3. Look again, wait a second, Share this text: the stub got exactly the lines shown, once. The page says it can't tell whether it was sent.
4. Look again and set Laptop to Run from the sample tools: within 10 s "The summary changed", and the stub got nothing more.
5. Look again, Home, return: "The summary was closed".
6. A stub that throws: "Your phone's share menu didn't work".
7. Text at 200 %, 320 dp wide, a light and a dark theme, TalkBack: each line is read by itself and both buttons are reached.

Driven in the combined app at `c826be8c`, over the mock: steps 1 to 6, and the review at the largest text on 320 dp and in dark. Not driven: TalkBack, and the phone's own share menu.

## Wiring for #62

`wiring-62.patch.txt` is the whole of it, not applied: `patch -p1 < contract/appChecks/wiring-62.patch.txt`. It was made on `12a2ea3b` and applies to `ef42c6bf`.

```ts
createAppChecks(now?: () => number): AppChecks
checks.watch(link: NodeLink): NodeLink          // quietLink(checks.watch(node.link)): innermost
checks.cut(): void                              // right before each node.disconnect()
checks.clear(id: string | null): void           // in fresh(): forgotten or paired anew
<AppChecksPage checks machines loading vault desktop={app.desktop} net={phoneNet(useNetworkState())}
  version={build.expo.version} open onClose onConnection={(id) => …} />   // in SidebarShell's `over`
```

- **The patch changes a guard.** `quiet.check.ts` pins the text `quietLink(node.link)`; it now pins `quietLink(checks.watch(node.link))`. `node.link` is still used once. Please look at that line yourself.
- The row that opens the page goes in the `desktops` slot, so it also works in #79's `SettingsHub`.
- `parity-84.patch.txt` has the two lines of `contract/parity/parity.json`, for a tree with #84 in it as in `ef42c6bf`.

## Android permissions, as found

| Build | Declares | Asks a person |
|---|---|---|
| Debug, from its merged manifest at #62 | `ACCESS_LOCAL_NETWORK` and `SYSTEM_ALERT_WINDOW` from React Native's debug AAR; `INTERNET`, `ACCESS_WIFI_STATE`, `ACCESS_NETWORK_STATE`, `DETECT_SCREEN_CAPTURE` | React Native and Expo ask for `ACCESS_LOCAL_NETWORK` on Android 17 and later, to reach Metro. Refused, a desktop on the local network can be out of reach too |
| Release, from the built app (`aapt2 dump permissions`) with everything of #64 to #115 in it | The last four, and Android's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | Nothing found: that code runs in debug builds only, and the app calls no permission request. The pickers it uses (`launchImageLibraryAsync`, `getDocumentAsync`) ask for none |

`app.json` blocks the camera, microphone, storage and pictures permissions the libraries bring. So the page says "not known" on Android as on iPhone, and names the setting only if the phone lists it. Look again when a dependency, the target SDK or `app.json` changes.

**Release:** only the `.check.ts` files import `contract/`. The patch's switch is in `src/dev/mock.tsx`. Add `"Studio answers, but its chats don't"` to `MOCK` in `check-production.mjs`.

## On the emulator

Settings, then **Check the app**:

1. Unfold Studio: "Works". The list of writes under the sample tools is unchanged.
2. Sample tools, "Studio answers, but its chats don't": within 10 s "Answers, but isn't ready", with two steps. Off again: Check again gives "Works".
3. "Studio doesn't answer": "Can't reach it", the facts say "Last known". Laptop stays "Works".
4. "Another machine answers for Laptop": "Needs a look". Open its connection closes the page and opens Laptop's sheet.
5. Take Studio's phone off its list: "Pair it again", and nothing of its version or access is left.
6. Lower Studio to Run while the page is open: the access line follows.
7. Airplane mode: "This phone is offline", Check again is off. Back on: it recovers.
8. Home for a minute, then return: no false "Can't reach it" remains.
9. Android Back closes the page and leaves Settings open. Tab and Enter reach every row and button.
10. On an Android 17 image, a debug build: refuse the local network question. The page says "Local network: not known", and a desktop that then doesn't answer has the step about that permission.
11. Text at 200 %, 320 dp wide, a light and a dark theme, TalkBack: the outcome is read once when it changes.

## Checks

`mobile/src/appChecks/{appChecks,support}.check.ts` and `support.check.ts` here, which draws the app in Node with a pretend `Share`, run with the app's `npm run check`.
