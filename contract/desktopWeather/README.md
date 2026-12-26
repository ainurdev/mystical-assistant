# The weather at a desktop's saved place, on the phone

`mobile/src/desktopWeather` (a section for a desktop's own sheet), `shared/desktopWeather` (reader, state, words), `contract/desktopWeather`
(what the desktop's own code answers, mock, checks). AUTO-12. Made on 96442bb6. Nothing outside these folders was changed, and no package was added.

The one request is `GET /node/api/weather`, on a tap and at no other time. No timer, no second try, no other desktop asked instead.

## What the desktop does (89bc66d1)

| | |
|---|---|
| Access | `weather` is in neither list of `bridge/node_peer.py` `ALLOW`, so full access only. So are `weather/search`, `weather/place` and `weather/unit`, which this app never asks for |
| Outside | `bridge/weather.py` sends the saved position to `api.open-meteo.com`, without a key, when its last answer is older than 10 minutes. The words above the button say so before the tap |
| Place and units | Saved on the desktop, for all who use it. Without a choice it's San Francisco, in °C. The phone says when it is that one |
| Failure, nothing older | `available: false`. It isn't tried again for 10 minutes |
| Failure, something older | **The old answer, as `available: true` and without a mark or a time.** So every reading says that its age isn't known, and "asked 5 min ago" is only about the question |
| The service leaves out the present | 0°, CLEAR, 0 wind, 0% humidity. All four together, or 0% humidity, are "Not known". One left out alone can't be told from a real 0 or a clear sky |

Settling the last two for good is the desktop's: send the time of the reading, and `null` for what is missing. That isn't needed for this section.

The position isn't in the answer. A place name that looks like one isn't shown. The time zone and the desktop's words on an error are dropped.

## State

One reading of one desktop, in memory only. Unreachable, an error or an unreadable answer: it stays, with its age. A refusal, another machine,
another desktop's sheet, unpaired or less than full access: it goes, and an answer still on its way is dropped. Closing the sheet or leaving the app drops only the latter.

## Wiring for #62

```tsx
// App.tsx, after `loads`
const weathers = createDesktopWeather(link, (id) => desktops.level(id) === "admin" && !access.barred(id) && !shutOut(checks.get()[id]?.link?.value));
checks.subscribe(() => { const id = weathers.get().nodeId; if (id !== null && shutOut(checks.get()[id]?.link?.value)) weathers.forget(id); });
// followAccess: in lost(id), and in level(id, now) when now !== "admin"; and in fresh(id), beside loads.forget(id)
weathers.forget(id);
// the `machine` slot: `load` becomes
<><MachineLoad … /><MachineWeather checks={checks} weathers={weathers} machine={m} level={level} /></>

// Panels.tsx
export function MachineWeather({ checks, weathers, machine: m, level }: { checks: AppChecks; weathers: DesktopWeathers; machine: Machine; level: Level | null }) {
  return useShutOut(checks, m.id) ? null : <DesktopWeather weathers={weathers} nodeId={m.id} desktop={m.name} level={level} removed={m.state === "removed"} />;
}
```

- `desktops.level(id)` is the last level heard. The desktop's own 403 still wins and takes the reading.
- `package.json` `check`: `tsc -p ../contract/desktopWeather/tsconfig.json`. `src/dev/mock.tsx`: `addWeather(world)`, and a choice of `SAMPLE`, `NONE`, `PARTIAL` for `.body`.
- `check-production.mjs` `MOCK`: add `"Mocktown, Made-up Region"`. Only checks and the dev mock import `contract/`.
- Parity, AUTO-12: `reduced`. It reads the weather; the place and units are chosen on the desktop.

## Checks

```sh
python3 -B contract/desktopWeather/real_answers.py     # weather.py of 89bc66d1 over an invented service: no network, an empty home
cd mobile && tsc -p ../contract/desktopWeather/tsconfig.json && node --import ../shared/themes/extless.mjs --test ../contract/desktopWeather/weather.check.ts
```

On the emulator, with the mock:

1. Open Studio's sheet: Settings, Studio, Connection. "Weather for Studio's place" is there, with the words on Open-Meteo above the button. No request left. Tap Check weather: one request, Mocktown, 11 °C.
2. Pick `NONE`, check again: "Studio has no weather now", and no 11 °C. `PARTIAL`: "Weather: Not known", and the high and low.
3. Slow the answer, tap, and open Laptop's sheet before it comes: nothing of Studio's there, and nothing asked of Laptop.
4. With a reading on screen, lower Studio to Work and refresh: the reading and the button go, and the reason stands there. Raise it: "Check weather", without the old reading.
5. 320 dp, text at 200%, a light and a dark theme, TalkBack: nothing is cut off, a new reading is read out once, Back closes the sheet.
