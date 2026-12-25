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
| Local Network on iPhone | A desktop that just answered over it | Otherwise not known: no permission is read or asked |

"Now" is 30 s, and ends when the phone has no network. An older question's answer, one from before an unpairing, and a failure from the app closing its own connections are dropped. Addresses, names and error texts from answers are never kept.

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
- If the Android target goes past SDK 36, look again at "None to give" under Permissions: later versions may ask for local network access.

**Release:** only `appChecks.check.ts` imports `contract/`. The patch's switch is in `src/dev/mock.tsx`. Add `"Studio answers, but its chats don't"` to `MOCK` in `check-production.mjs`.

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
10. Text at 200 %, 320 dp wide, a light and a dark theme, TalkBack: the outcome is read once when it changes.

## Checks

`mobile/src/appChecks/appChecks.check.ts` runs with the app's `npm run check`.
