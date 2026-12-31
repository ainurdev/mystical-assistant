"""Host vitals (CPU / memory / disk / temperature / network / load / processes): the machine row
at the top of the dashboard's sidebar, the phone's "Load on …", and list_agents' machines.

CPU and memory come from the OS's own counters, so a Python without psutil (Homebrew's, on a
Mac) measures them too; psutil is for the systems with no reading of our own here, and for
network and processes, which are 0 without it.

What can't be measured is None, never 0: a 0 reads as an idle machine. `available` is False
only where neither CPU nor memory can be read.

CPU is the share since the last look, from one sample kept for the whole process. psutil keeps
its own per thread, and the dashboard answers each request in a new one, so nearly every read
through it said 0. Network throughput is a rate between successive polls the same way."""

import ctypes
import glob
import os
import shutil
import socket
import subprocess
import sys
import threading
import time

from bridge import wsl

try:
    import psutil  # type: ignore
    _HAVE = True
except Exception:  # noqa: BLE001 — psutil optional
    psutil = None  # type: ignore
    _HAVE = False

# Last (timestamp, bytes_sent, bytes_recv) sample for rate calculation.
_net: tuple[float, int, int] | None = None
_host = socket.gethostname().split(".")[0] or "host"
_lock = threading.Lock()
_temp_lock = threading.Lock()   # held only to start a look, never while a sensor is read

CPU_S = 1.0         # looks closer together than this share one answer
OLD_S = 30.0        # a sample older than this would answer with an average of hours: take a new one
TEMP_S = 15.0       # a Mac's takes a process of its own, and so does Windows'
TEMP_WAIT_S = 2.0   # list_agents gives another machine's load 3 s in all (node_helpers.LOAD_S)
TEMP_KEEP_S = 60.0  # a look that gets nothing shows the last good one this long, then none
_cpu: "tuple[float, tuple, float | None] | None" = None    # (at, (busy, total), percent)
_temp: "tuple[float, float] | None" = None                 # (measured at, °C), the last good one
_temp_look: "tuple[float, threading.Thread] | None" = None # (started at, the look)

GB = 1024 ** 3
_SYS = "/sys/class"
# The drivers of a processor's own sensor; a disk or a Wi-Fi card has one too.
_CPU_CHIPS = ("coretemp", "k10temp", "zenpower", "cpu_thermal", "soc_thermal")
_CPU_ZONES = ("x86_pkg_temp", "cpu", "soc")


# ------- a Mac's counters (Mach, public) ---------------------------------------

class _VM(ctypes.Structure):
    """vm_statistics64, as far as it is read here."""
    _fields_ = [(n, ctypes.c_uint32) for n in ("free", "active", "inactive", "wired")] \
        + [(n, ctypes.c_uint64) for n in ("zero_fill", "reactivations", "pageins", "pageouts",
                                          "faults", "cow", "lookups", "hits", "purges")] \
        + [(n, ctypes.c_uint32) for n in ("purgeable", "speculative")] \
        + [("rest", ctypes.c_uint64 * 16)]


_mach_host = None


def _mach(flavor: int, out, count: int) -> bool:
    """host_statistics64 into `out`, `count` 32-bit words long."""
    global _mach_host
    lib = ctypes.CDLL(None)
    lib.mach_host_self.restype = ctypes.c_uint32
    if _mach_host is None:      # once: each call takes another reference to the port
        _mach_host = lib.mach_host_self()
    lib.host_statistics64.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p]
    return lib.host_statistics64(_mach_host, flavor, ctypes.byref(out), ctypes.byref(ctypes.c_uint32(count))) == 0


# ------- one reading each: the numbers, or None ---------------------------------

def _ticks() -> "tuple[float, float] | None":
    """(busy, total) processor time since boot, all cores together."""
    if sys.platform == "darwin":
        t = (ctypes.c_uint32 * 4)()             # user, system, idle, nice
        if not _mach(3, t, 4):                  # HOST_CPU_LOAD_INFO
            return None
        return sum(t) - t[2], sum(t)
    if sys.platform == "linux":
        with open("/proc/stat", encoding="ascii") as f:
            t = [int(n) for n in f.readline().split()[1:9]]     # guest time is in user's already
        return sum(t) - t[3] - t[4], sum(t)     # idle, waiting for a disk
    if not _HAVE:
        return None
    c = psutil.cpu_times()
    return sum(c) - c.idle, sum(c)


def _memory() -> "tuple[float, float] | None":
    """(total bytes, percent in use). In use is what a new program can't have."""
    if _HAVE:
        vm = psutil.virtual_memory()
        return vm.total, vm.percent
    if sys.platform == "darwin":
        vm = _VM()
        if not _mach(4, vm, 38):                # HOST_VM_INFO64
            return None
        total = os.sysconf("SC_PHYS_PAGES")
        spare = vm.free - vm.speculative + vm.inactive
        return total * os.sysconf("SC_PAGE_SIZE"), 100 * (total - spare) / total
    if sys.platform == "linux":
        with open("/proc/meminfo", encoding="ascii") as f:
            kb = {k: int(v.split()[0]) for k, v in (line.split(":", 1) for line in f)}
        return kb["MemTotal"] * 1024, 100 * (1 - kb["MemAvailable"] / kb["MemTotal"])
    return None


def _disk() -> "tuple[float, float, float] | None":
    """(free bytes, total bytes, percent used) of the disk your home is on. On a Mac "/" is the
    sealed system volume, which says little; home is on the one that fills up."""
    d = shutil.disk_usage(os.path.expanduser("~"))
    return d.free, d.total, 100 * d.used / ((d.used + d.free) or 1)


def _linux_temp() -> "float | None":
    def number(path):
        try:
            with open(path, encoding="ascii") as f:
                t = int(f.read()) / 1000
        except (OSError, ValueError):
            return None
        return t if 0 < t < 130 else None

    def word(path):
        try:
            with open(path, encoding="utf-8") as f:
                return f.read().strip().lower()
        except (OSError, ValueError):
            return ""

    chips = [d for d in glob.glob(f"{_SYS}/hwmon/hwmon*") if word(f"{d}/name") in _CPU_CHIPS]
    zones = [d for d in glob.glob(f"{_SYS}/thermal/thermal_zone*") if word(f"{d}/type").startswith(_CPU_ZONES)]
    for paths in ([p for d in chips for p in glob.glob(f"{d}/temp*_input")], [f"{d}/temp" for d in zones]):
        if got := [t for t in map(number, paths) if t is not None]:
            return max(got)
    return None


def _mac_temp() -> "float | None":
    """In a process of its own: see bridge/mac_temp.py."""
    probe = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mac_temp.py")
    try:
        done = subprocess.run([sys.executable, "-I", "-S", probe], capture_output=True, text=True, timeout=3)
        return float(done.stdout) if done.returncode == 0 else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def _read_temp() -> "float | None":
    if sys.platform == "darwin":
        return _mac_temp()
    if sys.platform != "linux":
        return None
    # WSL 2's kernel has no sensors; Windows, around it, has (bridge/wsl.py).
    got = _linux_temp()
    return wsl.windows_temp() if got is None and wsl.is_wsl() else got


def _try(read):
    """A reading, or None: whatever goes wrong in one leaves the others alone."""
    try:
        return read()
    except Exception:  # noqa: BLE001
        return None


# ------- kept between looks ------------------------------------------------------

def _cpu_percent() -> "float | None":
    """Whole-machine CPU use: one fully busy core of N reads ~100/N%. The first look, or one
    after a long quiet, takes a short sample of its own; the others, the time since the last."""
    global _cpu
    with _lock:
        if _cpu and time.monotonic() - _cpu[0] < CPU_S:
            return _cpu[2]
        kept = _cpu if _cpu and time.monotonic() - _cpu[0] < OLD_S else None
        before = now = kept[1] if kept else _try(_ticks)
        # A Mac hands out the same counters for up to about a second, however often it's asked.
        for _ in range(1 if kept else 15):
            if not kept:
                time.sleep(0.1)
            now = _try(_ticks)
            if not before or not now or now[1] != before[1]:
                break
        if not before or not now:
            return None
        span, used = now[1] - before[1], now[0] - before[0]
        if span == 0 and kept:
            return kept[2]          # nothing new yet: the sample stays, to measure from next time
        # Its counters are 32 bits, too, and start over: that look has nothing to compare with.
        pct = min(100.0, 100 * used / span) if span > 0 and used >= 0 else (kept[2] if kept else None)
        _cpu = (time.monotonic(), now, pct)
        return pct


def _look_for_temp() -> None:
    global _temp
    got = _try(_read_temp)
    if got is not None:
        _temp = (time.monotonic(), got)


def _good_temp() -> "float | None":
    last = _temp
    return last[1] if last and time.monotonic() - last[0] < TEMP_KEEP_S else None


def _temperature() -> "float | None":
    """°C, looked for at most every TEMP_S, by one thread. Whoever starts a look, or comes during
    one with no good reading to show, waits until it is TEMP_WAIT_S old and then answers without
    it, so a Windows that hangs never costs the machine its other numbers. A look that finds
    nothing leaves the last good reading up until it is TEMP_KEEP_S old."""
    global _temp_look
    with _temp_lock:
        now = time.monotonic()
        due = not _temp_look or (now - _temp_look[0] >= TEMP_S and not _temp_look[1].is_alive())
        if due:
            look = threading.Thread(target=_look_for_temp, name="temperature", daemon=True)
            _temp_look = (now, look)
            look.start()
        started, look = _temp_look
    if due or _good_temp() is None:
        look.join(max(0.0, started + TEMP_WAIT_S - now))
    return _good_temp()


def _net_rates() -> tuple[float, float]:
    """Up/down throughput in KB/s since the previous call (0 on first call)."""
    global _net
    if not _HAVE:
        return 0.0, 0.0
    try:
        io = psutil.net_io_counters()
    except Exception:  # noqa: BLE001
        return 0.0, 0.0
    now = time.time()
    up = down = 0.0
    if _net is not None:
        dt = max(0.001, now - _net[0])
        up = max(0.0, (io.bytes_sent - _net[1]) / dt / 1024.0)
        down = max(0.0, (io.bytes_recv - _net[2]) / dt / 1024.0)
    _net = (now, io.bytes_sent, io.bytes_recv)
    return up, down


def host_stats() -> dict:
    cpu, mem, disk = _cpu_percent(), _try(_memory), _try(_disk)
    temp = _temperature()
    up, down = _net_rates()
    try:
        load = round(os.getloadavg()[0], 2)
    except (OSError, AttributeError):
        load = round((cpu or 0) / 100.0 * (os.cpu_count() or 1), 2)
    procs = len(_try(psutil.pids) or ()) if _HAVE else 0
    total, pct = mem or (0.0, 0.0)
    return {"available": cpu is not None or mem is not None, "host": _host,
            "cpu": None if cpu is None else int(round(cpu)),
            "mem_used": round(total * pct / 100 / GB, 1), "mem_total": round(total / GB, 1), "mem_pct": int(round(pct)),
            "disk_free": disk and round(disk[0] / GB, 1), "disk_total": disk and round(disk[1] / GB, 1),
            "disk_pct": disk and int(round(disk[2])),
            "temp": None if temp is None else int(round(temp)),
            "net_up": round(up, 1), "net_down": round(down, 1), "load": load,
            "procs": procs, "state": "BUSY" if (cpu or 0) > 85 else "NOMINAL"}
