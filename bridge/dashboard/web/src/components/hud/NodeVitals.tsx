import type { ReactNode } from "react";
import { amount, cpu, level, roomiest, setBy, tempText, type Level, type Reading, type Vitals } from "../../lib/nodevitals";

/** A machine's ring and the two cards the machine row opens (NodeScopeRow): one machine in
 *  full, and every machine side by side. What the numbers mean is lib/nodevitals'. */

export interface Machine { id: string; name: string; here?: boolean; got: Reading; why?: string }

/** A ring that fills with how busy the machine is. Decoration: the words are beside it. It is
 *  drawn in its own units and sized by the type scale, so its number grows with BASE FONT SIZE. */
export function NodeRing({ got, size = 25, width = 2.6, text = 9.5 }: { got: Reading; size?: number; width?: number; text?: number }) {
  const mid = size / 2, r = (size - width) / 2, round = 2 * Math.PI * r;
  const busy = got.kind === "vitals" ? got.busy : null;
  const says = busy !== null ? `${busy}${size > 40 ? "%" : ""}` : got.kind === "none" ? "–" : got.kind === "wait" ? "" : "×";
  return (
    <svg className="nsring" data-kind={got.kind} style={{ width: `calc(var(--fsu) * ${size})`, height: `calc(var(--fsu) * ${size})` }} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle className="t" cx={mid} cy={mid} r={r} strokeWidth={width} />
      {!!busy && <circle className="f" data-level={level("busy", busy)} cx={mid} cy={mid} r={r} strokeWidth={width}
        strokeDasharray={`${(busy / 100) * round} ${round}`} transform={`rotate(-90 ${mid} ${mid})`} />}
      {text > 0 && says && <text x={mid} y={mid + 0.5} fontSize={busy === 100 && size < 40 ? text - 1.5 : says === "×" ? text + 4.5 : text}>{says}</text>}
    </svg>
  );
}

function Line({ label, pct, at, children }: { label: string; pct?: number | null; at?: Level; children?: ReactNode }) {
  return (
    <div className="nc-line">
      <span>{label}</span>
      <i className="nc-bar" aria-hidden>{pct != null && <i data-level={at} style={{ width: `${Math.min(100, pct)}%` }} />}</i>
      <b data-level={at}>{children ?? <span className="nc-wait" />}</b>
    </div>
  );
}

const STATUS = { offline: "Not answering", removed: "Removed this device", none: "Online", wait: "Checking…" } as const;
const WHY = {
  offline: "No readings until it answers. Its chats listed here stay readable.",
  removed: "It no longer lets this machine in. Pair them again in Settings, Nodes.",
  none: "It answers but sends no readings. Updating Mystical on that machine may help.",
} as const;
const status = (m: Machine) => m.got.kind === "vitals" ? (m.here ? "This machine" : "Online")
  : m.got.kind === "removed" && m.why ? "Not letting this machine in" : STATUS[m.got.kind];

const disk = (v: Vitals) => (v.disk_free == null ? (v.disk_free === null ? "Not measured" : "Not sent") : amount(v.disk_free));

export function MachineCard({ m }: { m: Machine }) {
  const { got } = m;
  return (
    <>
      <div className="nc-head"><strong><bdi>{m.name}</bdi></strong><em>{m.here && got.kind === "none" ? "This machine" : status(m)}</em></div>
      {got.kind === "vitals" ? (
        <>
          <div className="nc-top"><NodeRing got={got} size={72} width={7} text={17} /><p><b>{100 - got.busy}% free</b>{setBy(got.v)}</p></div>
          <Line label="CPU" pct={cpu(got.v)} at={level("busy", cpu(got.v))}>{cpu(got.v) == null ? "Not measured" : `${cpu(got.v)}%`}</Line>
          {got.v.mem_total > 0
            ? <Line label="Memory" pct={got.v.mem_pct} at={level("busy", got.v.mem_pct)}>{got.v.mem_used} / {amount(got.v.mem_total)}</Line>
            : <Line label="Memory">Not measured</Line>}
          <Line label="Disk" pct={got.v.disk_pct} at={level("disk", got.v.disk_pct)}>{disk(got.v)}{got.v.disk_free != null && " free"}</Line>
          <Line label="Temperature" pct={got.v.temp} at={level("temp", got.v.temp)}>{tempText(got.v.temp)}</Line>
        </>
      ) : got.kind === "wait" ? (
        <>
          <div className="nc-top"><NodeRing got={got} size={72} width={7} /><p><b>Reading…</b>This takes a few seconds</p></div>
          {["CPU", "Memory", "Disk", "Temperature"].map((l) => <Line key={l} label={l} />)}
        </>
      ) : <p className="nc-why">{got.kind === "removed" && m.why ? m.why
        : got.kind === "none" && m.here ? "Mystical can't read this machine's CPU or memory." : WHY[got.kind]}</p>}
    </>
  );
}

export function AllCard({ machines }: { machines: Machine[] }) {
  const best = roomiest(machines);
  return (
    <>
      <table>
        <thead><tr>{["Machine", "Busy", "CPU", "Memory", "Disk free", "Temp"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {machines.map((m) => {
            const { got } = m;
            if (got.kind !== "vitals") return (
              <tr key={m.id}><th scope="row"><bdi>{m.name}</bdi></th><td colSpan={5} className="nc-says">{got.kind === "none" ? "No readings" : status(m)}</td></tr>
            );
            const { v } = got;
            return (
              <tr key={m.id}>
                <th scope="row"><bdi>{m.name}</bdi></th>
                <td><span className="nc-busy"><NodeRing got={got} size={16} width={3} text={0} /><b data-level={level("busy", got.busy)}>{got.busy}%</b></span></td>
                <td>{cpu(v) == null ? <Dash is="Not measured" /> : `${cpu(v)}%`}</td>
                <td>{v.mem_total > 0 ? `${v.mem_pct}%` : <Dash is="Not measured" />}</td>
                <td>{v.disk_free == null ? <Dash is={disk(v)} /> : <b data-level={level("disk", v.disk_pct)}>{amount(v.disk_free)}</b>}</td>
                <td>{v.temp == null ? <Dash is={tempText(v.temp)} /> : <b data-level={level("temp", v.temp)}>{tempText(v.temp)}</b>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {best && <p className="nc-why"><bdi>{best.name}</bdi> has the most room: {best.free}% free</p>}
    </>
  );
}

const Dash = ({ is }: { is: string }) => <><span aria-hidden>–</span><span className="nc-hidden">{is}</span></>;
