"""The host's own readings (bridge/sysinfo.py), without psutil: the CPU between two counters,
memory, the disk your home is on, and a temperature only where there is a sensor.
Run: python -m pytest tests/test_sysinfo.py -q"""

import subprocess
import sys
import threading

import pytest

from bridge import sysinfo


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(sysinfo, "_HAVE", False)
    monkeypatch.setattr(sysinfo, "_cpu", None)
    monkeypatch.setattr(sysinfo, "_temp", None)
    monkeypatch.setattr(sysinfo, "_temp_look", None)
    yield
    if sysinfo._temp_look:                  # noqa: SLF001 (a slow look must not write into the next test)
        sysinfo._temp_look[1].join(15)      # noqa: SLF001


@pytest.mark.skipif(sys.platform not in ("darwin", "linux"), reason="no counters of our own there")
def test_this_machine_is_measured_without_psutil():
    got = sysinfo.host_stats()
    assert got["available"] is True
    assert 0 <= got["cpu"] <= 100
    assert 0 < got["mem_used"] <= got["mem_total"] and 0 < got["mem_pct"] <= 100
    assert 0 < got["disk_free"] <= got["disk_total"] and 0 <= got["disk_pct"] <= 100
    assert got["temp"] is None or 0 < got["temp"] < 130


def test_cpu_is_the_share_since_the_last_look_whichever_thread_asks(monkeypatch):
    # psutil keeps its last sample per thread, and the dashboard answers each request in a
    # new one: every read but the first said 0.
    now = [100.0]
    ticks = iter([(0, 0), (10, 100), (85, 200)])
    monkeypatch.setattr(sysinfo, "_ticks", lambda: next(ticks))
    monkeypatch.setattr(sysinfo.time, "sleep", lambda s: None)
    monkeypatch.setattr(sysinfo.time, "monotonic", lambda: now[0])
    seen = []

    def look():
        t = threading.Thread(target=lambda: seen.append(sysinfo.host_stats()["cpu"]))
        t.start()
        t.join()

    look()
    look()              # at the same moment: the same answer, no zero-length sample
    now[0] += 5
    look()
    assert seen == [10, 10, 75]


def test_after_a_long_quiet_the_cpu_is_now_not_the_average_since(monkeypatch):
    now = [100.0]
    ticks = iter([(0, 0), (10, 100), (1000, 100000), (1090, 100100)])   # idle for hours, then pinned
    monkeypatch.setattr(sysinfo, "_ticks", lambda: next(ticks))
    monkeypatch.setattr(sysinfo.time, "sleep", lambda s: None)
    monkeypatch.setattr(sysinfo.time, "monotonic", lambda: now[0])
    assert sysinfo.host_stats()["cpu"] == 10
    now[0] += 8 * 3600
    assert sysinfo.host_stats()["cpu"] == 90


def test_counters_that_stand_still_for_a_moment_are_waited_for_then_kept(monkeypatch):
    now = [100.0]
    ticks = iter([(0, 0), (0, 0), (0, 0), (20, 100), (20, 100), (100, 200)])
    monkeypatch.setattr(sysinfo, "_ticks", lambda: next(ticks))
    monkeypatch.setattr(sysinfo.time, "sleep", lambda s: None)
    monkeypatch.setattr(sysinfo.time, "monotonic", lambda: now[0])
    seen = []
    for _ in range(3):
        seen.append(sysinfo.host_stats()["cpu"])
        now[0] += 5
    assert seen == [20, 20, 80]


def test_what_cant_be_measured_is_none_not_zero(monkeypatch):
    monkeypatch.setattr(sysinfo, "_ticks", lambda: None)
    monkeypatch.setattr(sysinfo, "_memory", lambda: (8 * 1024 ** 3, 25))
    monkeypatch.setattr(sysinfo, "_disk", lambda: None)
    monkeypatch.setattr(sysinfo, "_read_temp", lambda: None)
    got = sysinfo.host_stats()
    assert (got["cpu"], got["disk_free"], got["disk_pct"], got["temp"]) == (None, None, None, None)
    assert (got["available"], got["mem_used"], got["mem_total"], got["mem_pct"]) == (True, 2.0, 8.0, 25)
    monkeypatch.setattr(sysinfo, "_memory", lambda: None)
    assert sysinfo.host_stats()["available"] is False


def test_linux_reads_the_processors_sensor_not_the_disks(monkeypatch, tmp_path):
    def sensor(rel, **files):
        d = tmp_path / rel
        d.mkdir(parents=True)
        for k, v in files.items():
            (d / k).write_text(v + "\n")

    monkeypatch.setattr(sysinfo, "_SYS", str(tmp_path))
    assert sysinfo._linux_temp() is None                                   # noqa: SLF001
    sensor("thermal/cooling_device0", type="Processor", cur_state="0")      # WSL has only these
    sensor("hwmon/hwmon0", name="nvme", temp1_input="71000")
    assert sysinfo._linux_temp() is None                                   # noqa: SLF001
    sensor("thermal/thermal_zone0", type="x86_pkg_temp", temp="48000")
    assert sysinfo._linux_temp() == 48                                     # noqa: SLF001
    sensor("hwmon/hwmon2", name="k10temp", temp1_input="broken")           # then the zone's
    assert sysinfo._linux_temp() == 48                                     # noqa: SLF001
    sensor("hwmon/hwmon1", name="coretemp", temp1_input="52400", temp2_input="50000")
    assert sysinfo._linux_temp() == 52.4                                   # noqa: SLF001


@pytest.mark.parametrize("said", [
    subprocess.CompletedProcess([], 0, "", ""), subprocess.CompletedProcess([], -11, "", ""),
    subprocess.CompletedProcess([], 0, "nonsense", ""), subprocess.TimeoutExpired("x", 3), OSError("gone")])
def test_a_mac_probe_that_fails_or_crashes_is_no_reading(monkeypatch, said):
    def run(*_a, **_k):
        if isinstance(said, Exception):
            raise said
        return said
    monkeypatch.setattr(sysinfo.subprocess, "run", run)
    assert sysinfo._mac_temp() is None                                     # noqa: SLF001


# ------- inside WSL: Windows has the sensor ----------------------------------------

def test_inside_wsl_windows_is_asked_only_when_linux_has_no_sensor(monkeypatch):
    from bridge import wsl
    asked = []
    monkeypatch.setattr(sysinfo.sys, "platform", "linux")
    monkeypatch.setattr(wsl, "windows_temp", lambda: asked.append(1) or 61.0)
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    monkeypatch.setattr(sysinfo, "_linux_temp", lambda: None)
    assert sysinfo._read_temp() == 61.0 and asked == [1]                   # noqa: SLF001
    monkeypatch.setattr(sysinfo, "_linux_temp", lambda: 48.0)               # a sensor of its own comes first
    assert sysinfo._read_temp() == 48.0 and asked == [1]                   # noqa: SLF001
    monkeypatch.setattr(sysinfo, "_linux_temp", lambda: None)
    monkeypatch.setattr(wsl, "is_wsl", lambda: False)                       # a Linux with no sensor has none
    assert sysinfo._read_temp() is None and asked == [1]                   # noqa: SLF001


def test_a_reading_that_fails_is_kept_for_a_minute_then_given_up(monkeypatch):
    now = [1000.0]
    answers = iter([50.0, None, None, None, 48.0])
    monkeypatch.setattr(sysinfo.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(sysinfo, "_read_temp", lambda: next(answers))

    def look(after):
        now[0] += after
        return sysinfo._temperature()                                      # noqa: SLF001

    assert look(0) == 50.0
    assert look(10) == 50.0                       # within 15 s: nothing asked again
    assert look(10) == 50.0                       # asked, and silent: the last good one stays
    assert look(35) == 50.0                       # 55 s since it was good
    assert look(6) is None                        # 61 s: no longer true, though no new look is due
    assert look(20) is None
    assert look(20) == 48.0                       # and the next good one is shown at once


def test_a_sensor_that_hangs_holds_nobody_up_and_is_asked_once(monkeypatch):
    free, asked = threading.Event(), []

    def stuck():
        asked.append(1)
        free.wait(10)
        return 55.0

    monkeypatch.setattr(sysinfo, "_read_temp", stuck)
    monkeypatch.setattr(sysinfo, "TEMP_WAIT_S", 0.05)
    monkeypatch.setattr(sysinfo, "TEMP_S", 0.0)          # a new look is always due
    try:
        assert [sysinfo.host_stats()["temp"] for _ in range(3)] == [None] * 3
        assert asked == [1]                              # not one more process each time
    finally:
        free.set()
    sysinfo._temp_look[1].join(5)                        # noqa: SLF001
    monkeypatch.setattr(sysinfo, "TEMP_S", 15.0)
    assert sysinfo.host_stats()["temp"] == 55            # it came late, and is shown


def test_two_who_ask_at_once_both_get_the_first_reading(monkeypatch):
    begun, free, seen = threading.Event(), threading.Event(), []

    def slow():
        begun.set()
        free.wait(10)
        return 61.0

    monkeypatch.setattr(sysinfo, "_read_temp", slow)
    monkeypatch.setattr(sysinfo, "TEMP_WAIT_S", 10.0)
    askers = [threading.Thread(target=lambda: seen.append(sysinfo._temperature())) for _ in range(2)]  # noqa: SLF001
    askers[0].start()
    assert begun.wait(5)
    askers[1].start()                       # the look is running, and there is nothing to show yet
    askers[1].join(0.2)
    assert seen == []                       # it waits too, and doesn't say "No sensor"
    free.set()
    for t in askers:
        t.join(5)
    assert seen == [61.0, 61.0]
