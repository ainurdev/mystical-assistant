import { Fragment } from "react";
import { Monitor } from "lucide-react";
import type { SpawnTargetInfo } from "../lib/api";
import "./spawntarget.css";

/** Where a spawn_on_node call would start its helpers (bridge/node_helpers.py target): the
 *  machine and the whole folder, never cut, since that is what an Allow approves.
 *  Mirrors bridge/dashboard/web/src/components/SpawnTarget.tsx (shared design). */
export function SpawnTarget({ t }: { t: SpawnTargetInfo }) {
  const parts = t.path.split("/");
  return (
    <>
      <div className="spt">
        <div className="spt-top">
          <span className="spt-m"><Monitor size={15} strokeWidth={2.2} aria-hidden />{t.machine}</span>
          <span className="spt-how" data-how={t.how}>{t.label}</span>
        </div>
        <p className="spt-path">
          {parts.map((s, i) => i < parts.length - 1 ? <Fragment key={i}>{s}/<wbr /></Fragment> : <b key={i}>{s}</b>)}
        </p>
        <p className="spt-why">{t.why}</p>
        <p className="spt-why">{t.use}</p>
      </div>
      <p className="spt-tasks">{t.tasks}</p>
    </>
  );
}
