#!/usr/bin/env python3
"""Run tests again and again while other processes eat the CPU, to confirm that a test which failed
on a busy machine no longer does.

    python3 .claude/skills/bridge-tests/loadtest.py -n 20 -b 8 'tests/test_x.py::test_name'

Prints a line per run, then red/total and the load average. Exits 0 when every run was green, 1 when
any was red, 2 when it could not finish: the time limit, or an id pytest can't run. Ctrl-C or a kill
still prints the count so far, and exits 128 + the signal. The output of a red or unfinished run is
kept, and its path printed.

It holds the machine's suite slot (bin/suite-slot), so it waits for a push's or ticket's full suite and
they wait for it. The burners and the time limit start once it has the slot. A Butler's `tests` lock is
the caller's to take.

Only what it started is stopped, by PID: `pkill -f` once matched other sessions' processes too. A
burner also ends when this process is gone (kill -9) or at the time limit, and the pytest running then
ends at the time limit too, if not before. Tests run at normal
priority: under `taskpolicy -b` they starved until the loop was killed (exit 137)."""
import argparse
import os
import runpy
import signal
import subprocess
import sys
import tempfile
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), *[os.pardir] * 3))
VENV = os.path.expanduser("~/.cache/mystical-test-venv/bin")
GRACE = 5   # seconds a stopped pytest gets to tear its fixtures down
BURN = "my $parent = shift; alarm shift; while (getppid == $parent) { $x++ for 1 .. 1e6 }"
# The alarm outlives the exec, so a hung pytest ends even when nothing is left to stop it.
RUN = "alarm shift; exec @ARGV or die"


def stop(run):
    """Ctrl-C for pytest if it still runs, then an end to whatever its tests left in its session."""
    run.send_signal(signal.SIGINT)   # nothing to signal once it was reaped
    try:
        run.wait(GRACE)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(run.pid, signal.SIGKILL)
    except OSError:                  # nobody left in it
        pass
    run.wait()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-n", "--runs", type=int, default=10, help="how many times to run the ids (default 10)")
    ap.add_argument("-b", "--burners", type=int, default=os.cpu_count(),
                    help="processes that each keep one CPU busy (default: one per CPU, %(default)s here)")
    ap.add_argument("--limit", type=int, default=300, metavar="SECONDS",
                    help="stop after this long, whatever is left (default 300)")
    ap.add_argument("ids", nargs="+", help="pytest ids, from the repo root")
    a = ap.parse_args()
    if a.runs < 1 or a.burners < 0 or a.limit < 1:
        ap.error("--runs and --limit start at 1, --burners at 0")
    python = os.path.join(VENV, "python3")
    if not os.path.exists(python):
        python = sys.executable
    if subprocess.call([python, "-c", "import pytest"], stderr=subprocess.DEVNULL):
        ap.error(f"{python} has no pytest: CLAUDE.md's Tests section makes the venv that does")

    try:
        # Held until this process ends, however it ends.
        slot = runpy.run_path(os.path.join(ROOT, "bin", "suite-slot"))["take"](["loadtest.py", *sys.argv[1:]])
    except KeyboardInterrupt:
        sys.exit(130)
    # A flag, not an exception: one raised between starting a process and noting its PID would lose it.
    caught = []
    for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(s, lambda n, _frame: caught.append(n))
    env = {**os.environ, "PATH": VENV + os.pathsep + os.environ.get("PATH", "")}
    out = tempfile.mkdtemp(prefix="mystical-loadtest-")
    deadline = time.monotonic() + a.limit
    backstop = str(a.limit + 2 * GRACE)
    burners, done, red, why = [], 0, 0, ""
    try:
        for _ in range(a.burners):
            burners.append(subprocess.Popen(["perl", "-e", BURN, str(os.getpid()), backstop]))
        print("burners:", *[b.pid for b in burners], flush=True)
        while done < a.runs and not why:
            log = os.path.join(out, f"run-{done + 1}.log")
            began = time.monotonic()
            with open(log, "wb") as f:
                run = subprocess.Popen(["perl", "-e", RUN, backstop, python, "-m", "pytest", "-q", "-p",
                                        "no:cacheprovider", *a.ids], cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                                       stdout=f, stderr=f, start_new_session=True)
            while run.poll() is None and not why:
                if caught:
                    why = signal.Signals(caught[0]).name
                elif time.monotonic() > deadline:
                    why = f"{a.limit} s limit"
                else:
                    time.sleep(0.05)
            stop(run)
            if not why and run.returncode in (2, 3, 4, 5):   # pytest's own: interrupted, internal, usage, no tests
                why = f"pytest could not run them (exit {run.returncode})"
            if why:
                why += f": {log}"
                continue
            done += 1
            took = f"{time.monotonic() - began:.1f} s"
            if run.returncode:
                red += 1
                print(f"run {done}/{a.runs}: red in {took}: {log}", flush=True)
            else:
                print(f"run {done}/{a.runs}: green in {took}", flush=True)
                os.unlink(log)
    finally:
        for b in burners:
            b.kill()
        for b in burners:
            b.wait()
        if not os.listdir(out):
            os.rmdir(out)
        os.close(slot)
    print(f"{red}/{done} red, load average", *[f"{x:.1f}" for x in os.getloadavg()])
    if why:
        print(f"stopped after {done} of {a.runs} runs: {why}")
    sys.exit(128 + caught[0] if caught and why else 1 if red else 2 if why else 0)


if __name__ == "__main__":
    main()
