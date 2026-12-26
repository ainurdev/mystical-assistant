/* The phone app's navigation and home screen (D · Sidebar). The app's entry renders:

     const nav = useSidebarNav();
     <SafeAreaProvider>
       <SidebarShell nav={nav} theme={themeOf(key)} data={data} prefs={prefs} onPrefs={save}
         slots={{ chat, detail, settings, pairing }} onStart={start} />
     </SafeAreaProvider>

   Needs react-native-svg and react-native-safe-area-context, and Metro watching ../shared.
   A desktop that lets this phone run chats but not list them has `lists: "own"`; see types.ts for
   what else a field left out means. */
export type { KeptStart } from "./NewChat";
export { SidebarShell, useSidebarNav, type ChatContext, type SidebarNav, type SidebarShellProps, type Slots } from "./shell";
export { ChatFrame, DetailFrame, DETAIL_TABS, type DetailTab, type FrameProps } from "./frames";
export { HOME, type NavState, type Sheet } from "./nav";
export { DEFAULT_PREFS, toPrefs } from "./model";
export { LookProvider, useLook, type Faces, type Fonts, type Look } from "./look";
/* The same pieces for the screens the slots draw, so they look like one app. */
export { Button, ConnectionStrip, CoveredCtx, Icon, IconButton, LaneDot, MachineDot, MachineName, ProjectTile, Tap, TileCtx, Txt } from "./parts";
export { Group, Label, PickRow } from "./sheets";
export type { IconName } from "./icons";
export type * from "./types";
