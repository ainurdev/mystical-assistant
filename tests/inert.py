"""A module of tests that can't start anything: load it with `-p tests.inert`, or import `inert` into a test
module. For the whole module, so before any test's own fixtures: a turn, a task, a message to an agent and
another machine are stand-ins that only take note, and a process or a connection is refused. Whatever got
that far fails its test, also when the code under test swallowed the refusal. A test that wants one of
them to answer puts its own stand-in over it."""

import os
import socket
import subprocess

import pytest

REACHED: list = []


class Reached(RuntimeError):
    """A test got to something that has effects."""


@pytest.fixture(scope="module", autouse=True)
def inert():
    from bridge import (butler, chat_images, node_client, node_run, queue_manager, runner, spinoff_follow, telegram,
                        titler)
    mp = pytest.MonkeyPatch()

    def stop(where, *names):
        for name in names:
            def no(*a, _n=name, **k):
                REACHED.append(_n)
                raise Reached(_n)
            mp.setattr(where, name, no)
    stop(runner, "start_streaming_job", "_run_streaming", "_consume_acp", "steer")
    stop(butler, "_start")
    stop(node_run, "start", "_run", "_follow")
    stop(node_client, "api", "call", "call_json")
    stop(queue_manager, "enqueue")
    stop(titler, "kick")
    stop(telegram, "send")
    stop(subprocess, "Popen")
    stop(os, "system", "fork", "forkpty", "posix_spawn", "posix_spawnp", "execv", "execve")
    stop(socket, "create_connection", "getaddrinfo")
    stop(socket.socket, "connect", "connect_ex", "bind", "listen", "sendto", "sendmsg")     # this machine's own too
    # What asks git or gh about a checkout.
    mp.setattr(chat_images, "root_of", lambda cwd: cwd or None)
    mp.setattr(spinoff_follow, "facts", lambda *a, **k: {})
    yield
    mp.undo()


@pytest.fixture(autouse=True)
def _nothing_reached(inert):
    REACHED.clear()
    yield
    assert not REACHED, f"this test got as far as {', '.join(REACHED)}"
