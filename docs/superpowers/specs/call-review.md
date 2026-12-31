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
  never in the repo (`call_review.json`: `service_id`, `identity`, `project`, and `instance` with several
  Rivendells). Without them nothing runs and Settings has no row for it, so a teammate's install stays quiet.
- **A call** is one stay in a room. A leave and rejoin within 5 minutes is the same call, so the
  review goes out once you have been off for 5 minutes. Any device counts; calls under a minute don't.
- **Laggy** is any of: UDP fell back to TCP (`setting ICE config` with `ICT_TCP`), 2 or more
  `resuming RTC session`, or audio over 2 s late (`clock skew against media path`, `diffFirst` over
  the track's clock rate).
- **Moved to the backup route** (TURN over TLS on 443, `ICT_TLS`, live since 2026-12-31) after the call
  began: always told. One such cut, saved by that route within a minute (a rejoin on the same device counts) and with
  no other sign, gets a short review: when,
  how far in, and that it may have frozen for up to a minute. The log shows only a reconnect, but on
  2026-12-31 the browser measured about half a minute of frozen video. Anything more gets the full review.
  A good call that *starts* on the backup route sends nothing.
- **Quiet hours:** the NOTIFY setting's. Off means it sends at once. On means the review
  waits, whole and with its button, and goes out as they end; the digest leaves it out. It goes to Telegram even while you are at a dashboard.
- **No known cause:** the message says so and carries an Investigate button, which starts a session
  with the call's timeline in its first message. Nothing starts without the tap.
- **Can't read the logs for a day:** one message says so, so silence always means good calls.
  Once a look works again, a warning that has not gone out yet is dropped.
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

1. **Server side:** others in the same room fell back or reconnected in the same minute as your call went bad
   or as you dropped. After a Wi-Fi cut (2), only the cut itself counts, not the reconnects it brings later.
   Someone who joins on TCP has not dropped: theirs is a route left over.
2. **Direct Wi-Fi path cut:** started on UDP outside the VPN, `short ice connection`, then TCP through the VPN, in that order; the TCP may come in a stay the browser rejoined within a minute. For
   Firefox on this machine, check `media.peerconnection.ice.default_address_only` is still true in the
   Firefox Workspaces profile's `user.js`, and that Firefox started after that file was written. The
   advice follows: put the setting back, restart Firefox, or say that the fix is in place and didn't help.
3. **Slow route left over:** the call began on TCP with no UDP first, within an hour of leaving a call that fell back.
4. **Slow VPN:** stayed on UDP through the VPN with audio over 2 s late.
5. **Backup route:** the call moved to the relay, or started on it, and the trouble came there or in the minute
   before, on the same device. Trouble away from it that would be laggy by itself is not explained by it. The advice is to change the VPN or the network, and to stay out for a few
   minutes: the server puts a quick rejoin on the backup route too. If only a later rejoin, or one on another device, shows the relay, the message says
   the call was lost and you came back on it. If the log never shows the relay taking over, it says that.
6. None: say so, with the button.

How the log shows the backup route: `setting ICE config` with `ICT_TLS`, then `ice reconnected or switched pair`
with `newPair.remoteCandidateType` `relay` (its `remoteProtocol` still says `udp`). A call that starts on UDP can
log no pair line, so the route before the move comes from that line's `existingPair`, or from
`participant active` when there is no such line. A call that starts on the relay
logs `participant active` with `connectionType` `turn` and no pair. `ICT_TLS` within 5 seconds of joining is a route left
over, not a cut, and so is any fallback or reconnect before `turn`, yours or
someone else's: the call wasn't up yet. A stay with neither line never came up, so its tries don't count either. The relay's address is the call server's own: never learned, and never "VPN" or "direct".

VPN or direct is learned from the log. Comparing with this machine's own exit address doesn't work: the
VPN leaves from another address for the call server than for the lookup services (tried 2026-12-31, over
HTTP and STUN). Instead, when a call from Firefox on a Mac has its UDP cut at one address and carries on
over TCP from another, the second is the VPN and the first goes around it. The first look learns from the
past week. Any other address, like a phone's on another network, is "can't tell".

When the Firefox fix was on during the call and it was cut all the same, the message has the
Investigate button too, as there is nothing left to advise.

## Left out

- Round-trip time, jitter and loss: Osanwe's `call_quality_samples` needs its own login.
- The automatic test call (`probe.py`): it needs the server's secret keys, and each reveal is logged.

## Surfaces

Two notice kinds, `call_lag` and `call_blind`, in the dashboard's bell and the phone app's, and one row
on Settings, Notify. The Investigate button is on Telegram only: the bell and the phone show the row
without it. The Mini App has no bell.
Tests use log fixtures with made-up names and addresses.
