// Run: node bridge/dashboard/web/src/lib/projectbutlers.check.ts
import type { SessionBrief } from "../api";
import { butlerName, DIRECT_BUTLERS, initials, projectButlers } from "./projectbutlers.ts";

const row = (id: string, extra: Partial<SessionBrief> = {}): SessionBrief => ({
  id, project: "/shop", title: id, butler: true, updated: 1, archived: 0, ...extra,
});
const rows = [
  row("old"), row("Release lead", { asked: 10 }), row("build", { asked: 9, butler_name: "CI", node: "arda" }),
  row("docs", { asked: 7 }), row("new", { updated: 11 }), row("other", { project: "/other" }),
  row("archive", { archived: 1 }), row("chat", { butler: false }), row("helper", { parent_session: "new" }),
  row("shared", { origin: "team:someone" }), row("job", { origin: "rivendell" }),
];
const groups = projectButlers(rows, (s) => s.asked ?? s.updated);
const shop = groups.get("/shop")!;
console.assert(groups.size === 2 && groups.get("/other")?.length === 1, "each project has its own Butlers");
console.assert(shop.slice(0, DIRECT_BUTLERS).map(butlerName).join() === "new,Release lead,CI", "three most recent, including remote");
console.assert(shop.slice(DIRECT_BUTLERS).map(butlerName).join() === "docs,old", "all remaining Butlers in order");
console.assert(initials(shop.slice(0, 3)).join() === "NE,RL,CI", "use short names and title initials");
console.assert(initials([row("Butler · Sales"), row("sales"), row("1")]).join() === "1,2,3", "collisions stay distinct");
console.assert(initials([row("مریم"), row("文 檔")]).join() === "مر,文檔", "initials handle non-Latin names");
console.assert(projectButlers(rows, (s) => s.id === "old" ? 9 : 0).get("/shop")![0].id === "old", "held rank wins");
