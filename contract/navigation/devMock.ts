/**
 * TESTS ONLY. The app on the development build's own mock (mobile/src/dev/mock.tsx), loaded whole as index.ts does, so
 * samples that can't stand together fail here and not first on an emulator. Only what a phone has is pretended on top of
 * app.ts: its storage, its pickers, its clipboard and its microphone. It ends on the open sidebar, at Recent.
 */
import type { TestContext } from "node:test";
import type { Parts } from "../../mobile/src/parts.ts";
import { createAppHarness, twinWorld } from "./app.ts";

export async function openDevMock(t: TestContext) {
  const x = createAppHarness(twinWorld()), kept = new Map<string, string>();      // that world stays unused: the mock makes its own
  t.after(() => x.end());
  Object.assign(x.reactNative, { LogBox: { ignoreAllLogs() {} } });
  Object.assign(x.modules, {
    "@react-native-async-storage/async-storage": { __esModule: true, default: { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] } },
    "../../modules/picture-paste/index.ts": { pictureClipboard: null }, "../data/picker": { picker: {} }, "../../modules/voice-mic/src/index.ts": { phoneMic: undefined },
  });
  const { mock } = x.use<{ mock: Parts }>("../../mobile/src/dev/mock.tsx");
  await x.show(x.React.createElement(x.use<{ createApp(p: Parts): unknown }>("../../mobile/src/shell/App.tsx").createApp(mock)));
  await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Fix the wind arrow/), "the lists");
  /** What a desktop itself answers, as the app would be told. */
  const ask = async <T>(nodeId: string, path: string) => (await mock.node.link.request({ nodeId, method: "GET", path: `/node/api/${path}` })).body as T;
  /** The same for what comes as bytes, such as a picture: its kind, or the status it was refused with. */
  const bytes = async (nodeId: string, path: string) => { const got = await mock.node.link.bytes!({ nodeId, path: `/node/api/${path}`, maxBytes: 1 << 24 }); return "base64" in got ? got.contentType : got.status; };
  return { ...x, ask, bytes };
}
