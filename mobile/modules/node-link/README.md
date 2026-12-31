# NodeLink

The phone's connection to its paired desktops, as a local Expo module. It implements `NodeLink` and `NodePairing` from [`shared/node/link.ts`](../../../shared/node/link.ts), which has the rules and the error codes.

```ts
import { createMystical } from '../shared/node/index.ts';
import { nodeLink } from './modules/node-link/index.ts';

const app = createMystical(nodeLink);
await nodeLink.disconnect(); // when the app leaves the screen, or the phone changes networks
```

It speaks the node port's protocol as of `89bc66d1` (`bridge/node_trust.py`, `node_peer.py`, `node_client.py`).

## What native code keeps to itself

- **The pairing secret and the pinned certificate.** They are in one sealed file whose key never leaves Android Keystore, or in one Keychain item for this device only. JavaScript gets an id, a name and an address, without the private part of a Cloudflare one.
- **The certificate check.** The desktop's certificate is self-signed, so its SHA-256 is compared inside the TLS handshake, before a byte of the request goes out. Only the first connection of a pairing has nothing to compare with. It sends one random number, and stops unless the desktop proves that it knows the code for the certificate that connection got.
- **One address.** It dials the saved one and no other. `move` saves a new one only after the same desktop answered there and let this phone in.
- **One attempt.** Nothing is sent twice, a read included, and no redirect is followed.

## Cloudflare

The person gives the whole address the desktop shows, `https://<hostname>/node/cf#<route>`. The phone opens a WebSocket there, checked by the system's CAs and the hostname, and runs the same pinned connection inside it. Cloudflare sees the hostname, the route, the times and the sizes. It doesn't see the code, the secret, a path or a body.

- To `move` within a tunnel, the new hostname alone is enough. The phone keeps the route it has.
- After a failure it waits before it tries again, 1 s and doubling to 60 s, and requests in between reject with `not_sent`. After four answers that weren't the desktop's they reject with `address`, until someone pairs or moves again. Each try shows the route to whoever answers at that hostname.
- It never falls back to another network.

No trust is installed for the rest of the app, no cleartext is allowed and App Transport Security stays as it is.

## Pictures

`link.bytes({ nodeId, path, maxBytes })` is a GET whose answer isn't JSON, for `/node/api/attachment?path=…`. It is `request` in everything else: the saved address, the pin, the signature, the path rules and the desktop's own say in what this phone may read. A 200 comes as base64 with its content type, any other status as JSON. The desktop says the length first, so an answer longer than `maxBytes` becomes `{status: 413, body: null}` without being read, and that connection ends. Nothing is kept on the phone.

`link.upload({ nodeId, path, bytes })` is a POST whose body is a recording's sound, for `/node/api/dictation/transcribe?…`. It is `request` in everything else, and waits longer for a longer recording, because the desktop answers with the words.

The type is `eae93e66`'s. In an app built before this method, `link.bytes` is missing and the client says files can't be shown yet.

## Terminals

```ts
import { terminalStreams } from './modules/node-link/index.ts'; // null in an app built before it
const client = createTerminalsClient(nodeLink.link, nodeId, terminalStreams);
```

It is `TerminalStreams` of [`shared/terminals/stream.ts`](../../../shared/terminals/stream.ts), and only that: `/node/term/<id>?replay=1`, no other websocket. The upgrade is a signed GET over the saved address and the pin, direct or in the tunnel.

- **Each `open` has a number of its own**, and native knows a stream by nothing else.
- **`send` is true when native has the message**, whole and in turn. The protocol has no receipt, so nobody can say that the desktop got it. Keys sent shortly before an end, or before `close()`, may or may not have arrived. They are never sent again: say so, and let a person look. It is false before `live` for keys (a resize goes from `opened` on), after an end, after `close()`, and with 1 MB unsent; then nothing of it left.
- **`close()` drops what hasn't left**, says 1000 and lets go of that one stream. The shell goes on.
- **1 MB that JavaScript hasn't taken ends the stream** as `dropped`, and so do 10,000 messages.
- **A stream ends** with `disconnect`, `move`, `forget`, a new pairing, and when the app leaves the screen. None opens until it is back. At most four are open for a desktop.
- A ping goes every 20 s. No answer for 60 s is `dropped`.
- Nothing opens again by itself, and nothing of it is logged.

On Android the frames are read and written by `okhttp3.internal.ws`, public in 4.9.2 but not a promise: a new OkHttp may need a change in `Terminals.kt`, and then doesn't compile without it.

## Beyond the contract

| | |
|---|---|
| `disconnect(id?)` | Ends connections now. What was under way rejects with `no_reply` |
| `forgetAll()` | Erases every pairing and the phone's id. The way out when `list()` rejects with `storage`: Keystore or Keychain can't open what is saved |

A POST waits up to 130 s, a GET up to 45 s, connecting up to 15 s. A desktop gets at most six connections, and one that was quiet for 5 s isn't used again.

## What the app needs

- **Android:** `INTERNET`, which Expo's template has. OkHttp 4.9.2, the version React Native 0.88 brings, carries the Cloudflare WebSocket. From API 37 on, an app that *targets* it also needs the local network permission; SDK 58 targets 36.
- **iPhone:** `ios.infoPlist.NSLocalNetworkUsageDescription`, one sentence on why the app looks for a desktop on the local network. SwiftNIO and SwiftNIO SSL come as Swift packages through the podspec. React Native warns that this may need dynamic frameworks (`expo-build-properties`, `ios.useFrameworks: "dynamic"`). Not tried.

## Where things are

`src/adapter.ts` fits the native module to the contract. `android/.../core` and `ios/Core` are the same client twice: change both. They know nothing of Expo, so they run on any computer. The platform halves are `NodeLinkModule`, `KeystoreVault` and `KeychainVault`.

## Checks

```sh
checks/run.sh android --source <checkout with #60>   # JDK 17 and Gradle
checks/run.sh ios --source <checkout with #60>       # Swift, or Docker with the official image
node --test checks/*.check.ts                        # needs contract/ and shared/, terminals too
```

Offline and on loopback, with made-up desktops ([`checks/desktop.py`](checks/desktop.py)). With `--source`, also against that checkout's own node port, in a process and an empty state folder of its own. No check starts a shell: the terminals are pretend ones, also behind the real node port.

**Not shown by them:** Android Keystore, Android's own TLS (Conscrypt), the real Cloudflare (a stand-in ends the outer HTTPS, with a CA made for the check), and anything on iOS itself. The Swift core is compiled and run on Linux. `NodeLinkModule.swift` and `KeychainVault.swift` have only been parsed, never compiled.
