# A project's design system, on the phone (VIS-06)

What a desktop found of a project's design system (written rules, tokens, colours, components, copies and
links), and taking a link off that list. Read from the desktop's source at 89bc66d1. `answers.json` holds
what its real handlers said over an invented repository (`real_answers.py`); the mock and the checks are
held to it.

Not this: design boards and feedback (#88, VIS-01), a project's name and icon (#116, PROJ-04), themes of the
app, and Claude Design's prompts, which only the desktop's own window writes.

## Routes

| Route | Lowest access | For |
|---|---|---|
| `POST chat/design-system` | admin | the look: a read, though it is a POST. On a press only; the desktop looks through the project's files for it |
| `GET sessions/<id>?tail=1` | work | after each look: the chat's project, folder and machine. Nothing else of the page is used |
| `GET /node/info` | paired | who this phone is there. Asked before the write |
| `POST chat/design-system-unlink` | admin | `{session_id, id}`: the one write |

All `chat/…` routes answer 409 while Experimental is off there. A guest's phone is always at `run`, so it has none
of this. This slice asks for no access and opens none.

## What the desktop does, and the app says

- **It follows the chat to its repository's main checkout** (`chat_images.root_of`), also from a worktree, and
  the answer doesn't say so. The page does. Agents get the same one (`gateway_tools._design_root`), so a
  worktree's own `DESIGN.md` is not what `design_context` hands them. Recorded: "look from a worktree".
- **Agents get it only when they call `design_context`:** the first of `DESIGN.md`, `design.md` and
  `docs/DESIGN.md` (6,000 characters), parts of each link, the names of imported copies, and variables from
  tracked CSS. Nothing is added to a prompt. What they get counts towards that turn's usage.
- **A link's id is made of the checkout and the source** (`sha256(root + source)`), so an unlink can't reach
  another checkout or another link. Recorded: another repository's chat gets 404 for it.
- **An unlink** changes no project file and no chat, and counts for every chat of that repository on that
  desktop. For an address the desktop also deletes its saved copy, so that one isn't done from a phone.

## What is done on the desktop, and why

| | Why not here |
|---|---|
| Create or replace `DESIGN.md` | The request names a chat, not the checkout it writes into, and neither it nor the answer says which. It also has no version, so a replace can overwrite newer rules |
| Link, import, preview | They take any path below the projects folder or any public address |
| Unlink a web address | It also deletes the saved copy, which the request can't name: see below |
| Unlink a source this phone can't show whole | Nobody can agree to what isn't shown |
| Draft from code | It sends a prompt |
| Claude Design | It is a prompt for a Claude chat, which can write files on both sides |

To bring "create" to a phone, the desktop would need to answer the look with the checkout and the hash of
its `DESIGN.md`, and take both back as expected values.

## Before a write

A review can be confirmed once. Then: who this phone is there and at what level, the look again, the chat's place
again, and the link compared field by field (name, source, kind, time). Any difference sends nothing. After no answer, a
5xx or an unreadable one it isn't known whether it was done: nothing goes out again and the page asks the
person to look. After a yes the list is read back. One write at a time for each desktop.

## What the request can reach (`boundary` in `answers.json`, real handlers)

| Between the last look and its arrival | A folder's link | An address |
|---|---|---|
| Same source linked again | Same id. The row may have a newer name and time; it goes. No file, other link or other checkout does | Same id, **and the copy that is deleted is the newer one** |
| Linked again while it is being taken off | One of the two orders | **The link is listed and its copy is gone**: the desktop deletes the copy after its lock (`design_system.unlink`) |
| Access lowered, Experimental off | 403, 409: nothing changes | the same |
| Chat moved to another repository | 404: nothing changes in either | the same |
| Worktree gone | The project's main checkout is used. The id still has to be that checkout's | the same |

So `mayUnlink` lets only a folder's link through, shown whole, and the client refuses the rest itself.

**The timing left:** the request carries no expected name or time, so a folder linked again just before it arrives
is taken off too. The review says so. A folder written two ways (`kit`, `kit/`) is two links, and the other one stays.
Closing the gap, and addresses, needs the desktop to take the reviewed `at` and answer 409 when it differs, and to
delete the copy under its lock.

**Not seen from here:** the same path holding another repository since, or a symlink at the source that points
elsewhere now. The link is to the path as written, and that is what goes. Two bridges writing one state folder.

## Text from elsewhere

Every name, path and address is data: one line, cut to size, without control, invisible or direction characters, drawn as
text that can't be pressed. An address loses its sign-in, query and fragment and says so. A colour is `#` and
digits or it isn't drawn. At most 80 systems, 40 links, 60 CSS files, 300 components and 24 colours; systems and links that were
left out are counted. Nothing is stored on the phone, and files aren't opened from here.

## Bold (#68), confirmed

`answers.json` has the same Design send four ways. **Without the design pack the desktop drops Bold without a
word:** the step's command is `/design-first`, the same as unlit. With it: `/mystical-design:design-first
Bold run: you lit BOLD.` #68 reads `GET flow` first and refuses Bold as "conflict" when `pack` is false, with nothing sent.
The pack is a set of skills for the Design flow. It has nothing to do with a project's design system.

## Wiring for #62

- `shell.patch`: against b3750f19.
- `shell-after-116.patch`: against b3750f19 with `contract/projectAppearance/shell.patch` (523e1d72) in it.

Use one of them (`patch -p1 < …` or `git apply …`). Neither is applied here.

```ts
const systems = new Map<string, DesignSystemsClient>();     // one a desktop: createDesignSystemsClient(link, id), over the app's own `link`
systems.delete(id);                                         // where a desktop is forgotten or paired anew
<DesignSystem client={systemsOn(m.id)} machine={m} project={p} level={level} chat={at.ref.id} folder={folder} />
```

- `ProjectDetail` gets `design?: ReactNode`, above Worktrees. `ProjectTab` fills it, so a teammate's chat never gets there.
- No new package, permission, native code or stored key.
- **Release:** `MockDesignSystems` and `Market kit` join the words `check-production.mjs` looks for. Only
  `src/dev/mock.tsx` imports `mock.ts`; nothing in `shared/designSystems` or `mobile/src/designSystems` imports `contract/`.
- **Parity (#84):** both patches set VIS-06's `phone` to "reduced: shows what the desktop found and takes a folder's link off
  its list; …", `needs` "desktop", `proof` level "check". Raise it to "emulator" only with a smoke step.
- **#88's recording and #84's reader.** On b3750f19 with 0295f7fe alone the map check exits 1, without this slice or #116, and also with
  4c8a9d93 and dc004492 on top. The smallest rows that do it: `{"write": "a.html", "html": "x"}` ("entry 0 names no path": a step of the
  recorder, not an answer), and an answer without `method`, which is read as GET ("asks GET chat/design-boards, which the desktop doesn't
  have"; the same row with `"method": "POST"` passes). For #88 and #84 to settle.

## Checks

```sh
node --test contract/designSystems/systems.check.ts
tsc -p contract/designSystems/tsconfig.json
python3 -B contract/designSystems/real_answers.py <tree of 89bc66d1> <empty folder>     # compares, writes nothing here
```

The screen has only been type-checked. On the Arda emulator, with the mock:

1. Studio, "Split the basket rules", Project tab: "Look at the design system". It says "main checkout", lists five things and two links, and `INVENTED` is nowhere.
2. The web link has no Unlink, and says why. Unlink Market kit: the review names the desktop, source, project and folder. Android Back returns to the list, a second Back closes the page. The traffic has no unlink yet.
3. Unlink and double-tap yes: one `chat/design-system-unlink`, and the row is gone. The Laptop project of the same name keeps its own.
4. "Link Market kit again at Studio", then "Lose the reply to the next unlink", then unlink: it says it isn't known, sends nothing more, and "Look at it now" shows the row gone.
5. "Studio has Experimental on" off, then Look again: it says so and shows no old list. Studio to Work: the button is replaced by the reason, also with the page open.
6. Open a review, then "Studio doesn't answer": within 10 seconds the yes is off, and the page says it may be out of date.
7. "Fix the wind arrow": the hostile names stand as plain text and nothing opens on a tap. "Tidy the reading list": "doesn't have a design system yet".
8. 75 components: 60 are drawn, the filter finds "Till74", and it says only the first ones are searched.
9. Largest text and display size at 320 wide, one light and one dark theme, TalkBack: each swatch reads name and value, and each Unlink reads its link and source.
