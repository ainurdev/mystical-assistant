"""Windows, from a bridge that runs inside WSL: a socket that answers, and the temperature.

A Windows program (explorer.exe, powershell.exe, tailscale.exe) starts through WSL's interop:
the process names a socket in WSL_INTEROP (/run/WSL/<n>_interop) and WSL's init forwards the
call. A shell a person opened has the variable. A service systemd starts has none, and then
every .exe it runs prints nothing and returns at once, with no word of why: on the Asus
(2026-12-31) typeperf.exe with the bridge's own environment did exactly that, and printed its
answer with WSL_INTEROP added. So a call into Windows takes its environment from
`windows_env()`, which names a socket that answers.

Windows has a machine's temperature when WSL doesn't: a WSL 2 kernel has no sensors of its
own to read (/sys/class/thermal holds cooling devices only). Windows' CIM class
Win32_PerfFormattedData_Counters_ThermalZoneInformation is asked through its own PowerShell:
the class and property names are not translated, which typeperf's counter names are on a
Windows in another language. It reads each ACPI thermal zone, which sits near the processor
and can be a few degrees off the processor's own sensor (reading that one takes a driver,
which a corporate endpoint guard may block). Nothing is installed.
"""

import glob
import os
import platform
import socket
import subprocess

RUN_DIR = "/run/WSL"
POWERSHELL = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"

# One line per zone: the exact reading (tenths of a kelvin; 0 where Windows has none) and the
# whole-kelvin one. [int] makes a property a Windows doesn't have a 0, not a hole in the line.
# The query gives up by itself before _ASK_S ends the process (which does end it on Windows' side too).
_QUERY = ("Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -OperationTimeoutSec 6 | "
          'ForEach-Object { "$([int]$_.HighPrecisionTemperature) $([int]$_.Temperature)" }')
_ASK_S = 10          # 0.5 to 1.3 s on the Asus, over 5 the first time; sysinfo doesn't wait for all of it


def is_wsl() -> bool:
    return "microsoft" in platform.release().lower()


def _alive(path: str) -> bool:
    """Does something listen on this socket? A leftover file of a closed session doesn't.
    WSL's own are SOCK_SEQPACKET (a stream connect says "wrong type for socket")."""
    for kind in (socket.SOCK_SEQPACKET, socket.SOCK_STREAM):
        try:
            s = socket.socket(socket.AF_UNIX, kind)
        except (OSError, AttributeError):
            continue
        s.settimeout(1)
        try:
            s.connect(path)
            return True
        except OSError:
            pass
        finally:
            s.close()
    return False


def windows_env(env: "dict | None" = None, run_dir: str = RUN_DIR, alive=_alive) -> dict:
    """A copy of `env` (this process's own when none is given) in which a Windows program can
    start: the socket it names answers, or the newest that does is named. Nothing changes
    outside WSL, or where no socket answers (then the call fails as it would have)."""
    out = dict(os.environ if env is None else env)
    if not is_wsl():
        return out
    named = out.get("WSL_INTEROP")
    if named and alive(named):
        return out
    found = sorted(glob.glob(os.path.join(run_dir, "*_interop")), key=_mtime, reverse=True)
    for path in found:
        if alive(path):
            out["WSL_INTEROP"] = path
            break
    return out


def _mtime(path: str) -> float:
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


# shortcut: a desktop board that reports one fixed made-up zone (some do) shows that number, since it
# can't be told from a steady real one; hide such a number if a machine turns up with one.
def zone_temp(text: str) -> "float | None":
    """°C of the hottest thermal zone in what _QUERY printed, or None. A zone that says nothing
    (0 0), or a value that no processor has (freezing, which is how some report "unknown", or 130 °C
    and over), is not a reading."""
    got = []
    for line in text.splitlines():
        try:
            exact, whole = (float(x) for x in line.split()[:2])
        except ValueError:
            continue
        celsius = exact / 10 - 273.15 if exact > 0 else whole - 273.15 if whole > 0 else None
        if celsius is not None and 1 < celsius < 130:
            got.append(celsius)
    return round(max(got), 1) if got else None


def windows_temp(run=subprocess.run, ps: str = POWERSHELL) -> "float | None":
    """The temperature Windows reports, or None: not WSL, no PowerShell, no zone, or no answer."""
    if not is_wsl() or not os.path.isfile(ps):
        return None
    try:
        done = run([ps, "-NoProfile", "-NonInteractive", "-Command", _QUERY], capture_output=True, text=True,
                   errors="replace", timeout=_ASK_S, env=windows_env(),
                   stdin=subprocess.DEVNULL)    # a Windows exe reads stdin, and eats what follows it
    except (OSError, subprocess.SubprocessError):
        return None
    return zone_temp(done.stdout or "") if done.returncode == 0 else None
