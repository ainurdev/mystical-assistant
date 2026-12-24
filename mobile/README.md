# Mystical for Android and iPhone

One React Native app (Expo, TypeScript) for both systems. It shows and drives the chats on your paired desktops; no agent and no provider login ever runs on the phone. The Telegram bot and Mini App stay as they are.

**State:** the shell only. A production build truthfully says "No desktop paired", because pairing isn't in it yet. Built and driven on an Android emulator. The iPhone configuration has only been bundled, never built or run.

## Versions

Expo SDK 58.1.5, React Native 0.88.2, React 19.3.0, TypeScript 6.0.3, pinned exactly in `package.json` and the lock file. They are what Expo's own SDK 58 template names. Add a native package with `npx expo install <name>`, which picks the version for this SDK, then remove the `~` it writes. Android: JDK 17, compile SDK 37, target SDK 36, build-tools 37.0.0, NDK 27.1.12297006.

`android/` and `ios/` are generated from `app.json` on every build and ignored by git. Change `app.json` or a config plugin, never the generated files.

## Run it on the emulator

```sh
cd mobile
npm ci
npm run android:sdk          # lists missing SDK packages; installs nothing
npm run android:emulator     # its own headless Android 16 device, made on first use
npm run android:build        # debug, about 5 minutes the first time; `-- release` for a release
EXPO_PUBLIC_MYSTICAL_FIXTURE=1 npm run metro     # leave running; without the flag you get the production app
npm run android:install      # in another shell; `-- release` needs no Metro
npm run android:smoke -- ../.mystical/screenshots/smoke      # taps through the sample chats
npm run android:stop
```

`scripts/android.sh adb …` is adb for this emulator alone. The device, its APKs and logs live in `../.mystical/android`; the script never touches your other virtual devices, a real phone or the usual adb server. It builds for x86_64; `MYSTICAL_ABI=arm64-v8a` builds for a phone. A release here is signed with the template's public debug key, so it is for testing only.

## Where things plug in

`src/modules.ts` is the only integration point. The shell owns navigation, safe areas and the theme, and knows nothing about desktops:

```ts
export const modules: AppModules = { Home, Chat, Provider };
```

| Slot | Gets | Is |
|---|---|---|
| `Home` | `openChat({nodeId, chatId})` | The first screen, D · Sidebar. Stays mounted under a chat |
| `Chat` | `chat`, `back()` | One chat, sliding over home |
| `Provider` | `children` | Clients, caches and stores, around both |

A screen draws its own top bar and pads itself with `useSafeAreaInsets`. Data types come from `shared/`, not from here. More screens (pairing, settings, the right panel) are new routes in `src/shell/App.tsx`.

- **`../shared/`** is read as source, once it exists: import it with a relative path, with or without `.ts`.
- **`modules/<name>/`** with an `expo-module.config.json` is linked by Expo on the next build, with nothing to register.
- **`src/theme/theme.ts`** holds two copied palettes until the generated desktop themes replace them.

## Sample data

Only `index.ts` may load `src/dev/`, and only when the build is a development build **and** the flag is set. A release drops the code, not just the switch. `npm run check:production` bundles both systems with the flag set on purpose and fails if any sample data is inside. Mock desktops must go through the same gate, and their names belong on that script's list.

## Checks

```sh
npm run check                # types
npm run check:production     # no sample data in a release, Android and iOS bundles
```

Neither runs in the pre-push hook yet.
