"""A dashboard port for the second bridge a test runs in another process, held from the start.

The port has to be known before the first `bridge` import (config and the dashboard's allowed Hosts freeze it
there), so tests used to take a free one, close it and hand over the number. Until the new process bound it,
seconds later on a busy machine, any parallel test could be given the same port: "Address already in use", an
ERROR in the setup of whatever test wanted that bridge. Here the process takes the port itself and the
dashboard serves on that very socket. Not SO_REUSEADDR on two sockets: Linux lets a second one bind the
port, macOS doesn't.

In the process, in this order:
    from tests import held_dash; held_dash.take()
    ...the bridge imports...
    held_dash.start()"""
import os
import socket

_held = None


def take() -> None:
    global _held
    _held = socket.socket()
    _held.bind(("127.0.0.1", 0))
    os.environ["DASH_PORT"] = str(_held.getsockname()[1])


def start():
    """bridge.dashboard.server.start(), on the held socket."""
    from bridge.dashboard import server

    def server_bind(self):
        self.socket.close()
        self.socket = _held
        self.server_address = _held.getsockname()
        self.server_name, self.server_port = self.server_address
    server._Server.server_bind = server_bind        # this process serves one dashboard
    return server.start()
