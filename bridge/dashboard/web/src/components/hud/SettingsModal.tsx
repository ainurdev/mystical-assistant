import { changedCount } from "../../lib/changedfiles";
import {
  Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type ReactNode,
} from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Activity, AudioLines, Bell, Bookmark, Boxes, Cable, CircleCheck, 
  FolderTree, Gauge, GitBranch, 
  Globe,
  Handshake, Hourglass, KeyRound, ListMusic, ListTree, LoaderCircle, Lock,
  Monitor, Moon, Network, Palette, Play, Plug, Puzzle, Wrench,
  Power, ScanLine, ScrollText, Search, Server, 
  SlidersHorizontal, Sparkles, SquareTerminal, TriangleAlert, Type,
  Upload, Waypoints, RotateCw, Send, RadioTower, type LucideIcon,
  ChevronDown, ChevronRight, FileArchive, FolderGit2, Layers, HardDrive, HardDriveDownload, HardDriveUpload, 
  ListChecks, Mic, Package, PackageOpen, Truck, AppWindow, AppWindowMac, Pin, Clock3, GitFork, Plus, GripVertical,
} from "lucide-react";
import { CHAT_BGS, type ChatBg } from "../../lib/toolwidget";
import { toolAccent } from "../../lib/tools";
import { useStyles } from "../../lib/styles";
import { fadeBand, fadeMask, type HeadLook } from "../../lib/headlook";

import { ago, projectName, setClock12, useClock12, windowLabels } from "../../lib/surfaces";
import { fmtOffset, matchZones, placeName, zoneCity, zoneList, zoneTime } from "../../lib/almanac";
import { ExtrasFold, FLOW_SWITCHES, SkillsPage } from "./SkillsFold";
import { Switch } from "../ui/Switch";
export { Switch };   // its own module: Composer imports it without this file
import { saverFoot } from "../../lib/savers";
import { inAutoSwitchOrder } from "../../lib/limit";
import { DeviceRunsPanel } from "./DeviceRunsPanel";
import { UsageSharingSection } from "./UsageSharing";
import { StorageSection } from "./StorageSection";
import { ExperimentalSection } from "./ExperimentalSection";
import { VoiceSettings } from "./VoiceSettings";
import { AgentToolsPage, type ChatInfo } from "./AgentToolsPage";
import { useMultiOn } from "../../lib/multistore";
import { openMysticalPanel } from "../../lib/mysticaldir";
import { openSession } from "../../lib/devicerun";
import { ChatImagesSection } from "./ChatImagesSection";
import { ProfilePick, ProjectsSettings, type ProjectsSettingsProps } from "./ProjectsSettings";
import { WorkspacesSettings } from "./WorkspacesSettings";
import { TabStripPreview } from "./TabStripPreview";
import { NodesPanel } from "./NodesPanel";
import { isSettingsRoute, setSettingsNode, settingsNode, type NodeRemote, type NodesInfo } from "../../lib/nodes";
import { Mark } from "./CouncilPanel";
import { agentName, benchNames, reviewerName, who } from "../../lib/council";
import {
  api, req,
  type AccountInfo,
  type CouncilAccount,
  type CouncilSettings,
  type EnvSetting,
  type Integration,
  type AcpAccount,
  type AcpAgentsInfo,
  type AcpLogin,
  type AcpPreset,
  type McpInfo,
  type NoticePrefs,
  type NoticePrefsPatch,
  type RivendellInstance,
  type RivendellInput,
  type RivendellStatus,
  type Saver,
  type StartupState,
  type TelegramHold,
  type UpdateInfo,
  type VideoTools,
  type MoveFile,
  type MoveItem,
  type MoveJob,
  type MovePlan,
  type MoveRead,
  type MoveSection,
  type MoveSectionKey,
  type Place,
  type Weather,
} from "../../api";
import { fmtBytes, fmtDur, nextAction, nextLabel } from "./MoveDock";
import {
  canInstall as canInstallNow, install, isInstalled, subscribe,
} from "../../lib/installprompt";
import {
  autoBaseFont,
  BASE_FONTS,
  colourings,
  FAMILIES,
  family,
  FONTS,
  fontStack,
  isLight,
  themeDef,
  themeHasCrt,
  twin,
  type Family,
  type HudSettings,
  type ThemeKey,
  type WorldClock,
} from "../../lib/theme";
import { describe, importLegacy, type Profile, type ProfilesInfo, type ProfileWrite } from "../../lib/profiles";
import { AGENT_DEFAULT, agentLabel, agentUsageLine, optionRows, setAgentLabels } from "../../lib/agents";
import { meterFor, meterLine } from "../../lib/providerusage";
import { notify } from "./Notifications";
import { NYAN_MODES, nyanLabel, nyanThumb, type NyanSound } from "../../lib/nyan";
import { useAiFeatures } from "../../lib/ai";
import { useIntegrations } from "../../lib/integrations";
import { main, queryClient, rail, reread, settings as setq, type NoticesAnswer } from "../../lib/queries";
import { askConfirm } from "../ui/Ask";
import { TONES, chime, push, pushGranted, pushSupported, requestPush, type ToneKey } from "../../lib/push";
import { isNativeApp, isWinApp, macRebuild, macSet, useMacSettings, type MacSwitch } from "../../lib/mac";
import { EFFORTS, FlowsSettings, PERMS, PONYTAILS } from "../Composer";
import { changeFlows, useFlowSettings } from "../../lib/flowsettings";
import { latestPerFamily, modelRows } from "../../models";
import { UpdateButton, type Feed } from "./UpdateButton";
import { restartBridge } from "../../lib/restart";
import { takeSettingsFocus, takeSettingsNode } from "../../lib/opensettings";
import { testText } from "../../lib/rivendelltasks";
import { PromptBubble } from "../PromptBubble";
import { FinalResult } from "../RunStream";
import { Keys } from "../ui/Keys";
import type { SettingsPage } from "../../lib/routes";

export interface SettingsModalProps {
  /** The open session's folder: which project's servers and skills EXPERIMENTAL lists. */
  cwd?: string | null;
  host: string;
  port: string;
  /** Which tab to land on, when the opener asked for one by name (a dead-login
   *  badge sends you to ACCOUNTS). Read once: the modal mounts per open. */
  startTab?: Tab;
  /** The page on show, each time it changes: the URL follows it (lib/routes). */
  onTab?: (tab: Tab) => void;
  settings: HudSettings;
  onTheme: (t: ThemeKey) => void;
  onToggle: (key: "scanlines" | "sweep" | "glow") => void;
  onPatch: (patch: Partial<HudSettings>) => void;
  models: { id: string; label: string }[];
  onFeed: Feed; // a failed self-update hands git's error to Claude
  onClose: () => void;
  // A profile can carry the open session's tool switches, so the panel reads them.
  sessionTools: string[];
  // The bridge's profiles (null until loaded; unavailable = a bridge older than
  // them), reloaded through onProfilesChanged after every edit here.
  profiles: ProfilesInfo | null;
  profilesAvailable: boolean;
  profilesError: string | null; // why the last load failed (not a 404)
  onProfilesChanged: () => void;
  // A login was added, removed, signed back in or switched on or off. A new
  // login comes with its own profile (bridge profiles.add_default), so the
  // composer reloads both its profiles and its meters rather than waiting a minute.
  onAccountsChanged: () => void;
  onOpenInspector: () => void;
  projects: ProjectsSettingsProps;
  /** The open session's project — where SETTINGS ▸ Skills starts. */
  project: string | null;
  // APPEARANCE ▸ CLOCK & WEATHER: App's weather (lib/ambient useWeather) and its two setters.
  weather: Weather;
  onSetUnit: (unit: string) => Promise<string | null>;
  onSetPlace: (p: Place) => Promise<string | null>;
  /** The open session, and any chat by id: AGENT TOOLS' This chat and its activity's links. */
  sessionId?: string | null;
  chatInfo?: (id: string) => ChatInfo | undefined;
}

// ---- CATEGORIES -------------------------------------------------------------
// A category is "what were you trying to change", not "which file holds it".
// The first four are taste — how the HUD looks, what plays while it works, how
// it behaves, what surrounds it. NOTIFICATIONS is when it interrupts you. The
// last four are what a run, an account and the bridge do.
//
// NOTIFICATIONS used to be a block inside SYSTEM, between the HTTP inspector
// and the updater, which is where you look for it only if you already know it
// is there; likewise the prompt-box and transcript switches sat under SESSION
// among the model/mode/effort knobs they have nothing to do with.

export type Tab = SettingsPage;

/** The four tabs AI MANAGEMENT replaced, and the fold each lands on. A caller
 *  that still names one (a bookmark, an older bridge's bot button) opens the
 *  page on that fold rather than on nothing. PLUGINS became INTEGRATIONS:
 *  openSettings("plugins", id) still opens the Rivendell card on that instance. */
const LEGACY_TAB: Record<string, string> = { session: "PROFILES", accounts: "ACCOUNTS", mcp: "MCP SERVERS", ai: "MODEL-SPENDING EXTRAS" };
export function normalizeTab(t: string | undefined): { tab: Tab | undefined; sec: string | null } {
  if (t === "plugins") return { tab: "integrations", sec: "RIVENDELL" };
  // The Almanac's ⚙ (openSettings("clock")).
  if (t === "clock") return { tab: "appearance", sec: "CLOCK & WEATHER" };
  if (t && t in LEGACY_TAB) return { tab: "aimgmt", sec: LEGACY_TAB[t] };
  return { tab: t as Tab | undefined, sec: null };
}

// The rail carries the same three-way split the comment above describes, but
// as two headings rather than ten peers: what the HUD is like, and what the
// work does. Ten flat rows made you read the whole list to find one setting.
//
// Hints are one line each, always — the four that used to wrap ("what plays
// while working", "extras that spend model calls") gave every other row a
// different height, and a rail whose rows are all different heights reads as
// ten unrelated things rather than two groups of five.
//
// `about` is the page's own first line: what the category is FOR, in a
// sentence. The rail's hint names what's inside; nothing said why you'd open
// it, so every page began on its first block and left you to work that out.
// `lede` is the page head's one line (2026-11-06, LIVE RAIL): `about` ran two or three
// lines on every page and pushed its first block below the fold; it now waits behind the ⓘ.
const TABS: { key: Tab; label: string; hint: string; lede: string; about: string; icon: LucideIcon; group: string }[] = [
  { key: "appearance", label: "APPEARANCE", hint: "theme · type", lede: "How the dashboard looks: theme, tabs, typeface, size.", icon: Palette, group: "THE HUD",
    about: "How the dashboard looks: its theme and colour, the look of its tabs, its typeface and size." },
  { key: "transcript", label: "TRANSCRIPT", hint: "how a session draws", lede: "How a session reads, and what shows while it works.", icon: ScrollText, group: "THE HUD",
    about: "How a session reads: the chat layout, the composer's send key, the ground every turn is drawn on, whether results start open, and what shows while it works." },
  { key: "notifications", label: "NOTIFY", hint: "events · quiet · sound", lede: "What interrupts you, and where.", icon: Bell, group: "THE HUD",
    about: "What interrupts you, and how: for each kind of news — a session, a Rivendell job, a PR — a pop-up, a sound, a Telegram message, or only the bell." },
  // Only inside the native app — Mystical.app or Mystical.exe (RAIL and the
  // search both skip it elsewhere): the switches that are the app's, not the
  // page's (lib/mac). One tab, named for the shell it's in.
  { key: "mac", label: isWinApp() ? "WINDOWS APP" : "MAC APP", hint: isWinApp() ? "window · tray · hotkey" : "window · dock · panel", lede: isWinApp() ? "What only the Windows app can do." : "What only the Mac app can do.",
    icon: isWinApp() ? AppWindow : AppWindowMac, group: "THE HUD",
    about: isWinApp()
      ? "What only the Windows app can do: the window's title, the floating WAITING ON YOU panel, the Win+Ctrl+A summon, and rebuilding the app after an update."
      : "What only the Mac app can do: the window's title, the Dock icon, the floating WAITING ON YOU panel, and rebuilding the app after an update." },
  // First under THE WORK: where the work happens. It was the last fold of AI
  // MANAGEMENT, where a long list of repos had to share a page with logins.
  { key: "projects", label: "PROJECTS", hint: "names · marks · sidebar", lede: "Every repo the bridge can run in.", icon: FolderGit2, group: "THE WORK",
    about: "Every repo the bridge can run in, and what each keeps for itself: its name and mark, the profile its sessions start on, whether the sidebar lists it, its run command, design link and lessons." },
  // Beside PROJECTS: which of them the sidebar shows together. Right-clicking
  // the sidebar's workspace button lands here.
  { key: "workspaces", label: "WORKSPACES", hint: "sidebar · project sets", lede: "Sets of projects the sidebar shows one at a time.", icon: Layers, group: "THE WORK",
    about: "Split the sidebar into sets of projects, like a browser's workspaces: personal and work apart. The sidebar shows one at a time; Default takes every project you haven't moved." },
  // Who runs a session. One page, four folds — it was tabs (SESSION, MCP,
  // ACCOUNTS, AI) that each held a piece of the same question, and the
  // sidebar's SKILLS panel besides.
  { key: "aimgmt", label: "AI MANAGEMENT", hint: "accounts · agents · extras · claude mcp", lede: "Who runs your sessions, and with what.", icon: KeyRound, group: "THE WORK",
    about: "Who runs your sessions and with what: the logins and the profiles bound to them, the extras and MCP servers they can reach, and the default profile." },
  // A fold of AI MANAGEMENT and a tab of the project window before; one page now,
  // with any repo's skills a pick away (.mystical/design-drafts/project-split).
  // Claude's: Kimi Code reads its own (~/.agents/skills, a project's .agents/skills).
  { key: "skills", label: "CLAUDE SKILLS", hint: "project · machine · catalog", lede: "SKILL.md files a session can reach without you typing them.", icon: Puzzle, group: "THE WORK",
    about: "What a Claude session can reach that you didn't type: the SKILL.md files in a project or on this machine, the catalog to install from, and Claude Code plugins. Other agents keep their own — Kimi Code reads ~/.agents/skills and a project's .agents/skills." },
  // Behind the experimental switch it takes CLAUDE SKILLS' place in the rail (railFor).
  { key: "agenttools", label: "AGENT TOOLS", hint: "mcp · skills · rules · hooks", lede: "What each agent can reach, and who said so.", icon: Wrench, group: "THE WORK",
    about: "What each agent can reach and who said so: MCP servers, skills, built-in and Mystical tools, at the machine, a project or a chat. Rules and hooks for what should happen when they run." },
  { key: "integrations", label: "INTEGRATIONS", hint: "installed · available", lede: "Other systems the bridge does work for.", icon: Waypoints, group: "THE WORK",
    about: "Other systems the bridge does work for. Each one ships with Mystical but stays silent until you install it: no tab, no card, no rows, no worker." },
  // This machine's key and limits only: a node's are changed on that machine, so not a page of a node's settings.
  { key: "voice", label: "VOICE", hint: "microphone · limits · key", lede: "Speak into the message box, on your own ElevenLabs key.", icon: Mic, group: "THE WORK",
    about: "Voice input for the message box: the ElevenLabs key it runs on, how you record, how much it may use, and whether a voice may send, answer or allow anything. The key and the limits are this machine's. A chat that runs on another machine uses that one's key when it has one." },
  // Other machines running Mystical: this one as a node, the nodes it paired with, and
  // the way to the settings of one with no screen (bridge/node_api.py).
  { key: "nodes", label: "NODES", hint: "devices · pairing · access", lede: "Run chats on your other machines, and let them run here.", icon: Network, group: "THE WORK",
    about: "Your other machines running Mystical. Pair one and a chat can run its turns there, with that machine's logins and its copy of the project, while you keep the chat here. Set who can reach this machine and from where; every answer starts at the safest one. A node you manage gets its own settings from here: pick it in the MACHINE menu above the rail." },
  { key: "system", label: "SYSTEM", hint: "storage · bridge · updates", lede: "The bridge itself: startup, storage, updates, environment.", icon: Server, group: "THE WORK",
    about: "The bridge itself: what its sessions left on disk, its address, starting at login, the API inspector, updates, and every setting it reads from its environment." },
  { key: "move", label: "MOVE", hint: "export · import", lede: "Carry this bridge to another machine in one file.", icon: Truck, group: "THE WORK",
    about: "Carry this bridge to another machine. EXPORT packs your repos' unpushed work, MCP servers, plugins, Claude Code settings and chat history into one file; IMPORT replays a file from another machine here." },
];
const RAIL = TABS.filter((t) => t.key !== "mac" || isNativeApp());
/** With multi-agent chats on, AGENT TOOLS replaces CLAUDE SKILLS and holds Claude's MCP
 *  fold; off, nothing here changes. */
const railFor = (multi: boolean) => RAIL.filter((t) => t.key !== (multi ? "skills" : "agenttools"))
  .map((t) => (multi && t.key === "aimgmt" ? { ...t, hint: "accounts · agents · extras" } : t));
/** The pages that are another machine's own when the MACHINE menu is on one: who runs its
 *  sessions, its integrations, the bridge itself and its nodes. The look, projects and
 *  workspaces stay this device's. */
/** The pages a managed node's settings show (lib/nodes SETTINGS_ROUTES carries their reads and
 *  writes there). Not APPEARANCE and TRANSCRIPT, this browser's look, nor the MAC APP, this
 *  machine's window. */
const REMOTE_PAGES = new Set<Tab>(["notifications", "projects", "workspaces", "aimgmt", "skills", "agenttools",
  "integrations", "nodes", "system", "move"]);
/** Sections AGENT TOOLS holds while the switch is on, wherever the index files them. */
const AT_SECS = new Set(["MCP SERVERS", "ADD A SERVER", "SKILLS"]);

// ---- SEARCH -----------------------------------------------------------------
// Ten categories deep, "where do I turn X off" is a hunt through all ten. One
// entry per Section, carrying the names of the rows inside it as `terms`: you
// search for the setting and land on the block that holds it. The forty-odd
// environment settings under SYSTEM are deliberately absent — they come from
// the bridge, so search fetches that registry the first time you type and folds
// it in row by row, which also means nobody has to keep a copy of them here.
const INDEX: { tab: Tab; sec: string; terms: string }[] = [
  { tab: "nodes", sec: "THIS MACHINE", terms: "node nodes pair pairing code tailscale tailnet local network lan wifi device machine home server headless access permission manage admin guest friend invite" },
  { tab: "nodes", sec: "PAIRED DEVICES", terms: "paired device phone laptop network local tailscale cloudflare both permission access manage remove turn off revoke" },
  { tab: "nodes", sec: "CLOUDFLARE TUNNEL", terms: "cloudflare tunnel cloudflared quick public address hostname anywhere internet remote node device" },
  { tab: "nodes", sec: "NODES", terms: "node connection address change network local tailscale move machine" },
  { tab: "nodes", sec: "FIND NODES", terms: "discover find scan pair node address mdns tailscale" },
  { tab: "appearance", sec: "THEME", terms: "colour color palette scheme aurora claude flint phosphor dark light day bright" },
  { tab: "appearance", sec: "CRT EFFECTS", terms: "scanlines scan sweep text glow bloom raster" },
  { tab: "appearance", sec: "TAB STRIP", terms: "tab strip tabs look joined cards bare open sessions row main area" },
  { tab: "appearance", sec: "TYPE", terms: "font typeface monospace family text size zoom bigger smaller scale px auto base preview" },
  { tab: "appearance", sec: "CLOCK & WEATHER", terms: "clock time format 12h 24h am pm almanac calendar weather city location place celsius fahrenheit units temperature world clock time zone timezone header pin" },
  { tab: "appearance", sec: "LOADING SCREEN", terms: "loading screen boot intro splash startup restart scene emblem gandalf balrog you shall not pass khazad-dum bridge durin door moria mellon speak friend enter shuffle random lord of the rings lotr middle-earth" },
  { tab: "transcript", sec: "WHILE IT WORKS", terms: "working indicator status line nyan cat" },
  { tab: "transcript", sec: "LAYOUT", terms: "layout compact default chat bubbles right side header pill composer model popover effort slider permissions prompt box tabs console classic" },
  { tab: "transcript", sec: "HEADER", terms: "header island pill bar shape fade dissolve gradient glass frosted blur clear solid transparent hide scroll auto-hide last line search switch chat agents tickets" },
  { tab: "transcript", sec: "COMPOSER", terms: "send key enter ctrl+enter cmd newline shift submit message keyboard shortcut" },
  { tab: "transcript", sec: "RESULTS", terms: "auto-open results bash output edit diffs collapse steps fold" },
  { tab: "transcript", sec: "THE GROUND", terms: "background pattern texture ground graph grid dots matrix ruled lines tooth grain noise paper lamp light haze wash mat wallpaper chat background" },
  { tab: "notifications", sec: "WHAT INTERRUPTS YOU", terms: "events pop up toast banner sound tone telegram away rivendell pr finished failed question approval" },
  { tab: "notifications", sec: "QUIET HOURS", terms: "quiet hours night do not disturb dnd mute schedule" },
  { tab: "notifications", sec: "THIS BROWSER", terms: "os notifications browser push permission alert sound volume chime mute" },
  { tab: "mac", sec: "WINDOW", terms: "mac app windows app title bar session name dock icon keep cmd-tab space tray hotkey summon shortcut win ctrl a cmd control" },
  { tab: "mac", sec: "PANEL", terms: "floating panel waiting on you always on top every space window" },
  { tab: "mac", sec: "APP", terms: "rebuild version screen capture recording permission mystical.exe mystical.app" },
  { tab: "aimgmt", sec: "PROFILES", terms: "model mode effort output style explanatory learning ponytail permission plan bypass opus sonnet run defaults default profile preset saved knobs tools agent account login bind" },
  { tab: "aimgmt", sec: "MODEL-SPENDING EXTRAS", terms: "ai features extras titles guard next-up scout summaries lessons dreaming cost tokens spending" },
  { tab: "aimgmt", sec: "FLOWS", terms: "flows flow steps grill design build refactor fix ship ask review retro audit tickets parts guess compact wait go on" },
  { tab: "aimgmt", sec: "SAVERS", terms: "savers cheaper turns cost tokens subagent effort trim test output pytest vitest jest cache one-shot trial coin flip experiment" },
  { tab: "aimgmt", sec: "REVIEW", terms: "council review reviewers codex claude bar score pass rounds stop early origin push code-review refute severity p0 p1 model family github pr post" },
  { tab: "aimgmt", sec: "MCP SERVERS", terms: "mcp server tool connect authenticate auth oauth token expired reconnect logout remove playwright github notion figma" },
  { tab: "aimgmt", sec: "ADD A SERVER", terms: "mcp add new server url command stdio http sse scope install connector" },
  { tab: "aimgmt", sec: "ACCOUNTS", terms: "policy wait switch fallback reset quota account add sign in oauth profile login agent acp codex opencode gemini kimi moonshot api key install test other agent" },
  { tab: "integrations", sec: "RIVENDELL", terms: "rivendell plugin pr review implement ai instance production local staging websocket agent token api url workdir model timeout video ffmpeg whisper" },
  { tab: "integrations", sec: "ADD AN INSTANCE", terms: "rivendell add new instance connection production local staging api url token" },
  { tab: "integrations", sec: "CLAUDE DESIGN", terms: "claude design system link pull sync skill tokens components" },
  { tab: "integrations", sec: "AVAILABLE", terms: "install integration plugin add rivendell claude design" },
  { tab: "voice", sec: "ELEVENLABS KEY", terms: "voice elevenlabs api key microphone speech to text transcription scribe quota" },
  { tab: "voice", sec: "RECORDING", terms: "voice input dictation microphone mic live transcription filler words uh um clean up edit rewrite language push to talk hold keys words vocabulary privacy" },
  { tab: "voice", sec: "TELEGRAM", terms: "telegram bot voice message voice note prompt teammates" },
  { tab: "voice", sec: "YOUR OTHER MACHINES", terms: "voice key node machine whose elevenlabs paired computer" },
  { tab: "voice", sec: "LIMITS", terms: "voice usage minutes cap limit month day recording cost price" },
  { tab: "voice", sec: "WHAT A VOICE MAY DO", terms: "auto send voice answer questions give permission allow deny" },
  { tab: "system", sec: "BOT ON THIS MACHINE", terms: "telegram bot mini app on off node this machine tunnel" },
  { tab: "system", sec: "STORAGE", terms: "storage disk space cache caches clear delete clean up free files mystical screenshots pictures uploads drafts scratch" },
  { tab: "system", sec: "IMAGES", terms: "send images image picture screenshot paste attachment attach in the chat inline mystical" },
  { tab: "system", sec: "EXPERIMENTAL", terms: "experimental multi agent chats helpers subagents switch provider kimi delegate limits hops channel" },
  { tab: "agenttools", sec: "SHARED MCP SERVERS", terms: "agent tools share mcp server model vendor kimi codex login tools secret sensitive grid level machine project chat" },
  { tab: "agenttools", sec: "SHARED SKILLS", terms: "agent tools share skill skills agents kimi codex claude only conflict" },
  { tab: "agenttools", sec: "BUILT-IN TOOLS", terms: "agent tools disable deny built-in bash edit write disallowed level machine project chat" },
  { tab: "agenttools", sec: "PATTERN RULES", terms: "deny pattern bash git push disallowed tools" },
  { tab: "agenttools", sec: "MYSTICAL TOOLS", terms: "gateway mystical tools run checks drive page show image delegate" },
  { tab: "agenttools", sec: "RULES", terms: "rules safety destructive protect paths secrets test format compaction subagent ping activity log" },
  { tab: "agenttools", sec: "HOOKS", terms: "hooks hook shell command pretooluse stop event matcher kimi claude copy" },
  { tab: "system", sec: "BRIDGE", terms: "host port address" },
  { tab: "system", sec: "STARTUP", terms: "install app pwa start at login autostart window systemd" },
  { tab: "system", sec: "USAGE SHARING", terms: "share usage telemetry analytics posthog privacy tracking anonymous opt in out replay recording" },
  { tab: "skills", sec: "SKILLS", terms: "skills skill catalog install plugin marketplace SKILL.md system project" },
  { tab: "workspaces", sec: "WORKSPACES", terms: "workspace workspaces personal work profile split sidebar set group switch picture avatar" },
  { tab: "projects", sec: "PROJECTS", terms: "manage projects hide show sidebar repository repo folder name rename label mark logo icon default profile starts with run command design system lessons" },
  { tab: "system", sec: "HTTP INSPECTOR", terms: "api traffic proxy request sse token" },
  { tab: "system", sec: "PLATFORM", terms: "update version git rebuild restart" },
  { tab: "move", sec: "WHAT GOES", terms: "move export import migrate new machine laptop transfer backup restore tar file" },
];

type Hit = { tab: Tab; sec: string; row?: string; hint?: string };

/** AI TUNING rows by the switch they tune: with it off they're noise, so the
 *  panel and the search both drop them.
 *  ponytail: matched on the env name's prefix, so a knob named any other way
 *  stays visible; give envsettings a `feature` field if one ever is. */
const TUNES: Record<string, string> = { RELEVANCE_: "relevance", NEXTUP_: "nextup" };
const tunesOff = (key: string, ai: Record<string, boolean>) =>
  Object.entries(TUNES).some(([pre, f]) => key.startsWith(pre) && !ai[f]);

function search(q: string, env: EnvSetting[], hidden: Set<string>, multi: boolean): Hit[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const label = (t: Tab) => TABS.find((x) => x.key === t)!.label;
  const all: (Hit & { hay: string })[] = [
    ...INDEX.filter((e) => !hidden.has(e.sec) && (e.tab !== "mac" || isNativeApp()) && (e.tab !== "agenttools" || multi) && (e.sec !== "IMAGES" || multi)).map((e) => {
      const tab = multi && AT_SECS.has(e.sec) ? "agenttools" : e.tab;
      return { tab, sec: e.sec, hay: `${label(tab)} ${e.sec} ${e.terms}`.toLowerCase() };
    }),
    ...env.map((s) => ({
      tab: "system" as Tab, sec: s.group, row: s.label, hint: s.hint,
      hay: `system ${s.group} ${s.label} ${s.key} ${s.hint}`.toLowerCase(),
    })),
  ];
  return all.filter((e) => words.every((w) => e.hay.includes(w))).slice(0, 40);
}

const CRT_TOGGLES: { key: "scanlines" | "sweep" | "glow"; label: string; desc: string }[] = [
  { key: "scanlines", label: "SCANLINES", desc: "horizontal CRT raster lines" },
  { key: "sweep", label: "SCAN SWEEP", desc: "roaming refresh glow band" },
  { key: "glow", label: "TEXT GLOW", desc: "phosphor bloom on headings" },
];

/** Every family draws this dialog as an app's settings page (index.css, THE
 *  FAMILIES · SETTINGS): sentence-case labels, a toggle for a switch, one theme
 *  grid behind a Dark/Light switch. AURORA sets the same words in its tracked
 *  capitals, from CSS. */
const ACRONYMS = new Set(["AI", "MCP", "CRT", "HUD", "CLI", "API", "URL", "TG", "SSH", "PR", "ID", "UI", "OS",
  "GPU", "CPU", "RAM", "JSON", "ENV", "IDE", "MA", "VS", "FM", "PWA", "SOS", "ESC", "TTS", "STT", "LLM", "GH"]);
/** "THEME · DARK" → "Theme · dark"; acronyms stay capitals. */
function sentence(s: string): string {
  const w = s.toLowerCase().replace(/[a-z]+/g, (m) => (ACRONYMS.has(m.toUpperCase()) ? m.toUpperCase() : m));
  return w.charAt(0).toUpperCase() + w.slice(1);
}
/** A label in the dialog's voice. */
export function useVoice(): (s: ReactNode) => ReactNode {
  return (s) => (typeof s === "string" ? sentence(s) : s);
}

const field = {
  background: "var(--panel3)",
  border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)",
  outline: "none",
  color: "var(--txb)",
  fontFamily: "inherit",
  fontSize: "var(--t10)",
  letterSpacing: 1,
  padding: "6px 8px",
};

const ROW: CSSProperties = { display: "flex", alignItems: "center", gap: 10, marginTop: 11 };
// Several controls abreast, wrapping onto a second line when the panel narrows.
const LINE: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12, marginTop: 11 };
const CAPTION: CSSProperties = { fontSize: "var(--t95)", letterSpacing: 1, color: "var(--txd)", flex: "none", width: 62 };
const RULE = "1px solid color-mix(in srgb, var(--acc) 10%, transparent)";
// A card is a raised surface, not just an outline — --panel over the modal's
// own --panel2 is what separates "a block of settings" from "the panel".
export const CARD: CSSProperties = {
  border: "1px solid color-mix(in srgb, var(--acc) 12%, transparent)",
  background: "color-mix(in srgb, var(--panel) 55%, transparent)",
  padding: "14px 16px",
};
const KV: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between" };
// A setting's name at --txm, the lines that explain it at --txd. The explaining
// used to sit at --txl — under 2.5:1 on the dark grounds — so the ⓘ you opened
// in order to read something handed you text you could barely read.
const KEY_TX: CSSProperties = { fontSize: "var(--t10)", letterSpacing: 1, color: "var(--txm)" };
const NOTE: CSSProperties = { fontSize: "var(--t95)", color: "var(--txd)", marginTop: 11, lineHeight: 1.7 };
// What an ⓘ unfolds. Ruled off on the left so it reads as an aside about the
// row above it, not as another line of the panel.
const ASIDE: CSSProperties = {
  fontSize: "var(--t95)", color: "var(--txd)", lineHeight: 1.75, marginTop: 9,
  borderLeft: "1px solid color-mix(in srgb, var(--acc) 32%, transparent)", paddingLeft: 10,
};

/** ⓘ — unfolds the long-form "why" behind a setting. The disc is 15px; the
 *  .infodot class in index.css is what makes it a thumb-sized target. */
function InfoDot({ on, about, onClick }: { on: boolean; about?: string; onClick: () => void }) {
  return (
    <button
      className="infodot"
      onClick={onClick}
      aria-expanded={on}
      aria-label={about ? `about ${about}` : "what this does"}
      style={{
        appearance: "none", cursor: "pointer", flex: "none", padding: 0,
        width: 15, height: 15, lineHeight: "13px", borderRadius: "50%",
        border: `1px solid color-mix(in srgb, var(--acc) ${on ? 65 : 28}%, transparent)`,
        background: on ? "color-mix(in srgb, var(--acc) 18%, transparent)" : "transparent",
        color: on ? "var(--txb)" : "var(--txl)",
        fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t8)",
      }}
    >
      i
    </button>
  );
}

// One icon per block, looked up by title rather than passed at each call site:
// the groups under SYSTEM and the tools under CONFIG are named by the bridge,
// so they get theirs from the same table instead of a second mechanism.
const SEC_ICONS: Record<string, LucideIcon> = {
  "WHILE IT WORKS": AudioLines,
  "CRT EFFECTS": ScanLine,
  TYPE: Type,
  "LOADING SCREEN": Hourglass,
  "CLOCK & WEATHER": Clock3,
  "WORKING INDICATOR": AudioLines,
  RESULTS: ListTree,
  "WHAT INTERRUPTS YOU": Bell,
  "QUIET HOURS": Moon,
  "THIS BROWSER": Monitor,
  "PER EVENT": ListMusic,
  "RUN DEFAULTS": SlidersHorizontal,
  PROFILES: Bookmark,
  "MODEL-SPENDING EXTRAS": Sparkles,
  "CLAUDE CODE": SquareTerminal,
  OPENCODE: Boxes,
  "MCP SERVERS": Plug,
  "ADD A SERVER": Server,
  "ON USAGE LIMIT": Gauge,
  "CLAUDE LOGINS": KeyRound,
  AGENTS: Handshake,
  STORAGE: HardDrive,
  BRIDGE: Network,
  STARTUP: Power,
  "HTTP INSPECTOR": Activity,
  PLATFORM: GitBranch,
  "WHICH MACHINE": RadioTower,
  // …and the environment registry's own groups, which arrive from the bridge.
  ACCESS: Lock,
  PROJECTS: FolderTree,
  RUNS: Play,
  SERVERS: Server,
  TUNNEL: Cable,
  UPLOADS: Upload,
  "AI TUNING": Sparkles,
  "DEV SERVER": SquareTerminal,
  BROWSER: Globe,
};

// …and one visible line per block saying what it is FOR, looked up the same way
// for the same reason. The long "why" stays behind the ⓘ; this is the line that
// tells you, before you read any of that, whether you're in the right place.
const SEC_DESC: Record<string, string> = {
  "WHILE IT WORKS": "What the transcript shows while a session is working.",
  "CRT EFFECTS": "The tube laid over the screen: raster lines, a roaming glow, bloom on headings.",
  TYPE: "The typeface the HUD is set in, and the base size every other size scales from.",
  "LOADING SCREEN": "What fills the screen while the dashboard starts, and while it restarts.",
  "CLOCK & WEATHER": "What the Clock at the top shows, and its Almanac: the time format, the weather city and units, and up to two world clocks.",
  "THE GROUND": "The texture the transcript sits on.",
  RESULTS: "Whether command output and diffs start open or folded.",
  "WORKING INDICATOR": "The tab you pick is the one the dashboard shows while it works.",
  "WHAT INTERRUPTS YOU": "Everything lands in the bell. These choose what interrupts you, per kind of news. Kept on the bridge, so Telegram follows them too.",
  "QUIET HOURS": "A window when nothing pops up, sounds or reaches Telegram.",
  "THIS BROWSER": "This browser's own switches: the system banner permission, sounds, and how loud.",
  "PER EVENT": "A different sound for each kind of news: a tone, a voice line from a pack, or nothing.",
  "RUN DEFAULTS": "What each new run starts with. The composer's dropdowns are these same settings.",
  PROFILES: "Who runs a session, and with what — bound to it on every surface.",
  "MODEL-SPENDING EXTRAS": "Features that call a model on their own. Each shows what one use costs.",
  "CLAUDE CODE": "Claude Code's global instructions and settings, read by every run.",
  OPENCODE: "opencode's global instructions and config.",
  "MCP SERVERS": "Servers a Claude session can call tools from: their health, their login, removing them.",
  "ADD A SERVER": "Connect a new server by URL, or by the command that starts it.",
  "INBOUND HOOKS": "Your hook URLs. Anything POSTed to one is pushed to Telegram.",
  "ADD A HOOK": "Make a new URL for one sender, like GitHub, Sentry or a CI job.",
  "RECENT EVENTS": "What your hooks received lately, newest first.",
  "ON USAGE LIMIT": "What a chat does when its login runs out: ask you, fall back on its own, or wait.",
  "CLAUDE LOGINS": "The Claude accounts runs can use, and how much of each is left.",
  AGENTS: "Other coding agents a profile can run a session on, and the accounts they use.",
  STORAGE: "What sessions left on this machine: every project's .mystical/ folder and their turn pictures. Lessons and reports are never touched.",
  BRIDGE: "The address this dashboard is talking to.",
  STARTUP: "Install the dashboard as its own app, and start it when you log in.",
  "HTTP INSPECTOR": "Watch every API request a run makes, live.",
  PLATFORM: "The bridge's version, and updating it in place.",
  "WHICH MACHINE": "Which of your machines answers the bot, when more than one uses its token.",
  // …and the environment registry's groups, as they arrive from the bridge.
  ACCESS: "Who may drive this bridge: the bot token, allowed chats, the dashboard's gate.",
  PROJECTS: "Where the project browser starts, and the project a new chat opens in.",
  RUNS: "How runs are launched and watched: timeouts, auto-resume, modes, flags.",
  SERVERS: "The local servers the bridge runs, and their ports.",
  TUNNEL: "The Cloudflare tunnel that gives the Mini App its public URL.",
  UPLOADS: "Limits on attachments, and how long they're kept.",
  "AI TUNING": "Models and limits for the new-session guard and the next-up scout.",
  "DEV SERVER": "Defaults for /server: its start command, port and tunnel client.",
  BROWSER: "The browser the AI drives when it tests: hidden or visible, which binary, whose profile.",
};

/** A titled block. The explanation that used to stand under every block as a
 *  paragraph folds behind the ⓘ beside the title instead — nine tabs of prose
 *  at rest is what made these panels read as a wall of text.
 *
 *  The icon is what you actually navigate by once a tab is longer than a
 *  screen: SYSTEM is twelve of these blocks, and twelve identical dim rules
 *  give the eye nothing to count off against while scrolling. */
export function Section({ title, icon, desc, info, top, children }: {
  title: ReactNode;
  icon?: LucideIcon;
  desc?: ReactNode;   // defaults to SEC_DESC by title
  info?: ReactNode;
  top?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const voice = useVoice();
  const Icon = icon ?? (typeof title === "string" ? SEC_ICONS[title] : undefined);
  const sub = desc ?? (typeof title === "string" ? SEC_DESC[title] : undefined);
  return (
    <div className="set-sec" data-sec={typeof title === "string" ? title : undefined} style={{ marginTop: top ? 34 : 0 }}>
      <div className="set-sechead" style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {Icon && (
            <Icon size={13} strokeWidth={1.7} aria-hidden
              style={{ flex: "none", color: "var(--acc)", opacity: .8 }} />
          )}
          <span className="set-sectitle" style={{ fontSize: "var(--t95)", letterSpacing: 1.5, color: "var(--txd)", flex: "none" }}>
            {voice(title)}
          </span>
          {info && <InfoDot on={open} about={typeof title === "string" ? title : undefined} onClick={() => setOpen(!open)} />}
          <span className="set-secrule" style={{ flex: 1, height: 1, background: "color-mix(in srgb, var(--acc) 12%, transparent)" }} />
        </div>
        {/* Indented past the icon to the title, so it reads as the title's own
            caption rather than as the first line of the card below. */}
        {sub && (
          <div className="set-secdesc" style={{ fontSize: "var(--t95)", color: "var(--txd)", lineHeight: 1.6, marginTop: 6, paddingLeft: Icon ? 21 : 0 }}>
            {sub}
          </div>
        )}
        {info && open && <div style={{ ...ASIDE, marginTop: 10 }}>{info}</div>}
      </div>
      {children}
    </div>
  );
}

/** One setting inside a card: its name, its control on the right, a one-line
 *  `desc` if the name isn't self-evident, and everything longer behind the ⓘ.
 *  Rows are ruled apart rather than spaced apart, so a card of five settings
 *  stays one object. */
export function Row({ label, desc, info, first, children }: {
  label: ReactNode;
  desc?: ReactNode;
  info?: ReactNode;
  first?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const voice = useVoice();
  return (
    <div
      className="set-row"
      data-row={typeof label === "string" ? label : undefined}
      style={{ marginTop: first ? 0 : 13, paddingTop: first ? 0 : 13, borderTop: first ? undefined : RULE }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="set-key" style={KEY_TX}>{voice(label)}</span>
        {info && <InfoDot on={open} about={typeof label === "string" ? label : undefined} onClick={() => setOpen(!open)} />}
        <span style={{ flex: 1, minWidth: 8 }} />
        {children}
      </div>
      {desc && <div className="set-desc" style={{ fontSize: "var(--t95)", color: "var(--txd)", marginTop: 5, lineHeight: 1.6 }}>{desc}</div>}
      {info && open && <div style={ASIDE}>{info}</div>}
    </div>
  );
}

/** The top of every category page: its name, and in one sentence what it is
 *  for. The rail already said the first; nothing said the second. */
function PageHead({ tab }: { tab: (typeof TABS)[number] }) {
  const voice = useVoice();
  const [more, setMore] = useState(false);
  return (
    <div className="set-head" style={{ marginBottom: 30 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <tab.icon size={17} strokeWidth={1.6} aria-hidden style={{ flex: "none", color: "var(--acc)" }} />
        <h2 className="glow" style={{ margin: 0, fontSize: "var(--t15)", fontWeight: 400, letterSpacing: 2, color: "var(--txb)" }}>
          {voice(tab.label)}
        </h2>
      </div>
      <p style={{ margin: "9px 0 0", maxWidth: 600, fontSize: "var(--t10)", lineHeight: 1.7, color: "var(--txm)", display: "flex", alignItems: "center", gap: 8 }}>
        <span>{tab.lede}</span>
        <InfoDot on={more} about={`the ${tab.label.toLowerCase()} page`} onClick={() => setMore(!more)} />
      </p>
      {more && <div style={{ ...ASIDE, maxWidth: 600 }}>{tab.about}</div>}
      {/* The panel's drawline: teal under the title, gone by the far edge. */}
      <div className="set-drawline" style={{
        height: 1, marginTop: 16,
        background: "linear-gradient(90deg, color-mix(in srgb, var(--acc) 45%, transparent), color-mix(in srgb, var(--acc) 8%, transparent) 60%, transparent)",
      }} />
    </div>
  );
}

/** Nothing to show yet, or nothing to show at all. A bare sentence in the top
 *  corner of a 700px-tall empty pane reads as a rendering failure; centred
 *  under its own icon it reads as the state it is. */
function Placeholder({ icon: Icon, spin, children }: {
  icon: LucideIcon;
  spin?: boolean;
  children: ReactNode;
}) {
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      gap: 12, padding: "72px 20px", textAlign: "center",
    }}>
      <Icon size={26} strokeWidth={1.3} aria-hidden
        style={{
          color: "var(--acc)", opacity: .4,
          animation: spin ? "introspin 1.4s linear infinite" : undefined,
        }} />
      <div style={{ fontSize: "var(--t10)", color: "var(--txl)", lineHeight: 1.75, maxWidth: 360 }}>
        {children}
      </div>
    </div>
  );
}

/** On/off, the way an app's settings page says it: a toggle (each family
 *  draws its own — index.css, THE FAMILIES · SETTINGS). */

function Volume({ value, disabled, onChange }: { value: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        title={`Volume ${Math.round(value * 100)}%`}
        style={{ width: 96, flex: "none", accentColor: "var(--acc)" }}
      />
      <span style={{ fontSize: "var(--t95)", color: "var(--txl)", flex: "none", width: 30, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>
        {Math.round(value * 100)}%
      </span>
    </>
  );
}

/** Segmented picker — one button per option, active one filled. A grid, not a
 *  wrapping flex row: flex stretches whatever lands on the last line, so ten
 *  fonts read as six even cells and then four oversized ones. Every cell is the
 *  same width here, however the list divides. */
export function Segmented<T extends string>({
  options,
  value,
  onPick,
  size = "var(--t10)",
}: {
  options: { label: string; value: T }[];
  value: T;
  onPick: (v: T) => void;
  size?: string;
}) {
  const [hover, setHover] = useState<T | null>(null);
  return (
    <div className="set-seg" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(72px,1fr))", gap: 2, border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)" }}>
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            data-on={active || undefined}
            onClick={() => onPick(o.value)}
            onMouseEnter={() => setHover(o.value)}
            onMouseLeave={() => setHover(null)}
            style={{
              appearance: "none",
              cursor: "pointer",
              border: 0,
              background: active ? "var(--acc)"
                : hover === o.value ? "color-mix(in srgb, var(--acc) 12%, transparent)"
                : "transparent",
              color: active ? "var(--acc-on)" : "var(--txd)",
              fontFamily: "inherit",
              fontSize: size,
              letterSpacing: 1,
              padding: "6px 4px",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A labelled control that shares its line with the others beside it — the
 *  caption sits above so the cells stay narrow, and they wrap when the panel
 *  can't hold them all. */
function Cell({ label, grow = "1 1 148px", children }: { label: string; grow?: string; children: ReactNode }) {
  return (
    <div style={{ flex: grow, minWidth: 0 }}>
      <div style={{ ...CAPTION, width: "auto", marginBottom: 5 }}>{label}</div>
      {children}
    </div>
  );
}

/** A labelled <select> cell over one of the composer's option lists. */
function PickCell({
  label,
  value,
  options,
  onPick,
  disabled,
  title,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onPick: (v: string) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <Cell label={label}>
      <select value={value} onChange={(e) => onPick(e.target.value)} disabled={disabled} title={title}
        style={{ ...field, width: "100%", opacity: disabled ? 0.6 : 1 }}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </Cell>
  );
}

const FAMILY_NAME: Record<Family, string> = { aurora: "Aurora", claude: "Claude", flint: "Flint", pebble: "Pebble", "middle-earth": "Middle-earth" };
const FAMILY_TAG: Record<Family, string> = { aurora: "the CRT", claude: "the app itself", flint: "the editor", pebble: "the river stone", "middle-earth": "the realms" };
// What the Theme typeface is in each family: the face its palette brought.
const FAMILY_FACE: Record<Family, string> = { aurora: "Share Tech", claude: "System", flint: "Geist", pebble: "Nunito", "middle-earth": "Source Sans" };

/** A colouring's swatch, filled with what it paints: you, then what waits on
 *  you. A FLINT swatch keeps its ground between the two, because FLINT is
 *  mostly ground and the ground is what parts NOCTURNE from VIOLET; SUNSET's
 *  you is its gradient, KILN's corners are bars. */
function swatchFill(k: ThemeKey): string {
  const p = themeDef(k).pal;
  if (family(k) === "flint") {
    const [a, b] = k.startsWith("flint-kiln") ? [22, 78] : [40, 80];
    const you = p.acc2 ? `${p.acc}, ${p.acc2} ${a}%` : `${p.acc} 0 ${a}%`;
    return `linear-gradient(135deg, ${you}, ${p.panel} ${a}% ${b}%, ${p.ask} ${b}%)`;
  }
  return `linear-gradient(135deg, ${p.acc} 0 58%, ${p.ask} 58%)`;
}

/** A colouring's name in the dialog's voice, except MIDDLE-EARTH's: those are
 *  places, so every word keeps its capital ("Minas Tirith", not "Minas tirith"). */
function colourName(k: ThemeKey, name: string): string {
  return family(k) === "middle-earth" ? name.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : sentence(name);
}

/** The theme picker: one card per family, each previewing the UI in its own
 *  skin (data-pv), with its colourings on the chosen ground as swatches. A
 *  family's card wears your colouring if it is yours, or that colouring's twin
 *  on the other ground, so Ember on dark is one click from Ember on light.
 *  AURORA has no light ground — a tube has no daylight — so on Light its card
 *  stays, greyed, to say so. */
function ThemeGrid({ light, settings, onTheme }: {
  light: boolean;
  settings: HudSettings;
  onTheme: (t: ThemeKey) => void;
}) {
  const cur = settings.theme;
  return (
    <div className="ftgrid">
      {FAMILIES.map((fam) => {
        const keys = colourings(fam, light);
        const shown = keys.length ? keys : colourings(fam, !light);
        const mine = family(cur) === fam;
        const live = mine && shown.includes(cur) ? cur
          : mine && twin(cur) && shown.includes(twin(cur)!) ? twin(cur)!
          : shown[0];
        const on = mine && keys.includes(cur);
        const d = themeDef(live);
        const colour = d.name.replace(/^(AURORA|CLAUDE|FLINT|PEBBLE)\s*/, "");
        const vars = {
          "--a": d.pal.acc, "--k": d.pal.ask, "--g": d.pal.canvas, "--g2": d.pal.panel,
          "--g3": `color-mix(in oklab, ${d.pal.txg} 45%, ${d.pal.panel})`,
          // MIDDLE-EARTH's card draws its frame and its crest (other families have neither)
          "--s": d.pal.side ?? d.pal.canvas, "--c": d.pal.crest ?? d.pal.acc,
        } as CSSProperties;
        return (
          <div key={fam} className="ftcard" data-pv={fam} data-on={on || undefined} data-off={!keys.length || undefined}
            style={vars} onClick={keys.length ? () => onTheme(live) : undefined}>
            <div className="ftprev">
              <div className="sb"><i /><i /><i /><i /></div>
              <div className="ch"><div className="p" /><i /><i /><div className="bx"><u /></div></div>
            </div>
            <div className="ftmeta">
              <span className="d" />
              <div style={{ minWidth: 0 }}>
                <b>{FAMILY_NAME[fam]}</b>
                <span>{keys.length ? [colour && colourName(live, colour), FAMILY_TAG[fam]].filter(Boolean).join(" · ") : "a tube has no daylight."}</span>
              </div>
              {on && <em>Active</em>}
            </div>
            <div className="ftsq">
              {shown.map((k) => (
                <button key={k} title={colourName(k, themeDef(k).name)} data-on={cur === k || undefined} disabled={!keys.length}
                  style={{ background: swatchFill(k) }}
                  onClick={(e) => { e.stopPropagation(); onTheme(k); }} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** THE GROUND. A swatch of each texture on the transcript's own canvas, with
 *  nothing on it. The tile used to carry a short turn so a ground would be
 *  judged with words over it — but the theme families draw DOSSIER with no turn
 *  card (index.css, "no turn card"), so the turn covered most of the tile and
 *  the texture it was there to show peeked out of the gaps. */
function ChatBgPicker({
  value,
  onPick,
}: {
  value: ChatBg;
  onPick: (b: ChatBg) => void;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 10 }}>
      {CHAT_BGS.map((o) => (
        <PickTile key={o.key} label={o.label} hint={o.hint} on={value === o.key} onPick={() => onPick(o.key)}>
          <div
            data-bg={o.key}
            style={{
              borderTop: "1px solid color-mix(in srgb, var(--acc) 10%, transparent)",
              // The transcript's own ground, not a panel's: a preview of a texture on
              // the wrong surface is a preview of a different texture. backgroundColor
              // and not the `background` shorthand — the shorthand resets
              // background-image, which is the entire pattern.
              backgroundColor: "var(--canvas)",
              height: 96,
              width: "100%",
            }}
          />
        </PickTile>
      ))}
    </div>
  );
}

/** The chrome a tile wears: a name, a live badge, the one-line hint, and
 *  the well underneath. */
function PickTile({ label, hint, on, onPick, children }: {
  label: string;
  hint: string;
  on: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onPick}
      aria-pressed={on}
      style={{
        appearance: "none",
        cursor: "pointer",
        textAlign: "left",
        fontFamily: "inherit",
        padding: 0,
        overflow: "hidden",
        // A button centres its content in whatever height the grid row
        // gives it; these have to start at the top or the tiles read as
        // several different layouts.
        display: "flex",
        flexDirection: "column",
        border: `1px solid ${on ? "var(--acc)" : "color-mix(in srgb, var(--acc) 14%, transparent)"}`,
        background: on ? "color-mix(in srgb, var(--acc) 8%, transparent)" : "var(--panel3)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "8px 11px 7px" }}>
        <span style={{ flex: "none", fontSize: "var(--t10)", letterSpacing: 1.6, color: on ? "var(--txb)" : "var(--txh)" }}>
          {label}
        </span>
        {on && (
          <span style={{ flex: "none", fontSize: "var(--t7)", letterSpacing: 1, color: "var(--acc-on)", background: "var(--acc)", padding: "1px 5px" }}>
            ON
          </span>
        )}
        {/* The hint wraps rather than truncating: these are the sentence that
            tells the two quiet languages apart, and an ellipsis ate it. */}
        <span style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: "var(--t9)", color: "var(--txl)", lineHeight: 1.35 }}>
          {hint}
        </span>
      </div>
      {children}
    </button>
  );
}

function CrtToggles({
  settings,
  onToggle,
}: {
  settings: HudSettings;
  onToggle: (key: "scanlines" | "sweep" | "glow") => void;
}) {
  return (
    <div style={CARD}>
      {CRT_TOGGLES.map((g, i) => (
        <Row key={g.key} first={!i} label={g.label} desc={g.desc}>
          <Switch on={settings[g.key]} onClick={() => onToggle(g.key)} />
        </Row>
      ))}
    </div>
  );
}

/** A face's stack. Theme's is the family's own --ui-font, read off the root:
 *  the HUD container under it carries the picked face instead, and AURORA's
 *  theme face lives only in CSS (lib/theme FAMILY font ""). */
function faceStack(key: string, theme: ThemeKey): string {
  return fontStack(key, theme) || getComputedStyle(document.documentElement).getPropertyValue("--ui-font");
}

// Every stack in FONTS ends on its generic family, so that names the kind.
const faceKind = (stack: string) => (stack.endsWith("monospace") ? "Mono" : stack.endsWith("sans-serif") ? "Sans" : "Serif");

const SAMPLE_ASK = "why does the lightbox open on the wrong picture?";
const SAMPLE_RUN = { model: "claude-opus-5-5", effort: "max", permission_mode: "bypassPermissions" };
const SAMPLE_ANSWER = "The strip counted pictures per turn, not per WORK zone, so the third zone opened on picture 0. "
  + "Fixed in `ImageLightbox.tsx:88`; reload to see it.\n\n"
  + "- **Cause:** the index restarted in every zone.\n- **Checked:** a 16-picture turn, in Chrome and in WebKit.";

/** A slice of your chat at a face and base size of its own, drawn by the
 *  transcript's own components inside DOSSIER's markup, so every family, your
 *  layout and your ground draw it the way they draw the chat. `.typepv`
 *  re-declares the type scale (index.css), so its --fs reaches every --t*
 *  inside; --ui-font is the face DOSSIER's prose reads (--d-face). Inert: a
 *  picture, not a turn. */
function TypePreview({ stack, size, settings, withHead }: { stack: string; size: number; settings: HudSettings; withHead?: boolean }) {
  const now = Math.floor(Date.now() / 1000);
  // CHAT's preview wears the header too (HEADER's rows), with the turn starting
  // a little under it, so its fade and glass show on real words.
  const pill = settings.layout === "compact" && settings.head.shape === "pill";
  const bottom = settings.layout === "compact" ? 44 : 50;
  const band = withHead ? fadeBand(settings.head.fade, bottom, pill) : null;
  return (
    <div className="typepv" inert data-bg={settings.chatBg} data-layout={settings.layout}
      style={{ "--fs": `${size}px`, "--ui-font": stack, ...(withHead ? { paddingTop: 0 } : {}) } as CSSProperties}>
      {withHead && <PreviewHead settings={settings} pill={pill} />}
      <div data-style="dossier" style={{ fontFamily: "var(--mono)", fontSize: "var(--t13)", lineHeight: 1.6,
        ...(withHead ? { paddingTop: bottom - 18 } : {}), ...(band ? { maskImage: fadeMask(band), WebkitMaskImage: fadeMask(band) } : {}) }}>
        <div className="dturn flex flex-col gap-2" data-last>
          <div className="dprompt"><PromptBubble text={SAMPLE_ASK} at={now - 126} run={SAMPLE_RUN} /></div>
          <div className="dreply relative space-y-1.5">
            <div className="rstream space-y-2">
              <FinalResult result={SAMPLE_ANSWER} at={now} elapsed={126} tokens={41000} animate={false} idKey="typepv" dossier />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The chat header as HEADER's rows draw it (Terminal.tsx's island, standing still): the
 *  view switch, the ⌕ when it is on, in a pill or a bar, behind its glass. */
function PreviewHead({ settings, pill }: { settings: HudSettings; pill: boolean }) {
  const h = settings.head;
  return (
    <div className={pill ? "isle isle-pill" : "panel isle"} data-glass={h.glass}
      style={{ position: "absolute", top: 8, zIndex: 2, ...(pill ? { right: 16 } : { left: 16, right: 16 }),
        borderRadius: pill ? 999 : undefined, border: "1px solid color-mix(in srgb, var(--acc) 20%, transparent)" }}>
      <div aria-hidden className="isle-glass" style={{ position: "absolute", inset: 0, borderRadius: "inherit",
        background: `color-mix(in srgb, var(--panel) ${pill ? 97 : 88}%, transparent)`, backdropFilter: "blur(10px) saturate(1.15)" }} />
      <div className="isle-reads" style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10,
        height: settings.layout === "compact" ? 34 : 40, padding: "0 12px" }}>
        {h.search && <span className="ma-cs-btn"><Search size={13} strokeWidth={2} aria-hidden /></span>}
        <span className="ma-viewsw">
          <button type="button" aria-pressed className="caps">Chat</button>
          <button type="button" className="caps">Agents 2</button>
          <button type="button" className="caps">Tickets 3/5<i aria-hidden className="vs-prog" style={{ "--p": "60%" } as CSSProperties} /></button>
        </span>
      </div>
    </div>
  );
}

/** The typeface menu: every face set in itself, grouped by kind in two
 *  columns. A face under the pointer or the keyboard goes to onHover (the
 *  preview shows it); a click picks it. */
function FaceMenu({ value, theme, onPick, onHover }: {
  value: string;
  theme: ThemeKey;
  onPick: (key: string) => void;
  onHover: (key: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shut = (refocus?: boolean) => {
    setOpen(false);
    onHover(null);
    if (refocus) box.current?.querySelector<HTMLElement>(".tp-pick")?.focus();
  };
  useEffect(() => {
    if (!open) return;
    // Start on the picked face, and bring the list into the pane: TYPE is the
    // page's last section, so the menu opens below the fold.
    const menu = box.current?.querySelector(".tp-menu");
    menu?.querySelector<HTMLElement>("[aria-selected=true]")?.focus({ preventScroll: true });
    menu?.scrollIntoView({ block: "nearest" });
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) shut(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const own = FAMILY_FACE[family(theme)];
  const row = (f: (typeof FONTS)[number]) => (
    <button key={f.key} type="button" role="option" aria-selected={f.key === value} className="tp-row"
      style={{ fontFamily: faceStack(f.key, theme) }}
      onMouseEnter={() => onHover(f.key)} onFocus={() => onHover(f.key)}
      onClick={() => { onPick(f.key); shut(true); }}>
      <span className="tp-name">{f.label}</span>
      {!f.key && <small>{own}</small>}
      <span className="tp-ck">{f.key === value ? "✓" : ""}</span>
    </button>
  );
  const kind = (k: string) => FONTS.filter((f) => f.key && faceKind(f.stack) === k).map(row);
  const cur = FONTS.find((f) => f.key === value) ?? FONTS[0];
  return (
    <div ref={box} style={{ position: "relative" }}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") { e.stopPropagation(); shut(true); }   // the menu, not the dialog
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=option]")];
          const i = rows.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
          rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
        }
      }}
      // Tabbing out shuts it; a click elsewhere is the pointerdown above.
      onBlur={(e) => { if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) shut(); }}>
      <button type="button" className="tp-pick" aria-haspopup="listbox" aria-expanded={open} data-open={open || undefined}
        onClick={() => (open ? shut() : setOpen(true))}>
        <span className="tp-aa" style={{ fontFamily: faceStack(value, theme) }}>Aa</span>
        <span className="tp-name" style={{ fontFamily: faceStack(value, theme) }}>{cur.label}</span>
        {!value && <small>{own}</small>}
        <span className="tp-car">▾</span>
      </button>
      {open && (
        <div className="tp-menu" role="listbox" aria-label="Typeface" onMouseLeave={() => onHover(null)}>
          <div><div className="tp-gh">Follow the theme</div>{row(FONTS[0])}<div className="tp-gh">Sans</div>{kind("Sans")}</div>
          <div><div className="tp-gh">Serif</div>{kind("Serif")}<div className="tp-gh">Mono</div>{kind("Mono")}</div>
        </div>
      )}
    </div>
  );
}

/** THE TYPE section (drafts/type-settings, C · TWO MENUS): a strip of your
 *  chat at actual size over the typeface menu and a size stepper. The dialog
 *  never shows a size itself (it is fixed-size in every family), so the strip
 *  is where a size is judged; a face can be judged there before it is picked. */
function TypePicker({ settings, autoBase, onPatch }: {
  settings: HudSettings;
  autoBase: number;
  onPatch: (patch: Partial<HudSettings>) => void;
}) {
  const voice = useVoice();
  const [hover, setHover] = useState<string | null>(null);
  const face = hover ?? settings.font;
  const trying = hover !== null && hover !== settings.font;
  const size = settings.baseFont || autoBase;
  const steps = BASE_FONTS.filter((n) => n > 0);
  const up = steps.find((n) => n > size) ?? size;
  const down = [...steps].reverse().find((n) => n < size) ?? size;
  const name = face ? FONTS.find((f) => f.key === face)?.label : `Theme · ${FAMILY_FACE[family(settings.theme)]}`;
  return (
    <div style={CARD}>
      <div className="tp-bar">
        <span className="set-key" style={KEY_TX}>{voice("PREVIEW")}</span>
        <span className="set-desc" style={{ color: "var(--txd)" }}>{trying ? "previewing · click to use" : "actual size"}</span>
        <span className="tp-tag" data-trying={trying || undefined}>{name} · {settings.baseFont ? "" : "Auto "}{size}px</span>
      </div>
      <TypePreview stack={faceStack(face, settings.theme)} size={size} settings={settings} />
      <div style={LINE}>
        <Cell label="TYPEFACE" grow="2 1 240px">
          <FaceMenu value={settings.font} theme={settings.theme} onPick={(font) => onPatch({ font })} onHover={setHover} />
        </Cell>
        <Cell label="SIZE" grow="1 1 200px">
          <div className="tp-step" role="group" aria-label="Size">
            <button type="button" className="tp-auto" aria-pressed={!settings.baseFont}
              title={`follows the window — ${autoBase}px on this one`} onClick={() => onPatch({ baseFont: 0 })}>Auto</button>
            <button type="button" aria-label="Smaller" disabled={down === size} onClick={() => onPatch({ baseFont: down })}>−</button>
            <span className="tp-val">{size}<small>px</small></span>
            <button type="button" aria-label="Bigger" disabled={up === size} onClick={() => onPatch({ baseFont: up })}>+</button>
          </div>
        </Cell>
      </div>
    </div>
  );
}

/** What the bridge's own checkout is running, and the pull-and-restart button. */
function UpdatePanel({ onFeed }: { onFeed: Feed }) {
  const info: UpdateInfo | null = useQuery(rail.update()).data ?? null;

  return (
    <div style={CARD}>
      <Row first label="BRANCH">
        <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t11)", color: "var(--tx)" }}>
          {info ? `⎇ ${info.branch || "—"}` : "…"}
        </span>
      </Row>
      <Row label="UPSTREAM">
        <span style={{ fontSize: "var(--t105)", color: info && info.behind > 0 ? "var(--warn)" : "var(--ok)" }}>
          {!info ? "…" : info.behind > 0 ? `${info.behind} COMMIT${info.behind === 1 ? "" : "S"} BEHIND` : "UP TO DATE"}
        </span>
      </Row>
      {info && info.dirty > 0 && (
        <Row label="WORKING TREE">
          <span style={{ fontSize: "var(--t105)", color: "var(--warn)" }}>{changedCount(info).text.toUpperCase()} UNCOMMITTED</span>
        </Row>
      )}
      <Row
        label="RESTART"
        info="The bridge runs the code it launched with. Anything already on disk — an edit, a setting that says it waits for a restart — takes effect on the next boot, and this is that boot without pulling anything."
      >
        <button onClick={() => void restartBridge()}
          style={{ appearance: "none", cursor: "pointer", border: "1px solid color-mix(in srgb, var(--warn) 35%, transparent)", background: "transparent", color: "var(--warn)", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "6px 12px", flex: "none" }}>
          RESTART BRIDGE
        </button>
      </Row>
      {info && info.behind > 0 && (
        <div style={{ marginTop: 12, display: "flex" }}>
          <UpdateButton onFeed={onFeed} />
        </div>
      )}
    </div>
  );
}

// ---- ACCOUNTS ---------------------------------------------------------------
// Multiple Claude logins + what happens when one hits its usage limit. Each
// account is a CLAUDE_CONFIG_DIR profile, so adding one means logging in with
// `claude /login` in a terminal first — we only snapshot what's on disk.

const POLICY_OPTS: { label: string; value: string }[] = [
  { label: "ASK", value: "ask" },
  { label: "AUTO", value: "auto" },
  { label: "WAIT", value: "wait" },
];

const POLICY_BLURB: Record<string, string> = {
  ask: "Offer the choices (other account · wait) and stay parked until you pick.",
  auto: "Move to the first login down the Auto-switch order with room, and report which one it landed on. Logins out of Auto-switch are only offered to you.",
  wait: "Only wait for the window to reset — the behaviour before the ladder existed.",
};

/** One setting's control, picked by its type. Text fields commit on blur or
 *  Enter rather than per keystroke, so a half-typed port never reaches the
 *  bridge. A secret shows its mask as the placeholder and only submits what you
 *  actually type — clearing it is what RESET is for. */
function EnvField({ s, busy, onSave }: {
  s: EnvSetting;
  busy: boolean;
  onSave: (v: string | number | boolean) => void;
}) {
  const secret = s.type === "secret";
  const [draft, setDraft] = useState(secret ? "" : String(s.value ?? ""));
  // The server answers with the whole list after every save, so a row can change
  // under a field that isn't being edited — follow it.
  useEffect(() => setDraft(secret ? "" : String(s.value ?? "")), [s.value, secret]);

  if (s.type === "bool")
    return <Switch on={!!s.value} onClick={() => (busy ? null : onSave(!s.value))} />;

  if (s.type === "enum")
    return (
      <select
        value={String(s.value ?? "")}
        disabled={busy}
        onChange={(e) => onSave(e.target.value)}
        style={{ ...field, maxWidth: 190 }}
      >
        {(s.choices ?? []).map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    );

  const commit = () => {
    if (secret ? !draft : draft === String(s.value ?? "")) return;
    onSave(draft);
  };
  return (
    <input
      value={draft}
      disabled={busy}
      spellCheck={false}
      inputMode={s.type === "int" ? "numeric" : undefined}
      placeholder={secret ? String(s.value || "not set") : s.placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(secret ? "" : String(s.value ?? ""));
      }}
      style={{
        ...field,
        width: s.type === "int" ? 96 : 210,
        fontFamily: "'JetBrains Mono',monospace",
        textAlign: s.type === "int" ? "right" : "left",
      }}
    />
  );
}

/** Installing the dashboard as an app, and having it there when you log in.
 *
 *  Three switches for three different machines' worth of state, which is why they
 *  live together: the browser owns the install, systemd owns whether the bridge
 *  starts itself, and a launcher — a .cmd in the Windows Startup folder under WSL,
 *  a ~/.config/autostart entry otherwise — owns whether the window comes up with it. Turning login OFF never stops the running bridge — you are
 *  almost certainly talking to it. */
// ---- MAC APP / WINDOWS APP ---------------------------------------------------
// The switches the native app owns (macos/ MacPrefs.swift, windows/ Prefs.cs),
// read and written over its message handler (lib/mac) so the app has them before
// any page has loaded. One panel; the rows that are one platform's hide on the other.
const MAC_BTN: CSSProperties = {
  appearance: "none", cursor: "pointer",
  border: "1px solid color-mix(in srgb, var(--acc) 30%, transparent)",
  background: "transparent", color: "var(--acc)",
  fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "6px 12px", flex: "none",
};

/** NOTIFY: what interrupts you, per kind of news, kept on the bridge
 *  (bridge/notices.py) because Telegram obeys the same choices; quiet hours;
 *  and this browser's own banner permission, sounds and volume. Everything
 *  lands in the bell whatever is picked here. */
const NOTIFY_ROWS: { head: string; ask?: boolean; rows: [string, string, string?][] }[] = [
  { head: "NEEDS YOU · always in the bell, pinned", ask: true, rows: [
    ["ask", "Approval or question", "a session's card, a goal that needs you, or a Rivendell run that paused for you"],
    ["rv_offer", "Rivendell offer", "a teammate's job that would run on your accounts"],
    ["account", "Login expired · limit choice"]] },
  { head: "SESSIONS", rows: [
    ["done", "Finished", "or met its goal"],
    ["failed", "Failed", "with the reason: context full, API error, killed…"],
    ["parked", "Paused by the usage limit", "it resumes on its own at the reset"],
    ["resumed", "Resumed or retrying on its own", "after a restart, a limit reset, an API error or a sign-in; a Rivendell link back"],
    ["started", "Started elsewhere", "Telegram, Rivendell, a goal's next turn"],
    ["tickets", "Parts", "a task's parts wait for Approve & build or a part of yours for Go (only these go to Telegram), a part needs a fix, or the parts stop"]] },
  { head: "RIVENDELL", rows: [
    ["rv_held", "Job held behind running work", "it starts by itself; RUN IT TOO starts it now"],
    ["rv_done", "Job done", "PR review, implementation, todolist, changelog…"],
    ["rv_brief", "Meeting brief ready", "your bridge wrote the brief of an upcoming meeting"],
    ["rv_health", "Client health scored", "a client's mood, scored nightly and after meetings"],
    ["rv_failed", "Job failed or refused"],
    ["rv_link", "Link broken · token refused"],
    ["team", "From teammates", "a session, a picture or a file a teammate sent you"]] },
  { head: "PRs", rows: [["pr", "Checks failing · changes requested"]] },
  { head: "THE BRIDGE", rows: [["bridge", "MOVE finished"], ["weekly", "Weekly report"],
    ["calls", "Laggy Osanwe call", "what went wrong and what to do, once you have left the call"],
    ["updates", "Mystical updates · what's coming, what changed", "an update waiting upstream before you pull it, what it changed after, and notes the maintainers wrote — kept in the changelog over UPDATE"]] },
];
const SOUND_OPTS = ["none", ...Object.keys(TONES)] as ("none" | ToneKey)[];
const ROUTE_OPTS = ["off", "away", "always"] as const;

/** `node`: a managed node's (SETTINGS' MACHINE menu): its prefs, read and saved there, and
 *  its Telegram; the browser rows stay this browser's. The bell's feed stays this machine's. */
function NotifyPanel({ settings, onPatch, node }: { settings: HudSettings; onPatch: (p: Partial<HudSettings>) => void; node?: string | null }) {
  const plugins = useIntegrations();   // Rivendell's rows only while it's installed
  // The bell's own read: the prefs ride with its notices. A POST invalidates it.
  const notices = node ? main.nodeNotices({ id: node }) : rail.notices();
  const noticesQ = useQuery(notices);
  const prefs: NoticePrefs | null = noticesQ.data?.prefs ?? null;
  const tg = noticesQ.data?.telegram ?? true;
  const old = !noticesQ.data && noticesQ.isError;   // a bridge started before the feed: the route 404s
  const save = (p: NoticePrefsPatch) =>
    void (node
      ? req<{ prefs: NoticePrefs }>(`/local/nodes/${encodeURIComponent(node)}/api/notices`, { method: "POST", body: { op: "prefs", patch: p } })
      : api.noticePrefs(p)).then((r) => queryClient.setQueryData<NoticesAnswer>(notices.queryKey, (d) => d && { ...d, prefs: r.prefs }),
      (e: Error) => notify("error", e.message));
  const q = prefs?.quiet;
  // Where news can reach you comes first (2026-11-06, A · CHANNELS + GRID): this
  // browser's banner, its sound, Telegram, each with its state and a way to try it.
  // What each kind of news may do is the grid under them, as before.
  const granted = settings.push && pushGranted();
  return (
    <>
      <div className="ntf-ch" data-sec="THIS BROWSER">
        <div className="ntf-chc">
          <div className="t"><Monitor size={15} strokeWidth={1.7} aria-hidden />Pop-up
            <span className="ntf-st" data-ok={granted || undefined}>{!pushSupported() ? "not here" : granted ? "allowed" : settings.push ? "blocked" : "off"}</span></div>
          <div className="s">{pushSupported() ? "the system banner, while no dashboard window has focus" : "this browser has no banners; pop-ups stay inside"}</div>
          <div className="f">
            <Switch on={settings.push} label="system banners" onClick={() => {
              if (settings.push) { onPatch({ push: false }); return; }
              // Ask only on switch-on; a denial can't be re-asked, so the
              // switch goes back off rather than sitting on and silent.
              void requestPush().then((ok) => onPatch({ push: ok }));
            }} />
            <MiniBtn disabled={!granted} onClick={() => push("Mystical", "This is how a pop-up lands.", "ntf-test")}>Test</MiniBtn>
          </div>
        </div>
        <div className="ntf-chc">
          <div className="t"><AudioLines size={15} strokeWidth={1.7} aria-hidden />Sound
            <span className="ntf-st" data-ok={settings.pushSound || undefined}>{settings.pushSound ? `${Math.round(settings.pushVolume * 100)}%` : "muted"}</span></div>
          <div className="s">each event plays the tone picked in the grid</div>
          <div className="f">
            <Switch on={settings.pushSound} label="sounds" onClick={() => {
              // Switching it on plays one — otherwise you find out how loud it
              // is at the wrong moment.
              if (!settings.pushSound) chime(settings.pushTone, settings.pushVolume);
              onPatch({ pushSound: !settings.pushSound });
            }} />
            {/* Preview when the drag ends, not on every step. */}
            <span className="ntf-vol" onPointerUp={() => chime(settings.pushTone, settings.pushVolume)}
              onKeyUp={() => chime(settings.pushTone, settings.pushVolume)}>
              <Volume value={settings.pushVolume} disabled={!settings.pushSound} onChange={(pushVolume) => onPatch({ pushVolume })} />
            </span>
          </div>
        </div>
        <div className="ntf-chc">
          <div className="t"><Send size={15} strokeWidth={1.7} aria-hidden />Telegram
            <span className="ntf-st" data-ok={(prefs && tg) || undefined}>{!prefs ? "…" : tg ? "on" : "off"}</span></div>
          {prefs && tg ? (
            <div className="s">“away” = no click or key in any dashboard for{" "}
              <select value={prefs.away_min} aria-label="away after" style={{ ...field, padding: "1px 4px", letterSpacing: 0 }}
                onChange={(e) => save({ away_min: Number(e.target.value) })}>
                {[2, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </div>
          ) : (
            <div className="s">{prefs ? "pings are off in System ▸ Telegram, so its column waits" : "reading…"}</div>
          )}
        </div>
      </div>

      {q && (
        <div className="ntf-quiet" data-sec="QUIET HOURS">
          <div className="k"><Moon size={14} strokeWidth={1.7} aria-hidden />Quiet hours</div>
          <span className="h">{q.on ? `nothing pops up, sounds or reaches Telegram${q.needs ? " but what needs you" : ""}` : "off"}</span>
          {q.on && (
            <>
              <input type="time" value={q.from} aria-label="quiet from" style={{ ...field, letterSpacing: 0 }}
                onChange={(e) => e.target.value && save({ quiet: { from: e.target.value } })} />
              <span className="h">–</span>
              <input type="time" value={q.to} aria-label="quiet to" style={{ ...field, letterSpacing: 0 }}
                onChange={(e) => e.target.value && save({ quiet: { to: e.target.value } })} />
              <button className={`ntf-needs${q.needs ? " on" : ""}`} aria-pressed={q.needs} title="an approval at 23:00 still reaches you"
                onClick={() => save({ quiet: { needs: !q.needs } })}>needs you gets through</button>
            </>
          )}
          <Switch on={q.on} label="quiet hours" onClick={() => save({ quiet: { on: !q.on } })} />
        </div>
      )}

      <Section title="WHAT INTERRUPTS YOU" top>
        {old || !prefs ? (
          <div style={{ ...CARD, fontSize: "var(--t10)", color: "var(--txd)", lineHeight: 1.6 }}>
            {old ? "This bridge started before per-event notifications. Restart it to choose them here." : "Reading…"}
          </div>
        ) : (
          <div className="ntf-mxwrap">
            <table className="ntf-mx">
              <thead><tr><th>EVENT</th><th>POP UP</th><th>SOUND</th><th>TELEGRAM</th></tr></thead>
              <tbody>
                {NOTIFY_ROWS.filter((g) => g.head !== "RIVENDELL" || plugins.rivendell).map((g) => (
                  <Fragment key={g.head}>
                    <tr className="grp"><td colSpan={4} className={g.ask ? "ask" : undefined}>{g.head}</td></tr>
                    {g.rows.map(([key, label, desc]) => {
                      const r = prefs.events[key];
                      if (!r || (key === "rv_offer" && !plugins.rivendell)) return null;
                      return (
                        <tr key={key}>
                          <td><span className="ev">{label}{desc && <small>{desc}</small>}</span></td>
                          <td><button className={`ntf-ck${r.pop ? " on" : ""}`} role="checkbox" aria-checked={r.pop} aria-label={`${label}: pop up`}
                            onClick={() => save({ events: { [key]: { pop: !r.pop } } })}>{r.pop ? "✓" : ""}</button></td>
                          <td><select value={r.sound} aria-label={`${label}: sound`} className="ntf-tone" data-none={r.sound === "none" || undefined}
                            style={{ ...field, padding: "3px 6px", letterSpacing: 0 }}
                            onChange={(e) => {
                              const sound = e.target.value as (typeof SOUND_OPTS)[number];
                              if (sound !== "none") chime(sound, settings.pushVolume);
                              save({ events: { [key]: { sound } } });
                            }}>
                            {SOUND_OPTS.map((t) => <option key={t} value={t}>{t === "none" ? "—" : TONES[t].label.toLowerCase()}</option>)}
                          </select></td>
                          <td><span className={`ntf-tg${tg ? "" : " off"}`}>
                            {ROUTE_OPTS.map((o) => (
                              <button key={o} className={r.tg === o ? `on${o === "always" ? " al" : ""}` : undefined} disabled={!tg}
                                onClick={() => save({ events: { [key]: { tg: o } } })}>{o}</button>
                            ))}
                          </span></td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
            <div className="ntf-mxnote">
              <b>Pop up</b> is a toast while a dashboard window has focus, and the system banner when none does — never both.
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

function MacPanel() {
  const mac = useMacSettings();
  const [busy, setBusy] = useState(false);
  const win = isWinApp();
  const appName = win ? "Mystical.exe" : "Mystical.app";
  const flip = (k: MacSwitch) => {
    if (!mac || busy) return;
    setBusy(true);
    void macSet(k, !mac[k]).finally(() => setBusy(false));
  };
  if (!mac) {
    return (
      <Section title={win ? "WINDOWS APP" : "MAC APP"} icon={win ? AppWindow : AppWindowMac} desc={`No answer from ${appName}.`}>
        <div style={{ ...CARD, color: "var(--txl)", fontSize: "var(--t11)", lineHeight: 1.5 }}>
          The app running this window predates these settings. Rebuild it from the{" "}
          {win ? "tray" : "menu bar"} (Rebuild App) or with <code>mystical app</code>, then reopen.
        </div>
      </Section>
    );
  }
  return (
    <>
      <Section title="WINDOW" icon={win ? AppWindow : AppWindowMac} desc="The one window, and what it says about itself.">
        <div style={CARD}>
          <Row
            first
            label="SESSION IN THE TITLE"
            desc={win
              ? "The taskbar and Alt-Tab name the open session instead of the app."
              : "Mission Control and the Window menu name the open session instead of the app."}
          >
            <Switch on={mac.titleFollowsSession} onClick={() => flip("titleFollowsSession")} />
          </Row>
          {mac.keepInDock !== undefined && (
            <Row
              label="KEEP IN DOCK"
              desc="The Dock icon stays while the window is closed, so ⌘-Tab and the Dock's Assign To Space keep working. Off: menu bar only, until you open it again."
            >
              <Switch on={mac.keepInDock} onClick={() => flip("keepInDock")} />
            </Row>
          )}
          {mac.hotkey !== undefined && (
            <Row
              label={<>Summon with <Keys k={mac.platform === "windows" ? "Win+Ctrl+A" : "Control+Ctrl+A"} /></>}
              desc="A system-wide shortcut raises the dashboard from any app, and hides it again when it's already in front."
            >
              <Switch on={mac.hotkey} onClick={() => flip("hotkey")} />
            </Row>
          )}
        </div>
      </Section>
      <Section title="PANEL" icon={Pin} desc="Who is waiting, readable from any app." top>
        <div style={CARD}>
          <Row
            first
            label="WAITING ON YOU PANEL"
            desc={`A small always-on-top list of the sessions waiting on you, ${win ? "over every window" : "on every Space"}, while the dashboard isn't in front. Click a row to open that session.`}
          >
            <Switch on={mac.floating} onClick={() => flip("floating")} />
          </Row>
        </div>
      </Section>
      <Section title="APP" icon={Package} desc="The native shell itself." top>
        <div style={CARD}>
          <Row
            first
            label="VERSION"
            desc={`${appName} ${mac.version}. A bridge update doesn't rebuild the app — REBUILD does, from the checkout, and reopens it.`}
          >
            <button onClick={macRebuild} style={MAC_BTN}>REBUILD</button>
          </Row>
          <Row
            label="SCREEN CAPTURE"
            desc={win
              ? "A session can capture your screen, or one window, through the app (windows/capture.sh). Nothing to allow — Windows needs no permission for it."
              : "A session can capture your screen, or one window, through the app (macos/capture.sh). macOS asks for Screen Recording the first time: allow Mystical in System Settings, then quit and reopen the app."}
          />
        </div>
      </Section>
    </>
  );
}

/** SYSTEM ▸ Telegram: whether this machine runs the bot and the Mini App at all (nodes.json's
 *  answer, `mystical setup` asks it too). It used to sit in NODES. */
function TelegramHereSection() {
  const nodes = useQuery(main.nodes()).data;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!nodes) return null;
  const on = nodes.self.access.telegram !== false;
  async function flip() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      queryClient.setQueryData(main.nodes().queryKey, await api.nodesAction({ action: "access", access: { telegram: !on } }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="BOT ON THIS MACHINE" icon={Send}>
      <div style={CARD}>
        <Row first label="TELEGRAM ON THIS MACHINE" desc="Its own bot and Mini App. Off on a machine another one drives: that one pings you, and the Mini App would open a public tunnel here. Takes effect at the next start.">
          <Switch on={on} onClick={() => void flip()} label="Telegram on this machine" />
        </Row>
      </div>
      {err && <div style={{ ...NOTE, color: "var(--warn)" }} role="alert">{err}</div>}
    </Section>
  );
}

/** SYSTEM ▸ Telegram: which machine answers the bot when more than one uses its token
 *  (bridge/tghold.py), and moving it either way. Nothing without a bot token. */
function TelegramHoldSection() {
  const key = setq.telegramHold();
  const st: TelegramHold | null = useQuery(key).data ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!st || st.role === "off") return null;

  async function act(action: "take" | "hand") {
    setBusy(true);
    setErr(null);
    try {
      queryClient.setQueryData(key.queryKey, await api.setTelegramHold(action));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const holding = st.role === "holding";
  const said = st.webhook
    ? "A webhook is set on this bot, so no machine can poll it. Delete it (deleteWebhook) to use the bot here."
    : holding
      ? !st.shared
        ? "Answers the bot. No other machine has used its token."
        : st.other_lately
          ? "Answers the bot. Another machine with its token stands by, and takes over if this one goes quiet."
          : "Answers the bot. Your other machine with its token hasn't been seen lately."
      : st.handing
        ? "Handed over. If no other machine answers within two minutes, this one takes the bot back."
        : !st.checked
          ? "Looking whether another machine answers the bot…"
          : "Standing by: another machine answers the bot, so this one sends nothing to Telegram. It takes over when that one goes quiet.";
  const refused = st.refused ? " That machine runs an older Mystical that keeps the bot: update it there." : "";

  return (
    <Section
      title="WHICH MACHINE"
      top
      info="Telegram gives a bot's messages to one machine at a time. With the same token on two machines, one answers and the other stands by: it sends nothing to Telegram, so no button lands on the wrong machine, and it takes over within about a minute once the first goes quiet (asleep, off or offline). /machine in Telegram hands it over from your phone."
    >
      <div style={CARD}>
        <Row first label="THIS MACHINE" desc={said + refused}>
          {holding
            ? st.shared && st.other_lately && <MiniBtn disabled={busy} onClick={() => void act("hand")}>Hand over</MiniBtn>
            : <MiniBtn disabled={busy} onClick={() => void act("take")}>Answer here</MiniBtn>}
        </Row>
      </div>
      {err && <div style={{ ...NOTE, color: "var(--bad, #ff6b6b)" }}>{err}</div>}
    </Section>
  );
}

function StartupSection() {
  const key = setq.startup();
  const st: StartupState | null = useQuery(key).data ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const canInstall = useSyncExternalStore(subscribe, canInstallNow, () => false);
  const [installed, setInstalled] = useState(isInstalled);

  // The toggles pass no profile and keep the current pin; the selector passes
  // its pick (null = back to the auto-guess).
  async function save(login: boolean, win: boolean, profile?: string | null) {
    setBusy(true);
    setErr(null);
    try {
      const pin = profile === undefined ? (st?.profile ?? null) : profile;
      queryClient.setQueryData(key.queryKey, (await api.setStartup(login, win, pin)).startup);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="STARTUP"
      top
      info="Two separate things. Installing puts the dashboard in your Start Menu as its own window, with no tab strip or address bar — that is the browser's doing and it never leaves this machine. Starting at login is the bridge's: a systemd user unit brings it up (a launchd agent on a Mac, where OPEN THE WINDOW TOO opens Mystical.app — build it with `mystical app`; on Windows and Linux it also starts a tray icon with what's waiting on you), and under WSL — where nothing runs until Windows touches the distro — a small script in the Startup folder is what wakes it. Switching login off leaves the bridge you are using alone; it only stops the next boot from starting one."
    >
      <div style={CARD}>
        <Row
          first
          label="INSTALL AS APP"
          desc={
            installed
              ? "Installed — you are running it as an app."
              : canInstall
                ? "Opens your browser's install dialog."
                : "Your browser handles this from the address bar (Chromium browsers only)."
          }
        >
          <button
            disabled={installed || !canInstall}
            onClick={() => {
              void install().then((ok) => ok && setInstalled(true));
            }}
            style={{
              appearance: "none",
              cursor: installed || !canInstall ? "default" : "pointer",
              border: "1px solid color-mix(in srgb, var(--acc) 30%, transparent)",
              background: "transparent",
              color: installed || !canInstall ? "var(--txl)" : "var(--acc)",
              fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5,
              padding: "6px 12px", flex: "none",
            }}
          >
            {installed ? "INSTALLED" : "INSTALL"}
          </button>
        </Row>

        {st && !st.supported ? (
          <Row label="START AT LOGIN" desc={st.reason ?? "Not available on this machine."} />
        ) : (
          <>
            <Row
              label="START AT LOGIN"
              desc="Brings the bridge up on its own when you sign in."
            >
              <Switch
                on={!!st?.login}
                onClick={() => !busy && st && void save(!st.login, st.window)}
              />
            </Row>
            <Row
              label="OPEN THE WINDOW TOO"
              desc={
                st?.browser
                  ? `Opens the dashboard in ${st.browser} once the bridge answers.`
                  : "Opens the dashboard once the bridge answers."
              }
            >
              <Switch
                on={!!st?.window && !!st?.login}
                onClick={() => !busy && st?.login && void save(true, !st.window)}
              />
            </Row>
            {/* Absent `profiles` = a bridge older than the selector; hide the row. */}
            {!!st?.window && !!st?.login && !!st.profiles?.length && (
              <Row
                label="AS PROFILE"
                desc="Which browser profile the window opens in. AUTO guesses the one that visits the dashboard."
              >
                <select
                  value={st.profile ?? ""}
                  disabled={busy}
                  onChange={(e) => void save(true, true, e.target.value || null)}
                  style={{ ...field, flex: "none", maxWidth: 220 }}
                >
                  <option value="">AUTO</option>
                  {st.profiles.map((p) => (
                    <option key={p.dir} value={p.dir}>
                      {p.name === p.dir ? p.dir : `${p.name} — ${p.dir}`}
                    </option>
                  ))}
                </select>
              </Row>
            )}
          </>
        )}
      </div>

      {/* A bridge that escaped its unit looks perfectly healthy — it just has
          nothing watching it any more, so it is worth saying out loud. */}
      {st?.login && !st.supervised && (
        <div style={NOTE}>
          This bridge was started by hand, so nothing restarts it if it dies. The unit takes
          over at the next boot, or now with{" "}
          <code>systemctl --user restart mystical-assistant</code>, which ends the sessions
          running here.
        </div>
      )}
      {err && <div style={{ ...NOTE, color: "var(--bad, #ff6b6b)" }}>{err}</div>}
    </Section>
  );
}

/** The rest of bridge/config.py, which until now needed a text editor and a
 *  restart to reach. Same precedence as the AI tab: what you set here beats
 *  .env, and RESET puts a row back to whatever .env said rather than to a
 *  hardcoded default — so the file stays the floor under all of this. */
function EnvPanel({ only }: { only?: string[] }) {
  const envKey = setq.env();
  const envQ = useQuery(envKey);
  const rows: EnvSetting[] | null = envQ.data?.settings ?? (envQ.isError ? [] : null);
  const [busy, setBusy] = useState<string | null>(null);
  // Which row was refused, and why. A rejection belongs beside the field that
  // caused it — at the foot of eight scrolling blocks nobody sees it.
  const [err, setErr] = useState<{ key: string; message: string } | null>(null);
  const ai = useAiFeatures();   // AI TUNING rows go with the switch they tune

  async function save(key: string, value: string | number | boolean | null) {
    setBusy(key);
    setErr(null);
    try {
      queryClient.setQueryData(envKey.queryKey, { settings: (await api.setEnvSetting(key, value)).settings });
    } catch (e) {
      setErr({ key, message: e instanceof Error ? e.message : "could not save" });
    } finally {
      setBusy(null);
    }
  }

  if (rows === null) return <Placeholder icon={LoaderCircle} spin>Reading the environment registry…</Placeholder>;
  if (!rows.length)
    return <Placeholder icon={TriangleAlert}>This bridge is running a build without the settings registry. Restart it.</Placeholder>;

  const shown = rows.filter((r) => !tunesOff(r.key, ai));
  const groups = [...new Set(shown.map((r) => r.group))].filter((g) => !only || only.includes(g));
  const pending = rows.some((r) => r.source === "saved" && !r.live);

  return (
    <>
      {groups.map((g, gi) => (
        <Section
          key={g}
          title={g}
          top
          info={
            gi === 0
              ? "Everything here used to live only in .env, where only whoever deployed this bridge could reach it. A value set here is written beside the session store and layered over that file — it never rewrites it — so RESET always has somewhere to fall back to. Most apply to the next turn; the ones that bind a port, open the database or authenticate the bot say so and wait for a restart."
              : undefined
          }
        >
          <div style={CARD}>
            {shown.filter((r) => r.group === g).map((s, i) => {
              const desc = (
                <>
                  {s.hint}
                  {s.unit && <span style={{ color: "var(--txd)" }}> · {s.unit}</span>}
                  {!s.live && <span style={{ color: "var(--txd)" }}> · next start</span>}
                  {s.source === "saved" && (
                    <>
                      {" · "}
                      <button
                        onClick={() => void (busy ? null : save(s.key, null))}
                        style={{
                          appearance: "none", cursor: "pointer", border: 0, background: "transparent",
                          color: "var(--acc)", font: "inherit", fontSize: "var(--t95)", padding: 0,
                        }}
                      >
                        RESET TO .ENV
                      </button>
                    </>
                  )}
                  {err?.key === s.key && (
                    <div style={{ color: "var(--err)", marginTop: 4 }}>{err.message}</div>
                  )}
                </>
              );
              // A long prompt needs the width of the card, so it drops under its
              // own label instead of sharing the line.
              if (s.type === "text")
                return (
                  <div
                    key={s.key}
                    style={{ marginTop: i ? 11 : 0, paddingTop: i ? 11 : 0, borderTop: i ? RULE : undefined }}
                  >
                    <Row first label={s.label} desc={desc} info={s.about} />
                    <textarea
                      defaultValue={String(s.value ?? "")}
                      key={String(s.value ?? "")}
                      disabled={busy === s.key}
                      spellCheck={false}
                      rows={5}
                      onBlur={(e) => e.target.value !== String(s.value ?? "") && void save(s.key, e.target.value)}
                      style={{ ...field, width: "100%", marginTop: 8, resize: "vertical", lineHeight: 1.6, letterSpacing: 0 }}
                    />
                  </div>
                );
              return (
                <Row key={s.key} first={!i} label={s.label} desc={desc} info={s.about}>
                  <EnvField s={s} busy={busy === s.key} onSave={(v) => void save(s.key, v)} />
                </Row>
              );
            })}
          </div>
        </Section>
      ))}
      {pending && (
        <div style={NOTE}>
          Something saved here binds a port, opens the database or authenticates the bot — it is
          stored, and the next start picks it up. PLATFORM below restarts the bridge.
        </div>
      )}
    </>
  );
}

/* INTEGRATIONS ▸ RIVENDELL — the rivendell-api connections the PR-review plugin runs
   (bridge/rivendell_instances.py). One bridge, several Rivendells: a production
   dashboard, a local one, staging later. Each is an independent websocket
   worker with its own URL, token, model and workdir; a run it makes is tagged
   with which one it came from (origin "rivendell:<name>"). What existed as one
   flat RIVENDELL_* block under SYSTEM until this became a keyed collection. */

function riToInput(c: RivendellInstance): RivendellInput {
  return {
    name: c.name, enable: c.enable, api_url: c.api_url, token: "",
    ws_url: c.ws_url, model: c.model, workdir: c.workdir,
    review_timeout: c.review_timeout, impl_timeout: c.impl_timeout,
    share_device: c.share_device,
  };
}

/** The colour + label the status pip shows for one instance's live socket. */
export function riStatusView(s?: RivendellStatus) {
  switch (s?.state) {
    case "connected": return { color: "var(--ok)", label: "CONNECTED", glow: true };
    case "connecting": return { color: "var(--warn)", label: "CONNECTING…", glow: false };
    case "error": return { color: "var(--err)", label: "DISCONNECTED", glow: false };
    case "auth_error": return { color: "var(--err)", label: "TOKEN REJECTED", glow: false };
    default: return { color: "var(--txd)", label: "OFF", glow: false };
  }
}

function InstanceForm({ initial, busy, err, onSubmit, onCancel }: {
  initial?: RivendellInstance;   // present when editing; absent for a new one
  busy: boolean;
  err: string;
  onSubmit: (v: RivendellInput) => void;
  onCancel?: () => void;
}) {
  const editing = !!initial;
  const [name, setName] = useState(initial?.name ?? "");
  const [apiUrl, setApiUrl] = useState(initial?.api_url ?? "");
  const [token, setToken] = useState("");     // blank when editing = keep stored
  const [model, setModel] = useState(initial?.model ?? "opus");
  const [workdir, setWorkdir] = useState(initial?.workdir ?? "");
  const [review, setReview] = useState(String(initial?.review_timeout ?? 3600));
  const [impl, setImpl] = useState(String(initial?.impl_timeout ?? 10800));
  const [enable, setEnable] = useState(initial?.enable ?? true);
  const [hov, setHov] = useState("");
  const hp = (k: string) => ({ onMouseEnter: () => setHov(k), onMouseLeave: () => setHov("") });

  const canSave = !!name.trim() && !!apiUrl.trim() && (editing || !!token.trim());
  const submit = () => onSubmit({
    name: name.trim(), enable, api_url: apiUrl.trim(), token: token.trim(),
    model: model.trim() || "opus", workdir: workdir.trim(),
    review_timeout: Number(review) || 3600, impl_timeout: Number(impl) || 10800,
  });
  const mono = { ...field, fontFamily: "'JetBrains Mono',monospace", letterSpacing: 0 } as CSSProperties;
  const btn = (k: string, primary: boolean): CSSProperties => ({
    appearance: "none", cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5,
    padding: "6px 12px", flex: "none",
    border: `1px solid ${primary ? "var(--acc)" : "color-mix(in srgb, var(--acc) 25%, transparent)"}`,
    background: hov === k ? "color-mix(in srgb, var(--acc) 10%, transparent)" : "transparent",
    color: primary ? "var(--txb)" : "var(--txm)", opacity: busy ? 0.6 : 1,
  });

  return (
    <div style={{ ...CARD, marginTop: 11 }}>
      <Row first label={editing ? `EDIT · ${initial!.name}` : "ADD AN INSTANCE"}
        desc={editing
          ? "A blank token keeps the one stored. Saving reconnects this instance with the new settings."
          : "Point it at a rivendell-api base URL with a token minted there (Profile ▸ Tokens, LLM capability). It runs reviews autonomously, so only add an API you own."}>
        <Switch on={enable} onClick={() => setEnable(!enable)} />
      </Row>
      <div style={LINE}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="name (e.g. production)" spellCheck={false}
          style={{ ...field, flex: "1 1 140px" }} />
        <input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="http://localhost:3001" spellCheck={false}
          style={{ ...mono, flex: "2 1 220px" }} />
      </div>
      <div style={LINE}>
        <input value={token} onChange={(e) => setToken(e.target.value)} type="password"
          placeholder={editing ? `token ${initial!.token || "set"} — blank keeps it` : "rvd_… bearer token"}
          style={{ ...mono, flex: "2 1 220px" }} />
      </div>
      <div style={LINE}>
        <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="model (opus)" spellCheck={false}
          style={{ ...field, flex: "1 1 120px" }} />
        <input value={workdir} onChange={(e) => setWorkdir(e.target.value)} placeholder="workdir (optional; falls back to BASE_PATH)" spellCheck={false}
          style={{ ...mono, flex: "2 1 220px" }} />
      </div>
      <div style={LINE}>
        <input value={review} onChange={(e) => setReview(e.target.value)} inputMode="numeric" placeholder="review timeout (s)"
          style={{ ...field, flex: "1 1 120px", textAlign: "right" }} />
        <input value={impl} onChange={(e) => setImpl(e.target.value)} inputMode="numeric" placeholder="impl timeout (s)"
          style={{ ...field, flex: "1 1 120px", textAlign: "right" }} />
        <span style={{ flex: 1 }} />
        {onCancel && <button onClick={onCancel} {...hp("cancel")} style={btn("cancel", false)}>CANCEL</button>}
        <button onClick={submit} disabled={busy || !canSave} {...hp("save")} style={btn("save", true)}>
          {busy ? "SAVING…" : editing ? "SAVE" : "ADD"}
        </button>
      </div>
      {err && <div style={{ fontSize: "var(--t95)", color: "var(--err)", marginTop: 8 }}>{err}</div>}
    </div>
  );
}

// A save, switch or remove invalidates the integrations too (lib/queries CHANGES): their summary counts instances.
function RivendellPanel() {
  const [busy, setBusy] = useState(false);
  // The socket goes up and down on its own (reconnect-forever with backoff), so the
  // read polls for the live status while the panel is open. A save/remove holds the
  // poll (busy), so it can't clobber its optimistic result mid-flight.
  const key = setq.rivendell();
  const riQ = useQuery({ ...key, refetchInterval: busy ? false : key.refetchInterval });
  const gone = !riQ.data && riQ.isError;     // an old bridge: the route 404s
  const rows: RivendellInstance[] | null = riQ.data?.instances ?? (gone ? [] : null);
  const video: VideoTools | undefined = riQ.data?.video;   // absent on a bridge older than the VIDEO JOBS row
  const setRows = (f: (p: RivendellInstance[]) => RivendellInstance[]) =>
    queryClient.setQueryData(key.queryKey, (d) => d && { ...d, instances: f(d.instances) });
  const [editing, setEditing] = useState<string | null>(() => takeSettingsFocus());   // instance id, "new", or null
  const [err, setErr] = useState("");
  const [hov, setHov] = useState("");
  const hp = (k: string) => ({ onMouseEnter: () => setHov(k), onMouseLeave: () => setHov("") });
  // TEST LINK: a ping/pong round trip on the live socket, or a re-dial of a
  // parked token (bridge/rivendell.py Worker.test_link). The row keeps the last.
  const [testing, setTesting] = useState("");
  async function test(id: string, job: boolean) {
    setTesting(id); setErr("");
    try {
      const r = await api.rivendellTest(id, job);
      setRows((p) => p.map((x) => (x.id === id ? { ...x, status: { ...x.status, last_test: r } } : x)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not test");
    } finally {
      setTesting("");
    }
  }

  const byName = (a: RivendellInstance, b: RivendellInstance) => a.name.localeCompare(b.name);
  const upsert = (inst: RivendellInstance) =>
    setRows((p) => {
      const rest = p.filter((x) => x.id !== inst.id);
      return [...rest, inst].sort(byName);
    });

  async function save(input: RivendellInput, id: string | null) {
    setBusy(true); setErr("");
    try {
      const r = id && id !== "new"
        ? await api.updateRivendell(id, input)
        : await api.addRivendell(input);
      upsert(r.instance);
      setEditing(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not save");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(inst: RivendellInstance) {
    setErr("");
    try {
      const r = await api.updateRivendell(inst.id, { ...riToInput(inst), enable: !inst.enable });
      upsert(r.instance);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not save");
    }
  }

  async function remove(id: string) {
    try {
      await api.removeRivendell(id);
      setRows((p) => p.filter((c) => c.id !== id));
      if (editing === id) setEditing(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not remove");
    }
  }

  if (rows === null) return <Placeholder icon={LoaderCircle} spin>Reading the rivendell instances…</Placeholder>;
  if (gone) return <Placeholder icon={TriangleAlert}>This bridge is running a build without the rivendell plugin. Restart it.</Placeholder>;

  const dim = { color: "var(--txd)" };
  const mono = { fontFamily: "'JetBrains Mono',monospace" };
  const missing = video ? [!video.ffmpeg && "ffmpeg", !video.whisper && "whisper-cli", !video.model && "model file"].filter(Boolean) : [];

  // Its heading — title, blurb, ⓘ — is the Rivendell card's on the INTEGRATIONS page.
  return (
    <>
      {(rows.length > 0 || video) && (
        <div style={CARD}>
          {rows.map((c, i) => {
            const sv = riStatusView(c.status);
            const st = c.status?.state ?? "off";
            const jobs = !!c.status?.features?.includes("ping");
            return (
            <Fragment key={c.id}>
              <Row first={!i}
                label={<span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span>{c.name}</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                    title={c.status?.detail || sv.label}>
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: sv.color, flex: "none",
                      boxShadow: sv.glow ? `0 0 6px ${sv.color}` : undefined }} />
                    <span style={{ fontSize: "var(--t85)", letterSpacing: 1, color: sv.color }}>{sv.label}</span>
                  </span>
                  <span style={{ ...dim, ...mono, letterSpacing: 0 }}>· {c.origin}</span>
                </span>}
                desc={
                  <>
                    <span style={mono}>{c.api_url}</span>
                    {" · "}model <span style={mono}>{c.model}</span>
                    {" · token "}<span style={mono}>{c.token || "not set"}</span>
                    {st === "connected" && c.status?.last_event_at
                      ? <> · last request {ago(c.status.last_event_at)} ago</>
                      : null}
                    {st === "error" && c.status?.detail
                      ? <div style={{ marginTop: 4, color: "var(--err)" }}>reconnecting — {c.status.detail}</div>
                      : null}
                    {st === "auth_error"
                      ? <div style={{ marginTop: 4, color: "var(--err)" }}>
                          token rejected — not reconnecting until you change it{c.status?.detail ? <> · {c.status.detail}</> : null}
                        </div>
                      : null}
                    <div style={{ marginTop: 4, ...dim }}>
                      workdir <span style={mono}>{c.workdir || "BASE_PATH"}</span>
                      {" · review "}{c.review_timeout}s · impl {c.impl_timeout}s
                    </div>
                    <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ ...dim, letterSpacing: 1.5 }}>TEST</span>
                      <span style={{ color: c.status?.last_test?.ok ? "var(--ok)" : c.status?.last_test?.ok === false ? "var(--err)" : "var(--txl)" }}>
                        {testText(c.status?.last_test)}
                        {c.status?.last_test
                          ? <span style={dim}> · {new Date(c.status.last_test.at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                          : null}
                      </span>
                      <button disabled={st === "off" || testing === c.id} onClick={() => void test(c.id, jobs)} {...hp(`ts:${c.id}`)}
                        style={{ appearance: "none", cursor: st === "off" ? "default" : "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "4px 10px", border: "1px solid color-mix(in srgb, var(--acc) 25%, transparent)", background: hov === `ts:${c.id}` ? "color-mix(in srgb, var(--acc) 8%, transparent)" : "transparent", color: "var(--txm)", opacity: st === "off" ? 0.4 : 1 }}>
                        {testing === c.id ? "TESTING…" : jobs ? "SEND TEST JOB" : "TEST LINK"}
                      </button>
                    </div>
                  </>
                }
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
                  <Switch on={c.enable} onClick={() => void toggle(c)} />
                  <button onClick={() => setEditing(editing === c.id ? null : c.id)} {...hp(`ed:${c.id}`)}
                    style={{ appearance: "none", cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "6px 12px", flex: "none", border: "1px solid color-mix(in srgb, var(--acc) 25%, transparent)", background: hov === `ed:${c.id}` ? "color-mix(in srgb, var(--acc) 8%, transparent)" : "transparent", color: "var(--txm)" }}>
                    {editing === c.id ? "CLOSE" : "EDIT"}
                  </button>
                  <button onClick={() => void remove(c.id)} {...hp(`rm:${c.id}`)}
                    style={{ appearance: "none", cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "6px 12px", flex: "none", border: "1px solid color-mix(in srgb, var(--err) 30%, transparent)", background: hov === `rm:${c.id}` ? "color-mix(in srgb, var(--err) 10%, transparent)" : "transparent", color: "var(--err)" }}>
                    REMOVE
                  </button>
                </div>
              </Row>
              {editing === c.id && (
                <InstanceForm initial={c} busy={busy} err={err}
                  onSubmit={(v) => void save(v, c.id)} onCancel={() => setEditing(null)} />
              )}
            </Fragment>
            );
          })}
          {video && (
            <Row first={!rows.length} label="VIDEO JOBS"
              desc="A client's recording, transcribed and framed on this machine: ffmpeg · whisper-cli · the model file">
              <MoveChip c={missing.length ? [`MISSING: ${missing.join(" · ")}`, "var(--err)"] : ["FOUND", "var(--ok)"]} />
            </Row>
          )}
        </div>
      )}
      {editing === "new" ? (
        <InstanceForm busy={busy} err={err}
          onSubmit={(v) => void save(v, null)} onCancel={() => setEditing(null)} />
      ) : (
        <button onClick={() => { setErr(""); setEditing("new"); }}
          {...hp("add")}
          style={{ appearance: "none", cursor: "pointer", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1.5, padding: "8px 14px", marginTop: 11, border: "1px solid var(--acc)", background: hov === "add" ? "color-mix(in srgb, var(--acc) 10%, transparent)" : "transparent", color: "var(--txb)" }}>
          + ADD AN INSTANCE
        </button>
      )}
      {err && editing === null && <div style={{ fontSize: "var(--t95)", color: "var(--err)", marginTop: 8 }}>{err}</div>}
    </>
  );
}

/* INTEGRATIONS — the bundled plugins (bridge/integrations.py). One that isn't
   installed has no tab, card, row or worker anywhere else, so this page is the
   one place it shows: a card per installed plugin with its settings inside and
   REMOVE at its head, then the rest, each with INSTALL. Titled by search's
   INDEX names, so a hit lands on the card. */
const PLUGIN_SEC: Record<string, string> = { rivendell: "RIVENDELL", design: "CLAUDE DESIGN" };
const PLUGIN_INFO: Record<string, string> = {
  rivendell: "Each instance holds a websocket open to a rivendell-api /agent endpoint and runs every request it sends with full autonomy (bypassPermissions) in its own workdir, so only connect an API you own. The token is minted in that Rivendell (Profile ▸ Tokens, LLM capability), kept beside the session store (mode 0600) and never shown again in full; revoke it there if it leaks. Runs appear in the session list tagged with the instance name. The first instance is seeded from your .env RIVENDELL_* values; edit or add more here — a save reconnects without a restart.",
};
// AVAILABLE's cards: a chip each; the words are what the registry says.
const OFFERS: { id: string; chip: string; color: string }[] = [
  { id: "rivendell", chip: "RV", color: "var(--ok)" },
  { id: "design", chip: "CD", color: "var(--warn)" },
];

function IntegrationsPanel() {
  const key = setq.integrations();
  const intQ = useQuery(key);
  const list: Integration[] | null = intQ.data?.plugins ?? null;
  // why the list can't be read; "not found" is a bridge from before integrations
  const down = !list && intQ.error ? intQ.error.message || "could not read the integrations" : "";
  const [busy, setBusy] = useState("");   // the plugin being installed or removed
  const [err, setErr] = useState<{ id: string; msg: string } | null>(null);   // shown on the card it belongs to
  const [open, setOpen] = useState<string | null>("rivendell");   // the one row whose settings are showing


  async function set(id: string, action: "install" | "remove") {
    setBusy(id); setErr(null);
    try {
      // The answer goes to the shared query, so the tabs and buttons a plugin brings
      // appear or leave in the same frame.
      queryClient.setQueryData(key.queryKey, { plugins: (await api.setIntegration(id, action)).plugins });
    } catch (e) {
      // A refused REMOVE (a Rivendell run in flight) is a 409 that says why.
      setErr({ id, msg: e instanceof Error ? e.message : `could not ${action}` });
    } finally {
      setBusy("");
    }
  }

  async function remove(p: Integration) {
    if (await askConfirm(`Remove ${p.label}? Its tabs, buttons and worker go; its connections stay on disk, so installing it again restores them.`, { ok: "Remove" }))
      await set(p.id, "remove");
  }

  if (down === "not found")
    return <Placeholder icon={TriangleAlert}>This bridge is running code from before integrations. Restart it to install or remove one.</Placeholder>;
  if (down) return <Placeholder icon={TriangleAlert}>{down}</Placeholder>;
  if (!list) return <Placeholder icon={LoaderCircle} spin>Reading the integrations…</Placeholder>;

  const installed = list.filter((p) => p.installed);
  const offers = OFFERS.filter((o) => list.some((p) => p.id === o.id && !p.installed));
  const errLine = (id: string) => (err?.id === id ? <div style={{ color: "var(--err)", marginTop: 4 }}>{err.msg}</div> : undefined);

  // CONNECTED as one list (2026-11-06, A · CONNECTED LIST): a row per integration
  // saying where it stands; Configure opens its own panel in place, one at a time.
  // Rivendell starts open, so a deep link to one of its instances still lands.
  const rows: { id: string; chip: string; color: string; name: string; line: string; body: ReactNode; plugin?: Integration }[] = [];
  for (const p of installed) {
    const offer = OFFERS.find((o) => o.id === p.id);
    rows.push({
      id: p.id, chip: offer?.chip ?? p.label.slice(0, 2).toUpperCase(), color: offer?.color ?? "var(--acc)", name: p.label,
      line: p.summary, plugin: p,
      body: p.id === "rivendell" ? <RivendellPanel />
        : p.id === "design" ? <div className="int-note">Adds a Design system row to each repo in SETTINGS ▸ Projects (link · pull · sync), the composer's DESIGN button and the project menu's Design system.</div>
        : <div className="int-note">{p.blurb}</div>,
    });
    // Device runs ride on Rivendell (teammates there ask for them), so they list beside it.
    if (p.id === "rivendell")
      rows.push({ id: "devices", chip: "DR", color: "var(--info, var(--acc))", name: "Device runs",
        line: "teammates' iOS runs on this device", body: <DeviceRunsPanel /> });
  }

  return (
    <>
      <Section title="CONNECTED" desc={`${rows.length} here, each with its own settings.`}>
        <div className="int-list">
          {rows.map((r) => (
            <div key={r.id} className="int-item" data-sec={r.plugin ? (PLUGIN_SEC[r.id] ?? undefined) : undefined}>
              <div className="int-row">
                <span className="int-chip" aria-hidden style={{ color: r.color, background: `color-mix(in oklab, ${r.color} 16%, var(--panel))` }}>{r.chip}</span>
                <div className="int-who">
                  <b>{r.name}</b>
                  <span><i className="int-dot" aria-hidden />{r.line}</span>
                </div>
                <button className="int-cfg" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}Configure
                </button>
              </div>
              {open === r.id && (
                <div className="int-exp">
                  {r.body}
                  {r.plugin && (
                    <div className="int-foot">
                      {errLine(r.id) ?? <span />}
                      <MiniBtn danger disabled={!!busy} onClick={() => void remove(r.plugin!)} title={`Remove ${r.name}`}>Remove {r.name}</MiniBtn>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          {rows.length === 0 && <div className="int-note" style={{ padding: "14px 16px" }}>Nothing installed yet.</div>}
        </div>
      </Section>
      <Section title="AVAILABLE" top
        desc={offers.length ? "Install one to connect it. Nothing is downloaded; the code is already here, switched off." : "Everything that ships with Mystical is installed."}>
        {offers.length > 0 && (
          // .aim scopes the card tokens (--l, --l2, --f) the aim-* classes read.
          <div className="aim aim-xgrid">
            {offers.map((o) => {
              const p = list.find((x) => x.id === o.id)!;
              const name = p.label;
              return (
                <div key={o.chip} className="aim-x" data-busy={busy === o.id || undefined}
                  style={{ border: "1px dashed var(--line2)", background: "transparent" }}>
                  <div className="aim-xhd">
                    <span className="aim-xic" aria-hidden
                      style={{ color: o.color, background: `color-mix(in oklab, ${o.color} 16%, var(--panel))`, fontSize: 10, fontWeight: 600 }}>
                      {o.chip}
                    </span>
                    <b>{name}</b>
                  </div>
                  <div className="aim-xhint">{p.blurb}</div>
                  {err?.id === o.id && <div className="aim-xerr">{err.msg}</div>}
                  <div className="aim-xfoot">
                    <span>{p.needs}</span>
                    <span style={{ flex: 1 }} />
                    <button type="button" className="aim-xbtn" disabled={!!busy} aria-label={`Install ${name}`}
                      onClick={() => void set(o.id, "install")} style={{ border: "1px solid var(--acc)", color: "var(--txb)" }}>
                      Install
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </>
  );
}

/* MCP — every server this machine can reach, and the four things you actually
   do to one: add it, drop it, sign in again when its token expires, or forget
   the token entirely. `claude mcp` runs all of it, so what shows here is what a
   terminal shows, and an add from this panel is byte-identical to one typed.

   Which servers a *session* switches on is a different question, and stays in
   the TOOLS modal beside the built-in tools it belongs with. This tab is about
   what exists on the machine at all. */
const REMOTE = /\((HTTP|SSE)\)\s*$/i;   // a stdio server has no OAuth to renew

export function McpPanel() {
  const [busy, setBusy] = useState("");            // the row mid-action, if any
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Authorization in flight: the CLI is parked on its "paste the redirect URL"
  // prompt under a pty, waiting for what the browser hands back.
  const [login, setLogin] = useState<{ name: string; url: string } | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [transport, setTransport] = useState("http");
  const [scope, setScope] = useState("user");

  // The CLI runs its own localhost callback listener, so a browser on this
  // machine usually finishes the flow with nothing pasted back. Poll for that
  // while a sign-in waits, or the panel keeps asking for a code that already arrived.
  const key = setq.mcp();
  const mcpQ = useQuery({ ...key, refetchInterval: login ? key.refetchInterval : false });
  const info: McpInfo | null = mcpQ.data ?? null;
  // The client can be newer than the bridge: a dashboard built from this commit
  // against a process that started before it gets a 404 here, not a panel.
  const stale = !info && !!mcpQ.error?.message.includes("404");
  const setInfo = (f: (i: McpInfo) => McpInfo) => queryClient.setQueryData(key.queryKey, (i) => i && f(i));
  useEffect(() => {
    const r = mcpQ.data;
    if (r) setLogin(r.pending?.url ? { name: r.pending.name, url: r.pending.url } : null);
  }, [mcpQ.data]);
  // REFRESH pays for a fresh health check (seconds); the rest read the bridge's 5-minute cache.
  const load = (refresh = false) => {
    if (!refresh) return reread(key.queryKey);
    setChecking(true);
    return api.mcp(true).then((r) => queryClient.setQueryData(key.queryKey, r), () => {}).finally(() => setChecking(false));
  };

  async function act(action: string, server: string, extra?: Record<string, unknown>) {
    setBusy(server);
    setErr(null);
    try {
      const r = await api.mcpAction(action, server, extra);
      if (r.servers) setInfo((i) => ({ ...i, servers: r.servers! }));
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "failed");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function startLogin(server: string) {
    setBusy(server);
    setErr(null);
    try {
      const r = await api.mcpAction("login_begin", server);
      if (r.url) {
        setLogin({ name: server, url: r.url });
        window.open(r.url, "_blank", "noopener");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not start authorization");
    } finally {
      setBusy("");
    }
  }

  async function addServer() {
    if (!name.trim() || !target.trim()) return;
    setBusy("+");
    setErr(null);
    try {
      const r = await api.mcpAction("add", name.trim(), { target: target.trim(), transport, scope });
      if (r.servers) setInfo((i) => ({ ...i, servers: r.servers! }));
      setName("");
      setTarget("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not add it");
    } finally {
      setBusy("");
    }
  }

  const servers = info?.servers ?? [];
  const live = servers.filter((s) => s.ok).length;

  return (
    <>
      <Section
        title="MCP SERVERS"
        info={
          <>
            The servers <span style={{ color: "var(--txd)" }}>claude mcp list</span> knows about,
            health-checked. NEEDS AUTH means the server is configured but its token expired or was
            never granted — AUTH opens its authorization page, and the sign-in usually completes
            the moment the browser lands back on this machine. A plugin&apos;s servers arrive with
            the plugin, so they&apos;re removed under SKILLS above, not here. Every server on costs
            context in each session that has it switched on; that switch lives in TOOLS.
          </>
        }
      >
        <div style={CARD}>
          <div style={{ ...KV, marginBottom: servers.length ? 12 : 0 }}>
            <span style={KEY_TX}>
              {stale ? "NEEDS A RESTART" : info === null ? "READING…" : `${live}/${servers.length} CONNECTED`}
            </span>
            <MiniBtn disabled={checking || stale} onClick={() => void load(true)}>
              {checking ? "CHECKING…" : "REFRESH"}
            </MiniBtn>
          </div>

          {stale && (
            <div style={{ fontSize: "var(--t105)", color: "var(--txl)" }}>
              the bridge needs a restart before it can answer this
            </div>
          )}
          {!stale && info !== null && servers.length === 0 && (
            <div style={{ fontSize: "var(--t105)", color: "var(--txl)" }}>
              No MCP servers configured. Add one below.
            </div>
          )}

          {servers.map((s, i) => {
            const remote = !s.target || REMOTE.test(s.target);
            const plugin = s.name.startsWith("plugin:");
            const working = busy === s.name;
            return (
              <div
                key={s.name}
                style={{ ...ROW, marginTop: i ? 9 : 0, opacity: working ? 0.5 : 1 }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    flex: "none",
                    background: s.ok ? "var(--ok)" : s.status.startsWith("!") ? "var(--warn)" : "var(--err)",
                  }}
                />
                <span
                  style={{
                    fontSize: "var(--t11)",
                    color: s.ok ? "var(--tx)" : "var(--txb)",
                    flex: "none",
                    maxWidth: "42%",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={s.name}
                >
                  {plugin ? s.name.slice("plugin:".length) : s.name}
                </span>
                {/* Healthy: what it connects to, which is what identifies it.
                    Unhealthy: why — calendly's registration error is the whole
                    reason you opened this tab. */}
                <span
                  style={{
                    fontSize: "var(--t95)",
                    color: s.ok ? "var(--txd)" : s.status.startsWith("!") ? "var(--warn)" : "var(--err)",
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={s.ok ? s.target : s.status}
                >
                  {s.ok ? s.target : s.status}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
                  {/* Says why there is no REMOVE here: the plugin owns it. */}
                  {plugin && <span style={{ ...CAPTION, width: "auto" }}>PLUGIN</span>}
                  {remote && (
                    <MiniBtn disabled={!!busy || !!login} onClick={() => void startLogin(s.name)}>
                      {s.ok ? "RE-AUTH" : "AUTH"}
                    </MiniBtn>
                  )}
                  {remote && s.ok && (
                    <MiniBtn
                      disabled={!!busy}
                      title="forget this machine's stored credentials for the server"
                      onClick={() => void act("logout", s.name)}
                    >
                      LOGOUT
                    </MiniBtn>
                  )}
                  {!plugin && (
                    <MiniBtn disabled={!!busy} danger onClick={() => void act("remove", s.name)}>
                      REMOVE
                    </MiniBtn>
                  )}
                </span>
              </div>
            );
          })}

          {login && (
            <LoginFlow
              url={login.url}
              placeholder="paste the redirect URL here"
              steps={
                <>
                  Authorizing <span style={{ color: "var(--tx)" }}>{login.name}</span> — the page
                  should already be open.{" "}
                  <a href={login.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--acc)" }}>
                    open it again
                  </a>
                  <br />
                  It usually finishes on its own. If the browser can&apos;t reach this machine, copy
                  the URL it lands on and paste it here:
                </>
              }
              onSubmit={(url) => api.mcpAction("login_submit", login.name, { url })}
              onDone={() => {
                setLogin(null);
                void load();
              }}
              onCancel={() => {
                void api.mcpAction("login_cancel").catch(() => {});
                setLogin(null);
                void load();
              }}
            />
          )}
          {err && <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 10 }}>{err}</div>}
        </div>
      </Section>

      <Section
        title="ADD A SERVER"
        top
        info={
          <>
            HTTP and SSE take a URL and authorize in the browser; STDIO takes a command line the
            bridge runs locally. USER scope makes it available in every project on this machine,
            PROJECT writes it to the project&apos;s{" "}
            <span style={{ color: "var(--txd)" }}>.mcp.json</span>, LOCAL keeps it to you here. A
            server that needs API keys or auth headers has to be added with{" "}
            <span style={{ color: "var(--txd)" }}>claude mcp add-json</span> in a terminal.
          </>
        }
      >
        <div style={CARD}>
          <div style={{ ...LINE, marginTop: 0 }}>
            <Cell label="KIND" grow="1 1 200px">
              <Segmented
                options={(info?.transports ?? ["http", "sse", "stdio"]).map((t) => ({
                  label: t.toUpperCase(),
                  value: t,
                }))}
                value={transport}
                onPick={setTransport}
              />
            </Cell>
            <Cell label="SCOPE" grow="1 1 200px">
              <Segmented
                options={(info?.scopes ?? ["user", "local", "project"]).map((sc) => ({
                  label: sc.toUpperCase(),
                  value: sc,
                }))}
                value={scope}
                onPick={setScope}
              />
            </Cell>
          </div>
          <div style={{ ...ROW, gap: 8 }}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="name"
              style={{ ...FIELD, flex: "none", width: 130 }}
            />
            <input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void addServer()}
              placeholder={transport === "stdio" ? "npx -y some-mcp-server" : "https://mcp.example.com/mcp"}
              style={FIELD}
            />
            <MiniBtn disabled={!!busy || stale} onClick={() => void addServer()}>
              {busy === "+" ? "…" : "ADD"}
            </MiniBtn>
          </div>
        </div>
      </Section>
    </>
  );
}

const CODE: CSSProperties = {
  fontFamily: "'JetBrains Mono',monospace",
  fontSize: "var(--t95)",
  color: "var(--tx)",
  background: "var(--panel3)",
  padding: "1px 5px",
};

const FIELD: CSSProperties = {
  flex: 1,
  minWidth: 0,
  background: "var(--panel3)",
  border: "1px solid color-mix(in srgb, var(--acc) 22%, transparent)",
  outline: "none",
  color: "var(--txb)",
  fontFamily: "inherit",
  fontSize: "var(--t11)",
  padding: "6px 8px",
};

/** The paste-the-code half of a sign-in: the link is already open in a tab. */
function LoginFlow({
  url,
  onSubmit,
  onDone,
  onCancel,
  steps,
  placeholder = "paste the code here",
}: {
  url: string;
  onSubmit: (code: string) => Promise<unknown>;
  onDone: () => void;
  onCancel: () => void;
  /** What the user has to do, in their words — an account sign-in and an MCP
   *  authorization differ only in this and the placeholder. */
  steps?: ReactNode;
  placeholder?: string;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    if (!code.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(code.trim());
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "sign-in failed");
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 13, borderTop: "1px solid color-mix(in srgb, var(--acc) 12%, transparent)", paddingTop: 12 }}>
      <div style={{ fontSize: "var(--t105)", color: "var(--txl)", lineHeight: 1.7 }}>
        {steps ?? (
          <>
            1 · Sign in as the account you want to add —{" "}
            <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--acc)" }}>
              open the sign-in page
            </a>
            <br />2 · Paste the code it gives you back:
          </>
        )}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <input
          value={code}
          autoFocus
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()}
          placeholder={placeholder}
          style={err ? { ...FIELD, border: "1px solid var(--err)" } : FIELD}
        />
        <MiniBtn disabled={busy} onClick={() => void submit()}>
          {busy ? "…" : "CONNECT"}
        </MiniBtn>
        <MiniBtn disabled={busy} danger onClick={onCancel}>
          CANCEL
        </MiniBtn>
      </div>
      {err && <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 8 }}>{err}</div>}
    </div>
  );
}

type TestState = { busy: true } | { ok: true; n: number } | { ok: false; error: string };

function copyText(text: string) {
  void navigator.clipboard?.writeText(text)
    .then(() => notify("info", "Copied."), () => notify("error", "Clipboard refused the copy."));
}

/** The vetted non-Claude agents (bridge/acp_agents.py PRESETS): installed or
 *  not, the accounts each runs under, and a TEST per account. A pasted key goes
 *  to the bridge in a POST body and is dropped here once saved: the list only
 *  ever holds the masked form the bridge sends back. */
function AgentsSection({ profileRows, onChanged, signIn }: {
  profileRows?: (agentId: string) => ReactNode;
  /** Opened to sign an agent in (a SIGNED OUT turn's button, its notice):
   *  that agent's card scrolls in and starts LOG IN on the account named, else
   *  on the one last seen signed out, else the machine login. */
  signIn?: { agent: string; account?: string } | null;
  /** An account, login or TEST changed what the agents offer: the profile
   *  editor keeps its own copy of this list and must re-read it. */
  onChanged?: (info: AcpAgentsInfo) => void;
}) {
  const key = main.acpAgents();
  const agentsQ = useQuery(key);
  const info = agentsQ.data ?? null;
  const gone = agentsQ.error?.message === "not found"; // a bridge older than agents (404)
  const err = agentsQ.error && !gone ? agentsQ.error.message : null;
  const load = () => reread(key.queryKey);
  // The first answer isn't a change: the page reads the profiles itself as it opens.
  const seen = useRef<AcpAgentsInfo | null>(null);
  useEffect(() => {
    if (!info) return;
    setAgentLabels(info.presets);
    if (seen.current) onChanged?.(info);
    seen.current = info;
  }, [info]); // eslint-disable-line react-hooks/exhaustive-deps

  const note = (
    <div style={NOTE}>
      Only vetted agents are offered. Logins happen in each CLI&apos;s own sign-in (LOG IN runs it here and shows its link and code); the bridge stores only API keys you paste here.
    </div>
  );
  if (gone) return <div style={CARD}><div style={KEY_TX}>Restart the bridge to use other agents.</div></div>;
  if (!info) {
    return (
      <div style={CARD}>
        {err ? <div style={{ fontSize: "var(--t10)", color: "var(--warn)" }}>Couldn&apos;t load agents — {err}</div>
          : <div style={KEY_TX}>LOADING…</div>}
      </div>
    );
  }
  return (
    <>
      {info.presets.map((p) => (
        <div key={p.id} className="aim-card">
          <div className="aim-agent">
            <AgentRow p={p} first accounts={info.accounts.filter((a) => a.agent === p.id)} onChanged={() => void load()}
              options={info.options} signIn={signIn?.agent === p.id ? signIn : null} />
          </div>
          {profileRows?.(p.id)}
        </div>
      ))}
      {note}
    </>
  );
}

/** One preset: install state, its accounts with TEST and ✕, and the forms that
 *  add a key or a separate login. */
function AgentRow({ p, first, accounts, onChanged, options, signIn }: {
  p: AcpPreset;
  first: boolean;
  accounts: AcpAccount[];
  onChanged: () => void;
  options: AcpAgentsInfo["options"];
  signIn: { agent: string; account?: string } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Last seen by a TEST or a turn: true opened a session, false was told to log in.
  const signedIn = (acct: string) => options[`${p.id}|${acct}`]?.signed_in;
  const [adding, setAdding] = useState<"" | "key" | "home">("");
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  // Each sign-in's state is a query: started by LOG IN, polled (a status POST) until the CLI
  // exits and its TEST is in. The machine login is account "".
  const live = (l?: AcpLogin) => !!l && (l.state === "starting" || l.state === "waiting" || l.state === "testing");
  const loginKey = (acct: string) => setq.acpLogin({ agent: p.id, account: acct });
  const accts = ["", ...accounts.map((a) => a.id)];
  const loginQs = useQueries({ queries: accts.map((acct) => ({
    ...loginKey(acct),
    queryFn: () => api.acpLogin("status", p.id, acct),
    enabled: (q: { state: { data?: AcpLogin } }) => live(q.state.data),
  })) });
  const logins: Record<string, AcpLogin> = {};
  accts.forEach((a, i) => { const d = loginQs[i].data; if (d) logins[a] = d; });
  const setLogin = (acct: string, l: AcpLogin) => queryClient.setQueryData(loginKey(acct).queryKey, l);
  const okNow = accts.filter((a) => logins[a]?.state === "ok").join();
  useEffect(() => { if (okNow) onChanged(); }, [okNow]); // eslint-disable-line react-hooks/exhaustive-deps -- its models are cached now

  async function login(acct: string) {
    setLogin(acct, { state: "starting" });
    try {
      setLogin(acct, await api.acpLogin("start", p.id, acct));
    } catch (e) {
      setLogin(acct, { state: "error", error: (e as Error).message });
    }
  }
  // Sent here to sign in: bring the card in and start that account's LOG IN, once.
  useEffect(() => {
    if (!signIn || !p.can_login) return;
    box.current?.scrollIntoView({ block: "center" });
    const homes = ["", ...accounts.filter((a) => a.kind === "home").map((a) => a.id)];
    const acct = signIn.account !== undefined && homes.includes(signIn.account) ? signIn.account
      : homes.find((a) => signedIn(a) === false) ?? "";
    if (!live(logins[acct])) void login(acct);
  }, [signIn]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancelLogin(acct: string) {
    try {
      setLogin(acct, await api.acpLogin("cancel", p.id, acct));
    } catch { /* the next poll says where it stands */ }
  }

  function open(kind: "" | "key" | "home") {
    setAdding(kind);
    setLabel("");
    setKey("");
    setErr(null);
  }
  async function create() {
    if (busy || !label.trim() || (adding === "key" && !key.trim())) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.acpAccount({
        action: "create", agent: p.id, label: label.trim(), kind: adding as "key" | "home",
        ...(adding === "key" ? { key: key.trim() } : {}),
      });
      // A new separate login is empty: sign it in right away where we can.
      const signIn = adding === "home" && p.can_login && r.account ? r.account.id : null;
      setHint(signIn ? null : r.login_hint ?? null);
      open("");          // drops the pasted key: from here on only its masked form exists
      onChanged();
      if (signIn) void login(signIn);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    setErr(null);
    try {
      await api.acpAccount({ action: "delete", id });
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function test(acct: string) {
    setTests((t) => ({ ...t, [acct]: { busy: true } }));
    let r: TestState;
    try {
      const res = await api.acpTest(p.id, acct);
      r = res.ok ? { ok: true, n: res.options?.model.length ?? 0 } : { ok: false, error: res.error ?? "failed" };
      if (res.ok) onChanged();   // its options are cached now: the pickers can list them
    } catch (e) {
      r = { ok: false, error: (e as Error).message };
    }
    setTests((t) => ({ ...t, [acct]: r }));
  }

  const meters = useQuery(main.providerUsage()).data?.providers;
  const result = (acct: string) => {
    const t = tests[acct];
    if (!t || "busy" in t) {
      // The account's own windows and credits (bridge/provider_usage), read with no turn;
      // a bridge older than that has only what its last turn reported (Codex).
      const m = meterFor(meters, p.id, acct);
      const usage = t ? null : meterLine(m) ?? agentUsageLine({ presets: [], accounts: [], options }, p.id, acct);
      return usage ? <span style={{ fontSize: "var(--t10)", color: m?.blocked ? "var(--err)" : "var(--txd)" }}
        title={m?.reason ?? "What this account has left"}>{usage}</span> : null;
    }
    return t.ok
      ? <span style={{ fontSize: "var(--t10)", color: "var(--ok)" }}>✓ {t.n} MODEL{t.n === 1 ? "" : "S"}</span>
      : <span style={{ fontSize: "var(--t10)", color: "var(--warn)" }}>✕</span>;
  };
  const why = (acct: string) => {
    const t = tests[acct];
    return t && "ok" in t && !t.ok
      ? <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 4, lineHeight: 1.6, overflowWrap: "anywhere" }}>{t.error}</div>
      : null;
  };
  const testBtn = (acct: string) => {
    const t = tests[acct];
    return (
      <MiniBtn disabled={!p.installed || (!!t && "busy" in t)} onClick={() => void test(acct)}
        title={p.installed ? "Start it once and list what it offers (up to two minutes)" : "Install it first"}>
        {t && "busy" in t ? <><LoaderCircle size={11} aria-hidden style={{ animation: "introspin 1.4s linear infinite" }} /> TESTING…</> : "TEST"}
      </MiniBtn>
    );
  };
  const loginBtn = (acct: string) => {
    const l = logins[acct];
    return live(l)
      ? <MiniBtn disabled={l!.state === "testing"} onClick={() => void cancelLogin(acct)} title="Stop this sign-in">
          {l!.state === "testing" ? <><LoaderCircle size={11} aria-hidden style={{ animation: "introspin 1.4s linear infinite" }} /> TESTING…</> : "CANCEL LOGIN"}
        </MiniBtn>
      : <MiniBtn disabled={!p.installed} onClick={() => void login(acct)}
          title={p.installed ? `Sign in with ${p.label}'s own device-code login` : "Install it first"}>
          {signedIn(acct) ? "RE-LOGIN" : "LOG IN"}
        </MiniBtn>;
  };
  const loginPanel = (acct: string) => {
    const l = logins[acct];
    if (!l || l.state === "idle" || l.state === "cancelled") return null;
    const small = { fontSize: "var(--t10)", marginTop: 6, lineHeight: 1.6, overflowWrap: "anywhere" as const };
    if (l.state === "ok") return <div style={{ ...small, color: "var(--ok)" }}>✓ SIGNED IN · {l.models ?? 0} MODEL{l.models === 1 ? "" : "S"}</div>;
    if (l.state === "error") return <div style={{ ...small, color: "var(--warn)" }}>{l.error ?? "Sign-in failed"}</div>;
    if (!l.url) return <div style={{ ...small, color: "var(--txd)" }}>{l.state === "testing" ? "Signed in — testing…" : `Starting ${p.label}'s sign-in…`}</div>;
    return (
      <div style={{ ...small, color: "var(--tx)" }}>
        Open the link on any device and approve{l.code ? <> the code <b style={{ color: "var(--txb)", letterSpacing: 2 }}>{l.code}</b></> : null}:
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}>
          <a href={l.url} target="_blank" rel="noreferrer" style={{ ...CODE, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--acc)" }}>{l.url}</a>
          <MiniBtn onClick={() => copyText(l.url!)} title="Copy the sign-in link">COPY</MiniBtn>
        </div>
      </div>
    );
  };
  const canLogin = (acct: string) => !!p.can_login && (acct === "" || accounts.some((a) => a.id === acct && a.kind === "home"));
  const line = (acct: string, name: ReactNode, extra?: ReactNode) => (
    <div key={acct || "machine"} style={{ padding: "7px 0 0 12px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
        <span style={{ fontSize: "var(--t10)", color: "var(--tx)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
        <span style={{ flex: 1 }} />
        {signedIn(acct) !== undefined && !live(logins[acct]) && (
          <span style={{ fontSize: "var(--t10)", letterSpacing: 1, color: signedIn(acct) ? "var(--ok)" : "var(--warn)" }}
            title="As the last TEST or turn on this account found it">
            {signedIn(acct) ? "SIGNED IN" : "SIGNED OUT"}
          </span>
        )}
        {result(acct)}
        {canLogin(acct) && loginBtn(acct)}
        {testBtn(acct)}
        {extra}
      </div>
      {why(acct)}
      {loginPanel(acct)}
    </div>
  );
  const input = (v: string, set: (v: string) => void, placeholder: string, secret = false) => (
    <input value={v} onChange={(e) => set(e.target.value)} placeholder={placeholder}
      type={secret ? "password" : "text"} autoComplete={secret ? "new-password" : "off"} spellCheck={false}
      onKeyDown={(e) => e.key === "Enter" && void create()} style={FIELD} />
  );

  return (
    <div ref={box} style={{ marginTop: first ? 0 : 14, paddingTop: first ? 0 : 12, borderTop: first ? undefined : RULE }}>
      <div style={KV}>
        <span style={{ fontSize: "var(--t11)", color: p.installed ? "var(--txb)" : "var(--txl)" }}>{p.label.toUpperCase()}</span>
        <span style={{ fontSize: "var(--t10)", letterSpacing: 1, color: p.installed ? "var(--ok)" : "var(--txd)" }}>
          {!p.installed ? "NOT INSTALLED" : p.fetch?.state === "running" ? "DOWNLOADING…" : p.fetch?.state === "error" ? "DOWNLOAD FAILED" : "INSTALLED"}
        </span>
      </div>
      {p.fetch?.state === "error" && p.fetch.error && (
        <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 6, lineHeight: 1.6, overflowWrap: "anywhere" }}>{p.fetch.error}</div>
      )}
      {!p.installed && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 7 }}>
          <code style={{ ...CODE, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.install}</code>
          <MiniBtn onClick={() => copyText(p.install)} title="Copy the install command">COPY</MiniBtn>
        </div>
      )}
      {!p.key_required && line("", <>MACHINE LOGIN{p.login && <span style={{ color: "var(--txd)" }}> · {p.login}</span>}</>)}
      {accounts.map((a) => line(a.id,
        <>{a.label} <span style={{ color: "var(--txd)" }}>· {a.kind === "key" ? `API KEY ${a.key ?? ""}` : "SEPARATE LOGIN"}</span></>,
        <MiniBtn danger disabled={busy} onClick={() => void remove(a.id)} title={`Remove ${a.label}`}>✕</MiniBtn>))}
      {hint && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 9 }}>
          <code style={{ ...CODE, minWidth: 0, overflowWrap: "anywhere" }}>{hint}</code>
          <MiniBtn onClick={() => copyText(hint.replace(/^.*[Rr]un once in a terminal: /, ""))} title="Copy the sign-in command">COPY</MiniBtn>
          <MiniBtn onClick={() => setHint(null)} title="Dismiss">✕</MiniBtn>
        </div>
      )}
      {adding ? (
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {input(label, setLabel, "label, e.g. work")}
          {adding === "key" && input(key, setKey, `${p.key_env} — paste the API key`, true)}
          <MiniBtn disabled={busy || !label.trim() || (adding === "key" && !key.trim())} onClick={() => void create()}>
            {busy ? "…" : "SAVE"}
          </MiniBtn>
          <MiniBtn disabled={busy} onClick={() => open("")}>CANCEL</MiniBtn>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          {p.key_env && <MiniBtn disabled={busy} onClick={() => open("key")}>+ API KEY</MiniBtn>}
          {p.home_env && !p.key_required && <MiniBtn disabled={busy} onClick={() => open("home")}>+ SEPARATE LOGIN</MiniBtn>}
        </div>
      )}
      {err && <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 8 }}>{err}</div>}
    </div>
  );
}

export function MiniBtn({
  children,
  onClick,
  disabled,
  danger,
  hot,
  title,
  primary,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** The one action the row is for — filled in the accent. */
  primary?: boolean;
  /** The one button the panel was opened for: lit, and it flashes on arrival. */
  hot?: boolean;
  /** An icon-only button has to say what it is somewhere. */
  title?: string;
}) {
  const [hov, setHov] = useState(false);
  const voice = useVoice();
  return (
    <button
      className="set-mini"
      data-danger={danger || undefined}
      data-primary={primary || undefined}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        appearance: "none",
        cursor: disabled ? "default" : "pointer",
        border: `1px solid color-mix(in srgb, ${danger ? "var(--warn)" : "var(--acc)"} ${hot || primary ? 100 : 24}%, transparent)`,
        background: primary && !disabled ? "var(--acc)" : (hov || hot) && !disabled ? `color-mix(in srgb, ${danger ? "var(--warn)" : "var(--acc)"} ${hot ? 16 : 10}%, transparent)` : "transparent",
        color: disabled ? "var(--txd)" : primary ? "var(--acc-on)" : danger ? "var(--warn)" : hot ? "var(--acc)" : "var(--tx)",
        animation: hot ? "resultflash 1.2s ease 3" : undefined,
        fontFamily: "inherit",
        fontSize: "var(--t95)",
        letterSpacing: 1,
        padding: "4px 9px",
        opacity: disabled ? 0.5 : 1,
        // Icon children would otherwise sit on the text baseline and ride high.
        display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5,
      }}
    >
      {typeof children === "string" ? voice(children) : children}
    </button>
  );
}


// ---- AI MANAGEMENT ----------------------------------------------------------
// One page for who runs a session and where: ACCOUNTS (the logins, each with
// the profiles bound to it, and the other agents), SKILLS (with the extras
// that spend model calls), MCP and DEFAULT PROFILE (and what a session gets
// without one) — four folds, all shut until you open one, each remembered per
// browser. It replaced tabs that each held a piece of the same question, and
// the sidebar's SKILLS panel. PROJECTS was a fifth fold; it is its own tab now.

/** The login list and its actions, shared by the ACCOUNTS fold and the
 *  profile editor's LOGIN picker. */
function useAccounts(onChanged: () => void) {
  const key = main.accounts();
  const accQ = useQuery(key);
  const rows: AccountInfo[] | null = accQ.data?.accounts ?? (accQ.isError ? [] : null);
  const policy = accQ.data?.default_policy ?? "ask";
  // Shown at once; its POST invalidates the accounts, so a refusal reads back.
  const setPolicy = (default_policy: string) => queryClient.setQueryData(key.queryKey, (d) => d && { ...d, default_policy });
  // The order card moves rows at once; its write reads the list back.
  const setRows = (accounts: AccountInfo[]) => queryClient.setQueryData(key.queryKey, (d) => d && { ...d, accounts });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A sign-in in flight: the CLI is parked on its "paste the code" prompt in a
  // fresh profile, waiting for what the browser hands back.
  const [login, setLogin] = useState<{ slot: number; url: string } | null>(null);
  const load = () => reread(key.queryKey);
  useEffect(() => {
    const p = accQ.data?.pending_login;
    if (p?.url) setLogin({ slot: p.slot, url: p.url });
  }, [accQ.data]);
  // One account write: busy while it runs, then the list read back, failed or
  // not, so a row the order card already moved shows what the bridge kept.
  async function write(call: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await call(); onChanged(); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); }
    finally { await load(); setBusy(false); }
  }
  const act = (action: Parameters<typeof api.accountAction>[0], slot?: number, on?: boolean) =>
    write(() => api.accountAction(action, slot, on));
  // No slot adds an account; a slot signs that one back in where it lives —
  // what an expired OAuth session needs, and what the bot's dead-login button does.
  async function startLogin(slot?: number) {
    setBusy(true); setErr(null);
    try {
      const r = await api.loginBegin(slot);
      setLogin({ slot: r.slot, url: r.url });
      window.open(r.url, "_blank", "noopener");
    } catch (e) { setErr(e instanceof Error ? e.message : "could not start the sign-in"); }
    finally { setBusy(false); }
  }
  return { rows, setRows, policy, setPolicy, busy, err, setErr, login, setLogin, load, write, act, startLogin };
}

/** The Auto-switch order (accounts.set_order): a limit moves the session to the
 *  first login down it with room. The rows on screen are the saved order, so
 *  nothing here needs a caption: a rank says where a login stands, and a login
 *  switched off drops under the dashed line at full strength (it still works; a
 *  limit only offers it to you, and only a disabled login is dimmed). A switch
 *  moves its row across the line to the place nearest it; drag, or a grip's
 *  ↑ ↓, reorders the logins above the line. */
function AutoSwitchOrder({ acc }: { acc: ReturnType<typeof useAccounts> }) {
  const rows = acc.rows ?? [];
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<{ slot: number; after: boolean } | null>(null);
  const [refocus, setRefocus] = useState<number | null>(null);
  const sorted = inAutoSwitchOrder(rows);
  const inOrder = sorted.filter((a) => a.auto_switch !== false).map((a) => a.slot);   // above the line, first choice first
  const keptOut = sorted.filter((a) => a.auto_switch === false).map((a) => a.slot);   // under it
  // React moving a row's node can drop the focus off its grip: give it back once.
  useEffect(() => {
    if (refocus === null) return;
    document.querySelector<HTMLElement>(`[data-grip="${refocus}"]`)?.focus();
    setRefocus(null);
  }, [refocus, rows]);

  // Rows move at once; the write then reads the list back. One write at a time,
  // as the row switch it replaces had: two in flight could land out of order.
  function save(nextIn: number[], nextOut: number[], flipped?: number) {
    if (acc.busy) return;
    const slots = [...nextIn, ...nextOut];
    acc.setRows(rows.map((r) => ({ ...r, order: slots.indexOf(r.slot), auto_switch: !nextOut.includes(r.slot) })));
    void acc.write(async () => {
      if (flipped !== undefined) await api.accountAction("auto_switch", flipped, nextIn.includes(flipped));
      await api.accountOrder(slots);
    });
  }
  const place = (slot: number, target: number, after: boolean) => {
    if (slot === target) return;
    const next = inOrder.filter((s) => s !== slot);
    next.splice(next.indexOf(target) + (after ? 1 : 0), 0, slot);
    save(next, keptOut);
  };
  const flip = (slot: number) => (keptOut.includes(slot)
    ? save([...inOrder, slot], keptOut.filter((s) => s !== slot), slot)
    : save(inOrder.filter((s) => s !== slot), [slot, ...keptOut], slot));

  return (
    <>
      <div className="aim-sub aim-ordhead"><b>Auto-switch order</b></div>
      <div className="aim-card">
        {sorted.map((a) => {
          const rank = inOrder.indexOf(a.slot);   // -1: kept out
          const out = rank < 0;
          const name = a.email ?? `login ${a.slot}`;
          return (
            <div key={a.slot} className="aim-ord" draggable={!out}
              data-out={out || undefined} data-line={(inOrder.length > 0 && a.slot === keptOut[0]) || undefined}
              data-disabled={a.disabled || undefined} data-drag={drag === a.slot || undefined}
              data-over={drag !== null && drag !== a.slot && over?.slot === a.slot ? (over.after ? "after" : "before") : undefined}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(a.slot)); setDrag(a.slot); }}
              onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={drag === null || out ? undefined : (e) => {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > r.top + r.height / 2;
                if (over?.slot !== a.slot || over.after !== after) setOver({ slot: a.slot, after });
              }}
              onDrop={drag === null || out ? undefined : (e) => {
                e.preventDefault();
                if (over) place(drag, over.slot, over.after);
                setDrag(null); setOver(null);
              }}>
              {out ? <span className="aim-grip" /> : (
                <button type="button" className="aim-grip" data-grip={a.slot} title="Drag, or ↑ ↓"
                  aria-label={`${name}, number ${rank + 1}. Arrow keys move it.`}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    const to = rank + (e.key === "ArrowUp" ? -1 : 1);
                    if (to < 0 || to >= inOrder.length) return;
                    setRefocus(a.slot);
                    place(a.slot, inOrder[to], to > rank);
                  }}>
                  <GripVertical size={15} />
                </button>
              )}
              <span className="aim-rank">{out ? "–" : rank + 1}</span>
              <LoginTile slot={a.slot} size={26} />
              <b>{name}</b>
              <Switch on={!out} label={`Auto-switch onto ${name}`} onClick={() => flip(a.slot)} />
            </div>
          );
        })}
      </div>
    </>
  );
}

/** A login's tile: its slot on a hue of its own. The six hues are the theme's
 *  named roles, so a login reads the same in its card, in a profile row and in
 *  a project's picker. */
const SLOT_HUES = ["var(--acc)", "var(--ask, var(--purple))", "var(--info)", "var(--ok)", "var(--warn)", "var(--purple)"];
function LoginTile({ slot, size = 34 }: { slot: number | string; size?: number }) {
  const n = Number(slot) || 1;
  return (
    <span className="aim-av" style={{ width: size, height: size, borderRadius: Math.round(size * .27), fontSize: Math.round(size * .36), background: SLOT_HUES[(n - 1) % SLOT_HUES.length] }}>
      A{n}
    </span>
  );
}

/** The 5h / wk fuel gauges of a login, from its usage windows. */
function LoginMeters({ a }: { a: AccountInfo }) {
  const tone = a.left === null ? "var(--txd)" : a.left <= 1 ? "var(--warn)" : "var(--ok)";
  const labels = windowLabels(a);
  if (!labels.length) {
    return (
      <span className="aim-usage" style={{ color: a.logged_in === false ? "var(--err)" : "var(--txd)" }}>
        {a.logged_in === false ? "Login expired" : "Usage unknown"}
      </span>
    );
  }
  return (
    <span className="aim-meters">
      {labels.map((w) => {
        // "5H 95% 0H31M" → tag, percent left, time to reset
        const m = /^(\S+)\s+(\d+)%\s*(.*)$/.exec(w);
        if (!m) return <span key={w} className="aim-usage" style={{ color: tone }}>{w}</span>;
        return (
          <span key={w} className="aim-meter" title={w}>
            <em>{m[1].toLowerCase()}</em>
            <i style={{ ["--v" as string]: `${m[2]}%`, ["--c" as string]: tone }} />
            <b style={{ color: tone }}>{m[2]}%</b>
          </span>
        );
      })}
    </span>
  );
}

/** What a profile sets, as pills: model · mode · effort · tools off. */
function ProfilePills({ p }: { p: Profile }) {
  const bits = [p.agent !== "claude" ? `◇ ${agentLabel(p.agent)}` : null, p.model.replace(/^claude-/, ""),
    p.mode.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(), p.effort, p.style, p.tools && `${p.tools.length} off`].filter(Boolean) as string[];
  return <span className="aim-pills">{bits.length ? bits.map((b) => <em key={b}>{b}</em>) : <em>defaults</em>}</span>;
}

/** The profile form — a new one or the one being edited — inline under its
 *  row. Writes go through `write` (POST /local/profiles). */
function ProfileEditor({ form, setForm, models, settings, sessionTools, logins, loginsErr, acp, loadAcp, busy, err, onSave, onCancel }: {
  form: Profile;
  setForm: (patch: Partial<Profile>) => void;
  models: { id: string; label: string }[];
  settings: HudSettings;
  sessionTools: string[];
  logins: AccountInfo[];
  loginsErr: string | null;
  acp: AcpAgentsInfo | null;
  loadAcp: () => Promise<void>;
  busy: boolean;
  err: string | null;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testErr, setTestErr] = useState<string | null>(null);
  const [styles] = useStyles(null);   // a profile isn't one folder's: Claude's and yours
  const set = setForm;
  // A value the lists no longer offer (a login since removed, a model gone
  // from the Models API) stays shown as itself, not as another row.
  const keep = (opts: { id: string; label: string }[], v: string, label = v.toUpperCase()) =>
    opts.some((o) => o.id === v) ? opts : [...opts, { id: v, label }];
  const NOT_SET = { id: "", label: "NOT SET" };
  const isAgent = form.agent !== "claude";
  // An agent's pickers: what it advertised for this account (a TEST or a turn
  // cached it), AGENT DEFAULT first. Nothing cached yet → a TEST right here.
  const cached = isAgent ? acp?.options[`${form.agent}|${form.account}`] : undefined;
  const agentRows = (list: { value: string; name: string }[] | undefined, v: string, def?: string) =>
    keep(optionRows(list, def) ?? [AGENT_DEFAULT], v);
  const hasOptions = !!(cached?.model.length || cached?.mode.length || cached?.effort.length);
  const preset = acp?.presets.find((p) => p.id === form.agent);
  async function testHere() {
    setTesting(true); setTestErr(null);
    try {
      const r = await api.acpTest(form.agent, form.account);
      if (r.ok) await loadAcp(); else setTestErr(r.error ?? "the agent didn't start");
    } catch (e) { setTestErr((e as Error).message); }
    finally { setTesting(false); }
  }
  // Picking an agent (or one of its accounts) nothing has asked yet: ask it now,
  // once per agent|account, so the pickers list its real models instead of
  // only AGENT DEFAULT. A failure (no login yet) stays shown, with TEST to retry.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const k = `${form.agent}|${form.account}`;
    // Also when only the defaults are missing (cached before they were kept), so
    // AGENT DEFAULT can name the model; the pickers stay usable meanwhile.
    if (!isAgent || !acp || (hasOptions && cached?.defaults) || testing || asked.current.has(k) || !preset?.installed) return;
    asked.current.add(k);
    void testHere();
  }, [form.agent, form.account, acp, hasOptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const warn = (text: string) => <div style={{ fontSize: "var(--t10)", color: "var(--warn)" }}>{text}</div>;
  return (
    <div className="aim-editor">
      <div className="aim-f">
        <label>Name</label>
        <input value={form.name} maxLength={32} autoFocus placeholder="name this profile"
          onChange={(e) => set({ name: e.target.value })} />
      </div>
      {/* A profile keeps its agent (the bridge refuses a change): an agent
          can't read another's history, and sessions are bound to it. */}
      <div className="aim-f">
        <label>Agent</label>
        <select value={form.agent} disabled={!!form.id} title={form.id ? "A profile keeps its agent — make a new profile for another" : undefined}
          onChange={(e) => { const agent = e.target.value; set(agent === "claude"
            ? { agent, account: "", model: settings.model, mode: settings.perm, effort: settings.effort }
            : { agent, account: "", model: "", mode: "", effort: "" }); }}>
          {keep([{ id: "claude", label: "Claude" },
            ...(acp?.presets ?? []).filter((p) => p.installed).map((p) => ({ id: p.id, label: p.label }))], form.agent, agentLabel(form.agent))
            .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      <div className="aim-f">
        <label>{isAgent ? "Account" : "Login"}</label>
        {isAgent ? (
          <select value={form.account} onChange={(e) => set({ account: e.target.value, model: "", mode: "", effort: "" })}>
            {keep([{ id: "", label: "Machine login" },
              ...(acp?.accounts ?? []).filter((a) => a.agent === form.agent)
                .map((a) => ({ id: a.id, label: `${a.label} · ${a.kind === "key" ? "API key" : "own login"}` }))], form.account)
              .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        ) : (
          <select value={form.account} onChange={(e) => set({ account: e.target.value })}>
            {keep([{ id: "", label: "Default login" },
              ...logins.map((a) => ({ id: String(a.slot), label: `A${a.slot} · ${a.email ?? "unknown"}` }))], form.account, `A${form.account}`)
              .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        )}
      </div>
      {loginsErr && !isAgent && <div className="aim-f wide">{warn(`Couldn't list the Claude logins — ${loginsErr}`)}</div>}
      {isAgent ? (
        <>
          <div className="aim-f"><label>Model</label>
            <select value={form.model} disabled={testing && !hasOptions} onChange={(e) => set({ model: e.target.value })}>{agentRows(cached?.model, form.model, cached?.defaults?.model).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
          <div className="aim-f"><label>Mode</label>
            <select value={form.mode} disabled={testing && !hasOptions} onChange={(e) => set({ mode: e.target.value })}>{agentRows(cached?.mode, form.mode, cached?.defaults?.mode).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
          <div className="aim-f"><label>Effort</label>
            <select value={form.effort} disabled={testing && !hasOptions} onChange={(e) => set({ effort: e.target.value })}>{agentRows(cached?.effort, form.effort, cached?.defaults?.effort).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
          {!hasOptions && (
            <div className="aim-f wide">
              {testing
                ? <span style={{ fontSize: "var(--t10)", color: "var(--txd)" }}>
                    <LoaderCircle size={11} aria-hidden style={{ animation: "introspin 1.4s linear infinite", verticalAlign: "-2px" }} /> Asking {preset?.label ?? agentLabel(form.agent)} which models this account has…
                  </span>
                : <MiniBtn onClick={() => void testHere()} title="Start the agent once and list its models and modes (up to two minutes)">TEST</MiniBtn>}
              {testErr && warn(preset?.can_login && /login/i.test(testErr)
                ? `This ${preset.label} account isn't signed in yet. Press LOG IN on it in the ${preset.label} card under Agents, then TEST.`
                : testErr)}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="aim-f"><label>Model</label>
            <select value={form.model} onChange={(e) => set({ model: e.target.value })}>
              {keep([NOT_SET, ...models.map((m) => ({ id: m.id, label: m.label }))], form.model).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></div>
          <div className="aim-f"><label>Permission mode</label>
            <select value={form.mode} onChange={(e) => set({ mode: e.target.value })}>
              {[NOT_SET, ...PERMS].map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></div>
          <div className="aim-f"><label>Effort</label>
            <select value={form.effort} onChange={(e) => set({ effort: e.target.value })}>
              {[NOT_SET, ...EFFORTS.filter((e) => e.id)].map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></div>
          {/* Claude Code's Output style (bridge/outputstyles.py); not set, the folder's own decides. */}
          <div className="aim-f"><label>Style</label>
            <select value={form.style ?? ""} onChange={(e) => set({ style: e.target.value })}>
              {keep([NOT_SET, ...styles.map((st) => ({ id: st.id, label: st.label }))], form.style ?? "").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></div>
        </>
      )}
      <div className="aim-f wide aim-foot">
        {/* Tool switches are Claude's --disallowedTools; another agent asks its own way.
            ON = the profile carries tool switches: its own while you edit it, the
            open session's once switched on here. OFF = null, the bridge's defaults. */}
        {!isAgent && (
          <>
            <Switch on={form.tools !== null} onClick={() => set({ tools: form.tools ? null : sessionTools })} />
            <span>Use this session's tool switches{form.tools && <em> · {form.tools.length} off</em>}</span>
          </>
        )}
        <span style={{ flex: 1 }} />
        {err && <span style={{ fontSize: "var(--t10)", color: "var(--warn)" }}>{err}</span>}
        <MiniBtn disabled={busy} onClick={onCancel}>CANCEL</MiniBtn>
        <MiniBtn disabled={busy || !form.name.trim()} onClick={onSave} primary>SAVE PROFILE</MiniBtn>
      </div>
    </div>
  );
}

/** One fold of the page: a header that opens and closes it (a rotating
 *  chevron, the count, and whatever the fold puts at its right edge), kept per
 *  fold in this browser. `secs` are the search index titles that live inside,
 *  so a hit opens the fold it scrolls to. */
const FOLDS_KEY = "hud-aim-folds";
function readFolds(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(FOLDS_KEY) || "{}") as Record<string, boolean>; } catch { return {}; }
}
function AimFold({ id, title, hint, count, right, secs, defaultOpen = false, openSec, children }: {
  id: string;
  title: string;
  hint?: ReactNode;
  count?: ReactNode;
  right?: ReactNode;
  secs: string[];
  defaultOpen?: boolean;
  openSec: string | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<boolean>(() => readFolds()[id] ?? defaultOpen);
  // Opened from outside — a search hit, or a caller that named one of the
  // tabs this page replaced — the fold opens and stays open.
  useEffect(() => { if (openSec && secs.includes(openSec)) setOpen(true); }, [openSec]);
  const toggle = () => {
    setOpen((o) => { const n = !o; try { localStorage.setItem(FOLDS_KEY, JSON.stringify({ ...readFolds(), [id]: n })); } catch { /* ignore */ } return n; });
  };
  return (
    <section className="aim-fold" data-open={open || undefined} data-sec={secs[0]}>
      <div className="aim-foldhead">
        <button type="button" className="aim-foldbtn" onClick={toggle} aria-expanded={open}>
          <ChevronRight size={14} aria-hidden className="aim-chev" />
          <b>{title}</b>
          {count != null && <span className="aim-count">{count}</span>}
          {hint && <span className="aim-hint">{hint}</span>}
        </button>
        {right && <div className="aim-foldright">{right}</div>}
      </div>
      {open && <div className="aim-foldbody">{children}</div>}
    </section>
  );
}

/** Savers (design-drafts/cli-signals row 6; bridge/savers.py): Claude Code's own
 *  switches that make every turn cheaper, in the Extras' card grammar with the
 *  Accounts fold's three-way switch. TRIAL puts one on every other new session
 *  and scores both halves on their first turn; the card's floor says how far it
 *  got and what it found (lib/savers saverFoot). The third card is the
 *  one-shot cache: always on, no switch. A bridge older than Savers answers
 *  404, and the fold isn't drawn. */
const SAVER_ICONS: Record<string, LucideIcon> = { subagent_effort: GitFork, trim_tests: ListChecks };
const SAVER_ABOUT: Record<string, string> = {
  subagent_effort: "CLAUDE_CODE_SUBAGENT_EFFORT=medium on each run: subagents stop inheriting the session's effort, which is usually the highest.",
  trim_tests: "A hook before each Bash call: a test run (pytest, vitest, jest, go test, cargo test) hands Claude its failures and its summary, not every passing line. Its exit status is untouched.",
};
const SAVER_MODES: { label: string; value: Saver["mode"] }[] = [
  { label: "OFF", value: "off" },
  { label: "TRIAL", value: "trial" },
  { label: "ON", value: "on" },
];

/** ⓘ: what a saver does, on hover, so the card never grows. */
function SaverInfo({ label, about }: { label: string; about: string }) {
  return <span className="aim-xinfo" role="img" aria-label={`about ${label}: ${about}`} title={about} style={{ cursor: "help", textAlign: "center" }}>i</span>;
}

function SaverCard({ s, busy, err, onMode }: { s: Saver; busy: boolean; err?: string; onMode: (m: Saver["mode"]) => void }) {
  const Icon = SAVER_ICONS[s.key] ?? Sparkles;
  const f = saverFoot(s);
  return (
    <div className="aim-x" data-on={s.mode === "on" || undefined} data-trial={s.mode === "trial" || undefined} data-busy={busy || undefined}>
      <div className="aim-xhd">
        <span className="aim-xic"><Icon size={14} strokeWidth={1.7} aria-hidden /></span>
        <b>{s.label}</b>
        {SAVER_ABOUT[s.key] && <SaverInfo label={s.label} about={SAVER_ABOUT[s.key]} />}
        <span style={{ flex: 1, minWidth: 8 }} />
        <div className="aim-segwrap aim-svseg" data-mode={s.mode}>
          <Segmented options={SAVER_MODES} value={s.mode} onPick={(m) => { if (!busy && m !== s.mode) onMode(m); }} />
        </div>
      </div>
      <div className="aim-xhint">{s.hint}</div>
      {err && <div className="aim-xerr">{err}</div>}
      <div className="aim-xfoot">
        {f.bar !== null && <span className="aim-xbar" aria-hidden><i style={{ width: `${f.bar * 100}%` }} /></span>}
        <span className="aim-svfact">{f.left}</span>
        {f.delta ? <em><b data-good={f.good === null ? undefined : String(f.good)}>{f.delta}</b> {f.unit}</em>
          : f.untried ? <em>not tried yet</em> : null}
      </div>
    </div>
  );
}

function SaversFold({ openSec }: { openSec: string | null }) {
  // null while reading; "gone" on a bridge older than Savers.
  const key = setq.savers();
  const saversQ = useQuery(key);
  const rows: Saver[] | "gone" | null = saversQ.data?.savers
    ?? (saversQ.error ? (saversQ.error.message === "not found" ? "gone" : []) : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ key: string; msg: string } | null>(null);
  if (rows === "gone") return null;
  async function pick(s: Saver, mode: Saver["mode"]) {
    setBusy(s.key);
    setErr(null);
    try {
      queryClient.setQueryData(key.queryKey, { savers: (await api.setSaver(s.key, mode)).savers });
    } catch (e) {
      setErr({ key: s.key, msg: e instanceof Error ? e.message : "could not save" });
    } finally {
      setBusy(null);
    }
  }
  return (
    <AimFold id="savers" title="Savers" secs={["SAVERS"]} openSec={openSec}
      count={Array.isArray(rows) && rows.length ? `${rows.filter((r) => r.mode !== "off").length} of ${rows.length} on` : null}
      hint="Claude Code's own switches that make every turn cheaper" right={<span className="aim-chip">NEW</span>}>
      <p className="aim-svlead">
        <b>TRIAL</b> turns one on for every other new session, picked by a coin flip, and compares their first
        turns: answer length, tokens, tool calls before the first edit, errors. After {rows?.[0]?.target ?? 20} sessions
        it tells you the result; you pick ON or OFF.
      </p>
      {rows === null && <div className="aim-hint">Reading the savers…</div>}
      {rows?.length === 0 && <div className="aim-hint">Couldn't read the savers from the bridge.</div>}
      {rows && rows.length > 0 && (
        <div className="aim-xgrid aim-svgrid">
          {rows.map((s) => (
            <SaverCard key={s.key} s={s} busy={busy === s.key} err={err?.key === s.key ? err.msg : undefined} onMode={(m) => void pick(s, m)} />
          ))}
          <div className="aim-x" data-on>
            <div className="aim-xhd">
              <span className="aim-xic"><Clock3 size={14} strokeWidth={1.7} aria-hidden /></span>
              <b>Short cache for one-shots</b>
              <SaverInfo label="Short cache for one-shots"
                about="CLAUDE_CODE_PROMPT_CACHE_TTL=5m on the bridge's one-shot calls. Each runs once, so a cache kept for an hour was paid for and never read." />
              <span style={{ flex: 1, minWidth: 8 }} />
              <span className="aim-chip ok">ALWAYS ON</span>
            </div>
            <div className="aim-xhint">titles, commit messages and NEXT UP scouts cache for 5 minutes, not an hour</div>
            <div className="aim-xfoot"><span className="aim-svfact">they never reuse it, so the hour-long write was waste</span></div>
          </div>
        </div>
      )}
    </AimFold>
  );
}

/** SETTINGS ▸ Projects, with the logins its profile pickers name. */
function ProjectsPage({ projects, current, onAccountsChanged, onOpenSkills }: {
  projects: ProjectsSettingsProps;
  current: string | null;
  onAccountsChanged: () => void;
  onOpenSkills: (rel: string) => void;
}) {
  const acc = useAccounts(onAccountsChanged);
  return <ProjectsSettings {...projects} logins={acc.rows ?? []} current={current} onOpenSkills={onOpenSkills} />;
}

/** Council (design-drafts/council-tab; bridge/council.py): who reviews a session's
 *  work before origin, and what score lets it through. Every change saves at once
 *  and the row shows what the bridge answered, which has clamped it. */
function Stepper({ label, text, onStep }: { label: string; text: string; onStep: (d: number) => void }) {
  // The Type tab's size stepper (.tp-step). A span: the row's `> div` rule would stretch a div to half the row.
  return (
    <span className="tp-step" role="group" aria-label={label}>
      <button type="button" aria-label={`Lower ${label}`} onClick={() => onStep(-1)}>−</button>
      <output className="tp-val" style={{ minWidth: 40 }} aria-live="polite">{text}</output>
      <button type="button" aria-label={`Raise ${label}`} onClick={() => onStep(1)}>+</button>
    </span>
  );
}

/** Reviewers, B · ON THE BENCH (design-drafts/council-reviewers): the accounts that
 *  review sit as chips; + Add a reviewer lists every account the bridge could run,
 *  by agent, dimmed where one can't sit now (Sign in deep-links to ACCOUNTS). An
 *  outside agent with a reviewer on gets a line of the projects it may read. */
function CouncilFold({ openSec, projects, onSignIn }: { openSec: string | null; projects: ProjectsSettingsProps; onSignIn: () => void }) {
  const [s, setS] = useState<CouncilSettings | null>(null);
  // Each click steps from the latest value, not the rendered one, so fast clicks
  // accumulate; only the newest request's answer (the clamped value) lands, and a
  // failed save falls back to the last value the bridge confirmed.
  const latest = useRef<CouncilSettings | null>(null);
  const confirmed = useRef<CouncilSettings | null>(null);
  const seq = useRef(0);
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const bench = useRef<HTMLDivElement>(null);
  // Read once into the state the saves step from: a later answer (a save's invalidation)
  // must not land over a newer click.
  const councilQ = useQuery(setq.council());
  useEffect(() => {
    const r = councilQ.data;
    if (latest.current) return;
    if (councilQ.isError) return setErr("Couldn't read Review's settings.");
    if (!r) return;
    if (!Array.isArray(r.reviewers)) return setErr("Restart the bridge to pick reviewers per account.");
    latest.current = confirmed.current = r;
    setS(r);
  }, [councilQ.data, councilQ.isError]);
  const shut = (refocus?: boolean) => {
    setMenu(false);
    if (refocus) bench.current?.querySelector<HTMLElement>(".cr-add")?.focus();
  };
  // The fold clips; open, the menu marks it to let the menu out (index.css .aim-fold[data-menu]).
  useLayoutEffect(() => {
    const fold = menu ? bench.current?.closest<HTMLElement>(".aim-fold") : null;
    if (!fold) return;
    fold.dataset.menu = "";
    return () => { delete fold.dataset.menu; };
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    // As the typeface menu: start on the first row and bring the list into the pane.
    const m = bench.current?.querySelector(".cr-menu");
    m?.querySelector<HTMLElement>("[role=menuitemcheckbox]")?.focus({ preventScroll: true });
    m?.scrollIntoView({ block: "nearest" });
    const away = (e: PointerEvent) => { if (!bench.current?.contains(e.target as Node)) shut(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menu]);
  async function save(patch: (c: CouncilSettings) => Partial<CouncilSettings>) {
    if (!latest.current) return;
    setErr(null);
    latest.current = { ...latest.current, ...patch(latest.current) };
    setS(latest.current);
    const id = ++seq.current;
    try {
      const { accounts: _rows, ...body } = latest.current;    // the rows are the bridge's to send
      const r = await api.saveCouncilSettings(body);
      if (id === seq.current) { latest.current = confirmed.current = r; setS(r); }
    } catch {
      if (id !== seq.current) return;
      latest.current = confirmed.current;
      setS(confirmed.current);
      setErr("Couldn't save that.");
    }
  }
  const toggle = (k: string) => void save((c) => ({ reviewers: c.reviewers.includes(k) ? c.reviewers.filter((x) => x !== k) : [...c.reviewers, k] }));
  const reads = (agent: string, list: string[]) => void save((c) => ({ projects: { ...c.projects, [agent]: list } }));
  const name = (rel: string) => projects.groups.find((g) => g.rel === rel)?.name ?? rel;
  const rows = s?.accounts ?? [];
  const outside = s ? [...new Set(s.reviewers.map((k) => k.split(":")[0]))].filter((a) => a !== "claude") : [];
  const row = (a: CouncilAccount) => {
    const on = !!s?.reviewers.includes(a.key), signin = !a.ok && a.signin;
    return (
      <div key={a.key} className={`cr-mr${on ? " hot" : ""}${a.ok ? "" : " off"}`}>
        <button type="button" role="menuitemcheckbox" aria-checked={on} className="cr-mrb" onClick={() => toggle(a.key)}>
          <span className="cr-tick" aria-hidden>{on ? "✓" : ""}</span>
          <span className="cr-name">{a.label || "Machine login"}</span>
          <span className={`cr-st${!a.ok && !signin ? " warn" : ""}`}>{a.status}</span>
        </button>
        {signin && <button type="button" className="cr-si" onClick={() => { shut(); onSignIn(); }}>Sign in ›</button>}
      </div>
    );
  };
  return (
    <AimFold id="council" title="Review" secs={["REVIEW"]} openSec={openSec} hint="reviews a session's work before origin"
      count={s ? `${s.severity_gate ? "P0/P1" : s.bar.toFixed(1)} · ${s.max_rounds} rounds · ${benchNames(s.reviewers, rows)}` : null}
      right={<span className="aim-chip">NEW</span>}>
      {err && <div className="aim-xerr">{err}</div>}
      {s && (
        <div className="aim-vfields" style={{ gridTemplateColumns: "1fr" }}>
          <div className="aim-vfield row">
            <div><b>Block only on P0/P1</b><span>a pass is no must-fix left; should and nit become advice, and the score is only shown</span></div>
            <Switch on={s.severity_gate} label="Block only on P0/P1" onClick={() => void save((c) => ({ severity_gate: !c.severity_gate }))} />
          </div>
          {!s.severity_gate && <div className="aim-vfield row">
            <div><b>Pass at</b><span>the average your reviewers have to reach, out of 10</span></div>
            <Stepper label="the bar" text={s.bar.toFixed(1)} onStep={(d) => void save((c) => ({ bar: c.bar + d * 0.5 }))} />
          </div>}
          <div className="aim-vfield row">
            <div><b>Refute each finding</b><span>reviewers try to refute what was found, reading the code, before it counts · two reads per reviewer a round</span></div>
            <Switch on={s.refute} label="Refute each finding" onClick={() => void save((c) => ({ refute: !c.refute }))} />
          </div>
          <div className="aim-vfield row">
            <div><b>Another model reviews</b><span>while a reviewer from another model family is on, ones from the author's family sit out</span></div>
            <Switch on={s.cross_family} label="Another model reviews" onClick={() => void save((c) => ({ cross_family: !c.cross_family }))} />
          </div>
          <div className="aim-vfield row">
            <div><b>Post to the PR</b><span>the verdict lands on the branch's open PR as a GitHub review, as you · never an approval</span></div>
            <Switch on={s.post_review} label="Post to the PR" onClick={() => void save((c) => ({ post_review: !c.post_review }))} />
          </div>
          <div className="aim-vfield row">
            <div><b>Rounds at most</b><span>a round is one review from each reviewer, then one fix turn in the session</span></div>
            <Stepper label="the rounds" text={String(s.max_rounds)} onStep={(d) => void save((c) => ({ max_rounds: c.max_rounds + d }))} />
          </div>
          <div className="aim-vfield row">
            <div><b>Stop early</b><span>when a round doesn't raise the score, and ask you</span></div>
            <Switch on={s.stop_early} label="Stop early" onClick={() => void save((c) => ({ stop_early: !c.stop_early }))} />
          </div>
          <div className="aim-vfield cr-revs">
            <div className="cr-head">
              <b>Reviewers</b>
              <span>each reads the work fresh, in a session of its own · a must-fix blocks when more than half flag it</span>
            </div>
            <div ref={bench} className="cr-bench"
              onKeyDown={(e) => {
                if (!menu) return;
                if (e.key === "Escape") { e.stopPropagation(); shut(true); }   // the menu, not the dialog
                else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")];
                  const i = items.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
                  items[Math.max(0, Math.min(items.length - 1, i))]?.focus();
                }
              }}
              // Tabbing out shuts it; a click elsewhere is the pointerdown above.
              onBlur={(e) => { if (menu && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) shut(); }}>
              {s.reviewers.map((k) => {
                const r = rows.find((x) => x.key === k), w = who(k, r);
                return (
                  <span key={k} className={`cr-seatchip${r && !r.ok ? " off" : ""}`} title={r?.status}>
                    <Mark agent={w.agent} />
                    <b>{agentName(w.agent)}</b>
                    {w.label && <span className="cr-acc">{w.label}</span>}
                    <button type="button" className="cr-x" aria-label={`Take ${reviewerName(w)} off the reviewers`} onClick={() => toggle(k)}>×</button>
                  </span>
                );
              })}
              <button type="button" className="cr-add" aria-haspopup="menu" aria-expanded={menu} onClick={() => (menu ? shut() : setMenu(true))}>
                <Plus size={12} strokeWidth={2.4} aria-hidden />Add a reviewer<ChevronDown size={12} strokeWidth={2.2} aria-hidden />
              </button>
              {menu && (
                <div className="cr-menu" role="menu" aria-label="Accounts that can review">
                  {rows.length === 0 && <div className="cr-mh">No account to add yet: sign one in under Accounts.</div>}
                  {rows.map((a, i) => (
                    <Fragment key={a.key}>
                      {a.agent !== rows[i - 1]?.agent && <div className="cr-mh"><Mark agent={a.agent} /><span className="caps">{agentName(a.agent)}</span></div>}
                      {row(a)}
                    </Fragment>
                  ))}
                </div>
              )}
            </div>
            {outside.length > 0 && (
              <div className="cr-reads">
                {outside.map((ag) => {
                  const mine = s.projects[ag] ?? [];
                  const label = agentName(ag);
                  return (
                    <div key={ag} className="cr-rd">
                      <Mark agent={ag} />
                      <span className="cr-lab">{label} reads</span>
                      {mine.length === 0 && <span className="cr-none">no project yet, so it sits out</span>}
                      {mine.map((rel) => (
                        <span key={rel} className="cr-chip">
                          {name(rel)}
                          <button type="button" aria-label={`Stop ${label} reading ${name(rel)}`} onClick={() => reads(ag, mine.filter((r) => r !== rel))}>×</button>
                        </span>
                      ))}
                      <select className="aim-sel cr-pickp" aria-label={`Pick projects ${label} may read`} value=""
                        onChange={(e) => { const v = e.target.value; if (v) reads(ag, [...mine, v]); }}>
                        <option value="">+ Pick projects</option>
                        {projects.groups.filter((g) => !mine.includes(g.rel)).map((g) => <option key={g.rel} value={g.rel}>{g.name}</option>)}
                      </select>
                    </div>
                  );
                })}
                <div className="cr-foot">Claude logins read every project. Any other agent reads only the projects you list for it.</div>
              </div>
            )}
          </div>
        </div>
      )}
    </AimFold>
  );
}

function AiManagementPanel({ settings, onPatch, models, sessionTools, profiles, profilesAvailable, profilesError,
  onProfilesChanged, onAccountsChanged, openSec, projects }: {
  settings: HudSettings;
  onPatch: (patch: Partial<HudSettings>) => void;
  models: { id: string; label: string }[];
  sessionTools: string[];
  profiles: ProfilesInfo | null;
  profilesAvailable: boolean;
  profilesError: string | null;
  onProfilesChanged: () => void;
  onAccountsChanged: () => void;
  openSec: string | null;
  projects: ProjectsSettingsProps;
}) {
  const multiOn = useMultiOn();   // AGENT TOOLS holds Claude's MCP fold while it's on
  const aiFeatures = useAiFeatures();
  const acc = useAccounts(onAccountsChanged);
  // Each fold head says where it stands without opening it (2026-11-06, A ·
  // SPEAKING FOLDS): every login's week left, extras on, MCP servers that wait.
  // McpPanel's read; only the panel polls it, while a sign-in waits. A failed read: the fold still opens.
  const mcp = useQuery({ ...setq.mcp(), refetchInterval: false }).data ?? null;
  const mcpN = mcp && {
    ok: mcp.servers.filter((x) => x.ok).length,
    auth: mcp.servers.filter((x) => !x.ok && x.status.trim().startsWith("!")).length,
    bad: mcp.servers.filter((x) => !x.ok && !x.status.trim().startsWith("!")).length,
  };
  const flowCfg = useFlowSettings();
  const extrasAll = Object.keys(aiFeatures).filter((k) => !FLOW_SWITCHES.has(k)).length;   // the FLOWS sheet's aren't extras' rows
  const extrasOn = Object.entries(aiFeatures).filter(([k, on]) => on && !FLOW_SWITCHES.has(k)).length;
  // Council's Codex "Sign in": opens the Accounts fold on its AGENTS list.
  const [goto, setGoto] = useState<string | null>(null);
  // Opened on one login (the composer's PROFILE menu, on a profile whose login
  // has expired) or on a blank profile (its + NEW PROFILE): read once.
  const [focus] = useState(() => takeSettingsFocus());
  const focusSlot = Number(focus) || null;
  // "agent:<id>[:<account>]": sent here to sign an agent account in.
  const [signIn] = useState(() => {
    if (!focus?.startsWith("agent:")) return null;
    const [, agent, account] = focus.split(":");
    return { agent, account };
  });
  const focusRow = useRef<HTMLDivElement>(null);
  useEffect(() => { focusRow.current?.scrollIntoView({ block: "center" }); }, [acc.rows === null]);

  // ---- profiles: the editor's environment and its writes
  const blank = (account = ""): Profile => ({ id: "", name: "", agent: "claude", account, model: settings.model,
                                               mode: settings.perm, effort: settings.effort, tools: null });
  // The profile in the form: id "" = a new one, `under` = which login's list
  // it sits beneath ("" = the general one at the foot). null = no form open.
  const [form, setForm] = useState<{ p: Profile; under: string } | null>(() => focus === "new" ? { p: blank(), under: "" } : null);
  const [pBusy, setPBusy] = useState(false);
  const [pErr, setPErr] = useState<string | null>(null);
  const [loginsErr, setLoginsErr] = useState<string | null>(null);
  // The same read as the AGENTS list's, so the page asks once.
  const acpKey = main.acpAgents();
  const acp = useQuery(acpKey).data ?? null;
  const loadAcp = () => reread(acpKey.queryKey);
  useEffect(() => {
    // Opening the page re-reads the list: a failed load, or a bridge that has
    // been restarted since it 404'd, gets another go without a page reload.
    onProfilesChanged();
  }, []);
  useEffect(() => { if (acc.rows === null) return; setLoginsErr(null); }, [acc.rows]);
  // The browser-only profiles this replaced move onto the bridge once, after
  // the list is in (a clash with one already there gets " (old)").
  useEffect(() => {
    if (!profiles) return;
    void importLegacy(profiles.profiles, api.profileWrite).then((r) => {
      if (!r) return;
      if (r.landed) onProfilesChanged();
      if (r.picked) notify("info", `Your AGENT pick is now profile '${r.picked}' — pick it in PROFILE`);
    });
  }, [profiles]);
  async function write(body: ProfileWrite, done?: () => void) {
    setPBusy(true); setPErr(null);
    try { await api.profileWrite(body); done?.(); onProfilesChanged(); }
    catch (e) { setPErr((e as Error).message); }
    finally { setPBusy(false); }
  }
  const saveForm = () => {
    if (!form) return;
    const { id, ...fields } = { ...form.p, tools: form.p.agent !== "claude" ? null : form.p.tools };
    void write(id ? { action: "update", id, ...fields } : { action: "create", ...fields }, () => setForm(null));
  };
  const editor = form && (
    <ProfileEditor form={form.p} setForm={(patch) => setForm((f) => f && { ...f, p: { ...f.p, ...patch } })}
      models={models} settings={settings} sessionTools={sessionTools}
      logins={(acc.rows ?? []).filter((a) => !a.disabled)} loginsErr={loginsErr} acp={acp} loadAcp={loadAcp}
      busy={pBusy} err={pErr} onSave={saveForm} onCancel={() => { setForm(null); setPErr(null); }} />
  );
  const list = profiles?.profiles ?? [];
  const defaultId = profiles?.default;
  const defaultName = list.find((p) => p.id === defaultId)?.name;
  /** The rows of one owner — a Claude login (its slot) or another agent (its id). */
  const profileRows = (owner: { agent: string; account?: string }, under: string, newLabel: string) => {
    const mine = list.filter((p) => owner.agent === "claude"
      ? p.agent === "claude" && (p.account === owner.account || (owner.account === "" && p.account === ""))
      : p.agent === owner.agent);
    return (
      <div className="aim-profs">
        {mine.map((p, i) => (
          <Fragment key={p.id}>
            <div className="aim-prof" data-editing={form?.p.id === p.id || undefined}>
              <span className="aim-tree">{i === mine.length - 1 ? "└" : "├"}</span>
              <span className="aim-profname">
                <b>{p.name}</b>
                {defaultId !== undefined && p.id === defaultId && <span className="aim-chip ok" title="new sessions get this profile unless their project names another">Default profile</span>}
              </span>
              <ProfilePills p={p} />
              <span className="aim-acts">
                {defaultId !== undefined && p.id !== defaultId && (
                  <MiniBtn disabled={pBusy} onClick={() => void write({ action: "default", id: p.id })} title="new sessions get this profile unless their project names another">MAKE DEFAULT</MiniBtn>
                )}
                <MiniBtn disabled={pBusy} onClick={() => { setPErr(null); setForm({ p, under }); }} title="Edit">✎</MiniBtn>
                <MiniBtn disabled={pBusy} danger onClick={() => void write({ action: "delete", id: p.id }, () => form?.p.id === p.id && setForm(null))}
                  title="delete profile — its sessions keep what it gave them">✕</MiniBtn>
              </span>
            </div>
            {form?.p.id === p.id && editor}
          </Fragment>
        ))}
        {form && !form.p.id && form.under === under ? editor : (
          <button type="button" className="aim-addrow" disabled={pBusy || !profilesAvailable}
            onClick={() => { setPErr(null); setForm({ p: owner.agent === "claude" ? blank(owner.account ?? "")
              // Another agent's ids are its own: start on its defaults, never this device's Claude picks.
              : { ...blank(), agent: owner.agent, model: "", mode: "", effort: "" }, under }); }}>
            <span className="aim-tree">+</span><u>New profile</u> {newLabel}
          </button>
        )}
      </div>
    );
  };

  // ---- the folds
  const policyPick = (
    <div className="aim-segwrap" title={POLICY_BLURB[acc.policy]}>
      <span className="aim-hint">when a login runs out</span>
      <Segmented options={POLICY_OPTS} value={acc.policy}
        onPick={(v) => { acc.setPolicy(v); void api.setDefaultPolicy(v).catch(() => void acc.load()); }} />
    </div>
  );
  const accountsBody = (
    <>
      {acc.rows && acc.rows.length > 1 && <AutoSwitchOrder acc={acc} />}
      <div className="aim-toolbar">
        <span className="aim-lead">The Claude logins runs can use, and the profiles bound to each. A new login comes with a profile of its own.</span>
        <span style={{ flex: 1 }} />
        <MiniBtn disabled={acc.busy || !!acc.login} onClick={() => void acc.startLogin()} primary>+ ADD ACCOUNT</MiniBtn>
      </div>
      {acc.rows === null && <div className="aim-card"><div className="aim-login"><span className="aim-hint">Loading…</span></div></div>}
      {acc.rows?.length === 0 && (
        <div className="aim-card"><div className="aim-login"><span className="aim-hint">No login found. Run <code>claude /login</code> in a terminal.</span></div></div>
      )}
      {acc.rows?.map((a) => (
        <div key={a.slot} className="aim-card" data-disabled={a.disabled || undefined} ref={a.slot === focusSlot ? focusRow : undefined}>
          <div className="aim-login">
            <LoginTile slot={a.slot} />
            <span className="aim-who">
              <b>{a.email ?? "unknown"}</b>
              <span>{[a.plan, a.default ? "default login" : null, a.disabled ? "disabled" : null]
                .filter(Boolean).join(" · ") || "Claude login"}</span>
            </span>
            {a.default && <span className="aim-chip">Default</span>}
            <LoginMeters a={a} />
            <span className="aim-acts">
              <MiniBtn disabled={acc.busy || !!acc.login} hot={a.slot === focusSlot} onClick={() => void acc.startLogin(a.slot)}>RE-LOGIN</MiniBtn>
              {!a.default && (
                <>
                  <MiniBtn disabled={acc.busy} onClick={() => void acc.act(a.disabled ? "enable" : "disable", a.slot)} title={a.disabled ? "Enable" : "Disable"}>
                    {a.disabled ? "ENABLE" : "DISABLE"}
                  </MiniBtn>
                  <MiniBtn disabled={acc.busy} danger onClick={() => void acc.act("remove", a.slot)} title="Remove this login">✕</MiniBtn>
                </>
              )}
            </span>
          </div>
          {profilesAvailable && profileRows({ agent: "claude", account: String(a.slot) }, String(a.slot), "on this login")}
        </div>
      ))}
      {acc.login ? (
        <div className="aim-card"><div style={{ padding: "0 14px 12px" }}>
          <LoginFlow url={acc.login.url}
            onDone={async () => { acc.setLogin(null); onAccountsChanged(); await acc.load(); }}
            onSubmit={async (code) => {
              try { await api.loginSubmit(acc.login!.slot, code); }
              catch (e) {
                // The bridge keeps a sign-in going only through a paste worth
                // retrying (half a code). Any other failure ended it, and this
                // box could only fail again: back to the buttons, with the reason.
                await acc.load();
                const r = queryClient.getQueryData(main.accounts().queryKey);
                if (r && !r.pending_login) { acc.setLogin(null); acc.setErr(e instanceof Error ? e.message : "sign-in failed"); }
                throw e;
              }
            }}
            onCancel={async () => { await api.loginCancel(acc.login!.slot).catch(() => {}); acc.setLogin(null); await acc.load(); }} />
        </div></div>
      ) : null}
      {acc.err && <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 8 }}>{acc.err}</div>}
      {/* Profiles on the default login (account ""), and a blank form from the
          composer's + NEW PROFILE, sit after the logins: they belong to
          whichever login is default rather than to a slot. */}
      {profilesAvailable && (list.some((p) => p.agent === "claude" && p.account === "") || (form && !form.p.id && form.under === "")) && (
        <div className="aim-card">
          <div className="aim-login"><span className="aim-av" style={{ background: "var(--panel3)", color: "var(--txm)", boxShadow: "inset 0 0 0 1px var(--line, var(--border))" }}>A</span>
            <span className="aim-who"><b>Default login</b><span>profiles that follow whichever login is default</span></span></div>
          {profileRows({ agent: "claude", account: "" }, "", "on the default login")}
        </div>
      )}
      {!profilesAvailable && <div className="aim-hint" style={{ marginTop: 8 }}>Restart the bridge to use profiles.</div>}
      {profilesError && <div style={{ fontSize: "var(--t10)", color: "var(--warn)", marginTop: 8 }}>Couldn't reload profiles, so this list may be stale — {profilesError}</div>}
      <div className="aim-sub">
        <b>Other agents</b>
        <span className="aim-hint">Codex (over its app-server), OpenCode and Kimi (over the Agent Client Protocol), and the profiles that run on them. TEST starts one once and remembers the models and modes it offers.</span>
      </div>
      <AgentsSection profileRows={profilesAvailable ? (id) => profileRows({ agent: id }, id, `on ${agentLabel(id)}`) : undefined}
        onChanged={() => onProfilesChanged()} signIn={signIn} />
    </>
  );

  const profilesBody = (
    <>
      <div className="aim-hero">
        <div>
          <div className="aim-hero-l">Default profile</div>
          <span className="aim-hint">What a new session gets unless its project names another. The profiles themselves live under each login in ACCOUNTS.</span>
        </div>
        {profiles ? (
          <ProfilePick lg value={defaultId ?? ""} emptyLabel="The first login's" profiles={profiles} logins={acc.rows ?? []}
            disabled={!profilesAvailable || pBusy} onPick={(id) => void write({ action: "default", id })} />
        ) : <span className="aim-hint">{profilesError ?? "—"}</span>}
      </div>
      <div className="aim-glabel" data-sec="RUN DEFAULTS">When no profile applies — this browser's run defaults</div>
      <div className="aim-vfields">
        <div className="aim-vfield">
          <b>Model</b>
          <select className="aim-sel" value={settings.model} onChange={(e) => onPatch({ model: e.target.value })}>
            {(settings.allModels ? models : latestPerFamily(models, settings.model)).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <span>the composer's default, for a session with no profile</span>
        </div>
        <div className="aim-vfield">
          <b>Permission mode</b>
          <select className="aim-sel" value={settings.perm} onChange={(e) => onPatch({ perm: e.target.value })}>
            {PERMS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <span>what it may do unasked</span>
        </div>
        <div className="aim-vfield">
          <b>Effort</b>
          <select className="aim-sel" value={settings.effort} onChange={(e) => onPatch({ effort: e.target.value })}>
            {EFFORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <span>how hard it thinks</span>
        </div>
      </div>
      <div className="aim-vfields two">
        {aiFeatures.ponytail && (
          <div className="aim-vfield row">
            <div><b>Ponytail</b><span>how much it trims — this browser's</span></div>
            <select className="aim-sel" value={settings.ponytail} onChange={(e) => onPatch({ ponytail: e.target.value })}>
              {PONYTAILS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        )}
        <div className="aim-vfield row">
          <div><b>All models</b><span>list every model, not just the latest of each family</span></div>
          <Switch on={settings.allModels} onClick={() => onPatch({ allModels: !settings.allModels })} />
        </div>
      </div>
      <div className="aim-hint" style={{ marginTop: 12 }}>
        Model, mode and effort belong to the open session — a pick is saved to it and follows it to every surface.
      </div>
    </>
  );

  return (
    <div className="aim">
      <AimFold id="accounts" title="Accounts" secs={["ACCOUNTS", "ON USAGE LIMIT", "CLAUDE LOGINS", "AGENTS"]} openSec={signIn ? "AGENTS" : goto ?? openSec}
        count={acc.rows ? `${acc.rows.length} login${acc.rows.length === 1 ? "" : "s"} · ${list.length} profile${list.length === 1 ? "" : "s"}` : null}
        right={<>
          {acc.rows && acc.rows.length > 0 && (
            <span className="aim-mini" aria-label="each login's week left">
              {acc.rows.map((a) => (
                <span key={a.slot} title={`${a.email}: ${a.left == null ? "no reading" : `${a.left}% left`}`}
                  data-low={(a.left != null && a.left < 20) || !a.logged_in || undefined}>
                  {a.slot} · {!a.logged_in ? "out" : a.left == null ? "—" : `${a.left}%`}
                  <i><b style={{ width: `${a.logged_in ? a.left ?? 0 : 0}%` }} /></i>
                </span>
              ))}
            </span>
          )}
          {policyPick}
        </>}>
        {accountsBody}
      </AimFold>
      <AimFold id="extras" title="Extras" secs={["MODEL-SPENDING EXTRAS"]} openSec={openSec}
        count={extrasAll ? `${extrasOn} of ${extrasAll} on` : null}
        hint="model calls the bridge makes on top of your turns">
        <ExtrasFold />
      </AimFold>
      {/* design-drafts/flow-settings: Flows is its own fold, its master switch in the head */}
      <AimFold id="flows" title="Flows" secs={["FLOWS"]} openSec={openSec}
        count={flowCfg ? `${flowCfg.flows.filter((f) => f.on).length} of ${flowCfg.flows.length} on` : null}
        hint="the steps a prompt follows once a flow is lit in the prompt box"
        right={flowCfg && <span className="aim-hint aim-flowson">for every session
          <Switch on={flowCfg.on} label="Flows on" onClick={() => void changeFlows({ key: "on", value: !flowCfg.on }).catch((e: Error) => notify("error", e.message))} /></span>}>
        <FlowsSettings models={modelRows(models)} />
      </AimFold>
      <SaversFold openSec={openSec} />
      <CouncilFold openSec={openSec} projects={projects} onSignIn={() => {
        setGoto("AGENTS");
        setTimeout(() => document.querySelector("[data-sec=\"ACCOUNTS\"]")?.scrollIntoView({ block: "start" }), 50);
        setTimeout(() => setGoto(null), 100);
      }} />
      {/* Claude's servers (`claude mcp`). Kimi Code reads its own ~/.kimi-code/mcp.json;
          a project's .mcp.json reaches both. */}
      {!multiOn && (
        <AimFold id="mcp" title="Claude MCP" secs={["MCP SERVERS", "ADD A SERVER", "MCP"]} openSec={openSec}
          count={mcpN ? [`${mcpN.ok} connected`, mcpN.auth ? `${mcpN.auth} need a sign-in` : "", mcpN.bad ? `${mcpN.bad} failed` : ""].filter(Boolean).join(" · ") : null}
          hint={mcpN ? undefined : "servers Claude sessions load"}
          right={mcpN && mcpN.bad > 0 ? <span className="aim-chip warn">{mcpN.bad} failed</span> : undefined}>
          <McpPanel />
        </AimFold>
      )}
      <AimFold id="defprofile" title="Default profile" secs={["PROFILES", "RUN DEFAULTS"]} openSec={openSec}
        count={defaultName ?? (profilesAvailable ? "the first login's" : null)} hint="what a session gets unless its project names one">
        {profilesBody}
      </AimFold>
    </div>
  );
}

// ---- MOVE -------------------------------------------------------------------
// Export this bridge to one file, or import a file from another machine. The
// bridge runs both (bridge/movejob.py); the dock (MoveDock.tsx) draws their
// progress. Three pages under one strip, like INDICATOR's picker: what goes,
// what comes in, and how the bar looks.

type MoveSub = "export" | "import";
const MOVE_SUBS: { key: MoveSub; label: string; icon: LucideIcon }[] = [
  { key: "export", label: "EXPORT", icon: HardDriveUpload },
  { key: "import", label: "IMPORT", icon: HardDriveDownload },
];
const MOVE_GROUP: Record<MoveSectionKey, string> = {
  repos: "REPOS", mcp: "MCP SERVERS", plugins: "PLUGINS", claude: "CLAUDE CODE", history: "HISTORY", bridge: "BRIDGE",
};
const TN = {
  warn: "var(--warn)", mid: "var(--txm)", vio: "var(--purple)", acc: "var(--acc)", dim: "var(--txl)", err: "var(--err)",
};
type ChipSpec = [string, string];
// What an item would do here, as the IMPORT list says it.
const DO_CHIP: Record<string, ChipSpec> = {
  clone: ["CLONE", TN.acc], add: ["ADD", TN.acc], merge: ["MERGE", TN.mid], present: ["ALREADY HERE", TN.dim],
  skip: ["SOMETHING ELSE IS THERE", TN.warn], keep: ["THIS MACHINE'S STAYS", TN.mid],
  behind: ["LEFT BEHIND", TN.warn], park: ["PARKED", TN.dim], fail: ["FAILS", TN.err],
};
// Items an import can't do anything with: no box to tick.
const MOVE_NA = new Set(["present", "skip", "behind"]);
const plural = (n: number, one: string, many = one + (one === one.toUpperCase() ? "S" : "s")) => `${n} ${n === 1 ? one : many}`;

function MoveChip({ c }: { c: ChipSpec }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", fontSize: "var(--t8)", letterSpacing: 1, padding: "1px 6px",
      border: `1px solid color-mix(in srgb, ${c[1]} 35%, transparent)`, color: c[1], whiteSpace: "nowrap", lineHeight: 1.6,
    }}>
      {c[0]}
    </span>
  );
}

function itemChips(sec: MoveSectionKey, it: MoveItem, mode: "export" | "import"): ChipSpec[] {
  const c: ChipSpec[] = [];
  if (mode === "import" && it.do && DO_CHIP[it.do]) c.push(DO_CHIP[it.do]);
  if (sec === "repos") {
    if (it.unpushed) c.push([mode === "import" ? `+${plural(it.unpushed, "COMMIT")}` : `${it.unpushed} UNPUSHED`, TN.warn]);
    if (it.uncommitted) c.push(["UNCOMMITTED", TN.warn]);
    if (it.worktrees) c.push([plural(it.worktrees, "WORKTREE"), TN.mid]);
    if (it.stashes) c.push([plural(it.stashes, "STASH", "STASHES"), TN.mid]);
    if (it.config) c.push([it.config === 1 ? ".ENV" : `${it.config} .ENV`, TN.vio]);
    if (mode === "import" && it.files) c.push([plural(it.files, "FILE"), TN.mid]);
    if (mode === "export" && it.untracked) c.push([`${it.untracked} UNTRACKED`, TN.mid]);
    if (mode === "export" && (it.mystical ?? 0) >= 1024) c.push([`.MYSTICAL ${fmtBytes(it.mystical).toUpperCase()}`, TN.mid]);
    if (mode === "export" && it.remote === false) c.push(["NO REMOTE", TN.warn]);
    if (mode === "export" && !c.length) c.push(["CLONE ONLY", TN.dim]);
  }
  if (sec === "mcp" && it.oauth) c.push([mode === "import" ? "LOGIN AFTER" : "OAUTH", TN.warn]);
  if (sec === "plugins" && it.marketplace) c.push(["MARKETPLACE", TN.dim]);
  if (sec === "claude" && it.hook) c.push(["HOOK SCRIPT", TN.dim]);
  if (sec === "history" && it.transcripts) c.push([plural(it.transcripts, "TRANSCRIPT"), TN.mid]);
  if ((sec === "history" || sec === "bridge") && it.bytes) c.push([fmtBytes(it.bytes).toUpperCase(), TN.dim]);
  if (sec === "bridge") {
    if (it.keys) c.push([plural(it.keys, "KEY"), TN.mid]);
    if (it.add) c.push([`+${plural(it.add, "KEY")}`, TN.acc]);
    if (it.local || it.behind) c.push([`${it.local || it.behind} STAY`, TN.dim]);
    if (it.off?.length) c.push(["ARRIVES OFF", TN.warn]);
  }
  return c;
}

/** What a group's row says under its name. */
function groupSummary(sec: MoveSection, mode: "export" | "import", ctx: { loose?: string[]; from?: string; here?: string }): string {
  const it = sec.items;
  const sum = (f: (x: MoveItem) => number) => it.reduce((a, x) => a + f(x), 0);
  if (!it.length) return "Nothing here.";
  if (mode === "import") {
    if (sec.key === "repos") {
      const n = (d: string) => it.filter((x) => x.do === d).length;
      return [n("clone") && `${n("clone")} to clone`, n("present") && `${n("present")} already here`,
        n("skip") && `${n("skip")} where something else is`].filter(Boolean).join(" · ");
    }
    if (sec.key === "claude") return "Skills, agents and a CLAUDE.md that already exist here stay as they are.";
    if (sec.key === "history" && ctx.from && ctx.here) return `Paths rewritten from ${ctx.from} to ${ctx.here}, so History lists them and they resume.`;
    return "";
  }
  if (sec.key === "repos") {
    const bits = [sum((x) => x.unpushed ?? 0) && `${sum((x) => x.unpushed ?? 0)} commits no remote has`,
      sum((x) => x.stashes ?? 0) && plural(sum((x) => x.stashes ?? 0), "stash", "stashes"),
      sum((x) => (x.uncommitted ? 1 : 0)) && `uncommitted work in ${sum((x) => (x.uncommitted ? 1 : 0))}`,
      sum((x) => x.worktrees ?? 0) && plural(sum((x) => x.worktrees ?? 0), "worktree")].filter(Boolean);
    return `${bits.length ? `${bits.join(" · ")}. ` : ""}Each repo is cloned again from its remote there; the file carries only what the remote lacks.` +
      (ctx.loose?.length ? ` Not git, so left behind: ${ctx.loose.slice(0, 6).join(", ")}${ctx.loose.length > 6 ? " …" : ""}.` : "");
  }
  if (sec.key === "mcp") {
    const o = it.filter((x) => x.oauth).length;
    return `${it.slice(0, 5).map((x) => x.ref).join(", ")}${it.length > 5 ? ` +${it.length - 5}` : ""}.` +
      (o ? ` The ${o} that sign in with OAuth arrive logged out.` : "");
  }
  if (sec.key === "plugins") {
    const p = it.filter((x) => !x.marketplace), mk = it.length - p.length;
    return `${p.slice(0, 4).map((x) => x.ref.split("@")[0]).join(", ")}${p.length > 4 ? ` +${p.length - 4}` : ""}${mk ? `, from ${plural(mk, "marketplace", "marketplaces").toLowerCase()}` : ""}.`;
  }
  if (sec.key === "claude") {
    const dirs = new Map<string, number>();
    for (const x of it) if (x.dir) dirs.set(x.dir, (dirs.get(x.dir) ?? 0) + 1);
    return [...it.filter((x) => !x.dir && !x.hook).map((x) => x.ref),
      ...[...dirs].map(([d, n]) => `${n} ${n === 1 ? d.replace(/s$/, "") : d}`),
      it.some((x) => x.hook) && "the scripts your hooks run"].filter(Boolean).join(" · ") + ".";
  }
  if (sec.key === "history") {
    const proj = it.filter((x) => x.ref !== "prompts");
    return `${sum((x) => x.transcripts ?? 0)} transcripts in ${proj.length} projects, ${fmtBytes(sum((x) => x.bytes ?? 0))}.`;
  }
  const env = it.find((x) => x.ref === ".env"), db = it.find((x) => x.ref === "bridge.db");
  const state = it.filter((x) => x !== env && x !== db).length;
  return [env && `.env without its ${env.local ?? 0} per-machine keys`, state && plural(state, "settings file"),
    db && `a bridge.db snapshot (${fmtBytes(db.bytes)}), parked on arrival, not merged`].filter(Boolean).join(" · ") + ".";
}

function MoveCheck({ state, onClick, label }: { state: "on" | "off" | "part" | "na"; onClick?: () => void; label: string }) {
  return (
    <button
      role="checkbox"
      aria-checked={state === "on" ? true : state === "part" ? "mixed" : false}
      aria-label={label}
      disabled={state === "na"}
      onClick={onClick}
      style={{
        appearance: "none", width: 12, height: 12, padding: 0, flex: "none", position: "relative", background: "transparent",
        cursor: state === "na" ? "default" : "pointer",
        border: `1px ${state === "na" ? "dashed" : "solid"} color-mix(in srgb, var(--acc) ${state === "na" ? 22 : 50}%, transparent)`,
      }}
    >
      {state === "on" && <i style={{ position: "absolute", inset: 2, background: "var(--acc)" }} />}
      {state === "part" && <i style={{ position: "absolute", left: 2, right: 2, top: 4, height: 2, background: "var(--acc)" }} />}
    </button>
  );
}

const SHOW_ITEMS = 10;   // a group's items shown before "+N MORE"

/** One group of the EXPORT or IMPORT list: a tri-state box for the whole
 *  section, its summary, and the items under it when opened. */
function MoveGroup({ sec, mode, skip, setSkip, open, onOpen, first, ctx }: {
  sec: MoveSection; mode: "export" | "import"; skip: Set<string>; setSkip: (f: (s: Set<string>) => Set<string>) => void;
  open: boolean; onOpen: () => void; first: boolean; ctx: { loose?: string[]; from?: string; here?: string };
}) {
  const [all, setAll] = useState(false);
  const na = (x: MoveItem) => mode === "import" && MOVE_NA.has(x.do ?? "");
  const live = sec.items.filter((x) => !na(x));
  const off = live.filter((x) => skip.has(`${sec.key}:${x.ref}`)).length;
  const state = !live.length ? "na" : off === 0 ? "on" : off === live.length ? "off" : "part";
  const flip = () => setSkip((s) => {
    const n = new Set(s);
    for (const x of live) { const k = `${sec.key}:${x.ref}`; if (state === "off") n.delete(k); else n.add(k); }
    return n;
  });
  // Work no remote has first: unpushed commits, then uncommitted changes, then
  // stashes and worktrees, then loose files. Ten rows in, a clean repo can wait.
  const weight = (x: MoveItem) => (x.unpushed ? 8 : 0) + (x.uncommitted ? 4 : 0) +
    (x.stashes || x.worktrees ? 2 : 0) + (x.config || x.untracked ? 1 : 0);
  const items = sec.key === "repos" ? [...sec.items].sort((a, b) => weight(b) - weight(a)) : sec.items;
  const shown = all ? items : items.slice(0, SHOW_ITEMS);
  const groupChips: ChipSpec[] = [];
  if (mode === "import" && sec.key !== "repos") {
    const n = new Map<string, number>();
    for (const x of sec.items) if (x.do && DO_CHIP[x.do]) n.set(x.do, (n.get(x.do) ?? 0) + 1);
    for (const [d, k] of n) groupChips.push([`${k} ${DO_CHIP[d][0]}`, DO_CHIP[d][1]]);
    const o = sec.items.filter((x) => x.oauth).length;
    if (sec.key === "mcp" && o) groupChips.push([`${o} NEED A LOGIN AFTER`, TN.warn]);
    if (sec.key === "bridge" && sec.items.some((x) => x.off?.length)) groupChips.push(["RIVENDELL ARRIVES OFF", TN.warn]);
  }
  const summary = groupSummary(sec, mode, ctx) + (mode === "export" && off && state === "part" ? ` ${off} unticked.` : "");
  return (
    <div data-row={MOVE_GROUP[sec.key]} style={{ marginTop: first ? 0 : 13, paddingTop: first ? 0 : 13, borderTop: first ? undefined : RULE }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 11 }}>
        <span style={{ marginTop: 2 }}><MoveCheck state={state} onClick={flip} label={MOVE_GROUP[sec.key]} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <button onClick={onOpen} aria-expanded={open} disabled={!sec.items.length}
            style={{ appearance: "none", border: 0, background: "none", padding: 0, width: "100%", cursor: sec.items.length ? "pointer" : "default", display: "flex", alignItems: "center", gap: 8, fontFamily: "inherit", textAlign: "left" }}>
            <span style={{ fontSize: "var(--t10)", letterSpacing: 1.5, color: state === "off" ? "var(--txl)" : "var(--txb)" }}>{MOVE_GROUP[sec.key]}</span>
            {sec.items.length > 0 && <span style={{ fontFamily: "var(--mono)", fontSize: "var(--t10)", color: state === "off" ? "var(--txl)" : "var(--txm)" }}>{sec.items.length}</span>}
            <span style={{ flex: 1 }} />
            {sec.items.length > 0 && (open ? <ChevronDown size={13} color="var(--txd)" /> : <ChevronRight size={13} color="var(--txd)" />)}
          </button>
          {summary && <div style={{ fontSize: "var(--t95)", color: "var(--txd)", marginTop: 4, lineHeight: 1.6 }}>{summary}</div>}
          {groupChips.length > 0 && <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>{groupChips.map((c) => <MoveChip key={c[0]} c={c} />)}</div>}
          {open && (
            <div style={{ margin: "11px 0 2px", borderLeft: "1px dashed color-mix(in srgb, var(--acc) 16%, transparent)", paddingLeft: 12 }}>
              {shown.map((x) => {
                const k = `${sec.key}:${x.ref}`;
                const s = na(x) ? "na" : skip.has(k) ? "off" : "on";
                return (
                  <div key={x.ref} style={{ display: "flex", alignItems: "center", gap: 9, padding: "4px 0", minHeight: 24 }}>
                    <MoveCheck state={s} label={x.ref}
                      onClick={() => setSkip((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
                    <span title={x.ref} style={{ fontFamily: "var(--mono)", fontSize: "var(--t105)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, color: s === "off" ? "var(--txl)" : s === "na" ? "var(--txf)" : "var(--tx)" }}>
                      {x.label ?? x.ref}
                    </span>
                    <span style={{ display: "flex", gap: 4, flex: "none", marginLeft: "auto" }}>
                      {itemChips(sec.key, x, mode).map((c) => <MoveChip key={c[0]} c={c} />)}
                    </span>
                  </div>
                );
              })}
              {items.length > SHOW_ITEMS && (
                <button onClick={() => setAll(!all)} style={{ appearance: "none", border: 0, background: "none", cursor: "pointer", padding: "6px 0 2px", fontFamily: "inherit", fontSize: "var(--t9)", letterSpacing: 1, color: "var(--txd)" }}>
                  {all ? "− FEWER" : `+ ${items.length - SHOW_ITEMS} MORE`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The skip list the bridge takes: a whole section when none of it is ticked. */
function toSkip(sections: MoveSection[], skip: Set<string>, mode: "export" | "import"): string[] {
  const out: string[] = [];
  for (const s of sections) {
    const live = s.items.filter((x) => !(mode === "import" && MOVE_NA.has(x.do ?? "")));
    const off = live.filter((x) => skip.has(`${s.key}:${x.ref}`));
    if (live.length && off.length === live.length) out.push(s.key);
    else out.push(...off.map((x) => `${s.key}:${x.ref}`));
  }
  return out;
}

function MoveList({ sections, mode, skip, setSkip, ctx, stays }: {
  sections: MoveSection[]; mode: "export" | "import"; skip: Set<string>;
  setSkip: (f: (s: Set<string>) => Set<string>) => void; ctx: { loose?: string[]; from?: string; here?: string }; stays: string;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(["repos"]));
  return (
    <div style={CARD}>
      {sections.map((s, i) => (
        <MoveGroup key={s.key} sec={s} mode={mode} skip={skip} setSkip={setSkip} first={i === 0} ctx={ctx}
          open={open.has(s.key)} onOpen={() => setOpen((o) => { const n = new Set(o); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })} />
      ))}
      <div style={{ marginTop: 13, paddingTop: 13, borderTop: RULE, display: "flex", gap: 11, alignItems: "flex-start" }}>
        <Lock size={12} strokeWidth={1.7} aria-hidden style={{ color: "var(--txf)", marginTop: 1, flex: "none" }} />
        <div>
          <div style={{ fontSize: "var(--t10)", letterSpacing: 1.5, color: "var(--txf)" }}>STAYS ON EACH MACHINE</div>
          <div style={{ fontSize: "var(--t95)", color: "var(--txf)", marginTop: 4, lineHeight: 1.6 }}>{stays}</div>
        </div>
      </div>
    </div>
  );
}

function BigBtn({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      appearance: "none", cursor: disabled ? "default" : "pointer", border: "1px solid var(--acc)", background: "var(--acc)",
      color: "var(--acc-on)", fontFamily: "inherit", fontSize: "var(--t11)", letterSpacing: 2, padding: "9px 20px",
      opacity: disabled ? 0.4 : 1, flex: "none",
    }}>
      {children}
    </button>
  );
}

const isStale = (e: Error) => e.message === "not found";
const STALE_MSG = "The bridge is running older code than this dashboard, so it has no MOVE yet. Restart it (SYSTEM ▸ PLATFORM) and this page fills in.";

function MoveExport({ busy }: { busy: boolean }) {
  const planQ = useQuery(setq.movePlan());
  const plan: MovePlan | null = planQ.data ?? null;
  const err = !plan && planQ.error ? (isStale(planQ.error) ? STALE_MSG : `Couldn't look at this machine: ${planQ.error.message}`) : null;
  const [skip, setSkip] = useState<Set<string>>(() => new Set());
  const [typed, setOut] = useState<string | null>(null);
  const out = typed ?? plan?.out ?? "";
  const [startErr, setStartErr] = useState("");
  if (err) return <Placeholder icon={TriangleAlert}>{err}</Placeholder>;
  if (!plan) return <Placeholder icon={LoaderCircle} spin>looking at this machine: its repos, MCP servers, history…</Placeholder>;
  const sk = toSkip(plan.sections, skip, "export");
  const count = (k: MoveSectionKey) => {
    const s = plan.sections.find((x) => x.key === k);
    return s && !sk.includes(k) ? s.items.filter((x) => !skip.has(`${k}:${x.ref}`)).length : 0;
  };
  const start = () => {
    setStartErr("");
    api.moveExport(out, sk).catch((e: Error) => setStartErr(e.message));
  };
  return (
    <>
      <Section title="WHAT GOES" icon={Package}
        desc="Everything here that no remote keeps. Untick what the next machine shouldn't get."
        info="Repos are cloned again from their remotes on the next machine; the file carries only what no remote has: commits on no remote, stashes, the uncommitted diff, untracked files and git-ignored config such as .env. MCP servers and plugins go back through the claude CLI, and history is rewritten to the new home and BASE_PATH so it lists and resumes.">
        <MoveList sections={plan.sections} mode="export" skip={skip} setSkip={setSkip} ctx={{ loose: plan.loose }}
          stays="Logins (Claude, gh, MCP sign-ins), the Telegram bot token and chat list, BASE_PATH and the tunnel. Rivendell links arrive switched OFF." />
      </Section>
      <Section title="THE FILE" icon={FileArchive} top
        desc="Where the export is written. It holds secrets: move it straight to the next machine, import it, then delete it.">
        <div style={CARD}>
          <div style={{ ...CAPTION, width: "auto", marginBottom: 6 }}>SAVE AS</div>
          <input value={out} onChange={(e) => setOut(e.target.value)} spellCheck={false} aria-label="save as"
            style={{ ...field, width: "100%", fontFamily: "var(--mono)", letterSpacing: 0, fontSize: "var(--t105)" }} />
          <div style={{ ...NOTE, marginTop: 6 }}>Written so only you can read it (0600).</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 18 }}>
          <span style={{ fontSize: "var(--t95)", color: "var(--txd)", lineHeight: 1.6 }}>
            {busy ? "A move is running; follow it in the dock."
              : `${count("repos")} repos · ${count("mcp")} MCP · ${count("plugins")} plugins · ${count("claude") ? "Claude Code" : "no Claude Code"} · ${count("history")} history projects · ${count("bridge") ? "bridge" : "no bridge"}`}
          </span>
          <span style={{ flex: 1 }} />
          <BigBtn disabled={busy || !out.trim()} onClick={start}>▸ EXPORT</BigBtn>
        </div>
        {startErr && <div style={{ ...NOTE, color: "var(--err)", textAlign: "right" }}>{startErr}</div>}
      </Section>
    </>
  );
}

const dateOf = (t?: number) => (t ? new Date(t * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

function MoveImported({ job }: { job: MoveJob }) {
  const [full, setFull] = useState(false);
  const rep = (job.result?.report ?? {}) as Record<string, Record<string, unknown[]>>;
  const list = (s: string, k: string) => rep[s]?.[k] ?? [];
  const nums = (s: string, k: string, re: RegExp) => list(s, k).reduce<number>((a, x) =>
    a + (typeof x === "number" ? x : Number(String(x).match(re)?.[1] ?? 0)), 0);
  const failed = Object.values(rep).reduce((a, sec) => a + (sec.failed?.length ?? 0), 0);
  const stats: [number, string, string?][] = [
    [list("repos", "cloned").length, "REPOS CLONED"], [list("repos", "worktrees").length, "WORKTREES"],
    [nums("repos", "unpushed", /: (\d+) commit/), "COMMITS RESTORED"], [nums("repos", "stashes", /: (\d+)$/), "STASHES"],
    [list("mcp", "added").length, "MCP SERVERS"], [list("plugins", "added").length, "PLUGINS"],
    [nums("history", "transcripts", /(\d+)/), "TRANSCRIPTS"],
    failed ? [failed, "FAILED", "var(--err)"] : [list("repos", "parked").length + list("bridge", "parked").length, "PARKED", "var(--txm)"],
  ];
  const next = job.next ?? [];
  return (
    <>
      <Section title="IMPORTED" icon={CircleCheck}
        desc={<>From {job.title}{job.ended ? ` on ${dateOf(job.ended)}` : ""}, in {fmtDur(job.elapsed)}. The full report is kept in <span style={{ fontFamily: "var(--mono)" }}>{job.result?.park}</span>.</>}>
        <div style={{ ...CARD, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "14px 18px" }}>
          {stats.map(([v, l, tone]) => (
            <div key={l} style={{ padding: "4px 0" }}>
              <div className="glow" style={{ fontSize: "var(--t22)", color: tone ?? "var(--txb)", lineHeight: 1.1 }}>{v}</div>
              <div style={{ fontSize: "var(--t8)", letterSpacing: 1.5, color: "var(--txd)", marginTop: 5 }}>{l}</div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="WHAT'S LEFT" icon={ListChecks} top
        desc="Things only you can do. They stay on the dock card too, until you dismiss it.">
        {next.length === 0 ? (
          <Placeholder icon={CircleCheck}>Nothing left: it's all in.</Placeholder>
        ) : (
          <div style={CARD}>
            {next.map((n, i) => {
              const [label, act, danger] = nextAction(n);
              return (
                <Row key={n.key} first={i === 0}
                  label={<><span style={{ fontFamily: "var(--mono)", color: "var(--purple)", marginRight: 10 }}>{i + 1}</span><span style={{ color: "var(--txb)" }}>{nextLabel(n).toUpperCase()}</span></>}
                  desc={<>{n.text}{n.items?.length ? <> <span style={{ color: "var(--txm)" }}>{n.items.join(" · ")}</span></> : null}</>}>
                  <MiniBtn danger={danger} onClick={act}>{label}</MiniBtn>
                </Row>
              );
            })}
          </div>
        )}
      </Section>
      <Section title="FULL REPORT" icon={ScrollText} top>
        <div style={CARD}>
          <button onClick={() => setFull(!full)} aria-expanded={full} style={{ appearance: "none", border: 0, background: "none", padding: 0, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, width: "100%", fontFamily: "inherit" }}>
            {full ? <ChevronDown size={13} color="var(--txd)" /> : <ChevronRight size={13} color="var(--txd)" />}
            <span style={KEY_TX}>{full ? "HIDE" : "SHOW EVERY LINE"}</span>
            <span style={{ flex: 1 }} />
            <span style={{ fontSize: "var(--t95)", color: "var(--txd)" }}>
              {Object.entries(rep).map(([s, keys]) => `${s} ${Object.keys(keys).length}`).join(" · ")}
            </span>
          </button>
          {full && (
            <pre style={{ margin: "12px 0 0", fontFamily: "var(--mono)", fontSize: "var(--t95)", color: "var(--txm)", lineHeight: 1.6, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {Object.entries(rep).map(([s, keys]) => `${s}\n${Object.entries(keys).map(([k, items]) =>
                `  ${k}: ${items.every((x) => typeof x === "number") ? items.reduce<number>((a, x) => a + (x as number), 0) : items.join(", ")}`).join("\n")}`).join("\n")}
            </pre>
          )}
        </div>
      </Section>
      <div style={{ display: "flex", marginTop: 18 }}>
        <span style={{ flex: 1 }} />
        <MiniBtn onClick={() => void api.moveDismiss(job.id)}>IMPORT ANOTHER FILE</MiniBtn>
      </div>
    </>
  );
}

function MoveImport({ jobs, busy }: { jobs: MoveJob[]; busy: boolean }) {
  const filesQ = useQuery(setq.moveFiles());
  const readQ = useQuery(setq.moveRead());
  const files: MoveFile[] | null = filesQ.data?.files ?? null;
  const read: MoveRead | null | undefined = readQ.data ? readQ.data.read : readQ.isError ? null : undefined;
  const err = !files && filesQ.error ? (isStale(filesQ.error) ? STALE_MSG : filesQ.error.message) : null;
  const [path, setPath] = useState("");
  const [startErr, setStartErr] = useState("");
  const [skip, setSkip] = useState<Set<string>>(() => new Set());
  // A move that ends leaves a file, or reads one: read both again.
  const ended = jobs.filter((j) => j.status !== "running").map((j) => j.id).join();
  const seen = useRef(ended);
  useEffect(() => {
    if (seen.current === ended) return;
    seen.current = ended;
    void reread(setq.moveFiles().queryKey);
    void reread(setq.moveRead().queryKey);
  }, [ended]);
  const running = jobs.find((j) => j.status === "running");
  const last = [...jobs].reverse().find((j) => j.kind === "import");
  const go = (p: Promise<unknown>) => { setStartErr(""); p.catch((e: Error) => setStartErr(e.message)); };

  if (err) return <Placeholder icon={TriangleAlert}>{err}</Placeholder>;
  if (running && running.kind !== "export")
    return <Placeholder icon={LoaderCircle} spin>{running.kind === "read" ? `reading ${running.title}` : `importing from ${running.title}`}… follow it in the dock.</Placeholder>;
  if (last?.status === "done") return <MoveImported job={last} />;
  if (read === undefined || files === null) return <Placeholder icon={LoaderCircle} spin>looking for move files…</Placeholder>;

  if (read) {
    const sk = toSkip(read.sections, skip, "import");
    const count = (k: MoveSectionKey) => {
      const s = read.sections.find((x) => x.key === k);
      return s && !sk.includes(k) ? s.items.filter((x) => !MOVE_NA.has(x.do ?? "") && !skip.has(`${k}:${x.ref}`)).length : 0;
    };
    const f = read.from;
    return (
      <>
        <Section title="THE FILE" icon={FileArchive} desc="Read: unpacked and dry-run. Nothing here has changed yet.">
          <div style={CARD}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <FileArchive size={14} strokeWidth={1.7} color="var(--purple)" style={{ flex: "none" }} />
              <span style={{ fontFamily: "var(--mono)", fontSize: "var(--t105)", color: "var(--txb)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{read.file.split("/").pop()}</span>
              <span style={{ flex: 1 }} />
              <span style={{ fontFamily: "var(--mono)", fontSize: "var(--t95)", color: "var(--txd)" }}>{fmtBytes(read.bytes)}</span>
            </div>
            <div style={{ fontSize: "var(--t95)", color: "var(--txd)", marginTop: 5, paddingLeft: 22, fontFamily: "var(--mono)" }}>{read.file}</div>
            <div style={{ ...ASIDE, margin: "10px 0 0 22px", display: "grid", gridTemplateColumns: "44px 1fr", rowGap: 3 }}>
              <span style={{ letterSpacing: 1.5, color: "var(--txl)" }}>FROM</span>
              <span style={{ color: "var(--txm)" }}>{[f.host, f.platform, f.base].filter(Boolean).join(" · ")}</span>
              <span style={{ letterSpacing: 1.5, color: "var(--txl)" }}>MADE</span>
              <span style={{ color: "var(--txm)" }}>{[dateOf(f.at), f.mystical && `mystical ${f.mystical}`, f.claude].filter(Boolean).join(" · ")}</span>
              {read.only?.length ? <><span style={{ letterSpacing: 1.5, color: "var(--txl)" }}>ONLY</span><span style={{ color: "var(--txm)" }}>{read.only.join(", ")} (a top-up)</span></> : null}
            </div>
          </div>
        </Section>
        <Section title="WHAT COMES IN" icon={PackageOpen} top
          desc="What the file holds and what each part does here. This machine wins every conflict; whatever can't apply is parked, never dropped.">
          <MoveList sections={read.sections} mode="import" skip={skip} setSkip={setSkip}
            ctx={{ from: f.base, here: (read as MoveRead & { here?: string }).here }}
            stays="Your logins, bot token, BASE_PATH, DASH_TOKEN and tunnel. The per-machine .env keys in the file are skipped." />
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 18 }}>
            <span style={{ fontSize: "var(--t95)", color: "var(--txd)" }}>
              {busy ? "A move is running; follow it in the dock."
                : `${count("repos")} repos · ${count("plugins")} plugins · ${count("claude")} Claude files · ${count("mcp")} MCP · ${count("history")} history · ${count("bridge") ? "bridge" : "no bridge"}`}
            </span>
            <span style={{ flex: 1 }} />
            <MiniBtn disabled={busy} onClick={() => void api.moveForget()}>FORGET FILE</MiniBtn>
            <BigBtn disabled={busy} onClick={() => go(api.moveImport(sk))}>{last ? "▸ IMPORT AGAIN" : "▸ IMPORT"}</BigBtn>
          </div>
          {startErr && <div style={{ ...NOTE, color: "var(--err)", textAlign: "right" }}>{startErr}</div>}
        </Section>
      </>
    );
  }

  return (
    <Section title="THE FILE" icon={FileArchive}
      desc="Move files in your home, Downloads, Desktop and the bridge's incoming folder. READ unpacks one and works out what it would do; nothing changes until IMPORT.">
      <div style={CARD}>
        {files.length === 0 && (
          <div style={{ ...NOTE, marginTop: 0 }}>No mystical-move-*.tar.gz in those folders. Give its path below.</div>
        )}
        {files.map((x, i) => (
          <Row key={x.path} first={i === 0}
            label={<span style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--mono)", letterSpacing: 0, color: "var(--tx)" }}><FileArchive size={14} strokeWidth={1.7} color="var(--txd)" />{x.name}</span>}
            desc={<span style={{ paddingLeft: 22 }}>{x.dir} · {dateOf(x.mtime)} · {fmtBytes(x.bytes)}</span>}>
            <MiniBtn disabled={busy} onClick={() => go(api.moveStartRead(x.path))}>READ</MiniBtn>
          </Row>
        ))}
        <Row first={files.length === 0} label="OR A PATH">
          <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/path/to/mystical-move-….tar.gz" spellCheck={false}
            onKeyDown={(e) => { if (e.key === "Enter" && path.trim()) go(api.moveStartRead(path.trim())); }}
            style={{ ...field, width: 380, fontFamily: "var(--mono)", letterSpacing: 0 }} />
          <MiniBtn disabled={busy || !path.trim()} onClick={() => go(api.moveStartRead(path.trim()))}>READ</MiniBtn>
        </Row>
      </div>
      {startErr && <div style={{ ...NOTE, color: "var(--err)" }}>{startErr}</div>}
      {busy && <div style={NOTE}>A move is running; follow it in the dock.</div>}
    </Section>
  );
}

const NO_JOBS: MoveJob[] = [];
const NO_ENV: EnvSetting[] = [];

function MovePanel() {
  // The dock's SETTINGS ▸ and REVIEW ▸ name the page to land on.
  // MOVE opens on its two ways side by side (2026-11-06, B · TWO WAYS); the dock's
  // SETTINGS ▸ and REVIEW ▸ still land straight on the page they name.
  const [sub, setSub] = useState<MoveSub | "home">(() => {
    const f = takeSettingsFocus();
    return f === "import" ? "import" : f === "export" ? "export" : "home";
  });
  // Each start is a POST under /local/move/, which invalidates the jobs (lib/queries CHANGES).
  const jobs = useQuery({ ...setq.moveJobs(), refetchInterval: (q) =>
    q.state.data?.jobs.some((j) => j.status === "running") ? 1000 : q.state.error ? 10000 : 5000,
  }).data?.jobs ?? NO_JOBS;
  const running = jobs.find((j) => j.status === "running");
  if (sub === "home") return <MoveHome jobs={jobs} running={running} onGo={setSub} />;
  const way = MOVE_SUBS.find((t) => t.key === sub)!;
  return (
    <>
      <div className="mv-back">
        <button onClick={() => setSub("home")}><ChevronRight size={13} aria-hidden style={{ transform: "rotate(180deg)" }} />Both ways</button>
        <span><way.icon size={13} strokeWidth={1.7} aria-hidden />{sub === "export" ? "Send this machine away" : "Bring a bridge here"}</span>
      </div>
      {sub === "export" && <MoveExport busy={!!running} />}
      {sub === "import" && <MoveImport jobs={jobs} busy={!!running} />}
    </>
  );
}

/** MOVE's landing: what leaving would carry, what is waiting to come in, and the
 *  moves already made — with the file one left behind, which still takes disk. */
function MoveHome({ jobs, running, onGo }: { jobs: MoveJob[]; running?: MoveJob; onGo: (s: MoveSub) => void }) {
  const planQ = useQuery(setq.movePlan());
  const filesQ = useQuery(setq.moveFiles());
  const plan: MovePlan | null | undefined = planQ.data ?? (planQ.isError ? null : undefined);
  const files: MoveFile[] | null = filesQ.data?.files ?? (filesQ.isError ? [] : null);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const sec = (k: MoveSectionKey) => plan?.sections.find((x) => x.key === k)?.items ?? [];
  const sum = (k: MoveSectionKey, f: (i: MoveItem) => number) => sec(k).reduce((a, i) => a + f(i), 0);
  const unpushed = sum("repos", (i) => i.unpushed ?? 0);
  const withWork = sec("repos").filter((i) => (i.unpushed ?? 0) > 0).length;
  const plugins = sec("plugins").filter((i) => !i.marketplace && !i.ref.startsWith("marketplace")).length;
  const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const past = [...jobs].filter((j) => j.status !== "running").reverse();
  const shown = (files ?? []).filter((f) => !gone.has(f.path));
  async function drop(f: MoveFile) {
    if (!(await askConfirm(`Delete ${f.name}? It frees ${fmtBytes(f.bytes)}; a move that already ran keeps everything it brought in.`, { ok: "Delete" }))) return;
    try { await api.moveDelete(f.path); setGone((g) => new Set(g).add(f.path)); }
    catch (e) { notify("error", (e as Error).message); }
  }
  return (
    <>
      <div className="mv-ways">
        <div className="mv-way">
          <span className="mv-ic"><HardDriveUpload size={18} strokeWidth={1.7} aria-hidden /></span>
          <h3>Send this machine away</h3>
          <p>One file with everything a new machine needs. Sign-ins stay behind.</p>
          {plan === undefined && <div className="mv-wait">looking at this machine: its repos, MCP servers, history…</div>}
          {plan === null && <div className="mv-wait">couldn't read this machine; the export page says why.</div>}
          {plan && (
            <ul>
              <li><b>{unpushed}</b>unpushed commit{unpushed === 1 ? "" : "s"}{withWork ? ` in ${withWork} repo${withWork === 1 ? "" : "s"}` : ""}</li>
              <li><b>{fmtBytes(sum("history", (i) => i.bytes ?? 0))}</b>chat history, {sec("history").length} project{sec("history").length === 1 ? "" : "s"}</li>
              <li><b>{sec("mcp").length} + {plugins}</b>MCP servers and plugins</li>
              <li><b>{fmtBytes(sum("bridge", (i) => i.bytes ?? 0))}</b>bridge settings and accounts</li>
            </ul>
          )}
          <div className="mv-foot"><MiniBtn primary disabled={!!running} onClick={() => onGo("export")}>Choose what goes</MiniBtn></div>
        </div>
        <div className="mv-way">
          <span className="mv-ic"><HardDriveDownload size={18} strokeWidth={1.7} aria-hidden /></span>
          <h3>Bring a bridge here</h3>
          <p>Read a move file first: you see what it holds before anything is written.</p>
          {files === null ? <div className="mv-wait">looking for move files…</div>
            : shown.length === 0 ? <div className="mv-wait">No move file on this machine yet. Copy one into your home folder.</div>
            : shown.slice(0, 2).map((f) => (
              <div key={f.path} className="mv-file">
                <FileArchive size={16} strokeWidth={1.7} aria-hidden />
                <div><b title={f.path}>{f.name}</b><span>{f.dir} · {fmtBytes(f.bytes)} · {day(f.mtime)}</span></div>
              </div>
            ))}
          <div className="mv-foot"><MiniBtn disabled={!!running} onClick={() => onGo("import")}>{shown.length ? "Read it" : "Import"}</MiniBtn></div>
        </div>
      </div>
      <Section title="PAST MOVES" top desc={past.length ? undefined : shown.length ? "No move ran from this dashboard yet; a file one left is still here." : "None yet."}>
        {(past.length > 0 || shown.length > 0) && (
          <div className="mv-past">
            {past.map((j) => (
              <div key={j.id} className="mv-row">
                <span className={`mv-st ${j.status}`}>{j.status === "done" ? "✓" : j.status === "failed" ? "✕" : "–"}</span>
                <div><b>{j.kind === "export" ? "Exported" : j.kind === "read" ? "Read" : "Imported"} {j.title}</b>
                  <span>{day(j.ended ?? j.started)}{j.result?.bytes ? ` · ${fmtBytes(j.result.bytes)}` : ""}{j.status !== "done" ? ` · ${j.status}` : ""}</span></div>
              </div>
            ))}
            {shown.map((f) => (
              <div key={f.path} className="mv-row">
                <span className="mv-st"><FileArchive size={13} strokeWidth={1.7} aria-hidden /></span>
                <div><b>{f.name}</b><span>still on disk · {fmtBytes(f.bytes)}</span></div>
                <MiniBtn danger onClick={() => void drop(f)}>Delete file</MiniBtn>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

/** A search box that lists matches as you type and sets nothing until one is
 *  picked, by click or ↑↓ + Enter: the weather city and the world clocks'
 *  zones. A bare box that waited for Enter read as "how do I put this in". */
function SearchPick<T>({ placeholder, find, label, hint, onPick, width = 240 }: {
  placeholder: string;
  /** The matches, or why there are none ("No match", a lookup error). */
  find: (q: string) => Promise<T[] | string>;
  label: (x: T) => string;
  hint?: (x: T) => string;
  onPick: (x: T) => void;
  width?: number;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<T[]>([]);
  const [why, setWhy] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const id = useId();
  useEffect(() => {
    if (!q.trim()) { setHits([]); setWhy(null); return; }
    let live = true;
    const t = window.setTimeout(() => void find(q).then((r) => {
      if (!live) return;
      const list = typeof r === "string" ? [] : r;
      setHits(list);
      setAt(0);
      setWhy(typeof r === "string" ? r : list.length ? null : "No match");
    }), 220);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const pick = (x: T) => { onPick(x); setQ(""); };
  return (
    <div className="set-pick" style={{ width }}>
      <input value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => setQ("")} placeholder={placeholder}
        role="combobox" aria-expanded={hits.length > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={hits.length ? `${id}-${at}` : undefined}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && hits.length) { e.preventDefault(); setAt((i) => Math.min(i + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp" && hits.length) { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter" && hits[at]) { e.preventDefault(); pick(hits[at]); }
          else if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); }   // the box, not the dialog
        }} />
      {q && (hits.length > 0 || why) && (
        <div id={id} role="listbox" className="set-pick-list">
          {why ? <div className="set-pick-why">{why}</div> : hits.map((x, i) => (
            <div key={label(x) + i} id={`${id}-${i}`} role="option" aria-selected={i === at}
              onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pick(x); }}>
              <span>{label(x)}</span>{hint && <small>{hint(x)}</small>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** APPEARANCE ▸ CLOCK & WEATHER: what the Clock and its Almanac show. The
 *  12H switch is the store the transcript's turn clocks read too
 *  (lib/surfaces); the city and units live on the bridge (bridge/weather.py);
 *  the world clocks are this browser's (HudSettings.clocks). */
function ClockWeather({ settings, onPatch, weather, onSetUnit, onSetPlace }: {
  settings: HudSettings;
  onPatch: (p: Partial<HudSettings>) => void;
  weather: Weather;
  onSetUnit: (unit: string) => Promise<string | null>;
  onSetPlace: (p: Place) => Promise<string | null>;
}) {
  const h12 = useClock12();
  const voice = useVoice();
  const [err, setErr] = useState<string | null>(null);
  const clocks = settings.clocks;
  const put = (i: number, c: WorldClock | null) => {
    const next = [...clocks];
    if (c) next[i] = c; else next.splice(i, 1);
    onPatch({ clocks: next.filter(Boolean) });
  };
  const findPlace = async (q: string) => {
    const r = await queryClient.fetchQuery(setq.weatherSearch({ q })).catch((e: Error) => ({ error: e.message, results: undefined }));
    return r.error ?? r.results ?? [];
  };
  // Not one already picked, nor this browser's own zone, which the Almanac shows as "you".
  const home = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const findZone = async (q: string) => matchZones(q, zoneList().filter((z) => z !== home && !clocks.some((c) => c.zone === z)));
  const zoneHint = (z: string) => { const t = zoneTime(z, Date.now(), h12); return `${t.time}${t.ampm && ` ${t.ampm}`} · ${fmtOffset(t.offset)}`; };
  return (
    <div style={CARD}>
      <Row first label="TIME FORMAT" desc="the Clock, the Almanac and every time in the transcript">
        <div style={{ width: 160 }}>
          <Segmented options={[{ label: "24H", value: "24" }, { label: "12H", value: "12" }]}
            value={h12 ? "12" : "24"} onPick={(v) => setClock12(v === "12")} />
        </div>
      </Row>
      <Row label="UNITS" desc="temperature and wind speed">
        <div style={{ width: 160 }}>
          <Segmented options={[{ label: "°C", value: "C" }, { label: "°F", value: "F" }]}
            value={weather.unit} onPick={(u) => void onSetUnit(u === "F" ? "fahrenheit" : "celsius")} />
        </div>
      </Row>
      <Row label="WEATHER CITY"
        desc={err ? <span style={{ color: "var(--err)" }}>{err}</span> : <>Now {placeName(weather.loc)}. Type a few letters, then pick the place.</>}>
        <SearchPick placeholder="Search a city…" find={findPlace} label={(p) => p.name}
          onPick={(p) => void onSetPlace(p).then(setErr)} />
      </Row>
      {[0, 1].map((i) => {
        const c = clocks[i];
        return (
          <Row key={i} label={`WORLD CLOCK ${i + 1}`}
            desc={c ? <>{zoneCity(c.zone)}, {zoneHint(c.zone)}{c.pin ? " · in the header" : ""}</> : "Search a city or a region: Amsterdam, New York, Europe…"}>
            <SearchPick width={200} placeholder={c ? `Change ${zoneCity(c.zone)}…` : "Search a time zone…"}
              find={findZone} label={(z) => z.replace(/_/g, " ")} hint={zoneHint}
              onPick={(zone) => put(i, { zone, pin: c?.pin ?? false })} />
            {c && (
              <>
                <span style={KEY_TX}>{voice("HEADER")}</span>
                <Switch on={c.pin} onClick={() => put(i, { ...c, pin: !c.pin })} label={`Show ${zoneCity(c.zone)} in the header`} />
                <MiniBtn onClick={() => put(i, null)} title={`Remove ${zoneCity(c.zone)}`}>REMOVE</MiniBtn>
              </>
            )}
          </Row>
        );
      })}
    </div>
  );
}

// ---- SYSTEM's tabs ------------------------------------------------------------
// SYSTEM was fifteen sections in one 8-screen scroll; five tabs now (2026-11-06,
// B · TABS): the bridge itself, how runs start, Telegram, disk, and the tuning
// nobody needs daily. A search hit or a deep link names a section; it opens the
// tab that holds it.
type SysTab = "overview" | "runs" | "telegram" | "storage" | "advanced";
const SYS_TABS: { key: SysTab; label: string }[] = [
  { key: "overview", label: "Overview" }, { key: "runs", label: "Runs" }, { key: "telegram", label: "Telegram" },
  { key: "storage", label: "Storage" }, { key: "advanced", label: "Advanced" },
];
const SYS_ENV: Record<SysTab, string[]> = {
  overview: [], storage: [],
  runs: ["RUNS", "PROJECTS", "BROWSER", "DEV SERVER", "UPLOADS"],
  telegram: ["ACCESS", "SERVERS", "TUNNEL"],
  advanced: ["AI TUNING"],
};
function sysTabOf(sec: string | null | undefined): SysTab {
  if (!sec) return "overview";
  if (sec === "STORAGE") return "storage";
  if (sec === "BOT ON THIS MACHINE") return "telegram";
  if (sec === "HTTP INSPECTOR") return "advanced";
  return (Object.keys(SYS_ENV) as SysTab[]).find((t) => SYS_ENV[t].includes(sec)) ?? "overview";
}

// ---- LIVE RAIL ----------------------------------------------------------------
// Each rail row says what its page is set to, so you can read your setup without
// opening ten pages (2026-11-06, .mystical/design-drafts/settings-pages, A · LIVE RAIL).
// Quiet grey text; amber only when the page wants you (a login signed out).
// The same reads the pages make themselves, so a page opened after asks nothing again.
type Readout = { text: string; want?: boolean };
const titled = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

function useRailReadouts(settings: HudSettings, projectCount: number, plugins: Record<string, boolean>,
  project: string | null): Partial<Record<Tab, Readout>> {
  const skills = useQuery(setq.skills({ project: project || undefined })).data;
  const live = {
    accounts: useQuery(main.accounts()).data?.accounts,
    workspaces: useQuery(setq.workspaces()).data?.workspaces.length,
    skills: skills && skills.project.length + skills.system.length,
    // The scan walks every repo's .mystical/ (~2 s): once per page load is plenty for a count.
    storage: useQuery({ ...setq.storage(), staleTime: Infinity }).data?.bytes,
  };
  const out: Partial<Record<Tab, Readout>> = {
    appearance: { text: titled(themeDef(settings.theme).name) },
    transcript: { text: settings.layout === "compact" ? "Compact" : "Default" },
    notifications: { text: settings.push ? (settings.pushSound ? "Pop-up · sound" : "Pop-up") : "Bell only" },
    projects: { text: String(projectCount) },
  };
  const installed = Object.values(plugins).filter(Boolean).length;
  if (installed) out.integrations = { text: `${installed} on` };
  if (live.workspaces !== undefined) out.workspaces = { text: String(live.workspaces) };
  if (live.skills !== undefined) out.skills = { text: String(live.skills) };
  if (live.storage !== undefined) out.system = { text: fmtBytes(live.storage) };
  if (live.accounts) {
    const out_ = live.accounts.filter((a) => !a.disabled && !a.logged_in).length;
    const n = live.accounts.length;
    out.aimgmt = out_ ? { text: "sign in", want: true } : { text: `${n} login${n === 1 ? "" : "s"}` };
  }
  return out;
}

/** The rail's foot: the bridge you are talking to, and the way to restart it
 *  (restartBridge asks first, as SYSTEM's own button does). */
function RailFoot({ onOpen }: { onOpen: () => void }) {
  const branch = useQuery(rail.update()).data?.branch || null;
  return (
    <div className="set-railfoot">
      <button className="set-railfoot-who" onClick={onOpen} title="open System">
        <i aria-hidden />
        <span>Bridge online</span>
        {branch && <em>· {branch}</em>}
      </button>
      <button className="set-railfoot-go" onClick={() => void restartBridge()} title="restart the bridge" aria-label="restart the bridge">
        <RotateCw size={14} strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}

export function SettingsModal(props: SettingsModalProps) {
  const {
    host,
    port,
    settings,
    onTheme,
    onToggle,
    onPatch,
    models,
    onFeed,
    onClose,
    sessionTools,
    profiles,
    profilesAvailable,
    profilesError,
    onProfilesChanged,
    onAccountsChanged,
    onOpenInspector,
    projects: projectsHere,
    project: projectHere,
    startTab,
    onTab,
    weather,
    onSetUnit,
    onSetPlace,
  } = props;
  // HEADER rows patch one field of the look (lib/headlook) and keep the rest.
  const headPatch = (p: Partial<HeadLook>) => onPatch({ head: { ...settings.head, ...p } });

  // A caller may still name one of the tabs AI MANAGEMENT replaced; it lands
  // on that page, on the fold the tab became.
  const [start] = useState(() => normalizeTab(startTab));
  const startSec = start.sec;
  const [tab, setTab] = useState<Tab>(start.tab ?? "appearance");
  // The URL names the page: report each change, and follow a new name (back,
  // openSettings while open). The first report puts a legacy name's page in the URL.
  useEffect(() => { onTab?.(tab); }, [tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = normalizeTab(startTab).tab;
    if (t) setTab(t);
  }, [startTab]);
  const [sysTab, setSysTab] = useState<SysTab>(() => sysTabOf(start.sec));
  // The MACHINE menu (lib/nodes): which machine's settings this dialog reads and writes.
  // The nodes listed are the ones this machine manages (admin), read while it's on this machine.
  // The machines it can switch to, read before a start on a node drops this machine's
  // /local/nodes from the cache (it's a settings route) and while on none.
  const [managed, setManaged] = useState<NodeRemote[]>(() =>
    (queryClient.getQueryData<NodesInfo>(main.nodes().queryKey)?.remotes ?? []).filter((r) => r.level === "admin"));
  // Opened for a node's chat (openSettings' node: an expired login there), it starts on that
  // machine, with this machine's cached settings reads dropped so none of them shows as its.
  const [nodeOn, setNodeOn] = useState<string | null>(() => {
    let n = takeSettingsNode();
    if (n && !managed.some((r) => r.id === n)) {
      // Its settings are only reachable from here when this machine manages it (admin).
      notify("error", "This machine can't manage that machine's logins: sign in again on that machine (SETTINGS ▸ AI MANAGEMENT ▸ ACCOUNTS there).");
      n = null;
    }
    if (n) {
      setSettingsNode(n);
      queryClient.removeQueries({ predicate: (qy) => typeof qy.queryKey[0] === "string" && isSettingsRoute(qy.queryKey[0] as string) });
    }
    return n;
  });
  const hereNodes = useQuery({ ...main.nodes(), enabled: nodeOn === null }).data;
  useEffect(() => {
    if (nodeOn === null && hereNodes?.remotes) setManaged(hereNodes.remotes.filter((r) => r.level === "admin"));
  }, [hereNodes, nodeOn]);
  const pickNode = (id: string | null) => {
    setSettingsNode(id);
    queryClient.removeQueries({ predicate: (qy) => typeof qy.queryKey[0] === "string" && isSettingsRoute(qy.queryKey[0] as string) });
    setNodeOn(id);
    if (id) setTab("nodes");
  };
  // Closing the dialog puts every read back on this machine.
  useEffect(() => () => {
    if (settingsNode()) {
      setSettingsNode(null);
      queryClient.removeQueries({ predicate: (qy) => typeof qy.queryKey[0] === "string" && isSettingsRoute(qy.queryKey[0] as string) });
    }
  }, []);
  // SETTINGS ▸ Skills' repo: Projects ▸ a project ▸ Skills ▸ Open… picks it; else the session's.
  const [skillsFor, setSkillsFor] = useState<string | null>(null);
  const aiFeatures = useAiFeatures();   // the PONYTAIL level hides with its switch
  // Search. A query replaces the panel with its results; picking one puts the
  // tab back and scrolls to the setting, so `q` is also "which view is this".
  const [q, setQ] = useState("");
  // Opened for an APPEARANCE block (the Almanac's ⚙), it scrolls there as a search hit would.
  const [jump, setJump] = useState<Hit | null>(() => start.tab === "appearance" && startSec ? { tab: "appearance", sec: startSec } : null);
  // Read once a search starts: one key, so typing doesn't ask again.
  const env: EnvSetting[] = useQuery({ ...setq.env(), enabled: !!q.trim() }).data?.settings ?? NO_ENV;
  const pane = useRef<HTMLDivElement>(null);
  // Sections that exist only while their plugin is installed; AVAILABLE answers
  // for one that isn't, so a search never offers a card the page doesn't draw.
  const plugins = useIntegrations();
  const hidden = new Set(Object.entries(PLUGIN_SEC).filter(([id]) => !plugins[id]).map(([, sec]) => sec));
  if (!plugins.rivendell) hidden.add("ADD AN INSTANCE");
  const multiOn = useMultiOn();
  const hits = search(q, env.filter((s) => !tunesOff(s.key, aiFeatures)), hidden, multiOn);
  const readouts = useRailReadouts(settings, props.projects.groups.length, plugins, projectHere);
  // The search sits at the top of the rail now; ⌘F (Ctrl+F) lands in it from anywhere in the dialog.
  const searchBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") { e.preventDefault(); searchBox.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The switch moves pages under an open dialog: a name for the other half lands on its twin.
  const page0: Tab = multiOn && tab === "skills" ? "agenttools" : !multiOn && tab === "agenttools" ? "system" : tab;
  // On another machine (the MACHINE menu), only the pages that are that machine's own.
  const page: Tab = nodeOn && !REMOTE_PAGES.has(page0) ? "nodes" : page0;
  // On another machine, its pages list its projects (its own /local/projects): no chats of
  // this machine's, nothing open there, and its hiding, names and default profiles saved there.
  const nodeList = useQuery({ ...main.nodeProjectList({ id: nodeOn ?? "" }), enabled: !!nodeOn }).data;
  const nodeProfiles = useQuery({ ...main.nodeProfiles({ id: nodeOn ?? "" }), enabled: !!nodeOn }).data;
  const projects: ProjectsSettingsProps = useMemo(() => {
    if (!nodeOn) return projectsHere;
    const again = () => void queryClient.invalidateQueries({ queryKey: main.nodeProjectList({ id: nodeOn }).queryKey });
    const names = nodeList?.names ?? {};
    return {
      groups: (nodeList?.projects ?? []).map((rel) => ({
        rel, name: names[rel] || rel.replace(/\/+$/, "").split("/").pop() || rel, sessions: [], sessionCount: 0, running: false,
      })),
      hidden: Object.fromEntries((nodeList?.hidden ?? []).map((rel) => [rel, true])),
      remotes: nodeList?.remotes ?? {},
      onSetHidden: (rels: string[], hide: boolean) => void Promise.all(rels.map((rel) =>
        api.setProjectSettings({ project: rel }, { hidden: hide }).catch(() => null))).then(again),
      onRename: (rel: string, name: string) => void api.setProjectSettings({ project: rel }, { name }).catch(() => null).then(again),
      profiles: nodeProfiles,
      onSetProfile: async (rel: string, pid: string) => {
        await api.setProjectProfile(rel, pid);
        await queryClient.invalidateQueries({ queryKey: main.nodeProfiles({ id: nodeOn }).queryKey });
      },
      // Claude Design's buttons feed a chat here: not for another machine's repos.
      onDesign: undefined,
    };
  }, [nodeOn, nodeList, nodeProfiles, projectsHere]);
  const project = nodeOn ? null : projectHere;
  const shown: Tab | "search" = q.trim() ? "search" : page;
  // Named for Claude's MCP fold, which AGENT TOOLS holds while the switch is on. Only the
  // ask that opened this dialog: the rail still reaches AI MANAGEMENT itself.
  const movedOnce = useRef(false);
  useEffect(() => {
    if (multiOn && !movedOnce.current && tab === "aimgmt" && startSec && AT_SECS.has(startSec)) {
      movedOnce.current = true;
      setTab("agenttools");
    }
  }, [multiOn, tab, startSec]);
  function go(h: Hit) {
    setTab(h.tab);
    if (h.tab === "system") setSysTab(sysTabOf(h.sec));
    setQ("");
    setJump(h);
  }
  // The panel a hit lives in may still be fetching (the environment registry,
  // the accounts list), so keep looking for a moment before giving up.
  useEffect(() => {
    if (!jump) return;
    let timer = 0;
    let tries = 0;
    const find = () => {
      const el = (jump.row && pane.current?.querySelector(`[data-row="${jump.row}"]`))
        || pane.current?.querySelector(`[data-sec="${jump.sec}"]`);
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        (el as HTMLElement).style.animation = "resultflash 1.2s ease backwards";
        setJump(null);
      } else if (++tries < 10) {
        timer = window.setTimeout(find, 150);
      }
    };
    find();
    return () => clearTimeout(timer);
  }, [jump]);
  // As a top strip the rail scrolls, and the browser's own scroll-on-click only
  // brings the tab just inside the edge — enough to leave the category you are
  // reading half off-screen. Centre it instead.
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rail.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tab]);
  // A category opens at its top. The pane is one scroller shared by every page,
  // so without this you landed wherever the last page left it — halfway down a
  // short page, or past its end. A layout effect so the old offset never paints;
  // a search hit still lands on its setting, because the jump effect above is a
  // plain effect and runs after this one.
  useLayoutEffect(() => { pane.current?.scrollTo(0, 0); }, [shown]);
  const autoBase = autoBaseFont(window.innerWidth, window.innerHeight);
  const [escHover, setEscHover] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [ground, setGround] = useState<"dark" | "light">(isLight(settings.theme) ? "light" : "dark");
  const crumbTab = TABS.find((t) => t.key === shown);

  return (
    <div
      className="setscrim"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "color-mix(in srgb, var(--panel3) 72%, transparent)",
        zIndex: 93,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        animation: "backdropIn .22s ease backwards",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="panel setdlg"
        style={{
          // Its width and height live in index.css (.setdlg), beside the phone
          // layout they give way to.
          display: "flex",
          flexDirection: "column",
          border: "1px solid color-mix(in srgb, var(--acc) 40%, transparent)",
          background: "color-mix(in srgb, var(--panel2) 98%, transparent)",
          boxShadow: "0 0 70px var(--shadow-modal),0 0 30px color-mix(in srgb, var(--acc) 8%, transparent)",
          animation: "modalIn .46s cubic-bezier(.16,.84,.3,1) backwards", clipPath: "inset(0)",
        }}
      >
        {/* Header. The storage note used to stand in a footer bar under every
            tab — a permanent caption for a fact you need once. It folds behind
            the ⓘ here instead, the same way every long explanation in this
            modal already does. */}
        <div style={{ flex: "none", position: "relative" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 11,
            padding: "14px 18px",
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            stroke="var(--acc)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flex: "none" }}
          >
            <circle cx="12" cy="12" r="3.2" />
            <path d="M12 3.3v2.4M12 18.3v2.4M20.7 12h-2.4M5.7 12H3.3M18.16 5.84l-1.7 1.7M7.54 16.46l-1.7 1.7M18.16 18.16l-1.7-1.7M7.54 7.54l-1.7-1.7" />
          </svg>
          <span className="set-crumb">Settings{crumbTab && <i><u>/</u> {sentence(crumbTab.label)}</i>}</span>
          <InfoDot on={scopeOpen} about="where these are stored" onClick={() => setScopeOpen(!scopeOpen)} />
          <span style={{ flex: 1 }}></span>
          <button
            className="set-close"
            title="close (Esc)"
            onClick={onClose}
            onMouseEnter={() => setEscHover(true)}
            onMouseLeave={() => setEscHover(false)}
            style={{
              appearance: "none",
              cursor: "pointer",
              border: "1px solid color-mix(in srgb, var(--acc) 25%, transparent)",
              background: escHover ? "color-mix(in srgb, var(--acc) 8%, transparent)" : "transparent",
              color: "var(--txm)",
              fontFamily: "inherit",
              fontSize: "var(--t95)",
              letterSpacing: 1.5,
              padding: "4px 10px",
            }}
          >
            ✕
          </button>
        </div>
        {scopeOpen && (
          <div style={{ ...ASIDE, margin: "0 18px 12px" }}>
            Stored in this browser — except weather and the prompt check, which the bridge keeps
            for every client.
          </div>
        )}
        {/* The panel's drawline, not a flat rule: teal at the title, gone by the
            far edge, wiped in on open. */}
        <div className="set-drawline" style={{
          height: 1,
          background: "linear-gradient(90deg, color-mix(in srgb, var(--acc) 55%, transparent), color-mix(in srgb, var(--acc) 10%, transparent) 62%, transparent)",
          transformOrigin: "left",
          animation: "drawline .55s cubic-bezier(.2,.8,.2,1) .12s backwards",
        }} />
        </div>

        {/* Category rail + the active category's panel. Both the rail's own
            layout and its selected-tab marker live in index.css, which is what
            lets it turn from a side rail into a top strip on a phone. */}
        <div className="setbody">
          <div className="setrail" ref={rail}>
            <label className="set-railsearch">
              <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits.length) go(hits[0]);
                // Otherwise Escape would close the whole modal from inside the box.
                if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); }
              }}
              placeholder="Search settings"
              className="set-search"
              ref={searchBox}
              style={{ ...field }}
              />
              <kbd aria-hidden>⌘F</kbd>
            </label>
            {managed.length > 0 && (
              <label className="set-railnode" style={{ display: "flex", flexDirection: "column", gap: 4, margin: "6px 0 10px", fontSize: "var(--t85)", letterSpacing: 1.5, color: "var(--txl)" }}>
                MACHINE
                <select value={nodeOn ?? ""} onChange={(e) => pickNode(e.target.value || null)} aria-label="Whose settings"
                  style={{ ...field, fontSize: "var(--t10)" }}>
                  <option value="">This machine</option>
                  {managed.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            )}
            {railFor(multiOn).filter((t) => !nodeOn || REMOTE_PAGES.has(t.key)).map((t, i, rail) => (
              <Fragment key={t.key}>
                {t.group !== rail[i - 1]?.group && <div className="setgroup">{sentence(t.group)}</div>}
                <button
                  className={page === t.key ? "on" : undefined}
                  aria-current={page === t.key ? "page" : undefined}
                  onClick={() => setTab(t.key)}
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <t.icon size={14} strokeWidth={1.7} aria-hidden style={{ flex: "none" }} />
                  <div style={{ minWidth: 0 }}>
                    <div className="set-raillbl" style={{ fontSize: "var(--t10)", letterSpacing: 1.5 }}>{sentence(t.label)}</div>
                    <div className="hint"
                      style={{ fontSize: "var(--t85)", letterSpacing: 0.3, color: "var(--txl)", marginTop: 2 }}>
                      {t.hint}
                    </div>
                  </div>
                  {/* This machine's counts and states: none beside another machine's pages. */}
                  {!nodeOn && readouts[t.key] && (
                    <span className="set-railro" data-want={readouts[t.key]!.want || undefined}>
                      {readouts[t.key]!.want && <i aria-hidden />}{readouts[t.key]!.text}
                    </span>
                  )}
                </button>
              </Fragment>
            ))}
            <RailFoot onOpen={() => { setQ(""); setTab("system"); }} />
          </div>

          <div ref={pane} className={`mscroll setpane${shown === "projects" ? " prj-fill" : ""}`} style={{ flex: 1, minWidth: 0, overflowY: "auto" }}>
            {/* Keyed on the page, so a new category remounts and its entrance
                runs again (.setpage in index.css). Search is a page too. */}
            <div key={`${shown}:${nodeOn ?? ""}`} className="setpage">
            {shown !== "search" && <PageHead tab={TABS.find((t) => t.key === shown)!} />}
            {shown === "search" && (
              <Section icon={Search} title={`SEARCH · ${hits.length} MATCH${hits.length === 1 ? "" : "ES"}`}>
                {hits.length === 0 ? (
                  <Placeholder icon={Search}>Nothing here matches that.</Placeholder>
                ) : (
                  <div style={CARD}>
                    {hits.map((h, i) => (
                      <Row
                        key={`${h.tab}${h.sec}${h.row ?? ""}`}
                        first={!i}
                        label={h.row ?? h.sec}
                        desc={
                          <>
                            <span style={{ color: "var(--txd)" }}>
                              {TABS.find((t) => t.key === h.tab)!.label}
                              {h.row ? ` · ${h.sec}` : ""}
                            </span>
                            {h.hint ? ` — ${h.hint}` : ""}
                          </>
                        }
                      >
                        <MiniBtn onClick={() => go(h)}>GO</MiniBtn>
                      </Row>
                    ))}
                  </div>
                )}
              </Section>
            )}

            {shown === "appearance" && (
              <>
                {/* One theme grid behind a Dark/Light switch; the switch shows each
                    family's colourings on that ground, it does not change theme. */}
                <div className="set-sec" data-sec="THEME">
                  <div className="set-themehead">
                    <b>Theme</b>
                    <div className="set-seg2">
                      {(["dark", "light"] as const).map((g) => (
                        <button key={g} data-on={ground === g || undefined} onClick={() => setGround(g)}>{g === "dark" ? "Dark" : "Light"}</button>
                      ))}
                    </div>
                  </div>
                  <ThemeGrid light={ground === "light"} settings={settings} onTheme={onTheme} />
                </div>

                {themeHasCrt(settings.theme) && (
                  <Section
                    title="CRT EFFECTS"
                    top
                    info="Kept when you change phosphor; reset when you switch family. Claude and Flint have no CRT layer at all."
                  >
                    <CrtToggles settings={settings} onToggle={onToggle} />
                  </Section>
                )}

                {/* The Main area's Tab strip (TabStrip.tsx): its look is
                    drawn from the theme, so it holds in every one. */}
                <Section
                  title="TAB STRIP"
                  top
                  info="The row of open sessions over the chat. JOINED makes the open tab and the chat below it one shape. CARDS sets every tab on a card of its own, the open one lit with your colour. BARE has no surfaces at all: only type and the ring, the open tab bright over a line in your colour."
                >
                  {/* Each look drawn live by the strip itself, in this theme (TabStripPreview). */}
                  <TabStripPreview value={settings.strip} onPick={(strip) => onPatch({ strip })} />
                </Section>

                {/* One block, not two: a section heading and a fold-out
                    paragraph each, for one control each, spent more of the tab
                    on the frame than on the two controls it framed. */}
                <Section
                  title="TYPE"
                  top
                  info={
                    <>
                      A theme is a palette; the type voice is yours.{" "}
                      <span style={{ color: "var(--txd)" }}>Theme</span> follows whichever one the
                      palette brought — anything else stays put when you switch palettes. Code and
                      logs keep their monospace either way. Every size in the HUD derives from the
                      base: captions, body and headings move together, spacing stays put, and{" "}
                      <span style={{ color: "var(--txd)" }}>Auto</span> tracks the window ({autoBase}px
                      on this one). Point at a face in the menu to see it in the preview first.
                    </>
                  }
                >
                  <TypePicker settings={settings} autoBase={autoBase} onPatch={onPatch} />
                </Section>

                <Section title="CLOCK & WEATHER" top>
                  <ClockWeather settings={settings} onPatch={onPatch} weather={weather} onSetUnit={onSetUnit} onSetPlace={onSetPlace} />
                </Section>

                {/* lib/intro, drawn by BootIntro + BootScenes. The boot is the
                    only place it shows, so the caption says when it will. */}
                <Section title="LOADING SCREEN" top>
                  <div style={CARD}>
                    <Row
                      first
                      label="SCENE"
                      desc="MYSTICAL is the emblem. KHAZAD-DÛM: Gandalf holds the bridge until the dashboard is ready, then strikes. DURIN'S DOOR: the door's lines wake one step at a time, then it opens. SHUFFLE picks one each load. Plays from the next load."
                    >
                      <div style={{ width: 440 }}>
                        <Segmented
                          options={[
                            { label: "MYSTICAL", value: "mystical" },
                            { label: "KHAZAD-DÛM", value: "bridge" },
                            { label: "DURIN'S DOOR", value: "door" },
                            { label: "SHUFFLE", value: "shuffle" },
                          ]}
                          value={settings.intro}
                          onPick={(intro) => onPatch({ intro })}
                        />
                      </div>
                    </Row>
                  </div>
                </Section>

              </>
            )}

            {shown === "transcript" && (
              // Rows on the left, the transcript they draw on the right (2026-11-06,
              // A · SIDE PREVIEW): the same sample turn TYPE previews, so a change
              // shows on a real prompt and answer, not in a caption.
              <div className="tr-two">
                <div className="tr-rows">
                {/* Its own tab, again. It was folded into APPEARANCE when it
                    held one switch and a dropdown and left 700px of void; the
                    dropdown is now five previews, which is the page that void
                    was waiting for. Still a reading preference, so it stays
                    under THE HUD rather than with the run knobs. */}
                <Section
                  title="LAYOUT"
                  info="DEFAULT is the nameplate header over a row of run dropdowns. COMPACT reads as a chat: your prompt on the right and replies on the left, neither wider than 80%; the header shrinks to a pill of readouts on the right; the session's title, project and branch move down beside the context meter; and model, permission mode and effort fold into one popover above SEND."
                >
                  <div style={CARD}>
                    <Row first label="CHAT LAYOUT" desc="how the chat column is arranged">
                      <div style={{ width: 220 }}>
                        <Segmented
                          options={[{ label: "DEFAULT", value: "default" }, { label: "COMPACT", value: "compact" }]}
                          value={settings.layout}
                          onPick={(layout) => onPatch({ layout })}
                        />
                      </div>
                    </Row>
                  </div>
                </Section>

                <Section
                  title="HEADER"
                  top
                  info="The island over the chat: its view switch (CHAT, AGENTS, TICKETS), search and readouts. SHAPE is for COMPACT, where it is a pill on the right or a bar across the top. FADE dissolves the chat before it reaches the header, so no half line sits beside or under it. GLASS is how much of the chat shows through the header itself."
                >
                  <div style={CARD}>
                    {settings.layout === "compact" && (
                      <Row first label="SHAPE" desc="a pill on the right, or a bar across the top">
                        <div style={{ width: 300 }}>
                          <Segmented options={[{ label: "PILL", value: "pill" }, { label: "BAR", value: "bar" }]}
                            value={settings.head.shape} onPick={(shape) => headPatch({ shape })} />
                        </div>
                      </Row>
                    )}
                    <Row first={settings.layout !== "compact"} label="FADE UNDER IT" desc="how the chat dissolves as it scrolls under the header">
                      <div style={{ width: 300 }}>
                        <Segmented options={[{ label: "OFF", value: "off" }, { label: "SOFT", value: "soft" }, { label: "DEEP", value: "deep" }]}
                          value={settings.head.fade} onPick={(fade) => headPatch({ fade })} />
                      </div>
                    </Row>
                    <Row label="GLASS" desc="see-through, blurred, or a solid panel">
                      <div style={{ width: 300 }}>
                        <Segmented options={[{ label: "CLEAR", value: "clear" }, { label: "FROSTED", value: "frosted" }, { label: "SOLID", value: "solid" }]}
                          value={settings.head.glass} onPick={(glass) => headPatch({ glass })} />
                      </div>
                    </Row>
                    <Row label="HIDE WHILE READING" desc="slides away as you scroll down, back on scroll up">
                      <Switch on={settings.head.hide} onClick={() => headPatch({ hide: !settings.head.hide })} />
                    </Row>
                    {/* Always drawn, so picking a shape never resizes the card; a pill has no row for it. */}
                    <Row label="LAST LINE" desc={settings.layout === "compact" && settings.head.shape === "pill"
                      ? "in the bar: when scrolled up, name the turn you're in (a pill has no room for it)"
                      : "when scrolled up, name the turn you're in and jump to the end"}>
                      <Switch on={settings.head.last} onClick={() => headPatch({ last: !settings.head.last })} />
                    </Row>
                    <Row label="SEARCH BUTTON" desc="the ⌕ that searches this chat">
                      <Switch on={settings.head.search} onClick={() => headPatch({ search: !settings.head.search })} />
                    </Row>
                  </div>
                </Section>

                <Section
                  title="COMPOSER"
                  top
                  info="ENTER sends on Enter, and Shift+Enter starts a new line. CTRL+ENTER swaps them: Enter starts a new line and Ctrl+Enter (Cmd+Enter on a Mac) sends — for prompts you write across several lines."
                >
                  <div style={CARD}>
                    <Row first label="SEND KEY" desc="which key sends the message">
                      <div style={{ width: 220 }}>
                        <Segmented
                          options={[{ label: "ENTER", value: "enter" }, { label: "CTRL+ENTER", value: "ctrl-enter" }]}
                          value={settings.sendKey}
                          onPick={(sendKey) => onPatch({ sendKey })}
                        />
                      </div>
                    </Row>
                  </div>
                </Section>


                <Section
                  title="THE GROUND"
                  top
                  info="The texture the transcript is read on. Four hairline patterns drawn at the ghost ink tier, three tones — grain, a lamp, a haze — with no edge to cross a word, and none. All are pinned to the column so they don't slide under the words. Under a hairline pattern the answer sits on a mat the colour of the column, so the pattern lives in the margins and the gaps between turns."
                >
                  <ChatBgPicker
                    value={settings.chatBg}
                    onPick={(chatBg) => onPatch({ chatBg })}
                  />
                </Section>

                <Section title="RESULTS" top>
                  <div style={CARD}>
                    <Row
                      first
                      label="AUTO-OPEN RESULTS"
                      info="Bash output and edit diffs draw themselves open. Off, a turn reads as the list of commands and files it touched — click one to see its result."
                    >
                      <Switch
                        on={settings.openResults}
                        onClick={() => onPatch({ openResults: !settings.openResults })}
                      />
                    </Row>
                    <Row
                      label="COLLAPSE STEPS"
                      info="Between two things the agent says or thinks, everything it ran, edited or read rides at the end of the words as a tally that names the count. On, it mounts shut and the words are what you see; off, it mounts open and the transcript reads as the full ledger. A click on any one tally moves only that one. Thoughts are never folded."
                    >
                      <Switch
                        on={!settings.foldsOpen}
                        onClick={() => onPatch({ foldsOpen: !settings.foldsOpen })}
                      />
                    </Row>
                  </div>
                </Section>
                <Section title="WHILE IT WORKS" top>
                  <div style={CARD}>
                    <Row first label="WORKING INDICATOR" desc="STATUS is one quiet line: what is running right now, and for how long. NYAN CAT is a nyan.cat ride — 36 cats, their trails, their music. Every form lives in the WORK card while a turn runs.">
                      <div style={{ width: 360 }}>
                        <Segmented
                          options={[{ label: "STATUS", value: "status" }, { label: "NYAN CAT", value: "nyan" }]}
                          value={settings.indicator}
                          onPick={(indicator) => onPatch({ indicator })}
                        />
                      </div>
                    </Row>
                    {settings.indicator === "nyan" && (
                      <>
                        <Row label="CAT">
                          <span style={{ fontSize: "var(--t11)", color: "var(--tx)" }}>{nyanLabel(settings.nyan)}</span>
                        </Row>
                        <div
                          className="mscroll"
                          style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(52px,1fr))", gap: 5, maxHeight: 172, overflowY: "auto", marginTop: 11 }}
                        >
                          {NYAN_MODES.map((m) => {
                            const on = settings.nyan === m.key;
                            return (
                              <button
                                key={m.key}
                                onClick={() => onPatch({ nyan: m.key })}
                                title={m.label}
                                aria-pressed={on}
                                style={{
                                  appearance: "none",
                                  cursor: "pointer",
                                  padding: 3,
                                  lineHeight: 0,
                                  background: on ? "color-mix(in srgb, var(--acc) 20%, transparent)" : "var(--panel3)",
                                  border: `1px solid ${on ? "var(--acc)" : "color-mix(in srgb, var(--acc) 14%, transparent)"}`,
                                }}
                              >
                                <img src={nyanThumb(m.thumb)} alt={m.label} loading="lazy" style={{ width: "100%", display: "block" }} />
                              </button>
                            );
                          })}
                        </div>
                        <Row label="SOUND" desc="MATCH THE CAT plays the picked cat's own track; MUTE plays none.">
                          <select
                            value={settings.nyanSound}
                            onChange={(e) => onPatch({ nyanSound: e.target.value as NyanSound })}
                            style={{ ...field, flex: "0 1 200px", minWidth: 0 }}
                          >
                            <option value="match">MATCH THE CAT</option>
                            <option value="off">MUTE</option>
                            {NYAN_MODES.map((m) => (
                              <option key={m.key} value={m.key}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                          <Volume
                            value={settings.nyanVolume}
                            disabled={settings.nyanSound === "off"}
                            onChange={(nyanVolume) => onPatch({ nyanVolume })}
                          />
                        </Row>
                        <Row label="EXTRA ANIMATIONS" desc="fly the cat, draw nyan.cat's rainbow trail + pixel stars">
                          <Switch on={settings.nyanExtra} onClick={() => onPatch({ nyanExtra: !settings.nyanExtra })} />
                        </Row>
                      </>
                    )}
                  </div>
                </Section>
                </div>
                <aside className="tr-pv" aria-label="preview">
                  <div className="tp-bar"><b>Preview</b><span>{settings.layout} · {settings.chatBg}</span></div>
                  <TypePreview stack={faceStack(settings.font, settings.theme)} size={settings.baseFont || autoBase} settings={settings} withHead />
                </aside>
              </div>
            )}



            {shown === "notifications" && <NotifyPanel settings={settings} onPatch={onPatch} node={nodeOn} />}

            {shown === "projects" && <ProjectsPage projects={projects} current={project} onAccountsChanged={onAccountsChanged}
              onOpenSkills={(rel) => { setSkillsFor(rel); setTab("skills"); }} />}
            {shown === "skills" && (
              <SkillsPage project={skillsFor ?? project} onPick={setSkillsFor}
                projects={projects.groups.filter((g) => g.rel.startsWith("/")).map((g) => ({ rel: g.rel, name: g.name }))
                  .sort((a, b) => a.name.localeCompare(b.name))} />
            )}
            {shown === "agenttools" && (
              <AgentToolsPage currentProject={project} sessionId={nodeOn ? null : props.sessionId ?? null} chatInfo={props.chatInfo ?? (() => undefined)}
                startProject={skillsFor} openSec={jump?.sec ?? (tab === "skills" ? "SKILLS" : startSec)}
                onOpenChat={openSession}
                projects={projects.groups.filter((g) => g.rel.startsWith("/"))
                  .map((g) => ({ rel: g.rel, name: g.name, cwd: g.sessions.find((x) => x.cwd)?.cwd ?? null }))
                  .sort((a, b) => a.name.localeCompare(b.name))} />
            )}

            {shown === "workspaces" && <WorkspacesSettings groups={projects.groups} node={nodeOn} />}

            {shown === "aimgmt" && (
              <AiManagementPanel settings={settings} onPatch={onPatch} models={models} sessionTools={sessionTools}
                // On another machine its own profiles: this machine's list is App's, read here.
                profiles={nodeOn ? nodeProfiles ?? null : profiles} profilesAvailable={profilesAvailable} profilesError={nodeOn ? null : profilesError}
                onProfilesChanged={nodeOn ? () => void queryClient.invalidateQueries({ queryKey: main.nodeProfiles({ id: nodeOn }).queryKey }) : onProfilesChanged}
                onAccountsChanged={onAccountsChanged}
                openSec={jump?.sec ?? startSec} projects={projects} />
            )}
            {shown === "integrations" && <IntegrationsPanel />}
            {shown === "voice" && <VoiceSettings />}
            {shown === "nodes" && <NodesPanel onOpenNode={pickNode} />}
            {shown === "move" && <MovePanel />}
            {shown === "mac" && <MacPanel />}

            {shown === "system" && (
              <>
                <div className="sys-tabs" role="tablist">
                  {SYS_TABS.map((t) => (
                    <button key={t.key} role="tab" aria-selected={sysTab === t.key} data-on={sysTab === t.key || undefined}
                      onClick={() => setSysTab(t.key)}>{t.label}</button>
                  ))}
                </div>

                {sysTab === "overview" && (
                  <>
                    {/* This page's address, and the pull-and-restart button whose restart it watches:
                        this machine's own, so not while the MACHINE menu is on a node. */}
                    {!nodeOn && (<>
                    <Section title="BRIDGE">
                      <div style={CARD}>
                        <Row first label="HOST">
                          <span style={{ fontSize: "var(--t11)", color: "var(--tx)" }}>{host}</span>
                        </Row>
                        <Row label="PORT">
                          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t11)", color: "var(--tx)" }}>
                            {port}
                          </span>
                        </Row>
                      </div>
                    </Section>
                    <Section
                      title="PLATFORM"
                      top
                      info="Updating pulls the bridge's own checkout, rebuilds this dashboard and restarts the bridge; running turns resume on their own."
                    >
                      <UpdatePanel onFeed={onFeed} />
                    </Section>
                    </>)}
                    <StartupSection />
                    <UsageSharingSection />
                    {/* IMAGES and EXPERIMENTAL: sysTabOf files any section it doesn't name here.
                        IMAGES reads and writes /local/chat-images, which isn't a settings route
                        (its upload is the composer's): this machine's, so not while on a node. */}
                    {!nodeOn && <ChatImagesSection />}
                    <ExperimentalSection top onOpenAgentTools={() => setTab("agenttools")} />
                  </>
                )}

                {sysTab === "storage" && <StorageSection onOpenMystical={multiOn ? () => openMysticalPanel({ project, session: project ? null : props.sessionId }) : undefined} />}

                {sysTab === "advanced" && (
                  <Section title="HTTP INSPECTOR">
                    <div style={CARD}>
                      <Row
                        first
                        label="API TRAFFIC"
                        info="Every request a run makes to the Anthropic API — its token accounting, its SSE frames, its timings — through a local pass-through proxy. Off by default: it sits on the critical path of the turns it watches."
                      >
                        <MiniBtn onClick={onOpenInspector}>Open</MiniBtn>
                      </Row>
                    </div>
                  </Section>
                )}

                {sysTab === "telegram" && <><TelegramHereSection /><TelegramHoldSection /></>}

                {/* Everything config.py reads from the environment, split by the tab it belongs to. */}
                {SYS_ENV[sysTab].length > 0 && <EnvPanel key={sysTab} only={SYS_ENV[sysTab]} />}
              </>
            )}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
