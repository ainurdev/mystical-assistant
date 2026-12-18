# 1. Tailscale Funnel as an opt-in tunnel for the Mini App

Date: 2026-12-18
Status: accepted

## Context

The Mini App reaches the phone through a public tunnel. That tunnel is a Cloudflare
quick tunnel by default, or a named one when configured (`bridge/tunnel.py`).
Cloudflare's tunnel client has to connect to Cloudflare's edge on port 7844, over
TCP (http2) or UDP (QUIC). It has no fallback to port 443.

On 2026-12-18 the laptop in Iran could not open any Cloudflare tunnel. Each of these was
measured on the laptop:

- Through the VPN the laptop needs (Streisand, which sends everything to one remote
  server), the TLS handshake to every edge timed out on 7844. That covered both
  regions, the US region, and IPv6.
- Bypassing the VPN (bound to Wi-Fi, exiting in Iran), it timed out the same way.
- Port 443 worked through the VPN.

So a split tunnel in the VPN couldn't help: neither route passes 7844.

## Decision

Cloudflare stays the default for every install. A new setting,
`MINIAPP_TUNNEL=tailscale` (System ▸ Servers ▸ MINI APP TUNNEL), carries the Mini
App through Tailscale Funnel instead (`bridge/funnel.py`):

- **Port:** Funnel's client only needs outbound 443.
- **Address:** `https://<TAILSCALE_HOSTNAME>.<tailnet>.ts.net` stays the same across
  restarts, so the chat's Open Panel buttons don't go stale.
- **Daemon:** the bridge runs its own `tailscaled` in userspace mode, with no root and
  no second VPN, so it runs beside one that holds the default route.
- **One-time steps:** you sign in and enable Funnel once. Until you do, the bridge
  says which step is missing and gives its link.

This laptop sets `MINIAPP_TUNNEL=tailscale`. Nothing changes for other installs.

## Alternatives considered

- **A split tunnel in the VPN.** Ruled out by the measurement above: the direct
  route blocks 7844 too.
- **Another VPN server.** It might pass 7844, and Cloudflare would work unchanged,
  but it can break again whenever the server changes. It's still worth trying on a
  machine that prefers Cloudflare.
- **ngrok and Pinggy free plans.** Both put a warning page in front of the site,
  which breaks the Mini App inside Telegram's WebView. ngrok's free plan also caps
  requests.
- **Paid ngrok or Pinggy, or a relay on our own server.** All workable. Each costs
  money or a server to run, which Funnel doesn't need.

## Consequences

- **Third party:** a machine on Funnel depends on Tailscale's relays, and Funnel is
  still labelled beta. When it fails, the log, the bell and the chat say why.
- **Bandwidth:** Funnel's limits aren't published. The Mini App is light, so we
  haven't measured them.
- **Mixed tunnels:** a machine on Cloudflare and one on Funnel can share the bot.
  The Open Panel button points at whichever machine answers it.
