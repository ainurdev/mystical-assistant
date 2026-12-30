"""Look once per build: a list asks each row's branch, machine, profile and settings, and most rows
ask the same thing.

1,053 chats made 18,000 disk and database calls a build (2026-12-30). Each call lets go of the GIL
and, on a busy bridge, waits up to 5 ms to have it back, so a 0.5 s list took 5 s and more (Sentry
MYSTICAL-9). Passing what was read down to each row (`gone`, `default_tools`) fixed one look at a
time, and the next one grew the list again.

So a look marked `per_build` remembers its answers while a build() is open on its thread. Outside
one it reads as before, and nothing outlives the build, so there is nothing to invalidate.
tests/test_sessions_list_path_checks.py holds the chat lists to it: more chats, no more reads.
"""

import contextlib
import contextvars
import functools

_seen: "contextvars.ContextVar[dict | None]" = contextvars.ContextVar("once_seen", default=None)


@contextlib.contextmanager
def build():
    """`with once.build():`, or `@once.build()` on the function that makes the list."""
    token = _seen.set({})
    try:
        yield
    finally:
        _seen.reset(token)


def per_build(fn):
    """The rows share one answer, so a caller must not change it. Positional arguments only."""
    @functools.wraps(fn)
    def look(*args):
        seen = _seen.get()
        if seen is None:
            return fn(*args)
        key = (fn, *args)
        if key not in seen:
            seen[key] = fn(*args)
        return seen[key]
    return look


def shared(fn):
    """`fn` for the threads of a pool, which don't inherit the build that starts them. Threads that
    ask the same thing at the same moment each look."""
    seen = _seen.get()

    def run(*args):
        _seen.set(seen)       # the thread's own, and it ends with its pool
        return fn(*args)
    return run
