# Mystical Assistant

A bridge that runs coding agents on this machine and lets you drive them from the dashboard, a Telegram bot and a Telegram Mini App.

## Language

**Session**:
One ongoing conversation between you and an agent, tied to one project folder or worktree; a row in the sidebar.
_Avoid_: chat, thread, conversation

**Outside projects**:
The one sidebar group for every **Session** started outside Mystical (the Claude app, a terminal, VS Code) in a folder outside your projects root that you haven't added as a project, your home folder included. It only lists them; each still runs in its own folder.
_Avoid_: elsewhere, other folders, scratch group

**Turn**:
One prompt and everything the agent does in answer to it, until it stops.
_Avoid_: run, job

**Ask**:
A question or permission a session waits on before its turn can go on. It waits docked on the message box, or as a card in the stream where it can't dock (device runs, TEAM sessions).
_Avoid_: request, prompt

**In short bar**:
The folded line above a question **Ask**: the question in simple words, opening to what happened, the question and what each pick changes. The session that asks writes it.
_Avoid_: summary, context bar

**Flow**:
A kind of work and the fixed order of **Steps** a **Session** follows for it. The six in the prompt box's row (DESIGN, BUILD, REFACTOR, FIX, SHIP, ASK) are tapped by you, guessed by the box, or picked by Claude for a prompt sent with none. A session follows one flow at a time and can run several over its life, one after another; the one it is on until its last step is done is its active flow. Tapping another flow stops the active one where it was.
_Avoid_: path, kind, pipeline, workflow, plan

**Step**:
One part of a **Flow** (grill, design, build, review, retro…): done, running, waiting on you, or starting by itself. Some steps can be skipped; some run in sessions of their own.
_Avoid_: station, phase, stage

**Audit**:
The last **Step** of BUILD and REFACTOR: a read of the whole repo for bugs, risks and what to cut, ending in a saved report. When another **Session** audited the same repo in the last day, at a commit that already holds this one's work, the audit reads only what those reports say they left unread, and waits for one still running.
_Avoid_: scan, sweep, full review

**Council**:
The **Reviewers** that read the work a **Session** would push, score it and list what to fix; the session fixes it, round by round, until the score passes or the council stops and it **Needs you**. A **Flow**'s review **Step** is always a council: on the merged work after its **Parts** merge, else on the **Feature branch** since its **Base branch**.
_Avoid_: panel, jury, review loop

**Reviewer**:
One **Account** you switched on to sit on the **Council**: each round it reads the work fresh, on its own, scores it out of 10 and lists what it would fix.
_Avoid_: judge, seat, juror

**Account**:
One sign-in Mystical runs an agent under: a Claude login, another agent's login, or a pasted API key.
_Avoid_: slot, profile

**Auto-switch**:
The on-limit choice that moves a **Session** whose **Account** ran out onto the first Account down the **Auto-switch order** with room, without asking you. The other two choices are Ask (it offers you the move) and Wait (for the **Limit reset**).
_Avoid_: auto mode, auto, auto fallback

**Auto-switch order**:
The order **Auto-switch** tries the **Accounts** in, first choice first, set by dragging them in the dashboard. A further-down Account with more room still waits its turn.
_Avoid_: priority list, ranking, preference

**Out of Auto-switch**:
An **Account** whose own Auto-switch switch is off: **Auto-switch** never moves a **Session** onto it without asking you, though you can still pick it yourself. Unlike a disabled Account, which nothing runs on.
_Avoid_: manual only, reserved, excluded

**Profile**:
A named bundle of which agent and **Account** run a **Session**, and with what settings: model, mode, effort, **Output style**, tools. A session follows its profile except for what you set by hand in that session.
_Avoid_: preset, run bundle

**Output style**:
Claude Code's own setting for how a **Session** answers you, its voice, length and what it explains: Default, Proactive, Concise, Explanatory, Learning, or a custom one. It is not how the dashboard draws a reply.
_Avoid_: reply style, voice, persona, transcript style

**Insight**:
A short teaching note that the Explanatory and Learning **Output styles** add to a reply, drawn in the chat as a labelled box.
_Avoid_: tip, note, callout

**Feature branch**:
The branch a **Flow** builds on, in a worktree of its own, made in the git repo that holds the code: the chat's folder, or a repo nested inside it. It is named for what is being built, as `type/short-name`, by the agent that hands over to the build **Step**; when a task covers the work, the task's key leads the name. The session's title names it only when the agent gave no name.
_Avoid_: flow branch, session branch

**Base branch**:
The branch a **Feature branch** was created from, which its review reads the work against. It is not always the repo's default branch: a branch cut from `release/x` has `release/x` as its base.
_Avoid_: parent branch, default branch (when you mean this)

**Task**:
Something you want done in a project, kept on its work list (the WORK panel) until it is done: what and when. Only you start one, and starting it opens its own **Session** on the **Flow** you pick (build, fix or design), whose progress it then shows.
_Avoid_: work item, ticket, todo

**Part**:
One piece of a **Task** that its **Flow** split off to be built beside the others, in a **Session** and worktree of its own. Every part whose blockers are done builds at once, and one session merges them all at the end. A task's parts wait for your approval before any starts, unless its flow has **Auto-start** on or there is only one. A part of yours (its file says ready-for-human) gets no session or worktree: it waits in **Needs you** until you tap Go.
_Avoid_: ticket, ticket set, sub-task, issue

**Super session**:
The **Session** whose **Flow** split the work into **Parts**: for a **Task**, the task's session. Its row in the sidebar stands for all the parts; their sessions fold under it instead of having rows of their own.
_Avoid_: parent session, flow session

**Auto-start**:
A flow's setting that lets its new **Parts** start building without waiting for your approval.
_Avoid_: approve before build, auto-approve

**Mystical MCP**:
The one tool server every Mystical session gets, whichever agent runs it, through which it sees and acts on Mystical itself: its goals, verification, UX knowledge, other sessions and the machine.
_Avoid_: gateway, goals server, verify server, mystical-ux, bridge MCPs

**Helper**:
An agent a session starts to take one task inside that session; it reports back as a message and shows under that session, not as its own row in the sidebar. A session that another session starts is a normal **Session**, not a helper.
_Avoid_: subagent, child session, worker

**Butler**:
A **Session** that manages others instead of doing the work: you tell it what you want, it starts each piece as a **Butler task**, follows them, and brings you their questions and permission cards on its board. It doesn't edit code or watch anything, so it's always free for your next message. Any top-level session can become one.
_Avoid_: manager, master session, orchestrator, steward

**Butler task**:
One piece of work a **Butler** runs in a **Session** of its own, here or on another machine. It shows on the Butler's board with its plan's progress, its open cards and its branch and PR, and its session links back to the Butler.
_Avoid_: child, job, subtask

**Spin-off**:
A **Session** started by your tap on another session's card, to do one **Task** in that task's own project, which needn't be the project of the session it came from. It lists under its own project, not folded under the session it came from as a **Part** is, and the two sessions link to each other.
_Avoid_: parent session, child session, sub-session, offshoot

**Spin-off card**:
The card a session leaves in its chat after a turn that turned up work it isn't doing: one row per item, or per cause when several share one, each with its project, **Flow** and brief, to START as **Spin-offs** or PARK on their projects' work lists. It is an offer that stays in the chat, not an **Ask**, and never part of **Needs you**.
_Avoid_: fan-out card, triage card, offer

**Source**:
The **Session** whose **Spin-off card** started a **Spin-off**. A source can have many spin-offs, and keeps them after it is closed.
_Avoid_: parent, parent session, origin chat

**Follow turn**:
The **Turn** a **Source** gets when one or more of its **Spin-offs** stop, so it can check them and tell you how they stand. You can switch it off per **Spin-off card**.
_Avoid_: follow-up (that's a meeting promise), check-in, report turn

**To-do**:
Something only you can do, that no session can do for you: turn a setting on, add a file, give someone what their message asked for. A reply lists its to-dos in one box at its very top, and a reply with none has no box; a choice the session needs from you is an **Ask**, not a to-do.
_Avoid_: action item, task, highlight, important part

**Carry-on**:
A message Mystical sends a session on its own, marked as Mystical's, after the session switched a tool server on, so the session goes on with the new tools; waiting for you to nudge it is never a **To-do**.
_Avoid_: nudge, "go", auto-resume

**Needs you**:
Everything waiting on you right now, across sessions: an open Ask, a Rivendell job still on offer, a session asking you to log in, a **Task**'s **Parts** waiting for your approval, a **Part** of yours waiting for Go. It is worked out fresh each time, and a reply's to-dos are not part of it.
_Avoid_: notifications, alerts

**WAITING ON YOU panel**:
The Mac and Windows apps' small always-on-top list of everything that **Needs you**, shown over other apps while the dashboard isn't in front.
_Avoid_: overlay, floating panel

**Live board**:
The one pinned message in the Telegram chat that shows every session running right now and everything that **Needs you**, and keeps itself up to date. It appears by itself when a turn starts and none is there; `/status` brings a fresh one down to where you're reading.
_Avoid_: status card, status message, widget (Telegram's word for what it's built on)

**Standing by**:
What a machine does while another of your machines answers the same Telegram bot: it reads nothing from the bot and sends nothing to it, and takes the bot over when the other goes quiet. `/machine` or **Hand over** moves the bot between them.
_Avoid_: offline, passive, secondary

**Mini App address**:
The public web address your phone opens the Mini App at. It belongs to the machine that answers the bot, and the chat's **Open Panel** buttons point at it.
_Avoid_: panel URL, tunnel URL, preview hostname

**Capture**:
Someone else's text that you selected in another app and sent to Mystical; it arrives unsent in a fresh Communication session, to be answered and never obeyed.
_Avoid_: forward, clip, paste

**Follow-up**:
Something promised at a meeting, owed by you to a person or by them to you.
_Avoid_: action item, task, to-do

**Live row**:
The running box at the foot of a **Session**'s chat while a **Turn** runs. Its moving border is the chat's one light; nothing else in the chat moves to say the agent is working.
_Avoid_: live node, orbit, spinner

**Working indicator**:
Your pick of what the chat adds while a **Turn** runs: STATUS (one quiet line) or NYAN CAT. ORBIT was retired on 2026-11-28 because the **Live row** carries the light.
_Avoid_: orbit, equalizer, loader

## Dashboard header

**Clock**:
The time readout at the top of the dashboard, over the right panel (or at the end of the chat header while the right panel is folded). A click on it opens the Almanac.
_Avoid_: header time, wall clock, clock menu

**Almanac**:
The drop-down under the Clock: a month calendar with today's weather in full, every login's limit resets and the world clocks.
_Avoid_: clock overlay, clock popover, calendar panel

**World clock**:
The time in one other time zone, picked from the time-zone list; there are at most two. Each can also be pinned to the header beside the Clock.
_Avoid_: second time zone, extra clock, city clock

**Limit reset**:
The moment a login's usage window (the 5-hour one or the weekly one) rolls over and its allowance refills.
_Avoid_: refill, renewal

## Tabs

**Main area**:
The middle of the dashboard, between the sidebar and the right rail: the strip of **Tabs** along its top and the open tab below it.
_Avoid_: work area, chat area, centre, canvas

**Tab**:
One thing open in the **Main area**: a **Session** shown as its chat, an item (a file, a document, a commit, a design board, a view, a picture), or a **Split** of several. Opening a session from anywhere (the sidebar, a notification, ⌘K) opens its tab next to the one you're on, or brings forward the tab it already has: a session never has two places in the strip. A helper's chat opens inside its session's tab. The strip holds tabs from every workspace and is the same in every window of the **Install**, though each window shows its own open tab. A tab stays until you close it, through reloads, restarts and quitting the app, unless its session is archived, marked done or abandoned, or deleted: then it goes at once.
_Avoid_: chat tab, session tab, editor

**Split**:
A **Tab** that holds several **Panes** side by side or one above another, each its own size. You make one by dragging a tab off the strip, a file or a commit from the right sidebar, or a session or a helper from the sidebar onto the tab on screen. A session or item dropped in leaves the tab or split it was in. A **Helper** can only join a split in its own session's tab.
_Avoid_: split view, layout, group

**Pane**:
One thing inside a **Split**, under a one-line title bar you drag it by. A pane can be folded down to its title bar; the last open one can't.
_Avoid_: panel, split, window

**Tab strip**:
The row along the top of the **Main area** that holds its **Tabs**, in the order you drag them into. It comes in three looks you pick in Settings ▸ Appearance, each drawn for every theme: Joined (the open tab and the area below are one shape; the default), Cards and Bare.
_Avoid_: tab bar, tab row, header

**Pinned tab**:
A **Tab** you pinned from its menu. It sits at the start of the strip, before every unpinned tab, and stays open when you close tabs in bulk (Close all tabs, Close others, Close to the right); you close it only on its own. A tab you pin moves to the end of the pinned ones; dragging never pins or unpins.
_Avoid_: starred tab, saved tab, favourite

**Star**:
The ★ on a **Session**'s row in the sidebar, which keeps that row at the top of its list. It has nothing to do with **Tabs**.
_Avoid_: pin, favourite

## Settings

**Settings**:
The dashboard's preferences dialog: a rail of Settings pages down its left, and the open page beside it.
_Avoid_: settings modal, preferences, config dialog

**Settings page**:
One entry in the Settings rail, such as Appearance, Projects or System, and everything it shows when picked.
_Avoid_: tab, category

## Shortcuts

**Shortcut**:
A key, or keys pressed together, that does one thing in the dashboard while it is in front. One fixed set, the same for everyone.
_Avoid_: key binding, hotkey, keybind, chord

**Summon shortcut**:
The one shortcut that works from any app: it brings the dashboard to the front, or hides it when it is already there. A switch in the Mac or Windows app's settings.
_Avoid_: hotkey, global hotkey, global shortcut

**Shortcut sheet**:
The sheet that lists every shortcut, grouped by where it works.
_Avoid_: cheat sheet, key list, keyboard help

**Shortcut nudge**:
A short note naming a control's shortcut, shown when you click that control instead of pressing its key; it stops once you have used the key or seen it three times.
_Avoid_: hint, tip, toast

## Watcher

**Watcher**:
The part of Mystical that studies how you work across every project's sessions over time, and suggests what in Mystical, or in a project's own setup, should change so the work goes better. It only suggests; it never changes anything itself.
_Avoid_: audit, study, insights, retro, dreaming, monitor

**Lens**:
One question the Watcher keeps asking of your sessions: how the dashboard's UI serves you, how what you asked for went, or which tools, routes and flows a session took.
_Avoid_: category, dimension, check

**Watch**:
One nightly pass of the Watcher over everything since the last one.
_Avoid_: run, scan, job, audit

**Finding**:
One thing a watch or a retro suggests changing, with its evidence and how often it has shown up over time; every finding sits in one list. You pick it for a work list or set it aside; once it is built, later watches check that it stays gone and reopen it if it comes back.
_Avoid_: insight, issue, suggestion, recommendation, RED

**Click log**:
The dashboard's own record of the controls you press and where, kept on this machine. Usage sharing is the other source: masked clicks sent to PostHog.
_Avoid_: telemetry, analytics, tracking

## Reports

**Install**:
One bridge and every window that drives it: Mystical.app, a browser tab, a phone on the Mini App.
_Avoid_: installation, device, machine

**Team install**:
An install whose bridge has an enabled connection to the team's Rivendell. Only team installs send **Reports**.
_Avoid_: internal install, trusted install

**Report**:
One **Crash** or **Slow spot** that a team install sends to Sentry.
_Avoid_: issue, event, telemetry

**Crash**:
An error the bridge or the dashboard page did not handle, or a turn that ended CRASHED.
_Avoid_: issue, exception, failure

**Slow spot**:
A wait that ran past its limit: a start-up, a click or key, a frozen frame, a bridge call, or a turn's start. A bridge call counts the bridge's own time: its read of GitHub, Rivendell, the weather service or a login's meter is as slow as the network and is left out. A page an agent drives sends none.
_Avoid_: performance issue, lag, jank

**Laggy call**:
One stay of yours in an Osanwe room, rejoins within five minutes included, that fell back to the slow route, dropped twice or more, or ran its sound over two seconds late.
_Avoid_: bad call, degraded call, poor connection

**Call review**:
The message you get on Telegram after a **Laggy call** ends: when it went wrong, the route it took, the numbers, the likely cause and what to do. A good call gets none.
_Avoid_: call report, call alert, incident

## Design

**Design pack**:
The one set of design skills Mystical gives every session, whatever the repo or account: drafting **Directions** with their **Self-check**, the **Polish pass**, the **Screen audit**, and the outside skills they call on. Its commands start /mystical-design:.
_Avoid_: design plugin, design kit, design skills

**Direction**:
One drafted answer to a design ask, lettered and named (A · TOKEN), offered as its own option on the approval card.
_Avoid_: variant, option, concept, mockup

**Design board**:
The live set of pages a session puts up for a design, opened from PREVIEW DESIGN in the chat, where you point, draw and comment; each **Direction** is one page of it. The approval card still carries the pictures.
_Avoid_: canvas, preview, design view, sheet

**Off-system direction**:
A **Direction** that steps outside the repo's own design system because a design skill argues it would work better. Outside a **Bold run**, a card offers at most one, labelled OFF-SYSTEM, after the in-system ones.
_Avoid_: wild card, alternative, rebel direction

**Bold run**:
A design run whose three **Directions** all leave the repo's design system on purpose, each breaking a different convention (layout, type, colour or motion), and none of them in place. It runs when you light BOLD for the send, when your ask asks for it, or when Claude judges the screen a showpiece with nothing to fit; the card says which. The product's name, logo and real content stay, and the **Self-check** gates it as any other run.
_Avoid_: creative mode, wild mode, open brief

**Self-check**:
The drafting session's own review of its **Directions**, from their screenshots, before you see them: it fixes what it finds, and each direction says what was checked and fixed. Not the **Council**, which reviews work about to be pushed.
_Avoid_: critique, self-review, lint, QA

**Polish pass**:
The pass after a design is built that holds each built state against its approved **Direction** and fixes the drift in states, motion and accessibility; you see the approved mockup beside the build for each state.
_Avoid_: QA, cleanup, final pass

**Screen audit**:
A review of one existing screen, asked for outside any **Flow**: a ranked list of what is wrong with it, each problem marked on a screenshot, after which you pick what gets fixed. Its problems are not **Findings**, which come from watches and retros.
_Avoid_: design review, UI audit, critique

**Busy**:
How full a machine is right now, as one percentage: the fuller of its processor and its memory. What is left is its room. A full disk or a hot processor doesn't count towards it; each is shown on its own.
_Avoid_: load, usage, utilization

**Temperature**:
How hot a machine runs: the hottest of its sensors at or near the processor, as its own system reports them. A machine with no such sensor shows none, not a guess.
_Avoid_: heat, CPU temp
