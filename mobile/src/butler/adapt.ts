/* Between the Butler's answers and the sidebar's props. */
import { pinLine, type Pin } from "../../../shared/butler/index.ts";
import { plainTitle } from "../../../shared/node/index.ts";
import type { ButlerPin } from "../sidebar";

/** The row says by itself how many need you, so its line has the rest. */
const rest = (p: Pin): string => (p.offline || !p.needs ? pinLine(p) : [p.working ? `${p.working} working` : "", p.waiting ? `${p.waiting} waiting` : ""].filter(Boolean).join(", "));

/** SidebarData.butlers for one desktop, from `butlers.find(machine)`. The desktop's answer names
 *  no workspace, so give the one its project is in. */
export const sidebarPins = (machine: string, pins: Pin[], workspaceOf: (project: string) => string = () => "default"): ButlerPin[] =>
  pins.map((p) => ({ machine, id: p.id, workspace: workspaceOf(p.project), project: p.project, name: p.name || plainTitle(p) || "Butler", line: rest(p), needs: p.needs, state: p.offline ? "idle" : p.state }));
