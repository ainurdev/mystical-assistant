"""The dashboard's GET gate: a /local/ read that a browser marks as coming from
another site's page is refused, whatever the route. Dashboard GETs carry no
token (only the Host header is checked), so before this an <img> on any page
could fire one at localhost. Drives do_GET without a socket.
Run: python3 -m pytest tests/test_dashboard_cross_site.py -q"""

from bridge import config
from bridge.dashboard import server as dash


def _handler(path, site=None):
    h = dash.Handler.__new__(dash.Handler)
    h.path = path
    h.headers = {"Host": f"127.0.0.1:{config.DASH_PORT}"}
    if site is not None:
        h.headers["Sec-Fetch-Site"] = site
    box = {"routed": None}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h._get_api = lambda path, qs: box.update(routed=path)
    h._stream = lambda rest, qs: box.update(routed="stream:" + rest)
    h._static = lambda path: box.update(routed="static:" + path)
    return h, box


def test_a_read_from_another_sites_page_is_refused():
    for site in ("cross-site", "same-site"):
        h, box = _handler("/local/git/compare?project=p&base=a&head=b", site)
        h.do_GET()
        assert box["code"] == 403 and box["routed"] is None, site


def test_the_dashboard_itself_and_non_browser_callers_still_read():
    # same-origin: the dashboard's own fetches. none: a URL typed or opened
    # directly. None: curl, the bridge's agents (MYSTICAL_DASH), the probe proxy.
    for site in ("same-origin", "none", None):
        h, box = _handler("/local/state", site)
        h.do_GET()
        assert box["routed"] == "/local/state", site
    h, box = _handler("/local/stream/logs?token=x", "same-origin")      # its own event streams
    h.do_GET()
    assert box["routed"] == "stream:logs"
    h, box = _handler("/", "cross-site")                                # a top-level page load isn't a /local/ read
    h.do_GET()
    assert box["routed"] == "static:/"
