"""What bridge/weather.py answers for GET weather, over an invented weather service.

    python3 -B contract/desktopWeather/real_answers.py            compare with answers.json
    python3 -B contract/desktopWeather/real_answers.py --write    record it

Two files of the bridge are run, each by itself and as they are in the commit PIN of this repository:
weather.py, and node_peer.py for its list of what a level may ask. The home folder is an empty one made for
this, so no saved place is read. Every connection fails, and the service is a function in this file. That the
dashboard hands current() on as it is, is read in bridge/dashboard/server.py ("/local/weather"), not run.
"""

import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import types
import urllib.request

PIN = "89bc66d19f20123f6aa4c453c54c87c7da88aed9"
here = os.path.dirname(os.path.abspath(__file__))


def fail(*_a, **_k):
    raise OSError("made up: no network")


socket.socket.connect = socket.socket.connect_ex = socket.create_connection = urllib.request.urlopen = fail
for k in [k for k in os.environ if k.startswith("WEATHER_")]:
    del os.environ[k]


class Outside:
    def __enter__(self):
        return self

    def __exit__(self, *_a):
        return False


bridge = types.ModuleType("bridge")
bridge.config, bridge.node_trust, bridge.reports = types.SimpleNamespace(), types.SimpleNamespace(), types.SimpleNamespace(outside=Outside)
sys.modules["bridge"] = bridge


def load(name):
    code = subprocess.run(["git", "-C", here, "show", f"{PIN}:bridge/{name}"], check=True, capture_output=True, text=True).stdout
    m = types.ModuleType(name[:-3])
    exec(compile(code, name, "exec"), m.__dict__)
    return m


NOW = {"temperature_2m": 11.3, "relative_humidity_2m": 80, "weather_code": 3, "wind_speed_10m": 12.4}
DAY = {"temperature_2m_max": [14.2], "temperature_2m_min": [6.8], "sunrise": ["2026-11-06T07:12"], "sunset": ["2026-11-06T17:21"]}
FULL = {"timezone": "Etc/Pretend", "current": NOW, "daily": DAY}
PLACE = {"lat": 1.0, "lon": 2.0, "place": "Mocktown, Made-up Region, NL", "unit": "celsius"}


def answers(*steps, place=PLACE):
    """current() after each (seconds later, what the service says or None when it fails)."""
    w, clock, urls, got = load("weather.py"), [1000.0], [], []
    assert not os.path.exists(w._CFG)
    w.time = types.SimpleNamespace(time=lambda: clock[0])
    if place:
        w._loc.update(place)
    for later, says in steps:
        clock[0] += later

        def ask(url, timeout=0, says=says):
            urls.append(url)
            return fail() if says is None else io.BytesIO(json.dumps(says).encode())
        urllib.request.urlopen = ask
        got.append(w.current())
    urllib.request.urlopen = fail
    return got, urls


def one(says, **k):
    return answers((0, says), **k)[0][0]


with tempfile.TemporaryDirectory() as home:
    os.environ["HOME"] = home
    fresh, asked = answers((0, FULL), (599, None), (2, None), (300, FULL), (301, {**FULL, "current": {**NOW, "temperature_2m": 3.0}}))
    assert fresh[0] == fresh[1] == fresh[2] == fresh[3] and fresh[4]["temp"] == 3, "an old answer comes back as it was, unmarked"
    assert len(asked) == 3 and all(u.startswith("https://api.open-meteo.com/v1/forecast?latitude=1.0&longitude=2.0&") for u in asked)
    down, tries = answers((0, None), (599, FULL), (2, FULL))
    assert [d["available"] for d in down] == [False, False, True] and len(tries) == 2, "after a failure it waits 10 minutes too"
    cases = [
        ("weather", fresh[0]),
        ("the service failed after 10 minutes", fresh[2]),
        ("the service failed and there is nothing older", down[0]),
        ("Fahrenheit", one({**FULL, "current": {**NOW, "temperature_2m": 52.3, "wind_speed_10m": 7.7}}, place={**PLACE, "unit": "fahrenheit"})),
        ("nothing about now", one({**FULL, "current": {}})),
        ("nothing about the day", one({**FULL, "daily": {}})),
        ("nothing at all", one({})),
        ("an unknown sky", one({**FULL, "current": {**NOW, "weather_code": 42}})),
        ("0 degrees", one({**FULL, "current": {**NOW, "temperature_2m": -0.2, "weather_code": 0}})),
        ("a place nobody chose", one(FULL, place=None)),
    ]
allowed = load("node_peer.py").allowed
asks = [("GET", "weather"), ("GET", "weather/search"), ("POST", "weather/place"), ("POST", "weather/unit")]
got = {
    "about": f"Written by real_answers.py from the bridge at {PIN[:8]}, over an invented weather service.",
    "levels": {f"{m} {p}": [lv for lv in ("run", "work", "admin") if allowed(lv, m, p)] for m, p in asks},
}
rows = ",\n".join(json.dumps({"name": n, "body": b}, ensure_ascii=False) for n, b in cases)
text = f'{{"about": {json.dumps(got["about"])},\n"levels": {json.dumps(got["levels"])},\n"answers": [\n{rows}\n]}}\n'
path = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote {len(cases)} answers")
else:
    with open(path, encoding="utf-8") as f:
        if f.read() != text:
            sys.exit("answers.json differs from what the bridge answers")
    print(f"ok: {len(cases)} answers as recorded")
