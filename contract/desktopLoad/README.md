# How busy a desktop is, on the phone

`mobile/src/desktopLoad` (a section for a desktop's own sheet), `shared/desktopLoad` (reader, state, words), `contract/desktopLoad`
(what the desktop's own code answers, mock, checks). CORE-15. Base: #68 at d256b929, which has no app: the screen needs #62's
`mobile/src/{pairing,sidebar}`. Nothing outside these folders was changed, and no package was added. Desktop behaviour is that of 89bc66d1.

The one request is `GET /node/api/sysinfo`, a read every level may make (`run`, `work`, `admin`). **It goes out on a tap, and at no
other time.** Opening the sheet sends nothing, there is no polling, and no other desktop is asked instead.

## What is shown

| The desktop sends | On the phone |
|---|---|
| `available: false`, zeros all over | "Studio can't measure its load", and how to mend it there. None of its numbers |
| `cpu` 1 to 100 | "42% in use". Above 85, the desktop's own mark for busy, also "high" |
| `cpu` 0 | "0% in use". From an older Mystical, which sends no `disk_pct`: **"0%, or not measured"** |
| `mem_pct` with a `mem_total` | "30% in use, of 31.2 GB". 0% here is a real one |
| `mem_total` 0, or a value that isn't a usable number | "Not known", for that line only |
| `disk_pct`, `disk_free`, `disk_total` | "95% in use, almost full, 23.4 of 460.4 GB free". `null` is "Not known". An older Mystical doesn't send them: no line |
| `temp` | "51 °C", from 80 also "high". `null` is "No sensor". An older Mystical doesn't send it: no line |
| `available` missing or not a boolean, or no usable number at all | "This app can't read it" |
| `host`, `procs`, `net_up`, `net_down`, `load`, `mem_used`, `state` | Nothing, and none is kept |

GB is 1024³ bytes, as `list_agents` on the desktop has it. The load average needs the number of cores to mean anything, and that isn't sent.
`mem_used` and `mem_pct` count differently on some systems, so only the second is shown.

## Why an older desktop's 0% isn't called idle

At 89bc66d1 `bridge/sysinfo.py` answers `cpu: 0` in three cases, and the answers are the same (`answers.json`: "the processor at 0", "the processor can't be measured"):

1. The desktop is idle.
2. Measuring failed. `_cpu_percent` returns 0.0 for any error.
3. There was nothing to compare with. It calls `psutil.cpu_percent(interval=None)`, and psutil 7.2.2 keeps what it compares with **for each
   thread** (`_last_cpu_times`, by thread id). The dashboard's server starts a thread for each request. A new thread gets 0.0, and one with a reused
   id gets the average since whichever request had that id before.

So another number is an average over an unknown stretch too, and the screen says so. Point 3 is read in the source of both and wasn't measured.

**The desktop's side of a fix is made since** (`bridge/sysinfo.py`): it compares with one kept sample for the whole process, and sends `null` for what wasn't
measured, which this app reads as "Not known". An older desktop still sends 0 for all three; it is told by the disk it doesn't send. The same numbers go to agents in `list_agents` (`bridge/node_helpers.py`).

## State

One reading of one desktop, in memory only. Its age is counted from the tap, and after 30 seconds it says that it may be different now.

| What happens | The last reading |
|---|---|
| Can't be reached, an error, an unreadable answer | Stays under the trouble, with its age |
| 401, 403, 404, another machine at the address | Gone |
| Another desktop's sheet opens; unpaired, forgotten or paired anew | Gone. An answer still on its way is dropped |
| The sheet closes, the app goes to the background | Stays. An answer still on its way is dropped |

## Wiring for #62

`wiring-62.patch.txt` is the whole of it, not applied. Made on b3750f19: `patch -p1 < contract/desktopLoad/wiring-62.patch.txt`.

```tsx
createDesktopLoads(link: NodeLink, clock?: () => number): DesktopLoads   // one for the app, on its wrapped `link`
loads.forget(id: string | null): void                                    // in fresh(): forgotten or paired anew
<DesktopLoad loads={loads} nodeId={m.id} desktop={m.name} removed={m.state === "removed"} />
```

- It stands in the `machine` slot: above the connection while the desktop is online, else below it, so the trouble comes first. It brings no scroller.
- `desktop` has to be the name from `tellApart()`, as #62's machines have.
- The patch also has a switch and a choice in `src/dev/mock.tsx`, the line in `package.json`'s `check`, and CORE-15 in #84's `parity.json`: `reduced`, and it needs the desktop.
- **#106, Check the app,** stays as it is and sends nothing for this. Its listener notes that Studio's chats part answered, and none of the numbers. Its own patch was made
  for ef42c6bf. On b3750f19 three hunks have to be placed by hand, because of `withholdReceived`. After that both patches fit together.
- **#77** (usage) and **#108** (computer use) share no file with this one. The patches of #108 and this one both add a line at the top of `fresh()`. Keep both.
- **Parity:** #84 has the dashboard at `works` for CORE-15. At 89bc66d1 the dashboard reads these numbers every 5 seconds and draws none of them: `App.tsx` uses the host name alone. That line is left for #84 to decide.

**Release:** only `load.check.ts` and `src/dev/mock.tsx` import `contract/`. The patch adds `"pretend-host"` and `"What Studio says of its load"` to `MOCK` in `check-production.mjs`.

## Checks

```sh
tsc -p contract/desktopLoad/tsconfig.json                 # in the app's "check" by the patch
tsc -p contract/desktopLoad/tsconfig.check.json --typeRoots mobile/node_modules/@types
node --test contract/desktopLoad/load.check.ts
python3 -B contract/desktopLoad/real_answers.py <checkout of 89bc66d1>    # compares; measures nothing
```

On the emulator, with the patch and the mock. Studio's sheet opens from the machine row, or from Settings, Paired desktops:

1. Open Studio's sheet: "Load on Studio", "Not checked yet". Tap Check load: 42% and 30% of 31.2 GB, "Read just now". "Writes that left this phone" is unchanged.
2. Wait 30 seconds: the age changes colour and says that it may be different now. Nothing is asked by itself.
3. Sample tools, "What Studio says of its load": try each, and Check load again. High says "high" in words. 0 says "0%, or not measured". No memory says "Not known" for that line alone. "That it can't measure" shows two steps and no number.
4. With a reading on screen, "Studio doesn't answer", then check again: "Can't reach Studio", and the reading stays below with its age.
5. "Studio refuses to tell its load", then check again: the reason, and no reading.
6. Read Studio, then open Laptop's sheet: "Not checked yet", under Laptop's name. Back at Studio: also "Not checked yet".
7. Close the sheet and open Studio's again: the reading is there with its age. Home and back: the same.
8. Take Studio's phone off its list: the section goes. Pair it again: "Not checked yet".
9. Lower Studio to Run: it still answers.
10. With #106: "Check the app" shows no load, and opening it sends nothing.
11. Text at 200 %, 320 dp wide, a light and a dark theme: nothing is cut off. Tab and Enter reach the button. Android Back closes the sheet.
12. TalkBack: a new reading is read out once, the age isn't read out as it counts.

Not tried: an emulator, a screen reader, an iPhone, a real desktop, and `check:production`.
