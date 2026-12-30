# Call review

After a laggy Osanwe call of yours ends, one Telegram message says when it degraded, which route it
took, the numbers, the likely cause and what to do. A good call sends nothing.

## Decided

- **Where:** a background check inside the bridge, with fixed rules and no agent, so it costs no
  tokens. It looks every 5 minutes and catches up after the machine slept. Not an Automation: that
  always starts an agent, sends only the first line it says and ignores quiet hours. Not a Sentry
  alert: Osanwe's Sentry reporting isn't built yet.
- **Source:** the LiveKit service's logs, through the bridge's own Rivendell link
  (`get_service_logs` on `/mcp`). Tested 2026-12-31: that link may read them, so no LiveKit key is needed.
- **Off unless set up:** the service id and the Osanwe identity live in the bridge's state folder,
  never in the repo. Without them nothing runs, which is how a teammate's install stays quiet.
- **A call** is one stay in a room. A leave and rejoin within 5 minutes is the same call, so the
  review goes out once you have been off for 5 minutes. Any device counts; calls under a minute don't.
- **Laggy** is any of: UDP fell back to TCP (`setting ICE config` with `ICT_TCP`), 2 or more
  `resuming RTC session`, or audio over 2 s late (`clock skew against media path`, `diffFirst` over
  the track's clock rate).
- **Quiet hours:** the NOTIFY setting's. Off means it sends at once. On means the review waits for
  the summary. It goes to Telegram even while you are at a dashboard.
- **No known cause:** the message says so and carries an Investigate button, which starts a session
  with the call's timeline in its first message. Nothing starts without the tap.
- **Can't read the logs for a day:** one message says so, so silence always means good calls.
- **No IP address** in the message, the feed row, the bridge's log or the Investigate prompt.

## Why these limits

Seven days of calls of a minute or more, to 2026-12-31, by participant session:

| Sign | Yours (14) | Others (68) |
|---|---|---|
| Fell back to TCP | 13 | 1 |
| 2 or more reconnects | 6 | 0 |
| Audio over 2 s late | 8 | 0 |
| Any of the three | 14 | 1 |
| Congestion warning (left out) | 5 | 17 |

`diffFirst` was read at 48 kHz for that table. Video tracks run at 90 kHz: use the track's own rate.

## Known causes, first match wins

1. **Server side:** others in the same room fell back or reconnected in the same minute.
2. **Direct Wi-Fi path cut:** started on UDP outside the VPN, `short ice connection`, then TCP. For
   Firefox on this machine, check `media.peerconnection.ice.default_address_only` is still true in the
   Firefox Workspaces profile's `user.js`, and that Firefox started after that file was written. The
   advice follows: put the setting back, restart Firefox, or say that the fix is in place and didn't help.
3. **Slow route left over:** the call began on TCP with no UDP first, soon after a call that fell back.
4. **Slow VPN:** stayed on UDP through the VPN with audio over 2 s late.
5. None: say so, with the button.

VPN or direct is worked out on this machine by comparing the address the server saw with the one this
machine leaves the VPN from. When it can't be known, as for a call from a phone, the message says so.

## Left out

- Round-trip time, jitter and loss: Osanwe's `call_quality_samples` needs its own login.
- The automatic test call (`probe.py`): it needs the server's secret keys, and each reveal is logged.

## Surfaces

A new notice kind, so the dashboard's bell and the phone app's feed show the same row. Its
Investigate button is on Telegram; check the phone app against the bridge-feature-slice skill.
Tests use log fixtures with made-up names and addresses.
