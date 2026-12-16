import type { ProviderUsage } from "../../lib/providerusage";
import { creditsText, untilText } from "../../lib/providerusage";
import { readAgo } from "../../lib/clisignals";

/** What every provider's account has left (bridge/provider_usage): one block per account,
 *  each window a gauge of what's unspent and when it refills, then its credits. The same
 *  rows for Claude, Codex and Kimi: only what each source reports, so a Max login with no
 *  5-hour window shows the week alone. */
export function ProviderMeters({ list }: { list: ProviderUsage[] }) {
  if (!list.length) return <div className="us-note">no provider accounts to read</div>;
  return (
    <div className="pu">
      {list.map((m) => <Meter key={`${m.provider}|${m.account}`} m={m} />)}
    </div>
  );
}

function tone(w: { percent: number; severity: string }): string {
  if (w.percent >= 100 || w.severity === "exceeded" || w.severity === "critical") return "var(--err)";
  return w.severity && w.severity !== "normal" ? "var(--warn)" : "var(--acc)";
}

function Meter({ m }: { m: ProviderUsage }) {
  const credits = creditsText(m.credits);
  const state = m.signed_out ? "not signed in"
    : m.blocked ? "out"
    : !m.available ? (m.reading ? "reading…" : m.error ? "can't read" : "no reading yet") : null;
  const extra = [credits, m.resets_free ? `${m.resets_free} free reset${m.resets_free > 1 ? "s" : ""}` : null, m.plan]
    .filter(Boolean).join(" · ");
  const age = m.live ? "live" : m.read_at ? `read ${readAgo(m.read_at, Date.now() / 1000)}` : "";
  return (
    <div className="pu-acct" data-provider={m.provider} data-blocked={m.blocked || undefined}>
      <div className="pu-h">
        <b>{m.label}</b><span>{m.who}</span>
        {state && <em data-state={m.blocked ? "out" : "muted"}>{state}</em>}
      </div>
      {m.windows.map((w) => {
        const left = Math.max(0, 100 - w.percent);
        return (
          <div key={w.id} className="pm-w pu-w" data-spent={left === 0 || undefined} style={{ ["--c" as string]: tone(w) }}
            title={`${w.name}: ${left}% left${w.resets_at ? ` · resets ${new Date(w.resets_at).toLocaleString()}` : ""}`}>
            <span className="pm-wtag">{w.tag}</span><span className="pm-bar"><span style={{ width: `${left}%` }} /></span>
            <span className="pm-pct">{left}%</span>
            <span className="pm-reset">{w.resets_at ? untilText(w.resets_at) : ""}</span>
          </div>
        );
      })}
      {m.blocked && m.reason && <div className="pu-why">{m.reason}</div>}
      {(extra || age) && <div className="pu-x">{[extra, age].filter(Boolean).join(" · ")}</div>}
      {!m.available && m.error && !m.signed_out && <div className="pu-x" title={m.error}>{m.error.slice(0, 80)}</div>}
    </div>
  );
}
