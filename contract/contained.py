"""What keeps an invented desktop of the checks inside its own folder and process. Asked before anything of bridge/ is
imported, and in force until the process is gone:

    box = contain(programs, runs)       only these programs start, and only these threads
    box.close(journal)                  no more starts, then every child, timer and thread is ended and waited for

`runs`: a module -> the names in it that may run in the background, or None for all of them. Whatever else would start
(refreshes, titles, notices, the mirror's lists, sweepers) is held and counted by name, so a check that misses one says which.
Not real by this: a held thread looks as if it had ended at once. Everything a paired device asks for goes on as it is.
`time.sleep` and `Event.wait` end with the box, in any thread but the main one: a retry in half a minute is not worth waiting for.
"""

import os
import subprocess
import sys
import threading
import time

NEVER = {"_announce_end", "notify_awaiting"}        # they tell a person, in Telegram


class Box:
    def __init__(self, programs, runs):
        self.programs = {os.path.realpath(p) for p in programs}
        self.runs = {"socketserver": None, "concurrent.futures.thread": None, "__main__": None, **runs}
        self.over, self.held, self.refused, self.threads, self.children = threading.Event(), {}, {}, [], []

    def count(self, where, name):
        where[name] = where.get(name, 0) + 1

    def may(self, thread):
        f = thread.function if isinstance(thread, threading.Timer) else getattr(thread, "_target", None)
        mod, name = getattr(f, "__module__", type(thread).__module__), getattr(f, "__qualname__", type(thread).__qualname__)
        only = self.runs.get(mod, ())
        ok = not self.over.is_set() and name not in NEVER and (only is None or name in only)
        if not ok:
            self.count(self.held, f"{mod}.{name}")
        return ok

    def hook(self, event, args):
        if event == "subprocess.Popen":
            exe = os.fsdecode(args[0] or (args[1] if isinstance(args[1], (str, bytes)) else args[1][0]))
            path = exe if os.sep in exe else next((p for d in os.environ.get("PATH", "").split(os.pathsep) if os.path.exists(p := os.path.join(d, exe))), exe)
            if not self.over.is_set() and os.path.realpath(path) in self.programs:
                return
            name = os.path.basename(exe)
        elif event in ("os.system", "os.exec", "os.fork", "os.forkpty", "pty.spawn"):
            name = event
        else:
            return
        self.count(self.refused, name)
        raise FileNotFoundError(2, "this desktop doesn't start that", name)

    def close(self, journal=None, within=30.0):
        """What is still there after it, which has to be nothing. `journal`: the runner module, whose writer goes last."""
        until, me = time.monotonic() + within, threading.current_thread()
        self.over.set()
        for p in self.children:
            if p.poll() is None:
                p.terminate()
        for p in self.children:
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(5)
        for t in self.threads:
            if isinstance(t, threading.Timer):
                t.cancel()
        writer = getattr(journal, "_journal_thread", None)
        for t in [t for t in self.threads if t is not writer and t is not me]:
            t.join(max(0.0, until - time.monotonic()))
        if writer:
            def quits():
                raise SystemExit        # not an Exception, so its endless loop ends by it
            journal._journal_q.put((None, None, quits))
            writer.join(max(0.0, until - time.monotonic()))
        left = sorted({t.name for t in threading.enumerate() if t is not me and t is not threading.main_thread()})
        return {"threads left": left, "children left": sum(p.poll() is None for p in self.children),
                "started": [len(self.threads), len(self.children)], "held": self.held, "refused": self.refused}


def contain(programs, runs):
    box = Box(programs, runs)
    start, made, wait = threading.Thread.start, subprocess.Popen.__init__, threading.Event.wait

    def begin(thread):
        if box.may(thread):
            box.threads.append(thread)
            start(thread)
        else:
            thread.join = lambda timeout=None: None     # nothing to wait for

    def popen(p, *a, **k):
        made(p, *a, **k)
        box.children.append(p)

    def ends():
        if box.over.is_set() and threading.current_thread() is not threading.main_thread():
            raise SystemExit

    def sleep(seconds):
        if threading.current_thread() is threading.main_thread() and box.over.is_set():
            return nap(seconds)
        wait(box.over, seconds)
        ends()

    def waits(event, timeout=None):
        until = None if timeout is None else time.monotonic() + timeout
        while not event.is_set():
            left = 0.2 if until is None else min(0.2, until - time.monotonic())
            if left <= 0:
                break
            wait(event, left)
            if not event.is_set():
                ends()
        return event.is_set()

    nap = time.sleep
    threading.Thread.start, subprocess.Popen.__init__ = begin, popen
    time.sleep, threading.Event.wait = sleep, waits
    sys.addaudithook(box.hook)      # can't be taken off again
    return box
