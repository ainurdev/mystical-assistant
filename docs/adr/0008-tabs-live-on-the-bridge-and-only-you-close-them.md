# Tabs live on the bridge, and only you close them

The bridge keeps the **Main area**'s **Tabs**, one set for the whole **Install**. Every window shows the same strip and picks its own open tab. A tab goes only when you close it, or when its session is archived, marked done or abandoned, or deleted. Reloads, ⟳ go-live, bridge restarts, crashes, logouts, reboots and quitting the app all leave the strip as it was. Most of the dashboard's preferences live in each browser's localStorage, so tabs on the bridge are a deliberate exception: you should never have to rebuild your working set, which rules out any storage a window can lose. Decided 2026-12-04 in the tabs grill.

## Considered Options

- **Each window keeps its own tabs, and a deliberate quit forgets the unpinned ones** (not picked; it was the plan for most of the grill): the Linux, Mac and Windows apps would each have to tell the page they are quitting on purpose. None does today, and on a Mac and on Windows the × only hides the window. The Mac and Windows halves also can't be tested from the Linux machine the work is done on.
- **Unpinned tabs in the window's session storage** (not picked): no app changes, because session storage ends with the app's process, but a crash, a logout or a reboot would lose the tabs too.

## Consequences

- A page an agent drives (`navigator.webdriver`, the same check lib/reports.ts uses) reads the strip but never writes it, so a screenshot run can't open or close your tabs.
- Pinning means a tab leads the strip and survives bulk closes (Close all tabs, Close others, Close to the right). It no longer means surviving a quit.
- Nothing prunes the strip on a timer: when you finish with a session (archive it, or mark it done or abandoned), its tab goes with it.
- Two windows open at once can't hold different sets of tabs. Each window keeps its own open tab, Ctrl+Tab's last tab and Ctrl+Shift+T's closed tabs.
